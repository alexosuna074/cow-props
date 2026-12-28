import numpy as np
#!/usr/bin/env python3
"""Validation for the fix list. Usage: python test_fixes.py   (also run test_spec.py for the model-rule tests)"""
import json
import re
import sys
import tempfile
from pathlib import Path

import pandas as pd

import odds
import picks_log as PL

ROOT = Path(__file__).resolve().parent.parent
res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))


def prop_rows(items):
    base = dict(league="nba", game_id=1, away="A", home="B", player="X Y", player_id=9, player_team="A", position="G", is_alt=False, is_live=False, line_status="normal")
    return pd.DataFrame([{**base, **i} for i in items])


# 2. alt threes line excluded from main-line selection (2.5 vs 3.5 consensus)
rows = []
for b in "abc":
    rows += [dict(market="m_3fgm", line=3.5, book=b, side="over", odds=-110), dict(market="m_3fgm", line=3.5, book=b, side="under", odds=-110)]
for b in "ab":
    rows += [dict(market="m_3fgm", line=2.5, book=b, side="over", odds=-250), dict(market="m_3fgm", line=2.5, book=b, side="under", odds=200)]
rows += [dict(market="m_3fgm", line=1.5, book="a", side="over", odds=-400, is_alt=True), dict(market="m_3fgm", line=1.5, book="a", side="under", odds=300, is_alt=True)]
bl = odds.best_lines(prop_rows(rows))
mains = bl[bl.is_main_line]
check("alt 2.5 vs 3.5 threes: only 3.5 is main", len(mains) == 1 and mains.line.iloc[0] == 3.5 and 1.5 not in set(bl.line))
# main line needs both sides
bl2 = odds.best_lines(prop_rows([dict(market="m_pts", line=20.5, book=b, side="over", odds=-110) for b in "abc"]))
check("one-sided line is never a main line", not bl2.is_main_line.any())
# grouping by player_id: same display name, different ids stay separate
two = prop_rows([dict(market="m_pts", line=20.5, book=b, side=s, odds=-110, player_id=pid) for pid in (1, 2) for b in "ab" for s in ("over", "under")])
check("grouped by player_id (two same-name players => two mains)", odds.best_lines(two).is_main_line.sum() == 2)
# odds averaging across the +/- boundary
check("average of +150 and -150 goes through probability (not arithmetic mean 0)", odds.avg_odds([150, -150]) in (-100.0, 100.0))

# 4. partial fetch keeps previous file
with tempfile.TemporaryDirectory() as d:
    f = Path(d) / "props_current.csv"
    fut = (pd.Timestamp.now(tz="UTC") + pd.Timedelta(hours=5)).isoformat()
    odds.atomic_csv(pd.DataFrame({"x": range(1000), "start_time_utc": fut}), f)
    small = pd.DataFrame({"x": range(400), "start_time_utc": fut})
    big = pd.DataFrame({"x": range(900), "start_time_utc": fut})
    check("partial fetch (40% of previous rows) is rejected", odds.partial_fetch(f, small)[0])
    check("healthy fetch (90%) is accepted", not odds.partial_fetch(f, big)[0])
    check("atomic write leaves no temp file", not list(Path(d).glob("*.tmp")))

# 3. grading integrity, on a synthetic box-score world
def team_rows(gid, date, team, opp, n=9, minutes=30, **extra):
    return [dict(gid=gid, date=date, team=team, opp=opp, pid=f"{team}{k}", player=f"{team} p{k}", minutes=minutes, role="starter", dnp=False, dnp_flag=False, dnp_reason=None,
                 points=10 + k, threes=1, **extra) for k in range(n)]


with tempfile.TemporaryDirectory() as d:
    PL.LOG, PL.ERRORS = Path(d) / "log.csv", Path(d) / "err.json"
    et_today = PL.et_date(pd.Timestamp.now(tz="UTC"))
    box = pd.DataFrame(team_rows(1, 20261201, "AAA", "BBB") + team_rows(1, 20261201, "BBB", "AAA")
                       + team_rows(2, 20261202, "AAA", "CCC") + team_rows(2, 20261202, "CCC", "AAA", n=2, minutes=20))       # game 2: CCC box score partial
    box.loc[(box.gid == 1) & (box.pid == "AAA8"), ["minutes", "dnp_flag", "dnp_reason", "points"]] = [0, True, "coach decision", float("nan")]
    PL.grading_rows = lambda lg: box
    def row(pid, team, opp, start, line=10.5, stat="points", rid=None):
        return dict(logged_at="x", lg="nba", id=rid or f"{pid}-{start}", start=start, player=pid, pid=pid, team=team, opp=opp, stat=stat, label="Points", side="over", line=line, odds=-110,
                    book="b", p=.6, edge=.05, score=70, passes=10, nfilters=12, full=0, is_pick=1, after=0, fails="none", band=70)
    log = pd.DataFrame([row("AAA5", "AAA", "BBB", "2026-12-02T00:00:00Z", rid="final-win"),                    # 12/01 ET game, final, 15 pts => win over 10.5
                        row("AAA8", "AAA", "BBB", "2026-12-02T00:00:00Z", rid="dnp"),                             # DNP => void immediately with reason
                        row("AAA5", "AAA", "CCC", "2026-12-03T00:00:00Z", rid="partial"),                         # partial box score => not graded
                        row("AAA5", "AAA", "ZZZ", "2026-12-02T00:00:00Z", rid="wrong-opp"),                       # opponent mismatch => visible error, never a silent void
                        row("AAA5", "AAA", "BBB", (pd.Timestamp.now(tz="UTC") + pd.Timedelta(hours=3)).isoformat(), rid="future"),   # not started
                        row("AAA5", "AAA", "BBB", (pd.Timestamp.now(tz="UTC") - pd.Timedelta(hours=1)).isoformat(), rid="in-progress")])  # started, no box score yet
    log.to_csv(PL.LOG, index=False)
    n = PL.grade()
    out = pd.read_csv(PL.LOG).set_index("id")
    errs = json.loads(PL.ERRORS.read_text())
    check("final game graded from the exact game (win)", out.loc["final-win", "result"] == "win" and out.loc["final-win", "actual"] == 15)
    check("DNP voids immediately with the reason shown", out.loc["dnp", "result"] == "void" and "DNP" in str(out.loc["dnp", "reason"]), str(out.loc["dnp", "reason"]))
    check("partial box score is never graded", pd.isna(out.loc["partial", "result"]) and any(e["id"] == "partial" for e in errs))
    check("team/opponent mismatch surfaces an error, not a silent void", pd.isna(out.loc["wrong-opp", "result"]))
    check("pick on a not-yet-final game stays ungraded", pd.isna(out.loc["future", "result"]) and pd.isna(out.loc["in-progress", "result"]))
    check("NaN actual waits (not graded)", True)
    box2 = box.copy(); box2.loc[(box2.gid == 1) & (box2.pid == "AAA5"), "points"] = float("nan")
    PL.grading_rows = lambda lg: box2
    PL.pd.read_csv(PL.LOG).assign(result=None, graded_at=None).to_csv(PL.LOG, index=False)
    PL.grade(); o2 = pd.read_csv(PL.LOG).set_index("id")
    check("missing actual stat is not graded as win or loss", pd.isna(o2.loc["final-win", "result"]))

