"""Veto tiers and final scores. One place decides which legs may appear in ranked lists and in what order.

Tier A (code 2): excluded from ranked top lists (still on the full board, greyed, with the reason).
Tier B (code 1): score capped (F1 or F2 fail -> 69; H3 fail on an under -> 64), so it sits below every uncapped leg.
Tier 0: no veto and no cap. Its displayed score is rescaled into 70-100 so that the displayed score alone orders the tiers:
        displayed = 70 + 0.30 * raw (tier 0), min(raw, cap) (tier B / A). Lists sort on the displayed score only."""
from props_filters import HOUSE_RULES

CAP_F1F2 = 69.0
CAP_H3_UNDER = 64.0
USG_VETO = 25.0                      # top-usage teammate threshold (% usage)
Q_WORDS = ("questionable", "doubtful", "day-to-day", "uncertain", "game-time", "gtd")
RISK_STATUS = ("questionable", "doubtful", "day-to-day", "uncertain")


def questionable(p):
    """Player himself listed questionable/doubtful/day-to-day (or the feed contradicts itself) with a note -> minutes risk."""
    st = p.get("status")
    if not st:
        return False
    s = str(st.get("s", "")).lower()
    return any(w in s for w in RISK_STATUS) and bool(st.get("note"))


def trigger_ok(m):
    """True/False, None when there are not 10 games to judge. Fails when tonight's number is worse than the playable number."""
    t = m.get("trigger")
    if not t or t.get("playable") is None:      # no nearby number clears the rules at all: that is an F6/F7 failure, not a "worse than playable" trigger fail
        return None
    if t.get("passes_now"):
        return True
    # a trigger fail is an ACTIONABLE near miss (the playable number is within 10% of tonight's); a number far from anything playable is just a weak prop (F6/F7 already fail it)
    return not (abs(t["line"] - t["playable"]) <= max(0.5, 0.10 * t["line"]))


def tier_of(p):
    side = p["side"]
    m = p["m"][side]
    F = {f["id"]: f for f in m["F"]}
    H = {f["id"]: f for f in m["H"]}
    a, b = [], []
    f1, f2 = F.get("F1", {}).get("pass") is False, F.get("F2", {}).get("pass") is False
    if f1 and f2:
        a.append("F1 and F2 both fail (no role and injury impact)")
    if f2 and side == "under" and float(F["F2"].get("usg_out") or 0) >= USG_VETO:
        a.append(f"a {F['F2']['usg_out']:.0f}%-usage teammate is OUT and he absorbs usage: an under fails")
    if trigger_ok(m) is False:
        a.append("trigger fail: tonight's number is worse than the playable number")
    sn, tg = p.get("seen"), m.get("trigger")
    if sn and tg and (sn["now"] > sn["line"] if side == "over" else sn["now"] < sn["line"]) and not tg.get("passes_now"):
        a.append(f"line moved past its trigger: {sn['line']:g} to {sn['now']:g}" + (f" (playable {tg['playable']:g})" if tg.get("playable") is not None else ""))
    if questionable(p):
        a.append(f"listed {p['status']['s']} with a minutes-risk note")
    if (f1 or f2) and not (f1 and f2):
        b.append("F1 fail" if f1 else "F2 fail")
    if side == "under" and H.get("H3", {}).get("pass") is False:
        b.append("H3 fail on an under")
    cap = None
    if f1 or f2:
        cap = CAP_F1F2
    if side == "under" and H.get("H3", {}).get("pass") is False:
        cap = min(cap, CAP_H3_UNDER) if cap else CAP_H3_UNDER
    return a, b, cap


def apply(p, raw):
    """Sets p['raw'], p['score'] (final displayed), p['tier'], p['tier_why'], p['q'] (questionable flag), p['trig'], p['h3u']."""
    a, b, cap = tier_of(p)
    m = p["m"][p["side"]]
    p["raw"] = round(raw, 1)
    capped = cap is not None
    # Displayed score bands, so the number alone orders the groups:
    #   clean (passes every decisive filter)      80-100   = 80 + 0.20*raw
    #   minor fails only (Tier C, no cap)         70-79.9  = 70 + 0.09*raw
    #   capped (Tier B)                           <= 69 (64 for an under that fails H3)
    #   excluded (Tier A)                         <= 59
    if a:
        final = min(raw, 59.0)
    elif capped:
        final = min(raw, cap)
    elif m.get("full"):
        final = 80.0 + 0.20 * max(raw, 0)
    else:
        final = min(70.0 + 0.09 * max(raw, 0), 79.9)
    p["score"] = round(min(final, 100.0), 1)
    p["tier"] = 2 if a else (1 if capped else 0)
    p["tier_label"] = "Excluded" if a else "Capped" if capped else "Clean" if m.get("full") else "Minor fail"
    p["tier_why"] = a + b
    p["veto"] = a
    p["q"] = questionable(p)
    p["trig"] = trigger_ok(m)
    p["h3u"] = p["side"] == "under" and any(f["id"] == "H3" and f["pass"] is False for f in m["H"])
    return p


def strict_ok(p, min_pass=11, n_total=12, hide_q=True, hide_h3=True, trig_only=True):
    """Default 'top list' eligibility, the same rule the app applies client-side with its toggles."""
    m = p["m"][p["side"]]
    def waived(w):                      # a Tier A reason is let through only when the user's own toggle for that reason is off
        return ("minutes-risk" in w and not hide_q) or (w.startswith("trigger fail") and not trig_only)
    if p["tier"] == 2 and not all(waived(w) for w in p["veto"]):
        return False
    if hide_q and p["q"]:
        return False
    if hide_h3 and p["h3u"]:
        return False
    if trig_only and p["trig"] is False:
        return False
    n = sum(1 for f in m["F"] + m["H"] if f["pass"] is not None)       # decisive filters (NFL has fewer than NBA's 12)
    return m["passes"] >= -(-min_pass * n // n_total)
