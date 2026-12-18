"""Context builders for the prop model: minutes projection, usage/role states, position blend, role-weighted projection,
clearance margin, trigger numbers and the similar-player opponent history. NBA-specific pieces are noted."""
import datetime as dt
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from props_engine import mean, hit, model_probs, norm

SINGLE_LIKE = {"assists", "rebounds", "ra"}
POS5 = ("PG", "SG", "SF", "PF", "C")

# --- Roster / role override registry (P0, Dec 18, 2026) ---------------------
# Feeds (box scores, play-by-play position shares, last-5 starter share) lag
# trades and misread roles, which flips team/opp, DvP and minutes-risk reads.
# These flat dicts stay flat (existing consumers/tests read them directly);
# OVERRIDE_META carries source + expiry per entry. Keys are norm() form
# (lowercase, punctuation and Jr/Sr/II suffixes stripped), matching nname.
# Team codes are INTERNAL board codes (NY not NYK, NO not NOP, WSH not WAS,
# GS/SA/UTAH likewise; see NBA_CODE in props_data.py).
# Expiry: 2027-02-11 (trade deadline) for roster entries -- after that the
# feed must have caught up or the entry must be re-verified and renewed;
# expired entries are ignored, never silently kept. Position/starter role
# entries expire the same day for one re-verification pass.
# Sources: "board" = verified on muse-board.js / data.js Dec 16-18, 2026;
# "memory" = Alejandro correction in memory; "trade" = Dec 16 DEN/LAC trade
# (trade-pending on the Dec 17 board, so the old team may still show until
# the feed/game actually lists the new team -- see props_build/muse-sync:
# a team override is only APPLIED when the new team is in tonight's game,
# otherwise it is annotated pending and team/opp are left uncorrupted).
_EXP = "2027-02-11"
TEAM_OVERRIDES = {
    # Dec 16 Denver trade: Gordon + Nnaji -> LAC;
    # Rui Hachimura + Derrick Jones Jr. + Kris Dunn -> DEN (pending Dec 17).
    "aaron gordon": "LAC", "zeke nnaji": "LAC",
    "rui hachimura": "DEN", "derrick jones": "DEN", "kris dunn": "DEN",
    "zaccharie risacher": "DAL",
    "julius randle": "BKN",          # board Dec 18: BKN (memory agrees)
    "naz reid": "CHA",               # board Dec 18: CHA (memory agrees)
    "tyler herro": "MIL",            # data.js Dec 16: MIL
    "bobby portis": "MIA",           # data.js Dec 16: MIA
    "mikal bridges": "NY",           # board Dec 18: NY
    "michael porter": "NO",          # Michael Porter Jr. -> NO (NOP external)
    "bones hyland": "MIN",           # board Dec 18: MIN
    "lamelo ball": "MIN",            # board Dec 18: MIN
    "anthony davis": "WSH",          # board Dec 18: WSH (WAS external)
    # Donovan Mitchell: NO override -- Alejandro corrected Dec 18, 2026
    # 1:27 AM ET "Donovan Mitchell not going to Miami"; board Dec 16+18
    # and KB cleveland-cavaliers.md all list CLE. He stays Cleveland.
    "caleb martin": "DAL",           # data.js Dec 16: DAL
    "james harden": "CLE",           # board Dec 18: CLE
    "ja morant": "POR",
    "demar derozan": "DEN",
    "cameron johnson": "DEN",
    "lebron james": "PHI",
    "jaylen brown": "PHI",
    "dean wade": "PHI",
    "kelly oubre": "IND",            # Kelly Oubre Jr. -> IND
    "ivica zubac": "IND",            # data.js Dec 16: IND
}
# Alejandro corrections Dec 16, 2026: play-by-play shares misread these two
# and flipped their DvP matchup reads. Actual current role wins.
POSITION_OVERRIDES = {"james harden": "SG", "john collins": "C"}
# Alejandro correction Dec 16, 2026 11:38 PM ET: "Cameron Johnson is not
# bench" — the board had him as bench/rotation. He is a starter; the
# override wins over the last-5 starter-share derivation so projected
# minutes, role weighting, F1 and the starters panel all recompute him
# as a starter on the next board build.
STARTER_OVERRIDES = {"cameron johnson": True}

