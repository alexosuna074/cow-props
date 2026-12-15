"""Loaders and context helpers for the props app (NBA + NFL)."""
import re
from pathlib import Path

import numpy as np
import pandas as pd
import requests

from props_engine import mean, norm

BASE = Path(__file__).resolve().parent.parent
HDR = {"User-Agent": "Mozilla/5.0"}
NBA_MARKETS = {27: ("points", "Points"), 23: ("rebounds", "Rebounds"), 26: ("assists", "Assists"),
               21: ("threes", "3-Pointers Made"), 85: ("pra", "Pts+Reb+Ast"), 86: ("pr", "Pts+Reb"),
               88: ("ra", "Reb+Ast"), 87: ("pa", "Pts+Ast"), 89: ("stocks", "Steals+Blocks"),
               24: ("steals", "Steals"), 25: ("blocks", "Blocks"), 580: ("turnovers", "Turnovers")}
NFL_MARKETS = {9: ("passing_yards", "Pass Yds"), 11: ("passing_tds", "Pass TDs"), 65: ("passing_interceptions", "Interceptions"),
               10: ("completions", "Completions"), 30: ("attempts", "Pass Attempts"), 12: ("rushing_yards", "Rush Yds"),
               18: ("carries", "Rush Attempts"), 16: ("receiving_yards", "Rec Yds"), 15: ("receptions", "Receptions"),
               66: ("rr_yards", "Rush+Rec Yds"), 71: ("pr_yards", "Pass+Rush Yds")}
ALT_WORDS = [("player_points_", "points"), ("player_rebounds_", "rebounds"), ("player_assists_", "assists"),
             ("player_threes_made_", "threes"), ("player_receptions_", "receptions"),
             ("player_receiving_yards_", "receiving_yards"), ("player_rushing_yards_", "rushing_yards"),
             ("player_passing_yards_", "passing_yards")]
NBA_CODE = {"NYK": "NY", "GSW": "GS", "SAS": "SA", "NOP": "NO", "UTA": "UTAH", "WAS": "WSH"}
NFL_CODE = {"JAC": "JAX", "LAR": "LA", "WSH": "WAS", "ARZ": "ARI", "BLT": "BAL", "CLV": "CLE", "HST": "HOU", "SD": "LAC",
            "OAK": "LV", "STL": "LA"}
MAIN_RE = re.compile(r"^core_bet_type_(\d+)_(?!\d+_)")


def market_id(m):
    x = MAIN_RE.match(str(m))
    return int(x.group(1)) if x else None


def load_nba_rows():
    pg = pd.read_csv(BASE / "nba/player_games.csv")
    pg = pg[(pg.role != "dnp") & (pg.minutes > 0)].copy()
    pg["threes"] = pg.threePointFieldGoalsMade
    pg["pra"] = pg.points + pg.rebounds + pg.assists
    pg["pr"] = pg.points + pg.rebounds
    pg["pa"] = pg.points + pg.assists
    pg["ra"] = pg.rebounds + pg.assists
    pg["stocks"] = pg.steals + pg.blocks
    pos5 = pg.position5.fillna(pg.position.map({"G": "SG", "F": "SF", "C": "C"}))
    out = pg.rename(columns={"player_id": "pid", "player": "name", "game_id": "gid"})
    out["pos"] = pos5
    out["nname"] = out.name.map(norm)
    out["home"] = out.home_away == "home"
    return out.sort_values(["date", "gid"]).reset_index(drop=True)


def load_nfl_rows():
    w = pd.read_csv(BASE / "nfl/players_weekly.csv", low_memory=False)
    w = w[(w.season_type == "REG") & w.position.isin(["QB", "RB", "WR", "TE"])].copy()
    w["rr_yards"] = w.rushing_yards + w.receiving_yards
    w["pr_yards"] = w.passing_yards + w.rushing_yards
    out = w.rename(columns={"player_id": "pid", "player_display_name": "name", "opponent_team": "opp", "week": "date"})
    out["gid"] = out["date"]
    out["pos"] = out.position
    out["nname"] = out.name.map(norm)
    out["minutes"] = np.nan
    out["home"] = True
    return out.sort_values(["date"]).reset_index(drop=True)


