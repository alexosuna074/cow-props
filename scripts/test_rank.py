"""Ranking tests: veto tiers, caps, monotonic lists, direction-aware F5/F8, H3, H5, single-source DvP. Run: python test_rank.py"""
import json
import re
import sys
from pathlib import Path

import numpy as np

import props_filters as PF
import props_rank as PR
import props_out as PO
from props_ctx import trigger
from props_engine import hit

res = []


def check(name, ok):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name)


def ctx(**kw):
    c = {"starter": True, "starter_share": 1.0, "pm": {"proj": 32.0, "l10": 32.0}, "top2": [], "soft_rank": 15, "soft_n": 30, "allowed": 20.0, "lg_allowed": 20.0, "opp": "OPP",
         "spread": 0, "total": 222.0, "lg_total": 222.0, "tot_q1": 214.0, "tot_q3": 228.0, "min_l5": 32, "tpa_l5": 5, "inj_notes": []}
    c.update(kw)
    return c


def make(player, stat, line, vals, proj, side, c, status=None, odds=-110, mins=None, game=1, pid=None):
    r = {"stat": stat, "line": line, "vals": vals, "proj": proj, "label": stat, "pos5": "G", "ctx": c, "mins": mins or [30.0] * len(vals)}
    F, H = PF.nba_filters(r, side)
    other = "under" if side == "over" else "over"
    h10 = hit(vals, line, 10, side == "over")
    m = {"p": 0.62, "raw": 0.62, "odds": odds, "ev": 1.0, "edge": 0.05, "F": F, "H": H, "passes": sum(1 for x in F + H if x["pass"] is True), "fails": sum(1 for x in F + H if x["pass"] is False),
         "warns": sum(1 for x in F + H if x.get("warn")), "full": all(x["pass"] is not False for x in F + H), "margin": {"pct": 0.2, "abs": 2, "hits": 7, "n": 10}, "trigger": trigger(vals, proj, line, stat, side)}
    p = {"id": f"t-{player}-{stat}-{side}-{line}", "player": player, "pid": pid or player, "game": game, "stat": stat, "label": stat, "side": side, "line": line, "status": status,
         "hit": {side: {"l10": h10}, other: {"l10": [0, 10]}}, "m": {side: m, other: dict(m)}}
    PO.rank_all([p])
    return p


good = [14, 15, 13, 16, 14, 15, 17, 14, 13, 15]
# 1. Sexton-type: under 1.5 threes, bench, minutes low, Luka-type 35% usage teammate out
sex = make("Sexton", "threes", 1.5, [1, 0, 1, 1, 0, 1, 1, 2, 1, 1], 1.0, "under",
           ctx(starter=False, starter_share=0.2, pm={"proj": 18.0, "l10": 19.0}, top2=[{"name": "Luka", "state": "out", "usg": 35}], min_l5=18), mins=[18.0] * 10)
fs = {f["id"]: f["pass"] for f in sex["m"]["under"]["F"] + sex["m"]["under"]["H"]}
check("Sexton under: F1 and F2 fail", fs["F1"] is False and fs["F2"] is False)
check("Sexton under: Tier A, excluded from strict ranked lists", sex["tier"] == 2 and not PR.strict_ok(sex, min_pass=0))
# 2. Barlow-type over: questionable, F2 + F6 fail
bar = make("Barlow", "points", 7.5, [5, 9, 4, 8, 6, 7, 10, 5, 6, 9], 9.0, "over", ctx(self_status="Day-To-Day", starter=False, pm={"proj": 29.0, "l10": 28.0}),
           status={"s": "Day-To-Day", "note": "Barlow (knee) is listed as probable"})