OVERRIDE_META = {}
for _k, _v in TEAM_OVERRIDES.items():
    OVERRIDE_META[("team", _k)] = {
        "value": _v, "expires": _EXP,
        "source": ("trade Dec 16, 2026 DEN/LAC, trade-pending Dec 17 board"
                   if _k in ("aaron gordon", "zeke nnaji", "rui hachimura",
                             "derrick jones", "kris dunn")
                   else "board muse-board.js/data.js Dec 16-18, 2026 + memory roster list Dec 18, 2026")}
for _k, _v in POSITION_OVERRIDES.items():
    OVERRIDE_META[("position", _k)] = {
        "value": _v, "expires": _EXP,
        "source": "Alejandro correction Dec 16, 2026 (board PG/PF flipped DvP read)"}
for _k, _v in STARTER_OVERRIDES.items():
    OVERRIDE_META[("starter", _k)] = {
        "value": _v, "expires": _EXP,
        "source": "Alejandro correction Dec 16, 2026 11:38 PM ET: Cameron Johnson is a DEN starter, not bench"}


def _override(kind, table, player, today=None):
    """Active override value or None. Expired entries (past the trade
    deadline re-verification date) are ignored so a stale correction can
    never outlive the roster it described."""
    key = norm(player or "")
    if key not in table:
        return None
    exp = OVERRIDE_META.get((kind, key), {}).get("expires")
    if exp:
        day = today or dt.datetime.now(ZoneInfo("America/New_York")).date()
        if isinstance(day, str):
            day = dt.date.fromisoformat(day)
        if day > dt.date.fromisoformat(exp):
            return None
    return table[key]


def team_override(player, today=None):
    """Corrected internal team code for a traded player, or None."""
    return _override("team", TEAM_OVERRIDES, player, today)


def position_override(player, today=None):
    return _override("position", POSITION_OVERRIDES, player, today)


def override_meta(kind, player):
    return OVERRIDE_META.get((kind, norm(player or "")))


def starter_role(player, starter_share, today=None):
    """Effective starter flag + share. Returns (starter, effective_share,
    overridden). The historical share is kept by the caller for display;
    the effective share is what minutes-risk/F1 consumers read, so an
    overridden starter is never gated as bench minutes risk."""
    st = _override("starter", STARTER_OVERRIDES, player, today)
    if st is not None:
        st = bool(st)
        return st, (1.0 if st else 0.0), True
    return starter_share >= 0.6, starter_share, False


def game_date_int(start_iso):
    """US Eastern calendar date of tip as yyyymmdd, with real DST handling (box-score dates are ET game dates)."""
    try:
        t = dt.datetime.fromisoformat(str(start_iso).replace("Z", "+00:00")).astimezone(ZoneInfo("America/New_York"))
        return int(t.strftime("%Y%m%d"))
    except Exception:
        return None


def team_dates(rows):
    return {t: sorted(set(int(x) for x in g.date)) for t, g in rows.groupby("team")}


def rest_flags(team, gdate, sched):
    if gdate is None or team not in sched:
        return False, False
    prior = [d for d in sched[team] if d < gdate]
    if not prior:
        return False, False
    ymd = lambda d: dt.datetime.strptime(str(d), "%Y%m%d")
    day = lambda d: (ymd(gdate) - ymd(d)).days
    b2b = day(prior[-1]) == 1
    in4 = sum(1 for d in prior if day(d) <= 3) + 1
    return b2b, in4 >= 3


def team_last_gids(rows, team, n=5):
    g = rows[rows.team == team][["gid", "date"]].drop_duplicates().sort_values("date")
    return list(g.gid.tail(n))


