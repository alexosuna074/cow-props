"""The 8 hard filters (F1-F8) and the house rules, from the one config block below.

flt(...) -> {"id","name","pass","warn","note", ...extras}: pass False = fails the rule; warn True = passes but downgraded (shown amber, costs score)."""
import numpy as np

from props_engine import mean, hit

SINGLE_LIKE = {"assists", "rebounds", "ra"}

# Every house rule in one place. H4 is not a per-leg test (so the 12-filter count stays 8 F + 4 H): it is enforced when tickets are built (props_out.build_parlays) and listed in data.js meta.house_rules.
HOUSE_RULES = {
    "H1": "No steals/blocks legs (scanned, never recommended)",
    "H2": "Rebound/assist/RA-only legs need a 70%+ hit rate, a 20%+ gap, confirmed minutes and no returning teammate",
    "H3": "No cold-shooter unders: last-5 rate 25%+ below season AND season average within 1.0 of the line",
    "H4": "No repeat legs across tickets (enforced at ticket build)",
    "H5": "Tiny-line filler needs a role (an F1 fail on a line under 2.5 fails it)",
}


def flt(fid, name, ok, note, warn=False, **extra):
    d = {"id": fid, "name": name, "pass": None if ok is None else bool(ok), "warn": bool(warn), "note": note}
    d.update(extra)
    return d


def _gap(r, over):
    line = r["line"]
    g = (r["proj"] - line) / line if line else 0
    return g if over else -g


