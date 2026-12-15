/* Correlation-aware slip maths. Legs are tied together with a Gaussian copula: each leg's hit probability is its model probability, and the legs' latent
   scores move together by a correlation matrix. Where the project's game logs give enough shared games (15+) the correlation is ESTIMATED from them and shrunk toward a
   default by n/(n+30); otherwise it is a labelled DEFAULT. Nothing is silently invented: every pair says "estimated from N games" or "default".
   Defaults (conservative, not fitted): same player different markets 0.15, with named exceptions below; teammates 0.05; opponents in the same game 0.10 (pace/total); different games 0. */
const CB_KEY = 'cow_bookpay';
const CB = (() => { try { const o = JSON.parse(localStorage.getItem(CB_KEY) || '{}'); return {pay: o.pay || ''}; } catch (e) { return {pay: ''}; } })();
const cbSave = () => { try { localStorage.setItem(CB_KEY, JSON.stringify(CB)); } catch (e) { /* storage blocked */ } };

const CB_COMBO = {pra: ['points', 'rebounds', 'assists'], pr: ['points', 'rebounds'], pa: ['points', 'assists'], ra: ['rebounds', 'assists']};
const CB_DEF = {'points|threes': 0.55, 'points|rebounds': 0.10, 'points|assists': 0.20, 'assists|rebounds': 0.05, 'steals|points': 0.05};

/* default raw-stat correlation for two markets of the same player */
function cbDefaultSame(a, b) {
  const k = [a, b].sort().join('|');
  if (CB_DEF[k] != null) return CB_DEF[k];
  const ca = CB_COMBO[a], cb = CB_COMBO[b];
  if (ca && ca.includes(b)) return b === 'points' ? 0.85 : 0.60;      // a combo that contains the other leg's stat
  if (cb && cb.includes(a)) return a === 'points' ? 0.85 : 0.60;
  if (ca && cb) return ca.some(x => cb.includes(x)) ? (ca.includes('points') && cb.includes('points') ? 0.85 : 0.70) : 0.30;
  if (ca && b === 'threes') return ca.includes('points') ? 0.50 : 0.15;
  if (cb && a === 'threes') return cb.includes('points') ? 0.50 : 0.15;
  return 0.15;
}

function cbPearson(xs, ys) {
  const n = xs.length; if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}
/* the two players' stat values in the games both appear in (dates are YYYYMMDD in the logs), last 40 shared games */
function cbShared(a, b) {
  const mb = new Map((b.dates || []).map((d, i) => [d, b.vals[i]])), xs = [], ys = [];
  (a.dates || []).forEach((d, i) => { if (mb.has(d)) { xs.push(a.vals[i]); ys.push(mb.get(d)); } });
  return [xs.slice(-40), ys.slice(-40)];
}

/* correlation of the two LEGS' raw stat series, with where it came from. side signs are applied later. */
function corrPair(a, b) {
  if (String(a.game) !== String(b.game)) return {rho: 0, kind: 'different games', label: 'different games: independent', n: 0, def: false};
  const samePlayer = String(a.pid) === String(b.pid), sameTeam = a.team === b.team;
  const def = samePlayer ? cbDefaultSame(a.stat, b.stat) : sameTeam ? 0.05 : 0.10;
  const kind = samePlayer ? `same player, ${a.stat} and ${b.stat}` : sameTeam ? 'same game, teammates' : 'same game, opponents (pace and total)';
  const [xs, ys] = (samePlayer || sameTeam) ? cbShared(a, b) : [[], []];      // opponents only meet a few times a season, so no log estimate exists: default
  const r = xs.length >= 15 ? cbPearson(xs, ys) : null;
  if (r == null) return {rho: def, kind, label: `${kind}: ${def.toFixed(2)} (default${xs.length ? `, only ${xs.length} shared games` : ''})`, n: xs.length, def: true};
  const w = xs.length / (xs.length + 30), rho = Math.max(-0.9, Math.min(0.95, w * r + (1 - w) * def));
  return {rho, kind, label: `${kind}: ${rho.toFixed(2)} (estimated from ${xs.length} games, shrunk toward the ${def.toFixed(2)} default)`, n: xs.length, def: false, raw: r};
}

