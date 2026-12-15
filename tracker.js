/* Tracker tab: how the best picks (and the whole model) are doing, what is working, and how each model version compares. Reads window.RECORD.tracker, built by
   scripts/tracker.py from graded legs only (final box scores). Small samples are shown with their size and flagged, never smoothed or hidden. */
const tkPct = x => (x == null ? '–' : Math.round(x * 100) + '%');
const tkMoney = x => (x == null ? '–' : (x < 0 ? '−' : '+') + '$' + Math.abs(x).toFixed(0));
const tkCls = x => (x == null ? '' : x >= 0 ? 'hg' : 'hr');
const tkTrust = r => (r && r.n >= 30 ? '' : '<span class="mvb" title="Fewer than 30 graded legs: too few to trust">few</span>');

/* the one-line read: are the best picks beating the rest, and is the model honest about its chances? Only says something when the samples are big enough. */
function tkVerdict(T) {
  const a = T.picks || {}, b = T.rest || {}, min = T.min_trust || 30, out = [];
  if (!a.n) return ['No graded best picks yet.'];
  if (a.n < min) out.push(`Too early to judge: ${a.n} graded best pick${a.n === 1 ? '' : 's'} so far, and the record means little until there are about ${min}.`);
  else {
    if (b.n >= min) out.push(a.pct > b.pct + 0.02 ? `Best picks are winning ${tkPct(a.pct)} vs ${tkPct(b.pct)} for the other ranked legs: the ranking is adding value.` :
      a.pct < b.pct - 0.02 ? `Best picks are winning ${tkPct(a.pct)} vs ${tkPct(b.pct)} for the other ranked legs: the ranking is NOT picking better than the rest.` :
      `Best picks (${tkPct(a.pct)}) are about even with the other ranked legs (${tkPct(b.pct)}): no clear edge from the ranking yet.`);
    const gap = a.pct - a.avg_p;
    out.push(Math.abs(gap) < 0.03 ? `The model said ${tkPct(a.avg_p)} on average and they hit ${tkPct(a.pct)}: its chances look honest.` :
      gap < 0 ? `The model said ${tkPct(a.avg_p)} on average but they hit ${tkPct(a.pct)}: it is overconfident by about ${Math.round(-gap * 100)} points.` :
      `The model said ${tkPct(a.avg_p)} on average and they hit ${tkPct(a.pct)}: it is underconfident by about ${Math.round(gap * 100)} points.`);
    out.push(a.roi >= 0 ? `At the posted prices that is ${tkMoney(a.profit10)} per $10 flat stake (${(a.roi * 100).toFixed(1)}% ROI).` : `At the posted prices that is ${tkMoney(a.profit10)} per $10 flat stake (${(a.roi * 100).toFixed(1)}% ROI): losing money so far.`);
  }
  return out;
}

function tkCards(T) {
  const card = (t, r, sub) => `<div class="panel"><h2>${t}</h2>${r && r.n ? `<div class="kv"><div><span class="mono">Record</span><b>${r.w}-${r.l}</b></div><div><span class="mono">Hit rate</span><b class="${hitCls(r.pct)}">${tkPct(r.pct)}</b></div>
    <div><span class="mono">Model said</span><b>${tkPct(r.avg_p)}</b></div><div><span class="mono">Per $10 stake</span><b class="${tkCls(r.profit10)}">${tkMoney(r.profit10)}</b></div></div>
    <div class="sub">${r.n} graded ${tkTrust(r)} ${sub || ''}</div>` : '<div class="sub">None graded yet.</div>'}</div>`;
  return `<div class="grid2">${card('★ Best picks', T.picks, `· ROI ${T.picks.roi == null ? '–' : (T.picks.roi * 100).toFixed(1) + '%'}`)}${card('All other ranked legs', T.rest, '· the baseline the picks should beat')}</div>
    <div class="grid2" style="margin-top:12px">${card('Best picks, last 7 days', T.picks7)}${card('Best picks, last 30 days', T.picks30)}</div>`;
}

