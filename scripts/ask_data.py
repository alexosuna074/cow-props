"""Season player index for Ask Cow: every player with game logs this season,
not just tonight's slate. Embedded in data.js (lg.<league>.ask_players) so the
workflow's data commit keeps it fresh. Compact arrays; combos derived client-side."""
import os
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
NBA_STATS = {"points": "points", "threes": "threePointFieldGoalsMade",
             "rebounds": "rebounds", "assists": "assists", "steals": "steals", "blocks": "blocks"}
NFL_STATS = ["passing_yards", "passing_tds", "passing_interceptions", "completions",
             "attempts", "carries", "rushing_yards", "rushing_tds", "receptions",
             "targets", "receiving_yards", "receiving_tds"]


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return 0
    return int(f) if f == int(f) else round(f, 1)


def nba_players():
    f = ROOT / "nba" / "player_games.csv"
    if not f.exists():
        return []
    df = pd.read_csv(f)
    df = df[(df.dnp != True) & (df.minutes.fillna(0) > 0)].sort_values("date")  # noqa: E712
    out = []
    for (pid, name), g in df.groupby(["player_id", "player"], sort=False):
        if len(g) < 3:
            continue
        last = g.iloc[-1]
        out.append({
            "pid": str(pid), "player": name, "team": last.team, "pos": last.position5 or last.position,
            "dates": [int(d) for d in g.date], "opps": [("vs " if h == "home" else "@") + str(o)
                                                        for h, o in zip(g.home_away, g.opp)],
            "mins": [_num(m) for m in g.minutes],
            "stats": {k: [_num(v) for v in g[col].fillna(0)] for k, col in NBA_STATS.items()},
        })
    return sorted(out, key=lambda p: p["player"])


def nfl_players():
    f = ROOT / "nfl" / "players_weekly.csv"
    if not f.exists():
        return []
    df = pd.read_csv(f, low_memory=False)
    if "season" in df:
        df = df[df.season == df.season.max()]
    df = df.sort_values("week")
    out = []
    for (pid, name), g in df.groupby(["player_id", "player_display_name"], sort=False):
        stats = {s: [_num(v) for v in g[s].fillna(0)] for s in NFL_STATS if s in g}
        if len(g) < 3 or not any(any(v) for v in stats.values()):
            continue
        last = g.iloc[-1]
        # home/away is not in the weekly file; label unverified client-side
        out.append({
            "pid": str(pid), "player": name, "team": last.team, "pos": last.position,
            "dates": [int(w) for w in g.week], "opps": ["vs " + str(o) for o in g.opponent_team],
            "mins": [], "stats": stats, "home_away_unverified": True,
        })
    return sorted(out, key=lambda p: p["player"])


def ask_players(lg):
    try:
        return nba_players() if lg == "nba" else nfl_players()
    except Exception as e:  # Ask index must never break the board build
        print(f"  ask index failed for {lg}: {e}")
        return []
