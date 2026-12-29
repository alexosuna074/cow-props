"""Top-5 picks, parlays, consistency table and data.js writer for the props app."""
import datetime as dt
import json
import os
import re

MAX_LOG_AGE_MIN = 30     # refuse to log picks from lines older than this

import numpy as np
import pandas as pd

import props_data as D
from props_build import APP, FAKE, LABEL, clean
from props_engine import dec, ev10, imp, norm
norm_ = norm


NOISE = {"points": 1.00, "threes": 0.96, "pra": 0.92, "pr": 0.92, "pa": 0.92, "ra": 0.84, "assists": 0.78, "rebounds": 0.78}   # quieter market ranks higher at equal numbers
NFL_NOISE = 0.90


def score(c):
    """0-100. Filters passed, last-10 hit rate blended with clearance margin (distance past the line on hits), edge vs the price (model - implied),
    model probability; scaled by market noise; minus penalties for warnings and heavy juice."""
    side = c["side"]
    m = c["m"][side]
    n = len(m["F"]) + len(m["H"])
    pr = m["passes"] / n if n else 0
    h = c["hit"][side]["l10"]
    h10 = (h[0] / h[1]) if h and h[1] else 0
    mg = min(max(m["margin"]["pct"] / 0.25, 0), 1)                  # clearing by a quarter of the line or more = full marks
    edge_t = (min(max(m["edge"] / 0.10, -1), 1) + 1) / 2            # edge of 10+ points = full marks
    base = 100 * (0.30 * pr + 0.25 * (0.6 * h10 + 0.4 * mg) + 0.30 * edge_t + 0.15 * m["p"])
    noise = NOISE.get(c["stat"], NFL_NOISE)
    if c["stat"] == "ra" and side == "under":
        noise -= 0.10                                              # explicit RA-under penalty
    pen = 2.0 * m.get("warns", 0)
    if m["odds"] < -160:
        pen += (-m["odds"] - 160) / 15.0                            # juice beyond -160
    return base * noise - pen


def rank_key(c):
    return (c["score"], c["m"][c["side"]]["ev"])


def game_lines(res, lg):
    """Per-game team lines by book (spread / total / moneyline) + a simple pace-based NBA projection."""
    gl = res["gl"]
    out = []
    for g in res["games"]:
        x = gl[(gl.game_id == g["id"]) & ~gl.book.isin(FAKE) & (gl.period == "event") & ~gl.is_live.fillna(False)]
        books = {}
        for _, r in x.iterrows():
            b = books.setdefault(r.book, {})
            if r.market == "spread":
                b[f"spread_{r.side}"] = [r.line, int(r.odds)]
            elif r.market == "total":
                b[f"total_{r.side}"] = [r.line, int(r.odds)]
            elif r.market == "moneyline":
                b[f"ml_{r.side}"] = int(r.odds)
        g = dict(g)
        g["books"] = books
        proj = res.get("team_proj", {}).get((g["away"], g["home"]))
        if proj:
            g["proj"] = proj
        out.append(g)
    return out


def eligible(p):
    m = p["m"][p["side"]]
    return m["edge"] > 0 and m["p"] >= 0.5 and not (p.get("status") and p["status"]["s"] == "Out")   # an Out player cannot be a pick


def rank_all(props):
    """Raw score -> tier -> final displayed score, for every prop."""
    import props_rank
    for c in props:
        props_rank.apply(c, score(c))
        c["noise"] = NOISE.get(c["stat"], NFL_NOISE) - (0.10 if c["stat"] == "ra" and c["side"] == "under" else 0.0)    # lets the app re-score a leg at a typed line
        c["corr"] = []


