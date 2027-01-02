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
    ![...picks, ...L.parlays.flatMap(c => c.legs)].some(x => /Booker|Kuzma|Clowney|Okongwu|Castle|Bassey|Camara/.test(x.player)));
  ok(lg + ': no trigger-fail leg in picks', picks.every(p => p.cow.trigger.passes));
  ok(lg + ': no minutes-risk leg in picks', picks.every(p => !p.cow.minutesRisk));
  ok(lg + ': no steals/blocks leg in picks', picks.every(p => !/steal|block/i.test(p.stat + p.label)));
  ok(lg + ': picks score-ordered except v4 threes/regime deferrals',
    picks.every((p, i) => i === 0 || picks[i - 1].cow.score >= p.cow.score ||
      p.stat === 'threes' || (p.cow.regime && p.cow.regime.capped)));
  ok(lg + ': every prop has matchup verdict, trigger text, reason, risk',
    L.props.every(p => p.cow && ['helps', 'neutral', 'fights'].includes(p.cow.matchup.verdict)
      && p.cow.trigger.text && p.cow.reason.length > 40 && p.cow.risk.length > 10));
  ok(lg + ': v2.2 Final% = 50% model + 50% market - 2.5pp Dec 27, edge/fair/walk-away present', L.props.every(p =>
    Math.abs(p.cow.final_p - Math.max(0.01, 0.5 * p.cow.model_p + 0.5 * p.cow.market_p - 0.025)) < 1e-9
    && p.cow.fair_odds != null && p.cow.walk_away_odds != null && ['A','B','C'].includes(p.cow.confidence)));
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

/* v4 sample-board invariants: picks share card protections. */
for (const lg of Object.keys(D.lg)) {
  const L = D.lg[lg], byId = {}; L.props.forEach(p => byId[p.id] = p);
  const picks = L.picks.map(id => byId[id]);
  const gameCount = {}; picks.forEach(p => gameCount[p.game] = (gameCount[p.game] || 0) + 1);
  ok(lg + ': v4 picks dynamic max 8 with picks_meta',
    L.picks_meta && L.picks_meta.dynamic === true && L.picks_meta.max === 8
    && L.picks_meta.count === picks.length && picks.length <= 8
    && /not manufactured/.test(L.picks_meta.note));
  ok(lg + ': v6 picks clear Final% edge>=5% min / line>0.5 floor, no RECHECK',
    picks.every(p => p.cow.edge >= 0.05 && p.line > 0.5 && !p.cow.recheck));
  ok(lg + ': v4 picks threes caps (1 top4, 2 top8) and max 3 per game',
    picks.slice(0, 4).filter(p => p.stat === 'threes').length <= 1
    && picks.filter(p => p.stat === 'threes').length <= 2
    && Object.values(gameCount).every(n => n <= 3));
  ok(lg + ': v4 picks only earliest ET slate date, later props flagged off-slate',
    picks.every(p => COW.etDate(p.start) === L.picks_meta.slate_date && !p.off_slate)
    && L.props.filter(p => COW.etDate(p.start) !== L.picks_meta.slate_date)
      .every(p => p.off_slate === true));
  ok(lg + ': v4 no regime under in picks top 2; stretch legs carry a reason',
    picks.slice(0, 2).every(p => !(p.cow.regime && !p.cow.regime.exempt))
    && picks.every(p => !p.cow.stretch || !!p.cow.stretch_reason));
  const stakeCards = [...L.cow_cards.windows, L.cow_cards.best, L.cow_play]
    .filter(c => c && c.legs && c.legs.length);
  ok(lg + ': v4 no Kelly stake on any card with a stretch leg',
    stakeCards.every(c => !c.legs.some(l => l.stretch) || c.stake === 0));
}

/* Synthetic legs for rules the sample slate may not contain. */
function leg(over) {
  const src = D.lg.nba.props[0] || D.lg.nfl.props[0]; const base = JSON.parse(JSON.stringify(src)); base.lg='nba';
  /* Pin every gate input (Dec 25, 2026 runs 375-387): cloning props[0]
     inherited that player's mins array, and when the first live prop had
     a minutes crash / unstable bench minutes, every synthetic leg failed
     minutes-risk, verify went red for ~3h, and fresh data never committed
     while the board itself built fine. Same class as Dec 17/22. Never
     inherit slate fields into a synthetic fixture. */
  base.mins = [32, 32, 32, 32, 32, 32, 32, 32, 32, 32];
  base.inj_notes = []; base.illness = null; base.practice = null; base.practice_status = null;
  base.q = false; base.status = null; base.steam = null; base.seen = null;
  base.side = 'over'; base.tier = null; base.veto = []; base.teammates_out = null;
  base.start = '2026-12-18T00:00:00.000Z'; base.game = 9000; base.id = 'syn-base'; base.pid = 'pid-base';
  base.team = 'AAA'; base.opp = 'BBB'; base.home = true; base.pos = 'SF';
  base.pm = {proj: 32, l10: 32, low: 29, high: 35, notes: []};
  base.ctx = {pm: base.pm, starter: true, starter_share: 1, spread: 0, inj_notes: [],
    min_flag: false, min_flag_down: false, key_ret: [], debut: [], top2: [],
    competition: false, competition_note: '', self_status: null, illness: null,
    practice_status: null, mates_out: null, mates_out_count: 0,
    teammates_out: null, teammates_out_count: 0, rotation_outs: 0, usg: 20, ast_l: 0};
  return Object.assign(base, over || {});
}
let p = leg({player: 'Kyle Kuzma'}); COW.apply({meta: {}, lg: {nba: {props: [p], picks: [], parlays: []}}});
ok('banned player is gated even with a great line', p.cow.gates.includes('banned player') && !p.cow.eligible);
for (const nm of ['Devin Booker', 'Noah Clowney', 'Onyeka Okongwu', 'Stephon Castle', 'Charles Bassey', 'Toumani Camara', 'Ayo Dosunmu']) {
  p = leg({player: nm}); COW.apply({meta: {}, lg: {nba: {props: [p], picks: [], parlays: []}}});
  ok(nm + ' banned', p.cow.gates.includes('banned player') && !p.cow.eligible);
}
p = leg({player: 'Chris Olave'}); COW.apply({meta: {}, lg: {nba: {props: [p], picks: [], parlays: []}}});
ok('Chris Olave no longer banned (lifted Dec 20, 2026)', !p.cow.gates.includes('banned player'));

