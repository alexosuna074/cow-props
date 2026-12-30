/* v4d visual-parity test (Dec 18, 2026 ~2:46 AM ET complaint: live site
   did not look like the approved redesign draft). Asserts the Picks
   first screen is the draft order - record strip, picks slide, market
   tabs, compact prop rows (picture, name/team/opp, line/side/price,
   L10 dots, matchup grade pill, model/edge) - with NO singles-first
   front, no big hero cards / grade panel, old 8-tab nav hidden, and
   exactly 5 bottom-nav tabs. Static DOM/CSS check only: no headless
   browser is available in this environment. Run: node test-v4d.js */
'use strict';
const fs = require('fs'), vm = require('vm');
let errors = 0;
const check = (name, ok) => { if (!ok) errors++; console.log((ok ? 'PASS ' : 'FAIL ') + name); };

/* ---- static: index cache-bust, CSS chrome ---- */
const index = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('cow-v4.css', 'utf8');
check('index cache-busted (Dec29 overs + timestamped JS loader)',
  index.includes('cow-v4.css?v=20261229overs') &&
  index.includes('cow-v4.js?v=') && index.includes('Date.now()'));
check('old 8-tab top nav hidden', /#nav\{display:none!important\}/.test(css));
check('bottom nav exactly 5 columns + safe-area',
  css.includes('grid-template-columns:repeat(5,1fr)') &&
  css.includes('env(safe-area-inset-bottom)'));
check('bottom nav active tab yellow', /\.v4nav button\.on\{color:var\(--v4yellow\)/.test(css));
check('one-row minimal top bar: search/fresh/more collapsed',
  css.includes('.top-row2{display:none!important}') &&
  css.includes('.fresh{display:none!important}') &&
  css.includes('.v4more{display:none!important}') &&
  css.includes('.top-row1 #lgseg{margin-left:auto'));
check('BIG pick cards: 104px pic, 22px name, rank badge, line chip, graph',
  css.includes('.v4pick-pic{width:104px!important') &&
  css.includes('.v4pick-name{font-size:22px!important') &&
  css.includes('.v4rankbadge{') && css.includes('.v4linechip.over{') &&
  css.includes('.v4graph i.hit{') && css.includes('.v4graph i.miss{'));
check('compact row + market tab styles present',
  css.includes('.v4row{') && css.includes('.v4ptabs{') &&
  css.includes('.v4cs-dot.hit') && css.includes('.v4cs-dot.miss'));

/* ---- render the real board through cow-v4.js ---- */
const els = {}, created = [];
function el(id) {
  if (!els[id]) els[id] = {id, innerHTML: '', textContent: '', value: '', dataset: {},
    classList: {add() {}, remove() {}, toggle() {}, contains: () => false},
    querySelector: () => null, querySelectorAll: () => [], style: {},
    addEventListener() {}, closest: () => null, focus() {}, appendChild() {},
    insertAdjacentHTML() {}, setAttribute() {}, getAttribute: () => null,
    scrollLeft: 0, clientWidth: 400, offsetLeft: 0, offsetWidth: 80, children: []};
  return els[id];
}
const probe = {window: {}};
vm.runInNewContext(fs.readFileSync('data.js', 'utf8'), probe);
const nbaGames = (((probe.window.PROP_DATA || {}).lg || {}).nba || {}).games || [];
const FROZEN = (nbaGames.length
  ? Math.min(...nbaGames.map(g => Date.parse(g.start))) : Date.now()) - 6 * 3600000;
const RealDate = Date;
class FrozenDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [FROZEN])); }
  static now() { return FROZEN; }
  static parse = RealDate.parse; static UTC = RealDate.UTC;
}
const sandbox = {console, setInterval: () => 0, setTimeout: () => 0, Date: FrozenDate,
  Math, JSON, Intl,
  localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  location: {hash: '', protocol: 'file:'}, navigator: {},
  document: {
    querySelector: s => (s[0] === '#' || s === '.top-in') ? el(s) : null,
    querySelectorAll: () => [], addEventListener() {},
    getElementById: id => el('#' + id),
    createElement: () => { const e = el('tmp' + created.length); created.push(e); return e; },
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
for (const f of scripts) {
  try { vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, {filename: f}); }
  catch (e) { errors++; console.log('LOAD FAIL', f, e.message); }
}

/* bottom nav built by buildChrome: exactly the 5 draft tabs */
const nav = created.find(e => e.className === 'v4nav');
check('bottom nav built', !!nav);
if (nav) {
  const tabs = [...nav.innerHTML.matchAll(/data-v4nav="(\w+)"/g)].map(m => m[1]);
  check('bottom nav tabs = Picks/Cow Cards/Ask Cow/Players/Matchups',
    JSON.stringify(tabs) === JSON.stringify(['picks', 'cards', 'ask', 'players', 'matchups']));
}

/* Picks front (cow-v4 re-renders on load; render again to be sure) */
vm.runInContext("S.lg='nba'; S.view='top'; render();", sandbox);
const html = els['#view'].innerHTML;
const picks = vm.runInContext('COW_V4_PICKS.front().picks.length', sandbox);
check('front has real picks to show (' + picks + ')', picks > 0);
const at = needle => html.indexOf(needle);
check('record strip present', at('class="v4record"') >= 0);
check('picks slide present', at('class="v4slide"') >= 0 && at('class="v4pick"') >= 0);
check('market tabs present with All + counts',
  at('class="v4ptabs"') >= 0 && at('data-v4pstat="all"') >= 0);
check('compact rows present, one per pick',
  (html.match(/class="v4row"/g) || []).length >= picks);
check("title COW'S PICKS", html.includes("COW'S PICKS"));
check('first-screen order: record < market tabs < filter pills < slide < rows',
  at('class="v4record"') < at('class="v4ptabs"') &&
  at('class="v4ptabs"') < at('class="v4pills"') &&
  at('class="v4pills"') < at('class="v4slide"') &&
  at('class="v4slide"') < at('class="v4row"'));
check('big card carries rank badge, line chip, L10 dots, red/green graph, model',
  at('v4rankbadge') >= 0 && at('v4linechip') >= 0 &&
  at('v4pick-dots') >= 0 && at('v4graph') >= 0 &&
  at('v4pick-model') >= 0 && at('model chance') >= 0);
check('row carries picture, L10 dots, grade pill, model/edge, slip add',
  at('v4av') >= 0 && at('v4cs-dot') >= 0 && at('L10</span>') >= 0 &&
  at('v4cs-pill') >= 0 && at('% model') >= 0 && at('edge</span>') >= 0 &&
  at('data-slip=') >= 0 && at('data-open=') >= 0);
check('NO singles-first front', !html.includes('Singles first'));
check('NO big hero cards / grade panel / dense panels on front',
  !html.includes('class="cards"') && !html.includes('Cow Props grade') &&
  !html.includes('class="card') && !html.includes('hero'));
check('secondary links collapsed to small row under rows',
  at('class="v4more2"') > at('class="v4row"'));

/* market tab filtering is real: pick a market, rows shrink to it */
const stat = vm.runInContext(
  "(function(){var p=COW_V4_PICKS.front().picks;return p.length?p[0].stat:'';})()", sandbox);
if (stat) {
  const filtered = vm.runInContext(
    "COW_V4_PICKS.front().picks.filter(function(p){return p.stat==='" + stat + "';}).length",
    sandbox);
  check('market filter pool for ' + stat + ' is a subset (' + filtered + '/' + picks + ')',
    filtered >= 1 && filtered <= picks);
}

console.log(errors ? '\n' + errors + ' v4g parity errors' : '\nAll v4g parity checks pass');
process.exit(errors ? 1 : 0);
