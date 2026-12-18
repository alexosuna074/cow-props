/* Cow Props — main app. Views: Top 5, Browse/search, Game lines, Injuries, player detail modal. */
const D = window.PROP_DATA || {lg: {}, meta: {}};
const S = {lg: (D.meta.leagues || ['nba'])[0], view: 'top', game: 'all', mk: 'all', minHit: 0, full: false, soft: false, sort: 'game', gf: 'best', openPl: new Set(), limit: 2000, q: ''};
const IDX = {};
const LS = {get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }};
/* Stored data may be missing or corrupt (hand-edited, older version, another tab): parse inside try/catch, validate the shape, and reset cleanly instead of crashing. */
function readStored(key, valid, fallback) {
  const raw = LS.get(key);
  if (raw == null) return fallback;
  try { const v = JSON.parse(raw); if (valid(v)) return v; } catch (e) { /* fall through to reset */ }
  LS.set(key, JSON.stringify(fallback));
  return fallback;
}
const okLeg = x => x && typeof x.id === 'string' && typeof x.lg === 'string' && (x.side === 'over' || x.side === 'under');
const okBet = b => b && Array.isArray(b.legs) && Number.isFinite(+b.stake) && Number.isFinite(+b.dec) && b.legs.every(l => l && typeof l.id === 'string');
const SLIP = {legs: readStored('cow_slip', v => Array.isArray(v) && v.every(okLeg), []), stake: (() => { const s = +readStored('cow_stake', v => Number.isFinite(+v) && +v >= 1, 10); return s >= 1 ? s : 10; })()};
const BETS = readStored('cow_bets', v => Array.isArray(v) && v.every(okBet), []);
const saveBets = () => LS.set('cow_bets', JSON.stringify(BETS));
const saveSlip = () => { LS.set('cow_slip', JSON.stringify(SLIP.legs)); LS.set('cow_stake', SLIP.stake); };
const $ = s => document.querySelector(s);
const L = () => D.lg[S.lg] || {props: [], games: [], picks: [], parlays: [], consistency: [], game_lines: [], injuries: {}};
/* ONE consistent slate: every view derives from not-yet-started games.
   A started game left in an older snapshot (10 PM ET tip viewed after
   midnight) must not set the slate date, inflate the game count, or
   appear in filters with zero props. */
