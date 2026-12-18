/* Cow Props — in-app alerts feed.
   Material changes only: injury/status flips on slate teams, steam or
   trigger-crossing line moves, legs entering/leaving the picks, and
   spread/total verdict flips. Seeded from the shipped snapshot (news +
   steam already in data.js), then diffed on every live refresh in
   app.js poll(). Deduped by id; per-visitor seen state in localStorage.
   Honest empty state when nothing material has changed.
   Phantom guard: an alert is only genuine for the SAME slate from the
   SAME source. The NBA board can be the Muse snapshot (muse-sync.js)
   while poll() fetches the pipeline data.js; diffing those two sources
   (or two slates) manufactures line/pick/verdict "changes" that never
   happened, so such leagues are re-baselined silently instead. Seeded
   snapshot items are likewise baseline (marked seen) on first load and
   whenever the source/slate stamp changes since the last seed. */
const ALERTS_KEY = 'cow_alerts_v1', SEEN_KEY = 'cow_alerts_seen_v1', BASELINE_KEY = 'cow_alerts_baseline_v1';
/* Board identity per league: NBA is 'muse' only when muse-sync applied
   its snapshot (meta.muse_sync); everything else is the pipeline. */
const boardStamp = (meta, lg) => {
  meta = meta || {};
  const src = lg === 'nba' && meta.muse_sync ? 'muse' : 'pipeline';
  const slate = meta[lg + '_slate_date'] || (src === 'muse' ? meta.muse_sync.slateDate : '') || '';
  return src + '|' + slate;
};
/* Comparable = same source and (where both are known) same slate. */
const alertComparable = (oldMeta, newMeta, lg) => {
  const a = boardStamp(oldMeta, lg).split('|'), b = boardStamp(newMeta, lg).split('|');
  return a[0] === b[0] && (!a[1] || !b[1] || a[1] === b[1]);
};
const alertStore = () => readStored(ALERTS_KEY, v => Array.isArray(v), []);
const seenStore = () => readStored(SEEN_KEY, v => Array.isArray(v), []);
function saveAlerts(list) { LS.set(ALERTS_KEY, JSON.stringify(list.slice(0, 120))); }
function addAlerts(entries) {
  if (!entries.length) return 0;
  const cur = alertStore(), ids = new Set(cur.map(a => a.id));
  const fresh = entries.filter(a => !ids.has(a.id));
  if (fresh.length) saveAlerts([...fresh, ...cur].sort((a, b) => b.ts - a.ts));
  return fresh.length;
}
const alertId = parts => parts.join('|').toLowerCase().replace(/[^a-z0-9|]+/g, '-');
function seedAlerts() {
  const out = [];
  /* First load, source switch, or slate roll since the last seed: the
     snapshot is the new baseline, not "changes since you last looked". */
  const stamps = readStored(BASELINE_KEY, v => v && typeof v === 'object' && !Array.isArray(v), {});
  const reset = new Set(Object.keys(D.lg || {}).filter(lg => stamps[lg] !== boardStamp(D.meta, lg)));
  for (const [lg, l] of Object.entries(D.lg || {})) {
    const teams = new Set(slateTeams(l));
    (l.news || []).filter(n => teams.has(n.team)).slice(-30).forEach(n => out.push({
      id: alertId([lg, 'news', n.team, n.name, n.from, n.to, Math.round(n.ts || 0)]),
      lg, kind: 'injury', sev: /out/i.test(n.to) ? 'high' : 'med', ts: (n.ts || 0) * 1000,
      title: `${n.name} (${n.team}): ${n.from} → ${n.to}`,
      detail: 'Status change on a slate team since earlier builds. Re-check any leg on this team.',
      leg: null }));
    (l.props || []).filter(p => p.steam && p.steam.steam).forEach(p => out.push({
      id: alertId([lg, 'steam', p.id, p.line]),
      lg, kind: 'steam', sev: 'med', ts: Date.parse((D.meta || {})[lg + '_odds_snapshot'] || '') || Date.now(),
      title: `Steam: ${p.player} ${p.side} ${num(p.line)} ${p.label}`,
      detail: `Line moved ${p.steam.size > 0 ? '+' : ''}${p.steam.size} since first posted (${p.steam.n} moves). Trigger: ${(p.cow || {}).trigger ? p.cow.trigger.text : 're-check your book.'}`,
      leg: p.id }));
  }
  addAlerts(out);
  if (reset.size) {
    const seen = new Set(seenStore());
    out.filter(a => reset.has(a.lg)).forEach(a => seen.add(a.id));
    LS.set(SEEN_KEY, JSON.stringify([...seen]));
  }
  Object.keys(D.lg || {}).forEach(lg => { stamps[lg] = boardStamp(D.meta, lg); });
  LS.set(BASELINE_KEY, JSON.stringify(stamps));
}
function diffAlerts(oldD, newD) {
  const out = [], now = Date.now();
  for (const lg of Object.keys(newD.lg || {})) {
    /* No prior board for this league (first load), a source switch
       (Muse snapshot <-> pipeline), or a slate roll: re-baseline
       silently, never alert on the seam. */
    if (!(oldD.lg || {})[lg] || !alertComparable(oldD.meta, newD.meta, lg)) continue;
    const o = (oldD.lg || {})[lg] || {}, n = newD.lg[lg];
    const oldNews = new Set((o.news || []).map(x => alertId([x.team, x.name, x.from, x.to, Math.round(x.ts || 0)])));
    (n.news || []).filter(x => !oldNews.has(alertId([x.team, x.name, x.from, x.to, Math.round(x.ts || 0)])))
      .forEach(x => out.push({id: alertId([lg, 'news', x.team, x.name, x.from, x.to, Math.round(x.ts || 0)]),
        lg, kind: 'injury', sev: /out/i.test(x.to) ? 'high' : 'med', ts: (x.ts || 0) * 1000 || now,
        title: `${x.name} (${x.team}): ${x.from} → ${x.to}`,
        detail: 'New status change on refresh. Re-check legs on this team before tip.', leg: null}));
    const oldProps = {}; (o.props || []).forEach(p => oldProps[p.id] = p);
    (n.props || []).forEach(p => {
      const q = oldProps[p.id];
      if (q && q.line !== p.line && Math.abs(p.line - q.line) >= 1)
        out.push({id: alertId([lg, 'move', p.id, q.line, p.line]), lg, kind: 'steam', sev: 'med', ts: now,
          title: `Line move: ${p.player} ${num(q.line)} → ${num(p.line)} ${p.label}`,
          detail: `Trigger now: ${(p.cow || {}).trigger ? p.cow.trigger.text : 're-check.'}`, leg: p.id});
    });
    const oldPicks = new Set(o.picks || []), newPicks = new Set(n.picks || []);
    newPicks.forEach(id => { if (!oldPicks.has(id)) { const p = (n.props || []).find(x => x.id === id);
      if (p) out.push({id: alertId([lg, 'pick-in', id, newD.meta.generated]), lg, kind: 'pick', sev: 'med', ts: now,
        title: `New pick: ${p.player} ${p.side} ${num(p.line)} ${p.label}`,
        detail: `Entered Cow's picks on refresh. ${(p.cow || {}).trigger ? p.cow.trigger.text : ''}`, leg: id}); } });
    oldPicks.forEach(id => { if (!newPicks.has(id)) { const p = oldProps[id];
      if (p) out.push({id: alertId([lg, 'pick-out', id, newD.meta.generated]), lg, kind: 'pick', sev: 'high', ts: now,
        title: `Pick dropped: ${p.player} ${p.side} ${num(p.line)} ${p.label}`,
        detail: 'Left Cow\'s picks on refresh — line, news, or minutes changed. Do not force it.', leg: id}); } });
    if (typeof glBoard === 'function') {
      const oldBest = {}; glBoard(lg, o).forEach(r => { if (r.best) oldBest[r.g.id] = r.best.label; });
      glBoard(lg, n).forEach(r => { if (r.best && oldBest[r.g.id] && oldBest[r.g.id] !== r.best.label)
        out.push({id: alertId([lg, 'verdict', r.g.id, oldBest[r.g.id], r.best.label]), lg, kind: 'verdict', sev: 'med', ts: now,
          title: `Verdict flip ${r.g.away} @ ${r.g.home}: ${oldBest[r.g.id]} → ${r.best.label}`,
          detail: r.best.trigger || '', leg: null}); });
    }
  }
  return addAlerts(out);
}
const unseenAlerts = () => { const seen = new Set(seenStore()); return alertStore().filter(a => !seen.has(a.id) && (typeof S === 'undefined' || a.lg === S.lg)); };
function markAlertsSeen() { LS.set(SEEN_KEY, JSON.stringify(alertStore().map(a => a.id))); }
function alertsBanner() {
  const un = unseenAlerts().filter(a => a.lg === S.lg || S.lg === 'ucl');
  if (!un.length) return '';
  const top = un[0];
  return `<div class="warn alertbar"><b>${un.length} material change${un.length > 1 ? 's' : ''} since you last looked.</b>
    Latest: ${esc(top.title)} <span class="sub">${esc(fmtET(new Date(top.ts).toISOString()))}</span>
    <button class="chip on" data-view="alerts" style="margin-left:8px">View alerts</button></div>`;
}
function viewAlerts() {
  const list = alertStore().filter(a => a.lg === S.lg);
  const sev = {high: 'High', med: 'Med', low: 'Low'};
  const body = list.length ? list.map(a => `<div class="glrow"><div>
      <span class="lean ${a.sev === 'high' ? 'strong' : a.sev === 'med' ? 'lean2' : 'pass'}">${sev[a.sev] || a.sev}</span>
      <span class="pick">${esc(a.title)}</span> <span class="sub">${esc(a.lg.toUpperCase())} · ${esc(a.kind)} · ${esc(fmtET(new Date(a.ts).toISOString()))}</span>
      <div class="why">${esc(a.detail)}</div></div>
      ${a.leg ? `<button class="chip" data-open="${esc(a.leg)}">Leg</button>` : ''}</div>`).join('')
    : `<div class="empty">${cowMark(34)}<div>No material changes yet. Scratches, steam, trigger flips and pick changes will land here as refreshes diff the board.</div></div>`;
  return `<h1>${S.lg.toUpperCase()} Alerts</h1><div class="sub">Material changes only — injury/status flips, steam, legs in/out of the picks, verdict flips. Deduped; seen state is per visitor.</div>
    <div class="panel" style="margin-top:12px">${body}</div>
    ${list.length ? '<button class="chip" data-alerts-seen style="margin-top:10px">Mark all seen</button>' : ''}`;
}
