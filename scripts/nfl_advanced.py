#!/usr/bin/env python3
"""NFL advanced stats from nflverse play-by-play (regular season): EPA, success rate, CPOE, air yards, explosive plays,
3rd down / red zone / sack / turnover rates for teams (offense & defense) and players (QB/RB/WR/TE), with ranks,
plus EPA-based defense vs position. Run after collect.py nfl (needs players_weekly.csv for positions)."""
import io
from pathlib import Path

import numpy as np
import pandas as pd
import requests

OUT = Path(__file__).resolve().parent.parent / "nfl"
OUT.mkdir(parents=True, exist_ok=True)
import datetime as _dt
_T = _dt.date.today()
YEAR = _T.year if _T.month >= 8 else _T.year - 1


def pbp():
    url = f"https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{YEAR}.csv.gz"
    r = requests.get(url, timeout=180)
    r.raise_for_status()
    df = pd.read_csv(io.BytesIO(r.content), compression="gzip", low_memory=False)
    return df[df.season_type == "REG"].copy()


def ranks(df, cols, low_good=()):
    new = {f"{c}_rank": df[c].rank(ascending=c in low_good, method="min").astype("Int64") for c in cols}
    return pd.concat([df, pd.DataFrame(new, index=df.index)], axis=1)


def team_side(p, by, other):
    """Aggregate one side of the ball. by='posteam' (offense) or 'defteam' (defense, i.e. allowed)."""
    base = p[p.play_type.isin(["pass", "run"]) & p.epa.notna()]
    g = base.groupby(by)
    out = pd.DataFrame({
        "plays": g.size(), "epa_per_play": g.epa.mean(), "success_rate": g.success.mean(),
        "yards_per_play": g.yards_gained.mean(),
        "pass_rate": g.apply(lambda x: (x.play_type == "pass").mean()),
        "early_down_pass_rate": g.apply(lambda x: (x[x.down.isin([1, 2])].play_type == "pass").mean()),
    })
    pa, ru = base[base.play_type == "pass"], base[base.play_type == "run"]
    out["pass_epa_per_play"] = pa.groupby(by).epa.mean()
    out["pass_success_rate"] = pa.groupby(by).success.mean()
    out["rush_epa_per_play"] = ru.groupby(by).epa.mean()
    out["rush_success_rate"] = ru.groupby(by).success.mean()
    out["rush_yards_per_carry"] = ru.groupby(by).yards_gained.mean()
    out["pass_yards_per_dropback"] = pa.groupby(by).yards_gained.mean()
    out["avg_cpoe"] = pa.groupby(by).cpoe.mean()
    out["avg_air_yards"] = pa.groupby(by).air_yards.mean()
    out["explosive_pass_rate"] = pa.groupby(by).yards_gained.apply(lambda x: (x >= 20).mean())
    out["explosive_rush_rate"] = ru.groupby(by).yards_gained.apply(lambda x: (x >= 10).mean())
    db = p[(p.qb_dropback == 1) & p.epa.notna()]
    out["sack_rate"] = db.groupby(by).sack.mean()
    out["interception_rate"] = pa.groupby(by).interception.mean()
    out["fumbles_lost_per_play"] = base.groupby(by).fumble_lost.mean()
    out["turnovers"] = base.groupby(by).apply(lambda x: x.interception.sum() + x.fumble_lost.sum())
    d3 = p[(p.down == 3) & p.play_type.isin(["pass", "run"])]
    out["third_down_conv_rate"] = d3.groupby(by).first_down.mean()
    d4 = p[(p.down == 4) & p.play_type.isin(["pass", "run"])]
    out["fourth_down_conv_rate"] = d4.groupby(by).first_down.mean()
    rz = p[(p.yardline_100 <= 20) & p.play_type.isin(["pass", "run"])]
    out["redzone_plays"] = rz.groupby(by).size()
    out["redzone_epa_per_play"] = rz.groupby(by).epa.mean()
    out["redzone_td_rate"] = rz.groupby(by).touchdown.mean()
    out["games"] = p.groupby(by).game_id.nunique()
    return out