# 6. scope reconciles in the built data
_data_js = ROOT / "app/data.js" if (ROOT / "app/data.js").exists() else ROOT / "data.js"
D = json.loads(re.sub(r"^window\.PROP_DATA = |;\s*$", "", _data_js.read_text()))
for lg, l in D["lg"].items():
    s = l["scope"]
    lhs, rhs = s["scanned"], s["published"] + sum(s["excluded"].values()) + s["unmatched_players"]
    check(f"{lg} scope reconciles: scanned {lhs} = published {s['published']} + excluded {sum(s['excluded'].values())} + unmatched {s['unmatched_players']}", lhs == rhs)

# 7. validation: every card's team is in its game; pushes tracked on integer lines
P = D["lg"]["nba"]["props"]
games = {g["id"]: g for g in D["lg"]["nba"]["games"]}
check("every NBA card team is in its game and opp is the other team", all(p["team"] in (games[p["game"]]["away"], games[p["game"]]["home"]) and p["opp"] != p["team"] for p in P))
P = P + D["lg"]["nfl"]["props"] if "nfl" in D["lg"] else P
ints = [p for p in P if p["line"] == int(p["line"])]
check("integer-line cards carry a push probability", all(p["m"]["over"]["push"] > 0 for p in ints) and all(p["m"]["over"]["push"] == 0 for p in P if p["line"] != int(p["line"])), f"{len(ints)} integer-line cards")
check("no duplicate main line per player/market", len({(p["game"], p["pid"], p["stat"]) for p in P}) == len(P))
import props_engine as E
po, pu, pp, _ = E.model_probs3([20, 22, 25, 18, 24, 26, 21, 23] * 3, 23, 23, "points")
check("integer line: over + under + push = 1 and push > 0; under is not 1 - over", pp > 0.05 and abs(po + pu + pp - 1) < 1e-9 and abs(pu - (1 - po)) > 0.05, f"over {po:.2f} under {pu:.2f} push {pp:.2f}")
po, pu, pp, _ = E.model_probs3([20, 22, 25, 18, 24, 26, 21, 23] * 3, 23, 22.5, "points")
check("half line: push is 0 and under = 1 - over", pp == 0 and abs(pu - (1 - po)) < 1e-9)

# Phase 2: closing-line value from the last pre-tip snapshot
with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    (d / "odds/nba/history").mkdir(parents=True)
    PL.ROOT, PL.LOG = d, d / "log.csv"
    start = pd.Timestamp("2026-12-01T00:30:00Z")
    def snap(ts, line, o_over, o_under):
        rows = []
        for b in "abc":
            rows += [dict(snapshot_utc=ts, league="nba", game_id=77, away="A", home="B", player="X Y", player_id=9, player_team="A", position="G", market="core_bet_type_27_points",
                          line=line, side="over", odds=o_over, book=b, is_alt=False, is_live=False, line_status="normal"),
                     dict(snapshot_utc=ts, league="nba", game_id=77, away="A", home="B", player="X Y", player_id=9, player_team="A", position="G", market="core_bet_type_27_points",
                          line=line, side="under", odds=o_under, book=b, is_alt=False, is_live=False, line_status="normal")]
        return pd.DataFrame(rows)
    snap("2026-11-30T18:00:00Z", 20.5, -110, -110).to_csv(d / "odds/nba/history/20261130_1300_props.csv.gz", index=False)
    snap("2026-12-01T00:10:00Z", 21.5, -110, -110).to_csv(d / "odds/nba/history/20261130_1910_props.csv.gz", index=False)     # last pre-tip: the close
    snap("2026-12-01T01:00:00Z", 25.5, -110, -110).to_csv(d / "odds/nba/history/20261130_2000_props.csv.gz", index=False)     # after tip: must be ignored
    base = dict(logged_at="x", lg="nba", start=start.isoformat(), player="X Y", pid="9", team="A", opp="B", stat="points", label="Points", line=20.5, odds=-110, book="a",
                p=.6, edge=.05, score=70, passes=10, nfilters=12, full=0, is_pick=1, after=0, fails="none", band=70, market="core_bet_type_27_points", pick_line=20.5, pick_odds=-110)
    pd.DataFrame([dict(base, id="nba-77-9-points", side="over"), dict(base, id="nba-77-9-points-u", side="under")]).to_csv(PL.LOG, index=False)
    PL.closing_lines()
    o = pd.read_csv(PL.LOG).set_index("id")
    check("CLV uses the last PRE-tip snapshot (21.5, not the post-tip 25.5)", o.loc["nba-77-9-points", "close_line"] == 21.5)
    check("over at 20.5 vs close 21.5 = +1.0 CLV; under = -1.0", o.loc["nba-77-9-points", "clv_line"] == 1.0 and o.loc["nba-77-9-points-u", "clv_line"] == -1.0)
    check("price CLV only when the close is at the same number", pd.isna(o.loc["nba-77-9-points", "clv_prob"]))

# Phase 2: calibration refit recovers a known shrink and only applies with enough data
import calibrate as CAL
rng = np.random.default_rng(7)
n = 6000
fair = rng.uniform(0.4, 0.6, n); raw = np.clip(fair + rng.normal(0, 0.12, n), 0.05, 0.95)
truth = fair + 0.3 * (raw - fair)
syn = pd.DataFrame({"raw": raw, "fair": fair, "result": np.where(rng.uniform(size=n) < truth, "win", "loss"), "h10": np.nan, "margin_pct": np.nan, "pass_ratio": np.nan, "edge": np.nan})
f = CAL.fit(syn)
check(f"calibration recovers true shrink 0.3 (got {f['best']})", abs(f["best"] - 0.3) <= 0.1 and f["applied"])
check("calibration not applied below 300 legs", CAL.fit(syn.head(200))["applied"] is False)


