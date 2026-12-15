/* Cow Props — Champions League board.
   Data: window.UCL_DATA from scripts/ucl_board.py (ESPN fixtures + posted
   main-line odds; form from collect.py CSVs or the labelled sample).
   No player-prop odds feed exists, so score-or-assist names are
   candidates with a starts-only trigger, never priced legs. */
const U = () => window.UCL_DATA || {matches: [], generated: null, matchday: null};
const uclDay = () => { const ms = U().matches.filter(m => Date.parse(m.kickoff) > Date.now() - 3 * 3600e3);
  return ms.length ? ms[0].kickoff.slice(0, 10) : null; };
const uclToday = () => U().matches.filter(m => m.kickoff.slice(0, 10) === uclDay());
const uclIsMatchday = () => { const d = uclDay();
  return d && d === new Date().toLocaleDateString('en-CA', {timeZone: 'America/New_York'}); };
function uclMarketRow(mk) {
  return `<div class="glrow"><div><span class="pick">${esc(mk.label)}</span>
    ${mk.odds != null ? `<b class="odds"> ${fmtOdds(mk.odds)}</b>` : ' <span class="sub">no posted price</span>'}
    <span class="lean ${mk.strength === 'strong' ? 'strong' : mk.strength === 'lean' ? 'lean2' : 'pass'}">${mk.strength === 'lean' ? 'LEAN' : mk.strength.toUpperCase()}</span>
    <span class="sub">model ${Math.round(mk.p * 100)}%${mk.edge != null ? ` · edge ${mk.edge > 0 ? '+' : ''}${mk.edge} pts` : ''}</span>
    <div class="why">${esc(mk.why)}</div><div class="why"><b>Trigger:</b> ${esc(mk.trigger)}</div></div></div>`;
}
function uclMatchCard(m) {
  const xi = m.lineups ? `<div class="why"><b>Confirmed XI:</b> ${Object.entries(m.lineups).map(([t, xi]) =>
    `${esc(t)}: ${esc(xi.join(', '))}`).join('<br>')}</div>`
    : '<div class="why">Lineups not published yet — usually ~1 hour before kickoff. Score-or-assist legs are starts-only.</div>';
  const sga = m.sga && m.sga.length ? `<div class="why"><b>Score-or-assist candidates</b> (goals+assists per game, no posted price in feed): ${
    m.sga.map(s => `${esc(s.player)} (${esc(s.team)}, ${s.rate}/game in ${s.apps})`).join(' · ')}. ${esc(m.sga[0].trigger)}</div>` : '';
  return `<div class="panel" style="margin:10px 0"><h2>${esc(m.away)} @ ${esc(m.home)}</h2>
    <div class="sub">${esc(fmtET(m.kickoff))} · expected goals ${m.xg[1]}–${m.xg[0]} (away–home)${m.book ? ` · prices: ${esc(m.book)} via ESPN` : ' · no odds posted in feed yet'}</div>
    ${m.markets.map(uclMarketRow).join('')}${sga}${xi}</div>`;
}
function viewUCLTop() {
  const u = U(), today = uclToday(), bon = u.best_of_night;
  if (!u.matches.length) return `<h1>Champions League</h1><div class="empty">${cowMark(34)}<div>No UCL fixtures in the current snapshot. The next workflow rebuild will pull the next matchday.</div></div>`;
  const head = uclIsMatchday()
    ? `<div class="sub">Matchday today · ${today.length} matches · kickoffs ET. Value mix first, matchup as a flag, every leg with a trigger.</div>`
    : `<div class="warn">Off-day: no Champions League today. Next matchday is <b>${esc(u.matchday)}</b> (${today.length} matches) — board below is the early look; lines and lineups will move before kickoff.</div>`;
  const bonHtml = bon ? `<div class="panel bestnight"><h2>${cowMark(26)}Best of the night — UCL</h2>
    <div class="glrow"><div><span class="pick">${esc(bon.label)}</span> <span class="sub">${esc(bon.match)}</span>
    ${bon.odds != null ? `<b class="odds"> ${fmtOdds(bon.odds)}</b>` : ''}
    <span class="lean ${bon.strength === 'strong' ? 'strong' : 'lean2'}">${bon.strength.toUpperCase()}</span>
    <span class="sub">model ${Math.round(bon.p * 100)}%${bon.edge != null ? ` · edge +${bon.edge} pts` : ''}</span>
    <div class="why">${esc(bon.why)}</div><div class="why"><b>Trigger:</b> ${esc(bon.trigger)} Weakest part: form sample is ${esc(u.form_source)} data until the full collect runs; re-check lineups before kickoff.</div></div></div></div>` : '';
  return `<h1>Champions League</h1>${head}${alertsBanner()}${bonHtml}
    <div class="sub" style="margin:8px 0">Form source: ${esc(u.form_source)} · built ${esc(fmtET(u.generated))}. Edges shrunk halfway to the market, capped +8. No posted price = no invented line.</div>
    ${today.map(uclMatchCard).join('')}`;
}
function viewUCLGames() {
  const rest = U().matches.filter(m => m.kickoff.slice(0, 10) !== uclDay());
  return `<h1>UCL fixtures</h1><div class="sub">Next matchday first, then the following round. Kickoffs ET.</div>
    ${uclToday().map(uclMatchCard).join('')}
    ${rest.length ? `<h2 style="margin-top:18px">Following matchday</h2>${rest.map(uclMatchCard).join('')}` : ''}`;
}
function viewUCLParlay() {
  const today = uclToday();
  const legs = [];
  today.forEach(m => {
    const priced = m.markets.filter(mk => mk.odds != null && mk.edge != null && mk.edge >= 1.2)
      .sort((a, b) => b.edge - a.edge);
    if (priced[0]) legs.push({match: `${m.away} @ ${m.home}`, ...priced[0]});
    const sga = (m.sga || [])[0];
    if (sga) legs.push({match: `${m.away} @ ${m.home}`, label: `${sga.player} score or assist (SGP)`,
      odds: null, p: Math.min(0.72, 1 - Math.exp(-sga.rate)), edge: null, strength: 'lean',
      trigger: sga.trigger, why: `${sga.rate} goals+assists per game in ${sga.apps} UCL apps. No posted price in feed — only at your book's number, starts only.`});
  });
  legs.sort((a, b) => (b.edge ?? 0) - (a.edge ?? 0));
  const card = legs.slice(0, 12);
  const body = card.length >= 6
    ? `<div class="panel parlay"><h2>UCL value card · ${card.length} legs</h2>
       ${card.map(l => `<div class="leg"><div class="n">${esc(l.label)}<s>${esc(l.match)} · model ${Math.round(l.p * 100)}%${l.edge != null ? ` · edge +${l.edge}` : ''} · ${esc(l.trigger)}</s></div><b class="odds">${l.odds != null ? fmtOdds(l.odds) : 'book price'}</b></div>`).join('')}
       <div class="sub" style="margin-top:8px">Soccer rules: healthy value mix (result, totals, BTTS) plus score-or-assist SGP legs, 6–12 legs, more than one leg per match only when the edge is real. Weakest leg: ${esc(card[card.length - 1].label)} — first cut if lineups disappoint. Correlation: same-match legs move together; the combined chance is not the product.</div></div>`
    : `<div class="empty">${cowMark(34)}<div>Only ${card.length} legs clear the bar for the next matchday — not forcing a 6-leg card. Closest legs are on the Picks tab; re-check after lineups drop.</div></div>`;
  return `<h1>UCL parlay</h1><div class="sub">Next matchday ${esc(U().matchday || '')} · value mix + SGP score-or-assist.</div>${body}`;
}
function viewUCLAsk() {
  const bon = U().best_of_night;
  return `<h1>Ask Cow — UCL</h1><div class="panel"><div class="cowbox"><div class="mono">COW'S VERDICT</div>
    <p class="cowreason">${bon ? `Best UCL leg right now: <b>${esc(bon.label)}</b> (${esc(bon.match)})${bon.odds != null ? ` at ${fmtOdds(bon.odds)}` : ''}, model ${Math.round(bon.p * 100)}%. ${esc(bon.trigger)}` : 'No UCL leg clears the bar yet — check back after lineups.'}</p>
    <p class="cowrisk"><b>Risk:</b> rotation. A rested star kills score-or-assist legs; confirmed XIs land ~1 hour before kickoff and the alerts feed will flag material changes.</p></div></div>`;
}