p = leg({}); p.pm = {proj: 18, l10: 20, notes: []}; p.ctx.pm = p.pm;
let ev = COW.evaluate(p, 'over');
ok('minutes-risk is a drop, not a keep', ev.gates.some(g => /minutes risk/.test(g)));

p = leg({}); p.allowed = {rank: 1, n: 30, val: 10, lg: 20};
ev = COW.evaluate(p, 'over');
ok('elite positional defense rank<=6 is a mechanical cut (Dec 20 gate)',
  ev.matchup.verdict === 'fights' && ev.gates.some(g => /elite positional defense/.test(g))
  && ev.chips.find(c => c.id === 'F3').pass === false && !ev.eligible);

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
let soloSrc = leg({player:'Solo Starter',stat:'points',label:'Points',line:20.5,proj:23.9,sd:7,vals:[18,28,19,27,26,28,19,27,28,26],avg:{season:23.2,l10:23.2,l5:24.6,l3:25,median:24.5}});
soloSrc.q=false; soloSrc.status=null; soloSrc.steam=null; soloSrc.seen=null;
/* Pin matchup neutral: inheriting props[0].allowed made the regime-under
   test slate-dependent (Dec 22 first prop had a strong-help under matchup,
   so the regime ceiling was exempt and CI verify failed runs 285-290,
   blocking every data commit). Synthetic legs must not inherit slate data. */
soloSrc.allowed={rank:25,n:30,val:26,lg:22}; soloSrc.books=[['BookA',115,-105]]; soloSrc.pos='SF'; soloSrc.opp='BBB';
soloSrc.teammates_out=null;
soloSrc.pm={proj:32,l10:32,low:29,high:35,notes:[]};
soloSrc.ctx = Object.assign({}, soloSrc.ctx, {pm:soloSrc.pm, starter:true, starter_share:1,
  spread:0, inj_notes:[], min_flag:false, min_flag_down:false, key_ret:[], debut:[], top2:[]});
['over','under'].forEach(s => { const m = soloSrc.m[s]; if (!m) return;
  m.F = (m.F||[]).map(f => ({...f, pass:true, warn:false}));
  m.H = (m.H||[]).map(f => ({...f, pass:true, warn:false})); });
soloSrc.m.over.odds=115; soloSrc.m.over.p=0.62; soloSrc.m.over.edge=0.05;
soloSrc.m.under.odds=-105; soloSrc.m.under.p=0.38; soloSrc.m.under.edge=-0.05;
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
ok('injury-minutes under flagged/docked and app-only, never headline (Dec 22 overs-only)',
  !goodMu.eligible && goodMu.app_only && goodMu.gates.some(g => /app-only/.test(g))
  && goodMu.injMin && goodMu.injMin.penalty <= 2);
let badMu = COW.evaluate(injLeg({rank: 29, n: 30, val: 7.5, lg: 5.82}), 'under');
ok('injury-minutes penalty larger when matchup fights the under',
  badMu.injMin && badMu.injMin.penalty > goodMu.injMin.penalty * 2 && !badMu.eligible);

/* ---- v4 engine regressions (Dec 17 top-8 went 2/8) ---- */
let seq = 0;
function mk(over) {
  const q = JSON.parse(JSON.stringify(soloSrc)); seq++;
  q.id = 'syn-' + seq; q.pid = 'pid-' + seq; q.player = 'Syn Player ' + seq;
  q.game = 9000 + seq; q.start = '2026-12-18T00:00:00.000Z'; /* Dec 17 ET */
  q.team = 'T' + seq; q.opp = 'BBB'; q.home = true; /* distinct teams: stat-pool rule blocks same-team pool pairs */
  return Object.assign(q, over || {});
}
function mkThrees(over) {
  const q = mk(Object.assign({stat: 'threes', label: '3-Pointers Made', line: 2.5, proj: 3.5,
    vals: [3, 2, 4, 3, 3, 5, 2, 3, 4, 3],
    avg: {season: 3.1, l10: 3.1, l5: 3.4, l3: 3.3, median: 3}}, over || {}));
  q.m.over.odds = 110; q.m.under.odds = -100; q.books = [['BookA', 110, -100]];
  return q;
}
function mkUnder(over) {
  const q = mk(Object.assign({line: 20.5, proj: 15,
    vals: [14, 16, 15, 13, 17, 14, 15, 16, 14, 15],
    avg: {season: 15, l10: 14.9, l5: 14.8, l3: 14.7, median: 15}}, over || {}));
  q.m.under.p = 0.62; q.m.under.edge = 0.05; q.m.under.odds = -110;
  q.m.over.p = 0.38; q.m.over.edge = -0.05;
  return q;
}
function applySyn(props, lg, meta, games) {
  const wrap = {meta: meta || {}, lg: {}};
  wrap.lg[lg || 'nba'] = {props: props, games: games || [], picks: [], parlays: []};
  return COW.apply(wrap).lg[lg || 'nba'];
}
function pickProps(L) { const by = {}; L.props.forEach(p => by[p.id] = p); return L.picks.map(id => by[id]); }
function failChip(q, side, id) {
  q.m[side].F = q.m[side].F.map(f => f.id === id ? {...f, pass: false} : f);
}

/* Threes caps: five loud threes legs cannot flood the top 8. */
{
  const props = [];
  for (let i = 0; i < 5; i++) { const t = mkThrees(); t.m.over.p = 0.68 - i * 0.01; t.m.over.edge = 0.08 - i * 0.005; props.push(t); }
  for (let i = 0; i < 6; i++) { const t = mk(); t.m.over.p = 0.62 - i * 0.005; t.m.over.edge = 0.05 - i * 0.003; props.push(t); }
  const picks = pickProps(applySyn(props));
  ok('v5 picks: max 1 threes total in picks list',
    picks.length === 7
    && picks.filter(p => p.stat === 'threes').length === 1);
}

/* Floor + hard protections + dynamic count: only 3 qualify, picks stay 3. */
{
  const clean = [mk(), mk(), mk()];
  const pFloor = mk(); pFloor.m.over.odds = -200; pFloor.books = [['BookA', -200, 170]];
  const edgeFloor = mk(); edgeFloor.m.over.odds = -140; edgeFloor.m.under.odds = 120; edgeFloor.books = [['BookA', -140, 120]];
  const tiny = mkThrees({line: 0.5, proj: 1.2, vals: [1, 1, 0, 1, 2, 1, 0, 1, 1, 2],
    avg: {season: 1, l10: 1, l5: 1, l3: 1.3, median: 1}});
  const qLeg = mk(); qLeg.q = true; qLeg.status = {s: 'Questionable', note: 'q'};
  const outLeg = mk(); outLeg.q = false; outLeg.status = {s: 'Out', note: 'out'};
  const f1 = mk(); failChip(f1, 'over', 'F1');
  const f2 = mk(); failChip(f2, 'over', 'F2');
  const mins = mk(); mins.pm = {proj: 18, l10: 20, low: 15, high: 21, notes: []}; mins.ctx.pm = mins.pm;
  const L = applySyn([...clean, pFloor, edgeFloor, tiny, qLeg, outLeg, f1, f2, mins]);
  const picks = pickProps(L);
  ok('v4 picks: p/edge floor, tiny, Q/Out, F1/F2, minutes-risk all excluded; dynamic count 3',
    picks.length === 3 && picks.every(p => clean.includes(p))
    && L.picks_meta.count === 3 && L.picks_meta.dynamic === true);
}

