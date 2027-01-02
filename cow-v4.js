/* Cow Props v4 redesign overlay (Dec 18, 2026; v4d visual-parity pass
   Dec 18 ~2:46 AM ET: the Picks front is rendered BY this overlay -
   record strip, picks slide, market tabs, compact rows - so the old
   bulky Picks panels/cards never dominate the first screen. Detail
   still opens the full card via data-open. Other views keep their
   renderers, densified by cow-v4.css.
   Loaded AFTER app.js. No app.js/custom.js edits: this file wraps the
   global render()/renderSlip(), injects the 5-tab bottom nav, the Picks
   slide + record strip, move/countdown/injury chips, the stats-only
   Matchups cheat sheet (ranked DvP table per market), and slip sharing.
   Every number shown comes from the
   existing board data (p.move / p.seen / p.status / p.allowed /
   window.RECORD); absent fields render nothing, never an invented value.
   Nav mapping: Picks->S.view 'top', Cow Cards->'cards', Ask Cow->'ask',
   Players->'pg', Matchups->new view rendered into #view by this file.
   Record/Games/Alerts/Parlay/Full board/Injuries stay reachable from
   the small link row in the header (data-view, handled by app.js). */
(function () {
  'use strict';
  if (typeof S === 'undefined' || typeof render !== 'function') return;
  var V4 = {matchups: false, mstat: null, msort: 'easy', mq: '', pstat: 'all', pfilter: 'all'};
  var $1 = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var E = function (x) { return typeof esc === 'function' ? esc(x) : String(x == null ? '' : x); };
  var N = function (x) { return typeof num === 'function' ? num(x) : Number(x) || 0; };
  var ODDS = function (x) { return typeof fmtOdds === 'function' ? fmtOdds(x) : String(x); };

  /* ---------- shared bits ---------- */
  function pic(p, cls, fb) {
    if (!p || typeof avatar !== 'function') return '';
    try { return avatar(p, cls || 'v4av', fb || cls || 'v4av'); } catch (e) { return ''; }
  }
  function injBadge(p) {
    var st = p && p.status && p.status.s;
    if (!st) return '';
    var hard = /out/i.test(st);
    return '<span class="v4inj' + (hard ? '' : ' q') + '" title="' + E(p.status.note || st) + '">⚠ ' + E(st) + '</span>';
  }
  function moveChip(p) {
    /* Line movement only from real fields: p.seen {line,now} (first shown
       vs now) or p.move {open_line,line,open_over/under}. Price move only
       when the implied probability moved 3+ pts. Otherwise nothing. */
    if (!p) return '';
    var from = null, to = null, kind = 'Line';
    if (p.seen && p.seen.line != null && p.seen.now != null && +p.seen.line !== +p.seen.now) {
      from = +p.seen.line; to = +p.seen.now;
    } else if (p.move && p.move.open_line != null && p.move.line != null && +p.move.open_line !== +p.move.line) {
      from = +p.move.open_line; to = +p.move.line;
    }
    if (from != null) {
      var up = to > from;
      var good = p.side === 'over' ? !up : up; /* line moved toward this side */
      return '<span class="v4chip ' + (good ? 'good' : 'bad') + '" title="Line movement from the board data">' +
        (up ? '▲' : '▼') + ' ' + kind + ' ' + N(from) + ' → ' + N(to) + '</span>';
    }
    if (p.move && typeof impl === 'function' && p.best && p.best[p.side]) {
      var openP = p.side === 'over' ? p.move.open_over : p.move.open_under;
      var nowP = p.best[p.side][0];
      if (openP != null && nowP != null && Math.abs(impl(nowP) - impl(openP)) >= 0.03) {
        var shorter = impl(nowP) > impl(openP);
        return '<span class="v4chip ' + (shorter ? 'bad' : 'good') + '" title="Price movement on this side">' +
          (shorter ? '▲' : '▼') + ' Price ' + ODDS(openP) + ' → ' + ODDS(nowP) + '</span>';
      }
    }
    return '';
  }
  function startOf(p) {
    if (!p) return '';
    if (p.start) return p.start;
    var g = (L().games || []).filter(function (x) { return String(x.id) === String(p.game); })[0];
    return g ? g.start : '';
  }
  function cdText(iso, lg) {
    var t = Date.parse(iso || '');
    if (!t) return '';
    var isNba = lg === 'nba';
    var target = t + (isNba ? 10 * 60000 : 0); /* NBA: listed + 10 = tip */
    var clock = '';
    try {
      clock = new Date(target).toLocaleTimeString('en-US',
        {hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'}) + ' ET' + (isNba ? ' tip' : '');
    } catch (e) { /* clock is decoration; countdown still shows */ }
    var ms = target - Date.now();
    if (ms <= 0) return (isNba ? 'Tipped' : 'Started') + (clock ? ' · ' + clock : '');
    var mins = Math.floor(ms / 60000), h = Math.floor(mins / 60), d = Math.floor(h / 24);
    var span = d ? d + 'd ' + (h % 24) + 'h' : h ? h + 'h ' + (mins % 60) + 'm' : mins + 'm';
    return (isNba ? 'Tip in ' : 'Kickoff in ') + span + (clock ? ' · ' + clock : '');
  }
  function cdChip(p) {
    var iso = startOf(p), lg = (p && p.lg) || S.lg;
    if (!iso || lg === 'ucl') return '';
    return '<span class="v4chip cd" data-v4cd="' + E(iso) + '" data-v4lg="' + E(lg) + '">' + E(cdText(iso, lg)) + '</span>';
  }
  function chips(p) {
    var h = moveChip(p) + cdChip(p);
    return h ? '<div class="v4chips">' + h + '</div>' : '';
  }

  /* ---------- bottom nav + secondary links ---------- */
  var ICONS = {
    picks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/></svg>',
    cards: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="6" width="13" height="15" rx="2"/><path d="M8 6V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-3"/></svg>',
    ask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/></svg>',
    players: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
    matchups: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/></svg>'
  };
  var TABS = [['picks', 'Picks', 'top'], ['cards', 'Cow Cards', 'cards'],
              ['ask', 'Ask Cow', 'ask'], ['players', 'Players', 'pg'],
              ['matchups', 'Matchups', null]];
  var MORE = [['rec', 'Record'], ['games', 'Games'], ['alerts', 'Alerts'],
              ['build', 'Parlay'], ['browse', 'Full board'], ['inj', 'Injuries']];
  function activeTab() {
    if (V4.matchups) return 'matchups';
    return {top: 'picks', cards: 'cards', build: 'cards', ask: 'ask',
            pg: 'players', browse: 'players'}[S.view] || '';
  }
  function buildChrome() {
    if (!$1('.v4nav') && document.body && document.body.appendChild) {
      var nav = document.createElement('nav');
      nav.className = 'v4nav'; nav.setAttribute('aria-label', 'Cow Props');
      nav.innerHTML = TABS.map(function (t) {
        return '<button type="button" data-v4nav="' + t[0] + '">' + ICONS[t[0]] +
          '<span>' + t[1] + '</span></button>';
      }).join('');
      document.body.appendChild(nav);
    }
    var topIn = $1('.top-in');
    if (topIn && !$1('.v4more', topIn)) {
      var more = document.createElement('div');
      more.className = 'v4more';
      more.innerHTML = MORE.map(function (m) {
        return '<button type="button" data-view="' + m[0] + '">' + m[1] + '</button>';
      }).join('');
      topIn.appendChild(more);
    }
    var q = $1('#q');
    if (q) q.placeholder = 'Search player…';
    /* v4e minimal top bar: league pill + COW PROPS + yellow Slip in ONE
       row. Move the real #lgseg node (renderChrome only rewrites its
       innerHTML) into row 1; search/fresh/more collapse via CSS. */
    try {
      var row1 = $1('.top-row1'), seg = $1('#lgseg'), brand = $1('.brand span');
      if (brand) brand.textContent = 'COW PROPS';
      if (row1 && seg && seg.parentNode !== row1) {
        var actions = $1('.top-actions', row1);
        if (actions && row1.insertBefore) row1.insertBefore(seg, actions);
        else if (row1.appendChild) row1.appendChild(seg);
      }
      if (document.body && document.body.classList) document.body.classList.add('v4e');
    } catch (e) { /* header stays usable unmoved */ }
    updateNav();
  }
  function updateNav() {
    if (document.body && document.body.classList)
      document.body.classList.toggle('v4-picks', !V4.matchups && S.view === 'top');
    var on = activeTab();
    $$('.v4nav [data-v4nav]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-v4nav') === on);
    });
    $$('.v4more [data-view]').forEach(function (b) {
      var v = b.getAttribute('data-view');
      b.classList.toggle('on', !V4.matchups && S.view === v);
      if (v === 'alerts' && typeof unseenAlerts === 'function') {
        var n = 0; try { n = unseenAlerts().length; } catch (e) { n = 0; }
        b.innerHTML = 'Alerts' + (n ? ' <span class="v4badge">' + n + '</span>' : '');
      }
    });
  }

  /* ---------- Picks front: record strip + slide, no singles block ---------- */
  function recordStrip() {
    var R = window.RECORD || {}, era = R.cow_era;
    if (!era) return '';
    var pk = era.picks || {};
    var since = era.since || '2026-12-15';
    if (!pk.n) {
      return '<button type="button" class="v4record" data-view="rec"><b>Record</b>' +
        '<span class="v4rec-sub">Cow picks record starts ' + E(since) +
        ' — no graded Cow picks yet. Tap for the full record.</span></button>';
    }
    var roi = pk.roi != null ? (pk.roi >= 0 ? '+' : '') + (pk.roi * 100).toFixed(1) + '% ROI' : '';
    var presented = era.presented_all && era.presented_all.n
      ? ' All presented legs incl. stretch: ' + era.presented_all.w + '-' +
        (era.presented_all.n - era.presented_all.w) + ' (separate).' : '';
    return '<button type="button" class="v4record" data-view="rec">' +
      '<b>' + pk.w + '-' + (pk.n - pk.w) + '</b><span>' + E(roi) + '</span>' +
      '<span class="v4rec-sub">Cow picks only, since ' + E(since) +
      (pk.n < 50 ? ' · small sample (' + pk.n + ' graded)' : '') +
      '.' + E(presented) + ' Tap for Record.</span></button>';
  }
  function miniGraph(p) {
    var vals = (p.vals || []).slice(-10);
    if (!vals.length || p.line == null) return '';
    var max = Math.max.apply(null, vals.map(function (v) { return Math.abs(+v); }).concat([Math.abs(+p.line), 1]));
    return '<div class="v4graph" aria-label="Last 10 game values vs line">' + vals.map(function (v) {
      var hit = +v === +p.line ? 'push' : (p.side === 'over' ? +v > +p.line : +v < +p.line) ? 'hit' : 'miss';
      var h = Math.max(12, Math.round(Math.abs(+v) / max * 100));
      return '<i class="' + hit + '" style="height:' + h + '%" title="' + E(v) + '"></i>';
    }).join('') + '</div>';
  }
  function slideHtml(list) {
    var l = L();
    var ids = (l.picks && l.picks.length) ? l.picks
      : (l.cow_watch || []).map(function (w) { return w.id; });
    var picks = (list && list.length ? list : ids.map(function (id) { return P(id); }).filter(Boolean)).slice(0, 8);
    if (!picks.length) return '';
    var cards = picks.map(function (p, i) {
      var m = (p.m || {})[p.side] || {};
      return '<article class="v4pick" data-open="' + E(p.id) + '">' +
        '<span class="v4rankbadge">#' + (i + 1) + '</span>' +
        '<div class="v4pick-top"><div class="v4pick-pic">' +
          pic(p, 'v4slide-img', 'v4slide-ini') + injBadge(p) + '</div>' +
        '<div class="v4pick-main"><div class="v4pick-rank">COW PICK #' + (i + 1) +
          (p.cow && p.cow.score != null ? ' · SCORE ' + E(p.cow.score) : p.score != null ? ' · SCORE ' + E(p.score) : '') + '</div>' +
        '<div class="v4pick-name">' + E(p.player) + '</div>' +
        '<span class="v4linechip ' + E(p.side) + '">' + (p.side === 'over' ? 'Over' : 'Under') + ' ' +
          N(p.line) + ' ' + E(p.label) + ' · ' + ODDS(m.odds) + '</span></div></div>' +
        '<div class="v4pick-meta">' + E(p.team) + (p.home ? ' vs ' : ' @ ') + E(p.opp) +
          ' · ' + E(p.pos || '') +
          (p.best && p.best[p.side] ? ' · best ' + E(p.best[p.side][1]) : '') + '</div>' +
        '<div class="v4pick-dots">' + sideDots(p) + '</div>' + miniGraph(p) +
        chips(p) +
        '<div class="v4pick-foot"><div class="v4pick-model">' +
          (m.p != null ? Math.round(m.p * 100) + '%' : '–') + '<small>model chance</small></div>' +
        '<button type="button" class="v4add" data-slip="' + E(p.id) + '">＋ Add to slip</button></div>' +
        '</article>';
    }).join('');
    return '<div class="v4slide-wrap"><div class="v4slide-head"><h2>Top picks</h2>' +
      '<span class="sub">swipe · tap a card for why</span>' +
      '<div class="v4arrows"><button type="button" data-v4slide="-1" aria-label="Previous pick">‹</button>' +
      '<button type="button" data-v4slide="1" aria-label="Next pick">›</button></div></div>' +
      '<div class="v4slide" id="v4slide">' + cards + '</div>' +
      '<div class="v4dots">' + picks.map(function (_, i) {
        return '<i class="' + (i === 0 ? 'on' : '') + '"></i>';
      }).join('') + '</div></div>';
  }
  /* Compact Picks front (draft parity): market tabs + one-line rows.
     Every field is a real board field; missing DvP/model renders an
     em dash, never an invented grade. Tap a row = full card (data-open,
     handled by app.js); + adds to slip (data-slip). */
  function frontPicks() {
    var l = L();
    var ids = (l.picks && l.picks.length) ? l.picks
      : (l.cow_watch || []).map(function (w) { return w.id; });
    return {l: l, picks: ids.map(function (id) { return P(id); }).filter(Boolean),
            watchOnly: !(l.picks && l.picks.length)};
  }
  function sideDots(p) {
    /* L10 dots on the PICK side: green = that game hit this side,
       red = missed, yellow = push. Oldest to newest. */
    var vals = (p.vals || []).slice(-10);
    if (!vals.length || p.line == null) return '<span class="v4cs-dim">L10 —</span>';
    var hits = 0;
    var dots = vals.map(function (v) {
      var cls = +v === +p.line ? 'push'
        : (p.side === 'over' ? +v > +p.line : +v < +p.line) ? 'hit' : 'miss';
      if (cls === 'hit') hits++;
      return '<i class="v4cs-dot ' + cls + '" title="' + E(v) + ' vs line ' + E(p.line) + '"></i>';
    }).join('');
    return '<span class="v4cs-dots">' + dots + '</span><span class="v4row-hit">' +
      hits + '/' + vals.length + ' L10</span>';
  }
  function gradePill(p) {
    var a = p.allowed;
    if (!a || a.rank == null || !a.n)
      return '<span class="v4cs-pill mid" title="No defense-vs-position data on the board">—</span>' +
        '<span class="v4row-gsub">no DvP</span>';
    return '<span class="v4cs-pill ' + muTier(p) + '" title="Matchup grade: DvP rank percentile only">' +
      muGrade(p) + '</span><span class="v4row-gsub">' + (a.n + 1 - a.rank) + '/' + a.n + ' most allowed vs ' + E(p.opp) + '</span>';
  }
  function pickRow(p, i) {
    var m = (p.m || {})[p.side] || {};
    var book = p.best && p.best[p.side] ? p.best[p.side][1] : '';
    var cw = p.cow || {};
    var fe = cw.edge != null ? cw.edge : m.edge;
    var edge = fe != null
      ? '<span class="' + (fe >= 0.05 ? 'hg' : 'hr') + '">' +
        (fe >= 0 ? '+' : '') + (fe * 100).toFixed(1) + '% edge</span>' : '';
    return '<article class="v4row" data-open="' + E(p.id) + '" tabindex="0" title="Tap for the full card">' +
      '<div class="v4row-rank">' + (i + 1) +
        (p.score != null ? '<span>' + E(Math.round(p.score)) + '</span>' : '') + '</div>' +
      '<span class="v4mu-pic">' + pic(p, 'v4av') + injBadge(p) + '</span>' +
      '<div class="v4row-main">' +
        '<div class="v4row-name">' + E(p.player) +
          '<span class="v4row-team">' + E(p.team) + (p.home ? ' vs ' : ' @ ') + E(p.opp) +
          (p.pos ? ' · ' + E(p.pos) : '') + '</span></div>' +
        '<div class="v4row-line ' + E(p.side) + '">' + (p.side === 'over' ? 'Over' : 'Under') + ' ' +
          N(p.line) + ' ' + E(p.label) + ' <b>' + (m.odds != null ? ODDS(m.odds) : '—') + '</b>' +
          (book ? '<span class="v4row-book">' + E(book) + '</span>' : '') + '</div>' +
        '<div class="v4row-dots">' + sideDots(p) + chips(p) + '</div>' +
      '</div>' +
      '<div class="v4row-side">' + gradePill(p) +
        '<span class="v4row-model">' + (cw.final_p != null
          ? Math.round(cw.final_p * 100) + '% Final (' + Math.round(cw.model_p * 100) + ' model / ' +
            Math.round(cw.market_p * 100) + ' mkt) · Conf ' + E(cw.confidence || 'C') +
            ' · fair ' + ODDS(cw.fair_odds) + ' · walk ' + ODDS(cw.walk_away_odds)
          : (m.p != null ? Math.round(m.p * 100) + '% model' : '— model')) +
        (edge ? ' · ' + edge : '') + (cw.recheck ? ' · RECHECK' : '') + '</span>' +
        '<button type="button" class="v4row-add" data-slip="' + E(p.id) +
          '" aria-label="Add ' + E(p.player) + ' to slip">＋ Slip</button>' +
      '</div></article>';
  }
  function picksFrontHtml() {
    var f = frontPicks(), l = f.l, picks = f.picks;
    var up = typeof upcomingGames === 'function' ? upcomingGames(l) : (l.games || []);
    var slate = up.length && typeof fmtDay === 'function' ? fmtDay(up[0].start) : '';
    var alerts = '';
    try { if (typeof alertsBanner === 'function') alerts = alertsBanner(); } catch (e) { alerts = ''; }
    /* market tabs: All + markets actually among the picks, with counts */
    var counts = {}, order = [];
    picks.forEach(function (p) {
      if (!counts[p.stat]) { counts[p.stat] = 0; order.push(p.stat); }
      counts[p.stat]++;
    });
    if (V4.pstat !== 'all' && !counts[V4.pstat]) V4.pstat = 'all';
    var label = function (st) {
      var p0 = picks.filter(function (p) { return p.stat === st; })[0];
      return (typeof STAT_SHORT !== 'undefined' && STAT_SHORT[st]) || (p0 && p0.label) || st;
    };
    var tabs = picks.length
      ? '<div class="v4ptabs" role="tablist" aria-label="Pick market">' +
        '<button type="button" role="tab" aria-selected="' + (V4.pstat === 'all') +
          '" class="v4cs-tab' + (V4.pstat === 'all' ? ' on' : '') +
          '" data-v4pstat="all">All<span>' + picks.length + '</span></button>' +
        order.map(function (st) {
          return '<button type="button" role="tab" aria-selected="' + (V4.pstat === st) +
            '" class="v4cs-tab' + (V4.pstat === st ? ' on' : '') +
            '" data-v4pstat="' + E(st) + '">' + E(label(st)) +
            '<span>' + counts[st] + '</span></button>';
        }).join('') + '</div>'
      : '';
    var shown = picks.filter(function (p) {
      return (V4.pstat === 'all' || p.stat === V4.pstat) &&
        (V4.pfilter === 'all' || p.side === V4.pfilter);
    });
    var pills = '<div class="v4pills" role="group" aria-label="Side filter">' +
      [['all', 'Overs only']].map(function (f) {
        return '<button type="button" class="v4pill' + (V4.pfilter === f[0] ? ' on' : '') +
          '" data-v4pfilter="' + f[0] + '">' + f[1] + '</button>';
      }).join('') + '</div>';
    var rows = shown.length
      ? '<div class="v4rows">' + shown.map(function (p) {
          return pickRow(p, picks.indexOf(p));
        }).join('') + '</div>'
      : '<div class="empty">' + (picks.length
          ? 'No Cow picks in this market on this slate.'
          : 'No qualifying leg today at 5% min edge. That is a valid answer: do not force a card.') +
        '</div>';
    var watch = '';
    if (!f.watchOnly && (l.cow_watch || []).length) {
      watch = '<details class="v4fold"><summary>Watch list · closest to playable (' +
        l.cow_watch.length + ')</summary><div class="v4rows">' +
        l.cow_watch.map(function (w, i) {
          var p = P(w.id); if (!p) return '';
          return pickRow(p, i).replace('</article>',
            '<div class="v4row-why">' + E(w.why || '') + '</div></article>');
        }).join('') + '</div></details>';
    }
    var rejected = '';
    if ((l.cow_rejected || []).length) {
      rejected = '<details class="v4fold"><summary>Rejected · closest misses (' +
        l.cow_rejected.length + ')</summary><div class="v4rows">' +
        l.cow_rejected.map(function (r, i) {
          var rp = P(r.id); if (!rp) return '';
          return pickRow(rp, i).replace('</article>',
            '<div class="v4row-why">Failed: ' + E(r.failed) + '</div></article>');
        }).join('') + '</div></details>';
    }
    var starters = '';
    try {
      if (typeof startersPanel === 'function' && S.lg === 'nba')
        starters = '<details class="v4fold"><summary>Starters</summary>' + startersPanel() + '</details>';
    } catch (e) { starters = ''; }
    var more = '<div class="v4more2" aria-label="More sections">' + MORE.map(function (mm) {
      return '<button type="button" data-view="' + mm[0] + '">' + mm[1] + '</button>';
    }).join('') + '</div>';
    return '<div class="v4front-head"><h1>COW\'S PICKS</h1><span class="v4front-sub">' +
        E(slate) + (slate && up.length ? ' · ' : '') +
        (up.length ? up.length + ' games' : '') +
        (f.watchOnly && picks.length ? ' · watch list, nothing clears the bar' : '') +
        '</span></div>' +
      recordStrip() + tabs + pills + slideHtml(shown) + alerts + rows + watch + rejected + starters + more +
      '<p class="sub v4front-foot">Parameters v2.2 (Dec 27, 2026): Final % = 50% model + 50% market de-vig - 2.5pp, ' +
      'min edge 5%, RECHECK >25pp props, matchup rank 1-10 (1 = most allowed everywhere); priority = matchup 35 / role-usage 30 / injuries 20 / form 15 (Jan 1, 2027), no filler. Grade pill = DvP rank only. ' +
      'Singles and cards live in Cow Cards; every market is in Full board / Matchups.</p>';
  }
  if (typeof window !== 'undefined')
    window.COW_V4_PICKS = {html: picksFrontHtml, row: pickRow, front: frontPicks};

  /* ---------- pictures + chips on existing cards/legs ---------- */
  function enhanceCards(view) {
    $$('.card[data-open]', view).forEach(function (card) {
      if (card.dataset.v4done) return;
      var p = P(card.getAttribute('data-open'));
      if (!p) return;
      card.dataset.v4done = '1';
      var hero = $1('.hero', card);
      if (hero && p.status) hero.insertAdjacentHTML('beforeend', injBadge(p));
      var c = chips(p);
      if (c && hero) hero.insertAdjacentHTML('afterend', c);
    });
    $$('.ccleg[data-open]', view).forEach(function (leg) {
      if (leg.dataset.v4done) return;
      var p = P(leg.getAttribute('data-open'));
      if (!p) return;
      leg.dataset.v4done = '1';
      var top = $1('.cclegtop', leg), main = $1('.cclegmain', leg);
      if (top && main) {
        var wrap = document.createElement('div');
        wrap.className = 'v4mu-pic';
        wrap.innerHTML = pic(p, 'v4av') + injBadge(p);
        top.insertBefore(wrap, main);
      }
      var c = chips(p);
      if (c && main) main.insertAdjacentHTML('beforeend', c);
    });
    $$('.leg[data-open]', view).forEach(function (leg) {
      if (leg.dataset.v4done || $1('img, .v4av', leg)) return;
      var p = P(leg.getAttribute('data-open'));
      if (!p) return;
      leg.dataset.v4done = '1';
      leg.insertAdjacentHTML('afterbegin',
        '<span class="v4mu-pic">' + pic(p, 'v4av') + injBadge(p) + '</span>');
    });
  }

  /* ---------- Matchups cheat sheet: stats-only DvP ranking ----------
     PropsMadness-style cheat sheet (Alejandro, Dec 18 2026): one ranked
     table per market, easiest (softest defense) to hardest. Ranking uses
     ONLY the board's defense-vs-position fields (p.allowed {rank,n,val,lg}:
     how much the opponent allows this stat to this position; rank n of n =
     softest/easiest, rank 1 = toughest). The default rank never reads Cow
     score, side, projection or verdict. The Hit probability column (added
     Dec 18 2026 at Alejandro's ask) shows the board model's real p for
     BOTH sides (p.m.over.p / p.m.under.p) as extra info only — it does
     not change the DvP rank, and both over/under prices are shown so no
     side is implied. Every other column is a real board
     field (line, best over/under, vals, avg.l3/season, seen/move) or an
     em dash when the board does not carry it — nothing is invented. */
  var NBA_STATS = ['points', 'rebounds', 'assists', 'threes', 'pa', 'pr', 'pra', 'ra'];
  var NFL_STATS = ['passing_yards', 'rushing_yards', 'receiving_yards', 'receptions',
                   'carries', 'completions', 'attempts', 'passing_tds',
                   'passing_interceptions', 'rr_yards', 'pr_yards'];
  var STAT_SHORT = {points: 'Points', rebounds: 'Rebounds', assists: 'Assists',
    threes: 'Threes', pa: 'Pts+Ast', pr: 'Pts+Reb', pra: 'PRA', ra: 'Reb+Ast'};
  function muRatio(p) {
    var a = p && p.allowed;
    return a && a.val != null && a.lg ? a.val / a.lg : null;
  }
  function muPctile(p) {
    var a = p && p.allowed;
    if (!a || a.rank == null || !a.n || a.n < 2) return null;
    return (a.rank - 1) / (a.n - 1); /* 1 = softest defense, 0 = toughest */
  }
  /* Letter grade is a label for the DvP rank percentile only (legend in
     the footer states the cutoffs); it is not a play grade. */
  function muGrade(p) {
    var q = muPctile(p);
    if (q == null) return '—';
    if (q >= 0.93) return 'A+';
    if (q >= 0.83) return 'A';
    if (q >= 0.73) return 'B+';
    if (q >= 0.63) return 'B';
    if (q >= 0.53) return 'C+';
    if (q >= 0.43) return 'C';
    if (q >= 0.33) return 'D+';
    if (q >= 0.23) return 'D';
    return 'F';
  }
  function muTier(p) {
    var q = muPctile(p);
    if (q == null) return 'mid';
    return q >= 2 / 3 ? 'easy' : q <= 1 / 3 ? 'hard' : 'mid';
  }
  /* One row per player per market. The board publishes main lines only;
     if a player somehow carries two lines in a market, keep the main one:
     most books, then the price pair closest to even, then the lower line. */
  function muMainLine(a, b) {
    var books = function (p) { return p.n_books != null ? p.n_books : (p.books || []).length; };
    if (books(b) !== books(a)) return books(b) > books(a) ? b : a;
    var even = function (p) {
      var o = p.best && p.best.over && p.best.over[0], u = p.best && p.best.under && p.best.under[0];
      if (o == null || u == null || typeof impl !== 'function') return 9;
      return Math.abs(impl(o) - 0.5) + Math.abs(impl(u) - 0.5);
    };
    if (even(b) !== even(a)) return even(b) < even(a) ? b : a;
    return (+b.line || 0) < (+a.line || 0) ? b : a;
  }
  /* Ranked pool for one market: upcoming games only (started / off-slate
     props excluded when the board carries a games list), deduped, and
     only props with a real DvP rank are ranked — the rest are counted
     and reported, never assigned a rank. Sort is DvP-only with the
     player name as the final deterministic tiebreak. */
  function muPool(l, stat, hardestFirst) {
    var games = l.games || [];
    var upIds = {};
    (typeof upcomingGames === 'function' ? upcomingGames(l) : []).forEach(function (g) { upIds[String(g.id)] = 1; });
    var byPid = {}, missing = 0, seenMissing = {};
    (l.props || []).forEach(function (p) {
      if (p.stat !== stat) return;
      if (games.length) { if (!upIds[String(p.game)]) return; }
      else if (p.start && Date.parse(p.start) <= Date.now()) return;
      var key = p.pid != null && p.pid !== '' ? String(p.pid) : (p.player + '|' + p.team);
      if (!p.allowed || p.allowed.rank == null || !p.allowed.n) {
        if (!seenMissing[key]) { seenMissing[key] = 1; missing++; }
        return;
      }
      byPid[key] = byPid[key] ? muMainLine(byPid[key], p) : p;
    });
    var dir = hardestFirst ? -1 : 1;
    var rows = Object.keys(byPid).map(function (k) { return byPid[k]; }).sort(function (a, b) {
      var d = (b.allowed.rank - a.allowed.rank) ||
        ((muRatio(b) || 0) - (muRatio(a) || 0)) ||
        ((b.allowed.val || 0) - (a.allowed.val || 0));
      if (d) return dir * d;
      return String(a.player).localeCompare(String(b.player));
    });
    return {rows: rows, missing: missing};
  }
  function muMoveText(p) {
    /* Neutral line movement from real fields only (no side is implied). */
    if (p.seen && p.seen.line != null && p.seen.now != null && +p.seen.line !== +p.seen.now)
      return 'Line ' + N(p.seen.line) + ' → ' + N(p.seen.now);
    if (p.move && p.move.open_line != null && p.move.line != null && +p.move.open_line !== +p.move.line)
      return 'Line ' + N(p.move.open_line) + ' → ' + N(p.move.line);
    return '';
  }
  function muDots(p) {
    /* Last 10 game values vs the posted line, oldest → newest. Green =
       cleared the line (over), red = stayed under, yellow = push. This
       describes the line, it does not pick a side. */
    var vals = (p.vals || []).slice(-10);
    if (!vals.length || p.line == null) return '<span class="v4cs-dim">—</span>';
    var hits = 0;
    var dots = vals.map(function (v) {
      var cls = +v > +p.line ? 'hit' : +v < +p.line ? 'miss' : 'push';
      if (cls === 'hit') hits++;
      return '<i class="v4cs-dot ' + cls + '" title="' + E(v) + ' vs line ' + E(p.line) + '"></i>';
    }).join('');
    return '<span class="v4cs-dots">' + dots + '</span>' +
      '<span class="v4cs-hit">' + hits + '/' + vals.length + ' · ' +
      Math.round(hits / vals.length * 100) + '%</span>';
  }
  function muTrend(p) {
    var a = p.avg || {};
    if (a.l3 == null || a.season == null || !a.season) return '<span class="v4cs-dim">—</span>';
    var pct = (a.l3 - a.season) / Math.abs(a.season) * 100;
    var cls = pct >= 5 ? 'up' : pct <= -5 ? 'down' : 'flat';
    var arrow = pct >= 5 ? '▲' : pct <= -5 ? '▼' : '▬';
    return '<span class="v4cs-trend ' + cls + '">' + arrow + ' ' +
      (pct >= 0 ? '+' : '') + pct.toFixed(0) + '%</span>' +
      '<span class="v4cs-sub2">L3 ' + (+a.l3).toFixed(1) + ' vs szn ' + (+a.season).toFixed(1) + '</span>';
  }
  function muProb(p) {
    /* Real board model probability per side; null when absent/invalid,
       never invented or derived from price. */
    var one = function (side) {
      var v = p && p.m && p.m[side] && p.m[side].p;
      return (typeof v === 'number' && isFinite(v) && v >= 0 && v <= 1) ? v : null;
    };
    var over = one('over'), under = one('under');
    var best = over == null ? under : under == null ? over : Math.max(over, under);
    return {over: over, under: under, best: best,
      bestSide: best == null ? null : (under != null && under === best && (over == null || under > over) ? 'under' : 'over')};
  }
  function muProbHtml(p) {
    var pr = muProb(p);
    if (pr.over == null && pr.under == null) return '<span class="v4cs-dim">—</span>';
    var cell = function (label, v, side) {
      return '<span class="v4cs-prob-side' + (pr.bestSide === side ? ' best' : '') + '">' +
        '<i>' + label + '</i><b>' + (v == null ? '—' : Math.round(v * 100) + '%') + '</b></span>';
    };
    var bar = pr.over == null ? '' :
      '<span class="v4cs-probbar" title="Over probability share"><i style="width:' +
      Math.round(pr.over * 100) + '%"></i></span>';
    return '<span class="v4cs-prob" title="Model probability of hitting: Over ' +
      (pr.over == null ? 'unavailable' : Math.round(pr.over * 100) + '%') + ', Under ' +
      (pr.under == null ? 'unavailable' : Math.round(pr.under * 100) + '%') + '">' +
      cell('O', pr.over, 'over') + cell('U', pr.under, 'under') + '</span>' + bar;
  }
  function muRow(p, i) {
    var a = p.allowed, q = muPctile(p), tier = muTier(p);
    var over = p.best && p.best.over, under = p.best && p.best.under;
    var ratioPct = a.val != null && a.lg ? (a.val - a.lg) / a.lg * 100 : null;
    var barW = ratioPct == null ? 0 : Math.min(100, Math.abs(ratioPct) / 30 * 100);
    var move = muMoveText(p);
    return '<tr class="v4cs-row ' + tier + '" data-open="' + E(p.id) + '" tabindex="0" ' +
      'title="Tap for the full player card">' +
      '<td class="v4cs-num">' + (i + 1) + '</td>' +
      '<td class="v4cs-player"><span class="v4cs-player-in"><span class="v4mu-pic">' + pic(p, 'v4av') + injBadge(p) + '</span>' +
        '<span class="v4cs-pmain"><span class="v4mu-name">' + E(p.player) + '</span>' +
        '<span class="v4cs-sub2">' + E(p.pos || '—') + ' · ' + E(p.team) +
          (p.home ? ' vs ' : ' @ ') + E(p.opp) + '</span></span></span></td>' +
      '<td class="v4cs-line"><b>' + (p.line != null ? N(p.line) : '—') + '</b>' +
        '<span class="v4cs-sub2">O ' + (over && over[0] != null ? ODDS(over[0]) : '—') +
          ' · U ' + (under && under[0] != null ? ODDS(under[0]) : '—') + '</span>' +
        (move ? '<span class="v4cs-move">' + E(move) + '</span>' : '') + '</td>' +
      '<td class="v4cs-probcell">' + muProbHtml(p) + '</td>' +
      '<td class="v4cs-l10">' + muDots(p) + '</td>' +
      '<td class="v4cs-grade"><span class="v4cs-pill ' + tier + '">' + muGrade(p) + '</span>' +
        '<span class="v4cs-rank">rank ' + (a.n + 1 - a.rank) + '/' + a.n + ' most allowed vs ' + E(p.opp) + '</span>' +
        '<span class="v4cs-bar"><i class="' + tier + '" style="width:' +
          (q == null ? 0 : Math.round(q * 100)) + '%"></i></span></td>' +
      '<td class="v4cs-allow">' + (a.val != null
          ? '<b>' + (+a.val).toFixed(1) + '</b><span class="v4cs-sub2">lg ' +
            (a.lg != null ? (+a.lg).toFixed(1) : '—') +
            (ratioPct != null ? ' · <span class="' + (ratioPct >= 0 ? 'hg' : 'hr') + '">' +
              (ratioPct >= 0 ? '+' : '') + ratioPct.toFixed(1) + '%</span>' : '') + '</span>' +
            '<span class="v4cs-bar allow"><i class="' + (ratioPct != null && ratioPct < 0 ? 'hard' : 'easy') +
              '" style="width:' + Math.round(barW) + '%"></i></span>'
          : '<span class="v4cs-dim">—</span>') + '</td>' +
      '<td class="v4cs-trendcell">' + muTrend(p) + '</td></tr>';
  }
  function matchupsHtml() {
    var head = '<div class="v4front-head"><h1>MATCHUPS</h1><span class="v4cs-title-sub">cheat sheet</span></div>' +
      '<div class="v4mu-note"><b>Ranked on stats only — not Cow picks.</b> ' +
      'Every market below is one table ranked by defense-vs-position allowed alone: how much ' +
      'the opponent allows this stat to this position. <b>Rank 30/30 is the softest (easiest) ' +
      'defense, rank 30/30 the toughest</b> (1 and 32/32 in the NFL). No Cow score, side, ' +
      'projection or verdict sets the rank, and nothing here is a recommendation. ' +
      '<b>Hit probability</b> is the model chance for each side (O = over, U = under) — extra info, not the ranking.</div>';
    if (S.lg === 'ucl' || !D.lg[S.lg]) {
      return head + '<div class="empty">No defense-vs-position prop data for this league on the board. ' +
        'Switch to NBA or NFL for matchup rankings.</div>';
    }
    var l = L();
    var present = {};
    (l.props || []).forEach(function (p) { if (!present[p.stat]) present[p.stat] = p.label; });
    var order = (S.lg === 'nfl' ? NFL_STATS : NBA_STATS).filter(function (s) { return present[s]; });
    Object.keys(present).forEach(function (s) { if (order.indexOf(s) < 0) order.push(s); });
    if (!order.length) return head + '<div class="empty">No props on this slate yet.</div>';
    if (!V4.mstat || order.indexOf(V4.mstat) < 0) V4.mstat = order[0];
    var stat = V4.mstat;
    var hardestFirst = V4.msort === 'hard';
    var probSort = V4.msort === 'prob';
    var pools = {};
    order.forEach(function (s) { pools[s] = muPool(l, s, hardestFirst); });
    var pool = pools[stat];
    var q = String(V4.mq || '').trim().toLowerCase();
    var ordered = probSort ? pool.rows.slice().sort(function (a, b) {
      var pa = muProb(a).best, pb = muProb(b).best;
      if (pa == null && pb == null) return 0;
      if (pa == null) return 1;
      if (pb == null) return -1;
      return (pb - pa) || (b.allowed.rank - a.allowed.rank) ||
        String(a.player).localeCompare(String(b.player));
    }) : pool.rows;
    var rows = ordered.filter(function (p) {
      if (!q) return true;
      return (p.player + ' ' + p.team + ' ' + p.opp + ' ' + (p.pos || '')).toLowerCase().indexOf(q) >= 0;
    });
    var tabs = '<div class="v4cs-tabs" role="tablist" aria-label="Prop market">' + order.map(function (s) {
      return '<button type="button" role="tab" aria-selected="' + (s === stat) + '" class="v4cs-tab' +
        (s === stat ? ' on' : '') + '" data-v4stat="' + E(s) + '">' +
        E(STAT_SHORT[s] || present[s]) + '<span>' + pools[s].rows.length + '</span></button>';
    }).join('') + '</div>';
    var controls = '<div class="v4cs-controls">' +
      '<div class="v4cs-sort" role="group" aria-label="Sort order">' +
        '<button type="button" class="' + (V4.msort === 'easy' || !V4.msort ? 'on' : '') + '" data-v4msort="easy">Easiest</button>' +
        '<button type="button" class="' + (hardestFirst ? 'on' : '') + '" data-v4msort="hard">Hardest</button>' +
        '<button type="button" class="' + (probSort ? 'on' : '') + '" data-v4msort="prob">Hit prob</button></div>' +
      '<label class="v4cs-search"><span class="v4cs-sr">Filter players</span>' +
        '<input type="search" data-v4mq placeholder="Filter player, team, opp, pos…" value="' + E(V4.mq || '') + '" autocomplete="off"></label>' +
      '</div>';
    var summary = '<div class="v4cs-summary"><b>' + E(STAT_SHORT[stat] || present[stat]) + '</b> · ' +
      rows.length + (q ? ' of ' + pool.rows.length : '') + ' players · ' +
      (probSort ? 'highest best-side hit probability first (DvP rank unchanged)' : hardestFirst ? 'hardest → easiest' : 'easiest → hardest') +
      (pool.missing ? ' · ' + pool.missing + ' without DvP data, not ranked' : '') + '</div>';
    if (!pool.rows.length) {
      return head + tabs + controls + summary +
        '<div class="empty">No upcoming ' + E(present[stat]) + ' props with defense-vs-position data on this slate yet.</div>';
    }
    var body = '', lastTier = null;
    rows.forEach(function (p, i) {
      var tier = muTier(p);
      if (!probSort && tier !== lastTier) {
        lastTier = tier;
        var label = tier === 'easy' ? 'Easiest — softest defenses for ' + (STAT_SHORT[stat] || present[stat]) + ' at the position'
          : tier === 'hard' ? 'Hardest — toughest defenses for ' + (STAT_SHORT[stat] || present[stat]) + ' at the position'
          : 'Middle of the pack';
        body += '<tr class="v4cs-sect ' + tier + '"><td colspan="8">' + E(label) + '</td></tr>';
      }
      body += muRow(p, i);
    });
    var table = rows.length
      ? '<div class="v4cs-scroll"><table class="v4cs-table"><thead><tr>' +
        '<th class="v4cs-num">#</th><th>Player</th><th>Line · O/U</th>' +
        '<th>Hit probability</th><th>L10 over line</th><th>Matchup grade</th><th>Opp allows</th><th>Trend L3</th>' +
        '</tr></thead><tbody>' + body + '</tbody></table></div>'
      : '<div class="empty">No players match “' + E(V4.mq) + '” in this market.</div>';
    return head + tabs + controls + summary + table +
      '<p class="sub v4cs-foot">How to read it: one row per player (main line only, upcoming games only). ' +
      'Grade is the DvP rank percentile only — A+ top ~7% softest, F bottom ~23% toughest. ' +
      '“Opp allows” is the opponent’s per-game allowed to the position vs the league average for that position. ' +
      'L10 dots are the last 10 game values vs the posted line (green cleared it, red stayed under, yellow push) — ' +
      'they describe the line, they do not pick a side. Hit probability is the board model\'s chance each side ' +
      'hits (O = over the line, U = under it; the brighter side is the higher model chance; a push chance can ' +
      'make the two sum under 100%). It is an estimate, not a guarantee, and it does not set the DvP rank — ' +
      'use the Hit prob sort only to reorder the view. Trend is last-3 average vs season average. ' +
      'Missing board fields show as —. Tap a player for his full card; a soft matchup alone does not make a leg ' +
      'playable — role, minutes, injuries, trend and price still decide that in Cow picks.</p>';
  }
  /* Test hook: lets test-matchups.js validate ranking/dedupe against the
     real board without scraping the rendered table. */
  if (typeof window !== 'undefined')
    window.COW_V4_MATCHUPS = {pool: muPool, grade: muGrade, tier: muTier, prob: muProb, html: matchupsHtml};

  /* ---------- share slip ---------- */
  function slipText() {
    var legs = typeof slipLegs === 'function' ? slipLegs() : [];
    var lines = legs.map(function (x) {
      return x.p.player + ' ' + x.side + ' ' + N(x.p.line) + ' ' + x.p.label +
        ' (' + x.p.team + (x.p.home ? ' vs ' : ' @ ') + x.p.opp + ') ' + ODDS(x.p.m[x.side].odds);
    });
    var dec = 1;
    legs.forEach(function (x) { if (typeof decimal === 'function') dec *= decimal(x.p.m[x.side].odds); });
    var stake = (typeof SLIP !== 'undefined' && SLIP.stake) || 10;
    var am = dec >= 2 ? '+' + Math.round((dec - 1) * 100) : '-' + Math.round(100 / (dec - 1));
    return 'Cow Props slip\n' + lines.join('\n') +
      (legs.length ? '\nCombined ' + (legs.length > 1 ? am : ODDS(legs[0].p.m[legs[0].side].odds)) +
        ' · $' + stake + ' pays $' + (stake * dec).toFixed(2) : '');
  }
  function copyText(txt, btn) {
    var done = function () { if (btn) btn.textContent = 'Copied ✓'; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done, function () { window.prompt('Copy your slip:', txt); });
    } else window.prompt('Copy your slip:', txt);
  }
  function slipPng() {
    var legs = typeof slipLegs === 'function' ? slipLegs() : [];
    if (!legs.length || !document.createElement) return;
    var W = 900, rowH = 96, H = 190 + legs.length * rowH + 110;
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var g = cv.getContext && cv.getContext('2d');
    if (!g) return;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#00cfff'; g.lineWidth = 4; g.shadowColor = '#00cfff'; g.shadowBlur = 24;
    g.strokeRect(14, 14, W - 28, H - 28); g.shadowBlur = 0;
    g.fillStyle = '#ffd60a'; g.font = '800 44px system-ui,sans-serif';
    g.fillText('Cow Props slip', 48, 84);
    g.fillStyle = '#a9c3e8'; g.font = '600 24px system-ui,sans-serif';
    g.fillText(new Date().toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric'}), 48, 124);
    legs.forEach(function (x, i) {
      var y = 190 + i * rowH;
      g.beginPath(); g.arc(84, y + 28, 32, 0, 7);
      g.fillStyle = '#071224'; g.fill(); g.strokeStyle = '#00cfff'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#00cfff'; g.font = '800 26px system-ui,sans-serif'; g.textAlign = 'center';
      g.fillText(x.p.player.split(' ').map(function (w) { return w[0]; }).slice(0, 2).join(''), 84, y + 38);
      g.textAlign = 'left'; g.fillStyle = '#fff'; g.font = '700 31px system-ui,sans-serif';
      var main = x.p.player + ' ' + x.side + ' ' + N(x.p.line) + ' ' + x.p.label;
      while (g.measureText(main).width > W - 300 && main.length > 8) main = main.slice(0, -2);
      g.fillText(main, 140, y + 26);
      g.fillStyle = '#a9c3e8'; g.font = '500 24px system-ui,sans-serif';
      g.fillText(x.p.team + (x.p.home ? ' vs ' : ' @ ') + x.p.opp + ' · model ' +
        Math.round(x.p.m[x.side].p * 100) + '%', 140, y + 62);
      g.fillStyle = '#ffd60a'; g.font = '800 32px system-ui,sans-serif'; g.textAlign = 'right';
      g.fillText(ODDS(x.p.m[x.side].odds), W - 48, y + 38); g.textAlign = 'left';
    });
    var txt = slipText().split('\n').slice(-1)[0];
    g.fillStyle = '#1ee66b'; g.font = '800 30px system-ui,sans-serif';
    g.fillText(txt, 48, H - 52);
    var save = function (href) {
      var a = document.createElement('a');
      a.href = href; a.download = 'cow-props-slip.png';
      document.body.appendChild(a); a.click(); a.remove();
    };
    if (cv.toBlob) cv.toBlob(function (b) {
      if (b && window.URL && URL.createObjectURL) save(URL.createObjectURL(b));
      else save(cv.toDataURL('image/png'));
    }, 'image/png');
    else save(cv.toDataURL('image/png'));
  }
  function enhanceSlip() {
    var box = $1('#slip');
    if (!box) return;
    var legs = typeof slipLegs === 'function' ? slipLegs() : [];
    $$('.leg', box).forEach(function (row, i) {
      if (row.dataset.v4done || !legs[i]) return;
      row.dataset.v4done = '1';
      row.insertAdjacentHTML('afterbegin',
        '<span class="v4mu-pic">' + pic(legs[i].p, 'v4av') + injBadge(legs[i].p) + '</span>');
    });
    if (legs.length && !$1('.v4share', box)) {
      box.insertAdjacentHTML('beforeend',
        '<div class="v4share"><button type="button" data-v4share>Share slip</button>' +
        '<button type="button" data-v4copy>Copy text</button>' +
        '<button type="button" data-v4png>Download PNG</button></div>');
    }
  }

  /* ---------- render wrapping + events ---------- */
  function enhance() {
    try {
      buildChrome();
      var view = $1('#view');
      if (!view) return;
      var fresh = $1('#fresh');
      if (fresh && fresh.innerHTML) fresh.innerHTML = fresh.innerHTML.replace(/<br\s*\/?>/gi, ' · ');
      enhanceCards(view);
      enhanceSlip();
      updateNav();
    } catch (e) { if (window.console) console.warn('cow-v4 enhance skipped:', e && e.message); }
  }
  var origRender = render;
  render = function () {
    if (!V4.matchups && S.view === 'top' && S.lg !== 'ucl' && D.lg[S.lg]) {
      try {
        if (typeof renderChrome === 'function') renderChrome();
        if (typeof renderSlip === 'function') renderSlip();
        var pv = $1('#view');
        if (pv) pv.innerHTML = picksFrontHtml();
        var pf = $1('#sources');
        if (pf && typeof sources === 'function') pf.innerHTML = sources();
        if (typeof mobileTune === 'function') mobileTune();
        var track = $1('#v4slide', pv), dots = $$('.v4dots i', pv);
        if (track && track.addEventListener) track.addEventListener('scroll', function () {
          var card = track.children[0];
          if (!card) return;
          var i = Math.round(track.scrollLeft / (card.offsetWidth + 10));
          dots.forEach(function (d, j) { d.classList.toggle('on', j === i); });
        }, {passive: true});
        enhance();
        return;
      } catch (e) {
        if (window.console) console.warn('cow-v4 picks front failed, falling back:', e && e.message);
      }
    }
    if (V4.matchups) {
      try {
        if (typeof renderChrome === 'function') renderChrome();
        if (typeof renderSlip === 'function') renderSlip();
        var view = $1('#view');
        if (view) view.innerHTML = matchupsHtml();
        var foot = $1('#sources');
        if (foot && typeof sources === 'function') foot.innerHTML = sources();
        if (typeof mobileTune === 'function') mobileTune();
        enhance();
        return;
      } catch (e) {
        V4.matchups = false;
        if (window.console) console.warn('cow-v4 matchups failed, falling back:', e && e.message);
      }
    }
    origRender();
    enhance();
  };
  if (typeof renderSlip === 'function') {
    var origSlip = renderSlip;
    renderSlip = function () { origSlip(); try { enhanceSlip(); } catch (e) { /* slip still usable */ } };
  }
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    var nav = t.closest('[data-v4nav]');
    if (nav) {
      var tab = TABS.filter(function (x) { return x[0] === nav.getAttribute('data-v4nav'); })[0];
      if (!tab) return;
      if (tab[0] === 'matchups') { V4.matchups = true; }
      else { V4.matchups = false; S.view = tab[2]; }
      if (typeof closeDetail === 'function') closeDetail();
      render(); window.scrollTo(0, 0);
      return;
    }
    var pstat = t.closest('[data-v4pstat]');
    if (pstat) { V4.pstat = pstat.getAttribute('data-v4pstat') || 'all'; render(); return; }
    var pfilter = t.closest('[data-v4pfilter]');
    if (pfilter) { V4.pfilter = pfilter.getAttribute('data-v4pfilter') || 'all'; render(); return; }
    var stat = t.closest('[data-v4stat]');
    if (stat) { V4.mstat = stat.getAttribute('data-v4stat'); render(); return; }
    var msort = t.closest('[data-v4msort]');
    if (msort) { var mv = msort.getAttribute('data-v4msort'); V4.msort = (mv === 'hard' || mv === 'prob') ? mv : 'easy'; render(); return; }
    var arrow = t.closest('[data-v4slide]');
    if (arrow) {
      var track = $1('#v4slide');
      if (track) track.scrollBy({left: (+arrow.getAttribute('data-v4slide')) * Math.min(340, track.clientWidth * 0.9), behavior: 'smooth'});
      return;
    }
    if (t.closest('[data-v4share]')) {
      var txt = slipText(), btn = t.closest('[data-v4share]');
      if (navigator.share) navigator.share({title: 'Cow Props slip', text: txt})
        .catch(function () { copyText(txt, btn); });
      else copyText(txt, btn);
      return;
    }
    if (t.closest('[data-v4copy]')) { copyText(slipText(), t.closest('[data-v4copy]')); return; }
    if (t.closest('[data-v4png]')) { try { slipPng(); } catch (err) { copyText(slipText(), t.closest('[data-v4png]')); } return; }
    /* Any ordinary view switch (header links, subnav, record strip) leaves
       Matchups; capture phase so the flag clears before app.js renders. */
    if (V4.matchups && t.closest('[data-view]')) V4.matchups = false;
  }, true);
  var mqTimer = null;
  document.addEventListener('input', function (e) {
    var inp = e.target && e.target.closest ? e.target.closest('[data-v4mq]') : null;
    if (!inp || !V4.matchups) return;
    V4.mq = inp.value;
    /* Debounced: the full sheet is 150+ rows, re-rendering per keystroke
       lags on phones. Focus + caret are restored after the render. */
    if (mqTimer) clearTimeout(mqTimer);
    mqTimer = setTimeout(function () {
      if (!V4.matchups) return;
      render();
      var next = $1('[data-v4mq]');
      if (next && next.focus) {
        next.focus();
        try { next.setSelectionRange(next.value.length, next.value.length); } catch (err) { /* search inputs may reject selection */ }
      }
    }, 150);
  });
  document.addEventListener('keydown', function (e) {
    if ((e.key !== 'Enter' && e.key !== ' ')) return;
    var row = e.target && e.target.closest
      ? e.target.closest(V4.matchups ? 'tr.v4cs-row[data-open]' : '.v4row[data-open]') : null;
    if (row && row.click) { e.preventDefault(); row.click(); }
  });
  setInterval(function () {
    $$('[data-v4cd]').forEach(function (el) {
      el.textContent = cdText(el.getAttribute('data-v4cd'), el.getAttribute('data-v4lg'));
    });
  }, 30000);
  if (!V4.matchups && S.view === 'top' && S.lg !== 'ucl') render();
  else enhance();
})();