def teams(p):
    off = team_side(p, "posteam", "defteam")
    dff = team_side(p, "defteam", "posteam")
    off.columns = ["off_" + c for c in off.columns]
    dff.columns = ["def_allowed_" + c for c in dff.columns]
    t = off.join(dff).rename_axis("team").reset_index()
    t["net_epa_per_play"] = t["off_epa_per_play"] - t["def_allowed_epa_per_play"]
    oc = [c for c in t.columns if c.startswith("off_") and not c.endswith(("games", "plays"))] + ["net_epa_per_play"]
    dc = [c for c in t.columns if c.startswith("def_allowed_") and not c.endswith(("games", "plays"))]
    # offense: rank 1 = highest. defense (allowed): rank 1 = allows the LEAST, except turnovers forced/rates handled below
    t = ranks(t, oc, low_good=("off_sack_rate", "off_interception_rate", "off_fumbles_lost_per_play", "off_turnovers"))
    t = ranks(t, dc, low_good=[c for c in dc if not c.endswith(("sack_rate", "interception_rate", "turnovers",
                                                                "fumbles_lost_per_play"))])
    t.to_csv(OUT / "adv_teams_epa.csv", index=False)
    print("teams", t.shape)


def players(p, pos):
    """pos: player_id -> position from weekly stats."""
    base = p[p.play_type.isin(["pass", "run"]) & p.epa.notna()]
    # --- passers
    db = p[(p.qb_dropback == 1) & p.epa.notna() & p.passer_player_id.notna()]
    q = db.groupby("passer_player_id").agg(
        player=("passer_player_name", "last"), team=("posteam", "last"), dropbacks=("epa", "size"),
        epa_total=("epa", "sum"), epa_per_dropback=("epa", "mean"), success_rate=("success", "mean"),
        cpoe=("cpoe", "mean"), avg_air_yards=("air_yards", "mean"), sacks=("sack", "sum"),
        interceptions=("interception", "sum"), scrambles=("qb_scramble", "sum"),
        yards_per_dropback=("yards_gained", "mean"))
    q["sack_rate"] = q.sacks / q.dropbacks
    q["qualified"] = q.dropbacks >= 100
    q["role"] = "passer"
    # --- rushers
    ru = base[(base.play_type == "run") & base.rusher_player_id.notna() & (base.qb_scramble != 1)]
    r = ru.groupby("rusher_player_id").agg(
        player=("rusher_player_name", "last"), team=("posteam", "last"), carries=("epa", "size"),
        epa_total=("epa", "sum"), epa_per_carry=("epa", "mean"), success_rate=("success", "mean"),
        yards_per_carry=("yards_gained", "mean"), rush_tds=("touchdown", "sum"),
        explosive_rate=("yards_gained", lambda x: (x >= 10).mean()))
    r["qualified"] = r.carries >= 50
    r["role"] = "rusher"
    # --- targets
    tg = base[(base.play_type == "pass") & base.receiver_player_id.notna()]
    team_t = tg.groupby("posteam").agg(team_targets=("epa", "size"), team_air=("air_yards", "sum"))
    w = tg.groupby("receiver_player_id").agg(
        player=("receiver_player_name", "last"), team=("posteam", "last"), targets=("epa", "size"),
        receptions=("complete_pass", "sum"), rec_yards=("yards_gained", "sum"), air_yards=("air_yards", "sum"),
        adot=("air_yards", "mean"), yac=("yards_after_catch", "sum"), epa_total=("epa", "sum"),
        epa_per_target=("epa", "mean"), success_rate=("success", "mean"), rec_tds=("touchdown", "sum"),
        explosive_rate=("yards_gained", lambda x: (x >= 20).mean()))
    w = w.join(team_t, on="team")
    w["target_share"] = w.targets / w.team_targets
    w["air_yards_share"] = w.air_yards / w.team_air
    w["wopr"] = 1.5 * w.target_share + 0.7 * w.air_yards_share
    w["catch_rate"] = w.receptions / w.targets
    w["yards_per_target"] = w.rec_yards / w.targets
    w["qualified"] = w.targets >= 25
    w["role"] = "receiver"
    w = w.drop(columns=["team_targets", "team_air"])
    frames = []
    for df in (q, r, w):
        df = df.rename_axis("player_id").reset_index()
        df["position"] = df.player_id.map(pos)
        num = [c for c in df.select_dtypes("number").columns]
        lowg = {"sacks", "sack_rate", "interceptions"}
        qdf = df[df.qualified]
        rk = {}
        for c in num:
            rk[f"{c}_rank_role"] = qdf[c].rank(ascending=c in lowg, method="min").reindex(df.index).astype("Int64")
            rk[f"{c}_rank_in_pos"] = qdf.groupby("position")[c].rank(ascending=c in lowg, method="min") \
                .reindex(df.index).astype("Int64")
        df = pd.concat([df, pd.DataFrame(rk)], axis=1)
        frames.append(df)
    for name, df in zip(("passing", "rushing", "receiving"), frames):
        df.sort_values("epa_total", ascending=False).to_csv(OUT / f"adv_players_{name}_epa.csv", index=False)
        print("players", name, df.shape, int(df.qualified.sum()), "qualified")
    return frames


