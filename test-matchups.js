/* Matchups cheat-sheet test (Dec 18, 2026): the Matchups tab is a
   PropsMadness-style table ranked ONLY by defense-vs-position allowed
   (p.allowed.rank, n/n = softest). Validates ranking order, one row per
   player (main line), started/off-slate exclusion, missing-DvP honesty,
   the stats-only label, honest market-tab counts, and that no Cow
   score/side leaks into the sheet. Run: node test-matchups.js */
'use strict';
const fs = require('fs'), vm = require('vm');
const els = {};
function el(id) {
  if (!els[id]) els[id] = {id, innerHTML: '', textContent: '', value: '', dataset: {},
    classList: {add() {}, remove() {}, toggle() {}, contains: () => false},
    querySelector: () => null, style: {}, addEventListener() {}, querySelectorAll: () => [],
    closest: () => null, focus() {}, appendChild() {}, insertAdjacentHTML() {},
    setAttribute() {}, getAttribute: () => null,
    scrollLeft: 0, clientWidth: 400, offsetLeft: 0, offsetWidth: 80};
  return els[id];
}
/* Freeze "now" 6h before the earliest NBA game on the board so the whole
   slate counts as upcoming regardless of when the test runs (hardcoding
   a date broke rebuilds before: Dec 16, 2026). */
const probe = {window: {}};
vm.runInNewContext(fs.readFileSync('data.js', 'utf8'), probe);
const nbaGames = (((probe.window.PROP_DATA || {}).lg || {}).nba || {}).games || [];
const firstTip = nbaGames.length ? Math.min(...nbaGames.map(g => Date.parse(g.start))) : Date.now();
const FROZEN = firstTip - 6 * 3600000;
const RealDate = Date;
class FrozenDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [FROZEN])); }
  static now() { return FROZEN; }
  static parse = RealDate.parse; static UTC = RealDate.UTC;
}
const sandbox = {console, setInterval: () => 0, setTimeout: () => 0, Date: FrozenDate, Math, JSON, Intl,
  localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  location: {hash: '', protocol: 'file:'}, navigator: {},
  document: {querySelector: s => el(s), querySelectorAll: () => [], addEventListener() {},
    getElementById: id => el('#' + id), createElement: () => el('tmp' + Math.random()),
    documentElement: {dataset: {}}, body: el('body'), hidden: false, activeElement: null},
  fetch: () => Promise.reject(new Error('offline in test')), Notification: undefined, URL,
  Blob: function () {}};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const scripts = ['data.js', 'muse-board.js', 'history-tonight.js', 'history-players.js',
  'muse-sync.js', 'cow-engine.js', 'record.js', 'charts.js', 'cards.js', 'custom.js',
  'mybook.js', 'clv.js', 'tracker.js', 'corr.js', 'steam.js', 'sim.js', 'bank.js',
  'parlay.js', 'mobile.js', 'gamelines.js', 'ucl-data.js', 'alerts.js', 'cow-cards.js',
  'starters.js', 'ucl.js', 'app.js', 'cow-v4.js'];
let errors = 0;
const check = (name, ok) => { if (!ok) errors++; console.log((ok ? 'PASS ' : 'FAIL ') + name); };
for (const f of scripts) {
  try { vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, {filename: f}); }
  catch (e) { errors++; console.log('LOAD FAIL', f, e.message); }
}
const M = sandbox.COW_V4_MATCHUPS;
check('matchups test hook exposed', !!(M && M.pool && M.grade && M.prob && M.html));
if (!M) { console.log('\n' + errors + ' matchup errors'); process.exit(1); }