def top2_usage(team, pid, tctx, master, inj_team, rows_by_pid, last5):
    """Top-2 usage teammates (rotation players) with their status today: out / questionable / returning / active."""
    out = []
    if master is None:
        return out
    cands = []
    for q, p in tctx[team]["players"].items():
        if q == pid or p["gp"] < 5 or not p["min"] or p["min"] < 15 or p["nname"] not in master.index:
            continue
        u = master.loc[p["nname"], "advanced_USG%"]
        if pd.notna(u):
            cands.append((float(u), q, p))
    for u, q, p in sorted(cands, key=lambda x: -x[0])[:2]:
        e = next((x for x in inj_team if x["nname"] == p["nname"]), None)
        played5 = len(set(rows_by_pid[q].gid) & set(last5))
        if e is not None and e["out"]:
            st = "out"
        elif e is not None:
            st = "questionable"
        elif played5 <= 3:
            st = "returning"
        else:
            st = "active"
        # no listing in either source while he has missed recent games = his status is UNVERIFIED (never assumed healthy)
        out.append({"pid": q, "name": p["name"], "usg": round(u, 1), "state": st, "played_l5": played5,
                    "unverified": e is None and played5 <= 3 and bool(last5) and last5[-1] not in set(rows_by_pid[q].gid),   # played in the latest team game = back, not unverified
                     "disagree": bool(e and e.get("disagree")), "src": (e or {}).get("src")})
    return out


def key_returning(team, pid, tctx, inj_team, rows_by_pid, last5):
    """Rotation teammates (top-8 minutes) who are questionable/returning today, plus listed players with no games for this team (a possible debut)."""
    mates = sorted([(p["min"], q, p) for q, p in tctx[team]["players"].items() if q != pid and p["min"]], key=lambda x: -x[0])[:8]
    names, seen = [], set()
    for _, q, p in mates:
        e = next((x for x in inj_team if x["nname"] == p["nname"]), None)
        played5 = len(set(rows_by_pid[q].gid) & set(last5))
        if (e is not None and not e["out"]) or (e is None and played5 <= 2 and p["gp"] >= 8):
            names.append((p["name"], "questionable/returning", q))
            seen.add(p["nname"])
    known = {p["nname"] for p in tctx[team]["players"].values()}
    debut = [(e["name"], "possible debut", None) for e in inj_team if not e["out"] and e["nname"] not in known and e["nname"] not in seen]
    return names, debut


