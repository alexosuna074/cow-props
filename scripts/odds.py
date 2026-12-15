#!/usr/bin/env python3
"""Daily betting lines (team + player props) for NBA and NFL from Action Network's public JSON feed,
which aggregates DraftKings, FanDuel, BetMGM, Caesars etc.  Read-only: collects published prices, places no bets.

Outputs (../odds/<league>/):
  game_lines_current.csv   spread / total / moneyline / team totals, one row per outcome per book
  props_current.csv        every player prop outcome per book (incl. alternate lines)
  props_best_lines.csv     per player+market+line: best over/under price and book, line shopping summary
  history/<stamp>_*.csv.gz snapshots for line-movement analysis (pruned after 60 days)
Usage: python odds.py [nba] [nfl]
"""
import datetime as dt
import json
import os
import re
import sys
import time
from pathlib import Path

from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import random
import requests

ROOT = Path(__file__).resolve().parent.parent / "odds"
H = {"User-Agent": "Mozilla/5.0"}
API = "https://api.actionnetwork.com/web"
BOOK_IDS = "15,30,68,69,71,75,79,123,972,247"
DAYS_AHEAD = 2           # NBA: today .. today+2
S = requests.Session()
S.headers.update(H)


def get(url, **params):
    for i in range(4):
        try:
            r = S.get(url, params=params, timeout=60)
            if r.status_code == 200:
                return r.json()
            if r.status_code in (400, 404):
                return None
            wait = float(r.headers.get("Retry-After", 0) or 0) if r.status_code == 429 else 0
        except Exception:
            wait = 0
        time.sleep(max(wait, min(30, 2 ** (i + 1))) + random.random())      # exponential backoff with jitter; honours Retry-After on 429
    return None


def book_names():
    d = get(f"{API}/v1/books") or {}
    return {str(b["id"]): b["display_name"] for b in d.get("books", [])}


