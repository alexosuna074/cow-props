"""Tracker payload for the Record tab: how the model and its picks are doing, what is working, and how each model version compares.
Everything comes from graded legs in picks/model_log.csv (graded only from final box scores by picks_log.grade). Nothing is estimated:
a group with too few graded legs is shown with its sample size and flagged, never hidden or smoothed."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
VERSIONS = ROOT / "picks" / "model_versions.json"
# files whose edits change what the model says: any change to them starts a new model version
VERSION_FILES = ["props_rank.py", "props_filters.py", "props_engine.py", "props_ctx.py", "calibrate.py"]
MIN_TRUST = 30          # below this many graded legs a result is flagged "too few to trust"
FILTERS = ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "H1", "H2", "H3", "H5"]
FILTER_NAMES = {"F1": "Role", "F2": "Injury impact", "F3": "Matchup", "F4": "Teammate competition", "F5": "Trend and floor", "F6": "Hit rate 70%+ last 10",
                "F7": "Projection gap", "F8": "Script, pace, rest", "H1": "No steals/blocks", "H2": "Not rebound/assist-only", "H3": "Under needs a reason", "H5": "Role supports the number"}


def model_ver():
    """Short hash of the model's rule files, plus its label if one was set. Registers a new version (with the date it first ran) in picks/model_versions.json."""
    h = hashlib.sha1()
    for f in VERSION_FILES:
        p = Path(__file__).resolve().parent / f
        h.update(p.read_bytes() if p.exists() else b"")
    v = h.hexdigest()[:7]
    try:
        reg = json.loads(VERSIONS.read_text()) if VERSIONS.exists() else {}
    except Exception:
        reg = {}
    if v not in reg:
        reg[v] = {"first_seen": pd.Timestamp.now(tz="UTC").isoformat(timespec="seconds"), "label": ""}
        tmp = VERSIONS.with_suffix(".tmp")
        tmp.write_text(json.dumps(reg, indent=1))
        tmp.replace(VERSIONS)
    return v


def _reg():
    try:
        return json.loads(VERSIONS.read_text()) if VERSIONS.exists() else {}
    except Exception:
        return {}


def _row(g):
    n = len(g)
    if not n:
        return {"n": 0}
    w = int((g.result == "win").sum())
    return {"n": n, "w": w, "l": n - w, "pct": round(w / n, 3), "avg_p": round(float(g.p.mean()), 3), "profit10": round(float(g.profit10.sum()), 2),
            "roi": round(float(g.profit10.sum() / (10 * n)), 3), "trust": n >= MIN_TRUST}


def _graded(df):
    g = df[df.result.isin(["win", "loss"])].copy()
    if g.empty:
        return g
    g["day"] = pd.to_datetime(g.start, utc=True, errors="coerce").dt.tz_convert("America/New_York").dt.strftime("%Y-%m-%d")
    return g


def _bucket(s, bins, labels):
    return pd.cut(s, bins, labels=labels, right=False)


def _groups(g):
    """The 'what is working' tables: [{group, rows:[{name, ...stats}]}]. Sorted by name order given, so buckets read low to high."""
    out = []

    def add(title, key, order=None, note=None):
        rows = []
        for k, x in g.groupby(key, observed=True):
            if pd.isna(k):
                continue
            r = _row(x)
            r["name"] = str(k)
            rows.append(r)
        if order:
            rows.sort(key=lambda r: order.index(r["name"]) if r["name"] in order else 99)
        else:
            rows.sort(key=lambda r: -r["n"])
        if rows:
            out.append({"group": title, "note": note, "rows": rows})
    g = g.copy()
    g["side_"] = g.side.str.capitalize()
    g["prob_b"] = _bucket(g.p, [0, .5, .55, .6, .65, .7, 1.01], ["under 50%", "50-55%", "55-60%", "60-65%", "65-70%", "70%+"])
    g["hit_b"] = _bucket(g.h10, [0, .5, .7, 1.01], ["under 50%", "50-69%", "70%+"])
    g["gap_b"] = _bucket(g.margin_pct, [-1e9, 0, 10, 20, 1e9], ["under 0%", "0-10%", "10-20%", "20%+"])
    g["score_b"] = _bucket(g.score, [0, 60, 70, 80, 90, 101], ["under 60", "60-69", "70-79", "80-89", "90+"])
    g["minrng"] = _bucket((g.min_high - g.min_low), [0, 4, 8, 1e9], ["tight (under 4 min)", "medium (4-8)", "wide (8+ min)"])
    g["beat"] = np.where(g.clv_line.isna(), None, np.where(g.clv_line > 0, "beat the close", "did not beat the close"))
    g["inj"] = np.where(g.inj_disagree == 1, "injury sources disagreed", "sources agreed")
    add("By market", "label")
    add("By side", "side_")
    add("By tier", "tier_label", ["Clean", "Minor fail", "Capped", "Excluded"])
    add("By score band", "score_b", ["under 60", "60-69", "70-79", "80-89", "90+"])
    add("By model probability", "prob_b", ["under 50%", "50-55%", "55-60%", "60-65%", "65-70%", "70%+"], "Model said vs what happened: a well-calibrated model's hit rate sits near its average chance.")
    add("By last-10 hit rate", "hit_b", ["under 50%", "50-69%", "70%+"])
    add("By projection gap vs line", "gap_b", ["under 0%", "0-10%", "10-20%", "20%+"])
    add("By minutes range", "minrng", ["tight (under 4 min)", "medium (4-8)", "wide (8+ min)"], "Wide = the minutes projection was uncertain.")
    add("By closing line", "beat", ["beat the close", "did not beat the close"], "Only legs with a captured close.")
    add("By injury sources", "inj")
    return out


