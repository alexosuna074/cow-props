#!/usr/bin/env python3
"""Collect 5 completed seasons + current-to-date of NBA regular-season player
game logs from ESPN public JSON (same endpoints/patterns as collect.py), and
build compact player-vs-opponent aggregates for Cow Props.

Usage: python3 scripts/collect_history.py [--seasons 2022,2023,2024,2025,2026,2027]
Season = ESPN season year (ending year): 2022 = 2021-22 ... 2026 = 2025-26,
2027 = 2026-27 current to date.

Cache (incremental/idempotent):
  nba/history/events_<season>.json       completed regular-season event ids
  nba/history/player_games_<season>.csv  one row per player-game (played only)
Completed seasons with a full cache are skipped; the current season only
fetches games not already cached. Derived aggregates:
  nba/history/player_vs_opp.json         per player-vs-opponent aggregates
  nba/history/history_meta.json          coverage summary
Raw logs stay local (gitignored working data); only aggregates are small
enough to ship. Never fabricates: failed games are counted and reported.
"""
import argparse
import datetime as dt
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "nba" / "history"
H = {"User-Agent": "Mozilla/5.0"}
TODAY = dt.date.today()
# ESPN abbreviation drift across seasons -> current collect.py codes
ABBR = {"GSW": "GS", "SAS": "SA", "NOP": "NO", "NYK": "NY", "UTA": "UTAH",
        "WAS": "WSH", "PHO": "PHX", "CHO": "CHA", "BRK": "BKN"}
NBA_TEAMS = {"ATL", "BKN", "BOS", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GS",
             "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NO", "NY",
             "OKC", "ORL", "PHI", "PHX", "POR", "SA", "SAC", "TOR", "UTAH", "WSH"}
COLS = ["season", "game_id", "date", "team", "opp", "home_away", "player_id",
        "player", "position", "starter", "minutes", "points", "rebounds",
        "assists", "threes", "steals", "blocks", "turnovers",
        "fieldGoalsMade", "fieldGoalsAttempted", "threePointFieldGoalsAttempted",
        "freeThrowsMade", "freeThrowsAttempted", "offensiveRebounds",
        "defensiveRebounds", "fouls", "plusMinus"]


def get(url, tries=4):
    """Polite fetch with backoff; None on 400/404 or repeated failure."""
    s = requests.Session()
    s.headers.update(H)
    for i in range(tries):
        try:
            r = s.get(url, timeout=60)
            if r.status_code == 200:
                return r.json()
            if r.status_code in (400, 404):
                return None
            if r.status_code == 429:
                time.sleep(5 * (i + 1))
        except Exception:
            pass
        time.sleep(1.5 * (i + 1))
    return None


def pmap(fn, items, workers=8):
    with ThreadPoolExecutor(workers) as ex:
        return list(ex.map(fn, items))


def season_range(season):
    """Regular season window: Oct 1 (season-1) .. Apr 30 (season), capped today."""
    start = dt.date(season - 1, 10, 1)
    end = min(dt.date(season, 4, 30), TODAY)
    return start, end