def pick_top(props, n=5, strict=True, min_pass=11):
    """Greedy top-n on the DISPLAYED score. A correlation penalty (same game + market + direction -25, same game otherwise -4) is subtracted from the
    candidate's score and the adjusted number is what gets displayed, so the list is monotonically non-increasing by construction."""
    import props_rank
    rank_all(props)
    pool = [p for p in props if eligible(p) and (not strict or props_rank.strict_ok(p, min_pass=min_pass))]
    chosen, seen, per_game, per_stat = [], set(), {}, {}
    while len(chosen) < n:
        best, best_s, best_notes = None, -1e9, []
        for c in pool:
            if c["pid"] in seen or per_game.get(c["game"], 0) >= 2 or per_stat.get(c["stat"], 0) >= 2:   # at most 2 picks per market so the top 5 is not all one stat
                continue
            sc, notes = c["score"], []
            for k in chosen:
                if k["game"] == c["game"]:
                    if k["stat"] == c["stat"] and k["side"] == c["side"]:
                        sc -= 25
                        notes.append({"with": k["player"], "level": "heavy", "text": f"same game, same market, same direction as {k['player']} ({k['label']} {k['side']}): outcomes move together"})
                    else:
                        sc -= 4
                        notes.append({"with": k["player"], "level": "mild", "text": f"same game as {k['player']} ({k['label']} {k['side']})"})
            if sc > best_s:
                best, best_s, best_notes = c, sc, notes
        if best is None:
            break
        best["corr"] = best_notes
        best["score_adj"] = round(best_s, 1)
        for nt in best_notes:     # label the earlier pick of the pair too
            k = next(x for x in chosen if x["player"] == nt["with"])
            k["corr"].append({"with": best["player"], "level": nt["level"], "text": f"same game as {best['player']} ({best['label']} {best['side']})"})
        chosen.append(best)
        seen.add(best["pid"])
        per_game[best["game"]] = per_game.get(best["game"], 0) + 1
        per_stat[best["stat"]] = per_stat.get(best["stat"], 0) + 1
    return chosen


def parlay(name, legs, note):
    if not legs:
        return None
    d, p = 1.0, 1.0
    for c in legs:
        m = c["m"][c["side"]]
        d *= dec(m["odds"])
        p *= m["p"]
    am = round((d - 1) * 100) if d >= 2 else round(-100 / (d - 1))
    games = [c["game"] for c in legs]
    corr = "Legs share a game — positively correlated outcomes make the independent-probability estimate too low or high; treat EV as approximate." if len(set(games)) < len(games) else "All legs in different games (treated as independent)."
    return {"name": name, "note": note, "legs": [{"id": c["id"], "player": c["player"], "side": c["side"], "line": c["line"], "label": c["label"],
                                                  "odds": c["m"][c["side"]]["odds"], "book": c["best"][c["side"]][1], "p": c["m"][c["side"]]["p"],
                                                  "full": c["m"][c["side"]]["full"], "start": c["start"], "matchup": f"{c['team']} vs {c['opp']}"} for c in legs],
            "combined_odds": am, "decimal": round(d, 2), "implied": round(1 / d, 4), "est_prob": round(p, 4),
            "ev10": round(p * 10 * (d - 1) - (1 - p) * 10, 2), "payout10": round(10 * d, 2), "corr": corr}


def one_per_game(cands):
    """Same-game legs are correlated and the parlay math assumes independence, so a parlay uses at most one leg per game."""
    seen, out = set(), []
    for c in cands:
        if c["game"] not in seen:
            seen.add(c["game"])
            out.append(c)
    return out


def build_parlays(picks, props=None):
    """Three tickets with NO repeated player/leg across tickets (H4), one leg per game inside a ticket, juice beyond -160 penalised."""
    pool_all = [c for c in (props or picks) if eligible(c) and c.get("tier", 0) < 2 and not c.get("q") and c.get("trig") is not False]
    for c in pool_all:
        c["_ps"] = c["score"] - (max(0, -c["m"][c["side"]]["odds"] - 160) / 8.0)
    used_players, tickets = set(), []
    specs = [("Conservative (3 legs)", 3, lambda c: -c["m"][c["side"]]["p"], "Highest model probability, one leg per game."),
             ("Balanced (4 legs, default)", 4, lambda c: -c["_ps"], "Best scores, one leg per game (same-game legs are correlated)."),
             ("Longshot (5 legs)", 5, lambda c: -(c["m"][c["side"]]["odds"] > 0) * 1000 - c["_ps"], "Plus-money legs with the best scores: lower probability, bigger payout.")]
    for name, k, key, note in specs:
        legs, games = [], set()
        for c in sorted([c for c in pool_all if c["pid"] not in used_players], key=key):
            if c["game"] in games:
                continue
            legs.append(c); games.add(c["game"])
            if len(legs) == k:
                break
        if len(legs) >= 2:
            used_players |= {c["pid"] for c in legs}
            t = parlay(name, legs, note)
            weak = min(legs, key=lambda c: c["m"][c["side"]]["p"])
            fails = [f["id"] + " " + f["name"] for f in weak["m"][weak["side"]]["F"] + weak["m"][weak["side"]]["H"] if f["pass"] is False]
            t["weakest"] = {"player": weak["player"], "label": weak["label"], "side": weak["side"], "line": weak["line"], "p": weak["m"][weak["side"]]["p"],
                            "why": ("fails " + ", ".join(fails)) if fails else "lowest model probability on the ticket"}
            t["no_repeat"] = "No leg or player here appears on another ticket (one failure cannot sink two)."
            tickets.append(t)
    return tickets


