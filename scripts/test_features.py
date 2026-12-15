"""Tests for the six feature additions (CLV, correlation parlay, grades, steam, simulator, bankroll). Python side here; the JS side is in test_features.js."""
import json
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

import picks_log as PL

res = []


def check(name, ok):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name)


# ---- Feature 1: CLV
def r(**k):
    base = {"close_line": 25.5, "pick_line": 24.5, "clv_line": 1.0, "clv_prob": np.nan}
    base.update(k)
    return pd.Series(base)


check("CLV: over, close higher than ranked line -> beat", PL.beat_close(r(clv_line=1.0)) is True)
check("CLV: over, close lower than ranked line -> missed", PL.beat_close(r(clv_line=-1.0)) is False)
check("CLV: same line, closing price worse for the side (clv_prob > 0) -> beat", PL.beat_close(r(clv_line=0.0, clv_prob=0.02)) is True)
check("CLV: same line, close price better for the side -> missed", PL.beat_close(r(clv_line=0.0, clv_prob=-0.01)) is False)
check("CLV: same line and no price -> None (not guessed)", PL.beat_close(r(clv_line=0.0)) is None)
check("CLV: no close captured -> None", PL.beat_close(r(close_line=np.nan, clv_line=np.nan)) is None)
fut = pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=1)
rows = []
for i in range(8):
    rows.append({"id": f"nba-1-{i}-points", "start": fut.isoformat(), "player": f"P{i}", "label": "Points", "stat": "points", "side": "over", "line": 20.5, "pick_line": 20.5, "pick_odds": -110, "tier": i % 3, "score": 60 + i,
                 "p": 0.55, "profit10": 9.0, "close_line": (21.5 if i < 4 else (20.5 if i < 6 else np.nan)), "close_odds": -115, "clv_line": (1.0 if i < 4 else (0.0 if i < 6 else np.nan)), "clv_prob": (np.nan if i < 4 else (0.02 if i == 4 else -0.02)),
                 "is_pick": 0, "result": ("win" if i % 2 == 0 else "loss") if i < 7 else np.nan, "actual": 22.0, "team": "A", "opp": "B"})
cdf = pd.DataFrame(rows)
cp = PL.clv_payload(cdf)
check(f"CLV payload: 8 started legs, 2 'no close captured' excluded from the rate ({cp['n_no_close']} none, {cp['n_rated']} rated)", cp["n_started"] == 8 and cp["n_no_close"] == 2 and cp["n_rated"] == 6)
check("CLV payload: beat rate = 5 of 6 rated legs", cp["overall"]["n"] == 6 and abs(cp["overall"]["beat"] - 5 / 6) < 0.01)
check("CLV payload: by tier, by market and a rolling 7/30-day series are present", cp["by_tier"] and cp["by_market"]["Points"]["n"] == 6 and cp["series"] and "beat7" in cp["series"][-1] and "beat30" in cp["series"][-1])
check("CLV payload: legs carry line_at_rank / price_at_rank / closing_line / closing_price and flag uncaptured legs", all(k in cp["legs"][0] for k in ("line_at_rank", "price_at_rank", "closing_line", "closing_price")) and sum(1 for l in cp["legs"] if not l["captured"]) == 2)

# capture dry run on a COPY of tonight's slate: legs pretend to have started just now; the close must come from the last real pre-tip snapshot
real = PL.LOG
if real.exists():
    tdir = Path(tempfile.mkdtemp()); (tdir / "picks").mkdir()
    (tdir / "odds").symlink_to(PL.ROOT / "odds")
    lg = pd.read_csv(real, dtype={"pid": str})
    lg = lg[(lg.lg == "nba") & lg.market.notna() & lg.pick_line.notna()].head(300).copy()
    lg["start"] = (pd.Timestamp.now(tz="UTC") - pd.Timedelta(minutes=1)).isoformat()
    for c in ("close_line", "close_odds", "close_fair", "clv_line", "clv_prob", "close_at"):
        lg[c] = np.nan
    lg.to_csv(tdir / "picks" / "model_log.csv", index=False)
    o_root, o_log = PL.ROOT, PL.LOG
    PL.ROOT, PL.LOG = tdir, tdir / "picks" / "model_log.csv"
    try:
        n = PL.closing_lines()
        out = pd.read_csv(PL.LOG)
    finally:
        PL.ROOT, PL.LOG = o_root, o_log
    got = out[out.close_line.notna()]
    check(f"CLV capture dry run on a copy of tonight's slate: {n} of {len(out)} legs got a close from the last pre-tip snapshot", n > 0 and len(got) == n)
    check("CLV capture: every captured leg has a close_at timestamp before its (pretend) start and a computed CLV", (pd.to_datetime(got.close_at, utc=True) < pd.to_datetime(got.start, utc=True)).all() and got.clv_line.notna().all())


