/* Confirmed starters feed (Dec 16 order). ESPN public summary per game:
   when ESPN lists starter flags, those are CONFIRMED; before that we show
   projected starters from the board's role data, labeled projected — never
   dressed up as confirmed. Flags any presented pick whose role changed.
   P0 fixes Dec 18, 2026:
   - ESPN scoreboard date is the ET game date, not UTC (a 7 PM ET tip is
     already tomorrow in UTC; the UTC query fetched the wrong slate).
   - ESPN abbreviations are mapped to internal board codes
     (GSW->GS, NOP->NO, NYK->NY, SAS->SA, UTA->UTAH, WAS->WSH, ...);
     unmapped, those games never matched the board and silently vanished.
   - CONFIRMED only when BOTH teams list exactly 5 starter flags; a
     partial flag set (one team, or <5) stays PROJECTED, labeled as such.
   - Summaries fetch in parallel and the rendered result is cached per
     slate for 5 minutes with an in-flight guard, so re-renders do not
     serially refetch every game (the 5-minute timer forces a refresh). */
const ESPN_TO_BOARD = {GSW: 'GS', NOP: 'NO', NYK: 'NY', SAS: 'SA', UTA: 'UTAH',
  WAS: 'WSH', PHO: 'PHX', BKLYN: 'BKN', BKN: 'BKN', NO: 'NO', GS: 'GS',
  NY: 'NY', SA: 'SA', UTAH: 'UTAH', WSH: 'WSH'};
const boardAbbr = a => ESPN_TO_BOARD[a] || a;
function etYmd(iso) {
  /* en-CA gives YYYY-MM-DD in the ET calendar day of the tip. */
  return new Date(iso).toLocaleDateString('en-CA', {timeZone: 'America/New_York'}).replace(/-/g, '');
}
function startersPanel() {
  if (S.lg !== 'nba') return '';
  setTimeout(loadStarters, 60);
  return `<section class="panel" id="starters"><h2>Starters</h2><div class="sub" id="startersbody">Checking ESPN for confirmed starters…</div></section>`;
}
async function loadStarters(force) {
  const el = document.getElementById('startersbody'); if (!el) return;
  const l = L(), games = upcomingGames(l);
  if (!games.length) { el.textContent = 'No upcoming games on this slate.'; return; }
  const key = games.map(g => g.away + '@' + g.home + ':' + g.start).join('|');
  const cache = window.__startersCache;
  if (!force && cache && cache.key === key && Date.now() - cache.at < 300000) {
    el.innerHTML = cache.html; return;
  }
  if (window.__startersInflight === key) return;   /* one fetch set at a time */
  window.__startersInflight = key;
  const projected = {};
  l.props.forEach(p => { if (p.ctx && p.ctx.starter) (projected[p.team] = projected[p.team] || new Set()).add(p.player); });
  try {
    const dates = [...new Set(games.map(g => etYmd(g.start)))];
    const boards = await Promise.all(dates.map(d =>
      fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${d}`)
        .then(r => r.json()).catch(() => ({events: []}))));
    const mine = new Set(games.flatMap(g => [g.away, g.home]));
    const seen = new Set(), events = [];
    boards.forEach(sb => (sb.events || []).forEach(e => {
      if (seen.has(e.id)) return; seen.add(e.id);
      const cs = ((e.competitions || [])[0] || {}).competitors || [];
      const ab = cs.map(x => boardAbbr(x.team && x.team.abbreviation));
      if (ab.some(a => mine.has(a))) events.push({e, ab});
    }));
    const rows = await Promise.all(events.map(async ({e, ab}) => {
      let confirmed = null, partial = false;
      try {
        const sum = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${e.id}`)).json();
        const teams = ((sum.boxscore || {}).players || []).map(t => ({
          abbr: boardAbbr(t.team.abbreviation),
          starters: [...new Set((t.statistics || []).flatMap(st =>
            (st.athletes || []).filter(a => a.starter).map(a => a.athlete.displayName)))]
        })).filter(t => ab.includes(t.abbr));
        /* CONFIRMED means a full five for BOTH teams, nothing less. */
        if (teams.length === 2 && teams.every(t => t.starters.length === 5)) confirmed = teams;
        else if (teams.some(t => t.starters.length)) partial = true;
      } catch (err) { /* fall through to projected, labeled */ }
      if (confirmed) {
        const flags = [];
        const starterSet = new Set(confirmed.flatMap(t => t.starters));
        (l.picks || []).map(P).filter(Boolean).forEach(p => {
          if (p.ctx && p.ctx.starter && ab.includes(p.team) && !starterSet.has(p.player))
            flags.push(`${p.player} was projected to start but is NOT in the confirmed five — role/minutes risk, re-check the leg.`);
          if (p.ctx && !p.ctx.starter && starterSet.has(p.player))
            flags.push(`${p.player} is confirmed starting (board had him off the bench) — minutes up.`);
        });
        return `<div class="inj"><span class="s q">CONFIRMED</span><div><b>${esc(ab.join(' @ '))}</b><div class="sub">${confirmed.map(t => esc(t.abbr) + ': ' + t.starters.map(esc).join(', ')).join('<br>')}</div>${flags.map(f => `<div class="warn">${esc(f)}</div>`).join('')}</div></div>`;
      }
      return `<div class="inj"><span class="s">PROJECTED</span><div><b>${esc(ab.join(' @ '))}</b><div class="sub">${partial ? 'ESPN starter flags are incomplete (not a full five per team), so this is not confirmed yet. ' : 'Not confirmed by ESPN yet. '}Board-projected starters: ${ab.map(a => esc(a) + ': ' + ([...(projected[a] || [])].slice(0, 6).map(esc).join(', ') || 'unverified')).join(' · ')}</div></div></div>`;
    }));
    const html = rows.join('') || 'No starter info for this slate yet.';
    window.__startersCache = {key, at: Date.now(), html};
    const el2 = document.getElementById('startersbody');
    if (el2) el2.innerHTML = html;
    if (!window.__startersTimer) window.__startersTimer = setInterval(() => { if (!document.hidden && document.getElementById('startersbody')) loadStarters(true); }, 300000);
  } catch (e) {
    el.textContent = 'Starters feed unavailable from ESPN right now — treat every role as unconfirmed and re-check before tip.';
  } finally {
    if (window.__startersInflight === key) window.__startersInflight = null;
  }
}