/* ---- synthetic pool: ranking, dedupe, exclusions, missing DvP ---- */
const future = new Date(FROZEN + 3600000).toISOString();
const past = new Date(FROZEN - 3600000).toISOString();
const mk = (pid, player, rank, val, extra) => Object.assign({
  id: 'x-' + pid, pid, player, team: 'AAA', opp: 'BBB', home: true, pos: 'SG',
  stat: 'points', label: 'Points', line: 20.5, game: 1, n_books: 4,
  best: {over: [-110, 'Book'], under: [-110, 'Book']},
  m: {over: {p: 0.61}, under: {p: 0.37}},
  allowed: rank == null ? null : {rank, n: 30, val, lg: 20},
  vals: [21, 19], avg: {l3: 22, season: 20},
}, extra || {});
const synth = {games: [{id: 1, start: future}, {id: 2, start: past}], props: [
  mk('1', 'Softest', 30, 26),
  mk('2', 'Toughest', 1, 14),
  mk('3', 'Middle', 15, 20),
  mk('4', 'TieLowRatio', 20, 21),
  mk('5', 'TieHighRatio', 20, 24),
  mk('6', 'Dup Alt Line', 25, 23, {line: 24.5, n_books: 2}),
  mk('6', 'Dup Main Line', 25, 23, {line: 20.5, n_books: 6}),
  mk('7', 'No DvP', null, null),
  mk('8', 'Started Game', 29, 25, {game: 2}),
  mk('9', 'Off Slate', 28, 25, {game: 99}),
  mk('10', 'Other Market', 27, 25, {stat: 'assists'}),
]};
const easy = M.pool(synth, 'points', false);
check('synthetic: started + off-slate + other-market excluded, missing counted not ranked',
  easy.rows.length === 6 && easy.missing === 1 &&
  !easy.rows.some(p => ['Started Game', 'Off Slate', 'No DvP', 'Other Market'].includes(p.player)));
check('synthetic: easiest first = rank desc, ratio breaks rank ties',
  easy.rows.map(p => p.player).join('|') ===
  'Softest|Dup Main Line|TieHighRatio|TieLowRatio|Middle|Toughest');
check('synthetic: dedupe keeps one row, the main line (most books)',
  easy.rows.filter(p => p.pid === '6').length === 1 &&
  easy.rows.find(p => p.pid === '6').line === 20.5);
const hard = M.pool(synth, 'points', true);
check('synthetic: hardest first reverses the DvP order',
  hard.rows[0].player === 'Toughest' && hard.rows[hard.rows.length - 1].player === 'Softest');
check('prob: both sides read from real model p, best side labelled',
  M.prob(mk('p1', 'P1', 20, 22)).over === 0.61 &&
  M.prob(mk('p1', 'P1', 20, 22)).under === 0.37 &&
  M.prob(mk('p1', 'P1', 20, 22)).bestSide === 'over' &&
  M.prob(mk('p2', 'P2', 20, 22, {m: {over: {p: 0.4}, under: {p: 0.58}}})).bestSide === 'under');
check('prob: missing/invalid model p is null, never invented from price',
  M.prob(mk('p3', 'P3', 20, 22, {m: undefined})).best === null &&
  M.prob(mk('p4', 'P4', 20, 22, {m: {over: {p: 1.4}, under: {p: 'x'}}})).best === null);
check('grade: 30/30 A+, 1/30 F, missing DvP is an em dash (never invented)',
  M.grade(mk('a', 'A', 30, 26)) === 'A+' && M.grade(mk('b', 'B', 1, 14)) === 'F' &&
  M.grade(mk('c', 'C', null, null)) === '—');

/* ---- real board: every NBA market pool is DvP-ordered and deduped ---- */
const D = sandbox.PROP_DATA;
const nba = D.lg.nba;
for (const stat of ['points', 'rebounds', 'assists', 'threes', 'pa', 'pr', 'pra']) {
  const {rows} = M.pool(nba, stat, false);
  const pids = new Set(rows.map(p => String(p.pid)));
  const ordered = rows.every((p, i) => i === 0 ||
    rows[i - 1].allowed.rank > p.allowed.rank ||
    (rows[i - 1].allowed.rank === p.allowed.rank &&
     (rows[i - 1].allowed.val / rows[i - 1].allowed.lg) >= (p.allowed.val / p.allowed.lg) - 1e-9));
  check('nba ' + stat + ': ' + rows.length + ' rows, deduped, easiest→hardest by DvP',
    rows.length > 0 && pids.size === rows.length && ordered &&
    rows.every(p => p.allowed && p.allowed.rank != null && p.allowed.n === 30));
}
const mitchell = (nba.props || []).filter(p => p.player === 'Donovan Mitchell');
check('Donovan Mitchell stays CLE on the board',
  mitchell.length === 0 || mitchell.every(p => p.team === 'CLE'));