# ---- Feature 3: yesterday's grades
g = PL.grades_payload(cdf)
check(f"Grades: lists every leg ranked yesterday ({g['n']}), graded {g['graded']} from results, pending {g['pending']} shown as pending (never assumed)", g["n"] == 8 and g["graded"] == 7 and g["pending"] == 1)
check("Grades: ungraded leg has result None and is not counted in hit rate", sum(1 for l in g["legs"] if l["result"] is None) == 1 and sum(v["n"] for v in g["by_tier"].values()) == 7)
check("Grades: summary has hit rate by tier, beat-the-close and model probability vs actual", g["by_tier"] and g["beat_close"]["n"] == 6 and g["model_vs_actual"]["n"] == 7)
check("Grades: no finished day -> says so instead of inventing one", PL.grades_payload(cdf.assign(start=(pd.Timestamp.now(tz="UTC") + pd.Timedelta(days=1)).isoformat())).get("empty") is True)


# ---- Feature 4: line movement / steam
import gzip
import moves as MV
_t = Path(tempfile.mkdtemp()); (_t / "odds" / "nba" / "history").mkdir(parents=True)
base_t = pd.Timestamp("2026-12-14T15:00:00Z")
paths = {"A": [20.5, 21.5, 22.5, 22.5], "B": [10.5, 10.5, 11.0, 11.0], "C": [5.5] * 4, "D": [8.5, 8.5, 9.0, 9.5], "E": [12.5, 13.0, 12.5, 12.0]}
mins = [0, 10, 20, 65]       # D moves up at minute 20 and again at 65: same way but 45 minutes apart, total 1.0
for i, m in enumerate(mins):
    rows = []
    for k, ln in paths.items():
        for sd in ("over", "under"):
            rows.append({"snapshot_utc": (base_t + pd.Timedelta(minutes=m)).strftime("%Y-%m-%dT%H:%M:%SZ"), "player": f"Player {k}", "market": "pts", "line": ln[i], "side": sd, "book": "DK NJ", "is_alt": False, "is_live": False})
    rows.append({"snapshot_utc": (base_t + pd.Timedelta(minutes=m)).strftime("%Y-%m-%dT%H:%M:%SZ"), "player": "Player A", "market": "pts", "line": 99.5, "side": "over", "book": "Consensus", "is_alt": False, "is_live": False})
    pd.DataFrame(rows).to_csv(_t / "odds" / "nba" / "history" / f"20261214_{15 + m // 60:02d}{m % 60:02d}_props.csv.gz", index=False, compression="gzip")
_oldm = MV.ROOT; MV.ROOT = _t
try:
    ms = MV.move_series("nba")
finally:
    MV.ROOT = _oldm
check("steam: a leg whose line never moved is not listed; Consensus/Open pseudo-books are ignored", ("Player C", "pts") not in ms and ms[("Player A", "pts")]["now"] == 22.5)
check("steam: two moves the same way within 30 minutes (and 2.0 points) is steam", ms[("Player A", "pts")]["steam"] and ms[("Player A", "pts")]["n"] == 2 and ms[("Player A", "pts")]["size"] == 2.0)
check("steam: a half-point move is not steam", ms[("Player B", "pts")]["steam"] is False and ms[("Player B", "pts")]["size"] == 0.5)
check("steam: two moves the same way 45 minutes apart (total 1.0) are not steam", ms[("Player D", "pts")]["steam"] is False and ms[("Player D", "pts")]["n"] == 2)
check("steam: move size, move count and last-move time are reported", ms[("Player E", "pts")]["size"] == -0.5 and ms[("Player E", "pts")]["n"] == 3 and ms[("Player E", "pts")]["last_t"].startswith("2026-12-14T16:05"))


# ---- version.json: the tiny file the page checks before downloading data.js
import json as _json, re as _re
_D = _json.loads(_re.sub(r"^window\.PROP_DATA = |;\s*$", "", (Path(__file__).resolve().parent.parent / "app" / "data.js").read_text()))
_V = _json.loads((Path(__file__).resolve().parent.parent / "app" / "version.json").read_text())
check("version.json matches data.js meta.generated (page skips the big download when they agree)", _V.get("generated") == _D["meta"]["generated"] and (Path(__file__).resolve().parent.parent / "app" / "version.json").stat().st_size < 200)


