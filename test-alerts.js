/* Phantom-alert guard tests: alerts only on a genuine line/injury/status
   change for the same slate from the same source (Muse snapshot vs
   pipeline data.js). First load and source/slate switches re-baseline
   silently. Run: node test-alerts.js */
'use strict';
const fs = require('fs'), vm = require('vm');

let errors = 0;
const check = (name, ok, detail) => {
  if (!ok) errors++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
};

/* Minimal host for alerts.js: in-memory localStorage + the app helpers it
   reads (LS/readStored mirror app.js semantics). */
const store = new Map();
const sandbox = {
  console, Date, Math, JSON,
  LS: {get: k => (store.has(k) ? store.get(k) : null), set: (k, v) => store.set(k, String(v))},
  S: {lg: 'nba'},
  D: {meta: {}, lg: {}},
  slateTeams: () => ['AAA', 'BBB'],
  num: x => String(x), esc: x => String(x), fmtET: x => String(x), cowMark: () => '',
};
sandbox.readStored = (key, valid, fallback) => {
  const raw = sandbox.LS.get(key);
  if (raw == null) return fallback;
  try { const v = JSON.parse(raw); if (valid(v)) return v; } catch (e) { /* reset below */ }
  sandbox.LS.set(key, JSON.stringify(fallback));
  return fallback;
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync('alerts.js', 'utf8'), sandbox, {filename: 'alerts.js'});
const run = code => vm.runInContext(code, sandbox);

const prop = (id, line, extra) => Object.assign(
  {id, player: 'Player ' + id, side: 'over', label: 'Points', line,
   cow: {trigger: {text: 'play to ' + line}}}, extra || {});
const news = (name, ts) => ({team: 'AAA', name, from: 'Questionable', to: 'Out', ts});
const meta = (extra) => Object.assign(
  {generated: '2026-12-18T10:00-05:00', nba_slate_date: '2026-12-18', nfl_slate_date: '2026-12-21'},
  extra || {});
const museMeta = () => meta({generated: '2026-12-18T11:00-05:00',
  pipeline_generated: '2026-12-18T10:00-05:00',
  muse_sync: {generatedAt: '2026-12-18T16:00:00Z', slateDate: '2026-12-18'}});

/* ---- seedAlerts: first load / returning / source switch / slate roll ---- */
store.clear();
sandbox.D = {meta: meta(), lg: {
  nba: {news: [news('Alpha', 1000)], props: [prop('nba-1', 20.5, {steam: {steam: true, size: 2, n: 2}})]},
  nfl: {news: [news('Beta', 1000)], props: []}}};
run('seedAlerts()');
check('first load seeds history but banners nothing (nba unseen = 0)',
  run('alertStore().length') >= 2 && run('unseenAlerts().length') === 0,
  'stored=' + run('alertStore().length'));
sandbox.S.lg = 'nfl';
check('first load banners nothing (nfl unseen = 0)', run('unseenAlerts().length') === 0);
sandbox.S.lg = 'nba';

sandbox.D.lg.nba.news.push(news('Gamma', 2000));
run('seedAlerts()');
check('returning visitor, same source+slate: new seeded news is unseen',
  run('unseenAlerts().length') === 1);
run('markAlertsSeen()');

/* Source switch on reload: Muse board, different steam line + new news. */
sandbox.D = {meta: museMeta(), lg: {
  nba: {news: [news('Alpha', 1000), news('Gamma', 2000), news('Delta', 3000)],
        props: [prop('nba-1', 22.5, {steam: {steam: true, size: 3, n: 3}})]},
  nfl: {news: [news('Beta', 1000)], props: []}}};
run('seedAlerts()');
check('source switch seed is baseline, not unseen phantoms',
  run('unseenAlerts().length') === 0 && run('alertStore().some(a => /Delta/.test(a.title))'));

/* Slate roll on reload: next day pipeline board. */
sandbox.D = {meta: meta({nba_slate_date: '2026-12-19'}), lg: {
  nba: {news: [news('Epsilon', 4000)], props: []},
  nfl: {news: [news('Beta', 1000)], props: []}}};
run('seedAlerts()');
check('slate roll seed is baseline, not unseen phantoms', run('unseenAlerts().length') === 0);

/* ---- diffAlerts: genuine vs seam ---- */
const board = (m, nbaLine, nbaNews, picks, nflLine) => ({meta: m, lg: {
  nba: {props: [prop('nba-1', nbaLine), prop('nba-2', 10.5)], news: nbaNews, picks},
  nfl: {props: [prop('nfl-1', nflLine)], news: [], picks: []}}});
const diff = (oldD, newD) => { sandbox.__old = oldD; sandbox.__new = newD;
  return run('diffAlerts(__old, __new)'); };

store.clear();
let n = diff(board(meta(), 20.5, [], ['nba-1'], 5.5),
             board(meta({generated: '2026-12-18T11:00-05:00'}), 22.5, [news('Zeta', 5000)], ['nba-2'], 5.5));
check('same source+slate genuine move/news/pick change alerts', n >= 3, 'n=' + n);

store.clear();
n = diff(board(museMeta(), 20.5, [], ['nba-1'], 5.5),
         board(meta({generated: '2026-12-18T12:00-05:00'}), 22.5, [news('Zeta', 5000)], ['nba-2'], 5.5));
