const DET_OPEN = new Set();
document.addEventListener('toggle', e => { const d = e.target; if (d && d.dataset && d.dataset.dk) { d.open ? DET_OPEN.add(d.dataset.dk) : DET_OPEN.delete(d.dataset.dk); } }, true);
/* Top 5 with user parameters + Matchups tab. Uses the same eligibility and caps as the server pick (props_out.pick_top). */
const TP_DEF = {mk: [], side: 'any', hit: 0, pass: 0, price: -10000, edge: 0, gap: 0, game: 'all', soft: false, n: 5, where: 'all', view: 'cards', book: '', strict: true, minPass: 11, hideQ: true, hideH3: true, trigOnly: true};
let TP = (() => { try { return Object.assign({}, TP_DEF, JSON.parse(localStorage.getItem('cow_tp') || '{}')); } catch (e) { return Object.assign({}, TP_DEF); } })();
const tpSave = () => LS.set('cow_tp', JSON.stringify(TP));
const tpIsDefault = () => JSON.stringify(Object.assign({}, TP, {view: 'x'})) === JSON.stringify(Object.assign({}, TP_DEF, {view: 'x'}));
const softFor = p => p.allowed && p.allowed.rank && (p.side === 'over' ? p.allowed.rank > p.allowed.n - 10 : p.allowed.rank <= 10);
const gapOf = p => p.line ? (p.side === 'over' ? (p.proj - p.line) / p.line : (p.line - p.proj) / p.line) : 0;

/* ONE eligibility rule for every ranked list in the app (Favorites, Matchups, Ask, the Claude top_props tool). Mirrors strict_ok in props_rank.py and the user's toggles:
   strict mode, min filters passed, hide questionable, hide H3-fail unders, trigger-pass only. A leg that is Out is never eligible. Strict OFF is the user's own choice to see vetoed legs. */
function strictEligible(p) {
  const m = p.m[p.side];
  if (p.cow && p.cow.gates.length) return false;   // Cow hard gates: banned, trigger fail, minutes risk, cold-shooter under, juice
  if (p.status && p.status.s === 'Out') return false;
  if (!TP.strict) return true;
  const waived = w => (/minutes-risk/.test(w) && !TP.hideQ) || (/^trigger fail/.test(w) && !TP.trigOnly);
  if (p.tier === 2 && !(p.veto || []).every(waived)) return false;
  if (TP.hideQ && p.q) return false;
  if (TP.hideH3 && p.h3u) return false;
  if (TP.trigOnly && p.trig === false) return false;
  const n = [...m.F, ...m.H].filter(f => f.pass !== null).length;
  return m.passes >= Math.ceil(TP.minPass * n / 12);
}
const rankScore = p => (TP.strict ? p.score : p.raw) || 0;

function tpPick(forceSide) {
  let notOffered = 0;
  const pool = effProps().filter(p => {
    const m = p.m[p.side], h = ratio(p.hit[p.side].l10), nF = m.F.length + m.H.length;
    if (!(m.edge > 0 && m.p >= 0.5) || (p.status && p.status.s === 'Out')) return false;
    if (!strictEligible(p)) return false;
    if (TP.mk.length && !TP.mk.includes(p.stat)) return false;
    const sd = forceSide || TP.side; if (sd !== 'any' && p.side !== sd) return false;
    if (TP.hit && (h == null || h < TP.hit / 100)) return false;
    if (TP.pass === 100 ? !m.full : m.passes / nF < TP.pass / 100) return false;
    const [bo, posted] = bookOdds(p), be = bookEdge(p);
    if (TP.book && !posted) { notOffered++; return false; }            // not offered at that book: flagged below, never silently kept at another book's number
    if (bo < TP.price) return false;
    if ((TP.book ? be : m.edge) < TP.edge / 100 || (TP.book && be <= 0) || gapOf(p) < TP.gap / 100) return false;
    if (TP.game !== 'all' && String(p.game) !== TP.game) return false;
    if (TP.soft && !softFor(p)) return false;
    if (TP.where === 'home' && !p.home) return false;
    if (TP.where === 'away' && p.home) return false;
    return true;
  });
  tpPick.notOffered = notOffered; tpPick.mbOut = mbActive() ? effProps().filter(p => p.off).length : 0;
  const cap = TP.mk.length && TP.mk.length < 3 ? 99 : (TP.n > 5 ? 3 : 2), out = [], seen = new Set(), pg = {}, pm = {};
  while (out.length < TP.n) {
    let best = null, bs = -1e9, bn = [];
    for (const c of pool) {
      if (seen.has(c.pid) || (pg[c.game] || 0) >= 2 || (pm[c.stat] || 0) >= cap) continue;
      let s = rankScore(c); const notes = [];
      for (const k of out) if (k.game === c.game) {
        if (k.stat === c.stat && k.side === c.side) { s -= 25; notes.push({level: 'heavy', text: `same game, market and direction as ${k.player}`}); }
        else { s -= 4; notes.push({level: 'mild', text: `same game as ${k.player}`}); }
      }
      if (s > bs) { best = c; bs = s; bn = notes; }
    }
    if (!best) break;
    out.push(Object.assign({}, best, {corr: bn, score_adj: Math.round(bs * 10) / 10})); seen.add(best.pid); pg[best.game] = (pg[best.game] || 0) + 1; pm[best.stat] = (pm[best.stat] || 0) + 1;
  }
  return {picks: out, pool: pool.length};
}

function tpToggles() {
  const seg = (key, opts) => `<span class="seg">${opts.map(([k, n]) => `<button class="chip ${String(TP[key]) === String(k) ? 'on' : ''}" data-tpset="${key}" data-v="${k}">${n}</button>`).join('')}</span>`;
  return `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:8px 0 4px">${seg('n', [[5, 'Top 5'], [10, 'Top 10']])}${seg('where', [['all', 'All'], ['home', 'Home'], ['away', 'Away']])}${seg('view', [['cards', 'Cards'], ['graph', 'Graphs']])}</div>`;
}

function favGraphs(picks) {
  if (!picks.length) return '<div class="empty">No leg meets these settings.</div>';
  const sc = p => (p.score_adj != null ? p.score_adj : p.score) || 0, mx = Math.max(...picks.map(sc), 1);
  const bars = picks.map((p, i) => { const m = p.m[p.side], w = Math.max(4, sc(p) / mx * 100);
    return `<div style="display:grid;grid-template-columns:22px 1fr;gap:8px;align-items:center;margin:6px 0" data-open="${esc(p.id)}"><b class="mono">${i + 1}</b><div>
      <div style="display:flex;justify-content:space-between" class="sub"><span><b>${esc(p.player)}</b> ${p.side === 'over' ? 'O' : 'U'} ${p.line} ${esc(p.label)} <span class="mono">${p.home ? 'HOME' : 'AWAY'} vs ${esc(p.opp)}</span></span><span>model ${Math.round(m.p * 100)}% · edge ${(((TP.book ? bookEdge(p) : null) ?? m.edge) * 100).toFixed(1)}% · ${fmtOdds(bookOdds(p)[0])}${TP.book ? ' @ ' + esc(TP.book) : ''}</span></div>
      <div style="background:var(--line);border-radius:6px;height:14px"><div style="width:${w}%;height:14px;border-radius:6px;background:linear-gradient(90deg,var(--pink),var(--cyan))"></div></div>
      <div style="margin-top:4px">${tinyBars(p.vals, p.line, p.side, p.opps)}</div></div></div>`; }).join('');
  return `<div class="panel"><h2>Score and last-10 results</h2><div class="sub">Bar length = score. Small bars = last games vs the line (lit = cleared the line on his side).</div>${bars}</div>`;
}