check("Barlow over: questionable with a note -> Tier A (excluded)", bar["tier"] == 2 and bar["q"] and not PR.strict_ok(bar, min_pass=0))
check("Barlow over: F2 fails", any(f["id"] == "F2" and f["pass"] is False for f in bar["m"]["over"]["F"]))
# 3. Goga-type under (F2 + H3 fail) capped below a White-type all-pass under
goga = make("Goga", "points", 7.5, [9, 9, 9, 9, 9, 6, 5, 4, 3, 3], 5.0, "under", ctx(top2=[{"name": "Teammate", "state": "out", "usg": 20}]))
white = make("White", "points", 15.5, [11, 12, 10, 13, 11, 12, 14, 10, 11, 12], 11.5, "under", ctx())
fg = {f["id"]: f["pass"] for f in goga["m"]["under"]["F"] + goga["m"]["under"]["H"]}
check("Goga under: F2 fails and H3 fails", fg["F2"] is False and fg["H3"] is False)
check(f"Goga under capped at 64 (score {goga['score']}) and White all-pass uncapped (score {white['score']})", goga["score"] <= 64 and goga["tier"] == 1 and white["tier"] == 0 and white["score"] >= 80 > goga["score"])
# 4. Randle-type over at 24.5: trigger fail until the line drops to 24
rv = [24.2] * 7 + [10, 12, 14]
r245 = make("Randle", "points", 24.5, rv, 29.0, "over", ctx())
r24 = make("Randle", "points", 24.0, rv, 29.0, "over", ctx())
check("Randle over 24.5: trigger fail -> excluded from ranked lists", r245["trig"] is False and r245["tier"] == 2 and not PR.strict_ok(r245, min_pass=0))
check("Randle over 24: trigger passes -> not vetoed for the trigger", r24["trig"] is True and not any("trigger" in w for w in r24["tier_why"]))
chk = make("Barlow2", "points", 7.5, [5, 9, 4, 8, 6, 7, 10, 5, 6, 9], 9.0, "over", ctx(self_status="Day-To-Day", starter=False, pm={"proj": 29.0, "l10": 28.0}), status={"s": "Day-To-Day", "note": "knee"})
# 4b. line moved past its trigger: demoted at once even when the miss is too big to count as a near-miss trigger fail
def moved(line, seen_line):
    q = make("Randle", "points", line, rv, 29.0, "over", ctx())
    q["seen"] = {"line": seen_line, "now": line, "at": "x"}
    PR.apply(q, q["raw"])
    return q
far = moved(27.0, 24.0)
check("line moved up past the playable number: Tier A with the move in the reason", far["tier"] == 2 and any("moved past" in w for w in far["veto"]) and far["score"] <= 59)
ok_move = moved(24.0, 23.5)
check("line moved up but still passes the trigger: not demoted", not any("moved past" in w for w in ok_move["tier_why"]))
fav = moved(23.5, 24.0)
check("line moved in the player's favor: not demoted", not any("moved past" in w for w in fav["tier_why"]))
check("include-questionable toggle: a questionable-only veto can be let through, capped under 70", PR.strict_ok(chk, min_pass=0, hide_q=False) and chk["score"] <= 69)
check("trigger toggle: a trigger-fail leg is let through only when trigger-pass-only is off", not PR.strict_ok(r245, min_pass=0) and PR.strict_ok(r245, min_pass=0, trig_only=False) and r245["score"] <= 69)
# 5. F1 fail alone caps at 69; all-pass legs score above every capped leg
f1only = make("Bench", "points", 15.5, [11, 12, 10, 13, 11, 12, 14, 10, 11, 12], 11.5, "under", ctx(starter=False, starter_share=0.2, pm={"proj": 20.0, "l10": 20.0}))
check("single F1 fail caps at 69 (Tier B)", f1only["tier"] == 1 and f1only["score"] <= 69 and white["score"] > f1only["score"])
# 6. monotonic displayed scores after correlation penalties, in strict and non-strict
pool = [make(f"P{i}", "points" if i % 2 else "threes", 15.5, [11, 12, 10, 13, 11, 12, 14, 10, 11, 12], 11.5 - (i % 4) * 0.3, "under", ctx(), game=i % 3, pid=f"p{i}") for i in range(14)]
for strict in (True, False):
    picks = PO.pick_top([dict(p) for p in pool], n=10, strict=strict, min_pass=0)
    sc = [c["score_adj"] for c in picks]
    check(f"displayed scores non-increasing (strict={strict}): {sc}", all(a >= b for a, b in zip(sc, sc[1:])) and len(sc) >= 4)
