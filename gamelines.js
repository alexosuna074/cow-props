/* Cow Props — spread + over/under filter.
   Per game: which is better, the spread side or the total side, with a
   reason, lean strength and a play/drop trigger. Main lines only, real
   posted prices from game_lines; when the bundle has no pace/rating
   projection for a game (NFL today) the lean is price-shopping only and
   says so — no invented projection. */
const GL_SD = {nba: {margin: 12, total: 18}, nfl: {margin: 13.5, total: 13}};
const glPhi = z => 0.5 * (1 + Math.tanh(z * 0.7978845608 / Math.SQRT2 * 1.702 / 1.702)); // approx normal CDF via tanh
function glBestPrice(g, key, line) {
  let best = null;
  for (const [book, x] of Object.entries(g.books || {})) {
    const v = x && x[key];
    if (Array.isArray(v) && v[0] === line && (best == null || v[1] > best.odds)) best = {odds: v[1], book};
  }
  return best;
}
function glSide(g, lg, kind) {
  // returns {kind, pick, line, odds, book, edgePts, p, strength, trigger, why} or null
  const pr = g.proj || null, sd = GL_SD[lg] || GL_SD.nba;
  if (kind === 'spread') {
    if (g.spread_home == null) return null;
    const homeEdge = pr ? pr.margin_home + g.spread_home : null; // >0: home covers by this many vs the number
    const home = homeEdge == null ? null : homeEdge >= 0;
    const team = home == null ? null : (home ? g.home : g.away);
    const line = home == null ? null : (home ? g.spread_home : -g.spread_home);
    const price = home == null ? null : glBestPrice(g, home ? 'spread_home' : 'spread_away', line);
    const edge = homeEdge == null ? null : Math.abs(homeEdge) * 0.5; // shrink halfway to the market: the projection is simple, the market is not
    return {kind, team, line, odds: price && price.odds, book: price && price.book, edgePts: edge,
      p: edge == null ? null : 0.5 + 0.5 * (glPhi(edge / sd.margin) - 0.5),
      label: team ? `${team} ${line > 0 ? '+' : ''}${line}` : 'Spread'};
  }
  if (g.total == null) return null;
  const overEdge = pr ? pr.total - g.total : null;
  const over = overEdge == null ? null : overEdge >= 0;
  const price = over == null ? null : glBestPrice(g, over ? 'total_over' : 'total_under', g.total);
  const edge = overEdge == null ? null : Math.abs(overEdge) * 0.5;
  return {kind, team: over == null ? null : (over ? 'Over' : 'Under'), line: g.total,
    odds: price && price.odds, book: price && price.book, edgePts: edge,
    p: edge == null ? null : 0.5 + 0.5 * (glPhi(edge / sd.total) - 0.5),
    label: over == null ? 'Total' : `${over ? 'Over' : 'Under'} ${g.total}`};
}
function glStrength(edgePts, lg, kind) {
  if (edgePts == null) return 'pass';
  const strong = lg === 'nba' ? (kind === 'spread' ? 3.5 : 5) : 2.5;
  const lean = lg === 'nba' ? (kind === 'spread' ? 1.5 : 2.5) : 1.2;
  return edgePts >= strong ? 'strong' : edgePts >= lean ? 'lean2' : 'pass';
}
function glTrigger(s, lg) {
  if (!s || s.edgePts == null) return 'No projection in this bundle — price-shop only, no trigger.';
  const keep = lg === 'nba' ? (s.kind === 'spread' ? 1.5 : 2.5) : 1.2; // edge pts that must remain
  const room = Math.max(0, Math.floor((s.edgePts - keep) * 2) / 2);
  if (s.kind === 'total') {
    const worst = s.team === 'Over' ? s.line + room : s.line - room;
    return `Play ${s.team} ${s.line} or better; drop if it moves past ${worst}.`;
  }
  const worst = s.line - room; // spread line moving against you = fewer points in hand
  return `Play ${s.label} or better; drop worse than ${s.team} ${worst > 0 ? '+' : ''}${worst}.`;
}
function glWhy(g, lg, s, injuries) {
  const pr = g.proj || null, out = [];
  if (pr) {
    out.push(s.kind === 'spread'
      ? `Pace/rating projection ${g.away} ${pr.away_pts}–${pr.home_pts} ${g.home} (margin ${pr.margin_home > 0 ? '+' : ''}${pr.margin_home} home) vs the posted ${g.home} ${g.spread_home > 0 ? '+' : ''}${g.spread_home}: ${(s.edgePts * 2).toFixed(1)} pts of room before shrinking halfway to the market.`
      : `Projected total ${pr.total} at pace ${pr.pace} vs posted ${g.total}: ${(s.edgePts * 2).toFixed(1)} pts of room before shrinking halfway to the market.`);
  } else {
    out.push('No pace/rating projection in this bundle for this league, so this is a price lean only, not a model edge.');
  }
  const outs = ['away', 'home'].flatMap(side => ((injuries || {})[g[side]] || []).filter(e => e.out).slice(0, 3).map(e => `${g[side]} ${e.name}`));
  if (outs.length) out.push(`Out: ${outs.join(', ')}.`);
  if (s.odds != null) out.push(`Best posted price at the main line: ${s.odds > 0 ? '+' : ''}${s.odds} (${s.book}).`);
  return out.join(' ');
}
function glMoneyline(g, lg) {
  /* Value moneyline only: model chance from margin projection, edge vs
     implied, and never a -250-or-worse price (Alejandro rejected ~-300
     Celtics ML as too low value Dec 14). No projection = no ML claim. */
  const pr = g.proj || null; if (!pr || g.ml_home == null || g.ml_away == null) return null;
  const sd = (GL_SD[lg] || GL_SD.nba).margin;
  const pHome = glPhi(pr.margin_home / sd);
  const imp = o => o > 0 ? 100 / (o + 100) : -o / (-o + 100);
  const sides = [{team: g.home, odds: g.ml_home, p: pHome}, {team: g.away, odds: g.ml_away, p: 1 - pHome}]
    .map(x => ({...x, edge: x.p - imp(x.odds)}));
  const best = sides.sort((a, b) => b.edge - a.edge)[0];
  if (best.odds <= -250 || best.edge < 0.03) return {kind: 'moneyline', team: best.team, odds: best.odds,
    p: best.p, edgePts: null, strength: 'pass', label: best.team + ' ML',
    trigger: 'Pass: ' + (best.odds <= -250 ? 'price too short for value' : 'edge under 3 pts') + '.',
    why: 'Model ' + Math.round(best.p * 100) + '% vs implied ' + Math.round(imp(best.odds) * 100) + '%. Moneylines need a value price, not just the likely winner.'};
  return {kind: 'moneyline', team: best.team, odds: best.odds, p: best.p, edgePts: best.edge * 100,
    strength: best.edge >= 0.06 ? 'strong' : 'lean2', label: best.team + ' ML',
    trigger: 'Play ' + best.team + ' ML at ' + (best.odds > 0 ? '+' : '') + best.odds + ' or better; drop if it steams past value.',
    why: 'Value moneyline: model ' + Math.round(best.p * 100) + '% vs implied ' + Math.round(imp(best.odds) * 100) + '% (+' + Math.round(best.edge * 100) + ' pts), price not juiced past -250.'};
}
function glGame(g, lg, injuries) {
  const spread = glSide(g, lg, 'spread'), total = glSide(g, lg, 'total'), ml = glMoneyline(g, lg);
  [spread, total].forEach(s => { if (s) { s.strength = glStrength(s.edgePts, lg, s.kind); s.trigger = glTrigger(s, lg); s.why = glWhy(g, lg, s, injuries); } });
  const ranked = [spread, total, ml].filter(Boolean).sort((a, b) =>
    ((b.p ?? 0.5) - (a.p ?? 0.5)) || ((b.edgePts ?? 0) - (a.edgePts ?? 0)));
  return {g, spread, total, moneyline: ml, best: ranked.find(x => x.strength !== 'pass') || ranked[0] || null};
}
function glBoard(lg, league) {
  return (league.game_lines || []).filter(g => !g.start || Date.parse(g.start) > Date.now()).map(g => glGame(g, lg, league.injuries));
}
function glBestOfNight(board) {
  const all = board.flatMap(x => [x.spread, x.total, x.moneyline].filter(Boolean).map(s => ({...s, game: x.g})));
  const playable = all.filter(s => s.strength !== 'pass');
  return (playable.length ? playable : all).sort((a, b) => (b.p ?? 0.5) - (a.p ?? 0.5))[0] || null;
}
if (typeof module !== 'undefined') module.exports = {glSide, glStrength, glTrigger, glGame, glBoard, glBestOfNight};
if (typeof window !== 'undefined') Object.assign(window, {glSide, glStrength, glTrigger, glGame, glBoard, glBestOfNight});