/* Per-game cap. */
{
  const same = Array.from({length: 6}, () => mk({game: 777}));
  const other = [mk(), mk(), mk()];
  const picks = pickProps(applySyn([...same, ...other]));
  ok('v4 picks: max 3 per game',
    picks.filter(p => p.game === 777).length === 3 && picks.length === 6);
}

/* Regime under: score capped 88, deferred out of the top 2 even though
   its capped score beats the two minor-fail legs ahead of it. */
{
  const regime = mkUnder();
  regime.ctx = Object.assign({}, regime.ctx,
    {inj_notes: ['Teammates out: Alpha One, Bravo Two, Charlie Three']});
  const others = [mk(), mk()];
  others.forEach(q => failChip(q, 'over', 'F4')); /* minor fail, score <80 */
  const L = applySyn([regime, ...others]);
  const picks = pickProps(L);
  /* Dec 29 overs-only: displayed side is the over, so a regime-under prop
     can never surface as an under pick/watch/board row at all. */
  ok('v5 regime under: never displayed as under, never in picks',
    regime.side === 'over' && !picks.includes(regime));
}

/* Trade-pending outs do not count as rotation outs. */
{
  const den = mkUnder({team: 'DEN'});
  den.ctx = Object.assign({}, den.ctx, {inj_notes:
    ['Teammates out: Rui Hachimura, Derrick Jones Jr, Kris Dunn, Real Rotation Guy']});
  const denEv = COW.evaluate(den, 'under');
  const tagged = mkUnder();
  tagged.ctx = Object.assign({}, tagged.ctx, {inj_notes:
    ['Teammates out: Alpha One (trade pending), Bravo Two, Charlie Three']});
  const noted = mkUnder();
  noted.ctx = Object.assign({}, noted.ctx, {inj_notes:
    ['Teammates out: Alpha One, Bravo Two, Charlie Three',
     'Alpha One is trade-pending and not with the team']});
  ok('v4 trade-pending outs excluded (DEN names, tag, and trade note)',
    denEv.matesOut.n === 1 && denEv.matesOut.excluded.length === 3 && !denEv.regime
    && COW.evaluate(tagged, 'under').matesOut.n === 2
    && COW.evaluate(noted, 'under').matesOut.n === 2);
}

/* Strong matchup exempts the regime ceiling. */
{
  const strong = mkUnder();
  strong.allowed = {rank: 1, n: 30, val: 10, lg: 20};
  strong.ctx = Object.assign({}, strong.ctx,
    {inj_notes: ['Teammates out: Alpha One, Bravo Two, Charlie Three']});
  const ev = COW.evaluate(strong, 'under');
  ok('v5 regime under still app-only even when matchup helps strongly',
    ev.regime && ev.regime.exempt === true && ev.app_only && !ev.eligible);
}

/* Stretch labeling: score<90, near floor, and clean non-stretch. */
{
  const minor = mk(); failChip(minor, 'over', 'F4');
  const minorEv = COW.evaluate(minor, 'over');
  const near = mk(); near.sd = 11; near.m.over.odds = -100; near.m.under.odds = 90; near.books = [['BookA', -100, 90]]; /* v2.2 fixture recalibrated Dec 27: 50/50-2.5 raised edge */
  const nearEv = COW.evaluate(near, 'over');
  const cleanEv = COW.evaluate(mk(), 'over');
  ok('v4 stretch: score<90 and near-floor labeled with reason; clean leg not stretch',
    minorEv.stretch && /below 90/.test(minorEv.stretch_reason)
    && nearEv.stretch && nearEv.edge >= 0.05 && nearEv.edge < 0.08
    && /near the 5% min/.test(nearEv.stretch_reason)
    && cleanEv.stretch === false && cleanEv.stretch_reason === null);
}

/* Slate-date guard, NBA and NFL: earliest ET date only for picks/cards,
   later props remain browsable and flagged. */
for (const lg of ['nba', 'nfl']) {
  const early = [mk({lg: lg}), mk({lg: lg}), mk({lg: lg})];
  const late = [mk({lg: lg, start: '2026-12-19T00:00:00.000Z'}),
    mk({lg: lg, start: '2026-12-19T00:00:00.000Z'})];
  late.forEach(q => { q.m.over.p = 0.70; q.m.over.edge = 0.08; });
  early.forEach(q => { q.game = 111; }); late.forEach(q => { q.game = 222; });
  const meta = {}; meta[lg + '_slate_date'] = '2026-12-17';
  const games = [
    {id: 111, away: 'AAA', home: 'BBB', start: '2026-12-18T00:00:00.000Z', spread_home: 0, total: 220},
    {id: 222, away: 'CCC', home: 'DDD', start: '2026-12-19T00:00:00.000Z', spread_home: 0, total: 220}];
  const L = applySyn([...late, ...early], lg, meta, games);
  const picks = pickProps(L);
  const lateCard = L.cow_cards.per_game.find(c => /CCC/.test(c.name));
  ok('v4 slate date (' + lg + '): picks/cards earliest ET date only, later props flagged browse-only',
    L.picks_meta.slate_date === '2026-12-17'
    && picks.length === 3 && picks.every(p => early.includes(p))
    && late.every(p => p.off_slate === true && L.props.includes(p))
    && L.cow_cards.best.legs.every(l => early.some(p => p.id === l.id))
    && lateCard.legs.length === 0 && /Off-slate/.test(lateCard.empty));
}