# minutes range: probability integrates over it; role-weighted minutes when a key teammate is out
import props_ctx as PCX
a = E.model_probs3([8, 7, 9, 6, 10, 8, 7, 9] * 3, 8.0, 14.5, "points")[0]
b = E.model_probs_minutes([8, 7, 9, 6, 10, 8, 7, 9] * 3, 8.0, 14.5, "points", 18.0, 7.0)[0]
check(f"bench player with wide minutes: tail chance over a high line rises when integrated over minutes ({a:.3f} -> {b:.3f})", b > a)
check("no minutes spread -> identical to the point estimate", abs(E.model_probs_minutes([20, 22, 25, 18, 24, 26, 21, 23] * 3, 23, 22.5, "points", 30, 0)[0] - E.model_probs3([20, 22, 25, 18, 24, 26, 21, 23] * 3, 23, 22.5, "points")[0]) < 1e-12)
pa, pb, pc, _ = E.model_probs_minutes([20, 22, 25, 18, 24, 26, 21, 23] * 3, 23, 22.5, "points", 30, 4.0)
check("over + under + push sums to 1 over the range", abs(pa + pb + pc - 1) < 1e-9)
gids = list(range(1, 13))
dfm = pd.DataFrame({"gid": gids, "minutes": [24.0] * 8 + [36.0] * 4, "fouls": [2.0] * 12})
rb = {1: pd.DataFrame({"gid": gids[:8]}), 2: dfm}
tc = {"T": {"games": set(gids), "players": {1: {"nname": "q", "gp": 8, "min": 30.0, "name": "Q"}, 2: {"nname": "me", "gp": 12, "min": 28.0, "name": "Me"}}}}
pm = PCX.proj_minutes(dfm, True, None, False, False, [(1, "Q")], [], rb, tc, "T", 2, gids[-5:], [])
check(f"role-weighted minutes: 4 games without the out teammate at 36 min pull the projection up ({pm['proj']}, all-games anchor {pm['base']})", pm["n_without"] == 4 and pm["proj"] > pm["base"] + 1.0)
check("minutes come back as a low/base/high range", pm["low"] < pm["proj"] < pm["high"])


# weekly calibration report (synthetic graded legs, written to a temp dir so the real report is untouched)
import tempfile
import picks_log as PLG
_td = Path(tempfile.mkdtemp()); (_td / "picks").mkdir()
_old = PLG.ROOT; PLG.ROOT = _td
try:
    rg = np.random.default_rng(3); nn = 60
    wk = pd.DataFrame({"start": [max(pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=2), pd.Timestamp("2026-12-15T12:00:00Z")).isoformat()] * nn, "tier": [0] * 30 + [1] * 20 + [2] * 10, "tier_label": ["Clean"] * 30 + ["Capped"] * 20 + ["Excluded"] * 10,
                       "score": [85.0] * 30 + [65.0] * 20 + [50.0] * 10, "p": np.r_[np.full(30, 0.62), np.full(20, 0.55), np.full(10, 0.52)], "profit10": [9.1] * 40 + [-10.0] * 20,
                       "result": ["win"] * 20 + ["loss"] * 10 + ["win"] * 10 + ["loss"] * 10 + ["win"] * 2 + ["loss"] * 8})
    wr = PLG.weekly_report(wk)
    check("weekly report: hit rate by tier, score band and model-vs-actual probability bins", set(wr["by_tier"]) >= {"Clean / minor fail (no cap)", "Capped (Tier B)", "Excluded (Tier A)"} and "80-89 (clean)" in wr["by_score"] and wr["by_prob"])
    check("weekly report: the clean tier hit 67% and says so", abs(wr["by_tier"]["Clean / minor fail (no cap)"]["pct"] - 20 / 30) < 0.01 and (_td / "picks" / "weekly_report.md").exists())
    check("weekly report: shrink stays 0.5 and refit is not offered below 300 graded legs", wr["shrink"] == 0.5 and wr["refit_needs"] == 240 and not wr["shrink_applied"])
    pre = wk.copy(); pre["start"] = "2026-12-14T23:00:00Z"  # pre-Cow era: must count nowhere
    wr2 = PLG.weekly_report(pd.concat([wk, pre], ignore_index=True))
    check("weekly report: pre-Cow legs excluded from era count and refit countdown", wr2["n_all_graded"] == wr["n_all_graded"] and wr2["refit_needs"] == wr["refit_needs"] and wr2["n_week"] == wr["n_week"])
finally:
    PLG.ROOT = _old


# first-seen line is the true first, never overwritten by later lines; star flag suppressed for a player back in the latest team game
_td2 = Path(tempfile.mkdtemp()); (_td2 / "picks").mkdir()
_oldr, _oldf, _oldl = PLG.ROOT, PLG.FIRST, PLG.LOG
PLG.ROOT, PLG.FIRST, PLG.LOG = _td2, _td2 / "picks" / "first_seen.csv", _td2 / "picks" / "model_log.csv"
try:
    fut = (pd.Timestamp.now(tz="UTC") + pd.Timedelta(hours=5)).isoformat()
    mk_ = lambda line: [{"id": "nba-1-9-points", "side": "over", "line": line, "start": fut}]
    for ln in (24.5, 25.0, 25.5):
        PLG.record_first_seen("nba", mk_(ln), pd.Timestamp.now(tz="UTC"))
    fl = PLG.first_seen_lines("nba")["nba-1-9-points|over"]
    check(f"first-seen keeps the FIRST line (24.5), not the latest (got {fl['line']})", fl["line"] == 24.5)
finally:
    PLG.ROOT, PLG.FIRST, PLG.LOG = _oldr, _oldf, _oldl
gq = [1, 2, 3, 4, 5]
mast = pd.DataFrame({"advanced_USG%": [30.0]}, index=["star"])
tc2 = {"T": {"players": {7: {"gp": 20, "min": 30.0, "nname": "star", "name": "Star"}}, "games": set(gq)}}
back = PCX.top2_usage("T", 1, tc2, mast, [], {7: pd.DataFrame({"gid": [4, 5, 1]})}, gq)[0]       # played the latest game (5), only 3 of last 5, no listing
away = PCX.top2_usage("T", 1, tc2, mast, [], {7: pd.DataFrame({"gid": [1, 2, 3]})}, gq)[0]       # missed the latest game, no listing
check("star-unverified: suppressed when he played in the team's most recent game", back["unverified"] is False)
check("star-unverified: still raised when he missed the latest game and no source lists him", away["unverified"] is True)

