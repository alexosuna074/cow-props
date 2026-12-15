#!/usr/bin/env python3
"""Build ucl-data.js: next Champions League matchday board.

Fixtures + main-line odds (1X2, spread, total) from ESPN's public
scoreboard (DraftKings prices as posted there — never invented; a match
with no posted odds is labelled as such). Team form from the collect.py
UCL CSVs when present (ucl/), else the shipped samples/ucl/ snapshot,
labelled either way. Model: expected goals from goals-for/against per
game, shrunk toward league average; Poisson scoreline grid gives
1X2 / BTTS / over-under probabilities; edges vs the posted price are
shrunk halfway to the market and capped at +8 pts. Score-or-assist
candidates come from players_season goals+assists per game (no player
odds feed exists, so they are candidates with a trigger, not priced legs).
Confirmed lineups are attached when ESPN publishes rosters (matchday).
Fail-soft: on any fetch failure the previous ucl-data.js is kept.
"""
import csv
import datetime as dt
import json
import math
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

ROOT = Path(__file__).resolve().parent.parent
ET = ZoneInfo("America/New_York")
S = requests.Session()
S.headers.update({"User-Agent": "Mozilla/5.0"})
BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions"


def get(url):
    try:
        r = S.get(url, timeout=30)
        return r.json() if r.status_code == 200 else None
    except Exception:
        return None


def odds_int(v):
    try:
        return int(str(v).replace("+", ""))
    except Exception:
        return None


def implied(o):
    return None if o is None else (100 / (o + 100) if o > 0 else -o / (-o + 100))


def fair_odds(p):
    if not p or p <= 0 or p >= 1:
        return None
    return round(-100 * p / (1 - p)) if p > 0.5 else round(100 * (1 - p) / p)


def load_csv(name):
    for d in (ROOT / "ucl", ROOT / "samples" / "ucl"):
        f = d / name
        if f.exists():
            with open(f, newline="", encoding="utf-8") as fh:
                return list(csv.DictReader(fh)), ("live" if d == ROOT / "ucl" else "sample")
    return [], "none"


def team_form():
    rows, src = load_csv("standings.csv")
    form = {}
    for r in rows:
        try:
            gp = float(r["gamesPlayed"]) or 1
            form[r["team"]] = {"gf": float(r["pointsFor"]) / gp, "ga": float(r["pointsAgainst"]) / gp,
                               "rank": int(float(r["rank"])), "pts": int(float(r["points"])), "gp": int(gp)}
        except Exception:
            continue
    return form, src


def poisson(lam, k):
    return math.exp(-lam) * lam ** k / math.factorial(k)


def model_probs(xh, xa):
    ph = pd_ = pa = btts = 0.0
    over = {1.5: 0.0, 2.5: 0.0, 3.5: 0.0}
    for h in range(9):
        for a in range(9):
            p = poisson(xh, h) * poisson(xa, a)
            if h > a:
                ph += p
            elif h == a:
                pd_ += p
            else:
                pa += p
            if h and a:
                btts += p
            for line in (1.5, 2.5, 3.5):
                if h + a > line:
                    over[line] = over[line] + p
    return {"home": ph, "draw": pd_, "away": pa, "btts": btts, "over": over}


def verdict(label, p_model, odds, why, has_form=True):
    imp = implied(odds)
    if imp is None:
        return {"label": label, "odds": None, "p": round(p_model, 3), "edge": None,
                "strength": "pass", "trigger": "No posted price in the feed — check your book; only play at "
                f"{fair_odds(p_model):+d} or better." if fair_odds(p_model) else "No posted price.",
                "why": why}
    if not has_form:
        return {"label": label, "odds": odds, "p": round(p_model, 3), "edge": None,
                "strength": "pass", "trigger": "No form data for one side in this bundle — no edge claimed; re-check after the next full rebuild.", "why": why}
    edge = max(-8.0, min(8.0, (p_model - imp) * 50))  # shrunk halfway, capped +8
    strength = "strong" if edge >= 3 else "lean" if edge >= 1.2 else "pass"
    trig_p = imp + 0.012  # keep at least ~1.2 pts of shrunk edge
    return {"label": label, "odds": odds, "p": round(p_model, 3), "edge": round(edge, 1),
            "strength": strength,
            "trigger": f"Play {odds:+d} or better; drop worse than {fair_odds(trig_p):+d}.",
            "why": why}


def fixtures():
    today = dt.datetime.now(ET).date()
    found = []
    for i in range(0, 75):
        d = today + dt.timedelta(days=i)
        if d.weekday() not in (1, 2, 3):  # Tue/Wed (+Thu knockouts)
            continue
        j = get(f"{BASE}/scoreboard?dates={d:%Y%m%d}&limit=300")
        evs = [e for e in (j or {}).get("events", [])
               if e.get("status", {}).get("type", {}).get("state") != "post"]
        if evs:
            found.append((d, evs))
            if len(found) >= 2:  # next two matchdays
                break
    return found