def proj_minutes(df, starter, spread, b2b, in4, out_key, ret_key, rows_by_pid, tctx, team, pid, last5, debut):
    mn = df.minutes.astype(float).to_numpy()
    base = 0.5 * mean(mn[-5:]) + 0.3 * mean(mn[-10:]) + 0.2 * mean(mn)           # recency-weighted (last 5 above 6-10)
    plain = 0.15 * mean(mn[-10:]) + 0.15 * mean(mn[-5:]) + 0.70 * mean(mn)       # baseline used by the stat projection
    adj, adj_out, notes = 0.0, 0.0, []
    mine = df.set_index("gid").minutes.astype(float)

    def split(q):
        played = set(rows_by_pid[q].gid)
        w = mine[~mine.index.isin(played) & mine.index.isin(tctx[team]["games"])]
        wi = mine[mine.index.isin(played)]
        return w, wi

    for q, nm in out_key:
        if len(set(rows_by_pid[q].gid) & set(last5)) <= 1:      # already out for most of the recent games: recent minutes include it
            notes.append(f"{nm} out (already reflected in recent minutes)")
            continue
        w, wi = split(q)
        if len(w) >= 3 and len(wi) >= 3:
            d = float(np.clip(0.7 * (w.mean() - wi.mean()), -6, 6))
        else:
            d = 1.0 if starter else 2.0
        adj += d
        adj_out += d      # shown in projected minutes, but NOT fed into the stat projection (the absent-teammate effect is handled once, by weighting games without him)
        notes.append(f"{nm} out: {d:+.1f} min")
    for q, nm in ret_key:
        w, wi = split(q)
        if len(wi) >= 3:
            d = 0.4 * (wi.mean() - base)      # two-sided and halved: the old rule applied only when his with-teammate minutes were LOWER (truncation bias: every adjustment was a cut)
        else:
            d = 0.0     # backtest (735 games with a top-8 teammate returning): others' minutes were +0.35 vs baseline (se 0.21); the old -1.5/-3 default was unsupported
        adj += d
        notes.append(f"{nm} returning: {d:+.1f} min")
    if debut:
        d = -1.0 if starter else -3.0
        adj += d
        notes.append(f"possible debut ({', '.join(n for n, *_ in debut)}): {d:+.1f} min")
    if b2b:
        notes.append("back-to-back (no minutes penalty: 330 backtested b2b games averaged +1.3 min vs baseline, not fewer)")
    if in4:
        notes.append("3rd game in 4 nights")
    # Backtested on 2,588 rotation player-games (actual minus baseline; neutral games average +1.0 for starters): starters on 8.5+ favorites +1.2 (se 0.25),
    # foul-prone players +0.7 vs +0.4 for the rest, so the old -1.5/-3.0 favorite cut and -1.0 foul cut had no support and are gone. Bench players on 8.5+ underdogs
    # got 1.5 fewer minutes than other bench players (se 0.56), the opposite sign of the old +1.0 garbage-time bump, so that is gone too (no negative added: one test).
    sp = abs(spread) if spread is not None else 0
    fav = spread is not None and spread < 0
    if fav and starter and sp >= 8.5:
        notes.append(f"favorite by {sp:.1f}: no minutes cut (starters on big favorites averaged +1.2 min vs baseline in the backtest)")
    f36 = float(df.fouls.sum() / df.minutes.sum() * 36) if "fouls" in df and df.minutes.sum() else 0
    if f36 >= 4.2:
        notes.append(f"foul-prone ({f36:.1f}/36): no minutes cut (backtest: no drop)")
    pm = float(np.clip(base + adj, 0, 44))
    # Role-conditioned minutes: how many he actually played in recent games WITHOUT the teammates who are out tonight, with recency weights. The more such games,
    # the more it replaces the all-games estimate (n/(n+4), at most 75%), so a changed role is not anchored to last-10 minutes that included the teammate.
    sample, n_w, role = mn[-10:], 0, None
    if out_key:
        absent = set(tctx[team]["games"])
        for q, _ in out_key:
            absent -= set(rows_by_pid[q].gid)
        wm = mine[mine.index.isin(absent)]
        n_w = len(wm)
        if n_w >= 3:
            ww = 0.9 ** np.arange(n_w)[::-1]
            role = float(np.sum(ww * wm.to_numpy()) / np.sum(ww))
            lam = min(0.75, n_w / (n_w + 4))
            pm = float(np.clip(lam * role + (1 - lam) * pm, 0, 44))
            sample = wm.to_numpy()[-10:]
            notes.append(f"role-weighted: {role:.1f} min per game over his last {n_w} without {', '.join(n for _, n in out_key)} (weight {lam:.0%})")
    # Range: his own game-to-game minutes spread (in the games that resemble tonight), widened for a changed role / returning teammate / debut and for bench players.
    sd_m = float(np.std(sample, ddof=1)) if len(sample) >= 3 else 4.0
    extra = (1.5 if out_key else 0.0) ** 2 + (1.0 if ret_key or debut else 0.0) ** 2
    sd_m = float(np.clip(np.sqrt(sd_m ** 2 + extra) * (1.0 if starter else 1.2), 2.0, 8.0))
    return {"proj": round(pm, 1), "low": round(max(pm - sd_m, 0), 1), "high": round(min(pm + sd_m, 44), 1), "sd": round(sd_m, 2), "n_without": n_w, "role": round(role, 1) if role is not None else None,
            "base": round(base, 1), "adj": round(adj, 1), "ratio": float(np.clip((plain + adj - adj_out) / plain, 0.7, 1.25)) if plain else 1.0,
            "l10": round(mean(mn[-10:]), 1), "notes": notes}


def team_pace_asof(rows):
    """Possessions per team-game from box scores (FGA + 0.44 FTA - OREB + TOV) and each team's average over its PREVIOUS games only.
    Returns ({(gid, team): as-of pace}, {team: current season average}). Same formula as backtest_model.py."""
    t = rows.groupby(["gid", "team"]).agg(fga=("fieldGoalsAttempted", "sum"), fta=("freeThrowsAttempted", "sum"), orb=("offensiveRebounds", "sum"),
                                          tov=("turnovers", "sum"), date=("date", "first")).reset_index().sort_values("date")
    t["poss"] = t.fga + 0.44 * t.fta - t.orb + t.tov
    t["pace_prev"] = t.groupby("team").poss.transform(lambda s: s.shift().expanding().mean())
    return {(g, tm): a for g, tm, a in zip(t.gid, t.team, t.pace_prev)}, t.groupby("team").poss.mean().to_dict()


def pace_tier(x):
    """Opponent pace tier used for role similarity (thresholds as backtested): 0 slow < 98 <= 1 < 102 <= 2 fast."""
    return 0 if x is None or pd.isna(x) else (0 if x < 98 else (1 if x < 102 else 2))


