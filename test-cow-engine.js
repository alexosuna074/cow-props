/* Cow Props acceptance tests: each known Ale Lab bug class, proven fixed.
   Run: node test-cow-engine.js   (uses the bundled sample data.js) */
'use strict';
global.window = {};
require('./data.js');
const COW = require('./cow-engine.js');
const D = COW.apply(window.PROP_DATA);
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };

for (const lg of Object.keys(D.lg)) {
  const L = D.lg[lg], byId = {}; L.props.forEach(p => byId[p.id] = p);
  const picks = L.picks.map(id => byId[id]);
  ok(lg + ': no banned player anywhere on board picks/cards',
    ![...picks, ...L.parlays.flatMap(c => c.legs)].some(x => /Olave|Kuzma/.test(x.player)));
  ok(lg + ': no trigger-fail leg in picks', picks.every(p => p.cow.trigger.passes));
  ok(lg + ': no minutes-risk leg in picks', picks.every(p => !p.cow.minutesRisk));
  ok(lg + ': no steals/blocks leg in picks', picks.every(p => !/steal|block/i.test(p.stat + p.label)));
  ok(lg + ': picks sorted by Cow score (monotonic)',
    picks.every((p, i) => i === 0 || picks[i - 1].cow.score >= p.cow.score));
  ok(lg + ': every prop has matchup verdict, trigger text, reason, risk',
    L.props.every(p => p.cow && ['helps', 'neutral', 'fights'].includes(p.cow.matchup.verdict)
      && p.cow.trigger.text && p.cow.reason.length > 40 && p.cow.risk.length > 10));
  ok(lg + ': edge claims capped at +8 pts', L.props.every(p => Math.abs(p.cow.edge) <= 0.08));
  ok(lg + ': excluded legs score at most 59',
    L.props.filter(p => p.cow.gates.length).every(p => p.cow.score <= 59));
  const windowCards = L.parlays.filter(c => /^(Early|Mid|Late) card/.test(c.name));
  const legIds = windowCards.flatMap(c => c.legs.map(l => l.id));
  ok(lg + ': no repeat leg across tip-window cards', new Set(legIds).size === legIds.length);
  ok(lg + ': every card names its weakest leg and correlation state',
    L.parlays.every(c => c.weakest && c.weakest.why && c.corr));
  ok(lg + ': juice worse than -160 never carded without +4 edge',
    picks.every(p => !(p.m[p.side].odds < -160 && p.cow.edge < 0.04)));
}

/* Synthetic legs for rules the sample slate may not contain. */
function leg(over) {
  const src = D.lg.nba.props[0] || D.lg.nfl.props[0]; const base = JSON.parse(JSON.stringify(src)); base.lg='nba';
  return Object.assign(base, over || {});
}
let p = leg({player: 'Kyle Kuzma'}); COW.apply({meta: {}, lg: {nba: {props: [p], picks: [], parlays: []}}});
ok('banned player is gated even with a great line', p.cow.gates.includes('banned player') && !p.cow.eligible);

p = leg({}); p.pm = {proj: 18, l10: 20, notes: []}; p.ctx.pm = p.pm;
let ev = COW.evaluate(p, 'over');
ok('minutes-risk is a drop, not a keep', ev.gates.some(g => /minutes risk/.test(g)));

p = leg({}); p.allowed = {rank: 1, n: 30, val: 10, lg: 20};
ev = COW.evaluate(p, 'over');
ok('tough matchup flags but never vetoes by itself',
  ev.matchup.verdict === 'fights' && !ev.gates.some(g => /matchup/i.test(g))
  && ev.chips.find(c => c.id === 'F3').pass === true);

p = leg({stat: 'rebounds', label: 'Rebounds', line: 4.5, proj: 6.0,
  vals: [6, 5, 7, 6, 5, 6, 7, 5, 6, 6], avg: {season: 5.8, l10: 5.9, l5: 6, l3: 6, median: 6}});
p.ctx.spread = 12; p.pm = {proj: 30, l10: 30, notes: []}; p.ctx.pm = p.pm; p.ctx.starter_share = 1;
p.m.over.F = p.m.over.F.map(f => f.id === 'F8' ? {...f, pass: false, note: 'blowout risk at spread 12'} : f);
ev = COW.evaluate(p, 'over');
ok('softened rebound rule: blowout downgrades, does not auto-fail',
  ev.chips.find(c => c.id === 'F8').pass === true && ev.chips.find(c => c.id === 'F8').warn === true);

