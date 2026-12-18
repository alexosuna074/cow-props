"""Pick/model log + automatic grading. The log is the honest scoreboard: every prop's recommended side is recorded before tip,
frozen at game start, graded from the box score after the game, and summarised into app/record.js."""
import json
import os
import datetime as dt
from pathlib import Path
import numpy as np
import pandas as pd

from tracker import model_ver, tracker_payload
from heal_record import heal_record
ROOT = Path(__file__).resolve().parent.parent
LOG = ROOT / "picks" / "model_log.csv"
OUT = (ROOT if (ROOT / "index.html").exists() else ROOT / "app") / "record.js"
COLS = ["logged_at", "lg", "id", "start", "player", "pid", "team", "opp", "stat", "label", "side", "line", "odds", "book", "p", "edge", "score",
        "passes", "nfilters", "full", "is_pick", "after", "fails", "band", "result", "actual", "profit10", "graded_at", "reason",
        # CLV: the line/price when the leg was FIRST recommended on this side, and the closing (last pre-tip) main line and no-vig price
        "market", "pick_line", "pick_odds", "pick_at", "close_line", "close_odds", "close_fair", "clv_line", "clv_prob", "close_at",
        # calibration inputs: raw model probability, market no-vig price, and the score components
        "raw", "fair", "h10", "margin_pct", "pass_ratio", "tier", "raw_score",
        # ranking-time context: tier name, the minutes range the probability was integrated over, and whether the injury sources disagreed
        "tier_label", "min_proj", "min_low", "min_high", "inj_disagree",
        # which version of the model rules produced this leg (hash of the rule files): lets the Tracker compare results before and after a parameter change
        "model_ver"]


FIRST = ROOT / "picks" / "first_seen.csv"
PRESENTED = ROOT / "picks" / "presented_log.csv"
CLV_MAX_CLOSE_AGE_H = 12  # close must be last pre-tip snapshot, after pick, within 12h of tip

# Cold-cache guard: picks/ is gitignored and lives in Actions cache. Create
# it and seed missing files from samples/ so a cold cache cannot crash grading.
(ROOT / "picks").mkdir(parents=True, exist_ok=True)
_seed = ROOT / "samples" / "picks"
if _seed.is_dir():
    import shutil as _shutil
    for _f in _seed.iterdir():
        if _f.is_file() and not (ROOT / "picks" / _f.name).exists():
            _shutil.copy2(_f, ROOT / "picks" / _f.name)


def record_first_seen(lg, props, t):
    """Append-only: the line a leg showed the FIRST time it was seen on a side. Never overwritten, so later moves cannot erase the original number.
    Seeded once from the log's pick_line for legs already logged."""
    cols = ["lg", "id", "side", "line", "at", "start"]
    fs = pd.read_csv(FIRST) if FIRST.exists() else pd.DataFrame(columns=cols)
    if not FIRST.exists() and LOG.exists():
        old = pd.read_csv(LOG, usecols=["lg", "id", "side", "pick_line", "pick_at", "start"]).dropna(subset=["pick_line"]).drop_duplicates(["id", "side"], keep="first")
        fs = old.rename(columns={"pick_line": "line", "pick_at": "at"})[cols]
    have = set(zip(fs.id, fs.side))
    new = [{"lg": lg, "id": p["id"], "side": p["side"], "line": p["line"], "at": t.isoformat(timespec="seconds"), "start": p["start"]} for p in props if (p["id"], p["side"]) not in have]
    if new or not FIRST.exists():
        _atomic(pd.concat([fs, pd.DataFrame(new, columns=cols)], ignore_index=True), FIRST)


def record_presented(lg, props, pick_ids, t):
    """Append-only presented-pick event log (Dec 18 v4): once a leg is
    presented as a Cow pick it is recorded forever with the line/price at
    presentation; later board refreshes, demotions or side flips can
    never erase it. Existing (lg,id,side) rows are never rewritten."""
    cols = ["lg", "id", "side", "player", "stat", "label", "line", "odds", "start", "presented_at"]
    path = PRESENTED
    path.parent.mkdir(parents=True, exist_ok=True)
    have = set()
    if path.exists():
        try:
            old = pd.read_csv(path, usecols=["lg", "id", "side"])
            have = set(zip(old.lg, old.id, old.side))
        except Exception:
            have = set()
    new = []
    for pr in props:
        if pr["id"] not in pick_ids:
            continue
        key = (lg, pr["id"], pr["side"])
        if key in have:
            continue
        m = pr["m"][pr["side"]]
        new.append({"lg": lg, "id": pr["id"], "side": pr["side"], "player": pr.get("player"),
                    "stat": pr.get("stat"), "label": pr.get("label"), "line": pr["line"],
                    "odds": m.get("odds"), "start": pr.get("start"),
                    "presented_at": t.isoformat(timespec="seconds")})
    if new:
        mode = "a" if path.exists() else "w"
        pd.DataFrame(new, columns=cols).to_csv(path, mode=mode, header=(mode == "w"), index=False)
    return len(new)


def first_seen_lines(lg):
    """{id: {line, side, at}} = the line each still-unplayed leg showed when it was FIRST seen on that side."""
    if not FIRST.exists():
        return {}
    fs = pd.read_csv(FIRST)
    st = pd.to_datetime(fs.start, utc=True, errors="coerce")
    fs = fs[(fs.lg == lg) & (st > now())].drop_duplicates(["id", "side"], keep="first")
    return {r.id + "|" + r.side: {"line": float(r.line), "side": r.side, "at": r.at} for r in fs.itertuples()}


def now():
    return dt.datetime.now(dt.timezone.utc)


def _atomic(df, path):
    tmp = path.with_name(path.name + ".tmp")
    df.to_csv(tmp, index=False)
    os.replace(tmp, path)