/* ---- rendered sheet: label, tabs/counts, row order, no Cow leakage ---- */
vm.runInContext("S.lg='nba';", sandbox);
const html = M.html();
const pts = M.pool(nba, 'points', false).rows;
check('sheet carries the stats-only label + rank convention',
  html.includes('Ranked on stats only — not Cow picks') &&
  html.includes('Rank 30/30 is the softest'));
for (const label of ['Points', 'Rebounds', 'Assists', 'Threes', 'Pts+Ast', 'Pts+Reb', 'PRA'])
  check('market tab present: ' + label, html.includes('>' + label + '<span>'));
const tabCount = stat => {
  const m = html.match(new RegExp('data-v4stat="' + stat + '">[^<]*<span>(\\d+)</span>'));
  return m ? +m[1] : -1;
};
check('tab counts are honest (equal ranked pool sizes)',
  tabCount('points') === pts.length &&
  tabCount('assists') === M.pool(nba, 'assists', false).rows.length);
const rowIds = [...html.matchAll(/<tr class="v4cs-row[^"]*" data-open="([^"]+)"/g)].map(m => m[1]);
check('rendered rows = full points pool, in ranked order (not top-5)',
  rowIds.length === pts.length && rowIds.join('|') === pts.map(p => p.id).join('|'));
check('easiest section (green) above hardest section (red)',
  html.indexOf('v4cs-sect easy') >= 0 &&
  html.indexOf('v4cs-sect easy') < html.indexOf('v4cs-sect hard'));
check('columns: line O/U, hit probability, L10 dots, grade rank x/30, opp allows, trend',
  html.includes('Line · O/U') && html.includes('Hit probability') && html.includes('L10 over line') &&
  html.includes('Matchup grade') && html.includes('Opp allows') && html.includes('Trend L3') &&
  html.includes('v4cs-dot') && /\/30 most allowed vs /.test(html));
check('sort toggle + search filter present',
  html.includes('data-v4msort="easy"') && html.includes('data-v4msort="hard"') &&
  html.includes('data-v4msort="prob"') && html.includes('data-v4mq'));
check('hit probability: every rendered row shows O and U model % from board p',
  pts.every(p => { const pr = M.prob(p);
    return pr.over == null || html.includes('O</i><b>' + Math.round(pr.over * 100) + '%</b>'); }) &&
  /U<\/i><b>\d+%<\/b>/.test(html) &&
  html.includes('extra info, not the ranking'));
check('no Cow score/verdict leaks into the sheet (prob is labelled info only)',
  !/COW PICK|score \d/.test(html));

/* NFL sheet ranks out of 32; UCL stays an honest empty state. */
if (D.lg.nfl && (D.lg.nfl.props || []).length) {
  vm.runInContext("S.lg='nfl';", sandbox);
  const nflHtml = M.html();
  check('nfl sheet renders with /32 ranks and stats-only label',
    nflHtml.includes('Ranked on stats only — not Cow picks') && /\/32 most allowed vs /.test(nflHtml));
}
vm.runInContext("S.lg='ucl';", sandbox);
check('ucl sheet is an honest empty state, still stats-only labelled',
  M.html().includes('Ranked on stats only — not Cow picks'));

console.log(errors ? '\n' + errors + ' matchup errors' : '\nAll matchup checks pass');
process.exit(errors ? 1 : 0);