const trig = COW.trigger(leg({line: 39.5, proj: 45.5, stat: 'pra',
  vals: [40, 44, 38, 46, 42, 48, 41, 39, 47, 45]}), 'over');
ok('trigger reads play/drop like Cow writes it', /Play 39\.5 or lower, drop 40\+/.test(trig.text) && trig.passes);

/* Regression Dec 15: a league with exactly one eligible leg crashed
   buildCowPlay (buildCard returns null under 2 legs), failing every
   GitHub refresh at the verify step so fresh data never committed. */
/* Always synthetic and fully eligible: cloning props[0] on a thin slate
   (Dec 17: 65 NBA props, 0 picks) inherited that player's q/F1/F2/status
   gates, so the "one eligible leg" was not eligible and run 97 failed
   verify. Every gate input is set explicitly here. */
let soloSrc = leg({player:'Solo Starter',stat:'points',label:'Points',line:20.5,proj:26,vals:[24,25,23,26,24,25,27,24,25,26],avg:{season:25,l10:24.9,l5:25.4,l3:25.7,median:25}});
soloSrc.q=false; soloSrc.status=null; soloSrc.steam=null; soloSrc.seen=null;
soloSrc.pm={proj:32,l10:32,low:29,high:35,notes:[]};
soloSrc.ctx = Object.assign({}, soloSrc.ctx, {pm:soloSrc.pm, starter:true, starter_share:1,
  spread:0, inj_notes:[], min_flag:false, min_flag_down:false, key_ret:[], debut:[], top2:[]});
['over','under'].forEach(s => { const m = soloSrc.m[s]; if (!m) return;
  m.F = (m.F||[]).map(f => ({...f, pass:true, warn:false}));
  m.H = (m.H||[]).map(f => ({...f, pass:true, warn:false})); });
soloSrc.m.over.odds=-110; soloSrc.m.over.p=0.62; soloSrc.m.over.edge=0.05;
soloSrc.m.under.odds=-110; soloSrc.m.under.p=0.38; soloSrc.m.under.edge=-0.05;
const solo = JSON.parse(JSON.stringify(soloSrc));
const soloD = COW.apply({meta: {}, lg: {nba: {props: [solo], games: [], picks: [], parlays: []}}});
ok('one eligible leg builds a one-leg Cow Play, no crash',
  soloD.lg.nba.cow_play.verdict === 'one-leg' && soloD.lg.nba.cow_play.legs.length === 1);

/* Softened injury-inflated minutes gate (Dec 17, Alejandro): Champagnie
   unders hit Dec 15/16 at big minutes; Murray under 4.5 reb was excluded
   despite 13/13 filters. Flag + scaled penalty, never exclusion; smaller
   when matchup favors the under a lot and the prop is good. */
function injLeg(allowed) {
  const q = JSON.parse(JSON.stringify(soloSrc));
  q.player = 'Injury Minutes Under'; q.stat = 'rebounds'; q.label = 'Rebounds';
  q.line = 4.5; q.proj = 3.1; q.vals = [3,3,2,4,3,2,3,4,2,3];
  q.avg = {season: 3.0, l10: 3.0, l5: 3.0, l3: 3.0, median: 3};
  q.pm = {proj: 34, l10: 34, low: 30, high: 38.8, notes: []}; q.ctx.pm = q.pm;
  q.ctx.inj_notes = ['Teammates out: A One, B Two, C Three, D Four'];
  q.allowed = allowed;
  q.m.under.odds = -125; q.m.under.p = 0.62; q.m.under.edge = 0.059;
  q.m.over.odds = 105; q.m.over.p = 0.38; q.m.over.edge = -0.05;
  return q;
}
let goodMu = COW.evaluate(injLeg({rank: 7, n: 30, val: 5.33, lg: 5.82}), 'under');
ok('injury-minutes under is flagged/docked, not excluded (Murray case)',
  goodMu.eligible && !goodMu.gates.some(g => /injury-inflated/.test(g))
  && goodMu.injMin && goodMu.injMin.penalty <= 2 && goodMu.score > 59);
let badMu = COW.evaluate(injLeg({rank: 29, n: 30, val: 7.5, lg: 5.82}), 'under');
ok('injury-minutes penalty larger when matchup fights the under',
  badMu.injMin && badMu.injMin.penalty > goodMu.injMin.penalty * 2 && badMu.eligible);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