# ---- Tracker: best-picks record, factor tables, filter pass/fail, model versions
import tracker as TK
def _tk_df():
    rows = []
    for i in range(40):
        pick = i < 12
        win = (i % 5 != 0) if pick else (i % 2 == 0)          # picks win 80%, the rest 50%
        rows.append({"start": f"2026-12-{10 + i % 4}T23:00:00Z", "lg": "nba", "player": f"P{i}", "label": "Points" if i % 2 else "Rebounds", "side": "over" if i % 3 else "under", "line": 10.5, "odds": -110,
                     "p": 0.62 if pick else 0.55, "score": 92 if pick else 71, "tier_label": "Clean" if pick else "Minor fail", "result": "win" if win else "loss", "actual": 12, "profit10": 9.09 if win else -10,
                     "is_pick": int(pick), "h10": 0.8 if pick else 0.5, "margin_pct": 25 if pick else 5, "min_low": 28, "min_high": 32, "clv_line": 0.5 if i % 4 == 0 else (-0.5 if i % 4 == 1 else np.nan),
                     "inj_disagree": int(i % 10 == 0), "fails": "F2" if not pick and i % 2 == 0 else "none", "model_ver": "aaa1111" if i < 20 else "bbb2222"})
    return pd.DataFrame(rows)
T = TK.tracker_payload(_tk_df())
check("tracker: best-picks record is separate from the rest (12 picks 9-3 = 75%, 28 others 50%)", T["picks"]["n"] == 12 and T["picks"]["w"] == 9 and abs(T["picks"]["pct"] - 0.75) < 0.001 and T["rest"]["n"] == 28 and abs(T["rest"]["pct"] - 0.5) < 0.01)
check("tracker: small samples are flagged (12 picks < 30 = not trusted; 40 model legs = trusted)", T["picks"]["trust"] is False and T["model"]["trust"] is True)
check("tracker: profit and ROI come from the graded stake results", abs(T["picks"]["profit10"] - (9 * 9.09 - 3 * 10)) < 0.1 and T["picks"]["roi"] > 0)
_fx = {f["id"]: f for f in T["filters"]}
check("tracker: per-filter table compares hit rate when passed vs failed (F2 failed only on non-picks)", _fx["F2"]["failed"]["n"] > 0 and _fx["F2"]["passed"]["n"] > 0 and _fx["F2"]["diff"] is not None and _fx["F1"]["failed"]["n"] == 0 and _fx["F1"]["diff"] is None)
_g = {g["group"]: g for g in T["groups"]}
check("tracker: factor tables cover market, side, tier, score band, probability, gap, minutes, close, injury sources", {"By market", "By side", "By tier", "By score band", "By model probability", "By projection gap vs line", "By minutes range", "By closing line", "By injury sources"} <= set(_g))
check("tracker: legs with no captured close are left out of the closing-line table", sum(r["n"] for r in _g["By closing line"]["rows"]) == int(_tk_df().clv_line.notna().sum()))
check("tracker: model versions are compared side by side", [v["ver"] for v in T["versions"]] == ["aaa1111", "bbb2222"] and sum(v["n"] for v in T["versions"]) == 40)
check("tracker: running series ends at the total profit and has one row per day", abs(T["series"][-1]["cum"] - T["picks"]["profit10"]) < 0.01 and len(T["series"]) == len({r["day"] for r in T["series"]}))
check("tracker: recent best picks list only picks, with results", len(T["recent_picks"]) == 12 and all(r["result"] in ("win", "loss") for r in T["recent_picks"]))
_e = TK.tracker_payload(_tk_df().assign(result=np.nan, is_pick=1))
check("tracker: nothing graded gives an empty state with today's picks waiting, never a made-up record", _e["empty"] is True and _e["n_graded"] == 0 and len(_e["today"]) == 40 and "picks" not in _e)
check("tracker: pushes and voids are not counted as wins or losses", TK.tracker_payload(_tk_df().assign(result=lambda d: np.where(d.index % 7 == 0, "push", d.result)))["model"]["n"] == 40 - len([i for i in range(40) if i % 7 == 0]))
check("tracker: model_ver is a stable short hash", TK.model_ver() == TK.model_ver() and len(TK.model_ver()) == 7)

if __name__ == "__main__":
    print(f"\n{sum(res)}/{len(res)} checks passed")
    sys.exit(0 if all(res) else 1)
