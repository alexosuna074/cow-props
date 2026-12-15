#!/usr/bin/env python3
"""Collect NBA, NFL and Champions League stats (players, teams, rankings, vs-position).

Sources: ESPN public JSON endpoints (NBA, UCL) and nflverse releases (NFL).
Usage: python collect.py [nba] [nfl] [ucl]   (no args = all)
Output: ../nba, ../nfl, ../ucl (CSV files)
"""
import datetime as dt
import io
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent


def ensure_out(league):
    """Create the gitignored working dir and seed missing files from samples/.

    On GitHub Actions the working dirs live only in cache; a cold cache used
    to crash collect with 'Cannot save file into a non-existent directory'.
    """
    import shutil
    out = ROOT / league
    out.mkdir(parents=True, exist_ok=True)
    seed = ROOT / "samples" / league
    if seed.is_dir():
        for f in seed.iterdir():
            if f.is_file() and not (out / f.name).exists():
                shutil.copy2(f, out / f.name)
    return out
H = {"User-Agent": "Mozilla/5.0"}
S = requests.Session()
S.headers.update(H)
TODAY = dt.date.today()


def get(url, tries=4, as_json=True):
    for i in range(tries):
        try:
            r = S.get(url, timeout=90)
            if r.status_code == 200:
                return r.json() if as_json else r
            if r.status_code in (400, 404):
                return None
        except Exception:
            pass
    return None


def pmap(fn, items, workers=10):
    with ThreadPoolExecutor(workers) as ex:
        return list(ex.map(fn, items))


def rank_cols(df, cols, ascending_cols=()):
    """Add <col>_rank columns (1 = best). Higher is better unless in ascending_cols."""
    for c in cols:
        if c in df and pd.api.types.is_numeric_dtype(df[c]):
            df[c + "_rank"] = df[c].rank(ascending=c in ascending_cols, method="min").astype("Int64")
    return df


def dates(start, end):
    d = start
    while d <= end:
        yield d.strftime("%Y%m%d")
        d += dt.timedelta(days=1)


# ----------------------------------------------------------------- ESPN generic
def espn_athlete_table(sport, league):
    base = f"https://site.web.api.espn.com/apis/common/v3/sports/{sport}/{league}/statistics/byathlete"
    first = get(f"{base}?limit=100&page=1")
    if not first:
        return pd.DataFrame()
    pages = first["pagination"]["pages"]
    docs = [first] + [get(f"{base}?limit=100&page={p}") for p in range(2, pages + 1)]
    rows = []
    for d in docs:
        if not d:
            continue
        cats = d["categories"]
        for a in d["athletes"]:
            ath = a["athlete"]
            row = {
                "id": ath.get("id"), "name": ath.get("displayName"),
                "team": ath.get("teamShortName") or ath.get("teamName"),
                "position": (ath.get("position") or {}).get("abbreviation"),
                "age": ath.get("age"),
            }
            for c, ac in zip(cats, a["categories"]):
                for n, v, rk in zip(c["names"], ac["values"], ac.get("ranks", [])):
                    row[f"{c['name']}.{n}"] = v
                    if rk not in ("-", None, ""):
                        row[f"{c['name']}.{n}_espnrank"] = rk
            rows.append(row)
    return pd.DataFrame(rows)


def espn_team_stats(sport, league):
    teams = get(f"https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/teams?limit=100")
    tl = teams["sports"][0]["leagues"][0]["teams"]
    ids = [(t["team"]["id"], t["team"]["displayName"], t["team"]["abbreviation"]) for t in tl]

    def one(t):
        tid, name, ab = t
        d = get(f"https://site.web.api.espn.com/apis/site/v2/sports/{sport}/{league}/teams/{tid}/statistics")
        row = {"team_id": tid, "team": name, "abbr": ab}
        if not d:
            return row
        res = d.get("results", d)
        for side in ("stats", "opponent"):
            blk = res.get(side)
            if isinstance(blk, list):          # NFL returns opponent splits as a list
                blk = next((b for b in blk if isinstance(b, dict) and b.get("categories")), None)
            if not isinstance(blk, dict):
                continue
            for cat in blk.get("categories", []):
                for s in cat.get("stats", []):
                    k = f"{'opp_' if side == 'opponent' else ''}{cat['name']}.{s['name']}"
                    row[k] = s.get("value")
                    if s.get("rank") is not None:
                        row[k + "_espnrank"] = s.get("rank")
        return row

    return pd.DataFrame(pmap(one, ids))