def role_similarity(df, team, pid, tctx, rows_by_pid, inj_team, skip_pids, opp_tonight, pace_asof, pace_now):
    """Backtested role-similarity weights per past game (backtest_model.py, variant role_sim: log loss -0.0011, ~2.8 SE, better on all 8 stats):
    x0.6 when his top-2 minutes teammates' presence differed from tonight (teammates already handled by the absent-top-usage weighting are left out),
    x0.8 when the opponent's pace tier differed from tonight's opponent."""
    mates = sorted([(p["min"] or 0, q) for q, p in tctx[team]["players"].items() if q != pid and p["gp"] >= 5], reverse=True)[:2]
    outs = {e["nname"] for e in inj_team if e["out"]}
    top = [q for _, q in mates if q not in skip_pids]
    tonight = frozenset(q for q in top if tctx[team]["players"][q]["nname"] not in outs)
    played = {q: set(rows_by_pid[q].gid) for q in top}
    w_m = np.array([1.0 if frozenset(q for q in top if g in played[q]) == tonight else 0.6 for g in df.gid])
    t_tier = pace_tier(pace_now.get(opp_tonight))
    w_p = np.array([1.0 if pace_tier(pace_asof.get((g, o))) == t_tier else 0.8 for g, o in zip(df.gid, df.opp)])
    return w_m * w_p


def weighted_proj(vals, starters, exp_starter, out_top2_games, extra=None):
    """Recency weights (last 5 > games 6-10 > rest) x role weights (other-role games count 0.4; games with today's absent top-usage teammate also absent count more)
    x optional backtested role-similarity weights."""
    n = len(vals)
    w = np.array([1.8 if (n - 1 - i) < 5 else (1.3 if (n - 1 - i) < 10 else 1.0) for i in range(n)], float)
    if starters is not None and len(starters) == n:
        w = w * np.where(np.array(starters, bool) == bool(exp_starter), 1.0, 0.4)
    if out_top2_games:
        w = w * np.array([1.5 if g else 0.6 for g in out_top2_games])
    if extra is not None and len(extra) == n:
        w = w * np.asarray(extra, float)
    v = np.array(vals, float)
    return float((w * v).sum() / w.sum()), float(w.sum() ** 2 / (w ** 2).sum())


def position_blend(master_row, primary, player=None):
    """Minutes-weighted position shares from play-by-play estimates. Returns (primary, shares>=15%, hybrid?)."""
    if player:
        pos = position_override(player)   # before DvP: corrected role, not feed share
        if pos:
            return pos, {pos: 1.0}, False
    if master_row is None:
        return primary, {primary: 1.0}, False
    sh = {}
    for k in POS5:
        c = f"playbyplay_Position Estimate|{k}%"
        v = master_row.get(c)
        sh[k] = float(v) / 100 if v is not None and pd.notna(v) else 0.0
    tot = sum(sh.values())
    if tot <= 0:
        return primary, {primary: 1.0}, False
    sh = {k: v / tot for k, v in sh.items()}
    prim = max(sh, key=sh.get)
    keep = {k: v for k, v in sh.items() if v >= 0.15}
    z = sum(keep.values())
    keep = {k: v / z for k, v in keep.items()}
    return prim, keep, sh[prim] < 0.6


def blended_dvp(allowed, opp, stat, shares):
    """DvP across positions the player really plays: weighted allowed value and weighted rank."""
    vals, ranks, lgs, ns = 0.0, 0.0, 0.0, 30
    ok = 0.0
    for k, w in shares.items():
        a = allowed.get((opp, k, stat))
        if a:
            vals += w * a["allowed"]; ranks += w * a["soft_rank"]; lgs += w * a["lg"]; ns = a["n"]; ok += w
    if ok < 0.5:
        return None
    return {"allowed": round(vals / ok, 2), "soft_rank": int(round(ranks / ok)), "lg": round(lgs / ok, 2), "n": ns}


def margin(vals, line, side, n=10):
    """Average distance past the line over the last n games, counted only on hits (clearance), plus how many hits."""
    v = np.array(vals[-n:], float)
    hits = v[v > line] - line if side == "over" else line - v[v < line]
    if not len(hits):
        return {"abs": 0.0, "pct": 0.0, "hits": 0, "n": int(len(v))}
    return {"abs": round(float(hits.mean()), 2), "pct": round(float(hits.mean() / max(line, 0.5)), 3), "hits": int(len(hits)), "n": int(len(v))}


