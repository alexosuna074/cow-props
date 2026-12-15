/* Game script simulator (NBA). HYPOTHETICAL: nothing here is saved, logged or sent anywhere. It re-judges one game's legs client-side with the same rules as the build:
   F2 (injury impact) from the top-usage teammates' states, F8 (script) from spread and total, F7 (gap) from a re-scaled projection, the trigger scan, the tier rules,
   the score formula and the score bands, then strictEligible() with the user's toggles. What it does NOT do: re-estimate role-weighted usage when a player is forced in or
   out (that needs the build's game-log splits), and it only knows the top-2 usage teammates the build tracked. Projection changes come from two documented rules only:
   pace (half the pace ratio, as in the build) and the backtested spread-minutes rule (+1.2 min for a starter on an 8.5+ favorite, -1.5 for a bench player on an 8.5+ underdog). */
const SIM = {game: null, spread: null, total: null, pace: null, ov: {}};
const SIM_SINGLE = new Set(['assists', 'rebounds', 'ra']);
const SIM_TIER_A = /F1 and F2 both|absorbs usage|^trigger fail|minutes-risk/;

const simGames = () => (L().games || []).filter(g => (L().props || []).some(p => String(p.game) === String(g.id)));
const simBase = g => { const ps = L().props.filter(p => String(p.game) === String(g.id)), c = (ps[0] || {}).ctx || {}; return {spread: g.spread_home, total: g.total, pace: c.pace_proj, ps}; };
function simReset(g) { const b = simBase(g); SIM.game = String(g.id); SIM.spread = b.spread; SIM.total = b.total; SIM.pace = b.pace; SIM.ov = {}; }

/* the minutes rule from the backtest, for a team-perspective spread */
function simMinDelta(p, spreadTeam) {
  const sp = Math.abs(spreadTeam), fav = spreadTeam < 0, starter = !!p.ctx.starter;
  return sp >= 8.5 ? (starter && fav ? 1.2 : (!starter && !fav ? -1.5 : 0)) : 0;
}

/* F8 as in props_filters.py (NBA): returns {pass, warn} */
function simF8(p, spreadTeam, total, over) {
  const c = p.ctx, sp = Math.abs(spreadTeam), fav = spreadTeam < 0, starter = !!c.starter, vol = SIM_SINGLE.has(p.stat);
  const shaky = ((c.pm || {}).proj || 0) < 28 || !!c.min_flag_down || (c.min_trend || 1) < 0.9;
  let ok = true, warn = false;
  if (sp >= 8.5) {
    if (vol) { warn = true; if (shaky) ok = false; else if (starter && fav) ok = false; }
    else if (over && starter && fav) warn = true;
    else if (!over && fav && !starter) warn = true;
  }
  if (total && c.tot_q1 != null && over && total <= c.tot_q1) warn = true;
  if (total && c.tot_q3 != null && !over && total >= c.tot_q3) warn = true;
  if (c.single_book) warn = true;
  return {pass: ok, warn: warn && ok};
}