const upcomingGames = l => (l.games || []).filter(g => !g.start || Date.parse(g.start) > Date.now()).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
const slateTeams = l => [...new Set(upcomingGames(l).flatMap(g => [g.away, g.home]))].sort();
const fmtET = iso => { try { const d = new Date(iso); return isNaN(d) ? String(iso || '') : d.toLocaleString('en-US', {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'}) + ' ET'; } catch (e) { return String(iso || ''); } };

function index() {
  for (const lg of Object.keys(D.lg)) {
    const I = IDX[lg] = {byId: {}, byPid: {}, games: {}};
    D.lg[lg].props.forEach(p => { I.byId[p.id] = p; (I.byPid[p.pid] = I.byPid[p.pid] || []).push(p); });
    D.lg[lg].games.forEach(g => I.games[g.id] = g);
  }
}
const P = id => (IDX[S.lg] || {byId: {}}).byId[id];
const recM = p => p.m[p.side];
const TEAM_LOGO = (lg, t) => `img/logo/${lg}/${String(t).toLowerCase()}.png`;
const logo = t => `<img class="lg" src="${TEAM_LOGO(S.lg, t)}" alt="" onerror="this.style.display='none'">`;

/* ---------------------------------------------------------------- slip */
/* a slip leg keeps its own league stamp, so switching the NBA/NFL toggle never re-labels or loses legs */
/* Slip integrity (Dec 18 v4): a leg is priced at (1) your typed my-book
   number if entered, else (2) the line/odds stored when you added it,
   else (3) current board. Board moves are flagged, never silently
   repriced; legs that leave the board stay visible as missing, never
   silently dropped. Copy/share/log all read slipLegs(), so they inherit
   the typed/stored number. */
function slipLegs() {
  return SLIP.legs.map(x => {
    const raw = (IDX[x.lg] || {byId: {}}).byId[x.id];
    if (!raw) return {missing: true, x, side: x.side, lg: x.lg,
      p: {id: x.id, player: x.player || x.id, label: x.label || '', team: x.team || '', opp: x.opp || '',
          home: x.home, line: x.line, game: x.game, start: x.start, m: {[x.side]: {odds: x.odds, p: 0}}}};
    let p = raw;
    const typed = typeof MB !== 'undefined' && MB.legs && MB.legs[x.id] && MB.legs[x.id].line != null;
    if (typed && typeof mbApply === 'function') { try { p = mbApply(Object.assign({}, raw, {side: x.side})); } catch (e) { p = raw; } }
    const boardLine = raw.line, boardOdds = raw.m[x.side] && raw.m[x.side].odds;
    const useLine = typed ? p.line : (x.line != null ? x.line : boardLine);
    const useOdds = typed ? (p.m[x.side] && p.m[x.side].odds) : (x.odds != null ? x.odds : boardOdds);
    const changed = !typed && x.line != null && (+x.line !== +boardLine || (x.odds != null && +x.odds !== +boardOdds));
    const eff = Object.assign({}, p, {line: useLine,
      m: Object.assign({}, p.m, {[x.side]: Object.assign({}, p.m[x.side], {odds: useOdds})})});
    return {p: eff, side: x.side, lg: x.lg, x, typed: !!typed, changed,
      wasLine: x.line, wasOdds: x.odds, boardLine, boardOdds,
      offBook: !!(p.off || (p.mb && p.mb.off))};
  });
}
const legKey = (lg, id, side) => [lg, id, side].join('|');
function renderSlip() {
  const allLegs = slipLegs(), legs = allLegs.filter(l => !l.missing), box = $('#slip');
  $('#slipbtn').textContent = 'Slip' + (allLegs.length ? ' · ' + allLegs.length : '');
  if (!allLegs.length) { box.innerHTML = '<div class="empty" style="padding:10px 0">' + cowMark(34) + '<div>Your slip is empty. Add legs from any card.</div></div>'; return; }
  let dec = 1, prob = 1; const games = {};
  legs.forEach(({p, side}) => { const m = p.m[side]; dec *= decimal(m.odds); prob *= m.p; games[p.game] = (games[p.game] || 0) + 1; });
  if (legs.length > 1) prob = corrJoint(legs).adj;      // correlation-adjusted, not the product
  const corr = Object.values(games).some(n => n > 1), st = SLIP.stake, ev = prob * st * (dec - 1) - (1 - prob) * st;
  const am = dec >= 2 ? '+' + Math.round((dec - 1) * 100) : '-' + Math.round(100 / (dec - 1));
  box.innerHTML = allLegs.map(l => { const {p, side, lg} = l;
    const flag = l.missing ? '<s class="hr">No longer on the board — kept on your slip at the added number, not repriced or dropped. Remove it before logging.</s>'
      : l.offBook ? '<s class="hr">Not offered at your book — flagged, not dropped.</s>'
      : l.typed ? `<s>Your book number ${num(p.line)} ${fmtOdds(p.m[side].odds)} (board ${num(l.boardLine)})</s>`
      : l.changed ? `<s class="hr">Changed since added: board now ${num(l.boardLine)} ${fmtOdds(l.boardOdds)} — slip keeps your added ${num(l.wasLine)} ${fmtOdds(l.wasOdds)}</s>` : '';
    return `<div class="leg"><span class="sidebadge ${side === 'over' ? 'o' : 'u'}">${side.toUpperCase()}</span><div class="n">${esc(p.player)} ${num(p.line)} ${esc(p.label)}<s>${esc(p.team)} ${p.home ? 'vs' : '@'} ${esc(p.opp)}${l.missing ? '' : ' · model ' + Math.round(p.m[side].p * 100) + '%'}</s>${flag}${l.missing ? '' : corrBadge(p, legs)}</div><b class="odds">${fmtOdds(p.m[side].odds)}</b><button class="x2" data-unslip="${esc(legKey(lg, p.id, side))}" aria-label="Remove leg">×</button></div>`; }).join('') +
    (legs.length ? `<div class="ctl"><span class="sub">Stake $</span><input id="stake" type="number" min="1" value="${num(st)}"></div><div class="kv"><div><span class="mono">Combined</span><b>${legs.length > 1 ? am : fmtOdds(legs[0].p.m[legs[0].side].odds)}</b></div><div><span class="mono">Pays</span><b>$${(st * dec).toFixed(2)}</b></div><div><span class="mono">${legs.length > 1 ? 'Chance all hit (adjusted)' : 'Est. true prob'}</span><b>${pct(prob, 1)}</b></div><div><span class="mono">Model EV</span><b class="${ev >= 0 ? 'hg' : 'hr'}">${ev >= 0 ? '+' : '−'}$${Math.abs(ev).toFixed(2)}</b></div></div>` : '<div class="sub">No legs left on the board to price.</div>') +
    corrBlock(legs, st) +
    '<div class="ctl"><span class="sub">Odds you actually got (optional)</span><input id="betodds" type="number" inputmode="numeric" placeholder="e.g. +264 or -110" style="width:96px"></div><div class="sub" style="margin-top:4px">Prices shown are the best posted per leg; your book may differ, so enter your real odds.</div><button class="chip on" data-logbet style="margin-top:10px">Log this bet</button> <button class="chip" data-clearslip style="margin-top:10px">Clear slip</button>';
  box.insertAdjacentHTML('beforeend', slipExtras(legs));
}

/* ---------------------------------------------------------------- chrome */
/* Six simple tabs; the rest sit one tap away in a small row under the tab they belong to. */
const GROUPS = [['top', 'Picks', [['top', 'Picks']]], ['cards', "Cow's Cards", [['cards', "Cow's Cards"]]], ['build', 'Parlay', [['build', 'Parlay']]], ['ask', 'Ask Cow', [['ask', 'Ask Cow']]],
  ['pg', 'Players', [['pg', 'Search a player'], ['browse', 'Full board']]], ['games', 'Games', [['games', 'Lines'], ['def', 'Defense'], ['match', 'Matchups'], ['inj', 'Injuries'], ['steam', 'Line moves'], ['sim', 'Simulator']]], ['alerts', 'Alerts', [['alerts', 'Alerts']]], ['rec', 'Record', [['rec', 'Record'], ['tracker', 'Tracker'], ['bank', 'Bankroll'], ['clv', 'Closing lines'], ['grades', "Yesterday's grades"]]]];
const subNav = () => { const g = GROUPS.find(x => x[2].some(k => k[0] === S.view)); return g && g[2].length > 1 ? `<div class="subnav">${g[2].map(([k, n]) => `<button class="${S.view === k ? 'on' : ''}" data-view="${k}">${n}</button>`).join('')}</div>` : ''; };
function renderChrome() {
  $('#lgseg').innerHTML = [...(D.meta.leagues || []), ...(window.UCL_DATA ? ['ucl'] : [])].map(l => `<button class="${l === S.lg ? 'on' : ''}" data-lg="${esc(l)}">${l.toUpperCase()}</button>`).join('');
  $('#nav').innerHTML = GROUPS.map(([first, n, keys]) => { const badge = first === 'alerts' && typeof unseenAlerts === 'function' ? unseenAlerts().length : 0; return `<button class="${keys.some(k => k[0] === S.view) ? 'on' : ''}" data-view="${keys.some(k => k[0] === S.view) ? S.view : first}">${n}${badge ? ` <span class="navbadge">${badge}</span>` : ''}</button>`; }).join('');
  const m = D.meta;
  const st = m[S.lg + '_stats_through'];
  const notif = window.Notification && location.protocol !== 'file:' ? (Notification.permission === 'granted' ? '<br>alerts on' : '<br><a href="#" data-alerts>Enable late-news alerts</a>') : '';
  const snapAge = m[S.lg + '_odds_snapshot'] ? (Date.now() - Date.parse(m[S.lg + '_odds_snapshot'])) / 60000 : null;
  const stale = snapAge != null && snapAge > 90 ? `<br><b style="color:var(--amber)">Stale lines (${snapAge > 1440 ? Math.round(snapAge / 1440) + 'd' : Math.round(snapAge / 60) + 'h'} old): re-check your book before trusting any grade.</b>` : '';
  const up = S.lg === 'ucl' ? [] : upcomingGames(L());
  const slateStale = !up.length && (L().games || []).length ? '<br><b style="color:var(--amber)">Slate has already tipped — waiting on the next refresh for the upcoming slate.</b>' : '';
  if (S.lg === 'ucl') { $('#fresh').innerHTML = `UCL built <b>${esc(fmtET((window.UCL_DATA || {}).generated))}</b><br>Next matchday ${esc((window.UCL_DATA || {}).matchday || '–')}`; return; }
  $('#fresh').innerHTML = `Lines <b>${esc(snapTime(S.lg) || '–')}</b><br>Stats through ${st ? esc(fmtDate(st)) : '–'} · built ${esc(fmtET(m.generated))}${stale}${slateStale}${notif}`;
}

function render() {
  // keep what the user is typing (stake / own odds / focus) across re-renders such as the 5-minute data refresh
  const keep = {stake: ($('#stake') || {}).value, odds: ($('#betodds') || {}).value, focus: (document.activeElement || {}).id};
  renderChrome(); renderSlip();
  if ($('#stake') && keep.stake !== undefined && keep.focus === 'stake') $('#stake').value = keep.stake;
  if ($('#betodds') && keep.odds) $('#betodds').value = keep.odds;
  if (keep.focus && $('#' + keep.focus) && keep.focus !== 'bq') { try { $('#' + keep.focus).focus(); } catch (e) { /* ignore */ } }
  const v = {alerts: viewAlerts, top: viewTop, browse: viewBrowse, games: viewGames, def: viewDef, inj: viewInj, rec: viewRec, match: viewMatch, clv: viewCLV, bank: viewBank, tracker: viewTracker, steam: viewSteam, sim: viewSim, grades: viewGrades, build: viewPB, pg: viewPG, ask: viewAsk, cards: viewCowCards}[S.view];
  const uclView = {cards: viewUCLParlay, top: viewUCLTop, games: viewUCLGames, build: viewUCLParlay, ask: viewUCLAsk, alerts: viewAlerts}[S.view];
  $('#view').innerHTML = subNav() + (S.lg === 'ucl' ? (uclView ? uclView() : viewUCLTop()) : D.lg[S.lg] ? v() : '<div class="empty">No data for this league yet. Run the odds + props build.</div>');
  $('#sources').innerHTML = sources();
  if (typeof mobileTune === 'function') mobileTune();
}

function sources() {
  if (S.lg === 'ucl') return `<b>Sources & timestamps.</b> Fixtures and main-line odds: ESPN public scoreboard (posted book prices, built ${esc(fmtET((window.UCL_DATA || {}).generated))}). Form: Champions League collect (${esc((window.UCL_DATA || {}).form_source || 'sample')} data). No player-prop odds feed — score-or-assist names are candidates, not priced legs. Edges shrunk halfway to the market, capped +8. 21+. Gamble responsibly.`;
  const m = D.meta;
  return `<b>Sources & timestamps.</b> Lines: Action Network aggregate of posted sportsbook prices (snapshot ${esc(snapTime(S.lg))}). Player/team stats: ESPN box scores${S.lg === 'nba' ? ', Basketball Reference (usage, assist rate, pace, ratings)' : ', nflverse'}, through ${esc(fmtDate(m[S.lg + '_stats_through']))}. Injuries: ESPN injury feed, fetched ${esc(fmtET(m.generated))}.
  Cow's model % is shrunk toward the market's no-vig price and edge claims are capped at +8 pts until calibration earns more. Not a guarantee. Simulated/estimated figures are labelled; prices shown are real posted prices. Parlay probabilities assume independence unless flagged. 21+. Gamble responsibly.`;
}

/* ---------------------------------------------------------------- top 5 */
function viewTop() {
  const l = L(), tpc = tpIsDefault() ? null : tpPick(), picks = tpc ? tpc.picks : l.picks.map(P).filter(Boolean), nFull = picks.filter(p => recM(p).full).length;
  const upGames = upcomingGames(l);
  const slate = upGames.length ? fmtDay(upGames[0].start) : '';
  const byId = {}; l.props.forEach(p => byId[p.id] = p);
  const avgPass = picks.length ? Math.round(picks.reduce((a, p) => a + recM(p).passes / (recM(p).F.length + recM(p).H.length), 0) / picks.length * 100) : 0;
  const warn = !picks.length ? `<div class="warn">No leg clears Cow's bar on this slate. That is a valid answer: do not force a card. The watch list below is what is closest.</div>`
    : `<div class="warn" style="border-color:var(--pasture)">Ranked Cow's way: role and minutes first, injury impact, matchup as a flag (never a veto), teammate competition, last-3 trend and floor, 70%+ hit rate, 15%+ projection gap. Every leg shows its matchup verdict, its play/drop trigger, and the reason in plain English. ${nFull} of ${picks.length} pass every check.</div>`;
  const news = (l.news || []).slice(-8).reverse();
  const newsHtml = news.length ? `<div class="panel" style="margin-top:14px"><h2>Late news since earlier builds</h2>${news.map(n => `<div class="inj"><span class="s q">${esc(n.team)}</span><div><b>${esc(n.name)}</b> <span class="sub">${esc(n.from)} → ${esc(n.to)} · ${new Date(n.ts * 1000).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}</span></div></div>`).join('')}<div class="sub" style="margin-top:6px">A returning teammate can kill a leg; an extra absence can help one. Re-check the cards below.</div></div>` : '';
  const sc = l.scope || {}, exc = Object.entries(sc.excluded || {}).map(([k, v]) => `${v} ${k}`).join(', ');
  const scopeLine = `<div class="warn" style="border-color:var(--pasture)"><b>Scope:</b> ${sc.scanned ?? l.props.length} main-line props scanned, ${sc.published ?? l.props.length} published across ${sc.games_with_lines ?? new Set(l.props.map(p => p.game)).size} of ${upGames.length} upcoming games${sc.games_on_slate != null ? ` (${sc.games_on_slate} games on the schedule)` : ''}.${(sc.games_without_lines || []).length ? ` <b>No lines posted yet:</b> ${esc(sc.games_without_lines.join(', '))}.` : ''}${(sc.teams_without_props || []).length ? ` <b>No published props:</b> ${esc(sc.teams_without_props.join(', '))} (their lines were single-book/unverified and excluded, not missing from the slate).` : ''} Excluded: ${exc || 'none'}${sc.steals_blocks_scanned_not_shown ? `; ${sc.steals_blocks_scanned_not_shown} steals/blocks props scanned and never shown` : ''}. Not every sportsbook is covered (DraftKings, PrizePicks and Underdog are not available to this app).</div>`;
  const det = (title, inner) => `<details class="panel" style="margin:8px 0" data-dk="${esc(title.split(' ')[0])}" ${DET_OPEN.has(title.split(' ')[0]) ? 'open' : ''}><summary style="cursor:pointer;font-weight:700">${title}</summary>${inner}</details>`;
  const nInj = [...new Set(picks.flatMap(p => [p.team, p.opp]))].reduce((a, tm) => a + ((l.injuries || {})[tm] || []).filter(e => e.out || e.conflict).length, 0);
  return `<h1>Cow's picks</h1>${alertsBanner()}${typeof cowPlayHtml === 'function' ? cowPlayHtml() : ''}${typeof startersPanel === 'function' ? startersPanel() : ''}${cowGradeHtml()}<div class="sub">${esc(slate)} · ${upGames.length} games · best legs overall, no forced split. Tap a card to see why.</div>
  ${tpToggles()}${tpc ? `<div class="sub" style="margin-bottom:6px">Your filters are on (${tpc.pool} picks match).</div>` : ''}${favSections(picks)}
  ${det(`Filters${tpc ? ' · active' : ''}`, tpPanel())}${det(`Injury watch · ${nInj} listed on these teams`, injWatch(picks) + newsHtml)}${det('About this slate', scopeLine + warn)}
  ${(l.cow_watch || []).length ? det('Watch list · closest to playable', `<div class="panel watchlist">${l.cow_watch.map(w => { const p = P(w.id); return p ? `<div class="leg" data-open="${esc(p.id)}"><span class="sidebadge ${p.side === 'over' ? 'o' : 'u'}">${p.side.toUpperCase()}</span><div class="n">${esc(p.player)} ${num(p.line)} ${esc(p.label)}<s>${esc(w.why)} · ${esc(p.cow.trigger.text)}</s></div><b class="odds">${p.score}</b></div>` : ''; }).join('')}<div class="sub" style="margin-top:6px">One number or one news item away. Not carded until they clear the bar.</div></div>`) : ''}
  ${det('Cards by tip window', `<div class="grid2">${(l.parlays || []).map(pr => parlayCard(pr)).join('') || '<div class="empty">No legs to build from.</div>'}</div><div style="margin-top:16px">${stressTest((l.parlays || [])[1], byId)}</div>`)}`;
}

/* ---------------------------------------------------------------- browse */
const MK_ORDER = ['points', 'threes', 'pra', 'pr', 'pa', 'ra', 'rebounds', 'assists'];
const STATS = () => [...new Set(L().props.map(p => p.stat))].sort((x, y) => (MK_ORDER.indexOf(x) + 1 || 99) - (MK_ORDER.indexOf(y) + 1 || 99)).map(s => [s, (L().props.find(p => p.stat === s) || {}).label]);
function filtered() {
  const q = S.q.trim().toLowerCase();
  // Full board derives from the upcoming slate only: a started game left
  // in the snapshot (board rolled to tomorrow) must not leak its props
  // into browse rows (Dec 17, 2026: DAL @ PHI rows broke verify runs).
  const upIds = new Set(upcomingGames(L()).map(g => String(g.id)));
  let r = L().props.filter(p => {
    if (upIds.size && !upIds.has(String(p.game))) return false;
    const m = recM(p), h = ratio(p.hit[p.side].l10);
    if (S.game !== 'all' && String(p.game) !== S.game) return false;
    if (S.mk !== 'all' && p.stat !== S.mk) return false;
    if (S.full && !m.full) return false;
    if (S.minHit && (h == null || h < S.minHit / 100)) return false;
    if (S.soft && !(p.allowed.rank && (p.side === 'over' ? p.allowed.rank > p.allowed.n - 10 : p.allowed.rank <= 10))) return false;
    if (q && !(p.player.toLowerCase().includes(q) || p.team.toLowerCase() === q || p.opp.toLowerCase() === q)) return false;
    return true;
  });
  const key = {ev: p => -recM(p).ev, p: p => -recM(p).p, edge: p => -recM(p).edge, l10: p => -(ratio(p.hit[p.side].l10) || 0),
    game: p => 0, player: p => p.player, line: p => -p.line, gap: p => -Math.abs((p.proj - p.line) / p.line)}[S.sort];
  if (S.sort === 'game') {
    const gs = {}; L().games.forEach(g => gs[g.id] = g);
    const mo = m => (MK_ORDER.indexOf(m) + 1 || 99);
    return r.sort((a, b) => (Date.parse(gs[a.game]?.start) - Date.parse(gs[b.game]?.start)) || (a.game - b.game) || ((a.home ? 1 : 0) - (b.home ? 1 : 0)) || a.team.localeCompare(b.team)
      || a.player.localeCompare(b.player) || (mo(a.stat) - mo(b.stat)));
  }
  return r.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0));
}
function viewBrowse() {
  const l = L(), rows = filtered(), show = rows.slice(0, S.limit);
  const propGameIds = new Set(l.props.map(p => p.game));
  const gopts = upcomingGames(l).map(g => `<option value="${g.id}" ${String(g.id) === S.game ? 'selected' : ''}>${esc(g.away)} @ ${esc(g.home)} · ${fmtTime(g.start)}${propGameIds.has(g.id) ? '' : ' · no published props'}</option>`).join('');
  const sopts = [['game', 'Game order (first to last tip)'], ['ev', 'Best EV'], ['p', 'Model %'], ['edge', 'Edge vs price'], ['l10', 'Last-10 hit rate'], ['gap', 'Projection gap'], ['line', 'Highest line'], ['player', 'Player A–Z']].map(([k, n]) => `<option value="${k}" ${S.sort === k ? 'selected' : ''}>${n}</option>`).join('');
  return `<h1>All props</h1><div class="sub">Every main-line prop with a posted price (${l.props.length}). Search any player in the bar above, or filter here. Click a row for the full breakdown.</div>
  <div class="filters"><input id="bq" type="search" placeholder="Filter by player or team…" value="${esc(S.q)}" style="padding:9px 12px;border-radius:10px;border:1px solid var(--line);background:var(--panel);width:220px">
  <select id="fgame"><option value="all">All games</option>${gopts}</select><select id="fsort">${sopts}</select>
  <label class="sub">Min L10 hit % <input id="fhit" type="number" min="0" max="100" step="5" value="${S.minHit}" style="width:64px"></label>
  <button class="chip ${S.full ? 'on' : ''}" data-tog="full">Passes all filters</button><button class="chip ${S.soft ? 'on' : ''}" data-tog="soft">Soft matchups only</button>
  <span class="sub">${rows.length} props</span></div>
  <div class="chips" style="margin-bottom:10px"><button class="chip ${S.mk === 'all' ? 'on' : ''}" data-mk="all">All markets</button>${STATS().map(([s, n]) => `<button class="chip ${S.mk === s ? 'on' : ''}" data-mk="${s}">${esc(n)}</button>`).join('')}</div>
  <div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Player</th><th>Market</th><th>Line</th><th>Over</th><th>Under</th><th>L5</th><th>L10</th><th>Season</th><th class="hide-m">Proj</th><th>Model</th><th>Edge</th><th class="hide-m">Opp rank</th><th class="hide-m">Filters</th></tr></thead><tbody>
  ${S.sort === 'game' ? groupedRows(show, l) : show.map(browseRow).join('')}</tbody></table></div>
  ${rows.length > show.length ? `<button class="more" data-more>Show more (${rows.length - show.length} left)</button>` : ''}${rows.length ? '' : '<div class="empty">No props match those filters.</div>'}`;
}
function groupedRows(show, l) {
  const gs = {}; l.games.forEach(g => gs[g.id] = g);
  let lastG = null, lastT = null, lastP = null, lastPT = null, out = '';
  show.forEach(p => {
    if (p.game !== lastG) {
      const g = gs[p.game] || {};
      out += `<tr class="grp"><td colspan="13" style="background:#0B1220;color:var(--pink,#E8A33D);font-weight:700;padding:12px 10px;border-top:2px solid var(--pink,#E8A33D)">${esc(g.away)} @ ${esc(g.home)} · ${fmtTime(g.start)}${g.spread_home != null ? ` · ${esc(g.home)} ${g.spread_home > 0 ? '+' : ''}${g.spread_home}` : ''}${g.total != null ? ` · total ${g.total}` : ''}</td></tr>`;
      lastG = p.game; lastT = null;
    }
    if (p.team !== lastT) { out += `<tr class="grp"><td colspan="13" style="background:#0E1626;color:var(--cyan,#2ee66b);padding:6px 10px;font-size:12px;letter-spacing:.06em">${esc(p.team)} ${p.home ? '(home)' : '(away)'}</td></tr>`; lastT = p.team; }
    if (p.pid !== lastP || p.team !== lastPT) {
      const mine = show.filter(x => x.pid === p.pid), open = S.openPl.has(String(p.pid)) || !!S.q.trim();
      const best = mine.reduce((a, b) => (a.score >= b.score ? a : b));
      out += `<tr class="plrow" data-xpl="${esc(String(p.pid))}" style="cursor:pointer"><td colspan="13"><div class="pl">${avatar(p)}<div><div class="nm">${open ? '▾' : '▸'} ${esc(p.player)}</div><div class="sb">${esc(p.pos)} · ${mine.length} props · best: ${esc(best.label)} ${best.side === 'over' ? 'O' : 'U'} ${best.line}</div></div></div></td></tr>`;
      lastP = p.pid; lastPT = p.team;
    }
    if (S.openPl.has(String(p.pid)) || S.q.trim()) out += browseRow(p);
  });
  return out;
}
function browseRow(p) {
  const m = recM(p), h = p.hit[p.side], all = [...m.F, ...m.H], ok = all.filter(f => f.pass === true).length, a = p.allowed;
  const gap = (p.proj - p.line) / p.line;
  return `<tr data-open="${esc(p.id)}" class="${p.tier === 2 ? 'veto' : ''}" title="${p.tier === 2 ? esc('Excluded from ranked lists: ' + (p.tier_why || []).join('; ')) : p.tier === 1 ? esc('Score capped: ' + (p.tier_why || []).join('; ')) : ''}"><td><div class="pl">${avatar(p)}<div><div class="nm">${esc(p.player)}</div><div class="sb">${esc(p.team)} ${p.home ? 'vs' : '@'} ${esc(p.opp)} · ${esc(p.pos)}</div></div></div></td>
  <td>${esc(p.label)}</td><td class="num"><b>${num(p.line)}</b></td><td class="odds ${p.side === 'over' ? 'hg' : ''}">${fmtOdds(p.best.over[0])}</td><td class="odds ${p.side === 'under' ? 'hg' : ''}">${fmtOdds(p.best.under[0])}</td>
  <td class="${hitCls(ratio(h.l5))}">${hs(h.l5)}</td><td class="${hitCls(ratio(h.l10))}">${hs(h.l10)}</td><td class="${hitCls(ratio(h.season))}">${hs(h.season)}</td>
  <td class="hide-m num">${fnum(p.proj, 1)} <span class="${(p.side === 'over' ? gap : -gap) >= .15 ? 'hg' : 'sub'}">${gap >= 0 ? '+' : ''}${Math.round(gap * 100)}%</span></td>
  <td><span class="sidebadge ${p.side === 'over' ? 'o' : 'u'}">${p.side === 'over' ? 'O' : 'U'}</span><b>${Math.round(m.p * 100)}%</b></td><td class="${m.edge > 0 ? 'hg' : 'hr'} num">${m.edge > 0 ? '+' : ''}${(m.edge * 100).toFixed(1)}</td>
  <td class="hide-m">${a.rank ? ord(a.rank) + '/' + a.n : '–'}</td><td class="hide-m ${m.full ? 'hg' : ''}">${ok}/${all.length}${m.full ? ' ✓' : ''}</td></tr>`;
}

/* ---------------------------------------------------------------- games / injuries */
function viewGames() {
  const l = L(), board = glBoard(S.lg, l), bon = glBestOfNight(board);
  const gf = S.gf || 'best';
  const chips = [['best', 'Best per game'], ['spread', 'Spreads'], ['total', 'Over / Under'], ['all', 'Both sides']]
    .map(([k, n]) => `<button class="chip ${gf === k ? 'on' : ''}" data-gf="${k}">${n}</button>`).join('');
  const sideRow = (x, s) => !s ? '' : `<div class="glrow"><div><span class="pick">${esc(s.label)}</span> <span class="lean ${s.strength}">${s.strength === 'strong' ? 'STRONG LEAN' : s.strength === 'lean2' ? 'LEAN' : 'PASS'}</span>
    ${s.odds != null ? `<b class="odds"> ${fmtOdds(s.odds)}</b> <span class="sub">${esc(s.book || '')}</span>` : ''}
    ${s.p != null ? `<span class="sub"> · model ${Math.round(s.p * 100)}% (shrunk toward market)</span>` : ''}
    <div class="why">${esc(s.why)}</div><div class="why"><b>Trigger:</b> ${esc(s.trigger)}</div></div></div>`;
  const bonHtml = bon ? `<div class="panel bestnight"><h2>${cowMark(26)}Best of the night — spread / total</h2>
    <div class="glrow" style="border-top:0"><div><span class="pick">${esc(bon.label)}</span> <span class="lean ${bon.strength}">${bon.strength === 'pass' ? 'PASS — nothing clears the bar' : bon.strength === 'strong' ? 'STRONG LEAN' : 'LEAN'}</span>
    ${bon.odds != null ? `<b class="odds"> ${fmtOdds(bon.odds)}</b> <span class="sub">${esc(bon.book || '')}</span>` : ''}
    <div class="why">${esc(bon.game.away)} @ ${esc(bon.game.home)} · ${fmtTime(bon.game.start)}. ${esc(bon.why)}</div>
    <div class="why"><b>Trigger:</b> ${esc(bon.trigger)} Weakest part: one game script or late scratch can flip a ${bon.kind}; re-check injuries before tip.</div></div></div></div>`
    : `<div class="empty">${cowMark(34)}<div>No game lines posted yet for this slate.</div></div>`;
  return `<h1>Game lines</h1><div class="sub">Spread vs over/under, game by game: which side is better, why, and the number where it stops being playable. Main lines only, best posted price at that line.${S.lg === 'nfl' ? ' NFL has no pace/rating projection in this bundle yet, so leans are price-only and labelled.' : ''}</div>
  <div class="gfchips">${chips}</div>${bonHtml}
  <div class="grid2" style="margin-top:16px">${board.map(x => {
    const g = x.g, inj = ['away', 'home'].flatMap(s => (l.injuries[g[s]] || []).filter(e => e.out).slice(0, 4).map(e => `${g[s]}: ${e.name}`));
    const rows = gf === 'spread' ? sideRow(x, x.spread) : gf === 'total' ? sideRow(x, x.total)
      : gf === 'all' ? sideRow(x, x.spread) + sideRow(x, x.total)
      : sideRow(x, x.best) + `<div class="sub" style="padding-top:6px">Other side: ${esc((x.best === x.spread ? x.total : x.spread)?.label || '—')} — weaker than the ${esc(x.best?.kind || '')} here.</div>`;
    return `<div class="panel gcard"><div class="gh"><b>${logo(g.away)}${esc(g.away)} @ ${logo(g.home)}${esc(g.home)}</b><span class="pill">${fmtTime(g.start)}</span></div>
    <div class="sub">Spread ${esc(g.home)} ${g.spread_home > 0 ? '+' : ''}${g.spread_home ?? '–'} · Total ${g.total ?? '–'} · ML ${esc(g.away)} ${fmtOdds(g.ml_away)} / ${esc(g.home)} ${fmtOdds(g.ml_home)}</div>
    ${rows || '<div class="empty">No main line posted for this game yet.</div>'}
    ${inj.length ? `<div class="sub" style="margin-top:10px"><b>Out:</b> ${esc(inj.join(' · '))}</div>` : ''}
    <button class="chip" style="margin-top:12px" data-gameprops="${g.id}">View this game's props →</button></div>`;
  }).join('') || `<div class="empty">${cowMark(34)}<div>No games with lines on this slate yet.</div></div>`}</div>`;
}

function viewDef() {
  const l = L(), teams = slateTeams(l), all = Object.keys(l.pos_grid || {}).sort();
  if (!S.team || !all.includes(S.team)) S.team = teams[0] || all[0];
  const t = S.team, mk = ['points', 'pra'];
  return `<h1>Team defense</h1><div class="sub">How a team defends every position for every stat (30th = softest, best to attack) and, for NBA, every shot zone. Pick a team.</div>
  <div class="tchips">${teams.map(x => `<button class="chip ${x === t ? 'on' : ''}" data-team="${esc(x)}">${esc(x)}</button>`).join('')}<select id="allteams" style="background:var(--panel);border:1px solid var(--line);border-radius:99px;padding:6px 10px;color:var(--text)"><option value="">All teams…</option>${all.map(x => `<option value="${x}" ${x === t ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
  <div class="grid2"><div class="panel"><h2>${logo(t)}${esc(t)} vs positions</h2>${posGrid(t, null, null, S.lg)}</div>
  ${S.lg === 'nba' && (l.zones || {})[t] ? `<div class="panel"><h2>${esc(t)} shot-zone defense</h2>${shotMap(null, l.zones[t], t, 'team')}</div>` : ''}</div>`;
}


/* ---------------------------------------------------------------- my bets (what you actually placed) */
function logBet() {
  const allLegs = slipLegs(), legs = allLegs.filter(l => !l.missing);
  if (allLegs.some(l => l.missing)) { toast('A slip leg is no longer on the board. Remove the flagged leg before logging — nothing was logged or dropped.'); return; }
  if (!legs.length) return;
  const txt = (($('#betodds') || {}).value || '').trim();
  let dec = 1; legs.forEach(({p, side}) => dec *= decimal(p.m[side].odds));
  if (txt !== '') {
    const own = Number(txt);
    if (!validAmerican(own)) { toast('Odds must be +100 or higher, or -100 or lower (not 0, and nothing between -99 and +99).'); return; }
    dec = decimal(own);
  }
  BETS.push({t: Date.now(), stake: SLIP.stake, dec, legs: legs.map(l => ({lg: l.lg, id: l.p.id, player: l.p.player, label: l.p.label, side: l.side, line: l.p.line, odds: l.p.m[l.side].odds, game: l.p.game, start: l.p.start, my_book: !!l.typed, board_line: l.boardLine}))});
  SLIP.legs = []; saveSlip(); saveBets(); renderSlip(); toast('Bet logged. It will be graded automatically after the games.');
}
function gradeLeg(l) {
  const A = (window.RECORD || {}).actuals || {};
  if (!(l.id in A)) return 'pending';
  const a = A[l.id];
  if (a === null) return 'void';
  return a === l.line ? 'push' : ((a > l.line) === (l.side === 'over') ? 'win' : 'loss');
}
function gradeBet(b) {
  const g = b.legs.map(gradeLeg);
  if (g.includes('loss')) return {st: 'loss', profit: -b.stake, g};
  if (g.includes('pending')) return {st: 'pending', profit: 0, g};
  const live = b.legs.filter((_, i) => g[i] === 'win');
  if (!live.length) return {st: 'void', profit: 0, g};
  const dec = live.length === b.legs.length ? b.dec : live.reduce((a, l) => a * decimal(l.odds), 1);   // pushed/voided legs drop out
  return {st: 'win', profit: b.stake * (dec - 1), g};
}
function exportBets() {
  const rows = [['date', 'stake', 'odds_decimal', 'result', 'profit', 'legs']].concat(BETS.map(b => { const r = gradeBet(b); return [new Date(b.t).toISOString(), b.stake, b.dec.toFixed(3), r.st, r.profit.toFixed(2), b.legs.map(l => `${l.player} ${l.side} ${l.line} ${l.label}`).join(' | ')]; }));
  const url = URL.createObjectURL(new Blob([rows.map(r => r.map(x => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n')], {type: 'text/csv'}));
  Object.assign(document.createElement('a'), {href: url, download: 'cow_lab_bets.csv'}).click();
}
function myBetsHtml() {
  const rs = BETS.map(b => ({b, r: gradeBet(b)}));
  const done = rs.filter(x => x.r.st === 'win' || x.r.st === 'loss'), staked = done.reduce((a, x) => a + x.b.stake, 0), prof = done.reduce((a, x) => a + x.r.profit, 0);
  const mark = {win: '✓', loss: '✕', push: '–', void: '–', pending: '…'};
  return `<div class="panel" style="margin-top:16px"><h2>My bets</h2>${BETS.length ? `<div class="kv"><div><span class="mono">Settled</span><b>${done.filter(x => x.r.st === 'win').length}-${done.filter(x => x.r.st === 'loss').length}</b></div><div><span class="mono">Profit</span><b class="${prof >= 0 ? 'hg' : 'hr'}">${prof >= 0 ? '+' : '−'}$${Math.abs(prof).toFixed(2)}${staked ? ' · ' + (prof / staked * 100).toFixed(0) + '% ROI' : ''}</b></div></div>` : '<div class="sub">Add legs to your slip (the Slip button), then press "Log this bet" to track what you actually placed. It is graded from the box scores after the games. Stored in this browser only.</div>'}
  ${rs.slice().reverse().map(({b, r}) => { const i = BETS.indexOf(b); return `<div style="border-top:1px solid var(--line);margin-top:10px;padding-top:8px"><div style="display:flex;justify-content:space-between;gap:8px"><b class="${r.st === 'win' ? 'hg' : r.st === 'loss' ? 'hr' : ''}">${esc(r.st.toUpperCase())}${r.st !== 'pending' ? ` · ${r.profit >= 0 ? '+' : '−'}$${Math.abs(r.profit).toFixed(2)}` : ''}</b><span class="sub">$${b.stake} @ ${b.dec.toFixed(2)}x · ${new Date(b.t).toLocaleDateString()} <button class="x2" data-delbet="${i}">×</button></span></div>${b.legs.map((l, k) => `<div class="sub">${mark[r.g[k]]} ${esc(l.player)} ${esc(l.side)} ${l.line} ${esc(l.label)} (${fmtOdds(l.odds)})</div>`).join('')}</div>`; }).join('')}
  ${BETS.length ? '<button class="chip" data-exportbets style="margin-top:12px">Export CSV</button>' : ''}</div>`;
}

function calibChart(bins) {
  if (!bins || !bins.length) return '<div class="sub">Appears once legs are graded (win/loss only).</div>';
  const W = 300, H = 220, pad = 34, lo = 0.35, hi = 0.85, sx = v => pad + (v - lo) / (hi - lo) * (W - pad - 10), sy = v => H - pad - (v - lo) / (hi - lo) * (H - pad - 10);
  const maxN = Math.max(...bins.map(b => b.n));
  const ticks = [0.4, 0.5, 0.6, 0.7, 0.8];
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:420px" role="img" aria-label="Calibration: predicted vs actual hit rate">
    ${ticks.map(t => `<line x1="${sx(t)}" y1="${sy(lo)}" x2="${sx(t)}" y2="${sy(hi)}" stroke="var(--line)"/><line x1="${sx(lo)}" y1="${sy(t)}" x2="${sx(hi)}" y2="${sy(t)}" stroke="var(--line)"/><text x="${sx(t)}" y="${H - pad + 14}" fill="var(--muted)" font-size="10" text-anchor="middle">${t * 100}%</text><text x="${pad - 4}" y="${sy(t) + 3}" fill="var(--muted)" font-size="10" text-anchor="end">${t * 100}%</text>`).join('')}
    <line x1="${sx(lo)}" y1="${sy(lo)}" x2="${sx(hi)}" y2="${sy(hi)}" stroke="var(--muted)" stroke-dasharray="4 4"/>
    ${bins.map(b => `<circle cx="${sx(Math.min(hi, Math.max(lo, b.pred)))}" cy="${sy(Math.min(hi, Math.max(lo, b.actual)))}" r="${3 + 7 * Math.sqrt(b.n / maxN)}" fill="var(--pink)" fill-opacity=".75"><title>${b.bin}%: model ${Math.round(b.pred * 100)}%, actual ${Math.round(b.actual * 100)}% (${b.n} legs)</title></circle>`).join('')}
    <text x="${W / 2}" y="${H - 4}" fill="var(--muted)" font-size="10" text-anchor="middle">Model said</text></svg>
    <div class="sub">On the dashed line = calibrated. Below it = the model is overconfident. Dot size = legs graded.</div>`;
}
function weeklyHtml(R) {
  if (!R.cow_era) return `<h2 style="margin-top:22px">Weekly self-report <span class="sub">(Cow era, since Dec 15, 2026)</span></h2><div class="panel" style="margin-top:12px"><h2>Starts today (Dec 15, 2026)</h2><div class="sub">Cow's picks only — the old model's legs do not count here either. The first weekly report fills in as tonight's picks grade.</div></div>`;
  const W = R.weekly || {}, B = R.backtest;
  const wk = W.n ? `<div class="panel"><h2>Last 7 days</h2><div class="kv"><div><span class="mono">Legs graded</span><b>${W.n}</b></div><div><span class="mono">Hit vs model said</span><b>${Math.round(W.pct * 100)}% vs ${Math.round(W.avg_p * 100)}%</b></div>${W.picks && W.picks.n ? `<div><span class="mono">Top picks</span><b>${W.picks.w}-${W.picks.n - W.picks.w}</b></div>` : ''}</div>${(W.overrated || []).length ? `<div class="sub" style="margin-top:6px">Markets the model overrated this week: ${W.overrated.map(o => `${esc(o.label)} (said ${Math.round(o.avg_p * 100)}%, hit ${Math.round(o.pct * 100)}%, ${o.n} legs)`).join('; ')}</div>` : '<div class="sub" style="margin-top:6px">No market missed by more than 3 points (5+ legs).</div>'}</div>` : '<div class="panel"><h2>Last 7 days</h2><div class="sub">No graded legs this week yet.</div></div>';
  const bt = B && B.overall ? `<div class="panel"><h2>Model backtest (this season, synthetic lines)</h2><table class="books"><tr><th></th><th>Log loss</th><th>vs base</th><th>Noise (SE)</th></tr>${B.overall.map(r => `<tr><td>${esc(r.variant)}</td><td>${r.logloss.toFixed(4)}</td><td class="${r.d_logloss < 0 ? 'hg' : r.d_logloss > 0 ? 'hr' : ''}">${r.d_logloss >= 0 ? '+' : ''}${r.d_logloss.toFixed(4)}</td><td>${(r.se_d || 0).toFixed(4)}</td></tr>`).join('')}</table><div class="sub">Replays every rotation player-game using only earlier games, against his prior-10 average as the line (real historical lines are not stored). Lower log loss is better; a change ships only if it beats base by well over its noise.</div></div>` : '';
  const WR = R.weekly_report, tb = (title, o) => o && Object.keys(o).length ? `<div class="panel"><h2>${title}</h2><table class="books"><tr><th></th><th>Legs</th><th>Hit</th><th>Model said</th><th>ROI</th></tr>${Object.entries(o).filter(([, v]) => v.n).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.n}</td><td>${Math.round(v.pct * 100)}%</td><td>${Math.round(v.avg_p * 100)}%</td><td class="${v.roi >= 0 ? 'hg' : 'hr'}">${(v.roi * 100).toFixed(1)}%</td></tr>`).join('')}</table></div>` : '';
  const wt = WR ? `<div class="sub" style="margin-top:12px">Weekly report (written to picks/weekly_report.md): ${WR.n_week} legs finished this week, ${WR.n_all_graded} graded since Dec 15, 2026 (pre-Cow legs excluded). Shrinkage stays at ${WR.shrink} until 300 Cow-era graded legs${WR.refit_needs ? ` (${WR.refit_needs} to go)` : ''}.</div><div class="grid2" style="margin-top:12px">${tb('Hit rate by tier', WR.by_tier)}${tb('Hit rate by score band', WR.by_score)}</div>` : '';
  return `<h2 style="margin-top:22px">Weekly self-report <span class="sub">(Cow era, since Dec 15, 2026)</span></h2><div class="grid2" style="margin-top:12px">${wk}${bt}</div>${wt}`;
}
function healthHtml(R) {
  const C = R.clv || {}, F = R.calib_fit;
  const one = x => x && x.n ? `<td>${x.n}</td><td class="${x.avg_line >= 0 ? 'hg' : 'hr'}">${x.avg_line >= 0 ? '+' : ''}${x.avg_line.toFixed(2)}</td><td>${Math.round(x.beat_line * 100)}%</td><td>${x.avg_prob == null ? '–' : (x.avg_prob >= 0 ? '+' : '') + (x.avg_prob * 100).toFixed(1) + ' pts'}</td>` : '<td colspan="4" class="sub">–</td>';
  const t = (title, o) => `<div class="panel"><h2>${title}</h2><table class="books"><tr><th></th><th>Legs</th><th>Avg line CLV</th><th>Beat close</th><th>Price CLV</th></tr>${Object.entries(o || {}).map(([k, v]) => v && v.n ? `<tr><td>${esc(k)}</td>${one(v)}</tr>` : '').join('') || '<tr><td colspan="5" class="sub">No closed legs yet.</td></tr>'}</table></div>`;
  return `<h2 style="margin-top:22px">Model health</h2><div class="sub">Closing-line value (CLV) is the earliest honest signal: did the line move toward our side between the pick and tip? Line CLV is points gained vs the last pre-tip line; price CLV compares the closing no-vig price with the price we logged, only when the number did not move.</div>
  <div class="grid2" style="margin-top:12px">${t('CLV: top picks vs every leg', {'Top-5 picks': C.picks, 'Every logged leg': C.all})}${t('CLV by score band', C.by_band)}${t('CLV by market', C.by_market)}
  <div class="panel"><h2>Calibration</h2>${calibChart(R.calibration)}<div class="sub" style="margin-top:6px">Monthly refit: ${esc(F ? F.note : 'not run yet')}</div></div></div>`;
}

/* Cow Props self-grade: honest 1-10 from graded results only.
   Top picks 40%, full-pass legs 30%, whole model 30%; each scored
   5 + ROI*10 (breakeven = 5), clamped 1-10. Small samples labeled. */
function cowGrade(R) {
  R = R || window.RECORD || {};
  R = R.cow_era || {since: '2026-12-15', picks: {n: 0}, full_pass: {n: 0}, model: {n: 0}, pending_picks: 0};
  const part = x => x && x.n ? Math.max(1, Math.min(10, 5 + (x.roi || 0) * 10)) : null;
  const p = part(R.picks), f = part(R.full_pass), m = part(R.model);
  const parts = [[p, .4], [f, .3], [m, .3]].filter(([v]) => v != null);
  if (!parts.length) return null;
  const w = parts.reduce((a, [, x]) => a + x, 0);
  return {grade: parts.reduce((a, [v, x]) => a + v * x, 0) / w, p, f, m,
          n: (R.picks || {}).n || 0, graded: R.graded || 0, era: R};
}
function cowGradeHtml() {
  const G = cowGrade();
  const R = (window.RECORD || {}).cow_era || {since: '2026-12-15', picks: {n: 0}, full_pass: {n: 0}, model: {n: 0}, pending_picks: 0};
  if (!G) return `<div class="panel" style="margin:14px 0;border-color:var(--amber,#d9a441)"><h2>Cow Props grade: starts today</h2>
  <div class="sub">The record that counts starts <b>Dec 15, 2026</b> — Cow's picks only. Everything before that was the old model and does not count toward this grade. Tonight's Cow picks are logged${R.pending_picks ? ' (' + R.pending_picks + ' pending)' : ''} and grade from the official box scores after the games.</div></div>`;
  const cell = (label, v, x) => `<div><span class="mono">${label}</span><b>${v == null ? '–' : v.toFixed(1) + '/10'}</b><div class="sub">${x && x.n ? x.w + '-' + (x.n - x.w) + ' · ROI ' + (x.roi * 100).toFixed(1) + '%' : 'no graded legs yet'}</div></div>`;
  const verdict = G.grade >= 8 ? 'Elite — the record backs the talk.' : G.grade >= 6.5 ? 'Good — winning, not proven yet.' : G.grade >= 5 ? 'Around breakeven — the record has not earned trust yet.' : 'Below breakeven — judge it by this number, not the pitch.';
  return `<div class="panel" style="margin:14px 0;border-color:var(--amber,#d9a441)"><h2>Cow Props grade: ${G.grade.toFixed(1)}/10 <span class="sub">(since Dec 15, 2026 — Cow's picks only)</span></h2>
  <div class="sub">${verdict} Graded from official box scores, flat $10 at logged prices. ${G.n < 50 ? 'Top-pick sample is only ' + G.n + ' legs — this grade will move a lot until it is a few hundred.' : ''}</div>
  <div class="kv" style="margin-top:10px">${cell('Cow picks — top 8/day (40%)', G.p, R.picks)}${cell('Full-pass legs (30%)', G.f, R.full_pass)}${cell('Whole model (30%)', G.m, R.model)}</div>
  <div class="sub" style="margin-top:8px">Headline record counts only the Cow picks recommended each day (top 8 by score).${R.presented_all && R.presented_all.n ? ` All presented legs incl. stretch/per-game fillers: ${R.presented_all.w}-${R.presented_all.n - R.presented_all.w} (ROI ${(R.presented_all.roi * 100).toFixed(1)}%) — shown separately, not in the headline.` : ''}</div>
  ${R.card_picks && R.card_picks.n ? `<div class="sub" style="margin-top:8px">Dec 15 Cow's Cards legs (${R.card_picks.w}-${R.card_picks.n - R.card_picks.w}: ${(R.card_picks.legs || []).map(l => esc(l.player) + ' ' + l.side + ' ' + l.line + ' → ' + l.actual).join(', ')}) shown separately. Every leg the app presents is logged and graded.</div>` : ''}
  <div class="sub" style="margin-top:8px">How it is scored: each part starts at 5/10 for breakeven and moves 1 point per 10% ROI. Full breakdown in the Record tab.</div></div>`;
}

function viewRec() {
  const R = window.RECORD || {};
  const row = (n, x) => x && x.n ? `<tr><td>${esc(n)}</td><td>${x.w}-${x.n - x.w}</td><td class="${hitCls(x.pct)}">${Math.round(x.pct * 100)}%</td><td>${Math.round(x.avg_p * 100)}%</td><td class="${x.profit10 >= 0 ? 'hg' : 'hr'}">${x.profit10 >= 0 ? '+' : '−'}$${Math.abs(x.profit10).toFixed(0)}</td><td class="${x.roi >= 0 ? 'hg' : 'hr'}">${(x.roi * 100).toFixed(1)}%</td></tr>` : '';
  const tbl = (title, o) => `<div class="panel"><h2>${title}</h2><table class="books"><tr><th></th><th>W-L</th><th>Hit</th><th>Model said</th><th>Profit/$10</th><th>ROI</th></tr>${Object.entries(o || {}).map(([k, v]) => row(k, v)).join('') || '<tr><td colspan="6" class="sub">Not enough graded picks yet.</td></tr>'}</table></div>`;
  if (R.empty || !R.graded) return `<h1>Record</h1>${cowGradeHtml()}${myBetsHtml()}${weeklyHtml(R)}${healthHtml(R)}<h2 style="margin-top:22px">Model record</h2><div class="sub">Every night the app logs its recommended side on every prop before tip (frozen at game start), then grades it from the official box score after the game. This is the real test of whether the filters and model beat the market.</div>
  <div class="panel" style="margin-top:16px"><h2>No graded picks yet</h2><div class="sub">${R.total_logged || 0} props are logged and waiting. The first results appear after tonight's games finish and the 5 AM stats refresh runs. Until there are a few hundred graded picks, treat any record as noise.</div></div>`;
  const P = R.picks || {}, M = R.model || {};
  const eraRank = (R.cow_era && R.cow_era.by_rank) ? `<h2 style="margin-top:22px">Rank calibration (Cow era)</h2><div class="sub">Hit rate by score-rank band among each day's presented picks. Dec 16 lesson: the top of the board printed, stretch legs below the cliff killed parlays — singles first.</div><div class="grid2" style="margin-top:12px">${tbl('By score rank', R.cow_era.by_rank)}</div>` : '';
  return `<h1>Record</h1>${cowGradeHtml()}${eraRank}${myBetsHtml()}${weeklyHtml(R)}${healthHtml(R)}<h2 style="margin-top:22px">Pre-Cow archive (before Dec 15, 2026 — does not count toward the grade)</h2><div class="sub">Graded from official box scores. Pushes and DNPs are excluded. Flat $10 at the price logged before tip. Small samples are noise — judge after a few hundred picks.</div>
  <div class="grid2" style="margin-top:16px"><div class="panel"><h2>Top-5 picks</h2><div class="kv"><div><span class="mono">Record</span><b>${P.n ? P.w + '-' + (P.n - P.w) : '–'}</b></div><div><span class="mono">ROI</span><b class="${(P.roi || 0) >= 0 ? 'hg' : 'hr'}">${P.n ? (P.roi * 100).toFixed(1) + '%' : '–'}</b></div></div></div>
  <div class="panel"><h2>Whole model (every prop)</h2><div class="kv"><div><span class="mono">Hit rate vs model said</span><b>${M.n ? Math.round(M.pct * 100) + '% vs ' + Math.round(M.avg_p * 100) + '%' : '–'}</b></div><div><span class="mono">ROI</span><b class="${(M.roi || 0) >= 0 ? 'hg' : 'hr'}">${M.n ? (M.roi * 100).toFixed(1) + '%' : '–'}</b></div></div></div>
  ${tbl('Model probability bucket (calibration)', R.by_prob)}${tbl('Filters passed', R.by_filters)}${tbl('Filter profile (which filters failed; 5+ legs)', R.by_profile || {})}${tbl('Veto tier (all-pass vs capped vs excluded)', R.by_tier || {})}${tbl('Score band', R.by_band || {})}${tbl('By market', R.by_stat)}${tbl('By side', R.by_side)}</div>
  <h2 style="margin-top:24px">Recent graded picks</h2><table class="books">${(R.recent || []).slice().reverse().map(r => `<tr><td style="text-align:left">${esc(r.player)} ${esc(r.side)} ${r.line} ${esc(r.label)}</td><td>${fmtOdds(r.odds)}</td><td>${r.actual === '' ? '–' : r.actual}</td><td class="${r.result === 'win' ? 'hg' : r.result === 'loss' ? 'hr' : ''}"><b>${esc(r.result)}</b></td></tr>`).join('')}</table>`;
}

function viewInj() {
  const l = L(), teams = slateTeams(l);
  const status = e => `<span class="s ${e.out ? '' : 'q'}">${esc(e.status.toUpperCase())}</span>`;
  return `<h1>Injuries</h1><div class="sub">ESPN injury feed for teams playing today. Check this again right before tip — a returning teammate can kill a leg, and an absence only helps if the player actually absorbs the role.</div>
  <div class="grid2" style="margin-top:16px">${teams.map(t => { const list = (l.injuries[t] || []); return `<div class="panel"><h2>${logo(t)}${esc(t)}</h2>${list.map(e => `<div class="inj">${status(e)}<div><b>${esc(e.name)}</b> <span class="sub">${esc(e.type || '')}</span><div class="sub">${esc(e.note)}</div></div></div>`).join('') || '<div class="sub">No injuries listed.</div>'}</div>`; }).join('')}</div>`;
}

/* ---------------------------------------------------------------- detail modal */
const M = {id: null, side: 'over', line: null, n: 15, sim: 'opp', chart: 'recent'};
function openDetail(id) {
  const p = P(id); if (!p) return;
  M.id = id; M.side = p.side; M.line = p.line; M.n = 15; M.sim = 'opp'; M.chart = 'recent';
  $('#ov').classList.add('show'); document.body.style.overflow = 'hidden';
  history.replaceState(null, '', '#/p/' + encodeURIComponent(id));
  detail();
}
function closeDetail() { $('#ov').classList.remove('show'); document.body.style.overflow = ''; history.replaceState(null, '', '#/' + S.view); }

/* 5-year history panel: vs tonight's opponent / similar-defense teams /
   similar-playstyle teams. Data embedded per prop at build time from
   scripts/collect_history.py (regular season, sample + seasons labeled). */
function historyPanel(p) {
  if (p.lg !== 'nba' || !p.h2h) return '';
  const sim = p.similar || {};
  const views = {opp: {title: 'Vs ' + p.opp, rec: p.h2h},
                 defense: {title: 'Similar defense', rec: sim.defense},
                 style: {title: 'Similar playstyle', rec: sim.style}};
  const cur = views[M.sim] || views.opp, rec = cur.rec || {};
  const games = rec.games || [];
  const win = rec.windows || {};
  const winTxt = ['l3', 'l5', 'l10'].filter(k => win[k]).map(k =>
    `<div><b>${win[k].v}</b><span>${k.toUpperCase()} avg ${esc(p.label)} (n=${win[k].n}) · ${win[k].pts} pts · ${win[k].reb} reb · ${win[k].ast} ast · ${win[k].tpm} 3pm · ${win[k].pra} PRA · ${win[k].min} min</span></div>`).join('');
  const seasons = rec.seasons && rec.seasons.length ? [...new Set(rec.seasons)].join(', ') : 'unverified';
  const head = M.sim === 'opp'
    ? `${games.length ? rec.gp + ' past meetings vs ' + esc(p.opp) : 'No past meetings vs ' + esc(p.opp) + ' in the 5-year history'} · seasons: ${esc(seasons)}`
    : `Last ${rec.n || 0} games vs teams similar to ${esc(p.opp)} (${esc((rec.teams || []).join(', ') || 'unverified')}) · seasons: ${esc(seasons)}` +
      (rec.avg != null ? ` · averaged <b>${rec.avg}</b> ${esc(p.label)} vs season average ${rec.season_avg} (${rec.ratio}x)` : '');
  const rows = games.slice().reverse().map(g =>
    `<tr><td>${fmtDate(g.date)}</td><td>${esc(g.season)}</td><td>${g.home ? 'vs' : '@'} ${esc(g.opp)}</td><td>${g.min}</td><td><b>${g.pts}</b></td><td>${g.reb}</td><td>${g.ast}</td><td>${g.tpm}</td><td>${g.pra}</td></tr>`).join('');
  return `<div class="panel" style="grid-column:1/-1"><h2>History vs opponent & similar teams (5 years)</h2>
    <div class="chips" style="margin:6px 0">${Object.entries(views).map(([k, v]) =>
      `<button class="chip ${M.sim === k ? 'on' : ''}" data-sim="${k}">${esc(v.title)}</button>`).join('')}</div>
    <div class="sub">${head}</div>
    ${winTxt ? `<div class="hits" style="margin-top:10px">${winTxt}</div>` : ''}
    ${games.length ? `<div style="overflow-x:auto;margin-top:10px">${barChart({vals: games.map(g => g.v), labels: games.map(g => (g.home ? 'vs ' : '@ ') + g.opp), dates: games.map(g => g.date), line: p.line, side: p.side, n: 10})}</div><div class="sub">Last ${Math.min(games.length, 10)} ${esc(p.label)} in this view vs tonight's ${p.line} line (green = ${p.side} hit).</div>` : ''}
    ${rows ? `<div style="overflow-x:auto;margin-top:10px"><table class="books"><tr><th>Date</th><th>Season</th><th>Opp</th><th>Min</th><th>Pts</th><th>Reb</th><th>Ast</th><th>3pm</th><th>PRA</th></tr>${rows}</table></div>`
           : '<div class="sub" style="margin-top:8px">No games in this view — unverified, not zero.</div>'}
    <div class="sub" style="margin-top:8px">Regular season only, ESPN box scores 2021-22 to current. Similar teams: ${esc(sim.method || 'unverified')}.</div></div>`;
}

function detail() {
  const p = P(M.id), side = M.side, line = M.line, m = p.m[side], custom = line !== p.line;
  const mates = (IDX[S.lg].byPid[p.pid] || []).slice().sort((a, b) => (PREFO[b.stat] || 0) - (PREFO[a.stat] || 0));
  const h = x => hitsAt(p.vals, line, side, x), h2h = hitsAt(p.h2h.vals, line, side, 0);
  const k = h(M.n);
  const a = p.allowed, g = IDX[S.lg].games[p.game] || {};
  const ladder = (p.ladder || []).map(r => { const s10 = hitsAt(p.vals, r.thr - .5, 'over', 10), ss = hitsAt(p.vals, r.thr - .5, 'over', 0); return `<tr><td><b>${r.thr}+</b></td><td class="odds">${fmtOdds(r.odds)}</td><td>${esc(r.book)}</td><td class="${hitCls(ratio(s10))}">${hs(s10)}</td><td class="${hitCls(ratio(ss))}">${hs(ss)}</td><td>${pct(impl(r.odds))}</td></tr>`; }).join('');
  const bestO = Math.max(...p.books.map(b => b[1] ?? -9999)), bestU = Math.max(...p.books.map(b => b[2] ?? -9999));
  $('#modal').innerHTML = `<button class="x" data-close>×</button>
  <div class="mhead">${avatar(p)}<div><h1>${esc(p.player)}</h1><div class="sub">${esc(p.team)} ${p.home ? 'vs' : '@'} ${esc(p.opp)} · ${esc(p.pos)} · ${fmtDay(p.start)} ${fmtTime(p.start)}</div></div>
  <div style="margin-left:auto;text-align:right"><span class="pill ${m.full ? 'g' : 'a'}">${m.full ? 'Passes all filters' : m.passes + '/' + (m.F.length + m.H.length) + ' filters · model ' + Math.round(m.p * 100) + '%'}</span></div></div>
  ${flagsHtml(p)}<div class="mk">${mates.map(x => `<button class="${x.id === p.id ? 'on' : ''}" data-open="${esc(x.id)}">${esc(x.label)} ${x.line}</button>`).join('')}</div>
  <div class="ctl"><div class="seg"><button class="${side === 'over' ? 'on' : ''}" data-side="over">Over</button><button class="${side === 'under' ? 'on' : ''}" data-side="under">Under</button></div>
    <button class="step" data-step="-0.5">−</button><input id="lineIn" type="number" step="0.5" value="${line}"><button class="step" data-step="0.5">+</button>
    ${custom ? `<button class="chip" data-resetline>Back to book line ${num(p.line)}</button>` : `<span class="sub">posted line · ${p.n_books} books</span>`}
    <div class="chips" style="margin-left:auto">${[['recent', 'Last games'], ['opp', 'Vs ' + p.opp], ['similar', 'Similar ranked defense']].map(([k, t]) => `<button class="chip ${M.chart === k ? 'on' : ''}" data-chart="${k}">${esc(t)}</button>`).join('')}${M.chart === 'recent' ? [10, 15, 20, 40].map(n => `<button class="chip ${M.n === n ? 'on' : ''}" data-n="${n}">${n === 40 ? 'All' : 'L' + n}</button>`).join('') : ''}</div></div>
  <div class="insight"><b>${esc(p.player)}</b> has gone <b class="${hitCls(ratio(k)) === 'hg' ? 'g' : 'r'}">${side} ${line}</b> ${esc(p.label)} in <b>${k[0]} of his last ${k[1]}</b> games (${pct(ratio(k))}). Season average <b>${fnum(p.avg.season)}</b>, last 5 <b>${fnum(p.avg.l5)}</b>, median ${fnum(p.avg.median)}.
    ${a.rank ? ` Tonight's ${esc(p.opp)} rank <b>${ord(a.rank)} of ${a.n}</b> against ${esc(p.pos)}s for this stat (${a.n} = softest).` : ''}${h2h ? ` Vs ${esc(p.opp)} this season: ${hs(h2h)}.` : ''}</div>
  ${mbBox(p)}
  <div class="chartbox">${(() => { const rec = M.chart === 'opp' ? p.h2h : M.chart === 'similar' ? (p.similar || {}).defense : null; const gs = rec && rec.games ? rec.games : null;
    return gs && gs.length ? barChart({vals: gs.map(g => g.v), labels: gs.map(g => (g.home ? 'vs ' : '@ ') + g.opp), dates: gs.map(g => g.date), line, side, n: 10}) + `<div class="sub">${M.chart === 'opp' ? 'Last ' + Math.min(gs.length, 10) + ' meetings vs ' + esc(p.opp) + ' (5-year history)' : 'Last ' + Math.min(gs.length, 10) + ' vs defenses ranked similar to ' + esc(p.opp) + ' at ' + esc(p.pos || 'his position') + ' (' + esc(((rec.teams || []).join(', '))) + ')'} vs ${line} line.</div>`
    : M.chart !== 'recent' ? '<div class="sub">No games in this view — unverified, not zero.</div>'
    : barChart({vals: p.vals, labels: p.opps, dates: p.dates, line, side, n: M.n}); })()}</div>
  <div class="hits" style="margin-top:12px">${[['L3', h(3)], ['L5', h(5)], ['L10', h(10)], ['L20', h(20)], ['Season', h(0)], ['vs ' + p.opp, h2h]].map(([n, x]) => `<div><b class="${hitCls(ratio(x))}">${x ? Math.round(ratio(x) * 100) + '%' : '–'}</b><span>${n} ${hs(x)}</span></div>`).join('')}</div>
  <div class="cols">
    <div class="panel"><h2>Model & price</h2>${custom ? `<div class="warn">Custom line: hit rates update live; the model % below is only valid at the posted line (${num(p.line)}).</div>` : ''}
      <div class="kv"><div><span class="mono">Model ${side}</span><b>${pct(m.p)}</b></div><div><span class="mono">Best price</span><b>${oddsTxt(p, m)}</b><span class="sub">${esc(bookTxt(p, side, m))}</span></div>
      <div><span class="mono">Implied by price</span><b>${pct(m.implied, 1)}</b></div><div><span class="mono">Edge</span><b class="${m.edge > 0 ? 'hg' : 'hr'}">${m.edge > 0 ? '+' : ''}${(m.edge * 100).toFixed(1)} pts</b></div>
      <div><span class="mono">EV per $10</span><b class="${m.ev >= 0 ? 'hg' : 'hr'}">${m.ev >= 0 ? '+' : '−'}$${Math.abs(m.ev).toFixed(2)}</b></div><div><span class="mono">Projection</span><b>${fnum(p.proj)}</b><span class="sub">${((p.proj - p.line) / p.line * 100).toFixed(0)}% vs line</span></div></div>
      <div class="sub" style="margin-top:8px">Raw model ${pct(m.raw)} → shrunk 50% toward market no-vig ${pct(m.fair)}. Estimate, not a guarantee.</div>
      <table class="books" style="margin-top:14px"><tr><th>Book</th><th>Over</th><th>Under</th></tr>${p.books.map(b => `<tr><td>${esc(b[0])}</td><td class="${b[1] === bestO ? 'bst' : ''}">${fmtOdds(b[1])}</td><td class="${b[2] === bestU ? 'bst' : ''}">${fmtOdds(b[2])}</td></tr>`).join('')}</table></div>
    <div class="panel"><h2>Your filters</h2>${filterList(m)}</div>
    <div class="panel"><h2>Matchup & script</h2><div class="sub" style="color:var(--text)">${matchupText(p)}</div>${posGrid(p.opp, p.pos, p.stat, p.lg)}
      <div class="sub" style="margin-top:10px">${esc(p.script)}</div>
      ${((p.ctx.cohort || {}).last3 || []).map(c => `<div class="prow" style="background:var(--panel2)"><div class="n">${esc(c.name)}<s>${esc(c.team)} · ${fmtDate(c.date)} · same position</s></div><span class="sub">avg ${c.avg}</span><div class="v ${c.v > c.avg ? 'hi' : 'lo'}">${c.v}</div></div>`).join('')}
      </div>
    ${historyPanel(p)}
    ${p.lg === 'nba' && D.lg.nba.zones[p.opp] ? `<div class="panel"><h2>Shot map vs ${esc(p.opp)}</h2>${shotMap(D.lg.nba.dots[p.pid], D.lg.nba.zones[p.opp], p.opp)}</div>` : ''}
    <div class="panel"><h2>Role, usage & injuries</h2><div class="sub" style="color:var(--text)">${esc(p.ctx.role || '')}${p.ctx.usg ? ` · usage ${p.ctx.usg}% · assist rate ${p.ctx.ast_pct}%` : ''}${p.ctx.min_l5 ? ` · minutes L5 ${p.ctx.min_l5} (season ${p.ctx.min_season})` : ''}</div>
      ${(p.ctx.inj_notes || []).map(n => `<div class="fl"><div class="d u">!</div><div>${esc(n)}</div></div>`).join('') || '<div class="sub" style="margin-top:8px">No relevant injuries flagged.</div>'}</div>
    ${ladder ? `<div class="panel" style="grid-column:1/-1"><h2>Alternate lines (X or more)</h2><div class="sub">Best posted price per milestone with how often he has hit each. Main-line-only rule: use these for reference.</div><table class="books"><tr><th>Milestone</th><th>Price</th><th>Book</th><th>L10</th><th>Season</th><th>Implied</th></tr>${ladder}</table></div>` : ''}
  </div>`;
}
const PREFO = {points: 9, pra: 8, threes: 7, pr: 6, pa: 6, rebounds: 5, assists: 5, ra: 4};

/* ---------------------------------------------------------------- search */
let hl = -1;
function suggest(q) {
  const box = $('#sugg'); q = q.trim().toLowerCase();
  if (!q) { box.classList.remove('show'); return; }
  const seen = new Map();
  for (const lg of [S.lg, ...Object.keys(IDX).filter(x => x !== S.lg)]) for (const [pid, ps] of Object.entries(IDX[lg].byPid)) {
    const p = ps[0]; if (p.player.toLowerCase().includes(q) || p.team.toLowerCase() === q) seen.set(lg + pid, {lg, pid, p, n: ps.length});
  }
  const list = [...seen.values()].sort((a, b) => (a.p.player.toLowerCase().startsWith(q) ? 0 : 1) - (b.p.player.toLowerCase().startsWith(q) ? 0 : 1) || b.n - a.n).slice(0, 8);
  hl = -1;
  box.innerHTML = list.map((x, i) => `<button data-pl="${x.lg}|${x.pid}">${avatar(x.p)}<div><div class="nm">${esc(x.p.player)}</div><div class="sub">${x.lg.toUpperCase()} · ${esc(x.p.team)} ${x.p.home ? 'vs' : '@'} ${esc(x.p.opp)} · ${x.n} markets</div></div></button>`).join('') || '<div class="empty" style="padding:14px">No player with a posted line.</div>';
  box.classList.add('show');
}
function openPlayer(lg, pid) {
  if (lg !== S.lg) { S.lg = lg; render(); }
  const ps = (IDX[lg].byPid[pid] || []).slice().sort((a, b) => (PREFO[b.stat] || 0) - (PREFO[a.stat] || 0));
  if (ps.length) openDetail(ps[0].id);
  $('#sugg').classList.remove('show');
}

/* ---------------------------------------------------------------- events */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-alerts-seen],[data-logbet],[data-delbet],[data-exportbets],[data-alerts],[data-slip],[data-unslip],[data-clearslip],[data-slipbtn],[data-team],[data-lg],[data-view],[data-open],[data-close],[data-side],[data-step],[data-n],[data-resetline],[data-tog],[data-mk],[data-more],[data-pl],[data-xpl],[data-gameprops],[data-gf],[data-sim],[data-chart]');
  if (!t) { if (!e.target.closest('.search')) $('#sugg').classList.remove('show'); if (e.target.id === 'ov') closeDetail(); return; }
  const d = t.dataset;
  if ('logbet' in d) logBet();
  else if (d.delbet) { BETS.splice(+d.delbet, 1); saveBets(); render(); }
  else if ('exportbets' in d) exportBets();
  else if ('alertsSeen' in d) { markAlertsSeen(); render(); }
  else if ('alerts' in d) { e.preventDefault(); Notification.requestPermission().then(() => renderChrome()); }
  else if (d.slip) { const q = P(d.slip), why = q && slipBlock(S.lg, q); if (why) { toast(why); t.textContent = 'Not added'; } else if (q) { SLIP.legs.push({lg: S.lg, id: d.slip, side: q.side, line: (typeof MB !== 'undefined' && MB.legs[q.id] && MB.legs[q.id].line != null) ? +MB.legs[q.id].line : q.line, odds: (typeof MB !== 'undefined' && MB.legs[q.id] && MB.legs[q.id].odds != null) ? +MB.legs[q.id].odds : q.m[q.side].odds, player: q.player, label: q.label, team: q.team, opp: q.opp, home: q.home, game: q.game, start: q.start}); saveSlip(); renderSlip(); t.textContent = '✓ In slip'; $('#slipwrap').classList.add('show'); } }
  else if (d.unslip) { const k = SLIP.legs.findIndex(x => legKey(x.lg, x.id, x.side) === d.unslip); if (k >= 0) SLIP.legs.splice(k, 1); saveSlip(); renderSlip(); }
  else if ('clearslip' in d) { SLIP.legs = []; saveSlip(); renderSlip(); }
  else if ('slipbtn' in d) $('#slipwrap').classList.toggle('show');
  else if (d.team) { S.team = d.team; render(); }
  else if (d.lg) { S.lg = d.lg; S.game = 'all'; S.mk = 'all'; render(); }
  else if (d.view) { S.view = d.view; closeDetail(); render(); window.scrollTo(0, 0); }
  else if (d.open) openDetail(d.open);
  else if ('close' in d) closeDetail();
  else if (d.side) { M.side = d.side; detail(); }
  else if (d.step) { M.line = Math.max(0, +(M.line + +d.step).toFixed(1)); detail(); }
  else if (d.n) { M.n = +d.n; detail(); }
  else if (d.sim) { M.sim = d.sim; detail(); }
  else if (d.chart) { M.chart = d.chart; detail(); }
  else if ('resetline' in d) { M.line = P(M.id).line; detail(); }
  else if (d.tog) { S[d.tog] = !S[d.tog]; S.limit = 2000; render(); }
  else if (d.mk) { S.mk = d.mk; S.limit = 2000; render(); }
  else if (d.gf) { S.gf = d.gf; render(); }
  else if (d.xpl) { const k = String(d.xpl); S.openPl.has(k) ? S.openPl.delete(k) : S.openPl.add(k); render(); }
  else if ('more' in d) { S.limit += 200; render(); }
  else if (d.pl) { const [lg, pid] = d.pl.split('|'); openPlayer(lg, pid); }
  else if (d.gameprops) { S.game = d.gameprops; S.view = 'browse'; render(); window.scrollTo(0, 0); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'stake') { SLIP.stake = Math.max(1, Math.min(1e6, +e.target.value || 10)); saveSlip(); renderSlip(); }
  else if (e.target.id === 'allteams') { S.team = e.target.value || S.team; render(); }
  else if (e.target.id === 'fgame') { S.game = e.target.value; S.limit = 2000; render(); }
  else if (e.target.id === 'fsort') { S.sort = e.target.value; render(); }
  else if (e.target.id === 'fhit') { S.minHit = +e.target.value || 0; S.limit = 2000; render(); }
  else if (e.target.id === 'lineIn') { M.line = +e.target.value; detail(); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'bq') { S.q = e.target.value; clearTimeout(window._t); window._t = setTimeout(() => { render(); const el = $('#bq'); el.focus(); el.setSelectionRange(99, 99); }, 200); }
  else if (e.target.id === 'q') suggest(e.target.value);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeDetail(); $('#sugg').classList.remove('show'); }
  if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('#q').focus(); }
  if (document.activeElement.id === 'q') {
    const btns = [...document.querySelectorAll('#sugg button')];
    if (e.key === 'ArrowDown') { hl = Math.min(btns.length - 1, hl + 1); }
    else if (e.key === 'ArrowUp') { hl = Math.max(0, hl - 1); }
    else if (e.key === 'Enter') { (btns[Math.max(hl, 0)] || {}).click?.(); return; }
    else return;
    btns.forEach((b, i) => b.classList.toggle('hl', i === hl)); e.preventDefault();
  }
});

/* ---------------------------------------------------------------- live refresh + alerts (only when served over http) */
const toast = msg => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 6000); };
let polling = false;                         // single-flight: interval + visibility + first-check must never overlap (a slow data.js fetch diffed twice = duplicate toasts, and an older fetch landing last would roll the board back)
async function poll() {
  if (polling || location.protocol === 'file:' || document.hidden) return;   // a background tab does not need fresh data until it is looked at again
  polling = true;
  try {
    /* version.json/data.js carry the PIPELINE stamp. When muse-sync put
       the Muse snapshot on the board it overwrote meta.generated with
       the Muse pull time and kept the pipeline stamp aside; compare
       against that, or every first poll looks like a new board. */
    const pipeGen = D.meta.pipeline_generated || D.meta.generated;
    try {                                    // tiny check first (a few bytes); the 1 MB data file is only fetched when the version changed
      const v = await (await fetch('version.json?' + Date.now(), {cache: 'no-store'})).json();
      if (v && v.generated && v.generated === pipeGen) return;
    } catch (e) { /* no version.json (older host): fall through to the full file */ }
    const txt = await (await fetch('data.js', {cache: 'no-cache'})).text();      // no-cache = revalidate, so an unchanged file costs a 304
    const m = txt.match(/"generated":"([^"]+)"/);
    if (!m || m[1] === pipeGen) return;
    const nd = JSON.parse(txt.replace(/^window\.PROP_DATA\s*=\s*/, '').replace(/;\s*$/, ''));
    /* Only same-source, same-slate leagues can produce genuine alerts,
       toasts, or notifications. A Muse->pipeline switch (or slate roll)
       swaps the board silently and re-baselines those leagues. */
    const comp = Object.keys(nd.lg || {}).filter(lg => D.lg[lg] && alertComparable(D.meta, nd.meta, lg));
    const newsIn = src => comp.reduce((a, lg) => a + (((src[lg] || {}).news || []).length), 0);
    const before = newsIn(D.lg), oldLine = {};
    comp.forEach(lg => (D.lg[lg].props || []).forEach(p => { oldLine[p.id] = p.line; }));
    try { const rt = await (await fetch('record.js', {cache: 'no-cache'})).text();
      window.RECORD = JSON.parse(rt.replace(/^window\.RECORD\s*=\s*/, '').replace(/;\s*$/, '')); } catch (e) { /* keep old record */ }
    if (window.COW) COW.apply(nd);   // fresh data gets Cow's ranking too, never the raw pipeline order
    const nAlerts = diffAlerts({meta: D.meta, lg: D.lg}, nd);
    const rebaseline = Object.keys(nd.lg || {}).filter(lg => !comp.includes(lg));
    D.meta = nd.meta; D.lg = nd.lg; index(); render(); watchCheck(false, rebaseline);
    if (!comp.length) return;                // pure source/slate switch: new baseline, nothing to announce
    if (nAlerts) toast(`${nAlerts} material change${nAlerts > 1 ? 's' : ''} — see the Alerts tab.`);
    const moved = []; comp.forEach(lg => (D.lg[lg].props || []).forEach(p => { if (oldLine[p.id] != null && oldLine[p.id] !== p.line && (p.tier < 2 || (p.veto || []).some(w => /moved past/.test(w)))) moved.push(p); }));
    const past = moved.filter(p => (p.veto || []).some(w => /moved past/.test(w)));
    if (past.length) toast(`Line moved past the trigger, demoted: ${past.slice(0, 3).map(p => `${p.player} ${num(oldLine[p.id])} → ${num(p.line)}`).join(', ')}${past.length > 3 ? '…' : ''}`);
    const added = newsIn(D.lg) - before;
    toast(added > 0 ? `Updated — ${added} new injury/status change${added > 1 ? 's' : ''}. Re-check your legs.` : 'New lines loaded.');
    if (added > 0 && window.Notification && Notification.permission === 'granted') new Notification('Cow Props: late news', {body: `${added} new injury/status change(s) on today's slate`});
  } catch (e) { /* offline or mid-write: try again next cycle */ }
  finally { polling = false; }
}
setInterval(poll, 300000);
setTimeout(poll, 1500);                      // check once right after opening: a phone may have shown a cached copy of data.js
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
/* keep every card's "line N min ago" text current and red past 30 minutes, without re-rendering */
setInterval(() => document.querySelectorAll('.agebadge[data-snap]').forEach(el => { const a = lineAge({snap: el.dataset.snap}); el.textContent = a.mins == null ? '' : 'line ' + a.txt; el.classList.toggle('old', a.stale); }), 30000);

index(); seedAlerts(); watchCheck(true); render();
const m0 = location.hash.match(/#\/p\/(.+)/);
if (m0) { const id = decodeURIComponent(m0[1]), lg = id.split('-')[0]; if (D.lg[lg]) { S.lg = lg; render(); openDetail(id); } }

/* Light/dark toggle, matching the Muse Space header (brand / Slip / Light). */
(function(){try{const t=LS.get('cow_theme');if(t)document.documentElement.dataset.theme=t;}catch(e){}
const sync=()=>{const b=document.querySelector('#themebtn');if(b)b.textContent=document.documentElement.dataset.theme==='light'?'Dark':'Light';};
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-theme-toggle]');if(!b)return;
const next=document.documentElement.dataset.theme==='light'?'dark':'light';document.documentElement.dataset.theme=next;LS.set('cow_theme',next);sync();});
sync();})();
