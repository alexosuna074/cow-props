/* My book: the odds feed carries NJ books only (no Underdog, no Hard Rock, checked 2026-12-14), so you type your own book's number per leg.
   A typed number re-prices that leg: gap, last-10 hit rate, trigger, edge and tier are recomputed AT YOUR NUMBER. A leg your book does not offer is flagged and dropped.
   Nothing from another book is ever silently kept: in "my book only" mode a leg with no typed number is left out and counted. */
const MB_KEY = 'cow_mybook';
const MB = (() => { try { const o = JSON.parse(localStorage.getItem(MB_KEY) || '{}'); return {name: o.name || 'Hard Rock', only: !!o.only, legs: o.legs || {}}; } catch (e) { return {name: 'My book', only: false, legs: {}}; } })();
let MB_V = 0, MB_CACHE = null;
const mbSave = () => { MB_V++; MB_CACHE = null; try { localStorage.setItem(MB_KEY, JSON.stringify(MB)); } catch (e) { /* storage blocked */ } };
const mbActive = () => MB.only || Object.keys(MB.legs).length > 0;
const MB_SINGLE = new Set(['assists', 'rebounds', 'ra']);

/* the same "playable at X, pass at Y" scan the build uses (props_ctx.trigger) so a typed line is judged by the identical rule */
function mbTrigger(vals, proj, L, stat, side) {
  const v = (vals || []).slice(-10); if (v.length < 10) return null;
  const need = MB_SINGLE.has(stat) ? 0.20 : 0.15;
  const ok = l => { const h = v.filter(x => side === 'over' ? x > l : x < l).length / v.length, g = side === 'over' ? (proj - l) / l : (l - proj) / l; return l > 0 && h >= 0.7 && g >= need; };
  const good = []; for (let k = -12; k <= 12; k++) { const l = Math.round((L + 0.5 * k) * 10) / 10; if (l > 0 && ok(l)) good.push(l); }
  if (!good.length) return {line: L, playable: null, passes_now: false};
  return {line: L, playable: side === 'over' ? Math.max(...good) : Math.min(...good), passes_now: ok(L)};
}
const mbTrigFail = t => !!t && t.playable != null && !t.passes_now && Math.abs(t.line - t.playable) <= Math.max(0.5, 0.10 * t.line);

/* the same displayed-score bands as props_rank.apply */
function mbScore(raw, tier, capped, cap, full) {
  if (tier === 2) return Math.min(raw, 59);
  if (capped) return Math.min(raw, cap);
  return full ? Math.min(100, 80 + 0.2 * Math.max(raw, 0)) : Math.min(79.9, 70 + 0.09 * Math.max(raw, 0));
}

/* the app's raw score (score() in props_out.py) recomputed from a leg's chips, probability, edge and price at line L; shared by my-book and the simulator */
function jsRaw(p, m, F, pr, edge, odds, L, side) {
  const all = [...F, ...m.H], passes = all.filter(f => f.pass === true).length, h10n = (p.vals || []).slice(-10), hits = h10n.filter(x => side === 'over' ? x > L : x < L).length;
  const hs = h10n.map(x => side === 'over' ? x - L : L - x).filter(d => d > 0), mgp = hs.length ? (hs.reduce((a, b) => a + b, 0) / hs.length) / Math.max(L, 0.5) : 0;
  const edgeR = edge == null ? 0 : edge, h10 = h10n.length ? hits / h10n.length : 0;
  const sc0 = 100 * (0.30 * (all.length ? passes / all.length : 0) + 0.25 * (0.6 * h10 + 0.4 * Math.min(Math.max(mgp / 0.25, 0), 1)) + 0.30 * ((Math.min(Math.max(edgeR / 0.10, -1), 1) + 1) / 2) + 0.15 * pr);
  const pen = 2 * (m.warns || 0) + (odds != null && odds < -160 ? (-odds - 160) / 15 : 0);
  return Math.round((sc0 * (p.noise != null ? p.noise : 0.9) - pen) * 10) / 10;
}

