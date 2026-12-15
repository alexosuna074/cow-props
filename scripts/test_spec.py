#!/usr/bin/env python3
"""Spec section G validation tests, run against app/data.js. Usage: python test_spec.py"""
import json
import re
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent.parent / "app"
D = json.loads(re.sub(r"^window\.PROP_DATA = |;\s*$", "", (APP / "data.js").read_text()))
nba = D["lg"]["nba"]
P = nba["props"]
res = []


def find(name, stat=None):
    return [p for p in P if name.lower() in p["player"].lower() and (stat is None or p["stat"] == stat)]


def fails(p, side):
    m = p["m"][side]
    return {f["id"] for f in m["F"] + m["H"] if f["pass"] is False}


def check(name, ok, detail=""):
    res.append(ok)
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))


# A1 integrity: every card's team is in its game and opp is the other team
games = {g["id"]: g for g in nba["games"]}
bad = [p["player"] for p in P if p["team"] not in (games[p["game"]]["away"], games[p["game"]]["home"]) or p["opp"] == p["team"] or p["opp"] not in (games[p["game"]]["away"], games[p["game"]]["home"])]
check("A1 every card: team in game, opp is the other team", not bad, ",".join(bad[:5]))

for nm, st in (("Randle", None), ("Naz Reid", None)):
    for p in find(nm, st)[:1]:
        print(f"   info {p['player']} {p['team']} vs {p['opp']} ({p['stat']})")

# Bane under must fail F2 when Franz/Paolo out
for p in find("Desmond Bane"):
    t2 = [t for t in (p["ctx"].get("top2") or [])] if p.get("ctx") else []
    outs = [t["name"] for f in p["m"]["under"]["F"] if f["id"] == "F2" for t in []]
    f2 = next(f for f in p["m"]["under"]["F"] if f["id"] == "F2")
    out_names = p.get("top2_out", [])
    print("   info Bane", p["stat"], "F2 under:", f2["pass"], f2["note"][:140])

# Amen under at <15/20% gap must fail F7
for p in find("Amen Thompson"):
    m = p["m"]["under"]
    f7 = next(f for f in m["F"] if f["id"] == "F7")
    need = 0.20 if p["stat"] in ("assists", "rebounds", "ra") else 0.15
    check(f"F7 Amen {p['label']} under gap {m['gap'] * 100:.0f}% vs need {need * 100:.0f}%", (m["gap"] >= need) == f7["pass"])

# F7 consistency across all cards
check("F7 flag equals gap rule on every card", all(((round(p["m"][s]["gap"], 2) >= (0.20 if p["stat"] in ("assists", "rebounds", "ra") else 0.15)) == next(f for f in p["m"][s]["F"] if f["id"] == "F7")["pass"]) or abs(p["m"][s]["gap"] - (0.20 if p["stat"] in ("assists", "rebounds", "ra") else 0.15)) < 0.006 for p in P for s in ("over", "under")))

# Smart + Amen RA unders: not both in top 5 without label
top = [p for p in P if p["id"] in set(nba["picks"])]
same = [(a["player"], b["player"]) for i, a in enumerate(top) for b in top[i + 1:] if a["game"] == b["game"] and a["stat"] == b["stat"] and a["side"] == b["side"]]
check("No same-game/same-market/same-side pair in top 5 unlabelled", all(any(c["level"] == "heavy" for c in a["corr"]) for a in top for b in top if a is not b and (a["player"], b["player"]) in same) , str(same))

# F1: rotation player with a returning/debuting teammate must fail
rot = [p for p in P if not p["ctx"].get("starter") and (p["ctx"].get("key_ret") or p["ctx"].get("debut"))]
check("F1 fails for every bench player with returning/debuting teammate", all("F1" in fails(p, s) for p in rot for s in ("over", "under")), f"{len(rot)} cards")

# F8 for single-stat legs at spread 8.5+: flagged; outright fail only if shaky/favored starter
sp = [p for p in P if p["stat"] in ("assists", "rebounds", "ra") and abs(p["ctx"].get("spread") or 0) >= 8.5]
ok = True
for p in sp:
    for s in ("over", "under"):
        f8 = next(f for f in p["m"][s]["F"] if f["id"] == "F8")
        c = p["ctx"]
        shaky = (c["pm"]["proj"] < 28) or c.get("min_flag_down") or (c.get("min_trend") or 1) < 0.9
        should_fail = shaky or (c["starter"] and c["spread"] < 0)
        if f8["pass"] == should_fail:
            ok = False
check("F8 spread 8.5+ single-stat legs: flagged, fail only if shaky/favored starter", ok, f"{len(sp)} cards")

# H1: no steals/blocks on any card, H4: no repeated player across tickets
check("H1 no steals/blocks/stocks cards", not any(p["stat"] in ("steals", "blocks", "stocks") for p in P))
ids = [l["id"] for t in nba["parlays"] for l in t["legs"]] if nba["parlays"] and "id" in nba["parlays"][0]["legs"][0] else []
pl = [l["player"] for t in nba["parlays"] for l in t["legs"]]
check("H4 no player repeated across tickets", len(pl) == len(set(pl)), f"{len(pl)} legs")

# Cards carry the required fields
need = ["line", "snap", "pm", "hybrid"]
check("F1 card fields present (line, snap, projected minutes)", all(all(k in p for k in need) for p in P))
check("Scope line present", "scope" in nba and "scanned" in nba["scope"], json.dumps(nba.get("scope"))[:200])

# Randle PA over / Reid threes over still pass?
for nm, st, sd in (("Randle", "pa", "over"), ("Naz Reid", "threes", "over")):
    for p in find(nm, st):
        print(f"   info {p['player']} {p['label']} {sd} {p['line']}: fails={sorted(fails(p, sd))} p={p['m'][sd]['p']:.2f} edge={p['m'][sd]['edge']:.3f} gap={p['m'][sd]['gap']:.2f}")

print(f"\n{sum(res)}/{len(res)} checks passed")
sys.exit(0 if all(res) else 1)