def trigger(vals, proj, line, stat, side):
    """'Playable at X or better, pass at Y': scan half-point lines for where hit-rate >=7/10 and gap >= requirement still hold. Prices at other lines are NOT checked."""
    need = 0.20 if stat in SINGLE_LIKE else 0.15
    v = np.array(vals[-10:], float)
    if len(v) < 10:
        return None

    def ok(L):
        h = float((v > L).mean()) if side == "over" else float((v < L).mean())
        g = (proj - L) / L if side == "over" else (L - proj) / L
        return L > 0 and h >= 0.7 and g >= need

    cands = [round(line + 0.5 * k, 1) for k in range(-12, 13) if line + 0.5 * k > 0]
    good = [L for L in cands if ok(L)]
    if not good:
        return {"line": line, "playable": None, "pass_at": line, "note": "no nearby number clears the hit-rate and gap rules"}
    edge = max(good) if side == "over" else min(good)
    return {"line": line, "playable": edge, "pass_at": round(edge + 0.5, 1) if side == "over" else round(edge - 0.5, 1), "passes_now": ok(line)}


_SH_CACHE = {}
_HIST = {"rows": None, "by_pid": None, "seasons": []}
POS_GROUP = {"PG": "G", "SG": "G", "SF": "F", "PF": "F", "C": "C", "G": "G", "F": "F"}


def load_history():
    """5 completed seasons + current-to-date player game logs cached by
    scripts/collect_history.py (nba/history/player_games_<season>.csv).
    Returns (rows, rows_by_pid, season_labels) in the same schema as
    props_data.load_nba_rows; empty frames when the cache is absent so the
    board build never breaks. Position is ESPN G/F/C in history vs pos5 in
    current rows; similar_history matches on position group."""
    if _HIST["rows"] is not None:
        return _HIST["rows"], _HIST["by_pid"], _HIST["seasons"]
    from pathlib import Path
    hist_dir = Path(__file__).resolve().parent.parent / "nba" / "history"
    frames, seasons = [], []
    for f in sorted(hist_dir.glob("player_games_*.csv")):
        try:
            df = pd.read_csv(f)
        except Exception:
            continue
        if len(df):
            frames.append(df)
            seasons.append(int(df.season.iloc[0]))
    if not frames:
        _HIST.update(rows=pd.DataFrame(), by_pid={}, seasons=[])
        return _HIST["rows"], _HIST["by_pid"], _HIST["seasons"]
    df = pd.concat(frames, ignore_index=True)
    df = df[df.minutes > 0].copy()
    df["pra"] = df.points + df.rebounds + df.assists
    df["pr"] = df.points + df.rebounds
    df["pa"] = df.points + df.assists
    df["ra"] = df.rebounds + df.assists
    df["stocks"] = df.steals + df.blocks
    out = df.rename(columns={"player_id": "pid", "player": "name", "game_id": "gid"})
    out["pos"] = out.position.map(lambda x: POS_GROUP.get(str(x), x))
    out["home"] = out.home_away == "home"
    out = out.sort_values(["date", "gid"]).reset_index(drop=True)
    labels = [f"{y-1}-{str(y)[2:]}" for y in sorted(seasons)]
    _HIST.update(rows=out, by_pid={pid: g.reset_index(drop=True) for pid, g in out.groupby("pid")},
                 seasons=labels)
    return _HIST["rows"], _HIST["by_pid"], _HIST["seasons"]