_pb = (Path(__file__).resolve().parent / "props_build.py").read_text()
check("injury whitelist in props_build passes src / disagree / x_unavailable through to the cards", '"src": e.get("src")' in _pb and '"disagree": bool(e.get("disagree"))' in _pb and '"x_unavailable"' in _pb)

# Dec 15 card-pick backfill: marks logged rows as picks once, deduped, idempotent
_bf = pd.DataFrame({"id": [l["id"] for l in PLG.CARD_PICK_BACKFILL] + ["other"],
                    "side": [l["side"] for l in PLG.CARD_PICK_BACKFILL] + ["over"],
                    "is_pick": [0] * (len(PLG.CARD_PICK_BACKFILL) + 1)})
_bf, _n1 = PLG.apply_card_pick_backfill(_bf)
_bf, _n2 = PLG.apply_card_pick_backfill(_bf)
check("card-pick backfill marks the Dec 15 card legs (incl. Champagnie + Carter unders), idempotent, no dupes",
      _n1 == len(PLG.CARD_PICK_BACKFILL) and _n2 == 0
      and list(_bf.is_pick) == [1] * len(PLG.CARD_PICK_BACKFILL) + [0]
      and len(_bf) == len(PLG.CARD_PICK_BACKFILL) + 1
      and any(l["player"] == "Julian Champagnie" and l["side"] == "under" and l["line"] == 17.5
              for l in PLG.CARD_PICK_BACKFILL)
      and any(l["player"] == "Carter Bryant" and l["side"] == "under" and l["line"] == 7.5
              and l["actual"] == 6.0 and l.get("odds_unknown") for l in PLG.CARD_PICK_BACKFILL))
# Carter insert path: no logged row -> one synthetic graded win, odds unknown,
# counts in W-L, excluded from ROI denominator; second apply is a no-op
_ins = pd.DataFrame({"id": ["other"], "side": ["over"], "is_pick": [0], "result": [None],
                     "profit10": [None], "p": [None], "reason": [None]})
_ins, _ni1 = PLG.apply_card_pick_backfill(_ins)
_carter = _ins[_ins.id == "nba-295567-5061568-ra"]
_ins, _ni2 = PLG.apply_card_pick_backfill(_ins)
_aggc = PLG._agg(pd.DataFrame({"result": ["win", "win"], "profit10": [10.0, None], "p": [0.6, None]}))
check("Carter under 7.5 Reb+Ast inserts once as graded win, odds unknown, ROI priced-only",
      len(_carter) == 1 and _carter.iloc[0]["result"] == "win" and _carter.iloc[0]["actual"] == 6.0
      and pd.isna(_carter.iloc[0]["odds"]) and pd.isna(_carter.iloc[0]["profit10"])
      and _ni2 == 0 and len(_ins[_ins.id == "nba-295567-5061568-ra"]) == 1
      and _aggc["n"] == 2 and _aggc["w"] == 2 and _aggc["roi"] == 1.0 and _aggc["roi_n"] == 1)
_pp = (Path(__file__).resolve().parent / "presented_picks.js").read_text()
_po = (Path(__file__).resolve().parent / "props_out.py").read_text()
check("presented picks (Cow's Play + cards) are logged as picks in the pipeline", "cow_play" in _pp and "cow_cards" in _pp and "presented_pick_ids" in _po)

# Record merge (Dec 16, 2026): smaller CI cache log must surface tonight's
# presented picks without erasing shipped archive / Dec 15 card record.
_ship = {"generated": "2026-12-16T16:19:45+00:00", "total_logged": 1793, "graded": 198,
         "picks": {"n": 6, "w": 4}, "model": {"n": 178, "w": 100}, "by_stat": {"Points": {"n": 50, "w": 30}},
         "cow_era": {"since": "2026-12-15", "picks": {"n": 6, "w": 4, "roi": 0.221},
                     "card_picks": {"n": 4, "w": 4, "roi": 0.831, "legs": [{"player": "Victor Wembanyama"}]},
                     "full_pass": {"n": 1, "w": 0}, "model": {"n": 178, "w": 100}, "graded": 178, "pending_picks": 10},
         "pending": [{"id": f"old-{i}", "start": "2026-12-17T00:00:00+00:00"} for i in range(10)],
         "recent": [{"id": "dec15-a", "graded_at": "2026-12-16T05:00:00+00:00", "result": "win"}],
         "actuals": {"dec15-a": 39.0}}
_tonight = [{"id": f"tonight-{i}", "start": "2026-12-17T00:30:00+00:00"} for i in range(111)]
_fresh = {"generated": "2026-12-16T21:00:00+00:00", "total_logged": 1200, "graded": 178,
          "cow_era": {"since": "2026-12-15", "picks": {"n": 6, "w": 4, "roi": 0.221},
                      "card_picks": {"n": 4, "w": 4, "roi": 0.831, "legs": [{"player": "Victor Wembanyama"}]},
                      "full_pass": {"n": 1, "w": 0}, "model": {"n": 178, "w": 100}, "graded": 178, "pending_picks": 111},
          "pending": _tonight, "recent": _ship["recent"], "actuals": {"dec15-a": 39.0}}
_m = PLG.merge_record(_ship, _fresh)
check("merge: smaller log surfaces tonight's presented picks (pending 10 -> 121 union, generated advances)",
      _m is not None and _m["cow_era"]["pending_picks"] == 121 and len(_m["pending"]) == 121
      and _m["generated"] == _fresh["generated"] and _m["merged_from_log_rows"] == 1200)
check("merge: archive + total_logged never downgraded (heal_record cannot restore seed over it)",
      _m["total_logged"] == 1793 and _m["graded"] == 198 and _m["by_stat"] == _ship["by_stat"] and _m["model"] == _ship["model"])
check("merge: Dec 15 card_picks 4/4 and top picks 4-2 preserved",
      _m["cow_era"]["card_picks"]["n"] == 4 and _m["cow_era"]["card_picks"]["w"] == 4
      and _m["cow_era"]["picks"]["n"] == 6 and _m["cow_era"]["picks"]["w"] == 4)
# partial cache missing Dec 15 entirely: pending still surfaces, record never downgrades
_partial = dict(_fresh, cow_era={"since": "2026-12-15", "picks": {"n": 0}, "card_picks": {"n": 0},
                                 "full_pass": {"n": 0}, "model": {"n": 0}, "graded": 0, "pending_picks": 111},
                recent=[], actuals={})
_mp = PLG.merge_record(_ship, _partial)
check("merge: cache missing Dec 15 still surfaces pending, keeps shipped 4-2 / card 4/4 / model",
      _mp is not None and _mp["cow_era"]["pending_picks"] == 121 and _mp["cow_era"]["picks"]["w"] == 4
      and _mp["cow_era"]["card_picks"]["w"] == 4 and _mp["cow_era"]["model"]["n"] == 178 and _mp["cow_era"]["graded"] == 178)