def allowed_table(rows, stats):
    """(opp,pos,stat) -> dict(allowed per game by that position group, soft_rank 1=toughest..N=softest, n, league avg)."""
    res = {}
    g = rows.groupby(["opp", "pos", "gid"])[stats].sum().reset_index()
    m = g.groupby(["opp", "pos"])[stats].mean()
    for st in stats:
        for pos, sub in m[st].groupby(level="pos"):
            rk = sub.rank(method="min")
            lg = sub.mean()
            for (opp, _), v in sub.items():
                res[(opp, pos, st)] = {"allowed": round(float(v), 2), "soft_rank": int(rk[(opp, pos)]), "n": int(len(sub)),
                                       "lg": round(float(lg), 2)}
    return res


CBS_ALIAS = {"GS": "GSW", "NY": "NYK", "NO": "NOP", "SA": "SAS", "PHO": "PHX", "UTAH": "UTA", "WSH": "WAS", "JAC": "JAX", "LV": "LV", "KC": "KC", "GB": "GB", "TB": "TB", "NE": "NE", "SF": "SF"}
CBS_CACHE_MIN = 10


def inj_cat(text):
    """Severity bucket from a status string: out > doubtful > questionable > probable > None (unknown wording)."""
    t = (text or "").lower()
    if any(w in t for w in ("out", "injured reserve", "suspen", "season")) and "questionable" not in t and "doubtful" not in t:
        return "out"
    if "doubtful" in t:
        return "doubtful"
    if any(w in t for w in ("questionable", "game-time", "game time", "gtd", "day-to-day", "day to day", "uncertain")):
        return "questionable"
    if "probable" in t or "available" in t:
        return "probable"
    return None


def fetch_injuries_cbs(lg):
    """Second, independent injury source: the public CBS Sports injury page (one GET, cached 10 minutes). Returns {team_code: [{name, nname, text, cat}]}.
    Never raises: on failure returns None so the build says the cross-check was unavailable instead of pretending the sources agree."""
    import json
    import time
    cache = Path(__file__).resolve().parent.parent / "logs" / f"inj_cbs_{lg}.json"
    try:
        if cache.exists() and time.time() - cache.stat().st_mtime < CBS_CACHE_MIN * 60:
            return json.loads(cache.read_text())
        from bs4 import BeautifulSoup
        html = requests.get(f"https://www.cbssports.com/{lg}/injuries/", headers=HDR, timeout=30)
        html.raise_for_status()
        soup = BeautifulSoup(html.text, "lxml")
        out = {}
        for blk in soup.select("div.TableBaseWrapper"):
            a = blk.select_one('a[href*="/%s/teams/"]' % lg)
            if not a:
                continue
            ab = a["href"].split("/teams/")[1].split("/")[0].upper()
            ab = CBS_ALIAS.get(ab, ab)
            for tr in blk.select("tr.TableBase-bodyTr"):
                nm = tr.select_one("span.CellPlayerName--long")
                tds = tr.find_all("td")
                if not nm or len(tds) < 5:
                    continue
                text = " ".join(tds[-1].get_text(" ", strip=True).split())
                name = nm.get_text(" ", strip=True)
                out.setdefault(ab, []).append({"name": name, "nname": norm(name), "text": text, "cat": inj_cat(text), "inj": tds[-2].get_text(strip=True)})
        if not out:
            return None
        cache.parent.mkdir(exist_ok=True)
        cache.write_text(json.dumps(out))
        return out
    except Exception as e:
        print("  second injury source (CBS) failed:", e)
        return None


