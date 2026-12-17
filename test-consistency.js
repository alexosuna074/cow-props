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
// Derive the scenario from whatever slate data.js currently carries
// (hardcoding a date broke every rebuild the next day: Dec 16, 2026).
// Freeze "now" 30 min after the earliest game tips so that game counts
// as started and must vanish from every view; the rest of that ET day's
// slate is upcoming. Single-game slate: freeze 6h before tip instead.
const probe = {window: {}};
vm.runInNewContext(fs.readFileSync('data.js', 'utf8'), probe);
const allGames = (((probe.window.PROP_DATA || {}).lg || {}).nba || {}).games || [];
const etDay = t => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/New_York'}).format(new Date(t));
const sorted = [...allGames].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
const days = [...new Set(sorted.map(g => etDay(g.start)))];
// Multi-day board: last ET day is the upcoming slate, earlier games have
// started and must vanish (the original Dec 15 bug). Single-day board:
// freeze 6h before first tip, whole slate upcoming.
const slateDay = days.length ? days[days.length - 1] : null;
const upcoming = sorted.filter(g => etDay(g.start) === slateDay);
const started = days.length > 1 ? sorted.find(g => etDay(g.start) !== slateDay) : null;
const RealDate = Date;
const FROZEN = !sorted.length ? RealDate.now()
  : started ? RealDate.parse(slateDay + 'T05:55:00Z')   // ~12:55 AM ET slate day
  : RealDate.parse(upcoming[0].start) - 6 * 3600000;
const heading = upcoming.length
  ? new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric'})
      .format(new Date(upcoming[0].start))
  : '';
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
check('picks heading names upcoming slate (' + heading + ')', top.includes(heading));
check('picks game count excludes started game (' + upcoming.length + ' games)',
  top.includes('· ' + upcoming.length + ' game'));
const browse = render('browse');
if (started)
  check('full-board game filter has no started ' + started.away + ' @ ' + started.home,
    !browse.includes(started.away + ' @ ' + started.home));
check('full-board filter lists upcoming games',
  upcoming.length > 0 && browse.includes(upcoming[0].away + ' @ ' + upcoming[0].home));
const games = render('games');
check('games board excludes started game, lists upcoming',
  upcoming.length > 0 && games.includes(upcoming[0].away) && games.includes(upcoming[0].home) &&
  (!started || !games.includes(started.away + ' @ ' + started.home)));
const pg = render('pg');
for (const t of [...new Set(upcoming.flatMap(g => [g.away, g.home]))].slice(0, 4))
  check('players chips include slate team ' + t, pg.includes(`data-pgteam="${t}"`));
check('freshness label is ET-labelled', els['#fresh'].innerHTML.includes('ET'));
check('record shipped history present (not 0 logged)', vm.runInContext('(window.RECORD||{}).total_logged > 0', sandbox));

const cardsHtml = render('cards');
const thinCards = !cardsHtml.includes('Reasoning trail');
check("Cow's Cards tab renders with reasoning trail (or honest thin-slate empty state)",
  cardsHtml.includes("Cow's Cards") && (cardsHtml.includes('Reasoning trail') || /No leg|No cards|empty/i.test(cardsHtml)));
check('cards name weakest leg + watch trigger (when cards exist)',
  thinCards || (cardsHtml.includes('Weakest leg') && cardsHtml.includes('What would change it')));
for (const q of ['Jalen Brunson points last 10','Embiid over 24.5 points last 10 home','Naz Reid threes last 15 away','best unders today','top overs rebounds','injuries MIN','best assists LAL']) {
  const h = vm.runInContext(`S.lg='nba'; askAnswer(${JSON.stringify(q)})`, sandbox);
  check('Ask Cow answers: ' + q, h.length > 80 && !/didn't recognise|Nothing in the data/.test(h));
}
const css = fs.readFileSync('cow.css', 'utf8'), idx = fs.readFileSync('index.html', 'utf8');
check('Muse parity: 4-col tab grid, two-row header, Light toggle', css.includes('grid-template-columns:repeat(4,1fr)') && idx.includes('top-row1') && idx.includes('data-theme-toggle'));
check('eight tabs in Muse order', vm.runInContext("GROUPS.map(g=>g[1]).join('|')", sandbox) === "Picks|Cow's Cards|Parlay|Ask Cow|Players|Games|Alerts|Record");
check('no text truncation in parity CSS', !/text-overflow:\s*ellipsis/.test(css.split('Muse Space parity')[1] || ''));
check('sweat + CLV by card type present', render('cards').includes("Cow's Cards") && typeof vm.runInContext('ccClvPanel', sandbox) === 'function');
console.log(errors ? '\n' + errors + ' consistency errors' : '\nAll consistency checks pass');
process.exit(errors ? 1 : 0);