/* No filler (Dec 22 standing prompt): fillTo4 never adds sub-threshold legs. */
{
  const clean = [mk(), mk()]; /* v2.3: plus-money max 1/parlay, fixtures priced -120 */
  clean.forEach(q => { q.m.over.odds = -100; q.books = [['BookA', -100, -110]]; });
  const L = applySyn(clean);
  const filled = COW.fillTo4(L, clean.slice(), {});
  ok('v6 no filler: short card stays short, never forced to 4',
    filled.length === 2 && L.cow_cards.best.legs.length === 0 && /no-repeat/.test(L.cow_cards.best.empty));
  const none = applySyn([mkUnder(), mkUnder()]);
  ok('v6 no qualifying: empty picks, no_qualifying state, rejected listed',
    none.picks.length === 0 && none.no_qualifying === true
    && none.cow_play.verdict === 'pass' && /no qualifying/.test(none.cow_play.name));
}
/* Kelly: stretch card stakes 0 with reason; clean card stakes >0. */
{
  const stretchProps = [mk(), mk(), mk(), mk(), mk(), mk(), mk(), mk()]; /* 8: window uses 4, Best 4 unused */
  stretchProps.forEach(q => failChip(q, 'over', 'F4'));
  stretchProps.forEach(q => { q.m.over.odds = -100; q.books = [['BookA', -100, -110]]; }); /* v2.3 plus max 1 */
  const sL = applySyn(stretchProps);
  const cleanProps = [mk(), mk(), mk(), mk(), mk(), mk(), mk(), mk()];
  cleanProps.forEach(q => { q.m.over.odds = -100; q.books = [['BookA', -100, -110]]; });
  const cL = applySyn(cleanProps);
  ok('v4 Kelly: no stake on stretch legs, stake on clean card',
    sL.cow_cards.best.legs.length === 4 && sL.cow_cards.best.stake === 0
    && /No Kelly stake on stretch legs/.test(sL.cow_cards.best.stake_note)
    && sL.cow_play.stake === 0
    && cL.cow_cards.best.legs.length === 4 && cL.cow_cards.best.stake > 0
    && cL.cow_cards.best.stretch_legs.length === 0);
}

/* ---- Dec 20 mechanical-cut gate (Dec 22, headline -12.9% ROI) ---- */
{
  const under = mkUnder(); const uEv = COW.evaluate(under, 'under');
  ok('gate: under is app-only, never eligible', uEv.app_only && !uEv.eligible && uEv.mechanical.some(g => /app-only/.test(g)));
  const gapLeg = mk({line: 20.5, proj: 22, vals: [21,22,23,21,22,23,21,22,23,22]});
  ok('gate: projection gap under 15% cut', COW.evaluate(gapLeg, 'over').gates.some(g => /under the 15%/.test(g)));
  const ill = mk(); ill.status = {s: 'Questionable', note: 'illness, limited in practice'};
  ok('gate: illness/limited practice week cut', COW.evaluate(ill, 'over').gates.some(g => /illness/.test(g)));
  const bench = mk(); bench.ctx.starter = false; bench.pm = {proj: 27, low: 22, high: 32, notes: []}; bench.ctx.pm = bench.pm;
  ok('gate: bench role under 28 proj min cut', COW.evaluate(bench, 'over').gates.some(g => /bench role/.test(g)));
  const crash = mk(); crash.mins = [34,34,33,34,33,22,20];
  ok('gate: minutes crash cut', COW.evaluate(crash, 'over').gates.some(g => /minutes crash/.test(g)));
  const reb = mk({stat:'rebounds', label:'Rebounds', line: 5.5, proj: 7,
    vals:[7,6,8,7,6,7,8,6,7,7], avg:{season:6.9,l10:6.9,l5:7,l3:7,median:7}});
  reb.allowed = {rank: 20, n: 30, val: 12, lg: 11};
  ok('gate: rebound-only without extreme exception cut',
    COW.evaluate(reb, 'over').gates.some(g => /rebound\/assist-only/.test(g)));
  reb.allowed = {rank: 28, n: 30, val: 14, lg: 11};
  ok('gate: rebound-only extreme exception (gap/hit/soft/starter) passes',
    !COW.evaluate(reb, 'over').gates.some(g => /rebound\/assist-only/.test(g)));
  const ast = mk({stat:'assists', label:'Assists', line: 6.5, proj: 8.5,
    vals:[8,9,7,8,9,8,7,9,8,8], avg:{season:8.1,l10:8.1,l5:8.2,l3:8,median:8}});
  ast.allowed = {rank: 28, n: 30, val: 10, lg: 8}; ast.ctx.spread = 9.5;
  ok('gate: assist leg at spread 8.5+ cut', COW.evaluate(ast, 'over').gates.some(g => /blowout mechanical/.test(g)));
  const lowThrees = mkThrees({proj: 2.2, line: 1.5, vals:[2,3,2,2,3,2,1,2,3,2],
    avg:{season:2.2,l10:2.2,l5:2.2,l3:2.3,median:2}});
  ok('gate: threes without volume cut', COW.evaluate(lowThrees, 'over').gates.some(g => /threes leg without volume/.test(g)));
  const steals = mk({stat:'steals', label:'Steals', line: 1.5, proj: 2.5,
    vals:[2,3,2,2,3,2,1,2,3,2], avg:{season:2.2,l10:2.2,l5:2.2,l3:2.3,median:2}});
  ok('gate: steals headline cut', COW.evaluate(steals, 'over').gates.some(g => /steals\/blocks/.test(g)));
  /* matchup-first: identical legs, soft unit outranks strong unit */
  const soft = mk(); soft.allowed = {rank: 29, n: 30, val: 28, lg: 22};
  const strong = mk(); strong.allowed = {rank: 9, n: 30, val: 19, lg: 22};
  ok('matchup-first: soft-unit leg scores above strong-unit leg',
    COW.evaluate(soft, 'over').score > COW.evaluate(strong, 'over').score + 4);
  /* cards/picks overs-only even when unders score loud */
  const loudUnders = [mkUnder(), mkUnder(), mkUnder(), mkUnder()];
  loudUnders.forEach(q => { q.m.under.p = 0.70; q.m.under.edge = 0.08; });
  const L2 = applySyn([...loudUnders, mk(), mk()]);
  ok('gate: picks and Best card overs-only, no fill with cut legs',
    pickProps(L2).every(p => p.side === 'over')
    && L2.cow_cards.best.legs.every(l => l.side === 'over')
    && L2.cow_cards.best.legs.length <= 2);
}

