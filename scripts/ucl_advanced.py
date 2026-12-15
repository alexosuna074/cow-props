#!/usr/bin/env python3
"""Champions League advanced stats from UEFA's own stats API (compstats.uefa.com):
distance covered, top speed, sprints, passes, tackles, key passes, minutes, etc. for every player and team.
Adds per-90 numbers and ranks (overall and within position)."""
from pathlib import Path

import pandas as pd
import requests

OUT = Path(__file__).resolve().parent.parent / "ucl"
OUT.mkdir(parents=True, exist_ok=True)
H = {"User-Agent": "Mozilla/5.0"}
B = "https://compstats.uefa.com/v1/"
import datetime as _dt
_T = _dt.date.today()
SEASON = _T.year + 1 if _T.month >= 7 else _T.year  # UEFA names the season by the year it ends
STATS = ("goals assists attempts attempts_on_target attempts_off_target attempts_blocked attempts_on_woodwork woodwork "
         "matches_appearance minutes_played_official distance_covered top_speed sprints passes_completed "
         "passes_attempted passes_accuracy key_passes cross_completed cross_attempted cross_accuracy corners throw_ins "
         "tackles tackles_won tackles_lost saves saves_on_penalty punches claims goals_conceded clean_sheet "
         "fouls_committed fouls_suffered yellow_cards red_cards offsides").split()
TEAM_EXTRA = ["ball_possession", "goals_scored"]
RATE_OR_PEAK = {"top_speed", "passes_accuracy", "cross_accuracy"}   # not per-90 counting stats


def get(ep, **p):
    r = requests.get(B + ep, params={"competitionId": 1, "seasonYear": SEASON, "phase": "TOURNAMENT", **p}, headers=H, timeout=60)
    r.raise_for_status()
    return r.json()


def stat_rows(items, idkey):
    rows = []
    for it in items:
        row = {idkey: it[idkey]}
        row.update({s["name"]: float(s["value"]) for s in it["statistics"]})
        rows.append(row)
    return pd.DataFrame(rows)


def rank_block(df, cols, group=None):
    new = {}
    for c in cols:
        new[f"{c}_rank"] = df[c].rank(ascending=False, method="min").astype("Int64")
        if group is not None:
            new[f"{c}_rank_in_pos"] = df.groupby(group)[c].rank(ascending=False, method="min").astype("Int64")
    return pd.DataFrame(new, index=df.index)


def players():
    meta, off = {}, 0
    while True:   # everyone with at least one appearance
        page = get("player-ranking", limit=200, offset=off, order="DESC", stats="matches_appearance",
                   optionalFields="PLAYER,TEAM")
        for it in page:
            if "player" not in it or not it.get("statistics"):
                continue   # listed but never appeared
            p, t = it["player"], it.get("team", {})
            meta[it["playerId"]] = {"uefa_player_id": it["playerId"], "player": p.get("internationalName"),
                                    "team": t.get("internationalName"), "team_id": it.get("teamId"),
                                    "position": p.get("fieldPosition"), "position_detail": p.get("detailedFieldPosition"),
                                    "age": p.get("age"), "height": p.get("height"), "nationality": p.get("countryCode")}
        if len(page) < 200:
            break
        off += 200
    ids = list(meta)
    rows = []
    for i in range(0, len(ids), 20):
        rows += get("player-statistics", playerId=",".join(ids[i:i + 20]), stats=",".join(STATS))
    df = pd.DataFrame(list(meta.values())).merge(stat_rows(rows, "playerId").rename(columns={"playerId": "uefa_player_id"}),
                                                 on="uefa_player_id", how="left")
    mins = df["minutes_played_official"].replace(0, pd.NA)
    count = [c for c in STATS if c not in RATE_OR_PEAK and c not in ("matches_appearance", "minutes_played_official")]
    per90 = {f"{c}_per90": (df[c] / mins * 90).astype(float).round(3) for c in count}
    df = pd.concat([df, pd.DataFrame(per90)], axis=1)
    df["qualified_270min"] = df["minutes_played_official"] >= 270
    q = df[df.qualified_270min]
    num = [c for c in df.select_dtypes("number").columns if c not in ("height", "age")]
    ranks = rank_block(q, num, group="position").reindex(df.index)   # ranked among players with >= 270 min
    df = pd.concat([df, ranks], axis=1)
    df.sort_values("goals", ascending=False).to_csv(OUT / "uefa_players_advanced.csv", index=False)
    print("players", df.shape, "qualified", int(df.qualified_270min.sum()))
    return df


def teams(pl):
    tids = pl.drop_duplicates("team_id")[["team_id", "team"]]
    rows = []
    for tid in tids.team_id:
        rows += get("team-statistics", teamId=tid, stats=",".join(STATS + TEAM_EXTRA))
    df = tids.merge(stat_rows(rows, "teamId").rename(columns={"teamId": "team_id"}), on="team_id")
    m = df["matches_appearance"]
    per = {f"{c}_per_match": (df[c] / m).round(3) for c in STATS if c in df and c not in RATE_OR_PEAK | {"matches_appearance"}}
    df = pd.concat([df, pd.DataFrame(per)], axis=1)
    num = [c for c in df.select_dtypes("number").columns]
    df = pd.concat([df, rank_block(df, num)], axis=1)   # rank 1 = highest value (for conceded/fouls/cards, 1 = most)
    df.to_csv(OUT / "uefa_teams_advanced.csv", index=False)
    print("teams", df.shape)


if __name__ == "__main__":
    teams(players())
