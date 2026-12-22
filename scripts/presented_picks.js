/* Presented picks: every leg the app shows as a pick — headline picks,
   Cow's Play, and every Cow's Cards / parlay card leg — deduped by id.
   The pipeline runs this (node) on the board it just built so those legs
   are logged as is_pick=1 and graded in Record, not just headline picks.
   Dec 16, 2026: Alejandro pulled a 4/4 card the record never counted
   because only headline picks were logged. Never again.
   Usage: node presented_picks.js <board.json>   (board = {lg:{<lg>:{props,games}}})
   Prints JSON: [{id, side, source}] */
'use strict';
const fs = require('fs');
const path = require('path');
const COW = require(path.join(__dirname, '..', 'cow-engine.js'));

const board = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
COW.apply(board);
const out = new Map();
function add(legs, source) {
  (legs || []).forEach(p => {
    if (!p || !p.id) return;
    /* side/score AFTER COW.apply: the presented side may be flipped from
       the pipeline's chosen side; logging must use the presented values
       (Dec 19, 2026: flipped picks were dropped from the record). */
    if (!out.has(p.id)) out.set(p.id, { id: p.id, side: p.side, score: p.score, source,
      /* bet-log fields (Dec 22 standing prompt): DATE/MATCH/MARKET/ODDS/FINAL%/EDGE */
      date: (p.start || '').slice(0, 10), match: (p.team || '') + ' vs ' + (p.opp || ''),
      market: (p.side || '') + ' ' + p.line + ' ' + (p.label || ''),
      odds: p.m && p.m[p.side] ? p.m[p.side].odds : null,
      final_p: p.cow ? p.cow.final_p : null, model_p: p.cow ? p.cow.model_p : null,
      market_p: p.cow ? p.cow.market_p : null, edge: p.cow ? p.cow.edge : null,
      confidence: p.cow ? p.cow.confidence : null });
  });
}
Object.values(board.lg || {}).forEach(L => {
  const byId = {};
  (L.props || []).forEach(p => { byId[p.id] = p; });
  add((L.picks || []).map(id => byId[id]), 'picks');
  if (L.cow_play) add(L.cow_play.legs, 'cow_play');
  const c = L.cow_cards || {};
  if (c.best) add(c.best.legs, 'card_best');
  (c.windows || []).forEach(card => add(card.legs, 'card_window'));
  (c.per_game || []).forEach(card => add(card.legs, 'card_game'));
  (L.parlays || []).forEach(card => add(card.legs, 'parlay_card'));
});
console.log(JSON.stringify([...out.values()]));