def prop_markets(league):
    """Market slugs + group titles straight from the site's own config (stays current if they add markets)."""
    cache = ROOT / f"{league}_market_slugs.json"
    try:
        h = S.get(f"https://www.actionnetwork.com/{league}/props", timeout=60).text
        pp = json.loads(re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', h, re.S).group(1))["props"]["pageProps"]
        m = {}
        for g in pp["strapiPropsConfig"]["PropMarketGroups"]["data"]:
            a = g["attributes"]
            for pm in a["PropMarkets"]:
                m[pm["MarketSlug"]] = a["Title"]
        cache.write_text(json.dumps(m))
        return m
    except Exception as e:
        print("  market config fetch failed, using cache:", e)
        return json.loads(cache.read_text()) if cache.exists() else {}


def flatten(resp, kind, league, books, groups, stamp):
    teams = {}
    games = {}
    for g in resp.get("games", []):
        for t in g.get("teams") or []:
            teams[t["id"]] = t["abbr"]
        a, h = g.get("away_team_id"), g.get("home_team_id")
        games[g["id"]] = {"start_time_utc": g.get("start_time"), "game_status": g.get("real_status") or g.get("status"),
                          "away": teams.get(a) or (g.get("away_team") or {}).get("abbr"),
                          "home": teams.get(h) or (g.get("home_team") or {}).get("abbr")}
        for t in (g.get("away_team"), g.get("home_team")):
            if t:
                teams[t["id"]] = t.get("abbr")
    for g in resp.get("games", []):          # second pass once all teams are known
        games[g["id"]]["away"] = teams.get(g.get("away_team_id"), games[g["id"]]["away"])
        games[g["id"]]["home"] = teams.get(g.get("home_team_id"), games[g["id"]]["home"])
    players = {p["id"]: p for p in resp.get("players", [])}
    rows = []
    sources = list((resp.get("markets") or {}).items())
    for g in resp.get("games", []):          # scoreboard responses nest markets inside each game
        sources += list((g.get("markets") or {}).items())
    for bk, bv in sources:
        for period, mk in bv.items():
            for mtype, outs in mk.items():
                for o in outs:
                    g = games.get(o.get("event_id"), {})
                    p = players.get(o.get("player_id"))
                    bi = o.get("bet_info") or {}
                    rows.append({
                        "snapshot_utc": stamp, "league": league, "game_id": o.get("event_id"), **g,
                        "book": books.get(str(o.get("book_id")), o.get("book_id")), "period": o.get("period") or period,
                        "market": mtype, "market_group": groups.get(mtype, "Alt/Other" if "milestones" in mtype else None),
                        "side": o.get("side"), "line": o.get("value"), "odds": o.get("odds"),
                        "team": teams.get(o.get("team_id")),
                        "player": p["full_name"] if p else None, "player_id": o.get("player_id"),
                        "player_team": teams.get(p["team_id"]) if p else None,
                        "position": p.get("position") if p else None,
                        "player_image": p.get("image") if p else None,
                        "is_alt": o.get("is_alt_market"), "is_live": o.get("is_live"), "line_status": o.get("line_status"),
                        "tickets_pct": (bi.get("tickets") or {}).get("percent"),
                        "money_pct": (bi.get("money") or {}).get("percent"),
                    })
    return pd.DataFrame(rows)


def prob(odds):
    """American odds -> implied probability."""
    o = float(odds)
    return 100 / (o + 100) if o > 0 else -o / (-o + 100)


def american(p):
    """Implied probability -> American odds (rounded to 0.1)."""
    p = min(max(float(p), 1e-6), 1 - 1e-6)
    return round(-100 * p / (1 - p), 1) if p >= 0.5 else round(100 * (1 - p) / p, 1)


def avg_odds(series):
    """Average American odds correctly: through implied probability, never arithmetically across the +/- boundary."""
    return american(sum(prob(o) for o in series) / len(series))


def best_lines(props):
    """One row per game+player_id+market+line. Alternate and non-normal-status rows are dropped first; exactly one line per
    player/market is flagged is_main_line: needs both over and under posted, then most books, then closest to the median candidate line,
    then the most balanced juice, then the lower line (deterministic)."""
    df = props[props.side.isin(["over", "under", "yes"]) & props.player.notna() & props.player_id.notna()
               & ~props.is_live.fillna(False).astype(bool) & ~props.is_alt.fillna(False).astype(bool)
               & (props.line_status == "normal") & ~props.book.isin(["Consensus", "Open"])
               & ~props.market.astype(str).str.contains("milestone", case=False)
               & (props.get("market_group", pd.Series("", index=props.index)).fillna("") != "Alt/Other")].copy()   # real sportsbooks, main-market rows only; milestone/alt groups never enter
    if df.empty:
        return df
    key = ["league", "game_id", "away", "home", "player_id", "player", "player_team", "position", "market", "line"]
    df["odds"] = pd.to_numeric(df["odds"])
    out = []
    for k, g in df.groupby(key, dropna=False):
        row = dict(zip(key, k))
        row["books"] = g.book.nunique()
        for side in ("over", "under", "yes"):
            s = g[g.side == side]
            if len(s):
                b = s.loc[s.odds.idxmax()]
                row[f"best_{side}_odds"], row[f"best_{side}_book"] = int(b.odds), b.book
                row[f"avg_{side}_odds"] = avg_odds(s.odds)
        out.append(row)
    res = pd.DataFrame(out)
    res["is_main_line"] = False
    both = res.best_over_odds.notna() & res.best_under_odds.notna() if {"best_over_odds", "best_under_odds"} <= set(res.columns) else pd.Series(False, index=res.index)
    cand = res[both].copy()
    if len(cand):
        cand["imbalance"] = (cand.avg_over_odds.map(prob) - cand.avg_under_odds.map(prob)).abs()
        for _, g in cand.groupby(["game_id", "player_id", "market"]):
            med = g.line.median()
            g = g.assign(dist=(g.line - med).abs()).sort_values(["books", "dist", "imbalance", "line"], ascending=[False, True, True, True])
            res.loc[g.index[0], "is_main_line"] = True
    return res


def atomic_csv(df, path, **kw):
    """Write to a temp file in the same folder, then rename, so a crash never leaves a half-written file."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    df.to_csv(tmp, index=False, compression="gzip" if path.name.endswith(".gz") else None, **kw)
    os.replace(tmp, path)


def partial_fetch(path, new_df, floor=0.7):
    """True when the new fetch has under `floor` of the previous file's upcoming-game rows (a partial fetch must never replace a good file)."""
    prev_n = _active_rows(path)
    return bool(prev_n and len(new_df) < floor * prev_n), prev_n


def _active_rows(path):
    """Rows of the previous file for games that have not started (the part of the slate the new fetch should still contain)."""
    try:
        prev = pd.read_csv(path, low_memory=False)
    except Exception:
        return 0
    st = pd.to_datetime(prev.get("start_time_utc"), utc=True, errors="coerce")
    return int((st > pd.Timestamp.now(tz="UTC")).sum())


def run(league):
    out = ROOT / league
    (out / "history").mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    fstamp = dt.datetime.now().strftime("%Y%m%d_%H%M")
    books = book_names()
    markets = prop_markets(league)
    slugs = list(markets)
    print(f"{league}: {len(books)} books known, {len(slugs)} prop markets")

    # which slate(s) to ask for
    if league == "nba":
        from zoneinfo import ZoneInfo
        et_today = dt.datetime.now(ZoneInfo("America/New_York")).date()  # slate dates are ET; runner-local UTC rolls over at 7 PM ET
        slates = [{"date": (et_today + dt.timedelta(days=i)).strftime("%Y%m%d")} for i in range(DAYS_AHEAD + 1)]
    else:
        e = get(f"https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard") or {}
        wk, st = e.get("week", {}).get("number"), (e.get("season") or {}).get("type", 2)
        stype = "reg" if st == 2 else "post"
        slates = [{"week": w, "seasonType": stype} for w in (wk, wk + 1) if w]

    games, props, failed = [], [], []
    for sl in slates:
        g = get(f"{API}/v2/scoreboard/{league}", bookIds=BOOK_IDS, periods="event", **sl)
        if g:
            games.append(flatten(g, "game", league, books, markets, stamp))
        extra = {"date": sl["date"]} if "date" in sl else {"week": sl["week"], "seasonType": sl["seasonType"]}

        def one(slug, extra=extra):
            r = get(f"{API}/v2/scoreboard/{league}/markets", bookIds=BOOK_IDS, customPickTypes=slug, **extra)
            time.sleep(0.2)
            if not r:
                failed.append(f"{slug} ({markets.get(slug, '?')}) {sorted(extra.values())}")
            return flatten(r, "prop", league, books, markets, stamp) if r else None

        with ThreadPoolExecutor(4) as ex:     # the feed rejects multi-market requests, so one market per call
            props += [x for x in ex.map(one, slugs) if x is not None]
    gl = pd.concat([x for x in games if len(x)], ignore_index=True) if games else pd.DataFrame()
    pr = pd.concat([x for x in props if len(x)], ignore_index=True) if props else pd.DataFrame()
    if gl.empty and pr.empty:
        print(f"{league}: WARNING no odds returned; keeping previous files")
        return
    gl = gl.drop_duplicates(["game_id", "book", "market", "side", "line", "team", "period"]) if len(gl) else gl
    pr = pr.drop_duplicates(["game_id", "book", "market", "side", "line", "player_id"]) if len(pr) else pr
    # prop feed also carries game markets in some responses; keep game lines out of props file
    if len(pr):
        gl = pd.concat([gl, pr[pr.player.isna()]], ignore_index=True).drop_duplicates(
            ["game_id", "book", "market", "side", "line", "team", "period"])
        pr = pr[pr.player.notna()]
    done = ("complete", "closed", "final")      # finished games carry no bettable lines
    if len(gl):
        gl = gl[~gl.game_status.isin(done)]
    if len(pr):
        pr = pr[~pr.game_status.isin(done)]
    if failed:
        print(f"{league}: WARNING {len(failed)} market requests returned nothing: " + "; ".join(failed[:40]))
    # row-count floor: a partial fetch must never replace a good file (compared against the not-yet-started part of the previous slate)
    for name, new_df in (("props_current.csv", pr), ("game_lines_current.csv", gl)):
        bad, prev_n = partial_fetch(out / name, new_df)
        if bad:
            print(f"{league}: WARNING {name}: new fetch has {len(new_df)} rows vs {prev_n} upcoming rows before; keeping the previous files")
            return
    atomic_csv(gl, out / "game_lines_current.csv")
    atomic_csv(pr, out / "props_current.csv")
    bl = best_lines(pr) if len(pr) else pd.DataFrame()
    atomic_csv(bl, out / "props_best_lines.csv")
    atomic_csv(gl, out / "history" / f"{fstamp}_game_lines.csv.gz")
    atomic_csv(pr, out / "history" / f"{fstamp}_props.csv.gz")
    cutoff = time.time() - 60 * 86400
    for f in (out / "history").glob("*.csv.gz"):
        if f.stat().st_mtime < cutoff:
            f.unlink()
    print(f"{league}: game-line rows {len(gl)}, prop rows {len(pr)}, player-prop lines {len(bl)}, "
          f"games {pr.game_id.nunique() if len(pr) else 0}")


if __name__ == "__main__":
    ROOT.mkdir(parents=True, exist_ok=True)
    for lg in (sys.argv[1:] or ["nba", "nfl"]):
        run(lg)
