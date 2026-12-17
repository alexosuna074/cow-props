/* Muse sync: the Muse Space board is the single source of truth for NBA.
   muse-board.js carries that exact snapshot (same props, projections, gates,
   lines, timestamps). When its slate matches the pipeline slate, it replaces
   the pipeline's NBA board before cow-engine judges it, so the website shows
   the same picks, Cow's Play and cards as the Muse version. A stale or
   mismatched snapshot is ignored and the pipeline board stands, labeled by
   its own timestamp. NFL/UCL/Ask Cow data stay from the pipeline. */
(function () {
  'use strict';
  var B = window.MUSE_BOARD, D = window.PROP_DATA;
  if (!B || !D || !D.lg || !D.lg.nba || !B.props || !B.props.length) return;
  var slate = D.meta && D.meta.nba_slate_date;
  if (slate && B.slateDate && String(slate).slice(0, 10) !== B.slateDate) return;
  var L = D.lg.nba;
  /* Normalize Muse props to the fields web views read (derived, not invented:
     passes/fails counted from the Muse chips themselves). */
  /* History (h2h/similar) is pipeline-built from the 5-year dataset; carry
     it onto Muse props by player+stat+opponent so the panel survives sync. */
  var hist = {};
  (L.props || []).forEach(function (p) {
    if (p.h2h && p.h2h.games) hist[p.pid + '|' + p.stat + '|' + p.opp] = p;
  });
  /* Standalone history file (5-year dataset) fills gaps when the pipeline
     data.js predates the history build. */
  var CH = window.COW_HISTORY || {};
  Object.keys(CH).forEach(function (k) { if (!hist[k]) hist[k] = CH[k]; });
  B.props.forEach(function (p) {
    p.dates = p.dates || [];
    var hp = hist[p.pid + '|' + p.stat + '|' + p.opp];
    if (hp) { p.h2h = hp.h2h; p.similar = hp.similar; p.ctx = p.ctx || {}; var coh = (hp.ctx && hp.ctx.cohort) || hp.cohort; if (coh) p.ctx.cohort = coh; }
    if (!p.h2h) p.h2h = {vals: []};
    /* Median from his actual game values (Muse snapshot omits it -> dash). */
    p.avg = p.avg || {};
    if (p.avg.median == null && p.vals && p.vals.length) {
      var sv = p.vals.slice().sort(function (a, b) { return a - b; });
      p.avg.median = sv.length % 2 ? sv[(sv.length - 1) / 2]
        : (sv[sv.length / 2 - 1] + sv[sv.length / 2]) / 2;
    }
    if (!p.ladder) p.ladder = [];
    p.q = !!p.q;
    p.ctx = p.ctx || {};
    if (!p.ctx.pm && p.pm) p.ctx.pm = p.pm;
    if (p.ctx.starter_share == null && p.starting != null) p.ctx.starter_share = p.starting ? 1 : 0;
    /* Starter overrides (Alejandro Dec 16, 2026: "Cameron Johnson is not
       bench"). Mirrors STARTER_OVERRIDES in scripts/props_ctx.py so a
       stale Muse snapshot cannot keep showing him as bench/rotation;
       the pipeline board build applies the same override at the source. */
    var STARTER_OVERRIDES = {'cameron johnson': true};
    var _sk = String(p.player || '').trim().toLowerCase();
    if (_sk in STARTER_OVERRIDES) {
      p.ctx.starter_share_hist = p.ctx.starter_share;
      p.ctx.starter = STARTER_OVERRIDES[_sk];
      p.ctx.starter_share = p.ctx.starter ? 1 : 0;
      p.ctx.starter_override = true;
      p.starting = p.ctx.starter;
    }
    ['over', 'under'].forEach(function (side) {
      var m = p.m && p.m[side]; if (!m) return;
      var chips = (m.F || []).concat(m.H || []);
      if (m.passes == null) m.passes = chips.filter(function (c) { return c.pass === true; }).length;
      if (!m.fails) m.fails = chips.filter(function (c) { return c.pass === false; })
        .map(function (c) { return c.id; });
      if (m.warns == null) m.warns = chips.filter(function (c) { return c.warn; }).length;
      if (m.gap == null && p.line) m.gap = side === 'over' ? (p.proj - p.line) / p.line : (p.line - p.proj) / p.line;
      if (!m.margin) {
        var v = (p.vals || []).slice(-10);
        var hits = v.filter(function (x) { return side === 'over' ? x > p.line : x < p.line; });
        m.margin = {hits: hits.length, n: v.length,
          abs: hits.length ? Math.round(hits.reduce(function (a, x) {
            return a + Math.abs(x - p.line); }, 0) / hits.length * 10) / 10 : 0};
      }
      if (!m.trigger) m.trigger = {playable: null, passes_now: null,
        note: 'trigger computed by Cow engine on this board'};
    });
    if (p.pm && !p.pm.notes) p.pm.notes = [];
  });
  L.props = B.props;
  if (B.games && B.games.length) L.games = B.games;
  if (B.injuries) L.injuries = B.injuries;
  if (B.pos_grid) L.pos_grid = B.pos_grid;
  if (B.scope) L.scope = B.scope;
  D.meta = D.meta || {};
  D.meta.muse_sync = {generatedAt: B.generatedAt, slateDate: B.slateDate,
    note: 'NBA board is the Muse Space snapshot, synced verbatim'};
  /* Honest as-of: the board the visitor sees is the Muse pull time (ET). */
  var d = new Date(B.generatedAt);
  if (!isNaN(d)) {
    var et = new Date(d.toLocaleString('en-US', {timeZone: 'America/New_York'}));
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    D.meta.generated = et.getFullYear() + '-' + pad(et.getMonth() + 1) + '-' + pad(et.getDate()) +
      'T' + pad(et.getHours()) + ':' + pad(et.getMinutes()) + '-05:00';
    D.meta.nba_odds_snapshot = B.generatedAt;
  }
})();