function tpPanel() {
  const sel = (id, v, opts) => `<select data-tp="${id}">${opts.map(([k, n]) => `<option value="${k}" ${String(v) === String(k) ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
  const mks = STATS().map(([s, n]) => `<button class="chip ${TP.mk.includes(s) ? 'on' : ''}" data-tpmk="${esc(s)}">${esc(n)}</button>`).join('');
  return `<div style="margin-top:8px">${mbPanel()}${rankToggles()}${bookSelect()}<div style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0">${mks}</div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center" class="sub">
  <details style="width:100%"><summary class="sub" style="cursor:pointer">More filters</summary><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px">
  Over / under ${sel('side', TP.side, [['any', 'Any'], ['over', 'Overs'], ['under', 'Unders']])}
  Hit rate, last 10 ${sel('hit', TP.hit, [[0, 'Any'], [50, '50%+'], [60, '60%+'], [70, '70%+'], [80, '80%+']])}
  Checks passed ${sel('pass', TP.pass, [[0, 'Any'], [70, '70%+'], [85, '85%+'], [100, 'All pass']])}
  Worst price ${sel('price', TP.price, [[-10000, 'Any'], [-200, '−200 or better'], [-150, '−150 or better'], [-130, '−130 or better'], [100, 'Plus money']])}
  Edge over the book ${sel('edge', TP.edge, [[0, 'Any +'], [2, '2%+'], [4, '4%+'], [6, '6%+']])}
  Projection gap ${sel('gap', TP.gap, [[0, 'Any'], [10, '10%+'], [15, '15%+'], [20, '20%+']])}
  Game ${sel('game', TP.game, [['all', 'All'], ...upcomingGames(L()).map(g => [String(g.id), `${g.away} @ ${g.home}`])])}
  <label><input type="checkbox" data-tpsoft ${TP.soft ? 'checked' : ''}> Easy matchups only</label></div></details>
  ${tpIsDefault() ? '' : '<button class="chip" data-tpreset>Reset to recommended</button>'}</div></div>`;
}

function viewMatch() {
  const rows = effProps().filter(p => { const m = p.m[p.side], h = ratio(p.hit[p.side].l10);
    return strictEligible(p) && m.edge > 0 && m.p >= 0.55 && softFor(p) && h != null && h >= 0.6 && gapOf(p) >= 0.1 && !(p.status && p.status.s === 'Out') && !m.H.some(f => f.pass === false); })
    .map(p => { const m = p.m[p.side], a = p.allowed, soft = p.side === 'over' ? a.rank / a.n : 1 - (a.rank - 1) / a.n;
      return {p, s: 40 * soft + 100 * Math.min(gapOf(p), 0.4) + 40 * ratio(p.hit[p.side].l10) + 150 * m.edge}; })
    .sort((x, y) => y.s - x.s);
  const best = [], seen = new Set();
  for (const r of rows) if (!seen.has(r.p.pid)) { seen.add(r.p.pid); best.push(r.p); if (best.length >= 12) break; }
  const card = p => { const m = p.m[p.side], a = p.allowed, h = p.hit[p.side].l10, opp = (p.h2h.vals || []);
    const why = [`${esc(p.opp)} ranks ${a.rank}/${a.n} vs ${esc(p.ctx.dvp_label || p.pos)}s on ${esc(p.label)} (allows ${a.val} vs league ${a.lg}) — ${p.side === 'over' ? 'soft' : 'tough'} for this side`,
      `Projection ${p.proj.toFixed(1)} vs line ${p.line} (${(gapOf(p) * 100).toFixed(0)}% gap) · L10 ${h[0]}/${h[1]}`,
      opp.length ? `Vs ${esc(p.opp)} this season: ${opp.join(', ')}` : '', esc(p.script || '')].filter(Boolean);
    return `<article class="card ok" data-open="${esc(p.id)}"><div style="display:flex;gap:10px;align-items:center">${avatar(p)}<div><b>${esc(p.player)}</b> <span class="sub">${esc(p.team)} vs ${esc(p.opp)}</span><div>${p.side === 'over' ? 'Over' : 'Under'} ${p.line} ${esc(p.label)} · ${oddsTxt(p, m)} · model ${Math.round(m.p * 100)}% ${tierBadge(p)} ${ageBadge(p)} <span class="sub">${scoreTxt(p, p.score_adj)}</span></div></div></div>
    <ul class="sub" style="margin:8px 0 0 16px;padding:0">${why.map(w => `<li>${w}</li>`).join('')}</ul><div style="text-align:center;margin-top:8px"><button class="chip" data-slip="${esc(p.id)}">＋ Add to my slip</button></div></article>`; };
  return `<h1>Matchups I like</h1><div class="sub">Legs where the opponent is soft for the recommended side (bottom-10 defense vs his position), the projection clears the line by 10%+, he hit 60%+ of his last 10, the model shows an edge, and no house rule fails. One leg per player, best first. Model estimate, not advice.</div>
  <div class="cards">${best.map(card).join('') || '<div class="empty">No matchup clears every bar today.</div>'}</div>`;
}

document.addEventListener('change', e => {
  const d = e.target.dataset || {};
  if (d.tp) { const v = e.target.value; TP[d.tp] = ['side', 'game', 'book'].includes(d.tp) ? v : +v; tpSave(); render(); }
  else if ('tpsoft' in d) { TP.soft = e.target.checked; tpSave(); render(); }
});
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tpmk],[data-tpreset],[data-tpset]'); if (!t) return;
  if (t.dataset.tpset) { const k = t.dataset.tpset, v = t.dataset.v; TP[k] = k === 'n' ? +v : v; }
  else if (t.dataset.tpmk) { const k = t.dataset.tpmk; TP.mk = TP.mk.includes(k) ? TP.mk.filter(x => x !== k) : [...TP.mk, k]; }
  else TP = Object.assign({}, TP_DEF);
  tpSave(); render();
});

