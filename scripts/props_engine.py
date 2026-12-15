"""Prop model + the user's standing filters (hard filters F1-F8 and house rules).

All numbers come from our own collected data; nothing here invents a line. Probabilities are model estimates, not
guarantees. Rank convention everywhere: soft_rank 30 (of 30) = the SOFTEST defense for that position/stat,
soft_rank 1 = toughest (matches how the reference cards phrase it)."""
import math
import re
import unicodedata

import numpy as np


def norm(n):
    n = unicodedata.normalize("NFKD", str(n)).encode("ascii", "ignore").decode().lower()
    n = re.sub(r"[^a-z ]", "", n)
    return re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", n).replace("  ", " ").strip()


def phi(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def dec(odds):
    return 1 + (odds / 100 if odds > 0 else 100 / -odds)


def imp(odds):
    return 100 / (odds + 100) if odds > 0 else -odds / (-odds + 100)


def ev10(p, odds):
    return round(p * 10 * (dec(odds) - 1) - (1 - p) * 10, 2)


DEFAULT_SD = {"points": 6.5, "rebounds": 2.8, "assists": 2.0, "threes": 1.3, "pra": 8.5, "pr": 7.5, "pa": 7.0,
              "ra": 3.8, "stocks": 1.4, "steals": 0.9, "blocks": 0.9, "turnovers": 1.3}


LOW_COUNT = {"steals", "blocks", "threes", "turnovers", "stocks", "passing_tds", "passing_interceptions"}


def mean(a):
    return float(np.mean(a)) if len(a) else float("nan")


def project(vals, minutes, opp_mult, pace_mult):
    """Season-heavy blend (L10 15%, L5 15%, season 70%) nudged by opponent position softness and pace.
    Backtested on this season's player-games (rotation players, prior games only): ~2% lower error than the old 40/30/30 blend with a minutes-trend
    multiplier, which over-weighted recent noise. Minutes-first (minutes x per-minute rate) gained only ~1%, so it is not used."""
    v = np.array(vals, float)
    base = 0.15 * mean(v[-10:]) + 0.15 * mean(v[-5:]) + 0.70 * mean(v)
    return base * (1 + (opp_mult - 1) * 0.5) * (1 + (pace_mult - 1) * 0.5)


def _sd_cut(sd, cut):
    """Remove the part of the spread that comes from minutes (it is added back by integrating over the minutes range), never below 60% of it."""
    return math.sqrt(max(sd * sd - cut * cut, (0.6 * sd) ** 2)) if cut else sd


def model_probs(vals, proj, line, stat, sd_cut=0.0):
    v = np.array(vals, float)
    sd_emp = float(np.std(v[-20:], ddof=1)) if len(v) >= 8 else DEFAULT_SD.get(stat, 3.0)
    sd = _sd_cut(max(sd_emp, 0.8 * math.sqrt(max(proj, 1.0)), 0.7), sd_cut)
    p_norm = 1 - phi((line - proj) / sd)
    if stat in LOW_COUNT and proj < 8:           # discrete, right-skewed stats: blend in a Poisson tail
        k = int(math.floor(line))
        lam = max(proj, 0.05)
        cdf = sum(math.exp(-lam) * lam ** i / math.factorial(i) for i in range(k + 1))
        p_norm = 0.5 * p_norm + 0.5 * (1 - cdf)
    last = v[-20:]
    h = (np.sum(last > line) + 2.5) / (len(last) + 5) if len(last) else 0.5      # smoothed empirical hit rate
    p = 0.7 * p_norm + 0.3 * h
    return float(np.clip(p, 0.02, 0.98)), sd


def model_probs3(vals, proj, line, stat, sd_cut=0.0):
    """(p_over, p_under, p_push, sd). Non-integer lines cannot push, so p_under = 1 - p_over there. On integer lines the exact-line mass is split out:
    the normal is continuity-corrected (over = X >= line+1, under = X <= line-1) and blended 70/30 with the smoothed empirical frequencies of the last 20 games,
    the same recipe as model_probs."""
    if float(line) != int(line):
        p, sd = model_probs(vals, proj, line, stat, sd_cut)
        return p, 1 - p, 0.0, sd
    v = np.array(vals, float)
    sd_emp = float(np.std(v[-20:], ddof=1)) if len(v) >= 8 else DEFAULT_SD.get(stat, 3.0)
    sd = _sd_cut(max(sd_emp, 0.8 * math.sqrt(max(proj, 1.0)), 0.7), sd_cut)
    n_over = 1 - phi((line + 0.5 - proj) / sd)
    n_under = phi((line - 0.5 - proj) / sd)
    last = v[-20:]
    k = len(last)
    e_over = (np.sum(last > line) + 1.5) / (k + 5) if k else 1 / 3
    e_under = (np.sum(last < line) + 1.5) / (k + 5) if k else 1 / 3
    po = float(np.clip(0.7 * n_over + 0.3 * e_over, 0.01, 0.98))
    pu = float(np.clip(0.7 * n_under + 0.3 * e_under, 0.01, 0.98))
    tot = po + pu
    if tot > 0.99:                      # keep a sensible push mass (an integer line always has some)
        po, pu = po * 0.99 / tot, pu * 0.99 / tot
    return po, pu, 1 - po - pu, sd


def model_probs_minutes(vals, proj, line, stat, m_base, sd_min):
    """Same as model_probs3 but integrated over a minutes range instead of one point estimate: three Gauss-Hermite nodes (0, +-sqrt(3) sd, weights 2/3, 1/6, 1/6) on minutes,
    stat projection scaled in proportion to minutes at each node, and the minutes-driven part of the spread removed inside each node so it is not counted twice.
    Matters most for bench players, whose minutes (not their rate) decide the over/under. Returns (p_over, p_under, p_push, sd) like model_probs3."""
    if not m_base or not sd_min or m_base <= 0 or sd_min <= 0:
        return model_probs3(vals, proj, line, stat)
    po = pu = pp = 0.0
    sd0 = None
    for z, w in ((0.0, 2 / 3), (math.sqrt(3), 1 / 6), (-math.sqrt(3), 1 / 6)):
        mk = max(m_base + z * sd_min, 4.0)
        pk = proj * mk / m_base
        a, b, c, s = model_probs3(vals, pk, line, stat, sd_cut=pk * sd_min / m_base)
        po, pu, pp = po + w * a, pu + w * b, pp + w * c
        sd0 = s if z == 0 else sd0
    return po, pu, pp, sd0


def hit(vals, line, n, over=True):
    v = np.array(vals[-n:], float) if n else np.array(vals, float)
    if not len(v):
        return None
    k = int(np.sum(v > line)) if over else int(np.sum(v < line))
    return [k, len(v)]