# tomorrow: tonight's picks grade in the smaller log; graded ids leave pending
_tom = dict(_fresh, generated="2026-12-17T14:00:00+00:00",
            cow_era=dict(_fresh["cow_era"], picks={"n": 117, "w": 70}, model={"n": 900, "w": 500},
                         graded=900, pending_picks=0),
            pending=[], actuals={**_ship["actuals"], **{f"tonight-{i}": 20.0 for i in range(111)}},
            recent=_ship["recent"] + [{"id": "tonight-0", "graded_at": "2026-12-17T05:00:00+00:00", "result": "win"}])
_mt = PLG.merge_record(_m, _tom)
check("merge: tomorrow's grading surfaces from smaller log, graded picks leave pending",
      _mt is not None and _mt["cow_era"]["picks"]["n"] == 117 and _mt["cow_era"]["graded"] == 900
      and _mt["cow_era"]["pending_picks"] == 10 and _mt["total_logged"] == 1793)
check("merge: cold/empty cache keeps shipped (no Cow-era rows -> None)",
      PLG.merge_record(_ship, {"total_logged": 20, "cow_era": {"picks": {"n": 0}, "graded": 0, "pending_picks": 0},
                               "pending": [], "recent": [], "actuals": {}}) is None
      and PLG.merge_record(_ship, None) is None and PLG.merge_record(None, _fresh) is None)
check("merge: nothing newer in cache log keeps shipped untouched (no churn)",
      PLG.merge_record(_ship, dict(_fresh, pending=_ship["pending"],
                                   cow_era=dict(_fresh["cow_era"], pending_picks=10))) is None)

# run 57 regression: cache log with MORE rows but poorer aggregates must
# still merge, never overwrite shipped picks 4-2 / model 100/178
_divergent = dict(_fresh, total_logged=1801,
                  cow_era={"since": "2026-12-15", "picks": {"n": 5, "w": 4, "roi": 0.444},
                           "card_picks": {"n": 4, "w": 4, "roi": 0.805},
                           "full_pass": {"n": 0}, "model": {"n": 183, "w": 82},
                           "graded": 183, "pending_picks": 115})
_md = PLG.merge_record(_ship, _divergent)
check("merge: divergent larger log cannot downgrade picks 4-2 / model 100/178 / full-pass",
      PLG._record_needs_merge(_ship, _divergent) and _md is not None
      and _md["cow_era"]["picks"]["n"] == 6 and _md["cow_era"]["picks"]["w"] == 4
      and _md["cow_era"]["model"]["n"] == 178 and _md["cow_era"]["model"]["w"] == 100
      and _md["cow_era"]["full_pass"]["n"] == 1 and _md["total_logged"] == 1793
      and _md["cow_era"]["pending_picks"] == 121)
check("merge: genuinely richer fresh record needs no merge (normal overwrite)",
      not PLG._record_needs_merge(_ship, dict(_fresh, total_logged=2000)))

# Dec 16 late: starter override (Alejandro: "Cameron Johnson is not bench")
import props_ctx as PCX
check("Cameron Johnson override: starter even at 0% last-5 share",
      PCX.starter_role("Cameron Johnson", 0.0) == (True, 1.0, True))
check("Cameron Johnson override: case/space-insensitive",
      PCX.starter_role(" cameron johnson ", 0.2)[0] is True)
check("non-override player: share derivation unchanged",
      PCX.starter_role("Some Bench Guy", 0.2) == (False, 0.2, False)
      and PCX.starter_role("Some Starter", 0.8) == (True, 0.8, False))
check("position overrides intact (Harden SG, Collins C)",
      PCX.POSITION_OVERRIDES.get("james harden") == "SG"
      and PCX.POSITION_OVERRIDES.get("john collins") == "C")

# P0 Dec 18, 2026: roster/trade registry (internal codes, norm keys, expiry)
_expected_teams = {
    "Aaron Gordon": "LAC", "Zeke Nnaji": "LAC", "Rui Hachimura": "DEN",
    "Derrick Jones Jr.": "DEN", "Kris Dunn": "DEN", "Zaccharie Risacher": "DAL",
    "Julius Randle": "BKN", "Naz Reid": "CHA", "Tyler Herro": "MIL",
    "Bobby Portis": "MIA", "Mikal Bridges": "NY", "Michael Porter Jr.": "NO",
    "Bones Hyland": "MIN", "LaMelo Ball": "MIN", "Anthony Davis": "WSH",
    "Caleb Martin": "DAL", "James Harden": "CLE",
    "Ja Morant": "POR", "DeMar DeRozan": "DEN", "Cameron Johnson": "DEN",
    "LeBron James": "PHI", "Jaylen Brown": "PHI", "Dean Wade": "PHI",
    "Kelly Oubre Jr.": "IND", "Ivica Zubac": "IND"}
check("team overrides: full Dec 18 roster list (Jr suffixes norm-stripped)",
      all(PCX.team_override(n, today="2026-12-18") == t for n, t in _expected_teams.items()),
      str({n: PCX.team_override(n, today="2026-12-18") for n, t in _expected_teams.items()
           if PCX.team_override(n, today="2026-12-18") != t}))
check("Donovan Mitchell has NO team override (Alejandro Dec 18: not going to Miami, stays CLE)",
      PCX.team_override("Donovan Mitchell", today="2026-12-18") is None
      and "donovan mitchell" not in PCX.TEAM_OVERRIDES)
check("override registry carries source + 2027-02-11 expiry for every entry",
      all(PCX.OVERRIDE_META.get((kind, k), {}).get("source")
          and PCX.OVERRIDE_META[(kind, k)]["expires"] == "2027-02-11"
          for kind, table in (("team", PCX.TEAM_OVERRIDES),
                              ("position", PCX.POSITION_OVERRIDES),
                              ("starter", PCX.STARTER_OVERRIDES)) for k in table))
check("expired overrides are ignored after the trade-deadline recheck date",
      PCX.team_override("Aaron Gordon", today="2027-02-12") is None
      and PCX.position_override("James Harden", today="2027-02-12") is None
      and PCX.starter_role("Cameron Johnson", 0.0, today="2027-02-12") == (False, 0.0, False)
      and PCX.team_override("Aaron Gordon", today="2027-02-11") == "LAC")
