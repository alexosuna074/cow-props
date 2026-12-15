"""Acceptance test on the PUBLISHED board (app/data.js, the file the app loads). Run after any build: python test_acceptance_board.py
Checks the rules that must hold on the finished board, not on fixtures: veto tiers, score bands, ranked lists, house rules, DvP single source,
injury cross-check fields, minutes ranges, line freshness fields."""
import datetime as dt
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
D = json.loads(re.sub(r"^window\.PROP_DATA = |;\s*$", "", (ROOT / "app" / "data.js").read_text()))
res = []


def check(name, ok):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name)


meta = D["meta"]
check("meta.house_rules lists H1-H5", sorted(meta.get("house_rules", {})) == ["H1", "H2", "H3", "H4", "H5"])
gen = dt.datetime.fromisoformat(meta["generated"])
check(f"board was generated recently ({meta['generated']})", abs((dt.datetime.now() - gen).total_seconds()) < 6 * 3600)
for lg, L in D["lg"].items():
    P, ix = L["props"], {p["id"]: p for p in L["props"]}
    picks = [ix[i] for i in L["picks"]]
    legs = [ix[l["id"]] for pl in L["parlays"] for l in pl["legs"] if l["id"] in ix]
    ranked = picks + legs
    # tiers and score bands: the displayed number alone orders the groups
    by = {}
    for p in P:
        by.setdefault(p["tier_label"], []).append(p["score"])
    clean, minor = by.get("Clean", []), by.get("Minor fail", [])
    capped = by.get("Capped", []) + by.get("Excluded", [])
    check(f"{lg}: every card has raw score, tier label and displayed score", all(p.get("raw") is not None and p.get("tier_label") and p.get("score") is not None for p in P))
    check(f"{lg}: no capped or excluded leg ({max(capped, default=0)}) outscores a clean one ({min(clean, default=99)})", not clean or not capped or max(capped) < min(clean))
    check(f"{lg}: minor-fail legs sit between capped and clean ({min(minor, default=70)}-{max(minor, default=70)})", all(70 <= s < 80 for s in minor))
    # ranked lists
    check(f"{lg}: no Tier A (vetoed) leg in top picks or parlays", all(p["tier"] < 2 for p in ranked))
    sc = [p.get("score_adj", p["score"]) for p in picks]
    check(f"{lg}: top-pick scores non-increasing {sc}", all(a >= b for a, b in zip(sc, sc[1:])))
    def need(p):          # 11 of 12, scaled by how many filters could actually be judged (NFL has fewer decisive ones)
        m = p["m"][p["side"]]
        n = sum(f["pass"] is not None for f in m["F"] + m["H"])
        return -(-11 * n // 12)
    check(f"{lg}: top picks pass at least 11 of 12 checks (scaled to the filters that can be judged), none fails the trigger", all(p["m"][p["side"]]["passes"] >= need(p) and p.get("trig") is not False for p in picks))
    check(f"{lg}: no steals/blocks legs in picks or parlays (H1)", all(p["stat"] not in ("steals", "blocks") for p in ranked))
    check(f"{lg}: no cold-shooter unders in picks or parlays (H3)", not any(p.get("h3u") for p in ranked))
    check(f"{lg}: no questionable/doubtful/sources-disagree player in picks or parlays", not any(p.get("q") for p in ranked))
    ids = [l["id"] for pl in L["parlays"] for l in pl["legs"]]
    check(f"{lg}: no repeat leg across tonight's parlays (H4)", len(ids) == len(set(ids)))
    check(f"{lg}: main lines only (one line per player per market)", len({(p["pid"], p["market"]) for p in P}) == len(P))
    # DvP single source
    seen, bad = {}, 0
    for p in P:
        k = (p["opp"], p["ctx"].get("dvp_pos"), p["stat"])
        v = (p["allowed"]["val"], p["allowed"]["rank"])
        bad += seen.setdefault(k, v) != v
        t = L["pos_grid"].get(p["opp"], {}).get(k[1], {}).get(p["stat"])
        bad += bool(t) and (t["val"], t["rank"]) != v
    check(f"{lg}: DvP has one value per opponent/position/stat across cards and the position table ({len(seen)} keys)", bad == 0)
    # freshness, injuries, minutes
    check(f"{lg}: every card carries the line-checked time", all(p.get("snap") for p in P))
    check(f"{lg}: every card carries the injury cross-check result", all(isinstance(p.get("inj_x"), dict) and "disagree" in p["inj_x"] for p in P))
    check(f"{lg}: a sources-disagree player is never ranked", not any(p["inj_x"]["disagree"] and p["id"] in L["picks"] for p in P))
    if lg == "nba":
        pm = [p["ctx"]["pm"] for p in P]
        check("nba: every card has a minutes range low <= base <= high", all(m.get("low") is not None and m["low"] <= m["proj"] <= m["high"] for m in pm))
    # a line that moved past its trigger is demoted
    mv = [p for p in P if p.get("seen") and (p["line"] > p["seen"]["line"] if p["side"] == "over" else p["line"] < p["seen"]["line"]) and not (p["m"][p["side"]].get("trigger") or {}).get("passes_now", True)]
    check(f"{lg}: every leg whose line moved past its trigger is demoted ({len(mv)} of them)", all(p["tier"] == 2 for p in mv))
print(f"\n{sum(res)}/{len(res)} checks passed")
sys.exit(0 if all(res) else 1)