def lineups(eid, kickoff):
    if (kickoff - dt.datetime.now(dt.timezone.utc)).total_seconds() > 3 * 3600:
        return None
    d = get(f"{BASE}/summary?event={eid}")
    out = {}
    for ro in (d or {}).get("rosters", []):
        xi = [p["athlete"]["displayName"] for p in ro.get("roster", []) if p.get("starter")]
        if xi:
            out[ro["team"]["displayName"]] = xi
    return out or None


def main():
    form, form_src = team_form()
    players, _ = load_csv("players_season.csv")
    days = fixtures()
    if not days:
        print("ucl_board: no upcoming fixtures found; keeping previous ucl-data.js")
        return
    matches, matchday = [], None
    for d, evs in days:
        for e in evs:
            c = e["competitions"][0]
            comp = {x["homeAway"]: x["team"] for x in c["competitors"]}
            home, away = comp["home"]["displayName"], comp["away"]["displayName"]
            kick = dt.datetime.fromisoformat(e["date"].replace("Z", "+00:00"))
            if matchday is None:
                matchday = kick.astimezone(ET).date().isoformat()
            fh, fa = form.get(home), form.get(away)
            lg_gf = 1.55
            def xg(f, o):
                if not f or not o:
                    return lg_gf
                return max(0.35, min(3.4, 0.5 * (f["gf"] + o["ga"]) * 0.75 + lg_gf * 0.25))
            xh, xa = xg(fh, fa), xg(fa, fh)
            mp = model_probs(xh, xa)
            od = next((o for o in c.get("odds", []) if o), None) or {}
            ml, tot = od.get("moneyline", {}), od.get("total", {})
            def close(section, side):
                return odds_int(((section.get(side) or {}).get("close") or {}).get("odds"))
            total_line = od.get("overUnder")
            form_txt = (f"{home} {fh['gf']:.2f} scored / {fh['ga']:.2f} conceded per game (#{fh['rank']}), "
                        f"{away} {fa['gf']:.2f} / {fa['ga']:.2f} (#{fa['rank']}); expected goals "
                        f"{xh:.2f}–{xa:.2f}." if fh and fa else
                        "No form data in the bundle for one side; league-average expected goals used.")
            markets = [
                verdict(f"{home} win", mp["home"], close(ml, "home"), form_txt, bool(fh and fa)),
                verdict("Draw", mp["draw"], close(ml, "draw"), form_txt, bool(fh and fa)),
                verdict(f"{away} win", mp["away"], close(ml, "away"), form_txt, bool(fh and fa)),
                verdict("BTTS yes", mp["btts"], None,
                        f"Both score in {mp['btts']*100:.0f}% of the scoreline grid. " + form_txt),
            ]
            if total_line:
                p_over = mp["over"].get(float(total_line))
                if p_over is not None:
                    markets.append(verdict(f"Over {total_line} goals", p_over, close(tot, "over"), form_txt, bool(fh and fa)))
                    markets.append(verdict(f"Under {total_line} goals", 1 - p_over, close(tot, "under"), form_txt, bool(fh and fa)))
            best = max(markets, key=lambda m: (m["edge"] if m["edge"] is not None else -99))
            sga = []
            for p in players:
                if p.get("team") in (home, away):
                    try:
                        rate = float(p["totalGoals_per_game"]) + float(p["goalAssists_per_game"])
                        apps = float(p["appearances"])
                    except Exception:
                        continue
                    if apps >= 3 and rate >= 0.45:
                        sga.append({"player": p["player"], "team": p["team"], "rate": round(rate, 2),
                                    "apps": int(apps),
                                    "trigger": "Score-or-assist leg only if he starts; drop if benched."})
            sga.sort(key=lambda x: -x["rate"])
            matches.append({
                "id": e["id"], "kickoff": kick.astimezone(ET).isoformat(timespec="minutes"),
                "home": home, "away": away,
                "home_abbr": comp["home"].get("abbreviation"), "away_abbr": comp["away"].get("abbreviation"),
                "xg": [round(xh, 2), round(xa, 2)], "markets": markets, "best": best,
                "sga": sga[:3], "lineups": lineups(e["id"], kick),
                "book": (od.get("provider") or {}).get("name"),
            })
    matches.sort(key=lambda m: m["kickoff"])
    first_day = matches[0]["kickoff"][:10]
    today_matches = [m for m in matches if m["kickoff"][:10] == first_day]
    bon = max((m["best"] | {"match": f"{m['away']} @ {m['home']}"} for m in today_matches),
              key=lambda m: (m["edge"] if m["edge"] is not None else -99), default=None)
    data = {"generated": dt.datetime.now(ET).isoformat(timespec="minutes"),
            "matchday": first_day, "form_source": form_src,
            "matches": matches, "best_of_night": bon}
    (ROOT / "ucl-data.js").write_text("window.UCL_DATA = " + json.dumps(data) + ";\n")
    print(f"ucl_board: {len(matches)} matches, matchday {first_day}, form={form_src}")


if __name__ == "__main__":
    main()
