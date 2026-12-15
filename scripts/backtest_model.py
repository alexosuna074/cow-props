#!/usr/bin/env python3
"""Model backtest on this season's box scores: every rotation player-game is predicted using ONLY games before it, against a synthetic line
(his prior-10 average rounded to the nearest x.5, because historical sportsbook lines are not stored). Compares projection variants on
log loss / Brier of the over-under call and MAE of the projection. Opponent and pace-of-matchup multipliers are left out of every variant
(they need as-of defensive tables), so the comparison is like-for-like.

Usage: python backtest_model.py            -> table of variants vs baseline
       python backtest_model.py --json      -> also writes picks/backtest_model.json"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

import props_data as D
from props_engine import mean, model_probs3, phi

ROOT = Path(__file__).resolve().parent.parent
STATS = ["points", "rebounds", "assists", "threes", "pra", "pr", "pa", "ra"]
MIN_PRIOR = 10


def recency_w(n):
    return np.array([1.8 if (n - 1 - i) < 5 else (1.3 if (n - 1 - i) < 10 else 1.0) for i in range(n)], float)


def prepare():
    r = D.load_nba_rows()
    r["poss_c"] = r.fieldGoalsAttempted + 0.44 * r.freeThrowsAttempted + r.turnovers          # possessions used (usage numerator)
    tg = r.groupby(["gid", "team"]).agg(t_fga=("fieldGoalsAttempted", "sum"), t_fta=("freeThrowsAttempted", "sum"), t_tov=("turnovers", "sum"),
                                         t_orb=("offensiveRebounds", "sum"), t_use=("poss_c", "sum"), date=("date", "first")).reset_index()
    tg["poss"] = tg.t_fga + 0.44 * tg.t_fta - tg.t_orb + tg.t_tov
    # as-of team pace: mean possessions of the team's PREVIOUS games only
    tg = tg.sort_values("date")
    tg["pace_asof"] = tg.groupby("team").poss.transform(lambda s: s.shift().expanding().mean())
    r = r.merge(tg[["gid", "team", "poss", "t_use", "pace_asof"]], on=["gid", "team"], how="left")
    opp = tg[["gid", "team", "pace_asof"]].rename(columns={"team": "opp", "pace_asof": "opp_pace_asof"})
    r = r.merge(opp, on=["gid", "opp"], how="left")
    r["usg"] = r.poss_c / r.t_use.replace(0, np.nan) * 5          # share of team usage x 5 (1.0 = average starter share)
    # who played in each team-game (for teammate-in/out similarity)
    played = r.groupby(["gid", "team"]).pid.apply(set).to_dict()
    return r.sort_values(["date", "gid"]).reset_index(drop=True), played


def mixture_prob(rate, m_mu, m_sd, sd_cond_per_min, line, vals):
    """P(over) integrating the stat over a minutes distribution (7-point quantile grid), 70/30 blend with the empirical rate like the baseline."""
    qs = np.array([-1.5, -1.0, -0.5, 0.0, 0.5, 1.0, 1.5])
    w = np.exp(-qs ** 2 / 2); w /= w.sum()
    ms = np.clip(m_mu + qs * m_sd, 4, 48)
    mu = rate * ms
    sd = np.maximum(sd_cond_per_min * np.sqrt(ms), 0.8 * np.sqrt(np.maximum(mu, 1.0)))
    p_norm = float(np.sum(w * (1 - np.array([phi((line - a) / b) for a, b in zip(mu, sd)]))))
    last = np.array(vals[-20:], float)
    h = (np.sum(last > line) + 2.5) / (len(last) + 5)
    return float(np.clip(0.7 * p_norm + 0.3 * h, 0.02, 0.98)), float(np.sum(w * mu))


def run(variants=None):
    r, played = prepare()
    by = {pid: g.reset_index(drop=True) for pid, g in r.groupby("pid")}
    recs = []
    for pid, g in by.items():
        if len(g) <= MIN_PRIOR:
            continue
        for i in range(MIN_PRIOR, len(g)):
            prior, today = g.iloc[:i], g.iloc[i]
            mn = prior.minutes.astype(float).to_numpy()
            if mean(mn[-10:]) < 20:
                continue
            n = len(prior)
            wr = recency_w(n)
            st_share = float(prior.starter.astype(bool).tail(5).mean())
            exp_starter = st_share >= 0.6
            role_w = np.where(prior.starter.astype(bool).to_numpy() == exp_starter, 1.0, 0.4)
            # role similarity extras: opponent pace tier, and whether his top-2 minutes teammates were present like tonight
            mates = prior.groupby("gid").size()
            team_prior = r[(r.team == today.team) & (r.date < today.date) & (r.pid != pid)]
            top2 = list(team_prior.groupby("pid").minutes.mean().sort_values(ascending=False).head(2).index)
            tonight_in = frozenset(q for q in top2 if q in played.get((today.gid, today.team), set()))
            sim_mates = np.array([1.0 if frozenset(q for q in top2 if q in played.get((gg, tt), set())) == tonight_in else 0.6
                                  for gg, tt in zip(prior.gid, prior.team)])
            tier = lambda x: 0 if pd.isna(x) else (0 if x < 98 else (1 if x < 102 else 2))
            t_tier = tier(today.opp_pace_asof)
            sim_pace = np.array([1.0 if tier(x) == t_tier else 0.8 for x in prior.opp_pace_asof])
            m_proj = 0.5 * mean(mn[-5:]) + 0.3 * mean(mn[-10:]) + 0.2 * mean(mn)
            m_sd = max(float(np.std(mn[-10:])), 3.0)
            usg_tr = (mean(prior.usg.tail(5)) / mean(prior.usg)) if mean(prior.usg) else 1.0
            exp_poss = np.nanmean([today.pace_asof, today.opp_pace_asof]) if pd.notna(today.pace_asof) and pd.notna(today.opp_pace_asof) else np.nan
            for stat in STATS:
                vals = prior[stat].astype(float).tolist()
                line = math.floor(mean(vals[-10:])) + 0.5
                y = float(today[stat])
                if y == line:
                    continue
                over = y > line
                v = np.array(vals, float)
                out = {"stat": stat, "y": y, "line": line, "over": over, "pg": f"{pid}-{i}"}
                w0 = wr * role_w
                mu0 = float((w0 * v).sum() / w0.sum())
                out["base"] = (mu0, model_probs3(vals, mu0, line, stat)[0])
                # V1 minutes distribution
                rate = float((w0 * v).sum() / (w0 * mn).sum()) if (w0 * mn).sum() else 0.0
                resid = v[-20:] - rate * mn[-20:]
                sdc = max(float(np.std(resid)) / math.sqrt(max(mean(mn[-20:]), 1.0)), 0.05)
                p1, mu1 = mixture_prob(rate, m_proj, m_sd, sdc, line, vals)
                out["minutes_dist"] = (mu1, p1)
                # V1b minutes distribution, shape only: keep the baseline mean, split the baseline spread into a minutes part and a per-minute part
                sd_b = model_probs3(vals, mu0, line, stat)[3]
                sd_min = (mu0 / m_proj) * m_sd if m_proj > 0 else 0.0
                sd_c = math.sqrt(max(sd_b ** 2 - sd_min ** 2, (0.5 * sd_b) ** 2))
                qs = np.array([-1.5, -1.0, -0.5, 0.0, 0.5, 1.0, 1.5]); wq = np.exp(-qs ** 2 / 2); wq /= wq.sum()
                mus = mu0 * np.clip(1 + qs * m_sd / max(m_proj, 1), 0.15, 1.8)
                pn = float(np.sum(wq * (1 - np.array([phi((line - a) / sd_c) for a in mus]))))
                last = v[-20:]; hh = (np.sum(last > line) + 2.5) / (len(last) + 5)
                out["minutes_shape"] = (mu0, float(np.clip(0.7 * pn + 0.3 * hh, 0.02, 0.98)))
                # V2 role similarity (teammates in/out + opponent pace tier) on top of recency/role
                w2 = w0 * sim_mates * sim_pace
                mu2 = float((w2 * v).sum() / w2.sum())
                out["role_sim"] = (mu2, model_probs3(vals, mu2, line, stat)[0])
                # V3 usage trend (scoring stats only)
                mu3 = mu0 * (1 + float(np.clip(0.5 * (usg_tr - 1), -0.15, 0.15))) if stat in ("points", "threes", "pra", "pr", "pa") else mu0
                out["usage_trend"] = (mu3, model_probs3(vals, mu3, line, stat)[0])
                # V4 pace-adjusted possessions: per-possession rate x expected game possessions
                pp = prior.poss.to_numpy(float)
                if not np.isnan(exp_poss) and np.all(pp > 0):
                    rate_p = float((w0 * v).sum() / (w0 * pp).sum())
                    mu4 = mu0 * (1 + 0.5 * (rate_p * exp_poss / mu0 - 1)) if mu0 > 0 else mu0       # damped like the live pace multiplier
                else:
                    mu4 = mu0
                out["pace_poss"] = (mu4, model_probs3(vals, mu4, line, stat)[0])
                mu5 = mu2 * (mu4 / mu0) if mu0 > 0 else mu2
                out["role_sim+pace"] = (mu5, model_probs3(vals, mu5, line, stat)[0])
                recs.append(out)
    return recs


def score(recs, key):
    y = np.array([r["over"] for r in recs], float)
    p = np.clip(np.array([r[key][1] for r in recs]), 1e-4, 1 - 1e-4)
    mu = np.array([r[key][0] for r in recs])
    act = np.array([r["y"] for r in recs])
    return {"n": len(recs), "logloss": float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p))), "brier": float(np.mean((p - y) ** 2)),
            "mae": float(np.mean(np.abs(mu - act))), "acc": float(np.mean((p > 0.5) == (y == 1)))}


KEYS = ["base", "minutes_dist", "minutes_shape", "role_sim", "usage_trend", "pace_poss", "role_sim+pace"]


def ll(r, key):
    p = min(max(r[key][1], 1e-4), 1 - 1e-4)
    return -math.log(p) if r["over"] else -math.log(1 - p)


def diff_se(recs, key):
    """Standard error of the log-loss difference vs base, clustered by player-game (the 8 stats of one game are not independent)."""
    if key == "base":
        return 0.0
    d = pd.DataFrame({"pg": [r["pg"] for r in recs], "d": [ll(r, key) - ll(r, "base") for r in recs]})
    c = d.groupby("pg").d.sum()
    return float(c.std(ddof=1) * math.sqrt(len(c)) / len(d))


def report(recs):
    rows = []
    b = score(recs, "base")
    for k in KEYS:
        s = score(recs, k)
        se = diff_se(recs, k)
        rows.append({"variant": k, **s, "se_d": se, "d_logloss": s["logloss"] - b["logloss"], "d_brier": s["brier"] - b["brier"], "d_mae_pct": (s["mae"] / b["mae"] - 1) * 100})
    by_stat = {}
    for st in STATS:
        sub = [r for r in recs if r["stat"] == st]
        bb = score(sub, "base")
        by_stat[st] = {k: round(score(sub, k)["logloss"] - bb["logloss"], 5) for k in KEYS[1:]}
    return rows, by_stat


if __name__ == "__main__":
    recs = run()
    rows, by_stat = report(recs)
    df = pd.DataFrame(rows)
    pd.set_option("display.width", 200)
    print(df.to_string(index=False, float_format=lambda x: f"{x:.5f}"))
    print("\nlog-loss change vs baseline by stat (negative = better):")
    print(pd.DataFrame(by_stat).T.to_string(float_format=lambda x: f"{x:+.5f}"))
    if "--json" in sys.argv:
        (ROOT / "picks" / "backtest_model.json").write_text(json.dumps({"overall": rows, "by_stat": by_stat}, indent=1))
