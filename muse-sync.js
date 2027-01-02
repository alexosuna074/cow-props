/* Muse sync: the Muse Space board is the single source of truth for NBA.
   muse-board.js carries that exact snapshot (same props, projections, gates,
   lines, timestamps). When its slate matches the pipeline slate, it replaces
   the pipeline's NBA board before cow-engine judges it, so the website shows
   the same picks, Cow's Play and cards as the Muse version. A stale or
   mismatched snapshot is ignored and the pipeline board stands, labeled by
   its own timestamp. NFL/UCL/Ask Cow data stay from the pipeline.
   Freshness guard (Dec 18, 2026): slate match alone is NOT enough. That
   afternoon the workflow pulled fresh 1:43 PM ET lines into data.js, but a
   10:24 AM ET Muse snapshot (same slate) replaced them and restamped the
   footer to 10:24, so a successful refresh looked like nothing moved.
   If the pipeline odds snapshot is more than 30 minutes newer than the
   Muse snapshot, the Muse sync has missed cycles: ignore it and let the
   fresher pipeline board stand with its own honest timestamp. When the
   Muse sync is current again (within 30 min), it takes over as before. */
(function () {
  'use strict';
  var B = window.MUSE_BOARD, D = window.PROP_DATA;
  if (!B || !D || !D.lg || !D.lg.nba || !B.props || !B.props.length) return;
  var slate = D.meta && D.meta.nba_slate_date;
  /* Dec 29 fix: pipeline data.js froze on the Dec 26 slate while the Muse
     board rolled to Dec 30, and the old exact-slate guard rejected the fresh
     board, so the site showed a 3-day-old board (picks empty -> watch list
     front, unders included). A NEWER Muse slate now wins over a stale
     pipeline; only an older Muse slate is ignored. */
  if (slate && B.slateDate && B.slateDate < String(slate).slice(0, 10)) return;
  var museTs = Date.parse(B.generatedAt || '');
  var pipeTs = Date.parse((D.meta && (D.meta.nba_odds_snapshot || D.meta.generated)) || '');
  if (!isNaN(museTs) && !isNaN(pipeTs) && pipeTs - museTs > 30 * 60000) {
    D.meta.muse_sync_stale_ignored = {generatedAt: B.generatedAt,
      slateDate: B.slateDate,
      note: 'Muse snapshot ignored: pipeline lines are fresher; showing pipeline board'};
    return;
  }
  var L = D.lg.nba;
  /* Normalize Muse props to the fields web views read (derived, not invented:
     passes/fails counted from the Muse chips themselves). */
  /* History (h2h/similar) is pipeline-built from the 5-year dataset; carry
     it onto Muse props by player+stat+opponent so the panel survives sync. */
  var hist = {}, pipeCtx = {};
  (L.props || []).forEach(function (p) {
    if (p.h2h && p.h2h.games) hist[p.pid + '|' + p.stat + '|' + p.opp] = p;
    /* Jan 1, 2027: the Muse snapshot strips usage/top-2/role fields the
       pipeline computes, so the website engine ranked without usage or
       teammate-status context. Carry them over by player+stat. */
    if (p.ctx && (p.ctx.usg != null || p.ctx.top2)) pipeCtx[p.pid + '|' + p.stat] = p.ctx;
  });
  /* Standalone history file (5-year dataset) fills gaps when the pipeline
     data.js predates the history build. */
  var CH = window.COW_HISTORY || {};
  Object.keys(CH).forEach(function (k) { if (!hist[k]) hist[k] = CH[k]; });
  /* Roster/role override registry -- mirror of scripts/props_ctx.py
     (TEAM/POSITION/STARTER_OVERRIDES + OVERRIDE_META; keep in sync).
     Keys are norm() form (Jr/Sr stripped). Internal team codes
     (NY/NO/WSH, not NYK/NOP/WAS). Expires 2027-02-11 (trade deadline):
     after that entries are ignored until re-verified. Sources: Dec 16
     DEN/LAC trade (Gordon+Nnaji->LAC; Rui/Derrick Jones Jr./Kris Dunn
     ->DEN, trade-pending Dec 17), muse-board.js/data.js Dec 16-18 +
     memory roster list Dec 18, Alejandro Dec 16 role corrections
     (Harden SG, Collins C, Cameron Johnson DEN starter not bench).
     A team override is APPLIED only when the new team is in tonight's
     game (then team/opp/home flip before DvP/history); trade-pending
     (e.g. Rui still LAC on the Dec 16 board, override DEN) is
     annotated pending and team/opp are left uncorrupted.
     Donovan Mitchell has NO override: Alejandro corrected Dec 18, 2026
     1:27 AM ET he is not going to Miami; board lists CLE. */
  var OVERRIDE_EXPIRES = '2027-02-11';
  var TEAM_OVERRIDES = {
    'aaron gordon': 'LAC', 'zeke nnaji': 'LAC', 'rui hachimura': 'DEN',
    'derrick jones': 'DEN', 'kris dunn': 'DEN', 'zaccharie risacher': 'DAL',
    'julius randle': 'BKN', 'naz reid': 'CHA', 'tyler herro': 'MIL',
    'bobby portis': 'MIA', 'mikal bridges': 'NY', 'michael porter': 'NO',
    'bones hyland': 'MIN', 'lamelo ball': 'MIN', 'anthony davis': 'WSH',
    'caleb martin': 'DAL', 'james harden': 'CLE',
    'ja morant': 'POR', 'demar derozan': 'DEN', 'cameron johnson': 'DEN',
    'lebron james': 'PHI', 'jaylen brown': 'PHI', 'dean wade': 'PHI',
    'kelly oubre': 'IND', 'ivica zubac': 'IND'
  };
  var POSITION_OVERRIDES = {'james harden': 'SG', 'john collins': 'C'};
  var STARTER_OVERRIDES = {'cameron johnson': true};
  var _etToday = new Date().toLocaleDateString('en-CA', {timeZone: 'America/New_York'});
  var _ovrActive = _etToday <= OVERRIDE_EXPIRES;
  var _norm = function (n) {
    return String(n || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z ]/g, '')
      .replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
  };
  var _gamesById = {};
  (B.games || L.games || []).forEach(function (g) { _gamesById[g.id] = g; });
  B.props.forEach(function (p) {
    p.dates = p.dates || [];
    p.ctx = p.ctx || {};
    if (_ovrActive) {
      var _k = _norm(p.player), _g = _gamesById[p.game];
      var _to = TEAM_OVERRIDES[_k];
      if (_to && _to !== p.team) {
        if (_g && (_to === _g.away || _to === _g.home)) {
          p.ctx.team_override = {from: p.team, to: _to, applied: true,
            pending: false, expires: OVERRIDE_EXPIRES};
          p.opp = _to === _g.home ? _g.away : _g.home;
          p.home = _to === _g.home;
          p.team = _to;
        } else {
          p.ctx.team_override = {from: p.team, to: _to, applied: false,
            pending: true, expires: OVERRIDE_EXPIRES};
        }
      } else if (_to) {
        p.ctx.team_override = {to: _to, applied: true, pending: false,
          expires: OVERRIDE_EXPIRES};
      }
      var _pos = POSITION_OVERRIDES[_k];
      if (_pos && _pos !== p.pos) {
        p.ctx.pos_override = {from: p.pos, to: _pos, expires: OVERRIDE_EXPIRES};
        p.pos = _pos; if (p.pos5) p.pos5 = _pos;
        p.ctx.dvp_pos = _pos; p.ctx.dvp_label = _pos; p.ctx.hybrid = false;
        p.ctx.shares = {}; p.ctx.shares[_pos] = 1;
        /* Recompute DvP from the board's own pos_grid for the corrected
           position -- never leave the stale PG/PF number on the card. */
        var _grid = (B.pos_grid || L.pos_grid || {})[p.opp] || {};
        var _cell = (_grid[_pos] || {})[p.stat];
        if (_cell) {
          p.allowed = {rank: _cell.rank, n: _cell.n, val: _cell.val, lg: _cell.lg};
          p.ctx.soft_rank = _cell.rank; p.ctx.soft_n = _cell.n;
          p.ctx.allowed = _cell.val; p.ctx.lg_allowed = _cell.lg;
          p.ctx.dvp_blend_note = null;
        } else {
          p.ctx.dvp_stale = true; /* no grid cell: flag, do not invent */
        }
      }
      if (_k in STARTER_OVERRIDES) {
        if (p.ctx.starter_share == null && p.starting != null)
          p.ctx.starter_share = p.starting ? 1 : 0;
        p.ctx.starter_share_hist = p.ctx.starter_share;
        p.ctx.starter = STARTER_OVERRIDES[_k];
        p.ctx.starter_share = p.ctx.starter ? 1 : 0;
        p.ctx.starter_override = true;
        p.starting = p.ctx.starter;
      }
    }
    var pc = pipeCtx[p.pid + '|' + p.stat];
    if (pc) ['usg', 'top2', 'role', 'ast_pct', 'min_l5', 'min_season', 'key_ret', 'debut', 'cold']
      .forEach(function (k) { if (p.ctx[k] == null && pc[k] != null) p.ctx[k] = pc[k]; });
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
    if (!p.ctx.pm && p.pm) p.ctx.pm = p.pm;
    if (p.ctx.starter_share == null && p.starting != null) p.ctx.starter_share = p.starting ? 1 : 0;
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
  D.meta.nba_slate_date = B.slateDate;
  D.meta.muse_sync = {generatedAt: B.generatedAt, slateDate: B.slateDate,
    note: 'NBA board is the Muse Space snapshot, synced verbatim'};
  /* Keep the pipeline stamp: poll() compares version.json/data.js
     against it, so an unchanged pipeline does not look "new" next to
     the Muse generated time below and swap the board (with phantom
     diff alerts) 1.5s after load. */
  if (D.meta.generated) D.meta.pipeline_generated = D.meta.generated;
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