def ladders(res):
    """(player, stat) -> [{thr, odds, book}] alternate 'X or more' prices (best real book per threshold)."""
    cur = res["cur"]
    alt = cur[cur.market.str.contains("milestones", na=False) & ~cur.book.isin(FAKE) & (cur.side != "under") & ~cur.is_live.fillna(False)].copy()
    alt["thr"] = alt.market.str.extract(r"milestones_(\d+)_or_more")[0].astype(float)
    alt["stat"] = alt.market.map(lambda m: next((s for w, s in D.ALT_WORDS if w in m), None))
    alt = alt.dropna(subset=["thr", "stat"])
    out = {}
    for (pl, st, thr), g in alt.groupby(["player", "stat", "thr"]):
        top = g.loc[g.odds.idxmax()]
        out.setdefault((pl, st), []).append({"thr": int(thr), "odds": int(top.odds), "book": top.book})
    return {k: sorted(v, key=lambda x: x["thr"]) for k, v in out.items()}


def consistency(lg, res):
    cur = res["cur"]
    alt = cur[cur.market.str.contains("milestones", na=False) & ~cur.book.isin(FAKE) & (cur.side != "under") & ~cur.is_live.fillna(False)].copy()
    if alt.empty:
        return []
    alt["thr"] = alt.market.str.extract(r"milestones_(\d+)_or_more")[0].astype(float)
    alt["stat"] = alt.market.map(lambda m: next((s for w, s in D.ALT_WORDS if w in m), None))
    alt = alt.dropna(subset=["thr", "stat"])
    alt = alt[~alt.stat.isin(["steals", "blocks", "stocks"])]
    games = {g["id"]: g for g in res["games"]}
    out = []
    code = {"nba": D.NBA_CODE, "nfl": D.NFL_CODE}[lg]
    for (pl, stat), g in alt.groupby(["player", "stat"]):
        cands = [p for p in res["props"] if p["player"] == pl]
        pid = cands[0]["pid"] if cands else None
        if pid is None:
            continue
        df = next((d for k, d in res["rows_by_pid"].items() if str(k) == pid), None)
        if df is None or stat not in df:
            continue
        vals = df[stat].astype(float).tolist()
        best = None
        for thr, gg in g.groupby("thr"):
            last10 = vals[-10:]
            k = sum(1 for v in last10 if v >= thr)
            if len(last10) >= 8 and k >= 8:
                best = (thr, gg, k, len(last10))   # keep the highest threshold that still clears 8+ of 10
        if best is None:
            continue
        thr, gg, k, n = best
        top = gg.loc[gg.odds.idxmax()]
        sea = sum(1 for v in vals if v >= thr)
        pr = cands[0]
        out.append({"player": pl, "pid": pid, "img": pr["img"], "team": pr["team"], "opp": pr["opp"], "pos": pr["pos"], "stat": stat,
                    "label": LABEL.get(stat, stat), "thr": int(thr), "last10": vals[-10:], "k10": k, "n10": n, "season": [sea, len(vals)],
                    "odds": int(top.odds), "book": top.book, "game": pr["game"], "start": pr["start"]})
    out.sort(key=lambda r: (-r["season"][0] / r["season"][1], -r["k10"]))
    return out


