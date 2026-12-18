#!/usr/bin/env python3
"""Build app/data.js for the props app: every posted main-line prop with hit rates, projection, model probability,
price-adjusted edge, the eight hard filters + house rules, a top-5 picks list and sample parlays.
Run after odds.py (and after the stats refresh).  Output is a JS file so the app opens straight from disk."""
import datetime as dt
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

import props_data as D
from collections import Counter

from props_ctx import (blended_dvp, game_date_int, h2h_history, key_returning, load_history, margin, similar_teams_history, position_blend, proj_minutes, rest_flags, similar_history, team_dates,
                       team_last_gids, top2_usage, trigger, weighted_proj, team_pace_asof, role_similarity, starter_role,
                       team_override, position_override, override_meta)
from props_engine import dec, ev10, hit, imp, mean, model_probs3, model_probs_minutes, norm, project
from props_filters import generic_filters, nba_filters

BASE = D.BASE
APP = BASE if (BASE / "index.html").exists() else BASE / "app"  # flattened GitHub Pages package vs original app/ layout
FAKE = ("Consensus", "Open")
SHRINK = __import__('calibrate').current_shrink()   # 0.5 until the monthly calibration has 300+ graded legs
MAX_EDGE = 0.08   # never claim more than 8 points over the market no-vig price: +8 to +14 point edges are too large to be real at scale, so cap until calibration proves otherwise   # weight on our model vs the market no-vig probability
LABEL = {**{v[0]: v[1] for v in D.NBA_MARKETS.values()}, **{v[0]: v[1] for v in D.NFL_MARKETS.values()}}
COMPONENTS = {"points": ["points"], "rebounds": ["rebounds"], "assists": ["assists"], "pra": ["points", "rebounds", "assists"],
              "pr": ["points", "rebounds"], "pa": ["points", "assists"], "ra": ["rebounds", "assists"]}


def clean(o):
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        return None if (math.isnan(o) or math.isinf(o)) else round(float(o), 3)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    return o


NAME2CODE = {"Atlanta Hawks": "ATL", "Brooklyn Nets": "BKN", "Boston Celtics": "BOS", "Charlotte Hornets": "CHA", "Chicago Bulls": "CHI",
    "Cleveland Cavaliers": "CLE", "Dallas Mavericks": "DAL", "Denver Nuggets": "DEN", "Detroit Pistons": "DET", "Golden State Warriors": "GS",
    "Houston Rockets": "HOU", "Indiana Pacers": "IND", "Los Angeles Clippers": "LAC", "Los Angeles Lakers": "LAL", "Memphis Grizzlies": "MEM",
    "Miami Heat": "MIA", "Milwaukee Bucks": "MIL", "Minnesota Timberwolves": "MIN", "New Orleans Pelicans": "NO", "New York Knicks": "NY",
    "Oklahoma City Thunder": "OKC", "Orlando Magic": "ORL", "Philadelphia 76ers": "PHI", "Phoenix Suns": "PHX", "Portland Trail Blazers": "POR",
    "Sacramento Kings": "SAC", "San Antonio Spurs": "SA", "Toronto Raptors": "TOR", "Utah Jazz": "UTAH", "Washington Wizards": "WSH"}
ZONES = [("0-3", "Rim"), ("3-10", "Paint"), ("10-16", "Mid"), ("16-3P", "Long 2"), ("3P", "Three")]


def opp_zones():
    """Per team: how well it DEFENDS each shot zone (opponent FG%, rank 1 = toughest .. 30 = softest) and where opponents shoot from."""
    f = Path(__file__).resolve().parent.parent / "nba" / "bbref_team_shooting_opponent.csv"
    if not f.exists():
        return {}
    d = pd.read_csv(f)
    out = {}
    for _, r in d.iterrows():
        code = NAME2CODE.get(str(r.Team))
        if not code:
            continue
        z = {}
        for k, _n in ZONES:
            fg, rk = r.get(f"FG% by Distance|{k}"), r.get(f"FG% by Distance|{k}_rank")
            if pd.notna(fg) and pd.notna(rk):
                z[k] = {"fg": float(fg), "rank": int(rk), "lg": float(d[f"FG% by Distance|{k}"].mean()), "share": float(r[f"% of FGA by Distance|{k}"])}
        if pd.notna(r.get("Corner|3P%")):
            z["corner"] = {"fg": float(r["Corner|3P%"]), "rank": int(r["Corner|3P%_rank"]), "lg": float(d["Corner|3P%"].mean()), "share": float(r["Corner|%3PA"])}
        out[code] = z
    return out


def team_codes(lg, rows):
    have = set(rows.team)
    base = D.NBA_CODE if lg == "nba" else D.NFL_CODE
    return lambda c: c if c in have else base.get(c, c)


