/* Confirmed starters feed (Dec 16 order). ESPN public summary per game:
   when ESPN lists starter flags, those are CONFIRMED; before that we show
   projected starters from the board's role data, labeled projected — never
   dressed up as confirmed. Flags any presented pick whose role changed. */
function startersPanel() {
  if (S.lg !== 'nba') return '';
  setTimeout(loadStarters, 60);
  return `<section class="panel" id="starters"><h2>Starters</h2><div class="sub" id="startersbody">Checking ESPN for confirmed starters…</div></section>`;
}
async function loadStarters() {
  const el = document.getElementById('startersbody'); if (!el) return;
  const l = L(), games = upcomingGames(l);
  if (!games.length) { el.textContent = 'No upcoming games on this slate.'; return; }
  const projected = {};
  l.props.forEach(p => { if (p.ctx && p.ctx.starter) (projected[p.team] = projected[p.team] || new Set()).add(p.player); });
  try {
    const d = new Date(games[0].start);
    const ymd = d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
    const sb = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${ymd}`)).json();
    const mine = new Set(games.flatMap(g => [g.away, g.home]));
    const rows = [];
    for (const e of (sb.events || [])) {
      const cs = ((e.competitions || [])[0] || {}).competitors || [];
      const ab = cs.map(x => x.team && x.team.abbreviation);
      if (!ab.some(a => mine.has(a))) continue;
      let confirmed = null;
      try {
        const sum = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${e.id}`)).json();
        const teams = ((sum.boxscore || {}).players || []).map(t => ({
          abbr: t.team.abbreviation,
          starters: (t.statistics || []).flatMap(st => (st.athletes || []).filter(a => a.starter).map(a => a.athlete.displayName))
        })).filter(t => t.starters.length);
        if (teams.length) confirmed = teams;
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
        rows.push(`<div class="inj"><span class="s q">CONFIRMED</span><div><b>${esc(ab.join(' @ '))}</b><div class="sub">${confirmed.map(t => esc(t.abbr) + ': ' + t.starters.map(esc).join(', ')).join('<br>')}</div>${flags.map(f => `<div class="warn">${esc(f)}</div>`).join('')}</div></div>`);
      } else {
        rows.push(`<div class="inj"><span class="s">PROJECTED</span><div><b>${esc(ab.join(' @ '))}</b><div class="sub">Not confirmed by ESPN yet. Board-projected starters: ${ab.map(a => esc(a) + ': ' + [...(projected[a] || [])].slice(0, 6).map(esc).join(', ') || 'unverified').join(' · ')}</div></div></div>`);
      }
    }
    el.innerHTML = rows.join('') || 'No starter info for this slate yet.';
    if (!window.__startersTimer) window.__startersTimer = setInterval(() => { if (!document.hidden && document.getElementById('startersbody')) loadStarters(); }, 300000);
  } catch (e) {
    el.textContent = 'Starters feed unavailable from ESPN right now — treat every role as unconfirmed and re-check before tip.';
  }
}