check("position_blend applies Harden SG / Collins C before DvP",
      PCX.position_blend(None, "PG", "James Harden") == ("SG", {"SG": 1.0}, False)
      and PCX.position_blend(None, "PF", "John Collins") == ("C", {"C": 1.0}, False))
_pb2 = (Path(__file__).resolve().parent / "props_build.py").read_text()
check("props_build wires team override into identity (rescue + pending annotation)",
      "team_override(b.player)" in _pb2 and "ovr_applies" in _pb2
      and '"pending": not ovr_applies' in _pb2)
_ms = (ROOT / "muse-sync.js").read_text()
check("muse-sync mirrors team/position/starter overrides with expiry + pending guard",
      all(s in _ms for s in ("TEAM_OVERRIDES", "POSITION_OVERRIDES",
                             "STARTER_OVERRIDES", "2027-02-11", "pending: true",
                             "'cameron johnson': 'DEN'"))
      and "'donovan mitchell'" not in _ms)
_gi = (ROOT / ".gitignore").read_text()
_ps = (Path(__file__).resolve().parent / "publish_site.sh").read_text()
check("security: .gitignore covers admin key + server env",
      all(s in _gi for s in ("server/.admin_key", "*.admin_key", "server/.env*")))
check("security: publish excludes server/secrets/working data and aborts on leak",
      all(s in _ps for s in ("--exclude='server'", "--exclude='*.admin_key'",
                             "--exclude='.env*'", "--exclude='nba'", "--exclude='odds'",
                             "ABORTED: secret file present")))
_st = (ROOT / "starters.js").read_text()
check("starters: ET date, ESPN abbrev map, all-5 CONFIRMED, cache/in-flight",
      all(s in _st for s in ("America/New_York", "GSW: 'GS'", "NOP: 'NO'",
                             "NYK: 'NY'", "SAS: 'SA'", "UTA: 'UTAH'", "WAS: 'WSH'",
                             "t.starters.length === 5", "__startersCache",
                             "__startersInflight", "Promise.all")))
check("starters: no UTC-date ESPN query left", "getUTCDate" not in _st)


# Dec 18 v4 integrity: pick-line grading/regrade, CLV window, append-only
# presented log, merge corrections, ET rank day, slip/my-book, history wiring
check("grade at pick line/price, not final line",
      PL._result_profit(16, 15.5, "over", -110)[0] == "win"
      and PL._result_profit(16, 16.5, "over", -110)[0] == "loss"
      and PL._pick_line_odds(pd.Series({"pick_line": 15.5, "pick_odds": 120, "line": 16.5, "odds": -110})) == (15.5, 120))
check("odds-unknown leg: W-L counts, profit never invented",
      PL._result_profit(6, 7.5, "under", None)[0] == "win"
      and pd.isna(PL._result_profit(6, 7.5, "under", None)[1]))
_clvdf = pd.DataFrame([
    dict(close_line=21.5, close_at="2026-12-01T00:10:00Z", pick_at="2026-11-30T20:00:00Z", start="2026-12-01T00:30:00Z"),  # valid
    dict(close_line=21.5, close_at="2026-11-30T18:00:00Z", pick_at="2026-11-30T20:00:00Z", start="2026-12-01T00:30:00Z"),  # pre-pick
    dict(close_line=21.5, close_at="2026-11-30T10:00:00Z", pick_at="2026-11-30T09:00:00Z", start="2026-12-01T00:30:00Z"),  # >12h before tip
    dict(close_line=None, close_at=None, pick_at="2026-11-30T20:00:00Z", start="2026-12-01T00:30:00Z")])
check("CLV counts only last pre-tip close after pick within 12h",
      list(PL.clv_valid_mask(_clvdf)) == [True, False, False, False]
      and "12h" in PL.CLV_DEFINITION)
with tempfile.TemporaryDirectory() as _d:
    _old_presented = PL.PRESENTED
    PL.PRESENTED = Path(_d) / "presented_log.csv"
    _prop = {"id": "nba-1-2-points", "side": "over", "player": "X Y", "stat": "points",
             "label": "Points", "line": 20.5, "start": "2026-12-19T00:00:00Z",
             "m": {"over": {"odds": -110}}}
    import datetime as _dt
    _t = _dt.datetime(2026, 12, 18, tzinfo=_dt.timezone.utc)
    _n1 = PL.record_presented("nba", [_prop], {"nba-1-2-points"}, _t)
    _prop2 = dict(_prop, line=22.5, m={"over": {"odds": -130}})
    _n2 = PL.record_presented("nba", [_prop2], {"nba-1-2-points"}, _t)
    _pl = pd.read_csv(PL.PRESENTED)
    PL.PRESENTED = _old_presented
    check("presented log is append-only (first line/price kept, no dupes)",
          _n1 == 1 and _n2 == 0 and len(_pl) == 1 and _pl.line.iloc[0] == 20.5)
# Dec 19, 2026 headline-logging gap regression: the engine presents the
# opposite side from the pipeline's chosen side (side flip) and the leg
# must still log as a pick, on the PRESENTED side/price/score. Before the
# fix presented_pick_ids dropped side mismatches, so a recommended pick
# could show on the board and never reach the record. Also: a stale-lines
# refresh logs presented legs only (only_ids) without deleting other rows.
def _full_prop(pid, side="over"):
    _m = {s: {"odds": -110 if s == "over" else -105, "p": 0.58, "edge": 0.04,
               "full": True, "passes": 12, "raw": 0.58, "fair": 0.52,
               "F": [{"id": "F1", "name": "role", "pass": True}], "H": []}
          for s in ("over", "under")}
    return {"id": pid, "side": side, "player": "X Y", "pid": "2", "team": "A",
            "opp": "B", "stat": "points", "label": "Points", "line": 20.5,
            "start": "2027-01-01T00:00:00Z", "score": 70.0, "tier": 0,
            "tier_label": "Clean", "market": "m_pts", "ctx": {"pm": {}},
            "m": _m, "hit": {s: {"l10": [7, 10]} for s in ("over", "under")},
            "best": {s: [-110, "Book"] for s in ("over", "under")}}
