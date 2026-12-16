/* Data-consistency regression test (Dec 15, 2026 live-site bugs):
   simulated post-midnight ET viewing of a snapshot whose earliest game
   already tipped yesterday. Every view must derive from the upcoming
   slate only: no started game in heading/filters/board, every slate
   team present in Players chips, freshness labelled in ET. */
'use strict';
const fs = require('fs'), vm = require('vm');
const els = {};
function el(id) {
  if (!els[id]) els[id] = {id, innerHTML: '', textContent: '', value: '', dataset: {},
    classList: {add() {}, remove() {}, toggle() {}, contains: () => false},
    querySelector: () => null, style: {}, addEventListener() {}, querySelectorAll: () => [], closest: () => null, focus() {}, scrollLeft: 0, clientWidth: 400, offsetLeft: 0, offsetWidth: 80};
  return els[id];
}
// Freeze "now" at Dec 15, 2026 12:55 AM ET (05:55 UTC): NO@LAL (Dec 14
// 10 PM ET) has started; SA@CLE / DEN@POR (Dec 15 ET) are upcoming.
const RealDate = Date, FROZEN = RealDate.parse('2026-12-15T05:55:00Z');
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
  fetch: () => Promise.reject(new Error('offline in test')), Notification: undefined, URL, Blob: function () {}};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
for (const f of ['data.js', 'cow-engine.js', 'record.js', 'charts.js', 'cards.js', 'custom.js',
  'mybook.js', 'clv.js', 'tracker.js', 'corr.js', 'steam.js', 'sim.js', 'bank.js', 'parlay.js',
  'mobile.js', 'gamelines.js', 'ucl-data.js', 'alerts.js','cow-cards.js', 'ucl.js', 'app.js'])
  vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, {filename: f});

let errors = 0;
const check = (name, ok) => { if (!ok) errors++; console.log((ok ? 'PASS ' : 'FAIL ') + name); };
const render = v => { vm.runInContext(`S.lg='nba'; S.view='${v}'; render();`, sandbox); return els['#view'].innerHTML; };

const top = render('top');
check('picks heading names upcoming slate (Tue, Dec 15), not yesterday', top.includes('Tue, Dec 15') && !top.includes('Mon, Dec 14'));
check('picks game count excludes started game (2 games)', top.includes('· 2 games.'));
const browse = render('browse');
check('full-board game filter has no started NO @ LAL', !browse.includes('NO @ LAL'));
check('full-board filter lists upcoming games', browse.includes('SA @ CLE') && browse.includes('DEN @ POR'));
const games = render('games');
check('games board has no started NO @ LAL', !games.includes('NO @ LAL') && games.includes('DEN') && games.includes('POR'));
const pg = render('pg');
for (const t of ['SA', 'CLE', 'DEN', 'POR'])
  check('players chips include slate team ' + t, pg.includes(`data-pgteam="${t}"`));
check('freshness label is ET-labelled', els['#fresh'].innerHTML.includes('ET'));
check('record shipped history present (not 0 logged)', vm.runInContext('(window.RECORD||{}).total_logged > 0', sandbox));

const cardsHtml = render('cards');
check('Cards tab renders plain with step-by-step why', cardsHtml.includes('<h1>Cards</h1>') && cardsHtml.includes('Why Cow picked this'));
check('cards name weakest leg + watch trigger', cardsHtml.includes('Weakest leg') && cardsHtml.includes('What would change it'));
for (const q of ['Jalen Brunson points last 10','Embiid over 24.5 points last 10 home','Naz Reid threes last 15 away','best unders today','top overs rebounds','injuries MIN','best assists LAL']) {
  const h = vm.runInContext(`S.lg='nba'; askAnswer(${JSON.stringify(q)})`, sandbox);
  check('Ask Cow answers: ' + q, h.length > 80 && !/didn't recognise|Nothing in the data/.test(h));
}
const css = fs.readFileSync('cow.css', 'utf8'), idx = fs.readFileSync('index.html', 'utf8');
check('minimal nav: 5-col tab grid, two-row header, Light toggle', css.includes('grid-template-columns:repeat(5,1fr)') && idx.includes('top-row1') && idx.includes('data-theme-toggle'));
check('five plain tabs', vm.runInContext("GROUPS.map(g=>g[1]).join('|')", sandbox) === 'Tonight|Cards|Players|Ask Cow|More');
const moreHtml = render('more');
check('More lists every other view', ['browse','build','games','alerts','inj','match','def','steam','sim','rec','tracker','bank','clv','grades'].every(k => moreHtml.includes(`data-view="${k}"`)));
check('no text truncation in parity CSS', !/text-overflow:\s*ellipsis/.test(css.split('Muse Space parity')[1] || ''));
check('sweat + CLV by card type present', render('cards').includes('<h1>Cards</h1>') && typeof vm.runInContext('ccClvPanel', sandbox) === 'function');
console.log(errors ? '\n' + errors + ' consistency errors' : '\nAll consistency checks pass');
process.exit(errors ? 1 : 0);