/* inverse normal cdf (Acklam) and a seeded generator so the same slip always gives the same number */
function cbInv(p) {
  p = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572],
    c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - 0.02425) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
function cbRng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function cbNormal(rng) { let u = 0; while (u === 0) u = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng()); }
function cbChol(R) {
  for (let lam = 0; lam <= 1; lam += 0.1) {                 // if the matrix is not positive definite, blend toward the identity until it is
    const n = R.length, L = Array.from({length: n}, () => new Array(n).fill(0)); let ok = true;
    const M = R.map((row, i) => row.map((v, j) => i === j ? 1 : (1 - lam) * v));
    for (let i = 0; i < n && ok; i++) for (let j = 0; j <= i; j++) { let s = M[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]; if (i === j) { if (s <= 1e-9) { ok = false; break; } L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j]; }
    if (ok) return {L, lam};
  }
  return null;
}

/* legs: [{p, side}] -> naive and correlation-adjusted probability that every leg hits, plus each pair's correlation and joint chance */
function corrJoint(legs, N = 40000) {
  const n = legs.length, pr = legs.map(({p, side}) => p.m[side].p), sg = legs.map(x => x.side === 'over' ? 1 : -1);
  const naive = pr.reduce((a, b) => a * b, 1);
  const R = Array.from({length: n}, () => new Array(n).fill(0)), info = {};
  for (let i = 0; i < n; i++) { R[i][i] = 1; for (let j = 0; j < i; j++) { const c = corrPair(legs[i].p, legs[j].p); R[i][j] = R[j][i] = c.rho * sg[i] * sg[j]; info[i + '|' + j] = c; } }
  if (n < 2) return {naive, adj: naive, pairs: [], defaults: false, shrunk: 0};
  const ch = cbChol(R); if (!ch) return {naive, adj: naive, pairs: [], defaults: false, shrunk: 1};
  const th = pr.map((p, i) => sg[i] === 1 ? cbInv(1 - p) : cbInv(p)), rng = cbRng(12345), z = new Array(n), x = new Array(n);
  const both = Array.from({length: n}, () => new Array(n).fill(0)); let all = 0;
  for (let s = 0; s < N; s++) {
    for (let i = 0; i < n; i++) z[i] = cbNormal(rng);
    const hit = new Array(n);
    for (let i = 0; i < n; i++) { let v = 0; for (let k = 0; k <= i; k++) v += ch.L[i][k] * z[k]; x[i] = v; hit[i] = sg[i] === 1 ? v > th[i] : v < th[i]; }
    if (hit.every(Boolean)) all++;
    for (let i = 0; i < n; i++) if (hit[i]) for (let j = 0; j < i; j++) if (hit[j]) both[i][j]++;
  }
  const pairs = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
    const c = info[i + '|' + j]; if (!c.rho) continue;
    const pj = both[i][j] / N, low = Math.min(pr[i], pr[j]);
    pairs.push({a: legs[i].p, b: legs[j].p, sa: legs[i].side, sb: legs[j].side, info: c, joint: pj, naive: pr[i] * pr[j], ratio: pj / low, redundant: pj / low >= 0.9});
  }
  return {naive, adj: Math.max(all / N, 1e-6), pairs, defaults: pairs.some(q => q.info.def), shrunk: ch.lam};
}

const cbAm = dec => dec >= 2 ? '+' + Math.round((dec - 1) * 100) : '-' + Math.round(100 / (dec - 1));