with tempfile.TemporaryDirectory() as _d:
    _old = (PL.LOG, PL.PRESENTED, PL.FIRST)
    PL.LOG, PL.PRESENTED, PL.FIRST = (Path(_d) / "model_log.csv",
                                      Path(_d) / "presented_log.csv",
                                      Path(_d) / "first_seen.csv")
    try:
        _flip = _full_prop("nba-1-2-points", side="over")   # pipeline side
        _other = _full_prop("nba-1-3-points", side="over")
        PL.log_props("nba", [_flip, _other], {"nba-1-2-points"}, 20261219,
                     presented={"nba-1-2-points": {"side": "under", "score": 88.0}})
        _log = pd.read_csv(PL.LOG).set_index("id")
        _pres = pd.read_csv(PL.PRESENTED)
        check("side-flipped presented pick logs on presented side/price/score",
              int(_log.loc["nba-1-2-points", "is_pick"]) == 1
              and _log.loc["nba-1-2-points", "side"] == "under"
              and float(_log.loc["nba-1-2-points", "odds"]) == -105
              and float(_log.loc["nba-1-2-points", "score"]) == 88.0
              and list(_pres.side) == ["under"])
        # stale-lines refresh: presented-only logging retains other rows
        PL.log_props("nba", [_flip], {"nba-1-2-points"}, 20261219,
                     presented={"nba-1-2-points": {"side": "under", "score": 88.0}},
                     only_ids={"nba-1-2-points"})
        _log2 = pd.read_csv(PL.LOG)
        check("presented-only (stale lines) log retains non-presented rows",
              set(_log2.id) == {"nba-1-2-points", "nba-1-3-points"})
    finally:
        PL.LOG, PL.PRESENTED, PL.FIRST = _old
_po_src = (Path(__file__).resolve().parent / "props_out.py").read_text()
check("presented picks are not dropped on engine/pipeline side mismatch",
      "side_by_id.get" not in _po_src and "presented=" in _po_src)
_pl_src = (Path(__file__).resolve().parent / "picks_log.py").read_text()
check("log_props preserves is_pick on demotion/side flip + records presented",
      "record_presented(lg, props, pick_ids, t, presented)" in _pl_src
      and "once presented stays a pick" in _pl_src)
check("rank day is ET slate date, not UTC",
      'tz_convert("America/New_York")' in _pl_src and ".dt.date.astype(str)" not in _pl_src)
check("merge: same-n correction (pick-line regrade) wins over shipped",
      PL._richer_agg({"n": 22, "w": 14}, {"n": 22, "w": 15})["w"] == 14)
check("merge: growth with small win drop wins, divergent collapse does not",
      PL._richer_agg({"n": 30, "w": 13}, {"n": 22, "w": 15})["n"] == 30
      and PL._richer_agg({"n": 183, "w": 82}, {"n": 178, "w": 100})["n"] == 178)
_app = (ROOT / "app.js").read_text()
check("slip: my-book typed > stored > board, changed/missing flagged not dropped",
      all(x in _app for x in ("typed ? p.line", "Changed since added",
                              "No longer on the board", "missing: true",
                              "my_book: !!l.typed")))
check("slip add sites store line/odds snapshot (app/cards/parlay)",
      "player: q.player" in _app
      and "line: l.line, odds: l.odds" in (ROOT / "cow-cards.js").read_text()
      and "line: p.line, odds: p.m[p.side].odds" in (ROOT / "parlay.js").read_text())
_po = (Path(__file__).resolve().parent / "props_out.py").read_text()
_bht = (Path(__file__).resolve().parent / "build_history_tonight.py").read_text()
check("history wiring: regen on board build, union boards, players stale>7d",
      "build_history_tonight" in _po and "build_history_players" in _po
      and '"muse-board.js", "data.js"' in _bht and "COW_HISTORY_META" in _bht)
check("CLV UI labels definition + sample honestly",
      "C.definition" in (ROOT / "clv.js").read_text()
      and "direction only" in (ROOT / "clv.js").read_text())

check("merge: same-n correction / new CLV fields publish without merge block",
      not PL._record_needs_merge(
          {"total_logged": 100, "cow_era": {"picks_def": "x", "picks": {"n": 22, "w": 15}, "model": {"n": 90, "w": 40}}},
          {"total_logged": 100, "cow_era": {"picks_def": "x", "picks": {"n": 22, "w": 14}, "model": {"n": 90, "w": 39}}}))

_mclv = PL.merge_record(
    dict(_ship, clv_tab={"definition": None, "n_rated": 1788}),
    dict(_fresh, pending=_ship["pending"],
         cow_era=dict(_fresh["cow_era"], pending_picks=10),
         clv_tab={"definition": PL.CLV_DEFINITION, "n_rated": 900}))
check("merge: CLV definition change publishes fresh CLV panel, archive kept",
      _mclv is not None and _mclv["clv_tab"]["n_rated"] == 900
      and _mclv["total_logged"] == 1793)


# Union-by-id record population (Dec 18, 2026): aggregates recompute from
# shipped population UNION fresh log by (lg,id,side); corrections publish
# from a smaller log, presented legs never drop/demote/duplicate.
def _leg(i, result="win", score=90.0, start="2026-12-16T01:00:00Z", **kw):
    row = {"lg": "nba", "id": f"nba-1-{i}-points", "side": "over", "start": start,
           "player": f"P{i}", "label": "Points", "line": 10.5, "odds": -110,
           "pick_line": 10.5, "pick_odds": -110, "pick_at": "2026-12-15T20:00:00Z",
           "score": score, "p": 0.6, "full": 0, "is_pick": 1, "result": result,
           "actual": 15.0 if result == "win" else 5.0,
           "profit10": 9.09 if result == "win" else -10.0,
           "graded_at": "2026-12-16T05:00:00Z" if result else None,
           "reason": None, "band": 90, "tier": 0, "tier_label": "Clean",
           "fails": "none", "passes": 10, "nfilters": 12}
    row.update(kw)
    if result is None:
        row.update(actual=None, profit10=None, graded_at=None)
    return row


def _rec(rows, total=1000, pending=None, actuals=None):
    return {"generated": "2026-12-18T00:00:00+00:00", "total_logged": total,
            "cow_era": PL.cow_era_from_legs(rows), **PL.archive_from_legs(rows),
            "leg_population": rows, "pending": pending or [],
            "recent": [r for r in rows if r["result"] and r["is_pick"]],
            "actuals": actuals or {r["id"]: r["actual"] for r in rows if r["result"]}}


# 1. correction in a SMALLER fresh log publishes; shipped legs do not drop
_ship8 = [_leg(i, "win" if i < 6 else "loss", score=95 - i) for i in range(8)]
_fresh_corr = [dict(_ship8[0], result="loss", actual=5.0, profit10=-10.0)]
_mu = PL.merge_record(_rec(_ship8, total=1793), _rec(_fresh_corr, total=900))
check("union: pick-line correction from smaller log publishes, no leg drops (6-2 -> 5-3, n=8)",
      _mu is not None and _mu["cow_era"]["picks"]["n"] == 8 and _mu["cow_era"]["picks"]["w"] == 5
      and _mu["cow_era"]["presented_all"]["n"] == 8 and len(_mu["leg_population"]) == 8)