# 7. F5 direction-aware
up = make("Rising", "points", 12.5, [8, 9, 8, 9, 8, 9, 8, 15, 16, 15], 9.0, "under", ctx())
check("F5: rising last-3 hurts an under", any(f["id"] == "F5" and f["pass"] is False for f in up["m"]["under"]["F"]))
ce = make("Spike", "points", 10.5, [8, 9, 8, 9, 8, 9, 8, 9, 8, 20], 8.5, "under", ctx())
check("F5: ceiling 50%+ over the line with normal minutes fails an under", any(f["id"] == "F5" and f["pass"] is False for f in ce["m"]["under"]["F"]))
fall = make("Falling", "points", 15.5, [18, 19, 17, 18, 19, 18, 17, 12, 11, 12], 18.0, "over", ctx())
check("F5: falling trend hurts an over", any(f["id"] == "F5" and f["pass"] is False for f in fall["m"]["over"]["F"]))
# 8. H3 cold under, low baseline; H5 inherits F1
cold = make("Cold", "threes", 1.5, [1, 1, 1, 2, 1, 1, 1, 0, 0, 0], 0.8, "under", ctx())
check("H3: last-5 25%+ below season with season within 1.0 of the line fails an under", any(f["id"] == "H3" and f["pass"] is False for f in cold["m"]["under"]["H"]))
tiny = make("Filler", "threes", 1.5, [1, 2, 1, 2, 1, 2, 1, 2, 1, 2], 2.0, "over", ctx(starter=False, starter_share=0.1, pm={"proj": 15.0, "l10": 15.0}, tpa_l5=5))
check("H5 fails when F1 fails on a line under 2.5", any(f["id"] == "H5" and f["pass"] is False for f in tiny["m"]["over"]["H"]))
# 9. F8 direction-aware
def f8(p, side):
    return next(f for f in p["m"][side]["F"] if f["id"] == "F8")
fav_bench = make("FB", "points", 8.5, [6, 7, 5, 6, 7, 6, 5, 6, 7, 6], 5.0, "under", ctx(starter=False, starter_share=0.1, spread=-11, pm={"proj": 22.0, "l10": 22.0}))
dog_start = make("DS", "points", 15.5, good, 11.5, "under", ctx(spread=11))
check("F8: under on a favorite's bench player is downgraded", f8(fav_bench, "under")["warn"])
check("F8: under on an underdog starter gets a bonus", f8(dog_start, "under").get("bonus") is True)
lowtot = make("LT", "points", 15.5, [18, 19, 17, 18, 19, 18, 17, 18, 19, 18], 20.0, "over", ctx(total=212.0))
hightot = make("HT", "points", 15.5, [11, 12, 10, 13, 11, 12, 14, 10, 11, 12], 11.5, "under", ctx(total=232.0))
check("F8: over in a bottom-quartile total and under in a top-quartile total are downgraded", f8(lowtot, "over")["warn"] and f8(hightot, "under")["warn"])
# 10. house rules in one block incl. H4
# 5. injury cross-check (second source)
import props_data as PD
def E(n, st, out=False, conflict=False): return {"name": n, "nname": n.lower(), "status": st, "out": out, "conflict": conflict, "note": ""}
def C(n, t): return {"name": n, "nname": n.lower(), "text": t, "cat": PD.inj_cat(t), "inj": "x"}
mg = PD.merge_injuries({"DET": [E("duren", "Uncertain (feed says Out, report says questionable)", False, True), E("both", "Out", True), E("agree", "Questionable"), E("solo", "Out", True), E("ir", "Injured Reserve", True)]},
                       {"DET": [C("duren", "Expected to be out until at least Dec 17"), C("both", "Out for the season"), C("agree", "Game Time Decision"), C("cbsonly", "Expected to be out until at least Dec 20")]})