def espn_events(sport, league, start, end):
    def day(ds):
        d = get(f"https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard?dates={ds}&limit=300")
        if not d:
            return []
        return [(e["id"], ds, e["status"]["type"]["completed"]) for e in d.get("events", [])]

    out = [x for xs in pmap(day, list(dates(start, end)), 12) for x in xs]
    return sorted({e[0]: e for e in out if e[2]}.values(), key=lambda x: x[1])


# ----------------------------------------------------------------------- NBA
def nba():
    out = ensure_out("nba")
    print("NBA: season player stats ...")
    pl = espn_athlete_table("basketball", "nba")
    pl.to_csv(out / "players_season.csv", index=False)
    print("  players", len(pl))
    print("NBA: team stats ...")
    tm = espn_team_stats("basketball", "nba")
    tm.to_csv(out / "teams_season_espn.csv", index=False)
    print("  teams", len(tm))

    print("NBA: game box scores ...")
    start = dt.date(TODAY.year if TODAY.month >= 10 else TODAY.year - 1, 10, 1)
    evs = espn_events("basketball", "nba", start, TODAY)
    print("  completed games", len(evs))

    def box(e):
        eid, ds, _ = e
        d = get(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={eid}")
        if not d:
            return [], []
        comp = d["header"]["competitions"][0]["competitors"]
        ab = {c["team"]["id"]: c["team"]["abbreviation"] for c in comp}
        ha = {c["team"]["id"]: c["homeAway"] for c in comp}
        score = {c["team"]["id"]: c.get("score") for c in comp}
        ids = list(ab)
        stype = (d["header"].get("season") or {}).get("type")
        prow, trow = [], []
        for t in d["boxscore"]["teams"]:
            tid = t["team"]["id"]
            opp = [i for i in ids if i != tid][0]
            r = {"game_id": eid, "date": ds, "season_type": stype, "team": ab[tid], "opp": ab[opp],
                 "home_away": ha[tid], "pts": score[tid], "opp_pts": score[opp]}
            for s in t["statistics"]:
                if "-" in s["name"]:
                    k1, k2 = s["name"].split("-")
                    m, _, att = str(s.get("displayValue")).partition("-")
                    r[k1], r[k2] = m, att
                else:
                    r[s["name"]] = s.get("displayValue")
            trow.append(r)
        for p in d["boxscore"]["players"]:
            tid = p["team"]["id"]
            opp = [i for i in ids if i != tid][0]
            for blk in p["statistics"]:
                keys = blk["keys"]
                for a in blk["athletes"]:
                    dnp = bool(a.get("didNotPlay") or not a.get("stats"))
                    r = {"game_id": eid, "date": ds, "season_type": stype, "team": ab[tid], "opp": ab[opp],
                         "home_away": ha[tid], "player_id": a["athlete"]["id"],
                         "player": a["athlete"]["displayName"],
                         "position": (a["athlete"].get("position") or {}).get("abbreviation"),
                         "starter": a.get("starter"), "dnp": dnp, "dnp_reason": a.get("reason") if dnp else None,
                         "role": "dnp" if dnp else ("starter" if a.get("starter") else "bench")}
                    for k, v in zip(keys, a.get("stats") or []):
                        if "-" in k:
                            k1, k2 = k.split("-")
                            m, _, att = str(v).partition("-")
                            r[k1], r[k2] = m, att
                        else:
                            r[k] = v
                    prow.append(r)
        return prow, trow

    res = pmap(box, evs, 10)
    pg = pd.DataFrame([r for p, _ in res for r in p])
    tg = pd.DataFrame([r for _, t in res for r in t])
    nba_teams = set(tm["abbr"])
    keep = lambda df: df[(df.season_type == 2) & df.team.isin(nba_teams) & df.opp.isin(nba_teams)].copy()
    pg, tg = keep(pg), keep(tg)   # regular season (incl. NBA Cup), NBA vs NBA only
    for c in pg.columns:
        if c not in ("game_id", "date", "season_type", "team", "opp", "home_away", "player_id", "player",
                     "position", "starter", "dnp", "dnp_reason", "role"):
            pg[c] = pd.to_numeric(pg[c], errors="coerce")
    pg.to_csv(out / "player_games.csv", index=False)
    sums = [c for c in pg.select_dtypes("number").columns if c != "season_type"]
    played = pg[pg.role != "dnp"]
    key = ["player_id", "player"]
    ps = played.groupby(key).agg({**{"team": "last", "position": "last"}, **{c: "sum" for c in sums}})
    ps["games"] = played.groupby(key).size()
    ps["games_started"] = played.groupby(key).role.apply(lambda x: (x == "starter").sum())
    ps["games_bench"] = played.groupby(key).role.apply(lambda x: (x == "bench").sum())
    ps["games_dnp"] = pg[pg.role == "dnp"].groupby(key).size()
    ps["games_dnp"] = ps["games_dnp"].fillna(0).astype(int)
    for c in sums:
        ps[c + "_pg"] = (ps[c] / ps["games"]).round(2)
    ps = ps.reset_index()
    ps["qualified_10gp"] = ps["games"] >= 10
    rcols = [c for c in ps.columns if c.endswith("_pg")] + sums
    q = ps[ps.qualified_10gp]
    for c in rcols:   # rank among players with >= 10 games played (1 = highest)
        ps[c + "_rank"] = q[c].rank(ascending=False, method="min").reindex(ps.index).astype("Int64")
    ps = ps.copy()
    ps.sort_values("points", ascending=False).to_csv(out / "players_season_all_boxscore.csv", index=False)
    # ESPN team table has no ranks: add them (1 = highest value)
    tm = rank_cols(tm, [c for c in tm.select_dtypes("number").columns if c != "team_id"])
    tm.to_csv(out / "teams_season_espn.csv", index=False)
    tg.to_csv(out / "team_games.csv", index=False)
    print("  player-games", len(pg), "team-games", len(tg))

    # per-team offense / defense from box scores (points for/against + all stats)
    num = tg.copy()
    for c in num.columns:
        if c not in ("game_id", "date", "season_type", "team", "opp", "home_away"):
            num[c] = pd.to_numeric(num[c], errors="coerce")
    off = num.groupby("team").mean(numeric_only=True)
    opp_cols = {c: "opp_" + c for c in off.columns}
    deff = num.groupby("opp").mean(numeric_only=True).drop(columns=["pts", "opp_pts"]).rename(columns=opp_cols)
    ts = off.join(deff)
    ts["games"] = num.groupby("team").size()
    ts["win"] = (num.assign(w=num.pts > num.opp_pts).groupby("team").w.sum())
    ts["net_pts"] = ts["pts"] - ts["opp_pts"]
    low_good = [c for c in ts.columns if c.startswith("opp_") and c not in ("opp_pts",)] + ["opp_pts"]
    high_good = [c for c in off.columns]
    ts = rank_cols(ts.reset_index(), high_good + ["net_pts"], ascending_cols=())
    ts = rank_cols(ts, [c for c in low_good if c in ts], ascending_cols=low_good)
    ts.to_csv(out / "teams_offense_defense_ranks.csv", index=False)

    # stats allowed to each position, per team per game, ranked (1 = allows the most)
    stat_cols = [c for c in ["points", "rebounds", "assists", "steals", "blocks", "turnovers", "offensiveRebounds",
                             "defensiveRebounds", "minutes", "fieldGoalsMade", "fieldGoalsAttempted",
                             "threePointFieldGoalsMade", "threePointFieldGoalsAttempted", "freeThrowsMade",
                             "freeThrowsAttempted"] if c in pg]
    g = pg.groupby(["opp", "position", "game_id"])[stat_cols].sum().reset_index()
    vs = g.groupby(["opp", "position"])[stat_cols].mean().round(2)
    vs["games"] = g.groupby(["opp", "position"]).size()
    vs = vs.reset_index().rename(columns={"opp": "defense_team"})
    for c in stat_cols:
        vs[c + "_rank_allowed"] = vs.groupby("position")[c].rank(ascending=False, method="min").astype("Int64")
    vs.to_csv(out / "defense_vs_position.csv", index=False)
    print("  wrote defense_vs_position", len(vs))


# ----------------------------------------------------------------------- NFL
NFLV = "https://github.com/nflverse/nflverse-data/releases/download"


def nfl_csv(tag, name):
    r = get(f"{NFLV}/{tag}/{name}.gz", as_json=False) or get(f"{NFLV}/{tag}/{name}", as_json=False)
    if r is None:
        return None
    return pd.read_csv(io.BytesIO(r.content), compression="gzip" if r.content[:2] == b"\x1f\x8b" else None,
                       low_memory=False)


def nfl():
    out = ensure_out("nfl")
    yr = TODAY.year if TODAY.month >= 8 else TODAY.year - 1
    print("NFL: nflverse downloads for", yr)
    files = {
        "players_weekly.csv": ("stats_player", f"stats_player_week_{yr}.csv"),
        "players_season_reg.csv": ("stats_player", f"stats_player_reg_{yr}.csv"),
        "teams_weekly.csv": ("stats_team", f"stats_team_week_{yr}.csv"),
        "teams_season_reg.csv": ("stats_team", f"stats_team_reg_{yr}.csv"),
        "snap_counts.csv": ("snap_counts", f"snap_counts_{yr}.csv"),
        "injuries.csv": ("injuries", f"injuries_{yr}.csv"),
        "depth_charts.csv": ("depth_charts", f"depth_charts_{yr}.csv"),
        "pfr_week_pass.csv": ("pfr_advstats", f"advstats_week_pass_{yr}.csv"),
        "pfr_week_rush.csv": ("pfr_advstats", f"advstats_week_rush_{yr}.csv"),
        "pfr_week_rec.csv": ("pfr_advstats", f"advstats_week_rec_{yr}.csv"),
        "pfr_week_def.csv": ("pfr_advstats", f"advstats_week_def_{yr}.csv"),
        "rosters.csv": ("rosters", f"roster_{yr}.csv"),
    }
    for ng in ("passing", "rushing", "receiving"):
        files[f"nextgen_{ng}.csv"] = ("nextgen_stats", f"ngs_{ng}.csv")
    dfs = {}
    for fn, (tag, name) in files.items():
        df = nfl_csv(tag, name)
        if df is None:
            print("  missing", tag, name)
            continue
        if fn.startswith("nextgen") and "season" in df:
            df = df[df["season"] == yr]
        df.to_csv(out / fn, index=False)
        dfs[fn] = df
        print("  ", fn, df.shape)

    ps = dfs.get("players_season_reg.csv")
    if ps is not None and "position" in ps:
        nc = [c for c in ps.select_dtypes("number").columns if c not in ("season",)]
        ranks = {f"{c}_rank_in_pos": ps.groupby("position")[c].rank(ascending=False, method="min").astype("Int64")
                 for c in nc}
        ranks.update({f"{c}_rank_overall": ps[c].rank(ascending=False, method="min").astype("Int64") for c in nc})
        ps = pd.concat([ps, pd.DataFrame(ranks)], axis=1)
        ps.to_csv(out / "players_season_reg.csv", index=False)
        print("   added player ranks", ps.shape)
    pw = dfs.get("players_weekly.csv")
    tw = dfs.get("teams_weekly.csv")
    if tw is not None:
        tw = tw[tw.get("season_type", "REG") == "REG"] if "season_type" in tw else tw
        num = tw.select_dtypes("number").drop(columns=["season", "week"], errors="ignore")
        off = num.groupby(tw["team"]).mean()
        off.columns = ["off_" + c for c in off.columns]
        deff = num.groupby(tw["opponent_team"]).mean() if "opponent_team" in tw else None
        if deff is not None:
            deff.columns = ["def_allowed_" + c for c in deff.columns]
            t = off.join(deff)
        else:
            t = off
        t["games"] = tw.groupby("team").size()
        offc = [c for c in t.columns if c.startswith("off_")]
        defc = [c for c in t.columns if c.startswith("def_allowed_")]
        t = t.reset_index()
        t = rank_cols(t, offc)                                  # rank 1 = highest per game
        t = rank_cols(t, defc, ascending_cols=defc)             # rank 1 = allows least
        t.to_csv(out / "teams_offense_defense_ranks.csv", index=False)
        print("   wrote teams_offense_defense_ranks", t.shape)

    if pw is not None and "opponent_team" in pw:
        pw = pw[pw["season_type"] == "REG"] if "season_type" in pw else pw
        stats = [c for c in ["completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions",
                             "carries", "rushing_yards", "rushing_tds", "targets", "receptions", "receiving_yards",
                             "receiving_tds", "sacks_suffered", "fantasy_points", "fantasy_points_ppr"] if c in pw]
        g = pw.groupby(["opponent_team", "position", "week"])[stats].sum().reset_index()
        vs = g.groupby(["opponent_team", "position"])[stats].mean().round(2)
        vs["games"] = g.groupby(["opponent_team", "position"]).size()
        vs = vs.reset_index().rename(columns={"opponent_team": "defense_team"})
        for c in stats:
            vs[c + "_rank_allowed"] = vs.groupby("position")[c].rank(ascending=False, method="min").astype("Int64")
        vs.to_csv(out / "defense_vs_position.csv", index=False)
        print("   wrote defense_vs_position", vs.shape)

    print("NFL: ESPN team stats (with ESPN's own ranks) ...")
    espn_team_stats("football", "nfl").to_csv(out / "teams_season_espn.csv", index=False)


# ----------------------------------------------------------------------- UCL
def pos_group(ab):
    ab = ab.upper() if isinstance(ab, str) else ""
    if ab in ("G", "GK"):
        return "GK"
    if ab.startswith(("CD", "LB", "RB", "SW", "D", "LWB", "RWB")):
        return "DEF"
    if ab.startswith(("CM", "DM", "AM", "LM", "RM", "M", "CAM", "CDM")):
        return "MID"
    if ab.startswith(("F", "ST", "CF", "LF", "RF", "SS", "LW", "RW")):
        return "FWD"
    return "SUB/UNK"


def ucl():
    out = ensure_out("ucl")
    start = dt.date(TODAY.year if TODAY.month >= 7 else TODAY.year - 1, 7, 1)
    print("UCL: scanning scoreboard", start, "->", TODAY)
    evs = espn_events("soccer", "uefa.champions", start, TODAY)
    print("  completed matches", len(evs))

    def box(e):
        eid, ds, _ = e
        d = get(f"https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/summary?event={eid}")
        if not d:
            return [], []
        comp = d["header"]["competitions"][0]["competitors"]
        ab = {c["team"]["id"]: c["team"]["abbreviation"] for c in comp}
        nm = {c["team"]["id"]: c["team"]["displayName"] for c in comp}
        sc = {c["team"]["id"]: c.get("score") for c in comp}
        ids = list(ab)
        if len(ids) != 2:
            return [], []
        stage = (d["header"].get("season") or {}).get("type")
        prow, trow = [], []
        for t in d["boxscore"]["teams"]:
            tid = t["team"]["id"]
            opp = [i for i in ids if i != tid][0]
            r = {"game_id": eid, "date": ds, "stage": stage, "team": nm[tid], "abbr": ab[tid], "opp": nm[opp],
                 "goals": sc[tid], "goals_against": sc[opp]}
            for s in t["statistics"]:
                r[s["name"]] = s.get("value")
            trow.append(r)
        for ro in d.get("rosters", []):
            tid = ro["team"]["id"]
            if tid not in nm:
                continue
            opp = [i for i in ids if i != tid][0]
            for p in ro.get("roster", []):
                stats = {s["name"]: s.get("value") for s in p.get("stats", [])}
                pos = (p.get("position") or {}).get("abbreviation")
                r = {"game_id": eid, "date": ds, "team": nm[tid], "opp": nm[opp], "player_id": p["athlete"].get("id"),
                     "player": p["athlete"].get("displayName"), "position": pos, "pos_group": pos_group(pos),
                     "starter": p.get("starter"), "subbed_in": p.get("subbedIn"), "subbed_out": p.get("subbedOut")}
                r.update(stats)
                r["role"] = "starter" if p.get("starter") else ("bench_used" if stats.get("appearances") else "bench_unused")
                prow.append(r)
        return prow, trow

    res = pmap(box, evs, 10)
    pg = pd.DataFrame([r for p, _ in res for r in p])
    tg = pd.DataFrame([r for _, t in res for r in t])
    for c in tg.columns:
        if c not in ("game_id", "date", "stage", "team", "abbr", "opp"):
            tg[c] = pd.to_numeric(tg[c], errors="coerce")
    # subs come through as position "SUB": give them their usual (most common non-sub) position
    usual = pg[~pg.position.isin(["SUB", None]) & pg.position.notna()].groupby("player_id").position.agg(
        lambda x: x.mode().iat[0] if len(x.mode()) else None)
    pg["position_played"] = pg["position"]
    pg["position"] = pg.player_id.map(usual).fillna(pg["position"])
    pg["pos_group"] = pg["position"].map(pos_group)
    pg.to_csv(out / "player_games.csv", index=False)
    tg.to_csv(out / "team_games.csv", index=False)
    print("  player-games", pg.shape, "team-games", tg.shape)

    ident = ["player_id", "player", "team", "position", "pos_group"]
    num = pg.select_dtypes("number").columns.tolist()
    season = pg.groupby(["player_id", "player"]).agg(
        {**{"team": "last", "position": "last", "pos_group": "last"}, **{c: "sum" for c in num}}).reset_index()
    gp = pg.groupby(["player_id", "player"])
    season["games_started"] = gp.starter.sum().values
    season["games_bench_used"] = gp.role.apply(lambda x: (x == "bench_used").sum()).values
    season["games_bench_unused"] = gp.role.apply(lambda x: (x == "bench_unused").sum()).values
    for c in ("totalGoals", "goalAssists", "totalShots", "shotsOnTarget", "saves"):
        if c in season:
            season[c + "_per_game"] = (season[c] / season["appearances"]).round(3)
    rc = [c for c in season.select_dtypes("number").columns if not c.endswith("_rank")]
    season = rank_cols(season, rc)                                   # rank among all UCL players (1 = highest)
    for c in rc:                                                     # rank within position group
        season[c + "_rank_in_pos"] = season.groupby("pos_group")[c].rank(ascending=False, method="min").astype("Int64")
    season = season.copy()
    season.sort_values("totalGoals", ascending=False).to_csv(out / "players_season.csv", index=False)
    print("  wrote players_season", season.shape)

    tn = tg.copy()
    numc = [c for c in tn.select_dtypes("number").columns]
    off = tn.groupby("team")[numc].mean()
    deff = tn.groupby("opp")[numc].mean()
    deff.columns = ["allowed_" + c for c in deff.columns]
    t = off.join(deff)
    t["matches"] = tn.groupby("team").size()
    t = t.reset_index()
    t = rank_cols(t, numc)
    ac = [c for c in t.columns if c.startswith("allowed_")]
    t = rank_cols(t, ac, ascending_cols=ac)
    t.to_csv(out / "teams_offense_defense_ranks.csv", index=False)

    sc = [c for c in ["totalGoals", "goalAssists", "totalShots", "shotsOnTarget", "foulsCommitted", "yellowCards",
                      "saves", "shotsFaced", "goalsConceded"] if c in pg]
    g = pg.groupby(["opp", "pos_group", "game_id"])[sc].sum().reset_index()
    vs = g.groupby(["opp", "pos_group"])[sc].mean().round(3)
    vs["matches"] = g.groupby(["opp", "pos_group"]).size()
    vs = vs.reset_index().rename(columns={"opp": "defense_team"})
    for c in sc:
        vs[c + "_rank_allowed"] = vs.groupby("pos_group")[c].rank(ascending=False, method="min").astype("Int64")
    vs.to_csv(out / "defense_vs_position.csv", index=False)

    st = get("https://site.api.espn.com/apis/v2/sports/soccer/uefa.champions/standings")
    rows = []
    for grp in (st or {}).get("children", [st or {}]):
        for e in grp.get("standings", {}).get("entries", []):
            r = {"team": e["team"]["displayName"]}
            r.update({s["name"]: s.get("value") for s in e["stats"]})
            rows.append(r)
    pd.DataFrame(rows).to_csv(out / "standings.csv", index=False)
    print("  wrote standings", len(rows))


if __name__ == "__main__":
    which = sys.argv[1:] or ["nba", "nfl", "ucl"]
    for w in which:
        {"nba": nba, "nfl": nfl, "ucl": ucl}[w]()
    print("done")