def _filter_table(g):
    """For each filter: results when it passed vs when it failed. A big gap means the filter matters; no gap means it may not be earning its keep."""
    rows = []
    fails = g.fails.fillna("none").astype(str).str.split()
    for f in FILTERS:
        failed = fails.apply(lambda l: f in l)
        a, b = _row(g[~failed]), _row(g[failed])
        rows.append({"id": f, "name": FILTER_NAMES[f], "passed": a, "failed": b,
                     "diff": round(a["pct"] - b["pct"], 3) if a.get("n") and b.get("n") else None})
    return rows


def _series(g):
    """Day by day for picks: results, profit, and the running total."""
    rows, cum, w, n = [], 0.0, 0, 0
    for day, x in g.groupby("day"):
        p = float(x.profit10.sum()); cum += p; w += int((x.result == "win").sum()); n += len(x)
        rows.append({"day": day, "n": len(x), "w": int((x.result == "win").sum()), "profit10": round(p, 2), "cum": round(cum, 2), "run_pct": round(w / n, 3)})
    return rows


def _versions(g):
    reg = _reg()
    rows = []
    for v, x in g.groupby(g.model_ver.fillna("before tracking")):
        r = _row(x); r["ver"] = str(v); r["label"] = (reg.get(v) or {}).get("label", ""); r["first_seen"] = (reg.get(v) or {}).get("first_seen", "")[:10]
        rows.append(r)
    rows.sort(key=lambda r: r["first_seen"] or "0")
    return rows


def tracker_payload(df):
    """df: the whole model log. Returns the payload the Tracker tab renders."""
    if "model_ver" not in df:
        df = df.assign(model_ver=np.nan)
    g = _graded(df)
    pend = df[df.result.isna() & (df.is_pick == 1)]
    pk = ["lg", "player", "label", "side", "line", "odds", "p", "score", "tier_label", "start"]
    out = {"today": json.loads(pend[pk].sort_values("start").round(3).to_json(orient="records")), "n_graded": int(len(g)), "n_pending_picks": int(len(pend)), "min_trust": MIN_TRUST, "current_ver": model_ver(), "versions": [], "empty": g.empty}
    if g.empty:
        return out
    picks = g[g.is_pick == 1]
    last = lambda x, d: x[x.day >= (pd.Timestamp.now(tz="America/New_York") - pd.Timedelta(days=d)).strftime("%Y-%m-%d")]
    keep = ["day", "lg", "player", "label", "side", "line", "odds", "p", "score", "tier_label", "result", "actual", "profit10", "clv_line"]
    rest = g[g.is_pick != 1]
    out.update({"recent_picks": json.loads(picks.sort_values(["day", "start"], ascending=False)[keep].head(60).round(3).to_json(orient="records")),
                "rest": _row(rest), "picks_by_lg": {k: _row(x) for k, x in picks.groupby("lg")},
                "picks": _row(picks), "model": _row(g), "picks7": _row(last(picks, 7)), "picks30": _row(last(picks, 30)), "model30": _row(last(g, 30)),
                "series": _series(picks), "groups": _groups(g), "filters": _filter_table(g), "versions": _versions(g),
                "push_or_void_excluded": int(len(df[df.result.isin(["push", "void"])]))})
    return out