def log_props(lg, props, pick_ids, after):
    """Record every prop's recommended side. Rows for games that have not started are refreshed; started games are frozen.
    The pick-time line/price is kept from the first time the leg was recommended on this side (refreshes do not overwrite it)."""
    t = now()
    MODEL_VER = model_ver()
    record_first_seen(lg, props, t)
    record_presented(lg, props, pick_ids, t)
    cur = pd.read_csv(LOG) if LOG.exists() else pd.DataFrame(columns=COLS)
    for c in COLS:
        if c not in cur:
            cur[c] = np.nan
    st = pd.to_datetime(cur.start, utc=True, errors="coerce")
    keep = cur[(cur.lg != lg) | (st <= t) | cur.result.notna()]
    prev = cur[(cur.lg == lg) & ~cur.index.isin(keep.index)].drop_duplicates("id", keep="last").set_index("id")
    rows = []
    for p in props:
        m = p["m"][p["side"]]
        h = p["hit"][p["side"]]["l10"]
        row = {"logged_at": t.isoformat(timespec="seconds"), "lg": lg, "id": p["id"], "start": p["start"], "player": p["player"], "pid": str(p["pid"]),
               "team": p["team"], "opp": p["opp"], "stat": p["stat"], "label": p["label"], "side": p["side"], "line": p["line"], "odds": m["odds"],
               "book": p["best"][p["side"]][1], "p": round(m["p"], 4), "edge": round(m["edge"], 4), "score": p.get("score"), "passes": m["passes"],
               "nfilters": len(m["F"]) + len(m["H"]), "full": int(m["full"]), "is_pick": int(p["id"] in pick_ids), "after": after,
               "fails": " ".join(f["id"] for f in m["F"] + m["H"] if f["pass"] is False) or "none", "band": int((p.get("score") or 0) // 5 * 5),
               "market": p.get("market"), "pick_line": p["line"], "pick_odds": m["odds"], "pick_at": t.isoformat(timespec="seconds"),
               "raw": round(m.get("raw", m["p"]), 4), "fair": round(m.get("fair", np.nan), 4), "h10": round(h[0] / h[1], 3) if h and h[1] else np.nan,
               "margin_pct": (m.get("margin") or {}).get("pct"), "pass_ratio": round(m["passes"] / max(1, len(m["F"]) + len(m["H"])), 3), "tier": p.get("tier"), "raw_score": p.get("raw"), "tier_label": p.get("tier_label"),
               "min_proj": ((p.get("ctx") or {}).get("pm") or {}).get("proj"), "min_low": ((p.get("ctx") or {}).get("pm") or {}).get("low"),
               "min_high": ((p.get("ctx") or {}).get("pm") or {}).get("high"), "inj_disagree": int(bool((p.get("inj_x") or {}).get("disagree"))), "model_ver": MODEL_VER}
        if p["id"] in prev.index:
            # Append-only presented picks: a leg once presented stays a pick
            # even if a later refresh demotes it or flips its side.
            if pd.notna(prev.loc[p["id"], "is_pick"]) and int(prev.loc[p["id"], "is_pick"]) == 1:
                row["is_pick"] = 1
            if prev.loc[p["id"], "side"] == p["side"] and pd.notna(prev.loc[p["id"], "pick_line"]):
                for c in ("pick_line", "pick_odds", "pick_at"):
                    row[c] = prev.loc[p["id"], c]
        rows.append(row)
    new = pd.DataFrame(rows, columns=COLS)
    # never overwrite a row that already started: drop new rows whose id is frozen
    frozen = set(keep.id)
    new = new[~new.id.isin(frozen)]
    out = pd.concat([keep[COLS], new], ignore_index=True)
    _atomic(out, LOG)
    return len(new)


def _prob(o):
    o = float(o)
    return 100 / (o + 100) if o > 0 else -o / (-o + 100)


def closing_lines(lg_rows=None):
    """Fill the closing line for every started leg: the main line and no-vig price in the LAST odds snapshot taken before tip.
    clv_line = points gained vs the close (over: close - pick; under: pick - close).
    clv_prob = closing no-vig probability of our side minus the implied probability of the pick price, only when the close is at the same number.
    Positive = beat the closing line. Nothing is invented: a leg with no pre-tip snapshot keeps an empty close."""
    import odds as O
    if not LOG.exists():
        return 0
    df = pd.read_csv(LOG, dtype={"pid": str})
    for c in COLS:
        if c not in df:
            df[c] = np.nan
    df["close_at"] = df.close_at.astype(object)
    t = now()
    st = pd.to_datetime(df.start, utc=True, errors="coerce")
    need = df[(st <= t) & df.close_line.isna() & df.market.notna() & df.pick_line.notna()]
    if need.empty:
        return 0
    n = 0
    for lg, part in need.groupby("lg"):
        hist = sorted((ROOT / "odds" / lg / "history").glob("*_props.csv.gz"))
        snaps = []
        for f in hist[-200:]:
            try:
                s = pd.read_csv(f, low_memory=False, usecols=lambda c: c in {"snapshot_utc", "game_id", "player", "player_id", "player_team", "position", "market", "line",
                                                                              "side", "odds", "book", "is_alt", "is_live", "line_status", "league", "away", "home", "market_group"})
            except Exception:
                continue
            if len(s):
                snaps.append((pd.to_datetime(s.snapshot_utc.iloc[0], utc=True), s))
        for i, r in part.iterrows():
            start = pd.to_datetime(r.start, utc=True)
            gid = int(str(r.id).split("-")[1])
            pick_at = pd.to_datetime(r.get("pick_at"), utc=True, errors="coerce")
            # Close = LAST pre-tip snapshot, only if taken after the pick
            # was made and within CLV_MAX_CLOSE_AGE_H of tip. An afternoon
            # snapshot from before the pick is not a close.
            pre = [(ts, s) for ts, s in snaps if ts < start
                   and ts >= start - pd.Timedelta(hours=CLV_MAX_CLOSE_AGE_H)
                   and (pd.isna(pick_at) or ts > pick_at)]
            if not pre:
                continue
            ts, s = pre[-1]
            sub = s[(s.game_id == gid) & (s.player == r.player) & (s.market == r.market)]
            if sub.empty:
                continue
            bl = O.best_lines(sub)
            mn = bl[bl.is_main_line] if len(bl) else bl
            if mn.empty:
                continue
            c = mn.iloc[0]
            fo = _prob(c.avg_over_odds) / (_prob(c.avg_over_odds) + _prob(c.avg_under_odds))
            fair_side = fo if r.side == "over" else 1 - fo
            cl = float(c.line)
            df.loc[i, "close_line"] = cl
            df.loc[i, "close_odds"] = c.avg_over_odds if r.side == "over" else c.avg_under_odds
            df.loc[i, "close_fair"] = round(fair_side, 4)
            df.loc[i, "clv_line"] = (cl - r.pick_line) if r.side == "over" else (r.pick_line - cl)
            df.loc[i, "clv_prob"] = round(fair_side - _prob(r.pick_odds), 4) if cl == float(r.pick_line) else np.nan
            df.loc[i, "close_at"] = ts.isoformat()
            n += 1
    _atomic(df, LOG)
    return n


ERRORS = ROOT / "picks" / "grade_errors.json"
MIN_TEAM_MINUTES = 230       # an NBA box score with fewer total team minutes is partial (regulation is 240)
MIN_TEAM_ROWS_NFL = 20


def et_date(start):
    """US Eastern calendar date (yyyymmdd) of a UTC tip time: the date the box scores are filed under."""
    return int(pd.to_datetime(start, utc=True).tz_convert("America/New_York").strftime("%Y%m%d"))


def nfl_season(start):
    t = pd.to_datetime(start, utc=True)
    return t.year if t.month >= 3 else t.year - 1


def grading_rows(lg):
    """Box-score rows INCLUDING did-not-play rows (the modelling loader drops them, which would make DNP detection impossible)."""
    import props_data as D
    if lg == "nba":
        pg = pd.read_csv(D.BASE / "nba/player_games.csv")
        pg["threes"] = pg.threePointFieldGoalsMade
        pg["pra"], pg["pr"], pg["pa"], pg["ra"] = pg.points + pg.rebounds + pg.assists, pg.points + pg.rebounds, pg.points + pg.assists, pg.rebounds + pg.assists
        pg["stocks"] = pg.steals + pg.blocks
        pg["dnp_flag"] = (pg.role == "dnp") | (pg.minutes.fillna(0) == 0) | pg.dnp.fillna(False).astype(bool)
        pg = pg.rename(columns={"player_id": "pid", "game_id": "gid"})
    else:
        pg = pd.read_csv(D.BASE / "nfl/players_weekly.csv", low_memory=False)
        pg = pg[pg.season_type == "REG"].copy()
        pg["rr_yards"] = pg.rushing_yards + pg.receiving_yards
        pg["pr_yards"] = pg.passing_yards + pg.rushing_yards
        pg["dnp_flag"] = False
        pg = pg.rename(columns={"week": "wk"})
        pg["gid"] = pg.game_id
        pg["opp"] = pg.opponent_team if "opponent_team" in pg else pg.opp
    pg["pid"] = pg.pid.astype(str) if "pid" in pg else pg.player_id.astype(str)
    return pg


def box_complete(pg, lg, rows_game):
    """A game is only gradeable if BOTH teams' box scores are present and complete."""
    teams = rows_game.team.nunique()
    if teams < 2:
        return False, "only one team's box score is present"
    if lg == "nba":
        tm = rows_game.groupby("team").minutes.sum()
        if (tm < MIN_TEAM_MINUTES).any():
            return False, f"partial box score (team minutes {tm.min():.0f} < {MIN_TEAM_MINUTES})"
    else:
        if (rows_game.groupby("team").size() < MIN_TEAM_ROWS_NFL).any():
            return False, "partial box score (too few player rows)"
    return True, ""


def _result_profit(act, line, side, odds):
    res = "push" if act == line else ("win" if (act > line) == (side == "over") else "loss")
    if odds is None or pd.isna(odds) or float(odds) == 0:
        return res, np.nan  # odds unknown: W-L counts, profit never invented
    o = float(odds)
    dec = 1 + (o / 100 if o > 0 else 100 / -o)
    return res, round(10 * (dec - 1) if res == "win" else (-10.0 if res == "loss" else 0.0), 2)


def _pick_line_odds(r):
    line = r.get("pick_line")
    odds = r.get("pick_odds")
    return (float(line) if pd.notna(line) else float(r.line),
            odds if pd.notna(odds) else r.get("odds"))


def grade():
    """Grade only verified-final games, matched by exact game identity (NBA: ET game date + team + opponent; NFL: season + opponent + the first week after logging).
    A missing actual stat, a missing/partial box score or an unmatched player is never graded: it is reported in picks/grade_errors.json (and in the Record tab)."""
    if not LOG.exists():
        return 0
    df = pd.read_csv(LOG, dtype={"pid": str})
    for c in COLS:
        if c not in df:
            df[c] = np.nan
    for c in ("result", "graded_at", "reason"):
        df[c] = df[c].astype(object)
    t = now()
    n, errors = 0, []
    # Correction pass (Dec 18 v4): legs already graded at the FINAL board
    # line are re-graded at the pick line/price they were recommended at.
    for i, r in df[df.result.isin(["win", "loss", "push"]) & df.actual.notna()].iterrows():
        if pd.isna(r.get("pick_line")):
            continue
        line, odds = _pick_line_odds(r)
        res, profit = _result_profit(float(r.actual), line, r.side, odds)
        # keep odds-unknown backfill profit empty
        if pd.isna(r.get("pick_odds")) and pd.isna(r.get("odds")):
            profit = np.nan
        if res != r.result or (pd.notna(profit) and (pd.isna(r.profit10) or abs(float(r.profit10) - profit) > 0.005)):
            df.loc[i, ["result", "profit10"]] = [res, profit]
            n += 1
    cache = {lg: grading_rows(lg) for lg in df.lg.unique()}
    for i, r in df[df.result.isna()].iterrows():
        start = pd.to_datetime(r.start, utc=True, errors="coerce")
        if pd.isna(start) or start > t:
            continue
        pg = cache[r.lg]
        _gl, _go = _pick_line_odds(r)
        label = f"{r.player} {r.side} {_gl} {r.label} ({r.team} vs {r.opp}, {str(r.start)[:10]})"
        if r.lg == "nba":
            g = pg[(pg.date == et_date(r.start)) & (pg.team == r.team) & (pg.opp == r.opp)]
        else:
            g = pg[(pg.season == nfl_season(r.start)) & (pg.team == r.team) & (pg.opp == r.opp) & (pg.wk > r["after"])]
            if len(g):
                g = g[g.wk == g.wk.min()]
        if g.empty:
            # no box score for this team on that date: not final yet, OR the team/opponent code is wrong. Surface it, never void silently.
            known = pg[(pg.pid == r.pid)]
            if (t - start).total_seconds() > 36 * 3600:
                why = "no box score found for this game 36h+ after tip" + ("" if len(known) else f"; player id {r.pid} has never appeared in box scores (id/team code mismatch?)")
                errors.append({"id": r.id, "pick": label, "error": why})
            continue
        ok, why = box_complete(pg, r.lg, pg[(pg.gid == g.gid.iloc[0])] if r.lg == "nba" else pg[(pg.season == g.season.iloc[0]) & (pg.wk == g.wk.iloc[0]) & (pg.team.isin([r.team, r.opp]))])
        if not ok:
            errors.append({"id": r.id, "pick": label, "error": why})
            continue
        me = g[g.pid == r.pid]
        if me.empty:
            if r.lg == "nba":
                errors.append({"id": r.id, "pick": label, "error": f"player id {r.pid} not in the {r.team} box score for a final game"})
                continue
            df.loc[i, ["result", "actual", "profit10", "graded_at", "reason"]] = ["void", np.nan, 0.0, t.isoformat(timespec="seconds"), "no stat line in the final box score (did not play)"]
            n += 1
            continue
        row = me.iloc[0]
        if bool(row["dnp_flag"]):
            df.loc[i, ["result", "actual", "profit10", "graded_at", "reason"]] = ["void", np.nan, 0.0, t.isoformat(timespec="seconds"),
                                                                              f"DNP: {row.get('dnp_reason') if pd.notna(row.get('dnp_reason')) else 'did not play'}"]
            n += 1
            continue
        act = row.get(r.stat)
        if act is None or pd.isna(act):
            errors.append({"id": r.id, "pick": label, "error": f"stat {r.stat} is missing in the box score; waiting, not graded"})
            continue
        act = float(act)
        res, profit = _result_profit(act, _gl, r.side, _go)  # grade at pick line/price, never final line
        df.loc[i, ["result", "actual", "profit10", "graded_at"]] = [res, act, profit, t.isoformat(timespec="seconds")]
        n += 1
    tmp = LOG.with_name(LOG.name + ".tmp")
    df.to_csv(tmp, index=False)
    os.replace(tmp, LOG)
    ERRORS.write_text(json.dumps(errors, indent=1))
    for e in errors[:20]:
        print("  GRADE ERROR:", e["pick"], "-", e["error"])
    return n


# Dec 15, 2026 Cow's Cards legs Alejandro pulled from the app (went 4/4).
# Only headline picks were logged as is_pick then, so the record missed them;
# Alejandro ordered them added Dec 16. Durable backfill: mark the logged
# model-side rows as picks wherever the log lives (CI cache included).
# Lines are the card lines; odds/profit stay at the logged model-side price
# (Wembanyama logged 31.5/-110, card showed 32.5 — win either way, 39 pts).
CARD_PICK_BACKFILL = [
    {"id": "nba-295567-5104157-points", "player": "Victor Wembanyama", "side": "over", "line": 32.5, "actual": 39.0},
    {"id": "nba-295567-4845367-threes", "player": "Stephon Castle", "side": "over", "line": 1.5, "actual": 3.0},
    {"id": "nba-295567-3992-pa", "player": "James Harden", "side": "over", "line": 23.5, "actual": 33.0},
    {"id": "nba-295568-4683678-rebounds", "player": "Scoot Henderson", "side": "over", "line": 2.5, "actual": 4.0},
    # Added Dec 16 at Alejandro's order: presented in the app/agreed card
    # earlier Dec 15, dropped pre-tip after Harper ruled out; still counts.
    {"id": "nba-295567-4592479-pra", "player": "Julian Champagnie", "side": "under", "line": 17.5, "actual": 12.0},
    # Added Dec 16: Alejandro supplied the line ("His line was 7.5 he got
    # 6 you gave it to me"). Carter Bryant final Dec 15: 5 pts / 3 reb /
    # 3 ast, so Reb+Ast = 6. No recorded odds exist for this leg (no Dec 15
    # Carter Bryant prop rows in the log/odds history): odds stay unknown,
    # excluded from ROI/profit, counts in win-loss only. No row existed, so
    # apply_card_pick_backfill inserts one (insert=True).
    {"id": "nba-295567-5061568-ra", "player": "Carter Bryant", "side": "under", "line": 7.5, "actual": 6.0,
     "stat": "ra", "label": "Reb+Ast", "insert": True, "odds_unknown": True},
]


def apply_card_pick_backfill(df):
    """Mark Dec 15 card legs as picks (dedupe: same row, never a second copy).
    Legs with insert=True and no logged row (Carter Bryant under 7.5 Reb+Ast:
    user-supplied line, actual 6, odds unknown) get one synthetic graded row
    so they count in win-loss; odds/profit10 stay NaN, never invented.
    Returns (df, n_marked). Persists to LOG so the cache keeps it."""
    n = 0
    for leg in CARD_PICK_BACKFILL:
        m = (df.id == leg["id"]) & (df.side == leg["side"])
        if m.any():
            if not (df.loc[m, "is_pick"] == 1).all():
                df.loc[m, "is_pick"] = 1
                n += int(m.sum())
        elif leg.get("insert"):
            row = {c: None for c in df.columns}
            row.update({"logged_at": "2026-12-15T16:22:04+00:00", "lg": "nba", "id": leg["id"],
                        "start": "2026-12-16T01:00:00.000Z", "player": leg["player"], "pid": "5061568",
                        "team": "SA", "opp": "CLE", "stat": leg["stat"], "label": leg["label"],
                        "side": leg["side"], "line": leg["line"], "odds": None, "book": None,
                        "full": 0, "is_pick": 1, "result": "win" if leg["actual"] < leg["line"] else "loss",
                        "actual": leg["actual"], "profit10": None,
                        "graded_at": "2026-12-16T17:30:00+00:00",
                        "reason": "card_backfill_user_supplied_line_odds_unknown"})
            df = pd.concat([df, pd.DataFrame([row])], ignore_index=True)
            n += 1
    if n and LOG.exists():
        _atomic(df, LOG)
    return df, n


def _agg(d):
    g = d[d.result.isin(["win", "loss"])]
    if g.empty:
        return {"n": 0}
    priced = g[g.profit10.notna()]  # odds-unknown backfill legs count in W-L, never in ROI
    return {"n": int(len(g)), "w": int((g.result == "win").sum()), "pct": round(float((g.result == "win").mean()), 3), "profit10": round(float(priced.profit10.sum()), 2),
            "roi": round(float(priced.profit10.sum() / (10 * len(priced))), 3) if len(priced) else 0.0,
            "roi_n": int(len(priced)), "avg_p": round(float(g.p.mean()), 3) if g.p.notna().any() else 0.0}


def _clv_one(g):
    g = g[g.clv_line.notna()]
    if g.empty:
        return {"n": 0}
    pr = g.clv_prob.dropna()
    return {"n": int(len(g)), "avg_line": round(float(g.clv_line.mean()), 3), "beat_line": round(float((g.clv_line > 0).mean()), 3),
            "same_line_n": int(len(pr)), "avg_prob": round(float(pr.mean()), 4) if len(pr) else None, "beat_prob": round(float((pr > 0).mean()), 3) if len(pr) else None}


def clv_valid_mask(df):
    """A close counts only if captured after the pick and within
    CLV_MAX_CLOSE_AGE_H before tip (Dec 18 v4). Stale/afternoon or
    pre-pick snapshots are excluded from every CLV rate, labeled via
    n_no_close / n_excluded_stale_close, never silently counted."""
    if df is None or df.empty or "close_line" not in df:
        return pd.Series(False, index=getattr(df, "index", []))
    close_at = pd.to_datetime(df.get("close_at"), utc=True, errors="coerce") if "close_at" in df else pd.Series(pd.NaT, index=df.index)
    pick_at = pd.to_datetime(df.get("pick_at"), utc=True, errors="coerce") if "pick_at" in df else pd.Series(pd.NaT, index=df.index)
    start = pd.to_datetime(df.get("start"), utc=True, errors="coerce") if "start" in df else pd.Series(pd.NaT, index=df.index)
    return (df.close_line.notna() & close_at.notna() & pick_at.notna() & start.notna()
            & (close_at > pick_at) & (close_at < start)
            & (close_at >= start - pd.Timedelta(hours=CLV_MAX_CLOSE_AGE_H)))


CLV_DEFINITION = ("Close = last pre-tip odds snapshot taken after the pick was made "
                  f"and within {CLV_MAX_CLOSE_AGE_H}h of tip; legs without such a snapshot "
                  "are excluded from CLV rates (no close captured).")


def _clv_summary(df):
    """Closing-line value: the primary health metric. Recommended legs (top picks) and every logged leg, by market and by score band."""
    if "clv_line" not in df:
        return {"picks": {"n": 0}, "all": {"n": 0}, "by_market": {}, "by_band": {}}
    c = df[df.clv_line.notna() & clv_valid_mask(df)]
    return {"definition": CLV_DEFINITION, "n_excluded_stale_close": int((df.clv_line.notna() & ~clv_valid_mask(df)).sum()),
            "picks": _clv_one(c[c.is_pick == 1]), "all": _clv_one(c), "by_market": {k: _clv_one(g) for k, g in c.groupby("label")},
            "by_band": {f"{int(k)}-{int(k) + 5}": _clv_one(g) for k, g in c.groupby("band")}}


def _weekly(gr, df):
    """Self-report for the last 7 days of graded legs: record, ROI, and what the model got wrong most. Empty until games are graded."""
    if gr.empty:
        return {"n": 0}
    ga = pd.to_datetime(gr.graded_at, utc=True, errors="coerce")
    st = pd.to_datetime(gr.start, utc=True, errors="coerce")
    # Cow era only (Dec 15, 2026): weekly self-report never counts pre-Cow legs.
    w = gr[(ga >= now() - pd.Timedelta(days=7)) & (st >= pd.Timestamp("2026-12-15T05:00:00Z"))]
    w = w[w.result.isin(["win", "loss"])]
    if w.empty:
        return {"n": 0}
    pk = w[w.is_pick == 1]
    # include_groups needs pandas >= 2.2; local VM ships 2.1.4 (Dec 16, 2026)
    _f = lambda g: pd.Series({"n": len(g), "pct": float((g.result == "win").mean()), "avg_p": float(g.p.mean())})
    try:
        by = w.groupby("label").apply(_f, include_groups=False)
    except TypeError:
        by = w.groupby("label").apply(_f)
    by = by[by.n >= 5]
    miss = by.assign(gap=by.avg_p - by.pct).sort_values("gap", ascending=False).head(3)
    return {"n": int(len(w)), "pct": round(float((w.result == "win").mean()), 3), "avg_p": round(float(w.p.mean()), 3), "picks": _agg(pk),
            "overrated": [{"label": k, "n": int(r.n), "pct": round(float(r.pct), 3), "avg_p": round(float(r.avg_p), 3)} for k, r in miss.iterrows() if r.gap > 0.03]}


def _by_tier(gr):
    """Hit rate by veto tier: all-pass (no veto, no cap) vs capped vs excluded. If excluded legs hit as often as all-pass legs the vetoes are wrong;
    if capped legs underperform, the caps are right."""
    if "tier" not in gr or gr.tier.isna().all():
        return {}
    names = {0: "All-pass (no veto, no cap)", 1: "Capped (Tier B)", 2: "Excluded (Tier A)"}
    return {names[int(k)]: _agg(g) for k, g in gr.groupby("tier") if int(k) in names}


def _calibration(gr):
    """Predicted probability vs actual hit rate in 5-point bins (win/loss only), for the calibration chart."""
    g = gr[gr.result.isin(["win", "loss"])]
    out = []
    for lo in np.arange(0.40, 0.80, 0.05):
        b = g[(g.p >= lo) & (g.p < lo + 0.05)]
        if len(b):
            out.append({"bin": f"{int(lo * 100)}-{int(lo * 100) + 5}", "pred": round(float(b.p.mean()), 3), "actual": round(float((b.result == "win").mean()), 3), "n": int(len(b))})
    return out


SCORE_BANDS = [(0, 60, "under 60"), (60, 70, "60-69 (capped / excluded)"), (70, 80, "70-79 (minor fail)"), (80, 90, "80-89 (clean)"), (90, 101, "90+ (clean)")]


def weekly_report(df):
    """Hit rate by tier and by displayed-score band, and model probability vs actual, for legs whose games finished in the last 7 days.
    Graded only from final box scores (grade() is the only writer of `result`). Written to picks/weekly_report.md and returned for the Record tab.
    Shrinkage is never refit here: calibrate.py does that, and only at 300+ graded legs."""
    gr = df[df.result.isin(["win", "loss"])].copy()
    st = pd.to_datetime(gr.start, utc=True, errors="coerce")
    # Cow era only (Dec 15, 2026), same rule as the grade.
    era_start = pd.Timestamp("2026-12-15T05:00:00Z")
    era = gr[st >= era_start]  # Cow era only: pre-Cow legs count nowhere in this report
    w = gr[st >= max(now() - pd.Timedelta(days=7), era_start)]
    cal = json.loads((ROOT / "picks" / "calibration.json").read_text()) if (ROOT / "picks" / "calibration.json").exists() else {}
    out = {"generated": now().isoformat(timespec="seconds"), "n_week": int(len(w)), "n_all_graded": int(len(era)), "since": "2026-12-15", "shrink": cal.get("shrink", 0.5),
           "shrink_applied": bool(cal.get("applied")), "refit_needs": max(0, 300 - int(len(era)))}

    def line(g):
        a = _agg(g)
        return a if a["n"] else {"n": 0}
    names = {0: "Clean / minor fail (no cap)", 1: "Capped (Tier B)", 2: "Excluded (Tier A)"}
    out["by_tier"] = {names[int(k)]: line(g) for k, g in w.groupby("tier") if pd.notna(k) and int(k) in names} if "tier" in w else {}
    out["by_label"] = {str(k): line(g) for k, g in w.groupby("tier_label") if pd.notna(k)} if "tier_label" in w else {}
    out["by_score"] = {name: line(w[(w.score >= lo) & (w.score < hi)]) for lo, hi, name in SCORE_BANDS if len(w[(w.score >= lo) & (w.score < hi)])}
    out["by_prob"] = {}
    for lo in np.arange(0.40, 0.80, 0.05):
        b = w[(w.p >= lo) & (w.p < lo + 0.05)]
        if len(b):
            out["by_prob"][f"{int(lo * 100)}-{int(lo * 100) + 5}%"] = {"n": int(len(b)), "model": round(float(b.p.mean()), 3), "actual": round(float((b.result == "win").mean()), 3)}
    L = [f"# Weekly report (games finished in the last 7 days; generated {out['generated']})", "",
         f"Graded legs this week: {out['n_week']} (Cow era since Dec 15, 2026: {out['n_all_graded']}; pre-Cow legs excluded). Shrink {out['shrink']} ({'fitted' if out['shrink_applied'] else 'default; refit only after 300 graded legs, ' + str(out['refit_needs']) + ' to go'}).", ""]
    for title, d in (("By tier", out["by_tier"]), ("By tier label", out["by_label"]), ("By displayed score band", out["by_score"])):
        L += [f"## {title}", "", "| group | legs | hit rate | model said | ROI at $10 |", "|---|---|---|---|---|"]
        L += [f"| {k} | {v['n']} | {v['pct']:.0%} | {v['avg_p']:.0%} | {v['roi']:+.1%} |" for k, v in d.items() if v.get("n")] or ["| none graded yet | | | | |"]
        L.append("")
    L += ["## Model probability vs actual", "", "| model probability | legs | model said | actual |", "|---|---|---|---|"]
    L += [f"| {k} | {v['n']} | {v['model']:.0%} | {v['actual']:.0%} |" for k, v in out["by_prob"].items()] or ["| none graded yet | | | |"]
    (ROOT / "picks" / "weekly_report.md").write_text("\n".join(L) + "\n")
    return out


TIER_NAMES = {0: "Clean / minor fail (no cap)", 1: "Capped (Tier B)", 2: "Excluded (Tier A)"}


def beat_close(r):
    """True/False/None. A leg beats the close when the closing line moved toward its side vs the line it was ranked at (over: close higher; under: close lower),
    or the line is unchanged and the closing price for its side is worse than the price it was ranked at (closing no-vig probability of the side above the
    ranked price's implied probability). None = no close captured (or a same-line close with no usable price): excluded from every rate, never guessed."""
    if pd.isna(r.get("close_line")) or pd.isna(r.get("pick_line")):
        return None
    cl = r.get("clv_line")
    if pd.isna(cl):
        return None
    if cl > 0:
        return True
    if cl < 0:
        return False
    cp = r.get("clv_prob")
    return None if pd.isna(cp) else bool(cp > 0)


def _clv_group(g):
    g = g[g.beat.notna()]
    if g.empty:
        return {"n": 0}
    pr = g.clv_prob.dropna()
    return {"n": int(len(g)), "beat": round(float(g.beat.astype(float).mean()), 3), "avg_line": round(float(g.clv_line.mean()), 3),
            "avg_prob": round(float(pr.mean()), 4) if len(pr) else None}


def clv_payload(df, days=30):
    """Everything the CLV tab and the Grades tab need, from the log only. Legs that started but have no closing snapshot are listed as 'no close captured'."""
    if df is None or df.empty or "pick_line" not in df:
        return {"empty": True}
    t = now()
    d = df.copy()
    d["st"] = pd.to_datetime(d.start, utc=True, errors="coerce")
    d = d[(d.st <= t) & d.pick_line.notna()]
    if d.empty:
        return {"empty": True}
    d["date"] = d.st.dt.tz_convert("America/New_York").dt.strftime("%Y-%m-%d")
    d["beat"] = d.apply(beat_close, axis=1).astype(object)
    _valid = clv_valid_mask(d)
    d.loc[~_valid, "beat"] = None
    d["captured"] = _valid
    d["tier_name"] = d.tier.map(lambda x: TIER_NAMES.get(int(x)) if pd.notna(x) else "unknown")
    cap = d[d.beat.notna()]
    out = {"generated": t.isoformat(timespec="seconds"), "definition": CLV_DEFINITION,
           "n_started": int(len(d)), "n_no_close": int((~d.captured).sum()),
           "n_excluded_stale_close": int((d.close_line.notna() & ~d.captured).sum()), "n_rated": int(len(cap)),
           "overall": _clv_group(d), "picks": _clv_group(d[d.is_pick == 1]),
           "by_tier": {k: _clv_group(g) for k, g in d.groupby("tier_name")}, "by_market": {k: _clv_group(g) for k, g in d.groupby("label")}}
    series = []
    for day in sorted(d.date.unique())[-60:]:
        end = pd.Timestamp(day)
        row = {"date": day}
        for w in (7, 30):
            g = d[(pd.to_datetime(d.date) <= end) & (pd.to_datetime(d.date) > end - pd.Timedelta(days=w))]
            r = _clv_group(g)
            row[f"beat{w}"], row[f"clv{w}"], row[f"n{w}"] = r.get("beat"), r.get("avg_line"), r["n"]
        series.append(row)
    out["series"] = series
    cut = (t - pd.Timedelta(days=days)).isoformat()
    rec = d[d.st >= pd.Timestamp(cut)].sort_values("st", ascending=False)
    keep = ["id", "date", "player", "label", "side", "tier", "score", "p", "pick_line", "pick_odds", "close_line", "close_odds", "clv_line", "clv_prob", "result", "actual", "is_pick", "stat", "team", "opp"]
    keep = [c for c in keep if c in rec]
    rows = json.loads(rec[keep].assign(beat=rec.beat.map(lambda x: None if pd.isna(x) else bool(x)), captured=rec.captured, tier_name=rec.tier_name).to_json(orient="records"))
    for r in rows:     # the stored names the spec asked for, mapped from the log's columns
        r["line_at_rank"], r["price_at_rank"], r["closing_line"], r["closing_price"] = r.pop("pick_line", None), r.pop("pick_odds", None), r.pop("close_line", None), r.pop("close_odds", None)
    out["legs"] = rows
    return out


def grades_payload(df, day=None):
    """Every leg ranked for the most recent finished slate day (default: yesterday, or the latest earlier day in the log) with its result from the FINAL box score.
    result None = pending (not graded: the game is not final or the box score is incomplete), never assumed."""
    if df is None or df.empty:
        return {"empty": True}
    d = df.copy()
    d["st"] = pd.to_datetime(d.start, utc=True, errors="coerce")
    d["date"] = d.st.dt.tz_convert("America/New_York").dt.strftime("%Y-%m-%d")
    today = now().astimezone(__import__("zoneinfo").ZoneInfo("America/New_York")).strftime("%Y-%m-%d")
    days = sorted(x for x in d.date.dropna().unique() if x < today)
    day = day or (days[-1] if days else None)
    if not day:
        return {"empty": True, "note": "no finished slate day in the log yet"}
    g = d[d.date == day].copy()
    g["beat"] = g.apply(beat_close, axis=1).astype(object)
    g.loc[~clv_valid_mask(g), "beat"] = None
    g["tier_name"] = g.tier.map(lambda x: TIER_NAMES.get(int(x)) if pd.notna(x) else "unknown")
    gr = g[g.result.isin(["win", "loss"])]
    out = {"day": day, "n": int(len(g)), "graded": int(len(gr)), "pending": int((~g.result.isin(["win", "loss", "push", "void"])).sum()),
           "by_tier": {k: _agg(x) for k, x in g.groupby("tier_name") if _agg(x)["n"]}, "beat_close": _clv_group(g),
           "model_vs_actual": ({"model": round(float(gr.p.mean()), 3), "actual": round(float((gr.result == "win").mean()), 3), "n": int(len(gr))} if len(gr) else {"n": 0})}
    keep = ["id", "player", "label", "stat", "team", "opp", "side", "line", "pick_line", "tier", "tier_name", "score", "p", "close_line", "clv_line", "beat", "result", "actual", "is_pick"]
    g = g.sort_values("score", ascending=False)
    out["legs"] = json.loads(g[[c for c in keep if c in g]].assign(beat=g.beat.map(lambda x: None if pd.isna(x) else bool(x))).to_json(orient="records"))
    return out


def _read_record(path=None):
    """Parse a shipped record.js (window.RECORD = {...};) or return None."""
    try:
        t = (path or OUT).read_text().strip()
        t = t[len("window.RECORD = "):].rstrip().rstrip(";") if t.startswith("window.RECORD = ") else t
        d = json.loads(t)
        return d if isinstance(d, dict) and not d.get("empty") else None
    except Exception:
        return None


def _richer_agg(fresh, shipped):
    """Fresh aggregate wins only when at least as rich in BOTH n and wins:
    a partial cache missing Dec 15 can never downgrade 4-2 / card 4/4, and
    a divergent cache log (run 57: model 82/183 vs shipped 100/178, picks
    4-1 vs 4-2) can never overwrite the shipped record just by having
    more rows."""
    f, s = fresh or {"n": 0}, shipped or {"n": 0}
    if f.get("n", 0) < s.get("n", 0):
        return s
    if f.get("n", 0) == s.get("n", 0):
        return f  # same population, wins moved = correction (e.g. pick-line regrade); fresh wins
    # Growth: fresh wins unless wins collapsed (divergent cache population,
    # run 57 model 82/183 vs shipped 100/178). Small win drops from
    # pick-line corrections alongside new grading are allowed.
    return f if f.get("w", 0) >= s.get("w", 0) - 5 else s


def _record_needs_merge(shipped, fresh):
    """Merge (instead of fresh overwrite) when the fresh log is smaller
    than shipped OR any shipped Cow-era aggregate is richer than fresh.
    Run 57 bypassed the merge because the CI cache log had MORE rows
    (1,801 > 1,793) yet poorer aggregates, clobbering picks 4-2 -> 4-1
    and model 100/178 -> 82/183."""
    if not shipped or not fresh:
        return False
    if fresh.get("total_logged", 0) < shipped.get("total_logged", 0):
        return True
    se, fe = shipped.get("cow_era") or {}, fresh.get("cow_era") or {}
    for k in ("picks", "card_picks", "full_pass", "model"):
        if k == "picks" and se.get("picks_def") != fe.get("picks_def"):
            continue  # definition changed (rank<=8): smaller n is correct
        s, f = se.get(k) or {}, fe.get(k) or {}
        # Only a shipped aggregate with MORE legs needs merge protection.
        # Same-n wins moving is a correction (pick-line regrade) and a
        # fresh record with new fields (CLV definition) must publish.
        if s.get("n", 0) > f.get("n", 0):
            return True
    return False


def merge_record(shipped, fresh):
    """Merge a fresh summary from a SMALLER log (warm-but-partial Actions
    cache) into the shipped record.js, or return None to keep shipped.

    Dec 16, 2026 bug: the anti-clobber guard compared only total_logged,
    so a cache log smaller than the shipped 1,793 silently swallowed
    tonight's presented picks (pending stayed 10) and would have
    swallowed tomorrow's grading too — the exact complaint from that
    morning. Merge rule: shipped archive/history and total_logged are
    never downgraded (total also keeps heal_record from restoring the
    seed over the merge); fresh Cow-era aggregates overlay only when
    richer; pending/recent/actuals union by id (fresh wins, graded ids
    leave pending). Cold/empty cache or a log with no Cow-era picks
    (e.g. the samples/ seed) returns None: shipped is kept untouched."""
    if not shipped or not fresh:
        return None
    se = shipped.get("cow_era") or {}
    fe = fresh.get("cow_era") or {}
    if not (fe.get("pending_picks") or fe.get("graded") or (fe.get("picks") or {}).get("n")):
        return None  # no Cow-era rows in this log: cold cache, keep shipped
    s_pend_ids = {r.get("id") for r in shipped.get("pending") or []}
    f_pend = fresh.get("pending") or []
    newer = (se.get("picks_def") != fe.get("picks_def")
             or any(r.get("id") not in s_pend_ids for r in f_pend)
             or fe.get("graded", 0) > se.get("graded", 0)
             or (fe.get("picks") or {}).get("n", 0) > (se.get("picks") or {}).get("n", 0)
             or (fe.get("model") or {}).get("n", 0) > (se.get("model") or {}).get("n", 0)
             or fe.get("pending_picks", 0) > se.get("pending_picks", 0)
             or any((fe.get(k) or {}).get("n", 0) >= (se.get(k) or {}).get("n", 0)
                    and (fe.get(k) or {}).get("w", 0) != (se.get(k) or {}).get("w", 0)
                    for k in ("picks", "card_picks", "full_pass", "model"))
             or (fresh.get("clv_tab") or {}).get("definition") != (shipped.get("clv_tab") or {}).get("definition"))
    if not newer:
        return None
    merged = dict(shipped)
    era = dict(se)
    era["since"] = fe.get("since") or se.get("since") or "2026-12-15"
    for k in ("picks", "card_picks", "full_pass", "model"):
        era[k] = _richer_agg(fe.get(k), se.get(k))
    if se.get("picks_def") != fe.get("picks_def"):
        # Headline definition changed: fresh rank<=8 picks/by_rank win
        # outright; shipped 32-22 all-presented must not merge back in.
        era["picks"] = fe.get("picks")
        era["by_rank"] = fe.get("by_rank") or se.get("by_rank")
        era["presented_all"] = fe.get("presented_all") or se.get("presented_all")
    else:
        era["by_rank"] = fe.get("by_rank") or se.get("by_rank")
        era["presented_all"] = _richer_agg(fe.get("presented_all"), se.get("presented_all"))
    era["picks_def"] = fe.get("picks_def") or se.get("picks_def")
    era["graded"] = max(fe.get("graded", 0), se.get("graded", 0))
    graded_ids = set((fresh.get("actuals") or {}).keys())
    pend = {r.get("id"): r for r in shipped.get("pending") or []}
    pend.update({r.get("id"): r for r in f_pend})
    pend = [r for i, r in pend.items() if i not in graded_ids]
    era_start = pd.Timestamp("2026-12-15T05:00:00Z")
    era["pending_picks"] = int(sum(1 for r in pend
                                    if pd.to_datetime(r.get("start"), utc=True, errors="coerce") >= era_start))
    merged["cow_era"] = era
    merged["pending"] = pend
    recent = {r.get("id"): r for r in shipped.get("recent") or []}
    recent.update({r.get("id"): r for r in fresh.get("recent") or []})
    merged["recent"] = sorted(recent.values(), key=lambda r: str(r.get("graded_at") or ""))[-40:]
    merged["actuals"] = {**(shipped.get("actuals") or {}), **(fresh.get("actuals") or {})}
    # Derived panels from the fresh log publish even when headline counts
    # are unchanged (CLV definition/window, grades, tracker): keeping the
    # shipped copies would silently swallow definition changes.
    for _k in ("clv_tab", "clv", "grades", "weekly", "weekly_report", "tracker",
               "calibration", "grade_errors", "by_rank"):
        if fresh.get(_k) is not None:
            merged[_k] = fresh[_k]
    merged["generated"] = fresh.get("generated") or shipped.get("generated")
    merged["merged_from_log_rows"] = fresh.get("total_logged")
    return merged


def summarize():
    # Self-heal first: if a pre-guard run already clobbered record.js to
    # zero, restore the shipped seed (richest wins, never downgrades).
    heal_record()
    # Anti-clobber: a cold Actions cache starts with no log; writing that
    # empty summary over the shipped record.js would erase the graded
    # history (the Dec 15 "0 logged / 0 graded" bug). Keep the richer file.
    def _existing_total():
        try:
            import re
            m = re.search(r'"total_logged":\s*(\d+)', OUT.read_text())
            return int(m.group(1)) if m else 0
        except Exception:
            return 0
    if not LOG.exists():
        if _existing_total():
            print("record.js kept: no local log yet, shipped record is richer")
            return
        data = {"empty": True}
    else:
        df = pd.read_csv(LOG, dtype={"pid": str})
        df, _bf = apply_card_pick_backfill(df)
        if _bf:
            print(f"card-pick backfill: marked {_bf} Dec 15 card legs as picks")
        gr = df[df.result.notna()].copy()
        picks = gr[gr.is_pick == 1]
        pend = df[df.result.isna() & (df.is_pick == 1)]
        gr["pb"] = pd.cut(gr.p, [0, .5, .55, .6, .65, .7, 1.01], labels=["<50", "50-55", "55-60", "60-65", "65-70", "70+"], right=False)
        gr["fb"] = pd.cut(gr.passes / gr.nfilters.clip(lower=1), [0, .7, .85, 1.01], labels=["<70%", "70-85%", "85%+"], right=False)
        # Cow era: Alejandro's rule (Dec 15, 2026) — the grade/record that
        # counts starts today, when Cow took over the picks. Earlier legs
        # (Ale Lab era) stay in the archive tables below, never in the grade.
        era_start = pd.Timestamp("2026-12-15T05:00:00Z")  # midnight ET Dec 15
        starts = pd.to_datetime(df.start, utc=True, errors="coerce")
        era = df[starts >= era_start]
        era_gr = era[era.result.isin(["win", "loss"])]
        _card_ids = [leg["id"] for leg in CARD_PICK_BACKFILL]
        _card_rows = era_gr[era_gr.id.isin(_card_ids)]
        # Rank calibration (Dec 16 lesson: top-8 picks 7/8, 9th+ 1/6):
        # hit rate by score-rank band among that day's presented picks.
        _ep = era_gr[era_gr.is_pick == 1].copy()
        _ep["day"] = pd.to_datetime(_ep.start, utc=True, errors="coerce").dt.tz_convert("America/New_York").dt.strftime("%Y-%m-%d")  # ET slate day, not UTC
        _ep["rank"] = _ep.groupby("day").score.rank(ascending=False, method="first")
        _bands = {}
        for _lo, _hi, _nm in [(1, 3, "Rank 1-3"), (4, 8, "Rank 4-8"), (9, 15, "Rank 9-15 (stretch)"), (16, 999, "Rank 16+ (stretch)")]:
            _sub = _ep[(_ep["rank"] >= _lo) & (_ep["rank"] <= _hi)]
            if len(_sub):
                _bands[_nm] = _agg(_sub)
        # Alejandro Dec 16 11:50 PM: headline record = Cow picks recommended
        # (top picks, rank <=8 that day), NOT every presented leg incl.
        # Rank 16+ stretch/per-game fillers (that read 32-22, wrong).
        # All presented legs stay visible as presented_all, separate.
        cow_era = {"since": "2026-12-15", "picks_def": "cow_picks_rank_le_8",
                   "picks": _agg(_ep[_ep["rank"] <= 8]),
                   "presented_all": _agg(era_gr[era_gr.is_pick == 1]),
                   "by_rank": _bands,
                   "card_picks": dict(_agg(_card_rows), note="Dec 15, 2026 Cow's Cards legs, added to the record Dec 16 at Alejandro's order; counted in top picks",
                                      legs=[{"player": leg["player"], "side": leg["side"], "line": leg["line"], "actual": leg["actual"],
                                             "stat": leg.get("label"), "odds_unknown": bool(leg.get("odds_unknown")),
                                             "result": (str(_card_rows[_card_rows.id == leg["id"]].result.iloc[0]) if (_card_rows.id == leg["id"]).any() else None)}
                                            for leg in CARD_PICK_BACKFILL]),
                   "full_pass": _agg(era_gr[era_gr.full == 1]), "model": _agg(era_gr[era_gr.reason.fillna("") != "card_backfill_user_supplied_line_odds_unknown"]),
                   "graded": int(len(era_gr)),
                   "pending_picks": int((era.result.isna() & (era.is_pick == 1)).sum())}
        data = {"generated": now().isoformat(timespec="seconds"), "total_logged": int(len(df)), "graded": int(len(gr)),
                "cow_era": cow_era,
                "picks": _agg(picks), "model": _agg(gr), "full_pass": _agg(gr[gr.full == 1]),
                "by_stat": {k: _agg(g) for k, g in gr.groupby("label")}, "by_side": {k: _agg(g) for k, g in gr.groupby("side")},
                "by_prob": {str(k): _agg(g) for k, g in gr.groupby("pb", observed=True)}, "by_profile": {str(k): _agg(g) for k, g in gr.groupby("fails") if len(g) >= 5}, "by_band": {f"{int(k)}-{int(k) + 5}": _agg(g) for k, g in gr.groupby("band")}, "by_tier": _by_tier(gr), "by_filters": {str(k): _agg(g) for k, g in gr.groupby("fb", observed=True)},
                "weekly": _weekly(gr, df), "weekly_report": weekly_report(df), "clv_tab": clv_payload(df), "grades": grades_payload(df), "tracker": tracker_payload(df), "backtest": (json.loads((ROOT / "picks" / "backtest_model.json").read_text()) if (ROOT / "picks" / "backtest_model.json").exists() else None),
                "clv": _clv_summary(df), "calibration": _calibration(gr), "calib_fit": (json.loads((ROOT / "picks" / "calibration.json").read_text()) if (ROOT / "picks" / "calibration.json").exists() else None),
                "grade_errors": (json.loads(ERRORS.read_text()) if ERRORS.exists() else []), "recent": json.loads(pd.concat([picks.sort_values("graded_at").tail(40)]).fillna("").to_json(orient="records")),
                "pending": json.loads(pend.fillna("").to_json(orient="records")),
                "actuals": {r.id: (None if pd.isna(r.actual) else float(r.actual)) for r in gr.itertuples() if r.result in ("win", "loss", "push", "void")}}
        _shipped = _read_record()
        if _record_needs_merge(_shipped, data):
            # Smaller or aggregate-poorer cache log: never downgrade the
            # shipped archive/record, but fresh Cow-era picks/grading must
            # still surface (merge_record).
            merged = merge_record(_shipped, data)
            if merged is None:
                if data["total_logged"] < _existing_total() and ((_shipped.get("cow_era") or {}).get("picks_def") == data["cow_era"].get("picks_def")):
                    print(f"record.js kept: log has {data['total_logged']} rows, shipped record has {_existing_total()}; no newer Cow-era picks in cache log")
                    return
            else:
                print(f"record.js merged: log has {data['total_logged']} rows, shipped record has {_existing_total()}; "
                      f"Cow-era pending picks {merged['cow_era']['pending_picks']}, graded {merged['cow_era']['graded']} overlaid, archive kept")
                data = merged
    OUT.write_text("window.RECORD = " + json.dumps(data, separators=(",", ":")) + ";\n")


if __name__ == "__main__":
    import traceback as _tb
    for _name, _fn in (("closing lines", closing_lines), ("grading", grade)):
        try:
            print(_name, _fn())
        except Exception:
            print(f"{_name} FAILED (continuing to record publish):")
            _tb.print_exc()
    summarize()
    print("wrote", OUT)