def merge_injuries(espn, cbs):
    """Cross-check the two sources, player by player. Agreement keeps the entry as is. A disagreement (different severity, or only one source lists a
    player as out/doubtful/questionable) is NEVER resolved by guessing: the entry becomes 'Uncertain (sources disagree)' with both statements in the note.
    Every entry carries src={espn, cbs} and disagree. espn keys must already be team codes. cbs=None means the second source was unavailable."""
    if cbs is None:
        for v in espn.values():
            for e in v:
                e.update({"src": {"espn": e["status"], "cbs": None}, "disagree": False, "x_unavailable": True})
        return espn
    rank = {"out": 3, "doubtful": 2, "questionable": 1, "probable": 0, None: 1}
    merged = {}
    for team in set(espn) | set(cbs):
        by = {e["nname"]: e for e in espn.get(team, [])}
        cb = {e["nname"]: e for e in cbs.get(team, [])}
        # same person under two spellings (GG / Gregory Jackson, Moe / Moritz Wagner): pair unmatched names on the same team by last name when that is unambiguous
        for nn in sorted(set(by) - set(cb)):
            last = nn.split()[-1]
            opts = [k for k in set(cb) - set(by) if k.split()[-1] == last]
            mine = [k for k in set(by) - set(cb) if k.split()[-1] == last]
            if len(opts) == 1 and len(mine) == 1:
                cb[nn] = cb.pop(opts[0])
        lst = []
        for nn in set(by) | set(cb):
            e, c = by.get(nn), cb.get(nn)
            if e and c:
                ec = "out" if e["out"] else inj_cat(e["status"])
                if ec is None and e.get("conflict"):
                    ec = "questionable"
                same = ec == c["cat"] or (ec in ("probable", None) and c["cat"] in ("probable", None))
                e["src"] = {"espn": e["status"], "cbs": c["text"]}
                e["disagree"] = not same and max(rank[ec], rank[c["cat"]]) >= 1
                if e["disagree"]:
                    e.update({"out": False, "status": "Uncertain (sources disagree)", "note": f"ESPN: {e['status']}. CBS: {c['text']}"[:200]})
                lst.append(e)
            elif e:
                ec = "out" if e["out"] else inj_cat(e["status"])
                e["src"] = {"espn": e["status"], "cbs": None}
                # ESPN lists him, CBS does not: a real disagreement only for a live out/doubtful call (long-term IR / suspension lists differ between sites by design)
                e["disagree"] = ec in ("out", "doubtful") and not e.get("conflict") and not any(w in e["status"].lower() for w in ("injured reserve", "suspen", "season"))
                if e["disagree"]:
                    e.update({"out": False, "status": "Uncertain (sources disagree)", "note": f"ESPN: {e['status']}. CBS: not listed"[:200]})
                lst.append(e)
            else:
                if c["cat"] not in ("out", "doubtful") or any(w in c["text"].lower() for w in ("season", "suspen", "injured reserve")):
                    continue                  # CBS-only listings matter only as a live out/doubtful call
                lst.append({"name": c["name"], "nname": nn, "status": "Uncertain (sources disagree)", "conflict": False, "out": False, "note": f"CBS: {c['text']}. ESPN: not listed"[:200],
                            "type": c.get("inj"), "return": None, "reported": None, "src": {"espn": None, "cbs": c["text"]}, "disagree": True})
        merged[team] = lst
    return merged


def fetch_injuries(lg, codemap, valid):
    sport = "basketball/nba" if lg == "nba" else "football/nfl"
    out = {}
    try:
        r = requests.get(f"https://site.api.espn.com/apis/site/v2/sports/{sport}/injuries", headers=HDR, timeout=30).json()
        for t in r.get("injuries", []):
            ab = t["team"]["abbreviation"] if "team" in t else None
            code = None
            for i in t.get("injuries", []):
                code = i.get("athlete", {}).get("team", {}).get("abbreviation") or ab
                st = i.get("status", "")
                note = (i.get("shortComment") or "")[:160]
                fant = ((i.get("details") or {}).get("fantasyStatus") or {}).get("abbreviation", "")
                is_out = st.lower() in ("out", "injured reserve", "suspension")
                # the feed's status flag and its own comment can disagree (e.g. flag "Out" but "listed as questionable"); never guess which is right:
                # a flagged-Out player whose own report says questionable / game-time is treated as UNCERTAIN, not as out, and labelled as such.
                soft = any(w in note.lower() for w in ("questionable", "doubtful", "probable", "game-time", "game time")) or fant == "GTD"
                conflict = is_out and st.lower() == "out" and soft
                if conflict:
                    is_out, st = False, "Uncertain (feed says Out, report says questionable)"
                out.setdefault(code, []).append({
                    "name": i["athlete"]["displayName"], "nname": norm(i["athlete"]["displayName"]), "status": st, "conflict": conflict,
                    "out": is_out, "note": note, "type": (i.get("details") or {}).get("type"),
                    "return": (i.get("details") or {}).get("returnDate"), "reported": i.get("date")})
    except Exception as e:
        print("  injuries fetch failed:", e)
    return out


def team_context(rows, inj, stats_for_competition):
    """Per team: top-8 minutes players, L10 averages and with/without splits for injured teammates."""
    ctx = {}
    for team, tg in rows.groupby("team"):
        last_games = sorted(tg.gid.unique())[-10:]
        players = {}
        for pid, pg in tg.groupby("pid"):
            l10 = pg[pg.gid.isin(last_games)]
            players[pid] = {"name": pg.name.iloc[-1], "nname": pg.nname.iloc[-1], "gp": len(pg),
                            "min": mean(pg.minutes) if pg.minutes.notna().any() else None,
                            "l10": {s: mean(l10[s]) for s in stats_for_competition if s in pg} if len(l10) else {}}
        ctx[team] = {"players": players, "games": set(tg.gid.unique())}
    return ctx
