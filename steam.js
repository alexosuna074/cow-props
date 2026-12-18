/* Line movement / steam tab and the watchlist. Movement comes from the saved odds snapshots (the same 5-minute polling): first line on disk vs the current main line.
   Steam = a move of 1.5+ points, or two moves the same way within 30 minutes. "Toward the model" means the market moved to the number that makes the model's side
   more valuable (over: line up; under: line down), the same direction convention as closing line value. Nothing here is a bet or a recommendation to chase a move. */
const WL_KEY = 'cow_watch';
const WL = (() => { try { const o = JSON.parse(localStorage.getItem(WL_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } })();
const wlSave = () => { try { localStorage.setItem(WL_KEY, JSON.stringify(WL)); } catch (e) { /* storage blocked */ } };
const stEt = t => { const d = new Date(String(t).replace(' ', 'T')); return isNaN(d) ? '–' : d.toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'}) + ' ET'; };
const stToward = p => !p.steam ? null : (p.side === 'over' ? p.steam.size > 0 : p.steam.size < 0);
const passNow = p => { const t = (p.m[p.side] || {}).trigger; return t ? !!t.passes_now : null; };

/* watchlist: remembers the line and trigger state at the time of the last check; alerts when the trigger flips either way or the line moves 1+ point */
function watchToggle(id) {
  const p = P(id); if (!p) return;
  if (WL[id]) delete WL[id];
  else WL[id] = {lg: S.lg, line: p.line, pass: passNow(p), side: p.side, alerts: [],
    stamp: typeof boardStamp === 'function' ? boardStamp(D.meta, S.lg) : undefined};
  wlSave();
}
/* rebaselineLgs: leagues whose board just switched source/slate in poll();
   their watched lines are re-baselined silently, never alerted on the seam.
   Same when the stored stamp no longer matches the board on load. */
function watchCheck(quiet, rebaselineLgs) {
  const fresh = [], rebase = new Set(rebaselineLgs || []);
  let dirty = false;
  for (const [id, w] of Object.entries(WL)) {
    const p = ((IDX[w.lg] || {byId: {}}).byId)[id]; if (!p) continue;
    const ps = passNow(p), a = [];
    const stamp = typeof boardStamp === 'function' ? boardStamp(D.meta, w.lg) : undefined;
    if (rebase.has(w.lg) || (w.stamp && stamp && w.stamp !== stamp)) {
      w.line = p.line; w.pass = ps; if (stamp) w.stamp = stamp; dirty = true; continue;
    }
    if (w.pass != null && ps != null && ps !== w.pass) a.push(`${p.player} ${p.label}: trigger ${ps ? 'now passes' : 'now FAILS'} at ${p.line}`);
    if (Math.abs(p.line - w.line) >= 1) a.push(`${p.player} ${p.label}: line moved ${w.line} → ${p.line}`);
    if (a.length) { w.alerts = (w.alerts || []).concat(a.map(t => ({t, at: Date.now()}))).slice(-6); w.line = p.line; w.pass = ps; if (stamp) w.stamp = stamp; fresh.push(...a); }
    else if (w.pass == null && ps != null) { w.pass = ps; dirty = true; }
  }
  if (fresh.length || dirty) wlSave();
  if (fresh.length) { if (!quiet && typeof toast === 'function') toast('Watchlist: ' + fresh.slice(0, 3).join(' · ') + (fresh.length > 3 ? '…' : '')); }
  return fresh;
}
const watchBadge = p => { const w = WL[p.id]; return w ? `<span class="mvb" title="On your watchlist">${(w.alerts || []).length ? '🔔 ' + w.alerts[w.alerts.length - 1].t.replace(/^[^:]+: /, '') : '★ watching'}</span>` : ''; };
const watchBtn = p => `<button class="chip ${WL[p.id] ? 'on' : ''}" data-watch="${esc(p.id)}">${WL[p.id] ? '★ Watching' : '☆ Watch'}</button>`;

function viewSteam() {
  const rows = L().props.filter(p => p.steam && Math.abs(p.steam.size) > 0).sort((a, b) => Math.abs(b.steam.size) - Math.abs(a.steam.size) || (b.steam.n - a.steam.n));
  const wl = Object.entries(WL).map(([id, w]) => ((IDX[w.lg] || {byId: {}}).byId)[id]).filter(Boolean);
  const alertsHtml = wl.length ? `<div class="panel"><h2>Watchlist</h2>${wl.map(p => { const w = WL[p.id]; return `<div class="inj" data-open="${esc(p.id)}" style="cursor:pointer"><span class="s q">${p.side === 'over' ? 'O' : 'U'}</span><div><b>${esc(p.player)}</b> ${num(p.line)} ${esc(p.label)} <span class="sub">trigger ${passNow(p) == null ? 'n/a' : passNow(p) ? 'passes' : 'FAILS'} · watched since ${w.line}</span>
    ${(w.alerts || []).map(x => `<div class="warn">🔔 ${esc(x.t)}</div>`).join('')}</div>${watchBtn(p)}</div>`; }).join('')}<button class="chip" data-wlclear>Clear alerts</button></div>` : '<div class="sub">Star any leg below to watch it: you get a toast and a badge when its trigger flips or its line moves 1+ point.</div>';
  const tr = p => { const s = p.steam, tw = stToward(p), big = s.steam;
    return `<tr class="${big ? 'steamrow' : ''}"><td data-open="${esc(p.id)}" style="cursor:pointer"><b>${esc(p.player)}</b> <span class="sub">${esc(p.team)}</span><br><span class="sub">${p.side === 'over' ? 'Over' : 'Under'} ${esc(p.label)} · model ${Math.round(p.m[p.side].p * 100)}%</span></td>
      <td>${s.first}</td><td>${num(p.line)}</td><td class="${tw ? 'hg' : 'hr'}"><b>${s.size > 0 ? '+' : ''}${s.size}</b></td><td>${stEt(s.last_t)}<br><span class="sub">${s.n} move${s.n > 1 ? 's' : ''}</span></td>
      <td class="${tw ? 'hg' : 'hr'}">${tw ? 'toward the model' : 'against the model'}</td><td>${big ? `<span class="tb tb-capped" title="${esc(s.why)}">STEAM</span> <span class="sub">${esc(s.why)}</span>` : ''}</td><td>${watchBtn(p)}</td></tr>`; };
  return `<h1>Line movement</h1><div class="sub">Props whose line has moved since the first snapshot on disk, biggest move first. Steam = 1.5+ points, or two moves the same way within 30 minutes. Lines only: prices are not compared here.</div>
  <div style="margin-top:10px">${alertsHtml}</div>
  <div class="sub" style="margin:10px 0">${rows.length} moved · ${rows.filter(p => p.steam.steam).length} steam</div>
  <div style="overflow-x:auto"><table class="books"><tr><th>Leg</th><th>First</th><th>Now</th><th>Move</th><th>Last move</th><th>Direction</th><th>Steam</th><th></th></tr>${rows.slice(0, 200).map(tr).join('') || '<tr><td colspan="8">No line has moved yet.</td></tr>'}</table></div>`;
}

document.addEventListener('click', e => {
  const w = e.target.closest('[data-watch],[data-wlclear]'); if (!w) return;
  if (w.dataset.watch) watchToggle(w.dataset.watch); else Object.values(WL).forEach(x => { x.alerts = []; }), wlSave();
  render(); if (typeof detail === 'function' && $('#ov').classList.contains('show')) detail();
});