def fetch_events(season):
    cache = OUT / f"events_{season}.json"
    start, end = season_range(season)
    done_season = end < TODAY
    if cache.exists() and done_season:
        evs = json.loads(cache.read_text())
        if len(evs) >= 1100:
            print(f"  {season}: events cached ({len(evs)})")
            return evs
    days, d = [], start
    while d <= end:
        days.append(d.strftime("%Y%m%d"))
        d += dt.timedelta(days=1)

    def day(ds):
        doc = get(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={ds}&limit=300")
        if not doc:
            return []
        return [{"id": e["id"], "date": ds} for e in doc.get("events", [])
                if e["status"]["type"]["completed"]
                and (e.get("season") or {}).get("type") == 2
                and (e.get("season") or {}).get("year") == season]

    evs = sorted({e["id"]: e for xs in pmap(day, days) for e in xs}.values(),
                 key=lambda x: x["date"])
    cache.write_text(json.dumps(evs))
    print(f"  {season}: {len(evs)} completed regular-season events {start}..{end}")
    return evs


def box(season, e):
    eid, ds = e["id"], e["date"]
    doc = get(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={eid}")
    if not doc or "boxscore" not in doc:
        return None
    comp = doc["header"]["competitions"][0]["competitors"]
    ab = {c["team"]["id"]: ABBR.get(c["team"]["abbreviation"], c["team"]["abbreviation"]) for c in comp}
    ha = {c["team"]["id"]: c["homeAway"] for c in comp}
    ids = list(ab)
    if len(ids) != 2 or not set(ab.values()) <= NBA_TEAMS:
        return []          # exhibition / non-NBA opponent: skip, not a failure
    if (doc["header"].get("season") or {}).get("type") != 2:
        return []
    rows = []
    for p in doc["boxscore"]["players"]:
        tid = p["team"]["id"]
        opp = [i for i in ids if i != tid][0]
        for blk in p["statistics"]:
            keys = blk["keys"]
            for a in blk["athletes"]:
                if a.get("didNotPlay") or not a.get("stats"):
                    continue
                r = {"season": season, "game_id": eid, "date": int(ds),
                     "team": ab[tid], "opp": ab[opp], "home_away": ha[tid],
                     "player_id": a["athlete"]["id"], "player": a["athlete"]["displayName"],
                     "position": (a["athlete"].get("position") or {}).get("abbreviation"),
                     "starter": bool(a.get("starter"))}
                for k, v in zip(keys, a["stats"]):
                    if "-" in k:
                        k1, k2 = k.split("-")
                        m, _, att = str(v).partition("-")
                        r[k1], r[k2] = m, att
                    else:
                        r[k] = v
                r["threes"] = r.get("threePointFieldGoalsMade")
                rows.append({c: r.get(c) for c in COLS})
    return rows


def collect_season(season):
    OUT.mkdir(parents=True, exist_ok=True)
    csv = OUT / f"player_games_{season}.csv"
    evs = fetch_events(season)
    have = pd.DataFrame(columns=COLS)
    if csv.exists():
        have = pd.read_csv(csv, dtype={"game_id": str, "player_id": str})
    cached_ids = set(have.game_id.astype(str)) if len(have) else set()
    todo = [e for e in evs if str(e["id"]) not in cached_ids]
    print(f"  {season}: {len(cached_ids)} games cached, {len(todo)} to fetch")
    failed = 0
    if todo:
        res = pmap(lambda e: box(season, e), todo)
        new = [r for rows in res if rows for r in rows]
        failed = sum(1 for rows in res if rows is None)
        if new:
            have = pd.concat([have, pd.DataFrame(new)], ignore_index=True)
    if len(have):
        for c in COLS:
            if c not in have.columns:
                have[c] = None
            if c not in ("team", "opp", "home_away", "player", "position", "starter"):
                have[c] = pd.to_numeric(have[c].astype(str).str.lstrip("+"), errors="coerce")
        have = have[have.minutes > 0].drop_duplicates(["game_id", "player_id"])
        have = have.sort_values(["date", "game_id", "team", "player"])
        have.to_csv(csv, index=False)
    games = have.game_id.nunique() if len(have) else 0
    print(f"  {season}: {games} games, {len(have)} player-games, "
          f"{have.player_id.nunique() if len(have) else 0} players, {failed} fetch failures")
    return have, {"season": season, "label": f"{season-1}-{str(season)[2:]}",
                  "events": len(evs), "games": int(games),
                  "player_games": int(len(have)),
                  "players": int(have.player_id.nunique()) if len(have) else 0,
                  "fetch_failures": failed,
                  "date_min": int(have.date.min()) if len(have) else None,
                  "date_max": int(have.date.max()) if len(have) else None}


def build_aggregates(frames):
    """Compact per player-vs-opponent aggregates + season splits + last meetings."""
    df = pd.concat(frames, ignore_index=True)
    df["pra"] = df.points + df.rebounds + df.assists
    df["pr"] = df.points + df.rebounds
    df["pa"] = df.points + df.assists
    df["ra"] = df.rebounds + df.assists
    stats = ["minutes", "points", "rebounds", "assists", "threes", "pra", "pr", "pa", "ra",
             "steals", "blocks", "turnovers", "fieldGoalsMade", "fieldGoalsAttempted",
             "threePointFieldGoalsAttempted", "freeThrowsMade", "freeThrowsAttempted",
             "offensiveRebounds", "defensiveRebounds", "fouls", "plusMinus"]
    # Compact array format (stat order in "stats" header) so the derived file
    # stays shippable: dict-per-stat was 32 MB, arrays are ~1/4 of that.
    split_stats = ["minutes", "points", "rebounds", "assists", "threes", "pra",
                   "steals", "blocks", "turnovers"]
    out, names = {}, {}
    for (pid, opp), g in df.groupby(["player_id", "opp"]):
        g = g.sort_values("date")
        names[str(pid)] = g.player.iloc[-1]
        rec = {"team_last": g.team.iloc[-1], "gp": int(len(g)),
               "avg": [round(float(g[s].mean()), 2) for s in stats],
               "seasons": {}, "last": []}
        for season, sg in g.groupby("season"):
            rec["seasons"][str(int(season))] = [int(len(sg))] + [
                round(float(sg[s].mean()), 2) for s in split_stats]
        for r in g.tail(5).itertuples():
            rec["last"].append([int(r.date), int(r.season), r.team,
                                int(r.home_away == "home"), float(r.minutes),
                                float(r.points), float(r.rebounds), float(r.assists),
                                float(r.threes), float(r.pra)])
        out.setdefault(str(pid), {})[opp] = rec
    season_avgs = {}
    for (pid, season), g in df.groupby(["player_id", "season"]):
        season_avgs.setdefault(str(pid), {})[str(int(season))] = {
            "team_last": g.team.iloc[-1], "gp": int(len(g)),
            "gs": int(g.starter.sum()),
            "avg": [round(float(g[s].mean()), 2) for s in stats]}
    derived = {"format": "v2-arrays", "stats": stats, "split_stats": ["gp"] + split_stats,
               "last_cols": ["date", "season", "team", "home", "min", "pts", "reb", "ast", "tpm", "pra"],
               "players": names, "player_vs_opp": out,
               "player_season_avgs": season_avgs}
    path = OUT / "player_vs_opp.json"
    path.write_text(json.dumps(derived, separators=(",", ":")))
    print(f"aggregates: {len(out)} players, "
          f"{sum(len(v) for v in out.values())} player-vs-opp pairs, "
          f"{path.stat().st_size/1e6:.2f} MB -> {path}")
    return df


def main():
    ap = argparse.ArgumentParser()
    cur = TODAY.year + 1 if TODAY.month >= 10 else TODAY.year
    ap.add_argument("--seasons", default=",".join(str(s) for s in range(cur - 5, cur + 1)))
    args = ap.parse_args()
    seasons = [int(s) for s in args.seasons.split(",")]
    print(f"NBA history: seasons {seasons} (ESPN ending-year; {seasons[0]-1}-{str(seasons[0])[2:]} .. current)")
    frames, meta = [], []
    for s in seasons:
        df, m = collect_season(s)
        if len(df):
            frames.append(df)
        meta.append(m)
    if not frames:
        print("ERROR: no data collected", file=sys.stderr)
        return 1
    all_df = build_aggregates(frames)
    summary = {"built": dt.datetime.now().isoformat(timespec="seconds"),
               "source": "ESPN public scoreboard+summary JSON, regular season (season_type=2) only",
               "seasons": meta,
               "total_games": int(all_df.game_id.nunique()),
               "total_player_games": int(len(all_df)),
               "total_players": int(all_df.player_id.nunique())}
    (OUT / "history_meta.json").write_text(json.dumps(summary, indent=1))
    print(json.dumps(summary, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