/* ---- v6 standing-prompt gates ---- */
{
  const q = mk(); const ev = COW.evaluate(q, 'over');
  ok('v2.2 Final% math: 50/50 blend -2.5pp, edge>=5 qualifies, fair+walk-away+confidence',
    Math.abs(ev.final_p - Math.max(0.01, 0.5 * ev.model_p + 0.5 * ev.market_p - 0.025)) < 1e-9
    && ev.edge >= 0.05 && ev.eligible && ev.fair_odds != null
    && ev.walk_away_odds != null && ['A','B','C'].includes(ev.confidence));
  const thin = mk(); thin.m.over.odds = -150; thin.m.under.odds = 130; thin.books = [['B', -150, 130]];
  ok('v6 min edge: thin Final edge gated', COW.evaluate(thin, 'over').gates.some(g => /below 5% min edge/.test(g)));
  const rec = mk({proj: 30, sd: 5}); rec.m.over.odds = 150; rec.m.under.odds = -180; rec.books = [['B', 150, -180]];
  ok('v2.2 RECHECK: model-market >25pp excluded', COW.evaluate(rec, 'over').gates.some(g => /RECHECK/.test(g)));
  const mu = mk(); mu.allowed = {rank: 15, n: 30, val: 22, lg: 22};
  ok('v2.2 rank 1-10 matchup required for overs (internal rank 15/30 = v2.2 16)', COW.evaluate(mu, 'over').gates.some(g => /v2.2 rank 1-10/.test(g)));
  const form = mk({vals: [26, 25, 24, 26, 25, 24, 26, 18, 17, 16]});
  ok('v6 points form: L3 above line + 70% L10 required', COW.evaluate(form, 'over').gates.some(g => /form filter/.test(g)));
  const wait = mk(); wait.pm = null; wait.ctx.pm = null;
  ok('v6 WAIT unclear minutes', COW.evaluate(wait, 'over').gates.some(g => /WAIT/.test(g)));
  const reb2 = mk({stat:'rebounds', label:'Rebounds', line: 5.5, proj: 7.2,
    vals:[8,6,9,7,6,8,7,9,6,8], avg:{season:7.4,l10:7.4,l5:7.6,l3:7.7,median:7.5}});
  reb2.allowed = {rank: 28, n: 30, val: 14, lg: 11};
  const rebEv = COW.evaluate(reb2, 'over');
  ok('v6 counting stat uses Poisson/neg-bin model', /Poisson|negative-binomial/.test(rebEv.prob_method));
  const ast2 = mk({stat:'assists', label:'Assists', line: 6.5, proj: 8.5,
    vals:[8,9,7,8,9,8,7,9,8,8], avg:{season:8.1,l10:8.1,l5:8.2,l3:8,median:8}});
  ast2.allowed = {rank: 28, n: 30, val: 10, lg: 8}; ast2.ctx.ast_l10 = 3.2;
  ok('v6 assist primary-creator proxy', COW.evaluate(ast2, 'over').gates.some(g => /primary creator/.test(g)));
  const rej = mk(); rej.allowed = {rank: 15, n: 30, val: 22, lg: 22}; const Lr = applySyn([rej, mk()]);
  ok('v6 rejected closest misses carry failed filter + Final%',
    Lr.cow_rejected.length >= 1 && Lr.cow_rejected[0].failed && Lr.cow_rejected[0].final_p != null);
}
/* ---- Dec 26, 2026 Christmas fixes ---- */
{
  const qTop = mk(); qTop.ctx = Object.assign({}, qTop.ctx,
    {top2: [{name: 'Q Star', usg: 30, state: 'questionable'}]});
  ok('gate: over with Q top-usage teammate is WAIT cut',
    COW.evaluate(qTop, 'over').gates.some(g => /WAIT: top-usage teammate/.test(g))
    && !COW.evaluate(qTop, 'over').eligible);
  const qBench = mk(); qBench.ctx = Object.assign({}, qBench.ctx,
    {starter: false, starter_share: 0.2, key_ret: [['Returning Big', 'questionable/returning', 1]]});
  qBench.pm = {proj: 29, l10: 29, low: 24, high: 34, notes: []}; qBench.ctx.pm = qBench.pm;
  ok('gate: bench leg with Q/returning rotation teammate is WAIT cut even at 29 proj min',
    COW.evaluate(qBench, 'over').gates.some(g => /WAIT: rotation teammate/.test(g)));
  const qStable = mk(); qStable.ctx = Object.assign({}, qStable.ctx,
    {starter: true, starter_share: 1, key_ret: [['Returning Wing', 'questionable/returning', 2]]});
  ok('gate: stable starter with Q rotation (non-top2) teammate not WAIT-cut',
    !COW.evaluate(qStable, 'over').gates.some(g => /WAIT:/.test(g)));
  /* no-repeat player: window cards + Best share no pid */
  const props = [];
  for (let i = 0; i < 10; i++) props.push(mk());
  const L3 = applySyn(props);
  const winPids = L3.cow_cards.windows.flatMap(c => c.legs.map(l => l.pid || l.id));
  const byId = {}; L3.props.forEach(q => byId[q.id] = q);
  const winPidSet = new Set(L3.cow_cards.windows.flatMap(c => c.legs.map(l => byId[l.id].pid)));
  const bestPids = L3.cow_cards.best.legs.map(l => byId[l.id].pid);
  ok('no-repeat player: Best uses only players unused on window cards',
    bestPids.every(pid => !winPidSet.has(pid)) && new Set(bestPids).size === bestPids.length);
  const parlayPids = L3.parlays.map(c => c.legs.map(l => byId[l.id].pid));
  const flat = parlayPids.flat();
  ok('no-repeat player: parlays (windows + Best) share no player',
    new Set(flat).size === flat.length);
  /* points confidence cap: gap 22% soft matchup fat edge = B, not A */
  const pts = mk({line: 20.5, proj: 25, vals: [26,25,24,26,25,24,26,25,24,26]});
  pts.allowed = {rank: 28, n: 30, val: 28, lg: 22};
  pts.m.over.odds = 120; pts.m.under.odds = -110; pts.books = [['BookA', 120, -110]];
  const ptsEv = COW.evaluate(pts, 'over');
  ok('points leg capped below A without 25% gap (calibration leak guard)',
    ptsEv.confidence !== 'A');
}
/* ---- Dec 26, 2026 miss fixes (graded Dec 27) ---- */
{
  /* threes never rank 1 / anchor, even when loudest on the board */
  const loud = mkThrees(); loud.m.over.p = 0.72; loud.m.over.edge = 0.12;
  const L4 = applySyn([loud, mk(), mk(), mk()]);
  const picks4 = pickProps(L4);
  ok('Dec26 fix: threes leg never first in picks list',
    picks4.length >= 2 && picks4[0].stat !== 'threes');
  ok('Dec26 fix: threes leg never first leg of Best card or Cow Play',
    (L4.cow_cards.best.legs[0] || {}).label !== '3-Pointers Made'
    && (L4.cow_play.legs[0] || {}).label !== '3-Pointers Made');
  /* return-from-absence / minutes restriction = WAIT cut */
  const ret = mk(); ret.inj_notes = [ret.player + ' returning from fractured hand, minutes restriction'];
  ret.ctx.starter = false; ret.pm = {proj: 22, low: 18, high: 26, notes: []}; ret.ctx.pm = ret.pm;
  ok('Dec26 fix: return-from-absence minutes-restriction leg is WAIT cut',
    COW.evaluate(ret, 'over').gates.some(g => /return-from-absence/.test(g))
    && !COW.evaluate(ret, 'over').eligible);
  const retFull = mk(); retFull.inj_notes = [retFull.player + ' returning from injury'];
  retFull.ctx.starter = true; retFull.ctx.starter_confirmed = true; retFull.pm = {proj: 32, low: 30, high: 34, notes: []}; retFull.ctx.pm = retFull.pm;
  ok('Dec26 fix: confirmed starter 30+ proj min return not WAIT-cut',
    !COW.evaluate(retFull, 'over').gates.some(g => /return-from-absence/.test(g)));
  /* Dec 29 miss fix: second game back ramp + restriction beats starter exception */
  const ret2 = mk(); ret2.inj_notes = [ret2.player + ' second game back, working his way back off the bench'];
  ret2.ctx.starter = false; ret2.pm = {proj: 29, low: 24, high: 32, notes: []}; ret2.ctx.pm = ret2.pm;
  ok('Dec29 fix: second-game-back ramp leg is WAIT cut even at 29 proj min',
    COW.evaluate(ret2, 'over').gates.some(g => /return-from-absence/.test(g))
    && !COW.evaluate(ret2, 'over').eligible);
  const retR = mk(); retR.inj_notes = [retR.player + ' available on a minutes restriction after 14 games out'];
  retR.ctx.starter = true; retR.pm = {proj: 32, low: 28, high: 34, notes: []}; retR.ctx.pm = retR.pm;
  ok('Dec29 fix: stated minutes restriction WAIT-cuts even a starter at 32 proj min',
    COW.evaluate(retR, 'over').gates.some(g => /return-from-absence/.test(g))
    && !COW.evaluate(retR, 'over').eligible);
  /* Dec 30 miss fix: injury-tag-only reserve (Shamet calf) is WAIT */
  const retTag = mk(); retTag.inj_notes = [retTag.player + ' (calf) is available Wednesday'];
  retTag.ctx.starter = false; retTag.pm = {proj: 29.9, low: 24, high: 33, notes: []}; retTag.ctx.pm = retTag.pm;
  ok('Dec30 fix: calf-tagged reserve available is WAIT cut even at 29.9 proj min',
    COW.evaluate(retTag, 'over').gates.some(g => /return-from-absence/.test(g))
    && !COW.evaluate(retTag, 'over').eligible);
  const retTagStarter = mk(); retTagStarter.inj_notes = [retTagStarter.player + ' (ankle) is probable, will play'];
  retTagStarter.ctx.starter = true; retTagStarter.ctx.starter_confirmed = true; retTagStarter.pm = {proj: 32, low: 30, high: 34, notes: []}; retTagStarter.ctx.pm = retTagStarter.pm;
  ok('Dec30 fix: injury-tagged confirmed starter 30+ not WAIT-cut',
    !COW.evaluate(retTagStarter, 'over').gates.some(g => /return-from-absence/.test(g)));
}
/* ---- Parameters v2.2 Dec 27, 2026: rank display + RECHECK boundary ---- */
{
  const soft = mk(); soft.allowed = {rank: 29, n: 30, val: 28, lg: 22};
  ok('v2.2 rank display: internal 29/30 soft shows v2.2 rank 2 (1=most allowed), gate unchanged',
    /v2.2 rank 2 of 30/.test(COW.evaluate(soft, 'over').matchup.text));
  const elite = mk(); elite.allowed = {rank: 2, n: 30, val: 10, lg: 22};
  ok('v2.2 elite cut: internal 2/30 shows v2.2 rank 29 stingiest, still mechanical cut',
    COW.evaluate(elite, 'over').gates.some(g => /elite positional defense.*v2.2 rank 29/.test(g)));
}
/* ---- Parameters v2.3 Dec 27, 2026 ---- */
{
  const cf = mk(); cf.m.over.odds = -110; cf.books = [['BookA', -110, -110]];
  ok('v2.3 coin-flip strict gate Final<60 + flag',
    COW.evaluate(cf, 'over').gates.some(g => /coin-flip/.test(g))
    && COW.evaluate(cf, 'over').v23.coin_flip === true);
  const combo = mk({stat: 'pra', label: 'Pts+Reb+Ast', line: 30.5, proj: 33,
    vals: [32,31,34,33,35,32,31,34,33,32], avg: {season: 32.7, l10: 32.7, l5: 32.4, l3: 33, median: 32.5}});
  combo.m.over.odds = -100; combo.books = [['BookA', -100, -110]];
  ok('v2.3 3-4: combo surcharge strict gate, best-eligible flagged penalty',
    COW.evaluate(combo, 'over').gates.some(g => /combo surcharge/.test(g))
    && COW.evaluate(combo, 'over').v23.flags.some(f => /combo surcharge missed/.test(f))
    && COW.evaluate(combo, 'over').v23.penalty > 0);
  const loud = mk({stat: 'points', label: 'Points', line: 20.5, proj: 28,
    vals: [27,28,26,29,27,28,26,27,28,27], avg: {season: 27.3, l10: 27.3, l5: 27.2, l3: 27.3, median: 27}});
  loud.m.over.odds = 130; loud.books = [['BookA', 130, -150]];
  const loudEv = COW.evaluate(loud, 'over');
  ok('v2.3 edge>8% re-verify flag, never grade A', loudEv.edge > 0.08 && loudEv.v23.reverify && loudEv.confidence !== 'A');
  const th = mkThrees(); th.m.over.odds = -140; th.books = [['BookA', -140, 120]];
  const thEv = COW.evaluate(th, 'over');
  ok('v2.3 threes -140 weakest flag + grade C', thEv.confidence === 'C' && thEv.v23.flags.some(f => /weakest/.test(f)));
  function bestLeg() {
    const q = mk({stat: 'points', label: 'Points', line: 20.5, proj: 23.5,
      vals: [22,23,21,24,22,21,18,19,17,20], avg: {season: 20.7, l10: 20.7, l5: 19, l3: 18.7, median: 21}});
    q.allowed = {rank: 18, n: 30, val: 24, lg: 22}; /* v2.3 rank 13 flagged */
    q.ctx.starter = false; q.ctx.starter_share = 0.5;
    q.pm = {proj: 25, l10: 25, low: 23, high: 27, notes: []}; q.ctx.pm = q.pm;
    q.m.over.odds = -100; q.books = [['BookA', -100, -110]];
    return q;
  }
  const bEv = COW.evaluate(bestLeg(), 'over');
  ok('v2.3 best-available loosened: 6/10+median, rank13, bench25 flagged, strict-ineligible',
    bEv.v23.best_eligible === true && bEv.eligible === false && bEv.v23.flags.length >= 2);
  const fake = (id, odds, score) => ({id: id, pid: id, player: id, game: id, team: 'T-' + id, stat: 'points',
    label: 'Points', side: 'over', line: 20.5, m: {over: {odds: odds}},
    cow: {score: score, gates: [], mechanical: [], fails: [], matchup: {pts: 0}}});
  const picked = COW.pickLegs([fake('a', -110, 90), fake('b', -115, 89), fake('c', -100, 88), fake('d', -125, 87), fake('e', -100, 86)], {max: 4});
  ok('v2.3 pickLegs coin-flip max1 and never weakest/last slot',
    picked.filter(p => COW.isCoinFlip(p.m.over.odds)).length === 1
    && !COW.isCoinFlip(picked[picked.length - 1].m.over.odds));
  const Lba = applySyn(Array.from({length: 8}, () => bestLeg()));
  ok('v2.3 best-available card built with stake guidance <=1/4 single',
    Lba.cow_cards.best_available.legs.length >= 1
    && /1\/4/.test(Lba.cow_cards.best_available.stake_guidance || ''));
  /* 3-4 amendment: best fills 4 even when legs are coin-flips/combos;
     caps are penalties there, hard cuts/no-repeat/threes still bind. */
  const coinPool = [fake('cf1', -110, 90), fake('cf2', -115, 89), fake('cf3', -108, 88), fake('cf4', -112, 87)];
  coinPool.forEach(q => { q.cow.v23 = {flags: ['coin-flip price: ranking/stake penalty'], coin_flip: true, combo: false, penalty: 5}; });
  const baPicked = COW.pickLegs(coinPool, {max: 4, best: true});
  ok('v2.3 3-4: best-available fills 4 coin-flip legs, caps relaxed to flags',
    baPicked.length === 4 && baPicked.filter(q => COW.isCoinFlip(q.m.over.odds)).length === 4);
  ok('v2.3 3-4: strict pickLegs still caps coin-flip max1 never weakest',
    picked.filter(q => COW.isCoinFlip(q.m.over.odds)).length === 1);
}
/* Dec 28, 2026 miss-fix: wrong position bucket = wrong DvP = cut. */
{
  const w = mk({player: 'Derrick White', pos: 'SG'});
  const wEv = COW.evaluate(w, 'over');
  ok('Dec 28: White listed SG vs actual PG role is a mechanical cut, not best/fill eligible',
    wEv.gates.some(g => /position bucket unverified/.test(g)) && !wEv.eligible
    && !wEv.v23.best_eligible && !wEv.v23.fill_eligible);
  const w2 = mk({player: 'Derrick White', pos: 'PG'});
  ok('Dec 28: White at actual PG bucket is not position-cut',
    !COW.evaluate(w2, 'over').gates.some(g => /position bucket/.test(g)));
  const tt = mk({player: 'Jayson Tatum', pos: 'PF'});
  ok('Dec 28: Tatum listed PF vs actual SF role is a mechanical cut',
    COW.evaluate(tt, 'over').gates.some(g => /position bucket unverified/.test(g)));
}
/* Dec 29, 2026 regression (Alejandro: 'only showing unders'): no under in
   any recommended surface, and no prop's displayed side is ever under. */