def game_table(props, gl, code, start):
    games = {}
    for (gid, away, home), g in props.groupby(["game_id", "away", "home"]):
        st = start.get(gid)
        x = gl[(gl.game_id == gid) & ~gl.book.isin(FAKE)]
        bk = "DK NJ" if (x.book == "DK NJ").any() else (x.book.mode().iat[0] if len(x) else None)
        x = x[x.book == bk] if bk else x
        sp = x[(x.market == "spread") & (x.side == "home")].line
        tot = x[(x.market == "total") & (x.side == "over")].line
        ml = x[x.market == "moneyline"].set_index("side").odds.to_dict()
        games[int(gid)] = {"id": int(gid), "away": code(away), "home": code(home), "start": st,
                           "spread_home": float(sp.iloc[0]) if len(sp) else None, "total": float(tot.iloc[0]) if len(tot) else None,
                           "ml_home": ml.get("home"), "ml_away": ml.get("away"), "book": bk}
    return games


def pick_main_lines(best):
    """odds.best_lines already flags exactly one main line per game+player_id+market (both sides posted; most books, median line, balanced juice).
    This only filters on that flag and guards against duplicates."""
    b = best[best.is_main_line.astype(bool)].copy()
    b["mid"] = b.market.map(D.market_id)
    return b.drop_duplicates(["game_id", "player_id", "market"])


# relative alt-line thresholds vs the book consensus: count stats move in 0.5 steps, points/combos in 1.0
ALT_THRESHOLD = {"threes": 0.5, "assists": 0.5, "rebounds": 0.5, "steals": 0.5, "blocks": 0.5}
ALT_DEFAULT = 1.0
SINGLE_BOOK_POLICY = "exclude"     # "exclude": a line only one book posts cannot be verified, so it is dropped; "warn": keep it and flag F8


def book_table(cur):
    t = {}
    c = cur[~cur.book.isin(FAKE) & cur.side.isin(["over", "under"])]
    for (gid, pl, mk, ln), g in c.groupby(["game_id", "player", "market", "line"]):
        d = {}
        for _, r in g.iterrows():
            d.setdefault(r.book, {})[r.side] = int(r.odds)
        t[(gid, pl, mk, ln)] = [[b, v.get("over"), v.get("under")] for b, v in sorted(d.items())]
    return t


def impact_notes(lg, team, pid, stat, tctx, rows_by_pid, inj_team, opp_inj):
    """Who is out/questionable on his team and how the player performs without them (his own games)."""
    notes, risk = [], False
    me = tctx[team]["players"].get(pid)
    if me is None:
        return notes, risk
    my_g = rows_by_pid[pid]
    mins_rank = sorted([p for p in tctx[team]["players"].values() if p["min"]], key=lambda p: -p["min"])
    key_names = {p["nname"] for p in mins_rank[:8]} if lg == "nba" else {p["nname"] for p in tctx[team]["players"].values()}
    for e in inj_team:
        if e["nname"] == norm(me["name"]):
            notes.append(f"{me['name']} himself listed {e['status']}")
            risk = risk or not e["out"]
            continue
        tid = next((q for q, p in tctx[team]["players"].items() if p["nname"] == e["nname"]), None)
        if tid is None or e["nname"] not in key_names:
            continue
        played = set(rows_by_pid[tid].gid)
        without = my_g[~my_g.gid.isin(played) & my_g.gid.isin(tctx[team]["games"])]
        with_ = my_g[my_g.gid.isin(played)]
        if len(without) >= 3 and len(with_) >= 3:
            a, b = mean(without[stat]), mean(with_[stat])
            txt = f"{e['name']} {e['status']}: player averages {a:.1f} without him ({len(without)} g) vs {b:.1f} with"
            if not e["out"] and a > b * 1.1:
                txt += " — if he returns the leg loses value"
                risk = True
            elif e["out"] and a < b * 0.95:
                txt += " — absence has NOT helped him"
            notes.append(txt)
        else:
            notes.append(f"{e['name']} {e['status']} (too few games without him to measure)")
            risk = risk or not e["out"]
    outs = [e["name"] + f" ({e['status']})" for e in opp_inj if e["out"]][:4]
    if outs:
        notes.append("Opponent missing: " + ", ".join(outs))
    return notes, risk


