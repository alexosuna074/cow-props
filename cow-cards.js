/* Cow's Cards: Cow's parlays, chosen and analyzed the chat way.
   Living cards: every refresh rebuilds from the new board; this view diffs
   against the last snapshot the visitor saw and banners material changes
   (leg in/out, steam through a trigger, scratch). Locked at tip. */
const CC_KEY = 'cow_cards_seen';
function ccSnapshot(cards) {
  const snap = {};
  const all = [...(cards.windows || []), ...(cards.per_game || []), cards.best, cards.best_available].filter(Boolean);
  all.forEach(c => { snap[c.kind + '|' + c.name.replace(/ \(\d+ legs\)/, '')] =
    (c.legs || []).map(l => l.id + '|' + l.side + '|' + l.line + '|' + l.odds); });
  return snap;
}
function ccChanges(cards) {
  let prev = null;
  try { prev = JSON.parse(localStorage.getItem(CC_KEY) || 'null'); } catch (e) { /* ignore */ }
  const now = ccSnapshot(cards), out = [];
  if (prev && prev.snap) {
    Object.keys(now).forEach(k => {
      const a = new Set(prev.snap[k] || []), b = new Set(now[k]);
      const legName = id => { const p = P(id); return p ? p.player + ' ' + p.label : id; };
      b.forEach(x => { if (!a.has(x)) out.push(k.split('|')[1] + ': ' + legName(x.split('|')[0]) + ' is IN at ' + x.split('|')[2]); });
      a.forEach(x => { if (!b.has(x)) out.push(k.split('|')[1] + ': ' + legName(x.split('|')[0]) + ' is OUT (was ' + x.split('|')[2] + ') — scratch, steam through trigger, or a better leg replaced it'); });
    });
  }
  try { localStorage.setItem(CC_KEY, JSON.stringify({at: Date.now(), snap: now})); } catch (e) { /* ignore */ }
  return {changes: out, since: prev && prev.at};
}
function ccCountdown(iso) {
  if (!iso) return '';
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return 'LOCKED — tipped';
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60);
  return 'tips in ' + (h ? h + 'h ' : '') + (m % 60) + 'm';
}
function ccLeg(l, i) {
  const p = P(l.id);
  const stale = p && p.cow && !p.cow.trigger.passes;
  return `<article class="ccleg" data-open="${esc(l.id)}">
    <div class="cclegtop"><span class="ccrank">${i + 1}</span>
      <div class="cclegmain"><b>${esc(l.player)}</b> <span class="sidebadge ${l.side === 'over' ? 'o' : 'u'}">${l.side.toUpperCase()}</span>
      ${num(l.line)} ${esc(l.label)} <b class="odds">${fmtOdds(l.odds)}</b> <span class="sub">${esc(l.book || '')}</span>
      <div class="sub">${esc(l.matchup)} · ${fmtTime(l.start)} · score ${l.score} · ${esc(l.tier)}${l.stretch ? ' · <b>stretch leg</b>' : ''}</div></div>
      <div class="ccprob"><b>${Math.round(l.p * 100)}%</b><span>model</span><span class="${l.edge > 0 ? 'hg' : 'hr'}">${l.edge > 0 ? '+' : ''}${l.edge} edge</span></div></div>
    <div class="cowrow"><span class="cowpill ${esc(l.cow.matchup)}">Matchup ${esc(l.cow.matchup)} · #${l.matchup_rank} on card</span>
      <span class="cowpill trig">${esc(l.trigger)}</span></div>
    ${stale ? '<div class="warn ccstale">Stale leg: the line has moved past the trigger. Drop it or re-price at your book before playing.</div>' : ''}
    ${(l.v23_flags && l.v23_flags.length) ? `<div class="warn ccflags"><b>v2.3 flags:</b> ${l.v23_flags.map(esc).join(' · ')}</div>` : ''}
    <p class="cowreason">${esc(l.reason)}</p>
    <p class="cowrisk"><b>Risk:</b> ${esc(l.risk)}</p>
    <details class="cctrail"><summary>Reasoning trail — how Cow got here</summary>
      <ol>${(l.trail || []).map(s => `<li><b>${esc(s.k)}:</b> ${esc(s.t)}</li>`).join('')}</ol>
      <div class="sub">CLV: ${esc(l.clv || 'unverified')}</div></details>
  </article>`;
}
function ccCard(c) {
  if (!c) return '';
  if (!c.legs || !c.legs.length) return `<section class="panel cccard"><h2>${esc(c.name)}</h2>
    <div class="empty">${cowMark(30)}<div>${esc(c.empty || 'No card.')}</div></div></section>`;
  const locked = c.tip && Date.parse(c.tip) <= Date.now();
  return `<section class="panel cccard ${locked ? 'cclocked' : ''}">
    <div class="cchead"><h2>${c.kind === 'best' ? cowMark(24) : ''}${esc(c.name)}</h2>
      <span class="pill">${esc(ccCountdown(c.tip))}</span></div>
    <div class="sub">${esc(c.note)} Last checked ${esc(fmtET(D.meta.generated))} · rebuilds every refresh until tip.</div>
    <div class="kv cckv">
      <div><span class="mono">Combined odds</span><b>${c.combined_odds > 0 ? '+' : ''}${c.combined_odds}</b></div>
      <div><span class="mono">Chance all hit</span><b>${pct(c.est_prob, 1)}</b><span class="sub">book implies ${pct(c.implied, 1)}</span></div>
      <div><span class="mono">EV on $10</span><b class="${c.ev10 >= 0 ? 'hg' : 'hr'}">${c.ev10 >= 0 ? '+' : '−'}$${Math.abs(c.ev10).toFixed(2)}</b></div>
      <div><span class="mono">Suggested stake</span><b>${c.stake ? '$' + c.stake : 'Pass'}</b></div>
    </div>
    <div class="sub">${esc(c.stake_note || '')}</div>
    <div class="cclegs">${c.legs.map(ccLeg).join('')}</div>
    <div class="ccfoot">
      <p><b>Matchup ranking (best to worst):</b> ${esc((c.matchup_rank || []).join(' · '))}</p>
      <p><b>Weakest leg:</b> ${esc(c.weakest.player)} ${esc(c.weakest.side)} ${num(c.weakest.line)} ${esc(c.weakest.label)} (${Math.round(c.weakest.p * 100)}%) — ${esc(c.weakest.why)}</p>
      <p><b>Correlation:</b> ${esc(c.corr)}</p>
      <p><b>Game script:</b> ${esc(c.script || 'unverified')}</p>
      <p><b>Watch:</b> ${esc(c.watch || '')}</p>
    </div>
    <button class="chip on" data-ccslip="${esc(c.kind)}|${esc(c.name)}">Add card to my slip</button>
  </section>`;
}
function cowPlayHtml() {
  const l = L(), play = l.cow_play;
  if (!play) return '';
  if (!play.legs || !play.legs.length)
    return `<section class="panel cccard"><h2>${cowMark(24)}${esc(play.name)}</h2><div class="empty">${esc(play.note)}</div></section>`;
  let gl = '';
  try {
    if (typeof glBoard === 'function' && typeof glBestOfNight === 'function') {
      const best = glBestOfNight(glBoard(S.lg, l));
      if (best) gl = `<p><b>Best spread/total:</b> ${esc(best.label)}${best.odds != null ? ' ' + fmtOdds(best.odds) : ''} — ${esc(best.trigger || '')} ${esc(best.why || '')}</p>`;
      const mls = glBoard(S.lg, l).map(x => x.moneyline).filter(Boolean);
      if (mls.length) gl += `<p><b>Moneyline value check:</b> ${mls.map(m => esc(m.label) + ' ' + fmtOdds(m.odds) + ' — ' + esc(m.trigger)).join(' · ')}</p>`;
    }
  } catch (e) { /* game lines unverified: say nothing rather than invent */ }
  /* Singles-first (Dec 16: picks 10-1, parlays 0-for). Headline singles
     with per-leg quarter-Kelly stake; the parlay packaging sits below. */
  const dec = o => o > 0 ? 1 + o / 100 : 1 + 100 / Math.abs(o);
  const singles = `<section class="panel cccard" style="border-color:var(--amber,#d9a441)"><h2>${cowMark(24)}Singles first — where the edge is</h2>
    <div class="sub">Play these as singles (or the top two as one 2-legger). Parlays below are packaging, not the edge.</div>
    ${play.legs.map((l, i) => { const d = dec(l.odds), k = d > 1 ? (l.p * d - 1) / (d - 1) : 0;
      const stake = k > 0 ? Math.max(1, Math.min(50, Math.round(1000 * k / 4))) : 0;
      return `<div class="leg" data-open="${esc(l.id)}"><span class="ccrank">${i + 1}</span><div class="n"><b>${esc(l.player)}</b> ${esc(l.side)} ${num(l.line)} ${esc(l.label)} <b class="odds">${fmtOdds(l.odds)}</b>${l.stretch ? ' <span class="pill">stretch</span>' : ''}<s>model ${Math.round(l.p * 100)}% · score ${l.score} · ${esc(l.trigger)}</s></div><b>${stake ? '$' + stake : 'Pass'}</b></div>`; }).join('')}
    <div class="sub">Stake = quarter-Kelly on a $1,000 bankroll, capped $50 per single.</div></section>`;
  return singles + ccCard(play).replace('</section>', gl +
    `<p><b>Pre-tip recheck:</b> ${esc(play.recheck || 'Injury report, starters, and line vs trigger on every leg.')}</p></section>`);
}
function viewCowCards() {
  const l = L(), cards = l.cow_cards;
  if (!cards) return `<h1>Cow's Cards</h1><div class="empty">${cowMark(34)}<div>No cards built for this league yet.</div></div>`;
  const diff = ccChanges(cards);
  const banner = diff.changes.length ? `<div class="warn ccchange"><b>Card changed since you last looked${diff.since ? ' (' + new Date(diff.since).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}) + ')' : ''}:</b><br>${diff.changes.map(esc).join('<br>')}<br>Cards below are already rebuilt with the swap and its trigger.</div>` : '';
  const watch = (l.cow_watch || []).map(w => { const p = P(w.id); return p ?
    `<div class="leg" data-open="${esc(p.id)}"><span class="sidebadge ${p.side === 'over' ? 'o' : 'u'}">${p.side.toUpperCase()}</span>
     <div class="n">${esc(p.player)} ${num(p.line)} ${esc(p.label)}<s>${esc(w.why)} · ${esc(p.cow.trigger.text)}</s></div><b class="odds">${p.score}</b></div>` : ''; }).join('');
  return `<h1>${cowMark(30)}Cow's Cards</h1>
  <div class="sub">Chosen the exact way Cow picks in chat: super-deep scan of every player and market (steals/blocks scanned, never carded), parameters v2.3 in order — strict cards go short or empty with no filler, and the Best Available card always fills 3-4 flagged legs (small stake only) from unused players. Hard cuts (injury, elite matchup, minutes risk, bans, no repeats) apply to both; weakest leg named. ${esc(cards.scope.note)} Scanned ${cards.scope.scanned}, ${cards.scope.eligible} clear the strict bar. Living cards: rebuilt on every 15-minute refresh, locked at tip.</div>
  ${banner}
  ${sweatPanel()}
  ${ccCard(cards.best)}
  ${ccCard(cards.best_available)}
  ${cards.windows.map(ccCard).join('')}
  <h2 class="ccsec">Per game</h2>
  ${cards.per_game.map(ccCard).join('')}
  ${watch ? `<section class="panel"><h2>Watch list — closest to playable</h2>${watch}<div class="sub">One number or one news item away. Not carded until they clear the bar.</div></section>` : ''}
  <p class="sub">Model estimates, not guarantees. Main lines only; re-price every leg at your book and drop anything past its trigger. 21+.</p>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ccslip]'); if (!b) return;
  const [kind, name] = b.dataset.ccslip.split('|');
  const cards = L().cow_cards || {};
  const c = [cards.best, cards.best_available, ...(cards.windows || []), ...(cards.per_game || [])].find(x => x && x.kind === kind && x.name === name);
  if (!c) return;
  c.legs.forEach(l => {
    if (!SLIP.legs.some(x => x.id === l.id && x.side === l.side && x.lg === S.lg))
      SLIP.legs.push({id: l.id, side: l.side, lg: S.lg, line: l.line, odds: l.odds, player: l.player, label: l.label, team: l.team, opp: l.opp, start: l.start});
  });
  saveSlip(); renderSlip(); b.textContent = 'Added to slip ✓';
});

/* Live sweat: ESPN public scoreboard, client-side. Static site has no
   server, so scores poll from the visitor's browser every 60s while the
   tab is open; if ESPN refuses, say so instead of showing stale scores. */
function sweatPanel() {
  if (S.lg === 'ucl') return '';
  const started = (L().games || []).some(g => g.start && Date.parse(g.start) <= Date.now());
  if (!started) return '';
  setTimeout(loadSweat, 50);
  return `<section class="panel sweat" id="sweat"><h2>Live sweat</h2><div class="sub" id="sweatbody">Loading live scores…</div></section>`;
}
async function loadSweat() {
  const el = document.getElementById('sweatbody'); if (!el) return;
  const path = S.lg === 'nfl' ? 'football/nfl' : 'basketball/nba';
  try {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard`);
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    const mine = new Set((L().games || []).flatMap(g => [g.away, g.home]));
    const rows = (j.events || []).map(e => {
      const c = (e.competitions || [])[0] || {}, cs = c.competitors || [];
      const ab = cs.map(x => x.team && x.team.abbreviation);
      if (!ab.some(a => mine.has(a))) return '';
      const score = cs.map(x => `${x.team.abbreviation} ${x.score}`).join(' · ');
      const st = (e.status && e.status.type && (e.status.type.shortDetail || e.status.type.description)) || '';
      return `<div class="sweatrow"><b>${esc(score)}</b><span class="sub">${esc(st)}</span></div>`;
    }).filter(Boolean).join('');
    el.innerHTML = rows || 'No live games for this slate right now.';
    if (!window.__sweatTimer) window.__sweatTimer = setInterval(() => { if (!document.hidden && document.getElementById('sweatbody')) loadSweat(); }, 60000);
  } catch (e) {
    el.textContent = 'Live scores unavailable from ESPN right now — cards above are locked at tip; grades land from final box scores.';
  }
}