for (const lg of Object.keys(D.lg)) {
  const L = D.lg[lg], byId = {}; L.props.forEach(p => byId[p.id] = p);
  const cards = [...(L.cow_cards.windows || []), ...(L.cow_cards.per_game || []),
    L.cow_cards.best, L.cow_cards.best_available].filter(Boolean);
  const surfaces = [...L.picks.map(id => byId[id]),
    ...(L.cow_watch || []).map(w => byId[w.id]),
    ...(L.cow_rejected || []).map(r => byId[r.id]),
    ...cards.flatMap(c => (c.legs || []).map(l => byId[l.id] || l)),
    ...((L.cow_play && L.cow_play.legs) || []).map(l => byId[l.id] || l)];
  ok(lg + ': Dec29 no under in picks/cards/play/best-available/watch/rejected',
    surfaces.every(p => p && p.side === 'over'));
  ok(lg + ': Dec29 every board prop displayed side is over (unders never shown)',
    L.props.every(p => p.side === 'over'));
}
/* ---- Jan 1, 2027 overhaul regressions (Alejandro: matchup/usage/
   injuries priority, form secondary; app BA carried banned Derrick
   White + first-game-back Tari Eason that night) ---- */
{
  /* White ban: injected at a great line, cannot enter any surface. */
  const white = mk({player: 'Derrick White', stat: 'rebounds', label: 'Rebounds',
    line: 4.5, proj: 6.5, vals: [6,5,7,6,5,6,7,5,6,6],
    avg: {season: 5.8, l10: 5.9, l5: 6, l3: 6, median: 6}});
  white.allowed = {rank: 28, n: 30, val: 8, lg: 6};
  const others = [mk(), mk(), mk(), mk(), mk(), mk()];
  const L = applySyn([white, ...others]);
  const surfaces = [...pickProps(L), ...(L.cow_watch || []).map(w => L.props.find(p => p.id === w.id)),
    ...[...(L.cow_cards.windows || []), L.cow_cards.best, L.cow_cards.best_available]
      .filter(Boolean).flatMap(c => c.legs || [])];
  ok('Jan1 White ban: gated, not best/fill eligible, on no surface',
    white.cow.gates.includes('banned player') && !white.cow.v23.best_eligible
    && !white.cow.v23.fill_eligible && !surfaces.some(x => x && x.player === 'Derrick White'));
  for (const nm of ['Devin Booker','Kyle Kuzma','Onyeka Okongwu','Noah Clowney',
      'Stephon Castle','Charles Bassey','Toumani Camara','Ayo Dosunmu','Derrick White']) {
    const b = mk({player: nm}); const ev = COW.evaluate(b, 'over');
    ok('Jan1 ban hard-enforced: ' + nm, ev.gates.includes('banned player')
      && !ev.v23.best_eligible && !ev.v23.fill_eligible && !ev.eligible);
  }
  /* Eason return: bench, available after missing two, minutes-managed. */
  const eason = mk({player: 'Tari Eason', stat: 'points', label: 'Points', line: 9.5, proj: 12,
    vals: [12,11,13,10,12,11,13,12,10,11], avg: {season: 11.5, l10: 11.5, l5: 11.6, l3: 11, median: 11.5}});
  eason.ctx.starter = false; eason.ctx.starter_share = 0.2;
  eason.pm = {proj: 24, l10: 24, low: 18, high: 28, notes: []}; eason.ctx.pm = eason.pm;
  eason.status = {s: 'Available', note: 'Eason (ankle) is available after missing the last two games; minutes will be managed.'};
  const eEv = COW.evaluate(eason, 'over');
  ok('Jan1 Eason return/minutes-managed: WAIT cut, not best/fill eligible',
    eEv.gates.some(g => /WAIT:/.test(g)) && !eEv.v23.best_eligible && !eEv.v23.fill_eligible);
  const eason2 = mk({player: 'Return Guy', stat: 'points', label: 'Points'});
  eason2.ctx.games_back = 2; eason2.ctx.missed_games = 5;
  ok('Jan1 structured second-game-back is WAIT',
    COW.evaluate(eason2, 'over').gates.some(g => /WAIT:/.test(g)));
  /* Form-only into elite matchup: 10/10 hot form still cut. */
  const hot = mk({stat: 'points', label: 'Points', line: 15.5, proj: 22,
    vals: [24,25,23,26,24,25,23,24,26,25], avg: {season: 24.5, l10: 24.5, l5: 24.6, l3: 25, median: 24.5}});
  hot.allowed = {rank: 2, n: 30, val: 18, lg: 24};
  const hotEv = COW.evaluate(hot, 'over');
  ok('Jan1 hot L10 into elite DvP: mechanical cut, form cannot carry',
    hotEv.gates.some(g => /elite positional/.test(g)) && !hotEv.v23.fill_eligible
    && hotEv.priority_parts.matchup < 3 && hotEv.priority_parts.form <= 15);
  /* Low-minutes hot form: bench 20 proj min cannot fill BA. */
  const lowMin = mk({stat: 'points', label: 'Points', line: 10.5, proj: 14,
    vals: [15,16,14,15,16,14,15,16,14,15], avg: {season: 15, l10: 15, l5: 15, l3: 15, median: 15}});
  lowMin.ctx.starter = false; lowMin.ctx.starter_share = 0.1;
  lowMin.pm = {proj: 20, l10: 20, low: 16, high: 24, notes: []}; lowMin.ctx.pm = lowMin.pm;
  lowMin.allowed = {rank: 27, n: 30, val: 26, lg: 22};
  const lmEv = COW.evaluate(lowMin, 'over');
  ok('Jan1 low-minutes hot form: minutes cut, not fill eligible',
    lmEv.gates.some(g => /minutes risk/.test(g)) && !lmEv.v23.fill_eligible
    && lmEv.priority_parts.role < 10);
  /* Priority ordering: soft matchup + starter usage beats hotter form
     into a neutral matchup at equal line. */
  const softRole = mk({stat: 'points', label: 'Points', line: 20.5, proj: 23,
    vals: [22,21,23,20,22,21,23,22,20,21], avg: {season: 21.5, l10: 21.5, l5: 21.6, l3: 21, median: 21.5}});
  softRole.allowed = {rank: 28, n: 30, val: 27, lg: 22}; softRole.ctx.usg = 28;
  const hotNeutral = mk({stat: 'points', label: 'Points', line: 20.5, proj: 24,
    vals: [26,25,27,24,26,25,27,26,24,25], avg: {season: 25.5, l10: 25.5, l5: 25.4, l3: 25, median: 25.5}});
  hotNeutral.allowed = {rank: 15, n: 30, val: 22, lg: 22}; hotNeutral.ctx.usg = 16;
  hotNeutral.ctx.starter = false; hotNeutral.pm = {proj: 26, l10: 26, low: 23, high: 29, notes: []};
  hotNeutral.ctx.pm = hotNeutral.pm;
  ok('Jan1 priority: matchup+role outweigh hotter form',
    COW.evaluate(softRole, 'over').priority > COW.evaluate(hotNeutral, 'over').priority);
  /* Same stat-pool teammates never share a card. */
  const a1 = mk({stat: 'assists', label: 'Assists'}); a1.team = 'POOL';
  const a2 = mk({stat: 'pa', label: 'Pts+Ast'}); a2.team = 'POOL';
  const a3 = mk({}); const a4 = mk({});
  const poolL = applySyn([a1, a2, a3, a4]);
  const baLegs = (poolL.cow_cards.best_available.legs || []).map(l => l.player);
  ok('Jan1 stat-pool: same-team assists + pts+ast never paired',
    !(baLegs.includes(a1.player) && baLegs.includes(a2.player)));
  /* Fill tightening: matchup rank 23 / form-dead legs cannot fill. */
  const rank23 = mk({stat: 'points', label: 'Points', line: 15.5, proj: 17,
    vals: [17,16,18,15,17,16,18,17,15,16], avg: {season: 16.5, l10: 16.5, l5: 16.4, l3: 16, median: 16.5}});
  rank23.allowed = {rank: 8, n: 30, val: 20, lg: 22}; /* display rank 23 */
  ok('Jan1 fill: matchup rank 23 cannot fill Best Available',
    !COW.evaluate(rank23, 'over').v23.fill_eligible);
  const formDead = mk({stat: 'points', label: 'Points', line: 20.5, proj: 21,
    vals: [25,24,26,15,14,13,12,11,10,9], avg: {season: 15.9, l10: 15.9, l5: 11.8, l3: 10, median: 14.5}});
  formDead.allowed = {rank: 26, n: 30, val: 26, lg: 22};
  ok('Jan1 fill: L5 median far under line cannot fill',
    !COW.evaluate(formDead, 'over').v23.fill_eligible);
  /* Questionable in note text blocks even with a clean status code. */
  const qNote = mk({}); qNote.status = {s: 'Day-To-Day', note: 'X (knee) is questionable for Saturday.'};
  ok('Jan1 questionable note text is a hard block',
    COW.evaluate(qNote, 'over').v23.fill_eligible === false
    && COW.evaluate(qNote, 'over').v23.best_eligible === false);
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