def nba_filters(r, side):
    over = side == "over"
    stat, line, vals, c = r["stat"], r["line"], r["vals"], r["ctx"]
    mins = r.get("mins") or []
    gap = _gap(r, over)
    l10 = hit(vals, line, 10, over)
    l10r = l10[0] / l10[1] if l10 and l10[1] else None
    l3 = mean(vals[-3:])
    sp = abs(c.get("spread") or 0)
    fav = (c.get("spread") or 0) < 0
    pm = c.get("pm", {})
    proj_min = pm.get("proj")
    starter = c.get("starter", False)
    F = []

    # F1 ROLE: confirmed starter or 28+ projected minutes; rotation player with a returning/debuting teammate = automatic fail
    ret = [n for n, *_ in c.get("key_ret", [])] + [n for n, *_ in c.get("debut", [])]
    ok = starter or (proj_min or 0) >= 28
    note = f"{'Starter' if starter else 'Bench/rotation'} (started {c.get('starter_share', 0) * 100:.0f}% of last 5); projected {proj_min} min (L10 {pm.get('l10')})"
    if c.get("starter_override"):
        note += f" — starter override (Alejandro correction Dec 16: not bench; historical last-5 share {c.get('starter_share_hist', 0) * 100:.0f}%)"
    if not starter and ret:
        ok = False
        note += f" — rotation player with {', '.join(ret)} returning/debuting: minutes at risk (automatic fail)"
    elif not ok:
        note += " — under 28 projected minutes and not a confirmed starter"
    if stat == "assists" and over and ok:
        if not (c.get("ast_pct") and c["ast_pct"] >= 25):
            ok = False
            note += f"; assist-only over needs a clear creator role (assist rate {c.get('ast_pct')}%)"
    F.append(flt("F1", "Role: starter or 28+ min", ok, note, warn=ok and bool(c.get("min_flag"))))

    # F2 INJURY IMPACT
    t2 = c.get("top2", [])
    outs = [t for t in t2 if t["state"] == "out"]
    rets = [t for t in t2 if t["state"] in ("questionable", "returning")]
    bits, ok2 = [], True
    if c.get("self_status"):
        ok2 = False
        bits.append(f"he himself is listed {c['self_status']}")
    if outs and not over:
        ok2 = False
        bits.append(f"top-usage teammate(s) OUT ({', '.join(t['name'] + ' ' + str(t['usg']) + '% usg' for t in outs)}): he absorbs usage, so an under fails")
    elif outs:
        bits.append(f"top-usage teammate(s) OUT ({', '.join(t['name'] for t in outs)}): usage bump in the projection")
    if rets and over:
        ok2 = False
        bits.append(f"top-usage teammate {', '.join(t['name'] + ' (' + t['state'] + ')' for t in rets)} may play/return and take touches: an over fails")
    elif rets:
        bits.append(f"{', '.join(t['name'] for t in rets)} {rets[0]['state']} (helps an under)")
    if c.get("sample_invalid"):
        bits.append(c.get("sample_note", "sample from a different role"))
    bits += [n for n in c.get("inj_notes", []) if "himself" not in n][:3]
    F.append(flt("F2", "Injury impact", ok2, "; ".join(bits) if bits else "No top-usage teammate out or returning; no relevant injuries flagged",
                 usg_out=max([float(t.get("usg") or 0) for t in outs], default=0.0), self_listed=bool(c.get("self_status"))))

    # F3 MATCHUP: rank + allowed number; a factor, never a sole veto or sole reason
    sr, n = c.get("soft_rank"), c.get("soft_n", 30)
    if sr is None:
        F.append(flt("F3", "Matchup (DvP)", True, "Not enough data for this position/stat; no weight given", warn=True))
    else:
        opposed = (over and sr <= 10) or ((not over) and sr >= n - 9)
        helps = (over and sr >= n - 9) or ((not over) and sr <= 10)
        txt = f"{c['opp']} rank {sr} of {n} vs {c.get('dvp_label', r['pos5'])} for {r['label']} ({n} = softest); allow {c['allowed']} vs league {c['lg_allowed']}"
        if c.get("hybrid"):
            txt += " — hybrid player, DvP blended across positions (low confidence)"
        txt += " — supports this side" if helps else (" — works against this side" if opposed else " — neutral, not a reason by itself")
        F.append(flt("F3", "Matchup (DvP)", not opposed, txt, warn=bool(c.get("hybrid"))))

    # F4 TEAMMATE COMPETITION
    F.append(flt("F4", "Teammate competition", not c.get("competition", False), c.get("competition_note", "No teammate shares the key stat at a similar level")))

    # F5 TREND + FLOOR, direction-aware
    l10m = mean(vals[-10:])
    rising, falling = l3 >= 1.15 * l10m, l3 <= 0.85 * l10m
    n_over = int(sum(1 for x in vals[-10:] if x > line))
    avg_m = mean(mins[-10:]) if mins else None

    def minutes_of(i):
        return mins[i] if 0 <= i < len(mins) else None
    if over:
        ok5 = l3 > line and not (falling and l3 < 1.1 * line)
        fl = min(vals[-10:])
        note5 = f"last-3 avg {l3:.1f} vs line {line} ({'falling' if falling else 'rising' if rising else 'flat'} vs L10 {l10m:.1f}); floor (worst of last 10) {fl:g}"
        if falling and l3 < 1.1 * line:
            note5 += " — falling trend hurts an over"
        if fl < 0.65 * line:
            i = len(vals) - 10 + list(vals[-10:]).index(fl)
            m_i = minutes_of(i)
            if m_i is not None and avg_m and m_i < 0.7 * avg_m:
                note5 += f" — bad miss explained: only {m_i:g} min that night (avg {avg_m:.0f})"
            else:
                ok5 = False
                note5 += " — a bad floor miss with normal minutes, no justification"
    else:
        ok5 = l3 < line and not rising
        ce = max(vals[-10:])
        note5 = f"last-3 avg {l3:.1f} vs line {line} ({'rising' if rising else 'falling' if falling else 'flat'} vs L10 {l10m:.1f}); ceiling (best of last 10) {ce:g}, {n_over} of last 10 over the line"
        if rising:
            note5 += " — rising trend hurts an under"
        if n_over >= 3:
            ok5 = False
            note5 += " — 3+ of the last 10 went over"
        if ce > 1.5 * line:
            i = len(vals) - 10 + list(vals[-10:]).index(ce)
            m_i = minutes_of(i)
            if m_i is not None and avg_m and m_i > 1.3 * avg_m:
                note5 += f" — ceiling explained: {m_i:g} min that night (avg {avg_m:.0f})"
            else:
                ok5 = False
                note5 += " — ceiling more than 50% over the line with normal minutes"
    F.append(flt("F5", "Trend and floor", ok5, note5))

    # F6 HIT RATE
    F.append(flt("F6", "Hit rate 70%+ in last 10", l10r is not None and l10[1] >= 10 and l10r >= 0.7,
                 f"{l10[0]}/{l10[1]} last 10 ({'over' if over else 'under'} {line})" if l10 else "Fewer than 10 games"))

    # F7 GAP
    need = 0.20 if stat in SINGLE_LIKE else 0.15
    F.append(flt("F7", f"Projection gap {int(need * 100)}%+", gap >= need, f"Projection {r['proj']:.1f} vs line {line} = {gap * 100:+.0f}% in this direction (need {need * 100:.0f}%)"))

    # F8 SCRIPT, direction-aware
    ok8, warn8, bonus8, bits = True, False, False, []
    vol = stat in SINGLE_LIKE
    shaky = (proj_min or 0) < 28 or bool(c.get("min_flag_down")) or (c.get("min_trend") or 1) < 0.9
    if sp >= 8.5:
        if vol:
            warn8 = True
            if shaky:
                ok8 = False
                bits.append(f"spread {sp:g}: assist/rebound/RA leg with shaky minutes fails outright")
            elif starter and fav:
                ok8 = False
                bits.append(f"spread {sp:g}: starter on the big favorite likely sits the fourth, leg fails")
            elif (not starter) and (not fav) and over:
                bits.append(f"spread {sp:g}: bench player on the underdog can benefit from garbage time")
            else:
                bits.append(f"spread {sp:g}: downgraded for blowout minutes")
        else:
            if over and starter and fav:
                warn8 = True
                bits.append(f"spread {sp:g}: over on a starter of the big favorite carries minutes risk (smaller weight for points/threes/combos)")
            elif (not over) and fav and not starter:
                warn8 = True
                bits.append(f"spread {sp:g}: under on a favorite's bench player — a blowout means MORE garbage-time minutes, risk for the under")
            elif (not over) and (not fav) and starter:
                bonus8 = True
                bits.append(f"spread {sp:g}: under on an underdog starter — a blowout means an early bench, helps the under")
            else:
                bits.append(f"spread {sp:g}: points/threes/combos survive blowout risk best")
    tot, lgt = c.get("total"), c.get("lg_total")
    q1, q3 = c.get("tot_q1"), c.get("tot_q3")
    if tot and q1 is not None and over and tot <= q1:
        warn8 = True
        bits.append(f"total {tot:g} is in the bottom quartile of today's slate (median {lgt:g}): low-scoring script hurts overs")
    if tot and q3 is not None and (not over) and tot >= q3:
        warn8 = True
        bits.append(f"total {tot:g} is in the top quartile of today's slate (median {lgt:g}): fast, high-scoring script hurts unders")
    if c.get("b2b") or c.get("in4"):
        bits.append("back-to-back (minutes not cut in the model: backtested)" if c.get("b2b") else "3rd game in 4 nights")
    if c.get("single_book"):
        warn8 = True
        bits.append("only one book posts this line: main-line status unverified")
    F.append(flt("F8", "Script, pace, rest", ok8, "; ".join(bits + [c.get("script_text", "")]), warn=warn8 and ok8, bonus=bool(bonus8 and ok8)))

    # ---- house rules
    H = []
    H.append(flt("H1", "No steals/blocks legs", True, "Steals/blocks are scanned but never recommended"))
    if stat in SINGLE_LIKE:
        confirmed = starter or (proj_min or 0) >= 28
        okh = (l10r or 0) >= 0.7 and gap >= 0.20 and confirmed and not c.get("key_ret") and not c.get("debut") and not rets
        why = [] if okh else [x for x, b in (("hit rate under 70%", (l10r or 0) < 0.7), ("gap under 20%", gap < 0.20), ("minutes not confirmed", not confirmed),
                                              ("a teammate is returning/debuting", bool(c.get("key_ret") or c.get("debut") or rets))) if b]
        H.append(flt("H2", "Rebound/assist/RA-only legs", okh, ("Allowed: " if okh else "Blocked: ") + (", ".join(why) if why else "70%+ hit rate, 20%+ gap, confirmed minutes, no returning teammate")))
    else:
        H.append(flt("H2", "Rebound/assist/RA-only legs", True, "Not a rebound/assist/RA-only leg"))
    l5, seas = mean(vals[-5:]), mean(vals)
    cold = (not over) and stat in ("points", "threes", "pra", "pr", "pa") and len(vals) >= 8 and seas > 0 and l5 <= 0.75 * seas and abs(seas - line) <= 1.0
    H.append(flt("H3", "No cold-shooter unders", not cold,
                 f"last-5 avg {l5:.1f} is {(1 - l5 / seas) * 100:.0f}% below season {seas:.1f}, and season is within 1.0 of the line {line}: regression crosses the line" if cold else "OK"))
    f1_fail = F[0]["pass"] is False
    tiny = (stat == "threes" and line <= 1.5 and over and (c.get("tpa_l5") or 0) < 3.0) or (stat == "points" and line <= 8.5 and (c.get("min_l5") or 0) < 20) or \
           (stat == "rebounds" and line <= 2.5 and over and (c.get("min_l5") or 0) < 18) or (stat == "assists" and line <= 1.5 and over and (c.get("min_l5") or 0) < 18) or \
           (f1_fail and line < 2.5)
    H.append(flt("H5", "Tiny-line filler needs a role", not tiny, ("F1 failed on a tiny line: bench minutes are no role" if (f1_fail and line < 2.5) else "Low line without a real role (volume/minutes too thin)") if tiny else "Role supports the number"))
    return F, H