g = {e["nname"]: e for e in mg["DET"]}
check("Duren case: feed says uncertain, second source says out -> flagged as a disagreement, never silently kept", g["duren"]["disagree"] and not g["duren"]["out"] and "CBS" in g["duren"]["note"])
check("both sources say out -> stays out, no flag", g["both"]["out"] and not g["both"]["disagree"])
check("both say questionable/game-time -> agree", not g["agree"]["disagree"])
check("ESPN lists out and CBS does not -> flagged", g["solo"]["disagree"])
check("long-term IR listed by one site only is not a disagreement", not g["ir"]["disagree"])
check("CBS lists out and ESPN does not -> added and flagged", g["cbsonly"]["disagree"] and g["cbsonly"]["src"]["espn"] is None)
un = PD.merge_injuries({"DET": [E("x", "Out", True)]}, None)
check("second source unavailable -> says so, does not pretend agreement", un["DET"][0].get("x_unavailable") is True and not un["DET"][0]["disagree"])
mg2 = PD.merge_injuries({"MEM": [E("gg jackson", "Out", True)], "BKN": [E("moritz wagner", "Out", True), E("a smith", "Out", True), E("b smith", "Out", True)]},
                        {"MEM": [C("gregory jackson", "Expected to be out until at least Jan 18")], "BKN": [C("moe wagner", "Expected to be out until at least Dec 18"), C("c smith", "Out")]})
check("one person spelled two ways (GG / Gregory Jackson, Moritz / Moe Wagner) is matched, not flagged as a disagreement", not any(e["disagree"] for e in mg2["MEM"]) and not any(e["disagree"] for e in mg2["BKN"] if "wagner" in e["nname"]))
check("ambiguous last names (two Smiths) are not force-matched", sum(1 for e in mg2["BKN"] if "smith" in e["nname"] and e["disagree"]) >= 2)
dis = make("Duren", "rebounds", 10.5, [12] * 10, 13.0, "over", ctx(), status={"s": g["duren"]["status"], "note": g["duren"]["note"]})
check("a leg whose own status is 'sources disagree' is Tier A (minutes risk)", dis["tier"] == 2 and dis["q"])
check("house rules config lists H1-H5", sorted(PF.HOUSE_RULES) == ["H1", "H2", "H3", "H4", "H5"])
# 11. data.js: lists monotonic, one DvP value per opponent/position/stat
D = json.loads(re.sub(r"^window\.PROP_DATA = |;\s*$", "", (Path(__file__).resolve().parent.parent / "app" / "data.js").read_text()))
for lg, l in D["lg"].items():
    ix = {p["id"]: p for p in l["props"]}
    sc = [ix[i].get("score_adj", ix[i]["score"]) for i in l["picks"]]
    check(f"{lg}: published picks scores non-increasing {sc}", all(a >= b for a, b in zip(sc, sc[1:])))
    seen, bad = {}, 0
    for p in l["props"]:
        k = (p["opp"], p["ctx"].get("dvp_pos"), p["stat"])
        v = (p["allowed"]["val"], p["allowed"]["rank"])
        bad += seen.setdefault(k, v) != v
        t = l["pos_grid"].get(p["opp"], {}).get(k[1], {}).get(p["stat"])
        bad += bool(t) and (t["val"], t["rank"]) != v
    check(f"{lg}: exactly one DvP value per opponent/position/stat across cards and the position table ({len(seen)} keys)", bad == 0)
print(f"\n{sum(res)}/{len(res)} checks passed")
sys.exit(0 if all(res) else 1)
