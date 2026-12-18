#!/usr/bin/env python3
"""Build history-players.js: compact 5-year player-vs-opponent history for
every active-ish NBA player, so the Players tab chart toggle and Ask Cow
("player vs team", "player vs similar ranked teams") work for any
player/team, not only tonight's props.

Per player: name/team/pos, current-season averages, and vs each opponent
the last 10 meetings as compact rows
[date, home, min, pts, reb, ast, tpm, stl, blk, tov] plus total gp.
Similar-defense / similar-playstyle last-10s are derived client-side by
merging the per-opponent last-10s of the similar teams (exact: any game in
the merged last 10 is inside its own team's last 10).
Team profiles + similar-team lists come from props_ctx (same method as the
leg-detail history panel). Regular season only, ESPN box scores.
"""
import glob
import json
import os
import sys

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import props_ctx  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATS = ["points", "rebounds", "assists", "threes", "pra", "pr", "pa", "ra",
         "steals", "blocks", "turnovers"]


def main():
    rows = pd.concat([pd.read_csv(f) for f in sorted(
        glob.glob(os.path.join(ROOT, "nba/history/player_games_*.csv")))],
        ignore_index=True)
    rows["pra"] = rows.points + rows.rebounds + rows.assists
    rows["pr"] = rows.points + rows.rebounds
    rows["pa"] = rows.points + rows.assists
    rows["ra"] = rows.rebounds + rows.assists
    rows = rows.sort_values("date")
    cur_season = int(rows.season.max())
    recent = rows[rows.season >= cur_season - 1].groupby("player_id").size()
    keep = set(recent[recent >= 20].index) | set(
        rows[rows.season == cur_season].groupby("player_id").size()
        .loc[lambda s: s >= 5].index)
    rows = rows[rows.player_id.isin(keep)]

    players = {}
    for pid, g in rows.groupby("player_id"):
        last = g.iloc[-1]
        cur = g[g.season == cur_season]
        base = cur if len(cur) >= 5 else g.tail(20)
        vs = {}
        for opp, og in g.groupby("opp"):
            tail = og.tail(10)
            vs[opp] = {
                "gp": int(len(og)),
                "g": [[int(r.date), 1 if r.home_away == "home" else 0,
                       int(round(r.minutes)), int(r.points), int(r.rebounds),
                       int(r.assists), int(r.threes), int(r.steals),
                       int(r.blocks), int(r.turnovers)]
                      for r in tail.itertuples()],
            }
        players[str(int(pid))] = {
            "player": last.player, "team": last.team, "pos": last.position,
            "season_avg": {s: round(float(base[s].mean()), 2) for s in STATS},
            "season_gp": int(len(base)),
            "vs": vs,
        }

    prof = props_ctx.team_profiles()
    teams = {}
    for t in sorted(prof):
        sim = props_ctx.similar_teams(t)
        teams[t] = {"def_rank": prof[t]["def_rank"],
                    "def_rtg": prof[t]["def_rtg"],
                    "defense": sim["defense"], "style": sim["style"]}
    import datetime as _dt
    payload = {
        "generated": _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds"),
        "seasons": sorted({f"{int(y)-1}-{str(int(y))[2:]}"
                           for y in rows.season.unique()}),
        "method": ("similar ranked defense: nearest current-season defensive "
                   "rating (pts allowed/100 poss, history box scores); "
                   "similar playstyle: nearest z-scored pace + 3pt rate + "
                   "blocks/g + def-reb share"),
        "teams": teams,
        "players": players,
    }
    out = os.path.join(ROOT, "history-players.js")
    with open(out, "w") as f:
        f.write("window.COW_HISTORY_PLAYERS=")
        json.dump(payload, f, separators=(",", ":"))
        f.write(";\n")
    print(f"{out}: {os.path.getsize(out)} bytes, {len(players)} players, "
          f"{len(teams)} teams, seasons {payload['seasons']}")


if __name__ == "__main__":
    main()