def generic_filters(r, side):
    """NFL: same numbering; NBA-only items (minutes, usage, blowout) are n/a."""
    over = side == "over"
    stat, line, vals, c = r["stat"], r["line"], r["vals"], r["ctx"]
    gap = _gap(r, over)
    l10 = hit(vals, line, 10, over)
    l10r = l10[0] / l10[1] if l10 and l10[1] else None
    l3 = mean(vals[-3:])
    F = [flt("F1", "Role", c.get("role_ok", True), c["role"])]
    ok2 = not c.get("inj_risk", False)
    sr, n = c.get("soft_rank"), c.get("soft_n", 32)
    if sr is None:
        F.append(flt("F3", "Matchup (DvP)", True, "Not enough data", warn=True))
    else:
        opposed = (over and sr <= 10) or ((not over) and sr >= n - 9)
        F.append(flt("F3", "Matchup (DvP)", not opposed, f"{c['opp']} rank {sr} of {n} vs {r['pos5']}s for {r['label']} ({n} = softest); allow {c['allowed']} vs league {c['lg_allowed']}"))
    F.append(flt("F4", "Teammate competition", not c.get("competition", False), c.get("competition_note", "OK")))
    ok5 = (l3 > line) if over else (l3 < line)
    fl = min(vals[-10:]) if over else max(vals[-10:])
    F.append(flt("F5", "Trend and floor", ok5, f"last-3 avg {l3:.1f} vs line {line}; floor (worst of last 10) {fl:g}"))
    F.append(flt("F6", "Hit rate 70%+ in last 10", l10r is not None and l10[1] >= 8 and l10r >= 0.7, f"{l10[0]}/{l10[1]} (NFL season has fewer games)" if l10 else "Not enough games"))
    F.append(flt("F7", "Projection gap 15%+", gap >= 0.15, f"Projection {r['proj']:.1f} vs line {line} = {gap * 100:+.0f}%"))
    F.append(flt("F8", "Script", None, c.get("script_text", "n/a for NFL")))
    H = [flt("H1", "No steals/blocks legs", True, "n/a for NFL")]
    tiny = bool(c.get("tiny"))
    H.append(flt("H5", "Tiny-line filler needs a role", not tiny, c.get("tiny_note", "Role supports the number")))
    return F, H
