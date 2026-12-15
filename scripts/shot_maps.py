"""Shot maps from ESPN play-by-play coordinates: per-player shot cells + per-team defense by zone (rank 1 = toughest, 30 = softest)."""
from pathlib import Path
import numpy as np
import pandas as pd

BASE = Path(__file__).resolve().parent.parent / "nba"
ZONES = ["rim", "paint", "mid_l", "mid_r", "corner_l", "corner_r", "top3"]
K = 40   # shrinkage attempts toward league FG% so tiny samples don't dominate the ranks


def classify(x, y, pts):
    dx, dy = x - 25.0, y - 1.0
    d = np.hypot(dx, dy)
    z = np.full(len(x), "mid_r", dtype=object)
    two = pts == 2
    z[two & (dx < 0)] = "mid_l"
    z[two & (np.abs(dx) <= 8) & (dy <= 14)] = "paint"
    z[two & (d < 4)] = "rim"
    three = pts == 3
    z[three] = "top3"
    z[three & (np.abs(dx) >= 20) & (dy < 10) & (dx < 0)] = "corner_l"
    z[three & (np.abs(dx) >= 20) & (dy < 10) & (dx > 0)] = "corner_r"
    return z


def load():
    f = BASE / "shots.csv"
    if not f.exists():
        return None
    s = pd.read_csv(f)
    s = s[(s.y >= -5) & (s.y <= 47) & (s.x >= 0) & (s.x <= 50)].copy()
    pg = pd.read_csv(BASE / "player_games.csv", usecols=["game_id", "player_id", "team", "opp", "season_type"])
    pg = pg[pg.season_type == 2].drop_duplicates(["game_id", "player_id"]).rename(columns={"player_id": "pid"})
    s = s.merge(pg[["game_id", "pid", "team", "opp"]], on=["game_id", "pid"], how="inner")
    s["zone"] = classify(s.x.to_numpy(float), s.y.to_numpy(float), s.pts_att.to_numpy())
    s["pid"] = s.pid.astype(str)
    return s


def team_zones(s):
    lg = s.groupby("zone").made.mean()
    g = s.groupby(["opp", "zone"]).agg(att=("made", "size"), fgm=("made", "sum")).reset_index()
    g["fg"] = (g.fgm + K * g.zone.map(lg)) / (g.att + K)
    g["rank"] = g.groupby("zone").fg.rank(method="min").astype(int)   # 1 = lowest FG% allowed = toughest
    out = {}
    for _, r in g.iterrows():
        out.setdefault(r.opp, {})[r.zone] = {"rank": int(r["rank"]), "fg": round(float(r.fg), 3), "att": int(r.att), "lg": round(float(lg[r.zone]), 3)}
    # each team's own shot mix against it (share of opponent attempts by zone)
    return out


def player_cells(s, pids):
    """Hex-style cells (offset rows) of shot counts for each player id."""
    out = {}
    sub = s[s.pid.isin(pids)]
    for pid, g in sub.groupby("pid"):
        row = np.floor((g.y.to_numpy() + 5) / 1.9).astype(int)
        col = np.floor((g.x.to_numpy() - (row % 2) * 1.0) / 2.0).astype(int)
        t = pd.DataFrame({"row": row, "col": col, "made": g.made.to_numpy(), "pts": g.pts_att.to_numpy()})
        c = t.groupby(["row", "col"]).agg(n=("made", "size"), m=("made", "sum"), pts=("pts", "max")).reset_index()
        cx = c.col * 2.0 + (c.row % 2) * 1.0 + 1.0
        cy = c.row * 1.9 - 5 + 0.95
        zn = classify(cx.to_numpy(float), cy.to_numpy(float), c.pts.to_numpy())
        out[pid] = {"att": int(len(g)), "made": int(g.made.sum()),
                    "zones": {z: [int((g.zone == z).sum()), int(g[g.zone == z].made.sum())] for z in ZONES},
                    "cells": [[round(float(a), 1), round(float(b), 1), int(n), int(m), z] for a, b, n, m, z in zip(cx, cy, c.n, c.m, zn)]}
    return out