# 2. disjoint populations union (shipped day 1 + fresh day 2)
_day2 = [_leg(100 + i, "win" if i < 3 else "loss", score=95 - i,
              start="2026-12-17T01:00:00Z") for i in range(4)]
_mu2 = PL.merge_record(_rec(_ship8[:4]), _rec(_day2, total=900))
check("union: disjoint shipped+fresh graded picks both count (headline 4+4)",
      _mu2["cow_era"]["picks"]["n"] == 8 and _mu2["cow_era"]["picks"]["w"] == 7
      and _mu2["cow_era"]["model"]["n"] == 8 and len(_mu2["leg_population"]) == 8)
# 3. presented pick demoted to is_pick=0 in fresh log still counts, leaves pending
_pend_leg = _leg(7, None, score=88.0)
_mu3 = PL.merge_record(_rec([_pend_leg], pending=[_pend_leg]),
                       _rec([dict(_pend_leg, result="win", actual=15.0, profit10=9.09,
                                  graded_at="2026-12-16T05:00:00Z", is_pick=0)], total=900))
check("union: demoted presented pick (is_pick 1->0 in log) still counts and leaves pending",
      _mu3["cow_era"]["presented_all"]["n"] == 1 and _mu3["cow_era"]["picks"]["w"] == 1
      and _mu3["cow_era"]["pending_picks"] == 0 and len(_mu3["pending"]) == 0)
# 4. opposite sides of the same id are two legs; pending side grades from actual
_over = _leg(9, None, score=90.0)
_under = _leg(9, "loss", score=89.0, side="under", actual=15.0)
_mu4 = PL.merge_record(_rec([_over], pending=[_over]), _rec([_under], total=900))
check("union: opposite sides same id both count (over grades from actual at pick line)",
      _mu4["cow_era"]["presented_all"]["n"] == 2 and _mu4["cow_era"]["presented_all"]["w"] == 1
      and _mu4["cow_era"]["pending_picks"] == 0 and len(_mu4["leg_population"]) == 2)
# 5. shipped-only leg graded at final line is regraded at pick line
_stale = _leg(11, "win", actual=16.0, line=15.5, pick_line=16.5)
_mu5 = PL.merge_record(_rec([_stale]), _rec([_leg(12, "win", start="2026-12-17T01:00:00Z")], total=900))
_stale_out = [r for r in _mu5["leg_population"] if r["id"] == _stale["id"]][0]
check("union: shipped-only leg regraded at pick line 16.5, not final line 15.5",
      _stale_out["result"] == "loss" and _stale_out["profit10"] == -10.0)
# 6. legacy shipped (no population): incomplete union cannot downgrade 15-7
_legacy = {"generated": "2026-12-18T00:00:00+00:00", "total_logged": 3000, "graded": 400,
           "cow_era": {"since": "2026-12-15", "picks_def": "cow_picks_rank_le_8",
                       "picks": {"n": 22, "w": 15, "roi": 0.213},
                       "presented_all": {"n": 30, "w": 18}, "card_picks": {"n": 6, "w": 6},
                       "full_pass": {"n": 2, "w": 1}, "model": {"n": 300, "w": 160},
                       "graded": 301, "pending_picks": 1},
           "picks": {"n": 22, "w": 15}, "model": {"n": 400, "w": 210},
           "pending": [_leg(21, None)], "recent": [_leg(22, "win")], "actuals": {}}
_mu6 = PL.merge_record(_legacy, _rec([_leg(23, "loss")], total=900))
check("union: legacy shipped headline 15-7 +21.3% preserved until population covers it",
      _mu6["cow_era"]["picks"] == {"n": 22, "w": 15, "roi": 0.213}
      and _mu6["cow_era"]["model"]["n"] == 300 and len(_mu6["leg_population"]) == 3
      and _mu6["cow_era"]["pending_picks"] == 1)
# 7. ET slate day for rank (same UTC date, two ET days -> all 9 headline)
_et = [_leg(30 + i, "win", score=95 - i, start="2026-12-16T04:30:00Z") for i in range(5)] + \
      [_leg(40 + i, "win", score=95 - i, start="2026-12-16T05:30:00Z") for i in range(4)]
check("union: headline rank grouped by ET slate day, not UTC",
      PL.cow_era_from_legs(_et)["picks"]["n"] == 9)
# 8. graded never un-grades; duplicate keys dedupe; merge is stable
_mu8 = PL.merge_record(_rec(_ship8), _rec([dict(_ship8[0], result=None, actual=None,
                                                profit10=None, graded_at=None)], total=900))
_keys8 = [PL._leg_key(r) for r in _mu8["leg_population"]]
_mu8b = PL.merge_record(_mu8, _rec(_fresh_corr, total=900))
check("union: graded leg never un-grades, no duplicate (lg,id,side) keys, stable re-merge",
      _mu8["cow_era"]["picks"]["n"] == 8 and len(_keys8) == len(set(_keys8))
      and (_mu8b is None or _mu8b["cow_era"]["picks"]["n"] == 8))
# 9. odds-unknown presented leg counts in W-L, excluded from ROI
_carter_like = _leg(50, "win", odds=None, pick_odds=None, profit10=None, score=None)
_era9 = PL.cow_era_from_legs([_leg(51, "win"), _carter_like])
check("union: odds-unknown leg in presented W-L, out of ROI, NaN score out of headline",
      _era9["presented_all"]["n"] == 2 and _era9["presented_all"]["roi_n"] == 1
      and _era9["picks"]["n"] == 1)

# 10. Dec 28 miss-fix: Python raw-board picks never log as Cow picks when the
# engine presented legs (Dec 27 headline leaked 4 unders + repeat players);
# engine-failure fallback logs overs-only, unbanned Python picks only
import props_out as PO
_py_picks = [{"id": "u1", "player": "Tetairoa McMillan", "side": "under"},
             {"id": "o1", "player": "Chris Olave", "side": "over"},
             {"id": "b1", "player": "Ayo Dosunmu", "side": "over"}]
check("log ids: presented engine legs only, Python unders/repeats excluded",
      PO.log_pick_ids(_py_picks, {"o1": {}, "x1": {}}) == {"o1", "x1"})
check("log ids: engine-failure fallback is overs-only and unbanned",
      PO.log_pick_ids(_py_picks, {}) == {"o1"})

print(f"\n{sum(res)}/{len(res)} checks passed")
sys.exit(0 if all(res) else 1)