check('muse -> pipeline switch: zero phantom alerts', n === 0 && run('alertStore().length') === 0);

store.clear();
n = diff(board(meta(), 20.5, [], ['nba-1'], 5.5),
         board(museMeta(), 22.5, [news('Zeta', 5000)], ['nba-2'], 5.5));
check('pipeline -> muse switch: zero phantom alerts', n === 0);

store.clear();
n = diff(board(meta(), 20.5, [], ['nba-1'], 5.5),
         board(meta({nba_slate_date: '2026-12-19', generated: '2026-12-19T10:00-05:00'}),
               22.5, [news('Zeta', 5000)], ['nba-2'], 5.5));
check('slate roll diff: zero phantom alerts', n === 0);

store.clear();
n = diff(board(museMeta(), 20.5, [], ['nba-1'], 5.5),
         board(museMeta(), 22.5, [], ['nba-1'], 5.5));
check('muse -> muse same slate genuine move still alerts', n === 1, 'n=' + n);

store.clear();
n = diff(board(museMeta(), 20.5, [], ['nba-1'], 5.5),
         board(meta({generated: '2026-12-18T12:00-05:00'}), 22.5, [news('Zeta', 5000)], ['nba-2'], 7.5));
check('NBA switch suppresses NBA only; genuine NFL move still alerts',
  n === 1 && run('alertStore().every(a => a.lg === "nfl")'), 'n=' + n);

store.clear();
n = diff({meta: meta(), lg: {}}, board(meta(), 22.5, [news('Zeta', 5000)], ['nba-1'], 7.5));
check('league first appearance (first load) alerts nothing', n === 0);

/* ---- poll / sync / watchlist wiring (static: poll needs a live host) ---- */
const app = fs.readFileSync('app.js', 'utf8');
const sync = fs.readFileSync('muse-sync.js', 'utf8');
const steam = fs.readFileSync('steam.js', 'utf8');
check('poll is single-flight with finally reset',
  /let polling = false/.test(app) && /if \(polling \|\|/.test(app) &&
  /finally \{ polling = false; \}/.test(app));
check('poll compares version/data against the pipeline stamp, not Muse generated',
  /const pipeGen = D\.meta\.pipeline_generated \|\| D\.meta\.generated/.test(app) &&
  /v\.generated === pipeGen/.test(app) && /m\[1\] === pipeGen/.test(app));
check('poll announces nothing on a pure source/slate switch',
  /if \(!comp\.length\) return;/.test(app) && /watchCheck\(false, rebaseline\)/.test(app));
check('muse-sync preserves pipeline_generated before overwriting generated',
  sync.indexOf('D.meta.pipeline_generated = D.meta.generated') > -1 &&
  sync.indexOf('D.meta.pipeline_generated = D.meta.generated') < sync.indexOf('D.meta.generated = et.getFullYear()'));
check('watchlist re-baselines silently on source/slate switch',
  /function watchCheck\(quiet, rebaselineLgs\)/.test(steam) && /rebase\.has\(w\.lg\)/.test(steam));
check('Mitchell has no team override (stays Cleveland)',
  !/'donovan mitchell'\s*:/.test(sync));

/* Freshness guard (Dec 18, 2026): a same-slate Muse snapshot hours older
   than the pipeline lines must NOT override them or restamp the footer. */
const syncRun = (museGen, pipeSnap) => {
  const sb = {console, Date, Math, JSON};
  sb.window = sb; sb.globalThis = sb;
  sb.PROP_DATA = {meta: {generated: '2026-12-18T13:43-05:00',
      nba_odds_snapshot: pipeSnap, nba_slate_date: '2026-12-18'},
    lg: {nba: {props: [{id: 'pipe-1'}], games: [], injuries: {}}}};
  sb.MUSE_BOARD = {generatedAt: museGen, slateDate: '2026-12-18',
    props: [{id: 'muse-1', player: 'Stale Guy', stat: 'points', line: 8.5,
      m: {over: {}, under: {}}, vals: [9, 10]}],
    games: [], injuries: {}};
  vm.createContext(sb);
  vm.runInContext(sync, sb, {filename: 'muse-sync.js'});
  return sb.PROP_DATA;
};
const staleOut = syncRun('2026-12-18T15:24:37Z', '2026-12-18T18:43:00Z');
check('stale Muse snapshot ignored when pipeline lines are fresher',
  staleOut.lg.nba.props[0].id === 'pipe-1' &&
  staleOut.meta.generated === '2026-12-18T13:43-05:00' &&
  staleOut.meta.nba_odds_snapshot === '2026-12-18T18:43:00Z' &&
  !staleOut.meta.muse_sync && !!staleOut.meta.muse_sync_stale_ignored);
const freshOut = syncRun('2026-12-18T18:40:00Z', '2026-12-18T18:43:00Z');
check('current Muse snapshot still takes over (parity)',
  freshOut.lg.nba.props[0].id === 'muse-1' && !!freshOut.meta.muse_sync);

console.log(errors ? '\n' + errors + ' alert-guard errors' : '\nAll alert-guard tests pass');
process.exit(errors ? 1 : 0);