def h2h_history(pid, opp, stat):
    """Player's own past meetings vs tonight's opponent across the 5-year
    history (regular season). Empty vals when no meetings / no cache."""
    rows, by_pid, seasons = load_history()
    empty = {"vals": [], "dates": [], "seasons": [], "gp": 0, "avg": None,
             "history_seasons": seasons}
    g = by_pid.get(pid)
    if g is None or stat not in g:
        return empty
    m = g[g.opp == opp].sort_values("date")
    if not len(m):
        return empty
    return {"vals": m[stat].astype(float).tolist(),
            "dates": m.date.astype(int).tolist(),
            "seasons": [f"{int(y)-1}-{str(int(y))[2:]}" for y in m.season],
            "gp": int(len(m)), "avg": round(float(m[stat].mean()), 2),
            "min_avg": round(float(m.minutes.mean()), 1),
            "last": [{"date": int(r.date), "season": f"{int(r.season)-1}-{str(int(r.season))[2:]}",
                      "v": float(getattr(r, stat)), "min": float(r.minutes),
                      "pts": float(r.points), "reb": float(r.rebounds),
                      "ast": float(r.assists)} for r in m.tail(3).itertuples()],
            "games": _game_lines(m.tail(10), stat),
            "windows": _windows(m, stat),
            "history_seasons": seasons}


def similar_history(opp, primary, stat, my_season, pid, rows, rows_by_pid, season_avg):
    """Up to 10 recent games by similar players (same primary position, 20+ mpg, similar stat volume) vs this opponent. Each is judged against that
    player's own average over his previous 10 games (a proxy for his line that night; historical lines are not stored).
    Walks newest to oldest and stops at 10 qualifying games (same result as the full scan, ~10x faster); per-player arrays are cached."""
    key = id(rows_by_pid)
    if _SH_CACHE.get("k") != key:
        _SH_CACHE.clear(); _SH_CACHE["k"] = key
    grp = POS_GROUP.get(primary, primary)
    pos_ok = rows.pos.map(lambda x: POS_GROUP.get(str(x), x)) == grp
    sub = rows[(rows.opp == opp) & pos_ok & (rows.pid != pid) & (rows.minutes >= 20)]
    sub = sub.sort_values(["date", "pid"], ascending=False, kind="stable")
    out = []
    for r in sub.itertuples():
        q = r.pid
        if q == pid:
            continue    # never include the player himself in his own cohort
        c = _SH_CACHE.get((q, stat))
        if c is None:
            g = rows_by_pid[q]
            c = _SH_CACHE[(q, stat)] = (g.date.to_numpy(), g[stat].to_numpy(float))
        dts, vs = c
        i = int(np.searchsorted(dts, r.date, side="left"))      # games strictly before this date (no lookahead)
        prior = vs[max(0, i - 10):i]
        if len(prior) < 5:
            continue
        pm = float(prior.mean())
        if not (0.5 * my_season <= pm <= 2.0 * my_season):
            continue
        out.append({"name": r.name, "team": r.team, "date": int(r.date), "v": float(getattr(r, stat)), "avg": round(pm, 1),
                    "season": (f"{int(r.season)-1}-{str(int(r.season))[2:]}" if "season" in rows else None)})
        if len(out) >= 10:
            break
    out.reverse()
    if not out:
        return {"n": 0, "ratio": None, "last3": [], "low_conf": True}
    ratio = sum(x["v"] for x in out) / max(sum(x["avg"] for x in out), 1e-9)
    return {"n": len(out), "ratio": float(ratio), "last3": out[-3:], "low_conf": len(out) < 10,
            "seasons": sorted({x["season"] for x in out if x.get("season")})}


def _game_lines(m, stat):
    return [{"date": int(r.date), "season": f"{int(r.season)-1}-{str(int(r.season))[2:]}",
             "opp": r.opp, "home": bool(r.home), "v": float(getattr(r, stat)),
             "min": float(r.minutes), "pts": float(r.points), "reb": float(r.rebounds),
             "ast": float(r.assists), "tpm": float(r.threes), "pra": float(r.pra)}
            for r in m.itertuples()]


def _windows(m, stat):
    """L3/L5/L10 averages (actual n labeled when fewer meetings exist)."""
    out = {}
    for n in (3, 5, 10):
        w = m.tail(n)
        out[f"l{n}"] = {"n": int(len(w)),
                        **{k: round(float(w[c].mean()), 2) for k, c in
                           (("min", "minutes"), ("pts", "points"), ("reb", "rebounds"),
                            ("ast", "assists"), ("tpm", "threes"), ("pra", "pra"),
                            ("v", stat))}}
    return out


_SIM = {"teams": None}


