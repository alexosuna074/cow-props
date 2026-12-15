#!/usr/bin/env python3
"""NBA advanced stats (usage, TS%, PER, BPM, WS, per-100, shooting, position estimates) from Basketball Reference,
a 5-position (PG/SG/SF/PF/C) assignment, and defense-vs-5-positions rebuilt from the ESPN box scores.
Run AFTER collect.py nba.  Requests are spaced out to respect the site's rate limit."""
import io
import re
import time
import unicodedata
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent / "nba"
ROOT.mkdir(parents=True, exist_ok=True)
H = {"User-Agent": "Mozilla/5.0"}
import datetime as _dt
_T = _dt.date.today()
YEAR = _T.year + 1 if _T.month >= 10 else _T.year  # BBRef names the season by the year it ends
PAGES = {"per_game": "per_game", "totals": "totals", "advanced": "advanced", "per_100": "per_poss",
         "per_36": "per_minute", "shooting": "shooting", "playbyplay": "play-by-play", "adj_shooting": "adj_shooting"}
ID = ["Player", "Age", "Team", "Pos", "G", "GS", "MP"]


def fetch(path):
    for _ in range(3):
        r = requests.get(f"https://www.basketball-reference.com/leagues/NBA_{YEAR}{path}.html", headers=H, timeout=60)
        time.sleep(5)
        if r.status_code == 200:
            r.encoding = "utf-8"
            return r.text
        time.sleep(30)
    raise RuntimeError(path)


def flat(c):
    if isinstance(c, tuple):
        a, b = c
        return b if a.startswith("Unnamed") else f"{a}|{b}"
    return c


def player_table(html):
    df = pd.read_html(io.StringIO(html))[0]
    df.columns = [flat(c) for c in df.columns]
    df = df[df["Player"] != "Player"].drop(columns=["Rk", "Awards"], errors="ignore")
    for c in df.columns:
        if c not in ("Player", "Team", "Pos"):
            df[c] = pd.to_numeric(df[c], errors="coerce")
    return df


def norm(n):
    n = unicodedata.normalize("NFKD", str(n)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z ]", "", n).replace(" jr", "").replace(" sr", "").replace(" iii", "").replace(" ii", "").strip()


def main():
    tabs = {}
    for name, path in PAGES.items():
        tabs[name] = player_table(fetch("_" + path))
        tabs[name].to_csv(ROOT / f"bbref_players_{name}.csv", index=False)
        print(name, tabs[name].shape)

    # ---- master player table: one row per (player, team); prefixed columns, ranked
    keys = ["Player", "Team"]
    master = tabs["per_game"].copy()
    master = master.rename(columns={c: f"pg_{c}" for c in master.columns if c not in ID})
    for name in ("advanced", "per_100", "playbyplay", "shooting", "adj_shooting"):
        t = tabs[name].drop(columns=[c for c in ("Age", "Pos", "G", "GS", "MP") if c in tabs[name]])
        t = t.loc[:, ~t.columns.duplicated()]
        t = t.rename(columns={c: f"{name}_{c}" for c in t.columns if c not in keys})
        master = master.merge(t, on=keys, how="left")

    pcols = ["playbyplay_Position Estimate|" + p + "%" for p in ("PG", "SG", "SF", "PF", "C")]
    pcols = [c for c in master.columns if c.startswith("playbyplay_Position Estimate")]
    order = {"PG": 0, "SG": 1, "SF": 2, "PF": 3, "C": 4}

    def pos5(r):
        vals = {c.split("|")[1][:-1]: r[c] for c in pcols if pd.notna(r[c])}
        if vals and max(vals.values()) > 0:
            return max(vals, key=vals.get)
        p = str(r["Pos"]).split("-")[0]
        return p if p in order else None

    master["position5"] = master.apply(pos5, axis=1)
    master["qualified_10gp"] = master["G"] >= 10
    num = [c for c in master.select_dtypes("number").columns if c not in ("Age",)]
    q = master[master.qualified_10gp]
    ranks = {f"{c}_rank": q[c].rank(ascending=False, method="min").reindex(master.index).astype("Int64") for c in num}
    ranks.update({f"{c}_rank_in_pos5": q.groupby("position5")[c].rank(ascending=False, method="min")
                  .reindex(master.index).astype("Int64") for c in num})
    master = pd.concat([master, pd.DataFrame(ranks)], axis=1)
    master.to_csv(ROOT / "players_master_advanced.csv", index=False)
    print("master", master.shape)

    # ---- team tables (BBRef hides them in HTML comments)
    html = fetch("").replace("<!--", "").replace("-->", "")
    for tid in ("per_game-team", "per_game-opponent", "per_poss-team", "per_poss-opponent", "advanced-team",
                "shooting-team", "shooting-opponent", "totals-team", "totals-opponent"):
        m = re.search(rf'<table[^>]*id="{tid}".*?</table>', html, re.S)
        if not m:
            continue
        t = pd.read_html(io.StringIO(m.group(0)))[0]
        t.columns = [flat(c) for c in t.columns]
        t = t[t["Team"].notna() & ~t["Team"].astype(str).str.contains("League Average")].drop(columns=["Rk"], errors="ignore")
        t["Team"] = t["Team"].astype(str).str.replace("*", "", regex=False)
        for c in t.columns:
            if c != "Team":
                t[c] = pd.to_numeric(t[c], errors="coerce")
        opp = tid.endswith("opponent")
        n = [c for c in t.select_dtypes("number").columns if c not in ("G", "MP")]
        # offense: rank 1 = highest. opponent (allowed): rank 1 = allows the LEAST
        r = pd.DataFrame({f"{c}_rank": t[c].rank(ascending=opp, method="min").astype("Int64") for c in n})
        pd.concat([t, r], axis=1).to_csv(ROOT / f"bbref_team_{tid.replace('-', '_')}.csv", index=False)
        print("team", tid, t.shape)

    # ---- defense vs the 5 positions from ESPN box scores
    pg = pd.read_csv(ROOT / "player_games.csv")
    best = master.sort_values("MP", ascending=False).drop_duplicates("Player")  # TOT/most-minutes row wins
    mp = {norm(p): s for p, s in zip(best["Player"], best["position5"])}
    pg["position5"] = pg["player"].map(lambda n: mp.get(norm(n)))
    print("unmapped players:", pg[pg.position5.isna()].player.nunique(), "of", pg.player.nunique())
    pg.to_csv(ROOT / "player_games.csv", index=False)
    played = pg[(pg.role != "dnp") & pg.position5.notna()]
    sc = [c for c in ["points", "rebounds", "assists", "steals", "blocks", "turnovers", "offensiveRebounds",
                      "defensiveRebounds", "minutes", "fieldGoalsMade", "fieldGoalsAttempted",
                      "threePointFieldGoalsMade", "threePointFieldGoalsAttempted", "freeThrowsMade",
                      "freeThrowsAttempted"] if c in played]
    g = played.groupby(["opp", "position5", "game_id"])[sc].sum().reset_index()
    vs = g.groupby(["opp", "position5"])[sc].mean().round(2)
    vs["games"] = g.groupby(["opp", "position5"]).size()
    vs = vs.reset_index().rename(columns={"opp": "defense_team"})
    for c in sc:   # 1 = allows the most to that position
        vs[c + "_rank_allowed"] = vs.groupby("position5")[c].rank(ascending=False, method="min").astype("Int64")
    vs.to_csv(ROOT / "defense_vs_position_5pos.csv", index=False)
    print("defense_vs_position_5pos", vs.shape)


if __name__ == "__main__":
    main()
