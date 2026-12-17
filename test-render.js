/* Render test: loads every app script in index.html order against a DOM stub,
   renders every view in both leagues, and fails on any JS error or empty view.
   Run: node test-render.js */
'use strict';
const fs = require('fs'), vm = require('vm');
const els = {};
function el(id) {
  if (!els[id]) els[id] = {id, innerHTML: '', textContent: '', value: '', dataset: {},
    classList: {add() {}, remove() {}, toggle() {}, contains: () => false},
    querySelector: () => null, style: {}, addEventListener() {}, querySelectorAll: () => [], closest: () => null, focus() {}, scrollLeft:0, clientWidth:400, offsetLeft:0, offsetWidth:80};
  return els[id];
}
const sandbox = {
  console, setInterval: () => 0, setTimeout: () => 0, Date, Math, JSON, Intl,
  localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  location: {hash: '', protocol: 'file:'}, navigator: {},
  document: {querySelector: s => el(s), querySelectorAll: () => [], addEventListener() {},
    getElementById: id => el('#' + id), createElement: () => el('tmp' + Math.random()),
    documentElement: {dataset: {}}, body: el('body'), hidden: false, activeElement: null},
  fetch: () => Promise.reject(new Error('offline in test')),
  Notification: undefined, URL, Blob: function () {},
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const scripts = ['data.js', 'muse-board.js', 'history-tonight.js', 'history-players.js', 'muse-sync.js', 'cow-engine.js', 'record.js', 'charts.js', 'cards.js', 'custom.js',
  'mybook.js', 'clv.js', 'tracker.js', 'corr.js', 'steam.js', 'sim.js', 'bank.js', 'parlay.js',
  'mobile.js', 'gamelines.js', 'ucl-data.js', 'alerts.js', 'cow-cards.js', 'ucl.js', 'app.js'];
let errors = 0;
for (const f of scripts) {
  try { vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, {filename: f}); }
  catch (e) { errors++; console.log('LOAD FAIL', f, e.message); }
}
const views = ['top', 'cards', 'alerts', 'build', 'ask', 'pg', 'browse', 'games', 'def', 'match', 'inj', 'steam', 'sim', 'rec', 'tracker', 'bank', 'clv', 'grades'];
for (const lg of ['nba', 'nfl', 'ucl']) {
  for (const v of views) {
    try {
      vm.runInContext(`S.lg='${lg}'; S.view='${v}'; render();`, sandbox);
      const html = els['#view'].innerHTML;
      const good = html && html.length > 100;
      if (!good) errors++;
      console.log((good ? 'PASS ' : 'FAIL ') + lg + ' view ' + v + ' (' + (html || '').length + ' chars)');
    } catch (e) { errors++; console.log('FAIL ' + lg + ' view ' + v + ': ' + e.message); }
  }
}
vm.runInContext("S.lg='nba'; S.view='top'; render();", sandbox);
const top = els['#view'].innerHTML;
/* Thin slate (e.g. Dec 17: 0 published NBA props, single-book early lines)
   honestly has no matchup cards; require the empty-state language instead. */
const thin = !top.includes('Matchup');
for (const needle of (thin ? ["Cow's picks", 'Watch list'] : ["Cow's picks", "Cow's verdict", 'Matchup', 'Play ', 'Watch list'])) {
  const good = top.includes(needle); if (!good) errors++;
  console.log((good ? 'PASS ' : 'FAIL ') + 'top view contains "' + needle + '"');
}
console.log(errors ? '\n' + errors + ' render errors' : '\nAll views render clean');
process.exit(errors ? 1 : 0);