function simProp(p, sc, g) {
  const side = p.side, over = side === 'over', m = p.m[side], c = p.ctx, selfOv = sc.ov[p.player];
  if (selfOv === 'out') return {gone: true};
  const homeSpread = sc.spread, spreadTeam = p.home ? homeSpread : -homeSpread, baseTeam = c.spread == null ? 0 : c.spread;
  const t2 = (c.top2 || []).map(t => sc.ov[t.name] === 'out' ? Object.assign({}, t, {state: 'out'}) : sc.ov[t.name] === 'in' ? Object.assign({}, t, {state: 'active'}) : t);
  const selfStatus = selfOv === 'in' ? null : c.self_status;
  const outs = t2.filter(t => t.state === 'out'), rets = t2.filter(t => t.state === 'questionable' || t.state === 'returning');
  const f2 = !(selfStatus || (outs.length && !over) || (rets.length && over)), usgOut = Math.max(0, ...outs.map(t => +t.usg || 0));
  const f8 = simF8(p, spreadTeam, sc.total, over);
  // projection: pace (half the ratio, as the build) and the spread-minutes rule
  const lgPace = c.pace_proj && c.pace_mult ? c.pace_proj / c.pace_mult : null;
  const paceF = lgPace && sc.pace ? (1 + (sc.pace / lgPace - 1) * 0.5) / (1 + (c.pace_mult - 1) * 0.5) : 1;
  const pm = (c.pm || {}).proj || 30, minF = (pm + simMinDelta(p, spreadTeam) - simMinDelta(p, baseTeam)) / pm;
  const proj = p.proj * paceF * minF, L = +p.line, gap = over ? (proj - L) / L : (L - proj) / L, need = SIM_SINGLE.has(p.stat) ? 0.20 : 0.15;
  const F = m.F.map(f => f.id === 'F2' ? Object.assign({}, f, {pass: f2, usg_out: usgOut}) : f.id === 'F8' ? Object.assign({}, f, {pass: f8.pass, warn: f8.warn}) : f.id === 'F7' ? Object.assign({}, f, {pass: gap >= need}) : f);
  const all = [...F, ...m.H], passes = all.filter(f => f.pass === true).length, fails = all.filter(f => f.pass === false).length, full = fails === 0 && !all.some(f => f.pass === null);
  const trig = mbTrigger(p.vals, proj, L, p.stat, side), tf = mbTrigFail(trig);
  const f1 = (F.find(f => f.id === 'F1') || {}).pass === false, f2f = !f2;
  const q = selfOv === 'in' ? false : !!p.q;
  const veto = (p.veto || []).filter(w => !SIM_TIER_A.test(w));
  if (f1 && f2f) veto.push('F1 and F2 both fail (no role and injury impact)');
  if (f2f && !over && usgOut >= 25) veto.push(`a ${usgOut.toFixed(0)}%-usage teammate is OUT and he absorbs usage: an under fails`);
  if (tf) veto.push(`trigger fail at ${L}: playable ${trig.playable}`);
  if (q) veto.push('listed with a minutes-risk note');
  const bits = [(f1 !== f2f) ? 1 : 0, p.h3u ? 1 : 0].some(Boolean), cap = p.h3u ? 64 : 69;
  const tier = veto.length ? 2 : bits ? 1 : 0;
  // probability: the build's own p moved by how much the re-scaled projection moves the normal approximation, kept within the build's +-8 points of the price
  const dP = pgChance(Object.assign({}, p, {proj}), L, side).v - pgChance(p, L, side).v, im = impl(m.odds);
  const pr = Math.max(im - 0.08, Math.min(im + 0.08, m.p + dP)), edge = pr - im;
  const raw = jsRaw(p, Object.assign({}, m, {F}), F, pr, edge, m.odds, L, side);
  const nm = Object.assign({}, m, {F, p: pr, edge, gap, passes, fails, full, trigger: trig});
  const sim = Object.assign({}, p, {proj, m: Object.assign({}, p.m, {[side]: nm}), tier, veto, tier_why: veto.slice(), q, trig: trig ? !tf : null, raw, score: Math.round(mbScore(raw, tier, tier === 1, cap, full) * 10) / 10,
    tier_label: tier === 2 ? 'Excluded' : tier === 1 ? 'Capped' : full ? 'Clean' : 'Minor fail'});
  return {sim};
}

function simRun() {
  const g = simGames().find(x => String(x.id) === String(SIM.game)); if (!g) return [];
  const base = new Map(effProps().map(p => [p.id, p]));
  return L().props.filter(p => String(p.game) === String(g.id) && p.m[p.side].edge > -1).map(p => {
    const b = base.get(p.id) || p, r = simProp(p, SIM, g), bOk = strictEligible(b) && b.m[b.side].edge > 0 && b.m[b.side].p >= 0.5;
    if (r.gone) return {p: b, b, bOk, gone: true, flip: bOk ? 'drops' : null};
    const s = r.sim, sOk = strictEligible(s) && s.m[s.side].edge > 0 && s.m[s.side].p >= 0.5;
    return {p: b, s, bOk, sOk, flip: !bOk && sOk ? 'plays' : bOk && !sOk ? 'drops' : null};
  }).sort((x, y) => (y.flip ? 1 : 0) - (x.flip ? 1 : 0) || ((y.s || y.p).score - (x.s || x.p).score));
}