def dvp(p, pos):
    base = p[p.play_type.isin(["pass", "run"]) & p.epa.notna()].copy()
    rows = []
    t = base[(base.play_type == "pass") & base.receiver_player_id.notna()].copy()
    t["pos"] = t.receiver_player_id.map(pos)
    for ps in ("WR", "TE", "RB"):
        x = t[t.pos == ps].groupby("defteam").agg(
            targets=("epa", "size"), receptions=("complete_pass", "sum"), yards=("yards_gained", "sum"),
            tds=("touchdown", "sum"), epa_per_target=("epa", "mean"), success_rate=("success", "mean"),
            games=("game_id", "nunique"))
        x["metric"], x["position"] = "receiving", ps
        rows.append(x.reset_index())
    r = base[(base.play_type == "run") & (base.qb_scramble != 1)].copy()
    r["pos"] = r.rusher_player_id.map(pos)
    x = r[r.pos == "RB"].groupby("defteam").agg(targets=("epa", "size"), yards=("yards_gained", "sum"),
                                                 tds=("touchdown", "sum"), epa_per_target=("epa", "mean"),
                                                 success_rate=("success", "mean"), games=("game_id", "nunique"))
    x["metric"], x["position"] = "rushing (targets=carries)", "RB"
    rows.append(x.reset_index())
    d = base[(base.qb_dropback == 1)].groupby("defteam").agg(
        targets=("epa", "size"), yards=("yards_gained", "sum"), tds=("touchdown", "sum"),
        epa_per_target=("epa", "mean"), success_rate=("success", "mean"), games=("game_id", "nunique"))
    d["metric"], d["position"] = "passing (targets=dropbacks)", "QB"
    rows.append(d.reset_index())
    out = pd.concat(rows, ignore_index=True).rename(columns={"defteam": "defense_team"})
    out["per_game_targets"] = (out.targets / out.games).round(2)
    out["per_game_yards"] = (out.yards / out.games).round(1)
    # rank 1 = most EPA allowed (worst defense) for that position/metric
    out["epa_per_target_rank_allowed"] = out.groupby(["position", "metric"]).epa_per_target.rank(
        ascending=False, method="min").astype("Int64")
    out["yards_per_game_rank_allowed"] = out.groupby(["position", "metric"]).per_game_yards.rank(
        ascending=False, method="min").astype("Int64")
    out.to_csv(OUT / "adv_defense_vs_position_epa.csv", index=False)
    print("dvp", out.shape)


if __name__ == "__main__":
    p = pbp()
    print("plays", len(p), "weeks", p.week.min(), "-", p.week.max())
    wk = pd.read_csv(OUT / "players_weekly.csv", low_memory=False)
    pos = wk.dropna(subset=["position"]).groupby("player_id").position.last().to_dict()
    teams(p)
    players(p, pos)
    dvp(p, pos)