def competition(lg, team, pid, stat, tctx, inj_team, line):
    me = tctx[team]["players"].get(pid)
    if me is None:
        return False, "No team context for this player"
    outs = {e["nname"] for e in inj_team if e["out"]}
    mates = [p for q, p in tctx[team]["players"].items() if q != pid and p["nname"] not in outs and p["gp"] >= 4]
    if lg == "nba":
        for comp in ("assists", "rebounds"):
            if comp not in COMPONENTS.get(stat, []):
                continue
            mine = me["l10"].get(comp, 0)
            combo = sum(me["l10"].get(c, 0) for c in COMPONENTS[stat])
            if stat != comp and (combo == 0 or mine / combo < 0.3):
                continue
            top = max(mates, key=lambda p: p["l10"].get(comp, 0), default=None)
            if top is None:
                continue
            tv = top["l10"].get(comp, 0)
            # applies to single stats and to combos whose component he contributes >= 30% of (checked above)
            if comp == "assists" and tv >= 6 and (stat == "assists" or tv >= 0.85 * mine):
                return True, f"{top['name']} averages {tv:.1f} assists (L10): another creator eats the {'stat' if stat == 'assists' else 'assist part of this combo'}"
            if mine and tv >= 0.85 * mine:
                return True, f"{top['name']} {tv:.1f} vs his {mine:.1f} {comp} (L10): two players split it" + ("" if stat == comp else f" ({comp} part of {stat.upper()})")
        return False, "No teammate shares the key stat at a similar level"
    key = {"receptions": "receptions", "receiving_yards": "receiving_yards", "carries": "carries", "rushing_yards": "rushing_yards"}.get(stat)
    if key:
        mine = me["l10"].get(key, 0)
        top = max(mates, key=lambda p: p["l10"].get(key, 0), default=None)
        if top and top["l10"].get(key, 0) >= mine and mine:
            return True, f"{top['name']} has equal/greater {key.replace('_', ' ')} ({top['l10'][key]:.1f} vs {mine:.1f}, L10)"
    return False, "Clear target/carry share"