function viewSim() {
  const games = simGames(); if (S.lg !== 'nba') return '<h1>Game script simulator</h1><div class="panel"><div class="sub">The simulator covers NBA games only.</div></div>';
  if (!games.length) return '<h1>Game script simulator</h1><div class="empty">No games with props right now.</div>';
  if (!SIM.game || !games.some(g => String(g.id) === SIM.game)) simReset(games[0]);
  const g = games.find(x => String(x.id) === SIM.game), b = simBase(g), res = simRun();
  const people = [...new Map([...(L().injuries[g.home] || []), ...(L().injuries[g.away] || [])].map(e => [e.name, e])).values()]
    .concat((b.ps.flatMap(p => (p.ctx.top2 || []).map(t => ({name: t.name, status: t.state === 'active' ? 'top-usage teammate' : t.state})))))
  const uniq = [...new Map(people.map(e => [e.name, e])).values()].slice(0, 14);
  const slide = (k, lab, min, max, step, base0) => `<label class="sub" style="display:block;margin:8px 0">${lab}: <b>${SIM[k] == null ? '–' : SIM[k]}</b>${base0 != null && +SIM[k] !== +base0 ? ` <span class="mvb">board: ${base0}</span>` : ''}<input type="range" data-sim="${k}" min="${min}" max="${max}" step="${step}" value="${SIM[k] == null ? base0 : SIM[k]}" style="width:100%"></label>`;
  const flips = res.filter(r => r.flip);
  return `<h1>Game script simulator</h1><div class="warn" style="font-size:14px"><b>HYPOTHETICAL.</b> Everything on this page is simulated. It is not saved, not added to your slip and never written to the pick log. The board you see on the other tabs is unchanged.</div>
  <div class="panel" style="margin-top:12px"><select data-sim="game">${games.map(x => `<option value="${x.id}" ${String(x.id) === SIM.game ? 'selected' : ''}>${esc(x.away)} @ ${esc(x.home)}</option>`).join('')}</select> <button class="chip" data-simreset>Reset to the board</button>
    ${slide('spread', `${esc(g.home)} spread (negative = ${esc(g.home)} favored)`, -20, 20, 0.5, b.spread)}${slide('total', 'Game total', 180, 260, 0.5, b.total)}${b.pace == null ? '' : slide('pace', 'Game pace (possessions)', 90, 106, 0.1, b.pace)}
    <div class="sub">Players (tap to force in / out; "as listed" keeps the board's status):</div><div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px">${uniq.map(e => `<label class="sub" style="border:1px solid var(--line);border-radius:10px;padding:6px 8px">${esc(e.name)} <span class="mono">${esc(e.status)}</span>
      <select data-simov="${esc(e.name)}"><option value="">as listed</option><option value="in" ${SIM.ov[e.name] === 'in' ? 'selected' : ''}>IN</option><option value="out" ${SIM.ov[e.name] === 'out' ? 'selected' : ''}>OUT</option></select></label>`).join('')}</div>
    <div class="sub" style="margin-top:8px">Rules used: F2 from top-usage teammate states, F8 from spread and total, projection re-scaled by pace and the backtested spread-minutes rule, then the build's trigger, tier, score and strict-eligibility rules with your toggles. Forcing a player in or out does not re-estimate usage splits.</div></div>
  <h2 style="margin-top:16px">${flips.length} leg${flips.length === 1 ? '' : 's'} flip vs the current board</h2>
  <div style="overflow-x:auto"><table class="books"><tr><th>Leg</th><th>Board</th><th>Simulated (hypothetical)</th><th></th></tr>${res.slice(0, 60).map(r => { const s = r.s, p = r.p, m = p.m[p.side];
    return `<tr class="${r.flip ? 'steamrow' : ''}"><td data-open="${esc(p.id)}" style="cursor:pointer"><b>${esc(p.player)}</b> ${p.side === 'over' ? 'O' : 'U'} ${num(p.line)} ${esc(p.label)}</td>
      <td>${esc(p.tier_label)} · ${p.score}<br><span class="sub">${r.bOk ? 'PLAY' : 'not a play'}</span></td>
      <td>${r.gone ? '<span class="sub">player OUT in this scenario</span>' : `${esc(s.tier_label)} · ${s.score} <span class="sub">(proj ${s.proj.toFixed(1)} vs ${(+p.proj).toFixed(1)}, chance ${Math.round(s.m[s.side].p * 100)}% vs ${Math.round(m.p * 100)}%)</span><br><span class="sub">${r.sOk ? 'PLAY' : 'not a play'}</span>`}</td>
      <td>${r.flip === 'plays' ? '<span class="tb tb-clean">pass → PLAY</span>' : r.flip === 'drops' ? '<span class="tb tb-excluded">PLAY → pass</span>' : ''}</td></tr>`; }).join('')}</table></div>`;
}

document.addEventListener('change', e => {
  const d = e.target.dataset || {};
  if (d.sim && d.sim !== 'game') { SIM[d.sim] = +e.target.value; render(); }
  else if (d.sim === 'game') { const g = simGames().find(x => String(x.id) === e.target.value); if (g) simReset(g); render(); }
  else if (d.simov != null) { if (e.target.value) SIM.ov[d.simov] = e.target.value; else delete SIM.ov[d.simov]; render(); }
});
document.addEventListener('click', e => { if (e.target.closest('[data-simreset]')) { const g = simGames().find(x => String(x.id) === SIM.game); if (g) simReset(g); render(); } });