function mbApply(p) {
  const o = MB.legs[p.id], side = p.side, m = p.m[side];
  if (!o && !MB.only) return p;
  const base = Object.assign({}, p, {mb: {name: MB.name}});
  if (o && o.off) return Object.assign(base, {off: true, tier: 2, tier_label: 'Excluded', veto: ['not offered at ' + MB.name], tier_why: ['not offered at ' + MB.name], score: Math.min(p.score, 59), trig: false, mb: {name: MB.name, off: true}});
  if (!o || o.line == null || isNaN(o.line)) return Object.assign(base, {off: true, noNumber: true, tier: 2, tier_label: 'Excluded', veto: ['no ' + MB.name + ' number entered'], tier_why: ['no ' + MB.name + ' number entered'], score: Math.min(p.score, 59), trig: false, mb: {name: MB.name, missing: true}});
  const L = +o.line, odds = o.odds != null && o.odds !== '' && !isNaN(o.odds) ? +o.odds : null;
  const h10n = (p.vals || []).slice(-10), hits = h10n.filter(x => side === 'over' ? x > L : x < L).length;
  const gap = side === 'over' ? (p.proj - L) / L : (L - p.proj) / L, need = MB_SINGLE.has(p.stat) ? 0.20 : 0.15;
  const f6 = h10n.length >= 10 ? hits / h10n.length >= 0.7 : null, f7 = gap >= need;
  const trig = mbTrigger(p.vals, p.proj, L, p.stat, side), tf = mbTrigFail(trig);
  let pr = L === +p.line ? m.p : pgChance(p, L, side).v;
  if (L !== +p.line && odds != null) { const im = impl(odds); pr = Math.max(im - 0.08, Math.min(im + 0.08, im + 0.5 * (pr - im))); }   // same shrink toward the price as the build
  const edge = odds == null ? null : pr - impl(odds);
  const dec = odds == null ? null : odds > 0 ? 1 + odds / 100 : 1 + 100 / -odds;
  /* F6 / F7 chips re-judged at the typed line, then passes, fails and the raw score recomputed from them (same formula as score() in props_out.py) */
  const F = m.F.map(f => f.id === 'F6' ? Object.assign({}, f, {pass: f6, note: `${hits}/${h10n.length} at ${L}`}) : f.id === 'F7' ? Object.assign({}, f, {pass: f7, note: `Projection ${(+p.proj).toFixed(1)} vs line ${L} = ${(gap * 100).toFixed(0)}% in this direction (need ${(need * 100).toFixed(0)}%)`}) : f);
  const all = [...F, ...m.H], passes = all.filter(f => f.pass === true).length, fails = all.filter(f => f.pass === false).length, full = fails === 0 && !all.some(f => f.pass === null);
  const hs = h10n.map(x => side === 'over' ? x - L : L - x).filter(d => d > 0), mgp = hs.length ? (hs.reduce((a, b) => a + b, 0) / hs.length) / Math.max(L, 0.5) : 0;
  const raw = jsRaw(p, m, F, pr, edge, odds, L, side);
  const nm = Object.assign({}, m, {F, p: pr, odds: odds == null ? null : odds, noPrice: odds == null, edge: edge == null ? -1 : edge, fails, full, gap, ev: dec == null ? 0 : (pr * (dec - 1) - (1 - pr)) * 10, passes,
    margin: Object.assign({}, m.margin, {pct: mgp, hits: hs.length, n: h10n.length, abs: hs.length ? hs.reduce((a, b) => a + b, 0) / hs.length : 0}), trigger: trig, mbHit: [hits, h10n.length]});
  const veto = (p.veto || []).filter(w => !/^(trigger fail|line moved)/.test(w)).concat(tf ? [`trigger fail at ${L}: playable ${trig.playable}`] : []);
  const bReasons = (p.tier_why || []).filter(w => !(p.veto || []).includes(w));
  const tier = veto.length ? 2 : bReasons.length ? 1 : 0, cap = bReasons.some(w => /H3/.test(w)) ? 64 : 69;
  const label = tier === 2 ? 'Excluded' : tier === 1 ? 'Capped' : full ? 'Clean' : 'Minor fail';
  const pm = Object.assign({}, p.m, {[side]: nm});
  const hit = Object.assign({}, p.hit, {[side]: Object.assign({}, p.hit[side], {l10: [hits, h10n.length]})});
  return Object.assign(base, {line: L, m: pm, hit, trig: trig ? !tf : null, tier, tier_label: label, veto, tier_why: veto.concat(bReasons), raw, score: Math.round(mbScore(raw, tier, tier === 1, cap, nm.full) * 10) / 10,
    mb: {name: MB.name, line: L, odds, gap, hits, n: h10n.length, trig, tf, edge, noPrice: odds == null, posted: p.line}});
}