def slate_games(lg, games):
    """Compare games with posted props to ESPN's schedule for the same dates, so the app never claims coverage it does not have."""
    if lg != "nba":
        return {"games_on_slate": None, "games_without_lines": []}
    import requests
    from props_ctx import game_date_int
    have = {frozenset((g["away"], g["home"])) for g in games}
    days = sorted({game_date_int(g["start"]) for g in games if g.get("start")} - {None})
    missing, total = [], 0
    for d in days:
        try:
            ev = requests.get(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={d}", timeout=20).json().get("events", [])
        except Exception:
            continue
        for e in ev:
            if e["status"]["type"]["name"] == "STATUS_FINAL":
                continue
            cs = e["competitions"][0]["competitors"]
            codes = frozenset(D.NBA_CODE.get(c["team"]["abbreviation"], c["team"]["abbreviation"]) for c in cs)
            total += 1
            if codes not in have:
                missing.append(" @ ".join(sorted(codes)))
    return {"games_on_slate": total, "games_without_lines": missing}


BANNED_PLAYERS = {"devin booker", "kyle kuzma", "onyeka okongwu",
                  "noah clowney", "stephon castle", "charles bassey",
                  "toumani camara", "ayo dosunmu"}


def log_pick_ids(picks, presented):
    """Ids to log as is_pick=1 (Dec 28, 2026 miss-fix).

    Only legs the JS engine actually presents (headline picks, Cow's Play,
    Cow's Cards) count as Cow picks. The Python pick_top list is a raw-board
    seed the engine overwrites in the browser; unioning it into the log let
    unders and repeat-player markets the engine never presented (Dec 27
    headline: 4 unders, Bryce Young x2, Braelon Allen x2) into the headline
    record, breaking overs-only / one-headline-slot-per-player. Fallback if
    the engine presented nothing (node failure): Python picks filtered to
    overs-only and unbanned, so logging continues without unders."""
    if presented:
        # Dec 28, 2026 miss-fix: defense in depth — a stale presented
        # under (Tyrone Tracy u37.5, first logged Dec 23 for the Dec 28
        # slate, role changed by game day) must never log as a Cow pick,
        # even if an old engine/Space snapshot presents it. Overs only.
        return {pid for pid, info in presented.items()
                if not isinstance(info, dict) or info.get("side", "over") == "over"}
    return {c["id"] for c in picks
            if c.get("side") == "over"
            and str(c.get("player", "")).strip().lower() not in BANNED_PLAYERS}


def presented_pick_ids(lg, props, games):
    """Every leg the app presents as a pick (headline picks, Cow's Play,
    Cow's Cards/parlay legs), deduped, from the same JS engine the browser
    runs, as {id: {"side": presented side, "score": engine score}}.
    The presented side may differ from the pipeline's chosen side (the
    engine re-judges both sides); such legs MUST still log, on the
    presented side — dropping side mismatches was the Dec 19, 2026
    headline-logging gap (4 recommended, 3 logged). Fail-soft: {}."""
    import subprocess
    import tempfile
    from pathlib import Path
    try:
        board = {"lg": {lg: {"props": props, "games": games}}}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(clean(board), f)
            path = f.name
        script = Path(__file__).resolve().parent / "presented_picks.js"
        out = subprocess.run(["node", str(script), path], capture_output=True, text=True, timeout=120)
        os.unlink(path)
        if out.returncode != 0:
            print(f"  presented picks failed: {out.stderr.strip()[:200]}")
            return {}
        return {r["id"]: {"side": r["side"], "score": r.get("score"),
                          "final_p": r.get("final_p"), "model_p": r.get("model_p"),
                          "market_p": r.get("market_p"), "edge": r.get("edge"),
                          "confidence": r.get("confidence")}
                for r in json.loads(out.stdout)}
    except Exception as e:
        print(f"  presented picks failed: {e}")
        return {}


def muse_board_presented(slate_date):
    """Presented legs from the synced Muse Space board (muse-board.js),
    which is what the website actually shows when the slate matches
    (muse-sync.js). That sync path logs nothing, so evening refreshes
    presented new picks that never reached the record (Dec 19, 2026).
    The pipeline logs them here instead. Returns (props, presented dict);
    ([], {}) when the snapshot is missing or for another slate. The sync
    script already refused stale snapshots at sync time, so a slate-
    matched snapshot was presented fresh; append-only logging keeps it."""
    try:
        raw = (APP / "muse-board.js").read_text()
        snap = json.loads(raw[raw.index("=") + 1:].rstrip(";\n"))
        if not slate_date or str(snap.get("slateDate"))[:10] != str(slate_date)[:10]:
            return [], {}
        props = snap.get("props") or []
        presented = presented_pick_ids("nba", props, snap.get("games") or [])
        return props, presented
    except Exception as e:
        print(f"  muse board presented picks skipped: {e}")
        return [], {}


def main(build_league):
    import props_filters as _PF
    from zoneinfo import ZoneInfo
    ET = ZoneInfo("America/New_York")
    # generated is ET with offset, never naive local/UTC: on GitHub runners
    # local time is UTC, which made the freshness label lie by 5 hours.
    data = {"meta": {"generated": dt.datetime.now(ET).isoformat(timespec="minutes"), "leagues": [], "house_rules": _PF.HOUSE_RULES}, "lg": {}}
    for lg in ("nba", "nfl"):
        res = build_league(lg)
        if not res:
            continue
        # ONE consistent slate snapshot: games/props/game_lines/picks all
        # derive from not-yet-started games only. A started game (e.g. a
        # 10 PM ET tip still in the feed after midnight) must not drag the
        # slate date back a day or appear in filters with zero props.
        now_utc = dt.datetime.now(dt.timezone.utc)
        def _upcoming(g):
            try:
                return dt.datetime.fromisoformat(str(g["start"]).replace("Z", "+00:00")) > now_utc
            except Exception:
                return False
        res["games"] = sorted([g for g in res["games"] if _upcoming(g)], key=lambda g: g["start"])
        live_ids = {g["id"] for g in res["games"]}
        res["props"] = [p for p in res["props"] if p["game"] in live_ids]
        DISLIKED = {"steals", "blocks", "stocks"}   # H1: scanned, never recommended
        n_stl = sum(1 for p in res["props"] if p["stat"] in DISLIKED)
        res["props"] = [p for p in res["props"] if p["stat"] not in DISLIKED]
        scope = dict(res["scope"], published=len(res["props"]))
        prop_games = {p["game"] for p in res["props"]}
        scope["games_with_lines"] = len(prop_games)
        scope["games_without_props"] = [f"{g['away']} @ {g['home']}" for g in res["games"] if g["id"] not in prop_games]
        prop_teams = {p["team"] for p in res["props"]}
        scope["teams_without_props"] = sorted({t for g in res["games"] for t in (g["away"], g["home"])} - prop_teams)
        if n_stl:
            scope["excluded"] = dict(scope["excluded"], **{"steals/blocks (house rule H1)": n_stl})
        assert scope["scanned"] == scope["published"] + sum(scope["excluded"].values()) + scope["unmatched_players"], f"scope does not reconcile: {scope}"
        scope.update(slate_games(lg, res["games"]))
        lad = ladders(res)
        for p in res["props"]:
            p["ladder"] = lad.get((p["player"], p["stat"]), [])
        import moves
        mv = moves.line_moves(lg)
        try:
            ms = moves.move_series(lg)
        except Exception as e:      # movement is informational: never break the build
            print("  move series failed:", e)
            ms = {}
        news = moves.late_news(lg, res["inj"])
        inj_by = {t: {norm_(e["name"]): e for e in v} for t, v in res["inj"].items()}
        import picks_log
        seen = picks_log.first_seen_lines(lg)
        for p in res["props"]:
            s0 = seen.get(p["id"] + "|" + p["side"])
            p["seen"] = {"line": s0["line"], "at": s0["at"], "now": p["line"]} if s0 and s0["side"] == p["side"] and abs(s0["line"] - p["line"]) > 1e-9 else None
            o = mv.get((p["player"], p["market"]))
            p["move"] = None
            p["steam"] = ms.get((p["player"], p["market"]))
            if o:
                now_o, now_u = p["best"]["over"][0], p["best"]["under"][0]
                p["move"] = {"open_line": o["line"], "line": p["line"], "open_over": o["over"], "open_under": o["under"], "over": now_o, "under": now_u}
            e = inj_by.get(p["team"], {}).get(norm_(p["player"]))
            p["status"] = {"s": e["status"], "note": e["note"]} if e and e["status"] not in ("Active", "Healthy") else None
            p["inj_x"] = {"disagree": bool(e and e.get("disagree")), "src": e.get("src") if e else None, "unavailable": bool(e and e.get("x_unavailable"))}
            p["team_news"] = [n for n in news if n["team"] in (p["team"], p["opp"]) and n["name"] != p["player"]][-4:]
        picks = pick_top(res["props"])
        age_min = (pd.Timestamp.now(tz="UTC") - pd.to_datetime(res["cur"].snapshot_utc.max(), utc=True)).total_seconds() / 60
        try:
            import picks_log
            # Log every app-presented pick (Cow's Play + Cow's Cards legs
            # included), not just headline picks — Dec 16, 2026 fix after
            # a 4/4 card never reached the record. Presented legs log on
            # their presented side/score even when the engine flipped the
            # pipeline side (Dec 19, 2026 gap: 4 recommended, 3 logged).
            presented = presented_pick_ids(lg, res["props"], res["games"])
            log_props_list = list(res["props"])
            if lg == "nba":
                # The website shows the synced Muse board when the slate
                # matches; that sync logs nothing, so log its presented
                # legs here too (evening refreshes, Dec 19, 2026).
                slate = (dt.datetime.fromisoformat(str(res["games"][0]["start"]).replace("Z", "+00:00")).astimezone(ET).date().isoformat() if res["games"] else None)
                muse_props, muse_presented = muse_board_presented(slate)
                if muse_presented:
                    have = {p["id"] for p in log_props_list}
                    log_props_list += [p for p in muse_props
                                       if p["id"] in muse_presented and p["id"] not in have]
                    presented = {**presented, **muse_presented}
                    print(f"  muse board presented picks logged: {len(muse_presented)}")
            pick_ids = log_pick_ids(picks, presented)
            print(f"  presented picks logged: {len(presented)} (headline {len(picks)})")
            if age_min > MAX_LOG_AGE_MIN:
                # Stale lines: model rows are not refreshed from old prices,
                # but legs the app is presenting right now still log at the
                # presented number — skipping all logging on stale evenings
                # was the other half of the Dec 19, 2026 gap.
                print(f"  lines are {age_min:.0f} min old (limit {MAX_LOG_AGE_MIN}); logging presented picks only")
                picks_log.log_props(lg, log_props_list, pick_ids, res["stats_through"],
                                    presented=presented, only_ids=pick_ids)
            else:
                picks_log.log_props(lg, log_props_list, pick_ids, res["stats_through"],
                                    presented=presented)
        except Exception as e:   # logging must never break the app build
            print("  pick log failed:", e)
        cons = consistency(lg, res)
        snap = str(res["cur"].snapshot_utc.max())
        data["meta"]["leagues"].append(lg)
        data["meta"][f"{lg}_odds_snapshot"] = snap
        data["meta"][f"{lg}_stats_through"] = res["stats_through"]
        # slate date = ET calendar date of the earliest upcoming game,
        # so after midnight it names the upcoming slate, not yesterday.
        data["meta"][f"{lg}_slate_date"] = (dt.datetime.fromisoformat(str(res["games"][0]["start"]).replace("Z", "+00:00")).astimezone(ET).date().isoformat() if res["games"] else None)
        pids = {p["id"] for p in picks}
        data["lg"][lg] = {"scope": scope, "news": news, "zones": res["zones"], "dots": res["dots"], "pos_grid": res["pos_grid"], "props": res["props"], "games": res["games"], "injuries": res["inj"], "picks": [p["id"] for p in picks],
                          "parlays": build_parlays(picks, res["props"]), "consistency": cons, "game_lines": game_lines(res, lg),
                          "full_pass": sum(1 for p in picks if p["m"][p["side"]]["full"]), "ask_players": __import__("ask_data").ask_players(lg)}
        print(f"  picks {len(picks)} (full pass {data['lg'][lg]['full_pass']}), consistency rows {len(cons)}")
    APP.mkdir(exist_ok=True)
    tmp = APP / "data.js.tmp"
    tmp.write_text("window.PROP_DATA = " + json.dumps(clean(data), separators=(",", ":")) + ";\n")
    os.replace(tmp, APP / "data.js")      # atomic: the app never sees a half-written data file
    gen = data.get("meta", {}).get("generated")
    if gen:                                  # tiny file the page checks before downloading the big data.js
        vt = APP / "version.json.tmp"; vt.write_text(json.dumps({"generated": gen})); os.replace(vt, APP / "version.json")
    print("wrote", APP / "data.js", round((APP / "data.js").stat().st_size / 1e6, 1), "MB")
    # History wiring (Dec 18 v4): regenerate tonight's h2h/similar file on
    # every board build so it can never sit on a stale slate; refresh the
    # 5-year players file when its stamp is missing or >7 days old.
    # NOTE: workflow commit step must include history-*.js for CI builds
    # to publish these (PAT cannot edit workflow files); Muse crons push
    # them via push-file after dispatch until then.
    try:
        import build_history_tonight as _bht
        _bht.main()
    except Exception as _e:
        print(f"history-tonight regen failed (keeping previous): {_e}")
    try:
        import re as _re
        _hp = APP / "history-players.js"
        _gen = None
        if _hp.exists():
            _m = _re.search(r'"generated":\s*"([^"]+)"', _hp.read_text()[:2000])
            _gen = _m.group(1) if _m else None
        _stale = True
        if _gen:
            _stale = (dt.datetime.now(dt.timezone.utc)
                      - dt.datetime.fromisoformat(_gen)).days >= 7
        if _stale:
            import build_history_players as _bhp
            _bhp.main()
    except Exception as _e:
        print(f"history-players regen failed (keeping previous): {_e}")