function tkChart(S) {
  if (!S || S.length < 2) return '<div class="sub">The chart appears once picks have been graded on two different days.</div>';
  const W = 640, H = 200, P = 44, xs = i => P + i * (W - P - 12) / (S.length - 1), cum = S.map(d => d.cum), lo = Math.min(0, ...cum), hi = Math.max(0, ...cum), span = hi - lo || 1, y = v => H - 26 - (v - lo) / span * (H - 50);
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Running profit per $10 stake, best picks"><line x1="${P}" x2="${W - 12}" y1="${y(0)}" y2="${y(0)}" stroke="#ffe08a" stroke-dasharray="4 4"/>
    <text x="2" y="${y(hi) + 4}" fill="#93A3BE" font-size="10">${tkMoney(hi)}</text><text x="2" y="${y(lo) + 4}" fill="#93A3BE" font-size="10">${tkMoney(lo)}</text>
    <polyline fill="none" stroke="#2ee66b" stroke-width="2.5" points="${S.map((d, i) => `${xs(i).toFixed(1)},${y(d.cum).toFixed(1)}`).join(' ')}"/>
    <text x="${P}" y="${H - 6}" fill="#93A3BE" font-size="10">${esc(S[0].day)}</text><text x="${W - 12}" y="${H - 6}" fill="#93A3BE" font-size="10" text-anchor="end">${esc(S[S.length - 1].day)}</text></svg>
    <div class="sub">Running profit per $10 flat stake on the best picks, by day (posted prices). Latest: <b class="${tkCls(cum[cum.length - 1])}">${tkMoney(cum[cum.length - 1])}</b> · running hit rate ${tkPct(S[S.length - 1].run_pct)}</div>`;
}

function tkGroup(g) {
  return `<div class="panel" style="margin-top:12px"><h2>${esc(g.group)}</h2>${g.note ? `<div class="sub">${esc(g.note)}</div>` : ''}<table class="books"><tr><th></th><th>Legs</th><th>Hit</th><th>Model said</th><th>ROI</th></tr>${g.rows.map(r =>
    `<tr><td>${esc(r.name)} ${tkTrust(r)}</td><td>${r.n}</td><td class="${hitCls(r.pct)}">${tkPct(r.pct)}</td><td>${tkPct(r.avg_p)}</td><td class="${tkCls(r.roi)}">${r.roi == null ? '–' : (r.roi * 100).toFixed(0) + '%'}</td></tr>`).join('')}</table></div>`;
}

function tkFilters(F) {
  const rows = F.map(f => { const a = f.passed, b = f.failed, d = f.diff;
    return `<tr><td>${esc(f.id)} · ${esc(f.name)}</td><td>${a.n ? tkPct(a.pct) + ' <span class="sub">(' + a.n + ')</span>' : '–'}</td><td>${b.n ? tkPct(b.pct) + ' <span class="sub">(' + b.n + ')</span>' : 'never failed'}</td>
      <td class="${d == null ? '' : d >= 0.05 ? 'hg' : d <= -0.05 ? 'hr' : ''}">${d == null ? '–' : (d >= 0 ? '+' : '') + Math.round(d * 100) + ' pts'}</td></tr>`; }).join('');
  return `<div class="panel" style="margin-top:12px"><h2>Which filters earn their keep</h2><div class="sub">Hit rate when a filter passed vs when it failed (legs, in brackets). A big plus means the filter matters. Around zero means it may not be helping, but only trust it with 30+ legs on both sides. A filter that fails and still wins as often is a candidate to loosen.</div>
    <table class="books"><tr><th>Filter</th><th>Passed</th><th>Failed</th><th>Difference</th></tr>${rows}</table></div>`;
}

function tkVersions(V, cur) {
  if (!V || !V.length) return '';
  return `<div class="panel" style="margin-top:12px"><h2>Model versions</h2><div class="sub">Every time the model's rule files change (a parameter, a filter, the projection), it gets a new version stamp, and each leg remembers which version made it. Compare results before and after a tweak here. Current version: <b class="mono">${esc(cur)}</b>.</div>
    <table class="books"><tr><th>Version</th><th>First ran</th><th>Legs</th><th>Hit</th><th>Model said</th><th>ROI</th></tr>${V.map(v => `<tr><td><span class="mono">${esc(v.ver)}</span> ${v.ver === cur ? '<span class="mvb">current</span>' : ''} ${esc(v.label || '')}</td><td>${esc(v.first_seen || '–')}</td><td>${v.n} ${tkTrust(v)}</td><td class="${hitCls(v.pct)}">${tkPct(v.pct)}</td><td>${tkPct(v.avg_p)}</td><td class="${tkCls(v.roi)}">${(v.roi * 100).toFixed(0)}%</td></tr>`).join('')}</table>
    <div class="sub">To name a version, add a label in picks/model_versions.json on the computer that runs the model.</div></div>`;
}

function tkRecent(rs) {
  if (!rs || !rs.length) return '';
  return `<h2 style="margin-top:20px">Every graded best pick</h2><div class="sub">Newest first. Graded from the final box score only.</div><table class="books" style="margin-top:8px"><tr><th>Pick</th><th>Result</th><th>Final</th><th>Model said</th><th>Score</th><th>Day</th></tr>${rs.map(r =>
    `<tr><td>${esc(r.player)} ${r.side === 'over' ? 'Over' : 'Under'} ${r.line} ${esc(r.label)}</td><td class="${r.result === 'win' ? 'hg' : 'hr'}">${r.result === 'win' ? '✓ hit' : '✗ miss'}</td><td>${r.actual == null ? '–' : r.actual}</td><td>${tkPct(r.p)}</td><td>${r.score ?? '–'}</td><td>${esc(r.day)}</td></tr>`).join('')}</table>`;
}

function viewTracker() {
  const T = (window.RECORD || {}).tracker;
  const today = T && T.today && T.today.length ? `<div class="panel" style="margin-top:12px"><h2>Today's best picks: waiting on results</h2><div class="sub">These get a hit or miss after the final box score. Nothing is graded early.</div>${T.today.map(r =>
    `<div class="inj"><span class="s q">${r.side === 'over' ? 'O' : 'U'}</span><div><b>${esc(r.player)}</b> ${r.line} ${esc(r.label)} <span class="sub">· model ${tkPct(r.p)} · score ${r.score} · ${esc(r.tier_label || '')}</span></div></div>`).join('')}</div>` : '';
  const head = `<h1>Model tracker</h1><div class="sub">How the best picks (the ones on the Picks page) are really doing, and whether the model is any good. Built only from games that finished, graded from the final box score. Use it to decide what to tweak.</div>`;
  if (!T || T.empty) return `${head}${today}<div class="panel" style="margin-top:12px"><h2>Nothing graded yet</h2><div class="sub">The record starts filling in after tonight's games finish and are graded. ${T ? T.n_pending_picks + ' best picks are waiting.' : ''} Until about 30 picks are graded, treat any record as noise.</div></div>`;
  return `${head}<div class="panel" style="margin-top:12px"><h2>The read</h2>${tkVerdict(T).map(x => `<div style="margin:6px 0">${esc(x)}</div>`).join('')}</div>${tkCards(T)}${today}
    <div class="panel" style="margin-top:12px"><h2>Running profit, best picks</h2>${tkChart(T.series)}</div>${tkFilters(T.filters)}<h2 style="margin-top:20px">What is working</h2><div class="sub">All graded model legs, split by what could be tuned.</div>${T.groups.map(tkGroup).join('')}${tkVersions(T.versions, T.current_ver)}${tkRecent(T.recent_picks)}`;
}
