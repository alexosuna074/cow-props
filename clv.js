/* CLV tab and Yesterday's grades tab. Both read window.RECORD (built by picks_log.py): closing lines come from the last odds snapshot before tip,
   grades come only from final box scores. A leg with no closing snapshot is "no close captured" and sits outside every rate; an ungraded leg is "pending". */
const CV = {tier: 'all', mk: 'all', res: 'all'};
const cvNum = (x, d = 2) => (x == null ? '–' : (x >= 0 ? '+' : '') + (+x).toFixed(d));
const cvPct = x => (x == null ? '–' : Math.round(x * 100) + '%');

function cvTable(title, o) {
  const rows = Object.entries(o || {}).filter(([, v]) => v.n);
  return `<div class="panel"><h2>${title}</h2>${rows.length ? `<table class="books"><tr><th></th><th>Legs</th><th>Beat the close</th><th>Avg line CLV</th><th>Avg price CLV</th></tr>${rows.map(([k, v]) =>
    `<tr><td>${esc(k)}</td><td>${v.n}</td><td class="${v.beat >= 0.5 ? 'hg' : 'hr'}">${cvPct(v.beat)}</td><td class="${v.avg_line >= 0 ? 'hg' : 'hr'}">${cvNum(v.avg_line)}</td><td>${v.avg_prob == null ? '–' : cvNum(v.avg_prob * 100, 1) + ' pts'}</td></tr>`).join('')}</table>` : '<div class="sub">Nothing captured yet.</div>'}</div>`;
}

/* rolling beat-the-close rate, 7-day and 30-day windows, as an SVG line chart (50% = coin flip) */
function cvChart(series) {
  const pts = (series || []).filter(r => r.beat7 != null || r.beat30 != null);
  if (pts.length < 2) return '<div class="sub">The chart needs at least two days with captured closes.</div>';
  const W = 640, H = 200, P = 34, x = i => P + i * (W - P - 10) / (pts.length - 1), y = v => H - 24 - v * (H - 44);
  const line = (k, c) => `<polyline fill="none" stroke="${c}" stroke-width="2.5" points="${pts.map((r, i) => r[k] == null ? null : `${x(i).toFixed(1)},${y(r[k]).toFixed(1)}`).filter(Boolean).join(' ')}"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Rolling beat-the-close rate">
    ${[0, .25, .5, .75, 1].map(v => `<line x1="${P}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" stroke="${v === .5 ? '#ffe08a' : '#ffffff22'}" ${v === .5 ? 'stroke-dasharray="4 4"' : ''}/><text x="2" y="${y(v) + 4}" fill="#93A3BE" font-size="10">${v * 100}%</text>`).join('')}
    ${line('beat30', '#2ee66b')}${line('beat7', '#E8A33D')}
    <text x="${P}" y="${H - 6}" fill="#93A3BE" font-size="10">${esc(pts[0].date)}</text><text x="${W - 70}" y="${H - 6}" fill="#93A3BE" font-size="10">${esc(pts[pts.length - 1].date)}</text></svg>
    <div class="sub"><span style="color:#E8A33D">■</span> 7-day · <span style="color:#2ee66b">■</span> 30-day · dashed line = 50%</div>`;
}