def build_league(lg):
    print(f"== {lg}")
    od = BASE / "odds" / lg
    if not (od / "props_best_lines.csv").exists():
        return None
    markets = D.NBA_MARKETS if lg == "nba" else D.NFL_MARKETS
    rows = D.load_nba_rows() if lg == "nba" else D.load_nfl_rows()
    stats = sorted({m[0] for m in markets.values()})
    code = team_codes(lg, rows)
    best, cur, gl = (pd.read_csv(od / f) for f in ("props_best_lines.csv", "props_current.csv", "game_lines_current.csv"))
    best = best[best.market.map(D.market_id).isin(markets)]
    main = pick_main_lines(best)
    games = game_table(main, gl, code, cur.drop_duplicates("game_id").set_index("game_id").start_time_utc.to_dict())
    if not games:
        return None
    inj = D.fetch_injuries(lg, code, set(rows.team))
    inj = {code(k): v for k, v in inj.items()}
    cbs = D.fetch_injuries_cbs(lg)
    inj = D.merge_injuries(inj, {code(k): v for k, v in cbs.items()} if cbs else None)
    print(f"  injuries: ESPN {sum(len(v) for v in inj.values())} entries; second source {'CBS ' + str(sum(len(v) for v in cbs.values())) if cbs else 'UNAVAILABLE (cross-check skipped)'}; sources disagree on {sum(1 for v in inj.values() for e in v if e.get('disagree'))}")
    allowed = D.allowed_table(rows, stats)
    tctx = D.team_context(rows, inj, [s for s in stats if s in rows])
    rows_by_pid = {pid: g.reset_index(drop=True) for pid, g in rows.groupby("pid")}
    # 5-year history (collect_history.py): cohort + h2h draw on past seasons,
    # deduped against current rows by game+player (current row wins).
    hist_rows, hist_by_pid, hist_seasons = load_history() if lg == "nba" else (None, {}, [])
    if hist_rows is not None and len(hist_rows):
        keep = [c for c in rows.columns if c in hist_rows.columns]
        cur_rows = rows[keep].copy()
        cur_rows["season"] = max(int(x.split("-")[0]) + 1 for x in hist_seasons) if hist_seasons else None
        merged = pd.concat([hist_rows[keep + ["season"]], cur_rows], ignore_index=True)
        merged = merged.drop_duplicates(["gid", "pid"], keep="last").sort_values(["date", "gid"])
        cohort_rows = merged.reset_index(drop=True)
        cohort_by_pid = {pid: g.reset_index(drop=True) for pid, g in cohort_rows.groupby("pid")}
        print(f"  history: {len(hist_rows)} player-games, seasons {hist_seasons}")
    else:
        cohort_rows, cohort_by_pid = rows, rows_by_pid
        if lg == "nba":
            print("  history: no cache (run scripts/collect_history.py); cohort/h2h current-season only")
    pace_asof, pace_now = team_pace_asof(rows) if lg == "nba" else ({}, {})
    season_avg = rows.groupby("pid")[stats].mean()
    cohort_idx = {k: g for k, g in rows.groupby(["opp", "pos"])}
    by_name = {}
    for pid, g in rows_by_pid.items():
        by_name.setdefault(g.nname.iloc[-1], []).append((pid, g.team.iloc[-1]))
    books = book_table(cur)
    img = cur.dropna(subset=["player_image"]).drop_duplicates("player").set_index("player").player_image.to_dict()
    master = pace = None
    if lg == "nba":
        m = pd.read_csv(BASE / "nba/players_master_advanced.csv").sort_values("MP", ascending=False).drop_duplicates("Player")
        m["nname"] = m.Player.map(norm)
        master = m.set_index("nname")
        ta = pd.read_csv(BASE / "nba/bbref_team_advanced_team.csv")[["Team", "Pace", "ORtg", "DRtg"]]
        names = pd.read_csv(BASE / "nba/teams_season_espn.csv")[["team", "abbr"]].set_index("team").abbr.to_dict()
        ta["code"] = ta.Team.map(names)
        pace = ta.set_index("code")
    lg_pace = float(pace.Pace.mean()) if pace is not None else None
    totals = [g["total"] for g in games.values() if g["total"]]
    lg_total = float(np.median(totals)) if totals else None
    tot_q1, tot_q3 = (float(np.percentile(totals, 25)), float(np.percentile(totals, 75))) if len(totals) >= 4 else (None, None)
    out, exc = [], []        # every main line either becomes a card (out) or is recorded once in exc with a category: scanned = published + excluded
    sched = team_dates(rows) if lg == "nba" else {}
    last5_by_team = {}
    c0 = cur[~cur.book.isin(FAKE) & cur.side.isin(["over", "under"]) & ~cur.is_alt.fillna(False).astype(bool) & ~cur.is_live.fillna(False).astype(bool) & (cur.line_status == "normal")]
    # per player_id+market: each book's non-alternate line (a book's modal line when it posts several), for the consensus check
    cons_map = {k: g_.groupby("book").line.agg(lambda s: s.mode().iloc[0]).to_dict() for k, g_ in c0.groupby(["game_id", "player_id", "market"])}
    snap = str(cur.snapshot_utc.max()) if "snapshot_utc" in cur else None
    for _, b in main.iterrows():
        gid = int(b.game_id)
        g = games[gid]
        stat, mlabel = markets[D.market_id(b.market)]
        line = float(b.line)

        def skip(cat, why, b=b, stat=stat, line=line):
            exc.append({"cat": cat, "player": b.player, "market": stat, "line": line, "why": why})

        # ---- player identity: the feed's team is the anchor. A name match is accepted only if that player's team agrees.
        # Roster override (props_ctx.TEAM_OVERRIDES): box scores lag trades, so
        # a traded player whose feed/game team is the NEW team is rescued from
        # his old-team box-score rows instead of being skipped as a mismatch.
        # The override is applied only when the new team is in tonight's game;
        # trade-pending (feed/game still old team, e.g. Mitchell CLE on the
        # Dec 18 board, Rui LAC Dec 16) keeps team/opp intact and is annotated
        # pending in ctx -- never relabelled into a game he is not in.
        feed_team = code(b.player_team) if isinstance(b.player_team, str) else None
        ovr_team = team_override(b.player) if lg == "nba" else None
        ovr_applies = bool(ovr_team and ovr_team in (g["away"], g["home"])
                           and (not feed_team or feed_team == ovr_team))
        cand = by_name.get(norm(b.player), [])
        if stat not in rows or not cand:
            skip("unmatched player", f"no box-score player named {b.player}" if not cand else f"stat {stat} not tracked")
            continue
        if feed_team:
            same = [p for p, t in cand if t == feed_team]
            if len(same) > 1:
                skip("ambiguous player name", f"{len(same)} players named {b.player} on {feed_team}")
                continue
            if not same and ovr_applies and feed_team == ovr_team and len(cand) == 1:
                same = [cand[0][0]]   # traded: history is old-team, identity is his
            if not same:
                skip("team mismatch", f"feed says {b.player} plays for {feed_team}; box scores say {', '.join(sorted({t for _, t in cand}))}")
                continue
            pid = same[0]
        else:
            if len(cand) != 1:
                skip("ambiguous player name", f"feed gives no team and {len(cand)} players are named {b.player}")
                continue
            pid = cand[0][0]
        df = rows_by_pid[pid]
        team = ovr_team if ovr_applies else df.team.iloc[-1]
        if not feed_team and not ovr_applies:    # no team in the feed: trust the latest box score only if it is recent
            last = dt.datetime.strptime(str(int(df.date.max())), "%Y%m%d").date()
            if (dt.date.today() - last).days > 7:
                skip("team mismatch", f"feed gives no team and the last box score ({last}) is more than 7 days old")
                continue
        if team not in (g["away"], g["home"]):
            skip("team mismatch", f"{b.player} is on {team} but the game is {g['away']}@{g['home']}")
            continue
        opp = g["away"] if team == g["home"] else g["home"]
        if len(df) < 5:
            skip("short history", f"only {len(df)} games played")
            continue
        vals = df[stat].astype(float).tolist()
        # ---- validation: opponent is the other team, game not started, line agrees with the book consensus (alt-line check), enough books. Failures are logged, never rendered.
        problems = []
        if opp == team or opp not in (g["away"], g["home"]):
            problems.append(("validation", f"opponent {opp} is not the other team in {g['away']}@{g['home']}"))
        if g["start"] and pd.to_datetime(g["start"], utc=True) <= pd.Timestamp.now(tz="UTC"):
            problems.append(("already started", "game already started"))
        lines_b = cons_map.get((b.game_id, b.player_id, b.market), {})
        if lines_b:
            cl = float(np.median(list(lines_b.values())))
            thr = ALT_THRESHOLD.get(stat, ALT_DEFAULT)
            if abs(line - cl) > thr:
                problems.append(("alternate line", f"line {line:g} is more than {thr:g} from the book consensus {cl:g}: treated as alternate"))
        single_book = int(b.books) < 2
        if single_book and SINGLE_BOOK_POLICY == "exclude":
            problems.append(("single book", "only one book posts this number (unverified main line)"))
        if problems:
            skip(problems[0][0], "; ".join(w for _, w in problems))
            continue
        starters = df.starter.astype(bool).tolist() if lg == "nba" else None
        mrow = master.loc[norm(b.player)] if (lg == "nba" and norm(b.player) in master.index) else None
        pos_listed = df.pos.iloc[-1]
        pos, shares, hybrid = position_blend(mrow, pos_listed, b.player) if lg == "nba" else (pos_listed, {pos_listed: 1.0}, False)
        al_blend = blended_dvp(allowed, opp, stat, shares)       # used ONLY for the projection multiplier below, never displayed
        al = allowed.get((opp, pos, stat))                         # the single DvP table: the card text, the position table and F3 all read this entry
        opp_mult = (al_blend["allowed"] / al_blend["lg"]) if al_blend and al_blend["lg"] else ((al["allowed"] / al["lg"]) if al and al["lg"] else 1.0)
        pace_mult, gp_, spread_team = 1.0, None, None
        if g["spread_home"] is not None:
            spread_team = g["spread_home"] if team == g["home"] else -g["spread_home"]
        if pace is not None and g["away"] in pace.index and g["home"] in pace.index:
            gp_ = (pace.Pace[g["away"]] + pace.Pace[g["home"]]) / 2
            pace_mult = gp_ / lg_pace
        inj_team, opp_inj = inj.get(team, []), inj.get(opp, [])
        notes, irisk = impact_notes(lg, team, pid, stat, tctx, rows_by_pid, inj_team, opp_inj)
        comp, cnote = competition(lg, team, pid, stat, tctx, inj_team, line)
        x = {}
        if lg == "nba":
            last5 = last5_by_team.setdefault(team, team_last_gids(rows, team))
            gdate = game_date_int(g["start"])
            b2b, in4 = rest_flags(team, gdate, sched)
            top2 = top2_usage(team, pid, tctx, master, inj_team, rows_by_pid, last5)
            kr, debut = key_returning(team, pid, tctx, inj_team, rows_by_pid, last5)
            starter_share_hist = float(np.mean(starters[-5:]))
            starter, starter_share, starter_override = starter_role(b.player, starter_share_hist)
            out_key = []
            for e in inj_team:
                if e["out"]:
                    q = next((q_ for q_, p_ in tctx[team]["players"].items() if p_["nname"] == e["nname"] and q_ != pid and (p_["min"] or 0) >= 18), None)
                    if q is not None:
                        out_key.append((q, tctx[team]["players"][q]["name"]))
            ret_key = [(q_, n_) for n_, _, q_ in kr if q_ is not None]
            pmin = proj_minutes(df, starter, spread_team, b2b, in4, out_key, ret_key, rows_by_pid, tctx, team, pid, last5, debut)
            outs_t2 = [t for t in top2 if t["state"] == "out"]
            og = None
            if outs_t2:
                absent = [set(rows_by_pid[t["pid"]].gid) for t in outs_t2]
                og = [all(gg not in s_ for s_ in absent) for gg in df.gid]
            # ONE mechanism for an absent top-usage teammate: weight the games he missed (weighted_proj). No extra minutes bump, no blend, no default bump.
            # pmin["ratio"] carries only the non-injury minutes effects (returns/debuts, rest, script, fouls) and, like pace and the opponent, applies to the final projection.
            sim = role_similarity(df, team, pid, tctx, rows_by_pid, inj_team, {t["pid"] for t in outs_t2}, opp, pace_asof, pace_now)
            base, neff = weighted_proj(vals, starters, starter, og, sim)
            proj = base * (1 + (opp_mult - 1) * 0.5) * (1 + (pace_mult - 1) * 0.5) * pmin["ratio"]
            me_inj = next((e for e in inj_team if e["nname"] == norm(b.player)), None)
            tr = (mean(df.minutes.tail(5)) / mean(df.minutes)) if mean(df.minutes) else None
            x = {"pace_proj": (round(float(gp_), 2) if gp_ is not None else None), "pace_mult": round(float(pace_mult), 4), "starter": starter, "starter_share": starter_share, "starter_share_hist": starter_share_hist, "starter_override": starter_override, "pm": pmin, "min_flag": abs(pmin["proj"] - pmin["l10"]) >= 4,
                 "min_flag_down": pmin["proj"] <= pmin["l10"] - 4, "top2": top2, "key_ret": kr, "debut": debut, "b2b": b2b, "in4": in4,
                 "self_status": (me_inj["status"] if me_inj else None), "sample_neff": round(neff, 1), "sample_invalid": neff < 6,
                 "sample_note": f"role-weighted sample is thin (effective {neff:.1f} games)", "min_trend": tr,
                 "tpa_l5": mean(df.threePointFieldGoalsAttempted.tail(5)) if "threePointFieldGoalsAttempted" in df else None}
        else:
            proj = project(vals, [], opp_mult, pace_mult)
        ob, ub = b.get("best_over_odds"), b.get("best_under_odds")
        if pd.isna(ob) or pd.isna(ub):
            skip("missing odds", "over or under price missing")
            continue
        ob, ub = int(ob), int(ub)
        p_over, p_under, p_push, sd = model_probs_minutes(vals, proj, line, stat, pmin["proj"], pmin.get("sd")) if lg == "nba" else model_probs3(vals, proj, line, stat)   # three-way: over / under / push (integer lines refund on a push)
        den = max(p_over + p_under, 1e-9)
        c_over, c_under = p_over / den, p_under / den                       # win probability given the bet is not a push, comparable with the price
        pairs = [(o_, u_) for _, o_, u_ in books.get((b.game_id, b.player, b.market, b.line), []) if o_ is not None and u_ is not None and not pd.isna(o_) and not pd.isna(u_)]
        fos = [imp(o_) / (imp(o_) + imp(u_)) for o_, u_ in pairs]
        fair_o = float(np.mean(fos)) if fos else imp(ob) / (imp(ob) + imp(ub))
        # opponent history: similar-profile players vs this opponent, each vs his own prior-10 average (proxy for his line that night)
        coh = similar_history(opp, pos, stat, mean(vals), pid, cohort_rows, cohort_by_pid, season_avg) if lg == "nba" else {"n": 0, "ratio": None, "last3": [], "low_conf": True}
        ctx = {"opp": opp, "soft_rank": al["soft_rank"] if al else None, "soft_n": al["n"] if al else 30,
               "allowed": al["allowed"] if al else None, "lg_allowed": al["lg"] if al else None, "hybrid": hybrid, "shares": shares,
               "dvp_label": pos, "dvp_pos": pos, "dvp_blend_note": ("hybrid: also plays " + "/".join(f"{k} {int(v * 100)}%" for k, v in shares.items()) + "; the projection uses a position blend, the number shown is the primary-position table value") if hybrid else None,
               "inj_notes": notes, "inj_risk": irisk, "competition": comp, "competition_note": cnote,
               "spread": spread_team, "single_book": single_book, "cohort": coh, "total": g["total"], "lg_total": lg_total, "tot_q1": tot_q1, "tot_q3": tot_q3, **x}
        if lg == "nba" and ovr_team:
            _m = override_meta("team", b.player) or {}
            ctx["team_override"] = {"to": ovr_team, "applied": ovr_applies,
                                    "pending": not ovr_applies and ovr_team != team,
                                    "source": _m.get("source"), "expires": _m.get("expires")}
        if lg == "nba" and position_override(b.player):
            _m = override_meta("position", b.player) or {}
            ctx["pos_override"] = {"to": pos, "listed": pos_listed,
                                   "source": _m.get("source"), "expires": _m.get("expires")}
        script = {"total": g["total"], "lg_total": lg_total}
        fav = "pick'em" if not spread_team else (f"{team} favored by {abs(spread_team):g}" if spread_team < 0 else f"{opp} favored by {abs(spread_team):g}")
        ptxt = (f"; projected pace {gp_:.1f} vs league {lg_pace:.1f}" if gp_ is not None else "")
        script["text"] = f"{g['away']} @ {g['home']}: {fav}, total {g['total']} (slate median {lg_total}){ptxt}"
        ctx["script"] = script
        ctx["script_text"] = script["text"]
        shot = None
        if lg == "nba":
            usg = float(mrow["advanced_USG%"]) if mrow is not None and pd.notna(mrow["advanced_USG%"]) else None
            astp = float(mrow["advanced_AST%"]) if mrow is not None and pd.notna(mrow["advanced_AST%"]) else None
            mn = df.minutes.astype(float)
            fga, fgm = df.fieldGoalsAttempted, df.fieldGoalsMade
            cold = bool(len(df) >= 8 and fga.tail(5).sum() > 0 and (fgm.tail(5).sum() / fga.tail(5).sum()) < (fgm.sum() / fga.sum()) - 0.04)
            role = "role unknown"
            if mrow is not None:
                tsp = float(mrow.get("advanced_3PAr", 0) or 0)
                trb = float(mrow.get("advanced_TRB%", 0) or 0)
                if astp and astp >= 30:
                    role = "primary creator"
                elif astp and astp >= 18 and pos in ("PG", "SG"):
                    role = "secondary creator"
                elif pos in ("PG", "SG") and usg and usg >= 24:
                    role = "score-first guard"
                elif pos == "C" and trb >= 14:
                    role = "rim-runner / rebounder"
                elif tsp >= 0.5 and usg and usg < 20:
                    role = "spot-up shooter"
                else:
                    role = f"{pos} scorer/connector"
            ctx.update({"role": role, "usg": usg, "ast_pct": astp, "min_l5": round(mean(mn.tail(5)), 1), "min_season": round(mean(mn), 1), "cold": cold})
            if mrow is not None:
                shot = {k: float(mrow[f"shooting_% of FGA by Distance|{k}"]) if pd.notna(mrow[f"shooting_% of FGA by Distance|{k}"]) else None
                        for k in ("0-3", "3-10", "10-16", "16-3P", "3P")}
        else:
            tg = mean(df.targets.tail(5)) if "targets" in df else 0
            cr = mean(df.carries.tail(5)) if "carries" in df else 0
            ctx["role"] = f"{pos}; L5 {tg:.1f} targets/g, {cr:.1f} carries/g"
            tiny, tnote = False, "Role supports the number"
            if stat in ("rushing_yards",) and line <= 20 and cr < 4:
                tiny, tnote = True, f"{line:g} rush-yard line but only {cr:.1f} carries/g (last 5): no real role"
            if stat in ("receiving_yards", "receptions") and (line <= 15 or (stat == "receptions" and line <= 1.5)) and tg < 3:
                tiny, tnote = True, f"small receiving line but only {tg:.1f} targets/g (last 5): no real role"
            ctx.update({"tiny": tiny, "tiny_note": tnote})
        r = {"stat": stat, "line": line, "vals": vals, "proj": proj, "label": mlabel, "pos5": pos, "ctx": ctx, "mins": df.minutes.astype(float).tolist() if lg == "nba" else []}
        fl = nba_filters if lg == "nba" else generic_filters
        rec = {}
        for side, p, odds_, fairp in (("over", c_over, ob, fair_o), ("under", c_under, ub, 1 - fair_o)):
            F, H = fl(r, side)
            nf = sum(1 for x_ in F + H if x_["pass"] is False)
            npas = sum(1 for x_ in F + H if x_["pass"] is True)
            nw = sum(1 for x_ in F + H if x_.get("warn"))
            unk = sum(1 for x_ in F if x_["pass"] is None and not (lg == "nfl" and x_["id"] == "F8"))
            pa = fairp + float(np.clip(SHRINK * (p - fairp), -MAX_EDGE, MAX_EDGE))      # shrink the raw model toward the market's no-vig price (regularisation)
            gp_side = (proj - line) / line if side == "over" else (line - proj) / line
            rec[side] = {"p": pa, "raw": p, "push": round(p_push, 4), "odds": odds_, "ev": ev10(pa, odds_) * (1 - p_push), "implied": imp(odds_), "fair": fairp, "edge": pa - imp(odds_),
                         "F": F, "H": H, "fails": nf, "passes": npas, "warns": nw, "full": nf == 0 and unk == 0, "gap": round(gp_side, 3),
                         "margin": margin(vals, line, side), "trigger": trigger(vals, proj, line, stat, side)}
        side = max(rec, key=lambda s: (rec[s]["full"], rec[s]["passes"] - 2 * rec[s]["fails"], rec[s]["ev"]))
        v20 = df.tail(40)
        out.append({
            "id": f"{lg}-{gid}-{pid}-{stat}", "lg": lg, "game": gid, "player": b.player, "pid": str(pid), "img": img.get(b.player),
            "team": team, "opp": opp, "home": team == g["home"], "pos": pos, "market": b.market, "stat": stat, "label": mlabel, "line": line,
            "best": {"over": [ob, b.best_over_book], "under": [ub, b.best_under_book]}, "books": books.get((b.game_id, b.player, b.market, b.line), []),
            "n_books": int(b.books), "avg": {"season": mean(vals), "l10": mean(vals[-10:]), "l5": mean(vals[-5:]), "l3": mean(vals[-3:]),
                                              "median": float(np.median(vals))},
            "gp": len(vals), "vals": v20[stat].astype(float).tolist(), "opps": [("@" if not h else "vs ") + o for h, o in zip(v20.home, v20.opp)],
            "dates": v20.date.astype(int).tolist(), "mins": v20.minutes.tolist() if lg == "nba" else [],
            "hit": {s: {"l3": hit(vals, line, 3, s == "over"), "l5": hit(vals, line, 5, s == "over"), "l10": hit(vals, line, 10, s == "over"),
                        "l20": hit(vals, line, 20, s == "over"), "season": hit(vals, line, 0, s == "over")} for s in ("over", "under")},
            "h2h": (h2h_history(pid, opp, stat) if lg == "nba" and hist_seasons else {"vals": df[df.opp == opp][stat].astype(float).tolist()}),
            "similar": (similar_teams_history(pid, opp, stat, mean(vals)) if lg == "nba" and hist_seasons else None), "proj": proj, "sd": sd,
            "side": side, "m": rec, "ctx": {k: v for k, v in ctx.items() if k not in ("script",)}, "script": ctx["script"]["text"],
            "pos_ranks": {k[1]: {"rank": v["soft_rank"], "n": v["n"], "val": v["allowed"], "lg": v["lg"]} for k, v in allowed.items() if k[0] == opp and k[2] == stat},
            "shot": shot, "allowed": {"rank": ctx["soft_rank"], "n": ctx["soft_n"], "val": ctx["allowed"], "lg": ctx["lg_allowed"]},
            "pm": ctx.get("pm"), "snap": snap, "pos_listed": pos_listed, "hybrid": hybrid, "n_main": int(len(main)),
            "start": g["start"]})
    print(f"  props {len(out)} published, {len(exc)} excluded of {len(main)} main lines")
    team_proj = {}
    if pace is not None:
        lg_o = float(pace.ORtg.mean())
        for g in games.values():
            a, h = g["away"], g["home"]
            if a in pace.index and h in pace.index:
                pc = (pace.Pace[a] + pace.Pace[h]) / 2 / 100
                pa = pc * (pace.ORtg[a] + pace.DRtg[h] - lg_o)     # standard matchup-adjusted rating blend
                ph = pc * (pace.ORtg[h] + pace.DRtg[a] - lg_o) + 2.0  # ~2 pts home court
                team_proj[(a, h)] = {"away_pts": round(pa, 1), "home_pts": round(ph, 1), "total": round(pa + ph, 1),
                                     "margin_home": round(ph - pa, 1), "pace": round(pc * 100, 1)}
    dots, zones2 = {}, {}
    if lg == "nba":
        import shot_maps as SM
        sh = SM.load()
        if sh is not None:
            zones2 = SM.team_zones(sh)
            dots = SM.player_cells(sh, {p["pid"] for p in out})
    # DvP single source of truth: every card's number must equal the one table entry for its (opponent, position, stat)
    for o_ in out:
        k_ = (o_["opp"], o_["ctx"]["dvp_pos"], o_["stat"])
        t_ = allowed.get(k_)
        if t_ is not None:
            a_ = o_["allowed"]
            assert a_["val"] == t_["allowed"] and a_["rank"] == t_["soft_rank"] and o_["pos_ranks"][k_[1]]["val"] == t_["allowed"] and o_["ctx"]["allowed"] == t_["allowed"], f"DvP mismatch for {k_}: card {a_} vs table {t_}"
    pos_grid = {}
    for (o_, ps_, st_), v_ in allowed.items():
        pos_grid.setdefault(o_, {}).setdefault(ps_, {})[st_] = {"rank": v_["soft_rank"], "n": v_["n"], "val": v_["allowed"], "lg": v_["lg"]}
    cats = Counter(e["cat"] for e in exc)
    unmatched = cats.pop("unmatched player", 0)
    scope = {"scanned": int(len(main)), "published": len(out), "excluded": dict(cats), "unmatched_players": unmatched, "games_with_lines": len(games)}
    assert scope["scanned"] == scope["published"] + sum(cats.values()) + unmatched, f"scope does not reconcile: {scope}"
    (APP / f"validation_{lg}.log").write_text("\n".join(f"{e['player']} {e['market']} {e['line']}: {e['why']}" for e in exc) + "\n")
    return {"scope": scope, "zones": zones2, "dots": dots, "pos_grid": pos_grid, "props": out, "games": list(games.values()), "gl": gl, "stats_through": int(rows.date.max()), "team_proj": team_proj, "inj": {k: [{**{x: e[x] for x in ("name", "status", "out", "note", "type", "conflict", "return", "reported")}, "src": e.get("src"), "disagree": bool(e.get("disagree")), "x_unavailable": bool(e.get("x_unavailable"))} for e in v] for k, v in inj.items()},
            "cur": cur, "rows_by_pid": rows_by_pid, "season_avg": season_avg, "allowed": allowed}


if __name__ == "__main__":
    import props_out
    props_out.main(build_league)