/* the slip's correlation panel */
function corrBlock(legs, stake) {
  if (legs.length < 2) return '<div class="sub" style="margin-top:8px">Add a second leg to see the correlation-adjusted chance.</div>';
  const J = corrJoint(legs), fair = 1 / J.adj, pay = parseFloat(CB.pay), ok = pay > 1, ev = ok ? J.adj * pay - 1 : null;
  const red = J.pairs.filter(q => q.redundant);
  return `<div class="mbbox" style="margin-top:10px"><div class="kv">
    <div><span class="mono">Naive (legs multiplied)</span><b>${(J.naive * 100).toFixed(1)}%</b></div><div><span class="mono">Correlation-adjusted</span><b class="${J.adj >= J.naive ? 'hg' : 'hr'}">${(J.adj * 100).toFixed(1)}%</b></div>
    <div><span class="mono">Fair payout at adjusted chance</span><b>${fair.toFixed(2)}x (${cbAm(fair)})</b></div>
    <div><span class="mono">Payout my book offers</span><b><input id="bookpay" class="mbin" type="number" step="0.1" min="1" value="${esc(CB.pay)}" placeholder="e.g. 6"> x</b></div>
    <div><span class="mono">EV per $1</span><b class="${ev == null ? '' : ev >= 0 ? 'hg' : 'hr'}">${ev == null ? 'enter payout' : (ev >= 0 ? '+' : '−') + '$' + Math.abs(ev).toFixed(2)}</b></div></div>
    ${ok ? `<div class="sub">EV uses the adjusted chance: ${(J.adj * 100).toFixed(1)}% × ${pay}x − 1. Naive would say ${((J.naive * pay - 1) >= 0 ? '+' : '−')}$${Math.abs(J.naive * pay - 1).toFixed(2)}, which ${J.naive > J.adj ? 'overstates' : 'understates'} it.</div>` : '<div class="sub">Type the payout multiplier your book shows for this slip (Underdog, Hard Rock and PrizePicks are not in the odds feed).</div>'}
    ${red.map(q => `<div class="warn" style="background:#33121a;color:#ffb59d;border-color:#b03a3a">${esc(q.a.player)} ${esc(q.a.label)} and ${esc(q.b.player)} ${esc(q.b.label)} move together so closely that both hit ${(q.joint * 100).toFixed(0)}% of the time vs ${(Math.min(q.a.m[q.sa].p, q.b.m[q.sb].p) * 100).toFixed(0)}% for the weaker one alone: the pair adds almost no payout value over the stronger leg.</div>`).join('')}
    <details style="margin-top:6px"><summary class="sub">Correlations used${J.defaults ? ' (some are defaults)' : ''}</summary>${J.pairs.map(q => `<div class="sub">${esc(q.a.player)} ${esc(q.a.label)} ${q.sa} × ${esc(q.b.player)} ${esc(q.b.label)} ${q.sb}: ${esc(q.info.label)}</div>`).join('') || '<div class="sub">All legs are in different games: treated as independent.</div>'}
      ${J.shrunk ? `<div class="sub">The matrix was not valid, so it was blended ${Math.round(J.shrunk * 100)}% toward independence.</div>` : ''}</details>
    ${typeof kellyHtml === 'function' ? kellyHtml(J.adj, ok ? pay : null) : ''}</div>`;
}

/* a leg's badge when it shares a game with another leg in the slip */
function corrBadge(p, legs) {
  const mates = legs.filter(x => x.p.id !== p.id && String(x.p.game) === String(p.game));
  return mates.length ? `<span class="mvb" title="Shares a game with ${esc(mates.map(x => x.p.player).join(', '))}">⛓ correlated: ${mates.length} same-game leg${mates.length > 1 ? 's' : ''}</span>` : '';
}

/* repeat leg or both sides of the same prop: blocked, with the reason */
function slipBlock(lg, q) {
  const dup = SLIP.legs.find(x => x.lg === lg && x.id === q.id);
  if (!dup) return null;
  return dup.side === q.side ? `${q.player} ${q.label} is already on your slip.` : `You already have ${q.player} ${q.label} on the other side: both sides of one prop can't be on a slip.`;
}

document.addEventListener('change', e => { if (e.target.id === 'bookpay') { CB.pay = e.target.value; cbSave(); renderSlip(); } });