function viewCLV() {
  const C = (window.RECORD || {}).clv_tab;
  if (!C || C.empty) return `<h1>Closing line value</h1><div class="panel"><div class="sub">Nothing yet. After tonight's games start, the app compares each leg's first ranked line and price with the last odds snapshot taken before tip. Legs with no closing snapshot are listed as "no close captured" and never counted.</div></div>`;
  const o = C.overall || {}, noClose = C.n_no_close;
  const legs = (C.legs || []).filter(l => (CV.tier === 'all' || l.tier_name === CV.tier) && (CV.mk === 'all' || l.label === CV.mk));
  const tiers = Object.keys(C.by_tier || {}), mks = Object.keys(C.by_market || {});
  return `<h1>Closing line value</h1><div class="sub">A leg beats the close when the closing line moved toward its side (over: close higher than the ranked line; under: close lower), or the line is the same and the closing price for its side is worse than the price it was ranked at.
    ${noClose ? `<b>${noClose} started legs have no close captured</b> and are left out of every number below.` : ''}
    <br>${esc(C.definition || 'Close = last pre-tip snapshot after the pick, within 12h of tip.')} Sample: ${C.n_rated || 0} rated of ${C.n_started || 0} started${C.n_excluded_stale_close ? ` (${C.n_excluded_stale_close} stale/pre-pick closes excluded)` : ''} — small samples are direction only.</div>
  <div class="grid2" style="margin-top:12px"><div class="panel"><h2>Overall</h2><div class="kv"><div><span class="mono">Beat the close</span><b class="${o.beat >= 0.5 ? 'hg' : 'hr'}">${cvPct(o.beat)}</b></div><div><span class="mono">Legs rated</span><b>${o.n || 0}</b></div><div><span class="mono">Avg line CLV</span><b>${cvNum(o.avg_line)}</b></div><div><span class="mono">Top-5 picks</span><b>${cvPct((C.picks || {}).beat)} of ${(C.picks || {}).n || 0}</b></div></div></div>
    <div class="panel"><h2>Rolling beat-the-close rate</h2>${cvChart(C.series)}</div></div>
  <div class="grid2" style="margin-top:12px">${cvTable('By tier', C.by_tier)}${cvTable('By market', C.by_market)}${typeof ccClvPanel === 'function' ? ccClvPanel() : ''}</div>
  <h2 style="margin-top:18px">Legs (last 30 days)</h2><div class="chips" style="margin:6px 0">
    <select data-cv="tier"><option value="all">All tiers</option>${tiers.map(t => `<option ${CV.tier === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
    <select data-cv="mk"><option value="all">All markets</option>${mks.map(t => `<option ${CV.mk === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
  <div style="overflow-x:auto"><table class="books"><tr><th>Player</th><th>Market</th><th>Tier</th><th>Ranked</th><th>Close</th><th>CLV</th><th>Result</th></tr>${legs.slice(0, 150).map(l =>
    `<tr><td>${esc(l.player)}</td><td>${l.side === 'over' ? 'O' : 'U'} ${esc(l.label)}</td><td>${esc(l.tier_name)}</td><td>${l.line_at_rank} (${l.price_at_rank > 0 ? '+' : ''}${l.price_at_rank})</td>
    <td>${l.captured ? `${l.closing_line} (${l.closing_price == null ? '–' : (l.closing_price > 0 ? '+' : '') + Math.round(l.closing_price)})` : '<span class="sub">no close captured</span>'}</td>
    <td class="${l.beat == null ? '' : l.beat ? 'hg' : 'hr'}">${l.beat == null ? '–' : l.beat ? 'beat' : 'missed'} ${l.clv_line == null ? '' : cvNum(l.clv_line)}</td><td>${esc(l.result || 'pending')}</td></tr>`).join('')}</table></div>`;
}

/* ---------------------------------------------------------------- yesterday's grades */
function viewGrades() {
  const G = (window.RECORD || {}).grades;
  if (!G || G.empty) return `<h1>Yesterday's grades</h1><div class="panel"><div class="sub">${esc((G || {}).note || 'No finished slate in the log yet.')} Grades come only from final box scores.</div></div>`;
  const tiers = Object.keys(G.by_tier || {}), mks = [...new Set(G.legs.map(l => l.label))].sort();
  const legs = G.legs.filter(l => (CV.tier === 'all' || l.tier_name === CV.tier) && (CV.mk === 'all' || l.label === CV.mk) &&
    (CV.res === 'all' || (CV.res === 'hit' && l.result === 'win') || (CV.res === 'miss' && l.result === 'loss') || (CV.res === 'pending' && !['win', 'loss', 'push', 'void'].includes(l.result))));
  const mv = G.model_vs_actual || {}, bc = G.beat_close || {};
  return `<h1>Yesterday's grades · ${esc(G.day)}</h1><div class="sub">${G.n} legs ranked, ${G.graded} graded from final box scores, <b>${G.pending} pending</b> (not final or box score incomplete: never assumed).</div>
  <div class="grid2" style="margin-top:12px"><div class="panel"><h2>Hit rate by tier</h2><table class="books"><tr><th></th><th>W-L</th><th>Hit</th><th>Model said</th></tr>${tiers.map(t => { const v = G.by_tier[t]; return `<tr><td>${esc(t)}</td><td>${v.w}-${v.n - v.w}</td><td class="${hitCls(v.pct)}">${cvPct(v.pct)}</td><td>${cvPct(v.avg_p)}</td></tr>`; }).join('') || '<tr><td colspan="4">None graded</td></tr>'}</table></div>
    <div class="panel"><h2>Model vs actual · closes</h2><div class="kv"><div><span class="mono">Model said</span><b>${mv.n ? cvPct(mv.model) : '–'}</b></div><div><span class="mono">Actually hit</span><b>${mv.n ? cvPct(mv.actual) : '–'}</b></div><div><span class="mono">Beat the close</span><b>${bc.n ? cvPct(bc.beat) + ' of ' + bc.n : 'no close captured'}</b></div></div></div></div>
  <div class="chips" style="margin:10px 0"><select data-cv="tier"><option value="all">All tiers</option>${tiers.map(t => `<option ${CV.tier === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
    <select data-cv="mk"><option value="all">All markets</option>${mks.map(t => `<option ${CV.mk === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
    <select data-cv="res">${[['all', 'Hit and miss'], ['hit', 'Hits'], ['miss', 'Misses'], ['pending', 'Pending']].map(([k, n]) => `<option value="${k}" ${CV.res === k ? 'selected' : ''}>${n}</option>`).join('')}</select><span class="sub">${legs.length} shown</span></div>
  <div style="overflow-x:auto"><table class="books"><tr><th>Player</th><th>Market</th><th>Tier</th><th>Score</th><th>Model</th><th>Close</th><th>CLV</th><th>Actual</th><th></th></tr>${legs.slice(0, 300).map(l =>
    `<tr><td>${esc(l.player)}</td><td>${l.side === 'over' ? 'O' : 'U'} ${l.line} ${esc(l.label)}</td><td>${esc(l.tier_name)}</td><td>${l.score}</td><td>${cvPct(l.p)}</td><td>${l.close_line == null ? '<span class="sub">no close captured</span>' : l.close_line}</td>
    <td class="${l.beat == null ? '' : l.beat ? 'hg' : 'hr'}">${l.clv_line == null ? '–' : cvNum(l.clv_line)}</td><td>${l.actual == null ? '–' : l.actual}</td>
    <td class="${l.result === 'win' ? 'hg' : l.result === 'loss' ? 'hr' : ''}"><b>${l.result === 'win' ? 'HIT' : l.result === 'loss' ? 'MISS' : esc(l.result || 'pending')}</b></td></tr>`).join('')}</table></div>`;
}

document.addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.cv; if (k) { CV[k] = e.target.value; render(); } });

/* CLV by Cow's Card type (current slate, vs first-seen line; historical
   record has no card-type field yet, so this never invents a backfill). */
function ccClvPanel() {
  const cards = (typeof L === 'function' && L().cow_cards) || null;
  if (!cards) return '';
  const groups = {};
  [cards.best, cards.best_available, ...(cards.windows || []), ...(cards.per_game || [])].filter(Boolean).forEach(c => {
    const k = c.kind === 'best' ? 'Best of the Night' : c.kind === 'best_available' ? 'Best Available' : c.kind === 'game' ? 'Per game' : c.name.replace(/ \(\d+ legs\)/, '');
    (c.legs || []).forEach(l => { (groups[k] = groups[k] || []).push(l); });
  });
  const rows = Object.entries(groups).map(([k, legs]) => {
    const rated = legs.filter(l => /beat|missed|\+|-/.test(l.clv || ''));
    return `<tr><td>${esc(k)}</td><td>${legs.length}</td><td>${rated.length ? esc(rated.map(l => l.clv).join(' · ')) : '<span class="sub">no close captured yet</span>'}</td></tr>`;
  }).join('');
  return `<div class="panel"><h2>CLV by card type</h2><div class="sub">Current Cow's Cards vs first-seen line. Historical legs predate card types, so no backfilled numbers.</div><table class="books"><tr><th>Card</th><th>Legs</th><th>CLV so far</th></tr>${rows}</table></div>`;
}