def team_profiles():
    """Current-season team style/defense profile derived from the 5-year
    history box scores (possessions, 3pt rate, blocks, def-reb share,
    points allowed per 100 poss). Cached; {} when no history."""
    if _SIM["teams"] is not None:
        return _SIM["teams"]
    rows, _, seasons = load_history()
    if not len(rows):
        _SIM["teams"] = {}
        return {}
    cur = rows[rows.season == rows.season.max()]
    tg = cur.groupby(["gid", "team"]).agg(
        fga=("fieldGoalsAttempted", "sum"), fta=("freeThrowsAttempted", "sum"),
        orb=("offensiveRebounds", "sum"), tov=("turnovers", "sum"),
        tpa=("threePointFieldGoalsAttempted", "sum"), blk=("blocks", "sum"),
        drb=("defensiveRebounds", "sum"), pts=("points", "sum"),
        opp=("opp", "first")).reset_index()
    tg["poss"] = tg.fga + 0.44 * tg.fta - tg.orb + tg.tov
    prof = {}
    for team, g in tg.groupby("team"):
        against = tg[tg.opp == team]
        prof[team] = {
            "pace": round(float(g.poss.mean()), 1),
            "tpa_rate": round(float(g.tpa.sum() / max(g.fga.sum(), 1)), 3),
            "blk": round(float(g.blk.mean()), 2),
            "drb_share": round(float(g.drb.sum() / max(g.drb.sum() + against.orb.sum(), 1)), 3),
            "def_rtg": round(float(against.pts.sum() / max(against.poss.sum(), 1) * 100), 1),
            "games": int(len(g))}
    ranked = sorted(prof, key=lambda t: prof[t]["def_rtg"])
    for i, t in enumerate(ranked):
        prof[t]["def_rank"] = i + 1     # 1 = best defense (fewest pts/100)
    _SIM["teams"] = prof
    return prof


def similar_teams(opp, k=6):
    """Two lenses: (a) similar ranked defense = nearest by current-season
    defensive rating (pts allowed/100 poss from history box scores);
    (b) similar playstyle = nearest by z-scored pace, 3pt rate, blocks/g
    (rim protection), defensive-rebound share."""
    prof = team_profiles()
    if opp not in prof:
        return {"defense": [], "style": [], "profile": None, "method": "unverified: no team profile"}
    feats = ["pace", "tpa_rate", "blk", "drb_share"]
    mu = {f: float(np.mean([p[f] for p in prof.values()])) for f in feats}
    sd = {f: float(np.std([p[f] for p in prof.values()])) or 1.0 for f in feats}
    z = lambda t: np.array([(prof[t][f] - mu[f]) / sd[f] for f in feats])
    others = [t for t in prof if t != opp]
    defense = sorted(others, key=lambda t: abs(prof[t]["def_rtg"] - prof[opp]["def_rtg"]))[:k]
    style = sorted(others, key=lambda t: float(np.linalg.norm(z(t) - z(opp))))[:k]
    return {"defense": defense, "style": style, "profile": prof[opp],
            "profiles": {t: prof[t] for t in set(defense + style)},
            "method": ("defense lens: nearest current-season defensive rating "
                       "(pts allowed/100 poss, history box scores); style lens: "
                       "nearest z-scored pace + 3pt rate + blocks/g + def-reb share")}


def similar_teams_history(pid, opp, stat, season_avg):
    """Player's last 10 games vs teams similar to tonight's opponent, both
    lenses, with averages vs his current season average. Sample labeled."""
    rows, by_pid, seasons = load_history()
    sim = similar_teams(opp)
    g = by_pid.get(pid)
    out = {"method": sim["method"], "profile": sim["profile"],
           "history_seasons": seasons}
    for lens in ("defense", "style"):
        teams = sim[lens]
        rec = {"teams": teams, "n": 0, "games": [], "avg": None,
               "season_avg": round(float(season_avg), 2) if season_avg is not None else None,
               "ratio": None, "seasons": []}
        if g is not None and teams and stat in g:
            m = g[g.opp.isin(teams)].sort_values("date").tail(10)
            if len(m):
                rec.update(n=int(len(m)), games=_game_lines(m, stat),
                           avg=round(float(m[stat].mean()), 2),
                           windows=_windows(m, stat),
                           seasons=sorted({f"{int(y)-1}-{str(int(y))[2:]}" for y in m.season}),
                           ratio=(round(float(m[stat].mean() / season_avg), 3)
                                  if season_avg else None))
        out[lens] = rec
    return out