/* every ranked list (Favorites, Parlay) reads this instead of L().props, so a typed number is used everywhere or nowhere */
function effProps() {
  if (!mbActive()) return L().props;
  if (!MB_CACHE || MB_CACHE.v !== MB_V || MB_CACHE.lg !== S.lg) MB_CACHE = {v: MB_V, lg: S.lg, props: L().props.map(mbApply)};
  return MB_CACHE.props;
}

/* the little form on a card */
function mbBox(p) {
  const o = MB.legs[p.id] || {}, base = (L().props.find(x => x.id === p.id)) || p, e = mbActive() ? mbApply(base) : null, r = e && e.mb;
  const res = !r || (!o.line && !o.off) ? '' : o.off ? `<div class="pbwarn">Not offered at ${esc(MB.name)}: left out of every ranked list.</div>` :
    r.noPrice ? `<div class="pbwarn">Enter ${esc(MB.name)}'s price to get the edge; until then this leg stays out of ranked lists.</div>` :
    `<div class="sub">At ${esc(MB.name)} ${base.side === 'over' ? 'O' : 'U'} ${r.line}: gap ${r.gap >= 0 ? '+' : ''}${(r.gap * 100).toFixed(0)}% · last-10 ${r.hits}/${r.n} · edge ${(r.edge * 100).toFixed(1)} pts · trigger ${r.trig ? (r.tf ? 'FAIL at your number (playable ' + r.trig.playable + '): re-priced, not dropped, but not carded' : 'pass at your number') : 'n/a'} · <b>${esc(e.tier_label)}</b>, score ${e.score}${r.line !== +base.line ? ' · rough estimate at your number' : ''}</div>`;
  return `<div class="mbbox" data-nostop="1"><div class="sub"><b>${esc(MB.name)}'s number</b> (posted line here ${num(base.line)}): line <input class="mbin" type="number" step="0.5" data-mbid="${esc(p.id)}" data-mbk="line" value="${o.line ?? ''}"> price <input class="mbin" type="number" step="1" data-mbid="${esc(p.id)}" data-mbk="odds" value="${o.odds ?? ''}" placeholder="-110">
    <label><input type="checkbox" data-mbid="${esc(p.id)}" data-mbk="off" ${o.off ? 'checked' : ''}> not offered</label> ${o.line != null || o.off ? `<button class="chip" data-mbclear="${esc(p.id)}">Clear</button>` : ''}</div>${res}</div>`;
}

function mbPanel() {
  const n = Object.keys(MB.legs).length;
  return `<div class="panel mbpanel"><div class="sub"><b>My book:</b> <input id="mbname" class="mbin" style="width:120px" value="${esc(MB.name)}"> The odds feed has no Underdog or Hard Rock lines, so type your own numbers on any card.
    <label style="margin-left:8px"><input type="checkbox" data-mbonly ${MB.only ? 'checked' : ''}> Use only legs where I typed my book's number</label>${n ? ` <span class="mono">${n} custom</span> <button class="chip" data-mbclearall>Clear all</button>` : ''}</div></div>`;
}

document.addEventListener('change', e => {
  const t = e.target, d = t.dataset || {};
  if (d.mbid) {
    const o = MB.legs[d.mbid] || (MB.legs[d.mbid] = {});
    if (d.mbk === 'off') o.off = t.checked; else o[d.mbk] = t.value === '' ? null : +t.value;
    if (o.line == null && o.odds == null && !o.off) delete MB.legs[d.mbid];
    mbSave(); render(); if ($('#ov').classList.contains('show')) detail();
  } else if (t.id === 'mbname') { MB.name = t.value.trim() || 'Hard Rock'; mbSave(); render(); }
  else if ('mbonly' in d) { MB.only = t.checked; mbSave(); render(); }
});
document.addEventListener('click', e => {
  const t = e.target.closest('[data-mbclear],[data-mbclearall]'); if (!t) return;
  if (t.dataset.mbclear) delete MB.legs[t.dataset.mbclear]; else MB.legs = {};
  mbSave(); render(); if ($('#ov').classList.contains('show')) detail();
});
