#!/usr/bin/env python3
"""Monthly calibration loop. Refits the shrinkage of the raw model probability toward the market no-vig price (SHRINK) from graded legs,
and reports how well each score component predicts wins. Writes picks/calibration.json; props_build reads SHRINK from it only when the fit
used enough graded legs. Nothing is changed when the sample is too small: the fit says so instead.

Run: python calibrate.py        (scheduled monthly from run_all.sh on the 1st)"""
import datetime as dt
import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
LOG = ROOT / "picks" / "model_log.csv"
OUT = ROOT / "picks" / "calibration.json"
MIN_N = 300            # graded win/loss legs needed before a refit is applied
DEFAULT_SHRINK = 0.5
MAX_EDGE = 0.08


def logloss(y, p):
    p = np.clip(p, 1e-4, 1 - 1e-4)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


COW_ERA_START = "2026-12-15T05:00:00Z"  # midnight ET Dec 15, 2026; pre-Cow legs never refit Cow's model

def fit(df):
    g = df[df.result.isin(["win", "loss"]) & df.raw.notna() & df.fair.notna()]
    if "start" in g:  # real log carries game start; synthetic test frames may not
        g = g[pd.to_datetime(g.start, utc=True, errors="coerce") >= pd.Timestamp(COW_ERA_START)]
    out = {"fitted_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "n": int(len(g)), "min_n": MIN_N, "shrink": DEFAULT_SHRINK, "applied": False}
    if len(g) < 30:
        out["note"] = f"only {len(g)} graded legs with model and market prices; no fit yet (need {MIN_N} to apply)"
        return out
    y = (g.result == "win").astype(float).to_numpy()
    raw, fair = g.raw.to_numpy(float), g.fair.to_numpy(float)
    grid = np.round(np.arange(0.0, 1.01, 0.05), 2)
    ll = {float(k): logloss(y, fair + np.clip(k * (raw - fair), -MAX_EDGE, MAX_EDGE)) for k in grid}
    best = min(ll, key=ll.get)
    out.update({"curve": ll, "best": best, "ll_market_only": ll[0.0], "ll_current": ll[DEFAULT_SHRINK], "ll_best": ll[best]})
    # component check: hit rate by tercile of each score input
    comp = {}
    for c in ("h10", "margin_pct", "pass_ratio", "edge"):
        s = g[c].astype(float)
        if s.notna().sum() >= 30 and s.nunique() > 3:
            q = pd.qcut(s, 3, labels=["low", "mid", "high"], duplicates="drop")
            comp[c] = {str(k): round(float((v.result == "win").mean()), 3) for k, v in g.groupby(q, observed=True)}
    out["components"] = comp
    if len(g) >= MIN_N:
        out["shrink"], out["applied"] = best, True
        out["note"] = f"refit on {len(g)} legs: SHRINK {best} (log loss {ll[best]:.4f} vs {ll[DEFAULT_SHRINK]:.4f} at the default)"
    else:
        out["note"] = f"{len(g)} graded legs: best SHRINK would be {best}, not applied until {MIN_N}"
    return out


def current_shrink():
    """What props_build uses: the applied refit, else the default."""
    try:
        c = json.loads(OUT.read_text())
        return float(c["shrink"]) if c.get("applied") else DEFAULT_SHRINK
    except Exception:
        return DEFAULT_SHRINK


if __name__ == "__main__":
    df = pd.read_csv(LOG) if LOG.exists() else pd.DataFrame(columns=["result", "raw", "fair"])
    for c in ("raw", "fair", "h10", "margin_pct", "pass_ratio", "edge"):
        if c not in df:
            df[c] = np.nan
    res = fit(df)
    tmp = OUT.with_name(OUT.name + ".tmp")
    tmp.write_text(json.dumps(res, indent=1))
    tmp.replace(OUT)
    print(res["note"])