/* ---- book selector: grade every leg at one book's price (the model probability stays; edge and EV are recomputed at that book) ---- */
function bookOdds(p) {   // [odds, posted] for the selected book, else the best price
  if (!TP.book) return [p.m[p.side].odds, true];
  const b = (p.books || []).find(x => x[0] === TP.book);
  const o = b ? b[p.side === 'over' ? 1 : 2] : null;
  return o == null ? [p.m[p.side].odds, false] : [o, true];
}
const bookEdge = p => { const [o, ok] = bookOdds(p); return ok ? p.m[p.side].p - impl(o) : null; };
function allBooks() { const c = {}; L().props.forEach(p => (p.books || []).forEach(b => { c[b[0]] = (c[b[0]] || 0) + 1; })); return Object.entries(c).sort((a, b) => b[1] - a[1]).map(x => x[0]); }
function bookSelect() {
  return `<span class="sub">Grade at <select data-tp="book"><option value="">Best price (any book)</option>${allBooks().map(b => `<option ${TP.book === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></span>${TP.book ? `<div class="warn" style="flex-basis:100%">Legs are priced at <b>${esc(TP.book)}</b>. A leg that book doesn't post at this number is dropped. If its line differs from the number shown, re-grade before betting — the model's edge applies only at the line displayed.</div>` : ''}`;
}

/* ---- slip extras: weakest leg, fair odds, same-game correlation, copy ---- */
function slipExtras(legs) {
  if (!legs.length) return '';
  const probs = legs.map(({p, side}) => p.m[side].p), all = probs.reduce((a, b) => a * b, 1);
  const weak = legs.reduce((w, l) => (l.p.m[l.side].p < w.p.m[w.side].p ? l : w), legs[0]);
  const fairDec = 1 / all, fairAm = fairDec >= 2 ? '+' + Math.round((fairDec - 1) * 100) : '-' + Math.round(100 / (fairDec - 1));
  const by = {}; legs.forEach(({p, side}) => (by[p.game] = by[p.game] || []).push(`${p.player.split(' ').slice(-1)[0]} ${side}`));
  const cor = Object.values(by).filter(a => a.length > 1).map(a => a.join(' + '));
  return `<div class="sub" style="margin-top:8px"><b>Weakest leg:</b> ${esc(weak.p.player)} ${esc(weak.side)} ${num(weak.p.line)} (${Math.round(weak.p.m[weak.side].p * 100)}%)<br><b>Combined probability:</b> ${(all * 100).toFixed(1)}% · <b>Fair odds:</b> ${fairAm}${cor.length ? `<br><span class="hr">Correlated (same game): ${esc(cor.join('; '))}</span>` : ''}</div>
  <button class="chip" data-copyslip style="margin-top:6px">Copy slip</button>`;
}
document.addEventListener('click', e => {
  if (!e.target.closest('[data-copyslip]')) return;
  const txt = slipLegs().map(({p, side}) => `${p.player} ${side} ${num(p.line)} ${p.label} (${p.team} ${p.home ? 'vs' : '@'} ${p.opp}) ${fmtOdds(p.m[side].odds)}`).join('\n');
  const b = e.target.closest('[data-copyslip]');
  (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => { b.textContent = 'Copied ✓'; }, () => { window.prompt('Copy your slip:', txt); });
});

/* ---- injury watch: every status that touches the legs shown (own status, teammates, opponents), plus late changes ---- */
function injWatch(picks) {
  const l = L(), rows = [];
  picks.forEach(p => {
    const own = p.status ? `${esc(p.player)} is <b>${esc(p.status.s)}</b> — ${esc(p.status.note || '')}` : null;
    const notes = ((p.ctx && p.ctx.inj_notes) || []).slice(0, 3).map(esc);
    if (own || notes.length) rows.push(`<div class="inj"><span class="s q">${esc(p.team)}</span><div><b>${esc(p.player)}</b> ${p.side === 'over' ? 'O' : 'U'} ${num(p.line)} ${esc(p.label)}${own ? `<div class="hr">${own}</div>` : ''}${notes.map(n => `<div class="sub">${n}</div>`).join('')}</div></div>`);
  });
  const teams = new Set(picks.flatMap(p => [p.team, p.opp])), conf = [];
  teams.forEach(t => ((l.injuries || {})[t] || []).forEach(e => { if (e.conflict) conf.push(`${esc(t)} ${esc(e.name)}`); }));
  const when = (D.meta.generated || '').replace('T', ' ');
  return `<div style="margin-top:8px"><div class="sub">Status of every player that touches these legs. Feed fetched ${esc(when)}; re-check the Injuries tab and team news right before tip.</div>
  ${conf.length ? `<div class="warn">Conflicting reports (feed says Out, the report says questionable) — treated as <b>unverified, not out</b>: ${conf.join(', ')}. Confirm before betting anything that depends on them.</div>` : ''}
  ${rows.join('') || '<div class="sub" style="margin-top:6px">No listed injuries affect these legs.</div>'}</div>`;
}

/* ---- Favorites: best overs and best unders side by side ---- */
function favSections(picks) {
  const body = list => TP.view === 'graph' ? favGraphs(list) : `<div class="cards">${list.map((p, i) => propCard(p, i)).join('') || '<div class="empty">No leg meets these settings.</div>'}</div>`;
  const gaps = L().props.filter(x => x.line).map(x => (x.proj - x.line) / x.line), bias = gaps.length ? gaps.reduce((u, v) => u + v, 0) / gaps.length : 0;
  const lean = Math.abs(bias) >= 0.03 ? `<div class="sub">Note: projections average ${(Math.abs(bias) * 100).toFixed(1)}% ${bias < 0 ? 'below' : 'above'} posted lines today, which tilts picks toward ${bias < 0 ? 'unders' : 'overs'}; the Record tab will show whether that is right.</div>` : '';
  const nb = () => tpPick.mbOut ? `<div class="sub">${tpPick.mbOut} legs are left out because ${esc(MB.name)} does not offer them or you have not typed its number.</div>` : TP.book && tpPick.notOffered ? `<div class="sub">${tpPick.notOffered} legs are not offered at ${esc(TP.book)} and are hidden (never shown at another book's number).</div>` : '';
  /* Default view = the engine's Cow picks, all of them, in rank order.
     Recomputing via tpPick caps (2/game, 2/market) hid real picks
     (Dec 17: Oubre over 1.5 threes capped out, overs buried). */
  if (tpIsDefault()) return `${lean}<h2 style="margin-top:18px">Cow picks — all ${picks.length}, ranked</h2>${body(picks)}`;
  if (TP.side !== 'any') return lean + nb() + body(picks);
  const o = tpPick('over').picks, no1 = tpPick.notOffered, u = tpPick('under').picks; tpPick.notOffered += no1;
  return `${lean}${nb()}<h2 style="margin-top:18px;color:var(--green)">▲ Best overs</h2>${body(o)}<h2 style="margin-top:26px;color:var(--red)">▼ Best unders</h2>${body(u)}`;
}


/* ---- 5-year history (history-players.js): any player vs any team, and vs
   similar ranked defenses / playstyles. Shared by Players tab + Ask Cow. ---- */
const HIST = () => window.COW_HISTORY_PLAYERS || {players: {}, teams: {}, seasons: []};
const HIST_STATS = {points: g => g.pts, rebounds: g => g.reb, assists: g => g.ast,
  threes: g => g.tpm, pra: g => g.pts + g.reb + g.ast, pr: g => g.pts + g.reb,
  pa: g => g.pts + g.ast, ra: g => g.reb + g.ast, steals: g => g.stl,
  blocks: g => g.blk, turnovers: g => g.tov};
const HIST_LABELS = {points: 'Points', rebounds: 'Rebounds', assists: 'Assists',
  threes: '3-Pointers Made', pra: 'Pts+Reb+Ast', pr: 'Pts+Reb', pa: 'Pts+Ast',
  ra: 'Reb+Ast', steals: 'Steals', blocks: 'Blocks', turnovers: 'Turnovers'};
const histSeason = d => { const y = +String(d).slice(0, 4), m = +String(d).slice(4, 6);
  const start = m >= 8 ? y : y - 1; return start + '-' + String(start + 1).slice(2); };
function histPlayer(pid) { return HIST().players[String(pid)] || null; }
function histGames(pid, mode, opp, stat) {
  /* mode: 'opp' | 'defense' | 'style'. Returns {games (oldest first, last 10),
     gp (total meetings for opp mode), teams (similar list), profile}. */
  const hp = histPlayer(pid); if (!hp || !opp) return null;
  const teams = mode === 'opp' ? [opp] : ((HIST().teams[opp] || {})[mode] || []);
  if (!teams.length) return null;
  let games = [];
  teams.forEach(t => ((hp.vs[t] || {}).g || []).forEach(r => games.push({
    date: r[0], season: histSeason(r[0]), opp: t, home: !!r[1], min: r[2],
    pts: r[3], reb: r[4], ast: r[5], tpm: r[6], stl: r[7], blk: r[8], tov: r[9]})));
  games.sort((a, b) => a.date - b.date);
  games = games.slice(-10);
  const f = HIST_STATS[stat] || HIST_STATS.points;
  games.forEach(g => { g.v = f(g); g.pra = g.pts + g.reb + g.ast; });
  return {games, teams, gp: mode === 'opp' ? ((hp.vs[opp] || {}).gp || 0) : games.length,
          profile: HIST().teams[opp] || null, hp};
}
function histWindows(games) {
  const out = {};
  [3, 5, 10].forEach(n => { const w = games.slice(-n); if (!w.length) return;
    const avg = k => Math.round(w.reduce((a, g) => a + g[k], 0) / w.length * 10) / 10;
    out['l' + n] = {n: w.length, v: avg('v'), pts: avg('pts'), reb: avg('reb'),
                    ast: avg('ast'), tpm: avg('tpm'), pra: avg('pra'), min: avg('min')}; });
  return out;
}
function histBlock(pid, mode, opp, stat, line, side) {
  /* Chart + L3/L5/L10 + game rows for a history view; honest empty state. */
  const rec = histGames(pid, mode, opp, stat);
  const label = HIST_LABELS[stat] || stat;
  if (!rec || !rec.games.length)
    return {rec, html: `<div class="empty">No ${mode === 'opp' ? 'past meetings vs ' + esc(opp) : 'games vs teams similar to ' + esc(opp)} in the 5-year history for this player — unverified, not zero.</div>`};
  const games = rec.games, w = histWindows(games);
  const winTxt = ['l3', 'l5', 'l10'].filter(k => w[k]).map(k =>
    `<div><b>${w[k].v}</b><span>${k.toUpperCase()} avg ${esc(label)} (n=${w[k].n}) · ${w[k].pts} pts · ${w[k].reb} reb · ${w[k].ast} ast · ${w[k].tpm} 3pm · ${w[k].pra} PRA · ${w[k].min} min</span></div>`).join('');
  const hit = games.filter(g => side === 'over' ? g.v > line : g.v < line).length;
  const rows = games.slice().reverse().map(g =>
    `<tr><td>${fmtDate(g.date)}</td><td>${esc(g.season)}</td><td>${g.home ? 'vs' : '@'} ${esc(g.opp)}</td><td>${g.min}</td><td><b>${g.pts}</b></td><td>${g.reb}</td><td>${g.ast}</td><td>${g.tpm}</td><td>${g.pra}</td></tr>`).join('');
  const head = mode === 'opp'
    ? `${rec.gp} past meetings vs ${esc(opp)} in the 5-year history (chart: last ${games.length})`
    : `Last ${games.length} vs ${mode === 'defense' ? 'defenses ranked similar to' : 'playstyles similar to'} ${esc(opp)} (${esc(rec.teams.join(', '))})` +
      (rec.profile ? ` · ${esc(opp)} defense rank ${rec.profile.def_rank}/30 (${rec.profile.def_rtg} pts/100)` : '');
  return {rec, hit, html: `<div class="sub">${head} · went ${side} ${line} ${esc(label)} in <b>${hit} of ${games.length}</b></div>
    <div class="hits" style="margin-top:10px">${winTxt}</div>
    <div style="overflow-x:auto;margin-top:10px">${barChart({vals: games.map(g => g.v), labels: games.map(g => (g.home ? 'vs ' : '@ ') + g.opp), dates: games.map(g => g.date), line, side, n: 10})}</div>
    <div style="overflow-x:auto;margin-top:10px"><table class="books"><tr><th>Date</th><th>Season</th><th>Opp</th><th>Min</th><th>Pts</th><th>Reb</th><th>Ast</th><th>3pm</th><th>PRA</th></tr>${rows}</table></div>
    <div class="sub" style="margin-top:8px">Regular season only, ESPN box scores ${(HIST().seasons || []).join(', ')}. ${esc(HIST().method || '')}.</div>`};
}

/* ---- Player graphs tab: search a player, pick the market, toggle the last 5/10/15/20, home/away, line and side ---- */
const PG = {pid: '', stat: '', n: 10, split: 'all', line: null, side: 'over', q: '', team: '', chart: 'recent', opp: ''};
const pgProps = () => L().props.filter(p => String(p.pid) === String(PG.pid));
function pgFilter(p) {
  const idx = p.vals.map((_, i) => i).filter(i => PG.split === 'all' || (PG.split === 'away') === String(p.opps[i]).startsWith('@'));
  const take = idx.slice(-PG.n);
  return {vals: take.map(i => p.vals[i]), labels: take.map(i => p.opps[i]), dates: take.map(i => p.dates[i]), mins: take.map(i => (p.mins || [])[i]), total: idx.length};
}
function pgChart(p, line, side, n, split) {
  const f = pgFilter(Object.assign({}, p)), hit = f.vals.filter(x => side === 'over' ? x > line : x < line).length, push = f.vals.filter(x => x === line).length;
  const avg = f.vals.length ? f.vals.reduce((a, b) => a + b, 0) / f.vals.length : 0;
  return {f, hit, push, avg, html: f.vals.length ? `<div style="overflow-x:auto">${barChart({vals: f.vals, labels: f.labels, dates: f.dates, line, side, n: 99})}</div>` : '<div class="empty">No games in this split.</div>'};
}
const ncdf = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; };
/* chance of clearing a line: the app's own model number at the posted line, a normal approximation around the projection at any other line */
function pgChance(p, line, side) {
  if (+line === +p.line && p.m && p.m[side]) return {v: p.m[side].p, note: 'the app model, adjusted for the price'};
  const sd = Math.max(+p.sd || 0, 0.5), lo = Math.floor(line + 1e-9), hi = Math.ceil(line - 1e-9);
  const over = 1 - ncdf((lo + 0.5 - p.proj) / sd), under = ncdf((hi - 0.5 - p.proj) / sd);
  return {v: side === 'over' ? over : under, note: 'rough estimate at your line from the projection'};
}
function viewPG() {
  const players = [...new Map(L().props.map(p => [String(p.pid), p])).values()].sort((a, b) => a.player.localeCompare(b.player));
  const ps = PG.pid ? pgProps() : [];
  let prop = ps.find(x => x.stat === PG.stat) || ps.sort((a, b) => (b.score || 0) - (a.score || 0))[0];
  if (prop && prop.stat !== PG.stat) { PG.stat = prop.stat; PG.line = null; }
  const line = PG.line != null ? PG.line : (prop ? prop.line : 0);
  const sel = players.find(x => String(x.pid) === String(PG.pid));
  const seg = (k, opts) => `<span class="seg">${opts.map(([v, n]) => `<button class="chip ${String(PG[k]) === String(v) ? 'on' : ''}" data-pg="${k}" data-v="${v}">${n}</button>`).join('')}</span>`;
  const teams = [...new Set([...slateTeams(L()), ...L().props.map(x => x.team)])].sort();
  const roster = PG.team ? players.filter(x => x.team === PG.team) : [];
  let out = `<h1>Player graphs</h1><div class="sub">Start typing a name or team — matches appear as you type. Or browse by team. Green bars cleared the line on your side, red bars missed.</div>
  <div style="margin:10px 0;position:relative;max-width:420px"><input id="pgq" autocomplete="off" placeholder="Type a name or team…" value="${esc(PG.q || '')}" style="width:100%"><div id="pgres" class="pgres">${pgResults(PG.q || '')}</div></div>
  <div style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0">${teams.map(t => `<button class="chip ${PG.team === t ? 'on' : ''}" data-pgteam="${esc(t)}">${esc(t)}</button>`).join('')}</div>
  ${roster.length ? `<div class="panel" style="margin:8px 0"><h2>${esc(PG.team)}</h2><div style="display:flex;flex-wrap:wrap;gap:8px">${roster.map(x => `<button class="chip ${String(x.pid) === String(PG.pid) ? 'on' : ''}" data-pgpick="${esc(x.pid)}" style="display:flex;align-items:center;gap:6px">${avatar(x)}${esc(x.player)}</button>`).join('')}</div></div>` : ''}`;
  const hp = PG.pid ? histPlayer(PG.pid) : null;
  if (!prop && hp) {
    /* History-only profile: no posted prop tonight, chart vs any opponent. */
    const stat = HIST_STATS[PG.stat] ? PG.stat : 'points'; PG.stat = stat;
    const opp = PG.opp || Object.keys(HIST().teams).find(t => t !== hp.team) || '';
    const avgLine = Math.round((hp.season_avg[stat] || 0) * 2) / 2;
    const hline = PG.line != null ? PG.line : avgLine;
    const mode = PG.chart === 'recent' ? 'opp' : PG.chart;
    const hb = histBlock(PG.pid, mode, opp, stat, hline, PG.side);
    out += `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:8px">${seg('stat', ['points', 'rebounds', 'assists', 'threes', 'pra'].map(x => [x, HIST_LABELS[x]]))}${seg('chart', [['opp', 'Vs team'], ['defense', 'Similar ranked defense'], ['style', 'Similar playstyle']])}${seg('side', [['over', 'Over'], ['under', 'Under']])}
    <label class="sub">Opponent <select id="pgopp">${Object.keys(HIST().teams).sort().map(t => `<option ${t === opp ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="panel"><b>${esc(hp.player)}</b> <span class="sub">${esc(hp.team)} · ${esc(hp.pos || '')} · no posted prop tonight — 5-year history vs ${esc(opp)}</span>
    <div class="sub">${esc(HIST_LABELS[stat])} line <input id="pgline" type="number" step="0.5" value="${hline}" style="width:70px"> (season average ${hp.season_avg[stat]}, n=${hp.season_gp})</div>${hb.html}</div>`;
    return out;
  }
  if (!prop) return out + (roster.length ? '' : PG.team ? `<div class="empty">No published props for ${esc(PG.team)} on this slate — their lines were single-book/unverified and excluded. The game is still on the Games tab.</div>` : '<div class="empty">Pick a player or a team above.</div>');
  const r = pgChart(prop, line, PG.side, PG.n, PG.split), ch = pgChance(prop, line, PG.side);
  const opp = PG.opp || prop.opp;
  const hb = PG.chart !== 'recent' ? histBlock(prop.pid, PG.chart, opp, prop.stat, line, PG.side) : null;
  out += `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:8px">${seg('stat', ps.map(x => [x.stat, x.label]))}${seg('chart', [['recent', 'Last games'], ['opp', 'Vs ' + opp], ['defense', 'Similar ranked defense'], ['style', 'Similar playstyle']])}${PG.chart === 'recent' ? seg('n', [[5, 'L5'], [10, 'L10'], [15, 'L15'], [20, 'L20'], [99, 'All']]) + seg('split', [['all', 'All'], ['home', 'Home'], ['away', 'Away']]) : `<label class="sub">Opponent <select id="pgopp">${Object.keys(HIST().teams).sort().map(t => `<option ${t === opp ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`}${seg('side', [['over', 'Over'], ['under', 'Under']])}</div>
  <div class="panel"><div style="display:flex;align-items:center;gap:10px">${avatar(prop)}<div><b>${esc(prop.player)}</b> <span class="sub">${esc(prop.team)} ${prop.home ? 'vs' : '@'} ${esc(prop.opp)} tonight</span><div class="sub">${esc(prop.label)} line <input id="pgline" type="number" step="0.5" value="${line}" style="width:70px"> (posted ${num(prop.line)})</div></div></div>
  <div class="kv" style="margin:10px 0"><div><span class="mono">Hit ${PG.side}</span><b class="${r.f.vals.length && r.hit / r.f.vals.length >= .5 ? 'hg' : 'hr'}">${r.hit}/${r.f.vals.length}${r.f.vals.length ? ' · ' + Math.round(r.hit / r.f.vals.length * 100) + '%' : ''}</b></div><div><span class="mono">Chance it hits (${PG.side})</span><b class="${ch.v >= .5 ? 'hg' : 'hr'}">${pct(ch.v)}</b><span class="sub">${esc(ch.note)}; ${PG.side === 'over' ? 'under' : 'over'} ${pct(pgChance(prop, line, PG.side === 'over' ? 'under' : 'over').v)}</span></div><div><span class="mono">Average</span><b>${r.avg.toFixed(1)}</b></div><div><span class="mono">Model projection</span><b>${prop.proj.toFixed(1)}</b></div>${r.push ? `<div><span class="mono">Pushes</span><b>${r.push}</b></div>` : ''}</div>${hb ? hb.html : r.html}</div>`;
  return out;
}
/* type-ahead: word-prefix matches rank first (first name, last name, team), then anywhere-in-name; updates only the result list so typing keeps focus */
function pgResults(q) {
  q = q.trim().toLowerCase(); if (!q) return '';
  const uniq = [...new Map(L().props.map(p => [String(p.pid), p])).values()];
  const score = p => { const n = p.player.toLowerCase(), words = n.split(/[\s.'-]+/); let sc = 0;
    if (n.startsWith(q)) sc = 100; else if (words.some(w => w.startsWith(q))) sc = 80; else if (p.team.toLowerCase() === q) sc = 70; else if (p.team.toLowerCase().startsWith(q)) sc = 40; else if (n.includes(q)) sc = 30;
    return sc ? sc - Math.min(n.length, 30) / 100 : 0; };
  const r = uniq.map(p => [score(p), p]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 8);
  const seen = new Set(r.map(([, p]) => String(p.pid)));
  const hist = Object.entries(HIST().players).filter(([pid, hp]) => !seen.has(pid))
    .map(([pid, hp]) => [score({player: hp.player, team: hp.team}), {pid, player: hp.player, team: hp.team, histOnly: true}])
    .filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, Math.max(0, 8 - r.length));
  const all = [...r, ...hist];
  return all.length ? all.map(([, p]) => `<button class="pgitem" data-pgpick="${esc(p.pid)}">${p.histOnly ? '' : avatar(p)}<span><b>${esc(p.player)}</b> <span class="sub">${esc(p.team)}${p.histOnly ? ' · history only (no prop tonight)' : ' ' + (p.home ? 'vs' : '@') + ' ' + esc(p.opp)}</span></span></button>`).join('') : '<div class="sub" style="padding:8px">No player matches.</div>';
}
document.addEventListener('input', e => { if (e.target.id === 'pgq') { PG.q = e.target.value; const el = $('#pgres'); if (el) el.innerHTML = pgResults(PG.q); } });
document.addEventListener('keydown', e => { if (e.target.id === 'pgq' && e.key === 'Enter') { const b = document.querySelector('#pgres [data-pgpick]'); if (b) b.click(); } });
document.addEventListener('change', e => { if (e.target.id === 'pgline') { PG.line = +e.target.value; render(); } if (e.target.id === 'pgopp') { PG.opp = e.target.value; render(); } });
document.addEventListener('click', e => {
  const t = e.target.closest('[data-pgpick],[data-pgteam]'); if (!t) return;
  if (t.dataset.pgteam) { PG.team = PG.team === t.dataset.pgteam ? '' : t.dataset.pgteam; render(); return; }
  PG.pid = String(t.dataset.pgpick); PG.stat = ''; PG.line = null; PG.q = ''; PG.chart = 'recent'; PG.opp = ''; render(); window.scrollTo(0, 0);
});
document.addEventListener('click', e => {
  const t = e.target.closest('[data-pg]'); if (!t) return;
  const k = t.dataset.pg, v = t.dataset.v; PG[k] = k === 'n' ? +v : v; if (k === 'stat' || k === 'side') PG.line = k === 'stat' ? null : PG.line; render();
});

/* ---- Ask tab: plain-English questions answered from the data in this app (no outside lookups, nothing invented) ---- */
const ASK = {q: '', html: '', ai: '', err: '', busy: false};
const ASK_TEAMS = {cleveland:'CLE','san antonio':'SA',denver:'DEN',portland:'POR',boston:'BOS','new york':'NY',miami:'MIA',milwaukee:'MIL',minnesota:'MIN',dallas:'DAL',houston:'HOU',phoenix:'PHX',sacramento:'SAC',utah:'UTAH',oklahoma:'OKC',chicago:'CHI',detroit:'DET',indiana:'IND',atlanta:'ATL',charlotte:'CHA',toronto:'TOR',orlando:'ORL',washington:'WSH',brooklyn:'BKN',philadelphia:'PHI','golden state':'GS','new orleans':'NO',memphis:'MEM',lakers:'LAL',knicks:'NY',warriors:'GS',celtics:'BOS',heat:'MIA',bucks:'MIL',wolves:'MIN',timberwolves:'MIN',nuggets:'DEN',spurs:'SA',cavs:'CLE',cavaliers:'CLE',blazers:'POR',sixers:'PHI','76ers':'PHI',hornets:'CHA',raptors:'TOR',magic:'ORL',hawks:'ATL',bulls:'CHI',pistons:'DET',pacers:'IND',nets:'BKN',wizards:'WSH',mavs:'DAL',mavericks:'DAL',rockets:'HOU',clippers:'LAC',grizzlies:'MEM',pelicans:'NO',suns:'PHX',kings:'SAC',jazz:'UTAH',thunder:'OKC',pistons:'DET',cavaliers:'CLE',spurs:'SA',trailblazers:'POR','trail blazers':'POR',wolves:'MIN',mavs:'DAL',sixers:'PHI',dubs:'GS',celts:'BOS',knickerbockers:'NY'};
const ASK_STATS = [['pra',/\bpra\b|pts\+reb\+ast|points rebounds (and )?assists/],['pr',/\bpr\b|pts\+reb|points (and )?rebounds/],['pa',/\bpa\b|pts\+ast|points (and )?assists/],['ra',/\bra\b|reb\+ast|rebounds (and )?assists/],
 ['threes',/three|3s\b|3-?pt|3-pointer|triples|3pm/],['rebounds',/rebound|rebs?\b|\breb\b|boards/],['assists',/assist|\bast\b|dimes/],
 ['passing_yards',/passing yards|pass yards/],['passing_tds',/passing (td|touchdown)/],['passing_interceptions',/interception|\bint\b/],
 ['rushing_yards',/rushing yards|rush yards/],['receiving_yards',/receiving yards|rec yards/],['receptions',/reception|catches/],
 ['carries',/carr(y|ies)|rush attempts/],['completions',/completion/],['attempts',/pass attempts/],
 ['steals',/steal/],['blocks',/block/],['points',/point|\bpts\b|scor/]];
const askNorm = x => String(x||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9. ]/g,' ').replace(/\s+/g,' ').trim();
function askLev(a,b){const m=a.length,n=b.length;if(Math.abs(m-n)>3)return 9;const d=Array.from({length:m+1},(_,i)=>[i,...Array(n).fill(0)]);for(let j=0;j<=n;j++)d[0][j]=j;for(let i=1;i<=m;i++)for(let j=1;j<=n;j++)d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));return d[m][n];}
function askFindPlayer(q){
  const pool=[...(L().ask_players||[])];
  const seen=new Set(pool.map(p=>askNorm(p.player)));
  effProps().forEach(p=>{if(!seen.has(askNorm(p.player)))pool.push({pid:p.pid,player:p.player,team:p.team,pos:p.pos,dates:p.dates,opps:p.opps,mins:p.mins,stats:{}});});
  Object.entries(HIST().players||{}).forEach(([pid,hp])=>{if(hp&&(hp.player||hp.name)&&!seen.has(askNorm(hp.player||hp.name))){pool.push({pid,player:(hp.player||hp.name),team:hp.team,pos:hp.pos,dates:[],opps:[],mins:[],stats:{}});seen.add(askNorm(hp.player||hp.name));}});
  let best=null,bs=0;
  for(const p of pool){const f=askNorm(p.player),parts=f.split(' '),last=parts[parts.length-1];let sc=0;
    if(q.includes(f))sc=100;else if(last.length>=3&&new RegExp('\\b'+last+'\\b').test(q))sc=85;
    else if(parts[0].length>=4&&new RegExp('\\b'+parts[0]+'\\b').test(q)&&q.includes(last.slice(0,4)))sc=70;
    else{for(const w of q.split(' ')){if(w.length>=5&&askLev(w,last)<=2)sc=Math.max(sc,60-askLev(w,last)*5);}}
    if(sc>bs){bs=sc;best=p;}}
  return bs>=50?best:null;
}
function askVals(p,st){
  const s=p.stats||{};
  if(s[st])return s[st];
  const sum=(...ks)=>ks.every(k=>s[k])?s[ks[0]].map((_,i)=>ks.reduce((a,k)=>a+s[k][i],0)):null;
  if(st==='pra')return sum('points','rebounds','assists');
  if(st==='pr')return sum('points','rebounds');
  if(st==='pa')return sum('points','assists');
  if(st==='ra')return sum('rebounds','assists');
  const prop=effProps().find(x=>String(x.pid)===String(p.pid)&&x.stat===st);
  return prop?prop.vals:null;
}
function askAnswer(q0){
  const q=askNorm(q0).replace(/\b(how does|how did|what does|what did|show me|tell me|give me|against|versus|playing|play|do|does|did|perform|performs|history|stats|average|averages|in his|his|the|a|an)\b/g,' ').replace(/\s+/g,' ').trim(); if(!q)return '';
  if(/\blos angeles\b/.test(q)&&!/lakers|clippers/.test(q))return `<div class="warn">Los Angeles could be the Lakers or the Clippers — say which team and I'll answer for that one.</div>`;
  const props=effProps(), st=(ASK_STATS.find(([,re])=>re.test(q))||[])[0];
  const nm=/last (\d+)/.exec(q), n=/season|all games|this year/.test(q)?99:(nm?+nm[1]:10);
  const split=/\bhome\b/.test(q)?'home':/\baway\b|\broad\b/.test(q)?'away':'all';
  let tm=null; for(const [alias,code] of Object.entries(ASK_TEAMS)) if(new RegExp('\\b'+alias+'\\b').test(q))tm=code;
  if(!tm){const codes=[...new Set([...props.flatMap(p=>[p.team,p.opp]),...Object.keys(L().injuries||{}),...(L().ask_players||[]).map(p=>p.team)])];
    tm=codes.find(t=>new RegExp('\\b'+String(t).toLowerCase()+'\\b').test(q))||null;}
  const who=/^(best|top|injuries|leaders?)\b/.test(q)?null:askFindPlayer(q.replace(/\bwemby\b/g,'wembanyama').replace(/\bluka\b/g,'doncic').replace(/\bgiannis\b/g,'antetokounmpo').replace(/\bant\b/g,'anthony edwards').replace(/\bkat\b/g,'towns').replace(/\bsga\b/g,'gilgeous alexander').replace(/\bscoot\b/g,'scoot henderson').replace(/\bshai\b/g,'gilgeous alexander').replace(/\bjokic\b/g,'jokic'));
  const similarQ = /similar/.test(q);
  if(who && S.lg==='nba' && !/injur/.test(q) && (tm || similarQ)){
    /* Player vs team / vs similar ranked teams, from the 5-year history —
       works even when he is not playing that team tonight. Similar with no
       team named uses tonight's opponent as the reference defense. */
    const stat=st||'points';
    const tonightProp=props.find(x=>String(x.pid)===String(who.pid));
    const ref=tm || (tonightProp && tonightProp.opp) || null;
    if(!ref) return `<div class="warn">${esc(who.player)} has no game tonight, so I need a reference team for "similar" — try "${esc(who.player)} vs similar ranked teams to Boston" or name a team.</div>`;
    const lens=/playstyle|style|pace/.test(q)?'style':'defense';
    const mode=similarQ?lens:'opp';
    const prop=props.find(x=>String(x.pid)===String(who.pid)&&x.stat===stat);
    const hp=histPlayer(who.pid);
    const ln=/(?:over|under|above|below)\s*(\d+(?:\.\d+)?)/.exec(q)||/\b(\d+\.5)\b/.exec(q);
    const seasonAvg=hp&&hp.season_avg[stat]!=null?hp.season_avg[stat]:null;
    const line=ln?+ln[1]:(prop&&prop.opp===ref?prop.line:(seasonAvg!=null?Math.round(seasonAvg*2)/2:0));
    const side=/under|below/.test(q)?'under':'over';
    const hb=histBlock(who.pid,mode,ref,stat,line,side);
    const lineNote=ln?'your line':(prop&&prop.opp===ref?'tonight\'s posted line':'season-average line (no posted line vs '+ref+')');
    const head=similarQ
      ? `vs ${lens==='style'?'playstyles':'defenses ranked'} similar to ${esc(ref)}`
      : `vs ${esc(ref)}`;
    return `<div class="panel"><b>${esc(who.player)}</b> <span class="sub">${esc(who.team||(hp&&hp.team)||'')}</span> — ${esc(HIST_LABELS[stat]||stat)} ${head}, 5-year history vs ${side} ${line} (${lineNote})${seasonAvg!=null?` · season average ${seasonAvg}`:''}.<div style="margin-top:8px">${hb.html}</div></div>`;
  }
  if(who && !/injur/.test(q)){
    const stat=st||(S.lg==='nfl'?'receiving_yards':'points');
    const valsAll=askVals(who,stat);
    if(!valsAll||!valsAll.length)return `<div class="warn">I found ${esc(who.player)} (${esc(who.team)}) but no ${esc(stat)} game log in this season's data. Try points, rebounds, assists or threes.</div>`;
    const prop=props.find(x=>String(x.pid)===String(who.pid)&&x.stat===stat);
    const ln=/(?:over|under|above|below)\s*(\d+(?:\.\d+)?)/.exec(q)||/\b(\d+\.5)\b/.exec(q);
    const seasonAvg=valsAll.reduce((a,b)=>a+b,0)/valsAll.length;
    const line=ln?+ln[1]:(prop?prop.line:Math.round(seasonAvg*2)/2);
    const side=/under|below/.test(q)?'under':'over';
    const idx=valsAll.map((_,i)=>i).filter(i=>split==='all'||(split==='away')===String(who.opps[i]||'').startsWith('@'));
    const take=idx.slice(-n), vals=take.map(i=>valsAll[i]);
    if(!vals.length)return `<div class="warn">No ${esc(stat)} games for ${esc(who.player)} match that filter${who.home_away_unverified?' (home/away is unverified in the NFL feed)':''}.</div>`;
    const hit=vals.filter(x=>side==='over'?x>line:x<line).length, avg=vals.reduce((a,b)=>a+b,0)/vals.length;
    const labels={points:'Points',threes:'3-Pointers Made',rebounds:'Rebounds',assists:'Assists',pra:'Pts+Reb+Ast',pr:'Pts+Reb',pa:'Pts+Ast',ra:'Reb+Ast'};
    const ch=barChart({vals,labels:take.map(i=>who.opps[i]),dates:take.map(i=>who.dates[i]),line,side,n:99});
    const tonight=prop?`Tonight: ${esc(prop.team)} ${prop.home?'vs':'@'} ${esc(prop.opp)} · posted line ${num(prop.line)} · model projection ${prop.proj.toFixed(1)} · model ${Math.round(prop.m[prop.side].p*100)}% ${prop.side}.`
      :`${esc(who.team)} is not on tonight's posted slate in this app, so there is no line to grade — this is the season log only.`;
    return `<div class="panel"><b>${esc(who.player)}</b> <span class="sub">${esc(who.team)} · ${esc(who.pos||'')}</span> — ${esc(labels[stat]||stat)}, ${n===99?'this season':'last '+vals.length}${split!=='all'?' '+split+' games':' games'}: <b>averaging ${avg.toFixed(1)}</b>, high ${Math.max(...vals)}, low ${Math.min(...vals)}. Went <b class="${hit/vals.length>=.5?'hg':'hr'}">${side} ${line} in ${hit} of ${vals.length}</b> (${Math.round(hit/vals.length*100)}%)${ln||prop?'':' vs his season-average line'}.<div class="sub">${tonight}</div><div style="overflow-x:auto;margin-top:8px">${ch}</div></div>`;
  }
  if(/injur|\bout\b|status|hurt|questionable/.test(q)){
    const all=L().injuries||{}, ts=tm?[tm]:Object.keys(all);
    const rows=ts.flatMap(t=>(all[t]||[]).map(e=>`<div class="inj"><span class="s ${e.out?'':'q'}">${esc(String(e.status).toUpperCase())}</span><div><b>${esc(e.name)}</b> <span class="sub">${esc(t)} · ${esc(e.note||'')}</span></div></div>`));
    return `<div class="panel"><h2>Injuries${tm?' · '+esc(tm):' · teams in the feed'}</h2>${rows.join('')||'<div class="sub">None listed for that team in the feed.</div>'}</div>`;
  }
  if(/best|top|favorite|favourite|strongest|most|who|leader/.test(q)){
    const side=/under/.test(q)?'under':/over/.test(q)?'over':null;
    const rows=props.filter(p=>(!side||p.side===side)&&(!st||p.stat===st)&&(!tm||p.team===tm||p.opp===tm)&&p.m[p.side].edge>0&&p.m[p.side].p>=0.5&&strictEligible(p)).sort((a,b)=>(b.cow?b.cow.score:b.score||0)-(a.cow?a.cow.score:a.score||0)).filter((p,i,arr)=>p.stat!=='threes'||arr.slice(0,i).filter(x=>x.stat==='threes').length<1).slice(0,8);
    if(rows.length)return `<div class="panel"><h2>Best ${side||'overs and unders'}${st?' · '+esc(st):''}${tm?' · '+esc(tm):''} today</h2>${rows.map(p=>`<div class="inj" data-open="${esc(p.id)}" style="cursor:pointer"><span class="s q">${p.side==='over'?'O':'U'}</span><div><b>${esc(p.player)}</b> ${num(p.line)} ${esc(p.label)} <span class="sub">${esc(p.team)} ${p.home?'vs':'@'} ${esc(p.opp)} · model ${Math.round(p.m[p.side].p*100)}% · ${fmtOdds(p.m[p.side].odds)}</span></div></div>`).join('')}</div>`;
    const stat=st||'points';
    const leaders=(L().ask_players||[]).filter(p=>!tm||p.team===tm).map(p=>{const v=askVals(p,stat);if(!v||v.length<5)return null;const l10=v.slice(-10);return{p,avg:l10.reduce((a,b)=>a+b,0)/l10.length,n:l10.length};}).filter(Boolean).sort((a,b)=>b.avg-a.avg).slice(0,8);
    if(leaders.length)return `<div class="panel"><h2>${esc(stat)} leaders${tm?' · '+esc(tm):''} (last 10)</h2><div class="sub">No posted prop clears the bar for that tonight, so here is the season form instead.</div>${leaders.map(({p,avg,n})=>`<div class="inj"><span class="s q">${esc(p.team)}</span><div><b>${esc(p.player)}</b> <span class="sub">averaging ${avg.toFixed(1)} ${esc(stat)} over last ${n}</span></div></div>`).join('')}</div>`;
    return `<div class="warn">Nothing in the data answers that. Try a player name, a stat, or one of the examples.</div>`;
  }
  return `<div class="warn">I can answer about any player in this season's logs, tonight's lines, and injuries. Try "Brunson points last 10", "best unders today", or "injuries MIN".</div>`;
}

function viewAsk() {
  const ex = ['Jalen Brunson points last 10', 'Embiid over 24.5 points last 10 home', 'Naz Reid threes last 15 away', 'best unders today', 'top overs rebounds', 'injuries MIN', 'best assists LAL', 'Wembanyama vs Cleveland last 10', 'Castle vs similar ranked teams', 'Scoot vs similar defense', 'Brunson vs Boston'];
  return `<h1>${cowMark(30)}Ask Cow</h1><div class="sub">Ask in plain English. Answers come only from the player logs, lines, model and injury data in this app — today's slate and this season. It won't answer from memory or guess.</div>
  <div style="margin:10px 0;display:flex;gap:8px"><input id="askq" placeholder="Try: Brunson vs Boston rebounds · Jalen Brunson against the Celtics · Castle vs similar ranked teams threes" value="${esc(ASK.q)}" style="flex:1;max-width:520px"><button class="chip on" data-ask>Ask</button></div>
  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px">${ex.map(x => `<button class="chip" data-askex="${esc(x)}">${esc(x)}</button>`).join('')}</div>${ASK.busy ? '<div class="sub">Looking at the data…</div>' : ''}${ASK.err ? `<div class="warn">${esc(ASK.err)}</div>` : ''}${ASK.ai ? `<div class="panel"><div class="sub" style="margin-bottom:6px">Answered by Claude using only this app's data</div><div id="askout" style="white-space:pre-wrap">${esc(ASK.ai)}</div></div>` : (ASK.busy ? '<div class="panel"><div id="askout" style="white-space:pre-wrap"></div></div>' : '')}${ASK.html}`;
}
/* ---- Claude-powered answers: Claude may only use these functions, which read the data already in this page ---- */
const ASKSYS = `You answer sports-betting research questions for a prop-research app. Use ONLY the provided tools; they return this season's game logs, today's posted lines, the app's model projection and probability, and the injury feed. Never use memory for stats, lines or injury status. If the tools do not have what is needed (for example career stats, players with no prop today, or games before this season), say exactly that and offer the closest thing the tools can answer. Report what the data says, with the counts (for example "hit 7 of 10"), keep it under 150 words, plain text, no markdown tables. Model probabilities are estimates, not advice. If a player's injury status is uncertain or conflicting, say so.`;
function askTools() {
  const P = () => effProps(), mk = (p, side) => ({player: p.player, team: p.team, opp: p.opp, home: p.home, market: p.stat, line: p.line, side, model_p: +p.m[side].p.toFixed(3), odds: p.m[side].odds, edge: +p.m[side].edge.toFixed(3), projection: +p.proj.toFixed(1), status: p.status ? p.status.s : 'healthy/not listed'});
  const find = name => { const q = String(name || '').toLowerCase(), c = P().filter(p => p.player.toLowerCase().includes(q) || q.includes(p.player.toLowerCase())); return c; };
  return [
    {name: 'player_log', description: "A player's game-by-game values for one market this season (oldest first) with today's posted line, the model projection and hit counts over/under that line in the last n games. Optional split home or away.",
      inputSchema: {type: 'object', properties: {player: {type: 'string'}, market: {type: 'string', description: 'points, rebounds, assists, threes, pra, pr, pa, ra (or passing_yards etc. for NFL)'}, last_n: {type: 'number'}, split: {type: 'string', enum: ['all', 'home', 'away']}, line: {type: 'number', description: 'optional line to test instead of the posted one'}, opponent: {type: 'string', description: 'optional team abbreviation'}}, required: ['player']},
      execute: i => {
        const c = find(i.player); if (!c.length) return {error: 'no player with a posted prop matches that name today'};
        const p = c.find(x => x.stat === i.market) || c.sort((a, b) => (b.score || 0) - (a.score || 0))[0];
        const line = i.line != null ? +i.line : p.line, sp = i.split || 'all', n = i.last_n || 10;
        let idx = p.vals.map((_, k) => k).filter(k => (sp === 'all' || (sp === 'away') === String(p.opps[k]).startsWith('@')) && (!i.opponent || String(p.opps[k]).toUpperCase().endsWith(String(i.opponent).toUpperCase())));
        idx = idx.slice(-n); const v = idx.map(k => p.vals[k]);
        return {player: p.player, market: p.stat, available_markets: c.map(x => x.stat), tonight: `${p.team} ${p.home ? 'vs' : '@'} ${p.opp}`, posted_line: p.line, tested_line: line, model_projection: +p.proj.toFixed(1), games: idx.map(k => ({date: p.dates[k], opp: p.opps[k], value: p.vals[k], min: (p.mins || [])[k]})), avg: v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null, over_hits: v.filter(x => x > line).length, under_hits: v.filter(x => x < line).length, n: v.length, status: p.status ? `${p.status.s}: ${p.status.note}` : 'not on the injury list'};
      }},
    {name: 'top_props', description: "Today's props ranked by the app's score (filters passed, probability, edge); vetoed legs (injury risk, failed trigger, etc.) are never returned unless the user turned strict mode off. Filter by side, market, team (player's team or opponent).",
      inputSchema: {type: 'object', properties: {side: {type: 'string', enum: ['over', 'under']}, market: {type: 'string'}, team: {type: 'string'}, limit: {type: 'number'}}},
      execute: i => P().filter(p => (!i.side || p.side === i.side) && (!i.market || p.stat === i.market) && (!i.team || [p.team, p.opp].some(t => t.toLowerCase() === String(i.team).toLowerCase())) && p.m[p.side].edge > 0 && p.m[p.side].p >= .5 && strictEligible(p)).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, Math.min(i.limit || 8, 15)).map(p => mk(p, p.side))},
    {name: 'injuries', description: 'Injury feed entries for teams playing today. status "Uncertain" means the feed flag and its own report disagree.',
      inputSchema: {type: 'object', properties: {team: {type: 'string', description: 'team abbreviation; omit for all'}}},
      execute: i => Object.entries(L().injuries || {}).filter(([t]) => !i.team || t.toLowerCase() === String(i.team).toLowerCase()).flatMap(([t, v]) => v.map(e => ({team: t, name: e.name, status: e.status, out: e.out, note: e.note})))},
    {name: 'slate', description: "Today's games with spread/total context when known.", inputSchema: {type: 'object', properties: {}}, execute: () => upcomingGames(L()).map(g => ({game: `${g.away} @ ${g.home}`, start: g.start}))}
  ];
}
let _sample;
async function getSample() { if (_sample === undefined) { try { _sample = window.claude && window.claude.use ? await window.claude.use('sample') : null; } catch (e) { _sample = null; } } return _sample; }
async function runAsk(q) {
  ASK.q = q; ASK.html = ''; ASK.ai = ''; ASK.err = ''; ASK.busy = !!q.trim();
  const rule = askAnswer(q); render(); if (!ASK.busy) return;
  const sample = await getSample();
  if (!sample) { ASK.busy = false; ASK.html = rule; ASK.ai = null; render(); return; }
  try {
    const r = await sample(`${ASKSYS}\n\nQuestion: ${q}`, {tools: askTools(), cache: false, modelTier: 'default', onText: ({text}) => { ASK.ai = text; const el = $('#askout'); if (el) el.textContent = text; }});
    ASK.ai = r.text; ASK.html = rule.includes('<svg') ? rule : '';
  } catch (e) {
    ASK.err = e && e.code === 'not_granted' ? 'Claude answers are not enabled for this page; showing the built-in answer.' : 'Claude could not answer just now; showing the built-in answer.'; ASK.ai = null; ASK.html = rule;
  }
  ASK.busy = false; render();
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-ask],[data-askex]'); if (!a) return;
  runAsk(a.dataset.askex || ($('#askq') || {}).value || '');
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'askq') runAsk(e.target.value); });

function rankToggles() {
  const cb = (k, label) => `<label style="margin-right:12px"><input type="checkbox" data-tpcb="${k}" ${TP[k] ? 'checked' : ''}> ${label}</label>`;
  return `<div class="sub" style="margin-bottom:8px">${cb('strict', '<b>Safe picks only</b> (recommended)')}${cb('hideQ', 'Hide injured / questionable players')}${cb('hideH3', 'Hide unders on cold shooters')}${cb('trigOnly', 'Only lines still worth playing')}
  <div style="margin-top:6px">Checks passed <input type="range" min="6" max="12" value="${TP.minPass}" data-tprange="minPass" style="vertical-align:middle"> <b>${TP.minPass}/12</b></div>
  ${!TP.strict ? '<div class="warn" style="margin-top:6px">Safe picks is OFF: risky legs are no longer removed or ranked down. For comparison only.</div>' : ''}</div>`;
}
document.addEventListener('change', e => {
  const d = e.target.dataset || {};
  if (d.tpcb) { TP[d.tpcb] = e.target.checked; tpSave(); render(); }
  else if (d.tprange) { TP[d.tprange] = +e.target.value; tpSave(); render(); }
});
