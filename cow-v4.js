/* Cow Props v4 redesign overlay (Dec 18, 2026).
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
  var V4 = {matchups: false, mstat: null, msort: 'easy', mq: ''};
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
    updateNav();
  }
  function updateNav() {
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
      '<span class="v4rec-sub">Cow picks only — top 8 by score each day, since ' + E(since) +
      ', graded from official box scores' + (pk.n < 50 ? ' · small sample (' + pk.n + ' graded)' : '') +
      '.' + E(presented) + ' Tap for Record.</span></button>';
  }
  function slideHtml() {
    var l = L();
    var ids = (l.picks && l.picks.length) ? l.picks
      : (l.cow_watch || []).map(function (w) { return w.id; });
    var picks = ids.map(function (id) { return P(id); }).filter(Boolean).slice(0, 8);
    if (!picks.length) return '';
    var cards = picks.map(function (p, i) {
      var m = (p.m || {})[p.side] || {};
      return '<article class="v4pick" data-open="' + E(p.id) + '">' +
        '<div class="v4pick-top"><div class="v4pick-pic">' +
          pic(p, 'v4slide-img', 'v4slide-ini') + injBadge(p) + '</div>' +
        '<div class="v4pick-main"><div class="v4pick-rank">COW PICK #' + (i + 1) +
          (p.cow && p.cow.score != null ? ' · SCORE ' + E(p.cow.score) : p.score != null ? ' · SCORE ' + E(p.score) : '') + '</div>' +
        '<div class="v4pick-name">' + E(p.player) + '</div>' +
        '<div class="v4pick-line ' + E(p.side) + '">' + (p.side === 'over' ? 'Over' : 'Under') + ' ' +
          N(p.line) + ' ' + E(p.label) + '</div></div></div>' +
        '<div class="v4pick-meta">' + E(p.team) + (p.home ? ' vs ' : ' @ ') + E(p.opp) +
          ' · ' + E(p.pos || '') + ' · best ' + ODDS(m.odds) +
          (p.best && p.best[p.side] ? ' · ' + E(p.best[p.side][1]) : '') + '</div>' +
        chips(p) +
        '<div class="v4pick-foot"><div class="v4pick-model">' +
          (m.p != null ? Math.round(m.p * 100) + '%' : '–') + '<small>model chance</small></div>' +
        '<button type="button" class="v4add" data-slip="' + E(p.id) + '">＋ Add to slip</button></div>' +
        '</article>';
    }).join('');
    return '<div class="v4slide-wrap"><div class="v4slide-head"><h2>Cow picks</h2>' +
      '<span class="sub">swipe · tap a card for why</span>' +
      '<div class="v4arrows"><button type="button" data-v4slide="-1" aria-label="Previous pick">‹</button>' +
      '<button type="button" data-v4slide="1" aria-label="Next pick">›</button></div></div>' +
      '<div class="v4slide" id="v4slide">' + cards + '</div>' +
      '<div class="v4dots">' + picks.map(function (_, i) {
        return '<i class="' + (i === 0 ? 'on' : '') + '"></i>';
      }).join('') + '</div></div>';
  }
  function enhanceTop(view) {
    /* Hide the singles-first front block and the big grade panel on the
       Picks front only (both still exist in Cow Cards / Record). */
    $$('section, .panel', view).forEach(function (el) {
      var h = $1('h2', el);
      if (!h) return;
      var t = h.textContent || '';
      if (/^Singles first/.test(t) || /Cow Props grade/.test(t)) el.style.display = 'none';
    });
    var h1 = $1('h1', view);
    if (!h1) return;
    if (!$1('.v4record', view)) {
      var strip = recordStrip();
      if (strip) h1.insertAdjacentHTML('afterend', strip);
    }
    if (!$1('.v4slide-wrap', view)) {
      var slide = slideHtml();
      if (slide) {
        var anchor = $1('.v4record', view) || h1;
        anchor.insertAdjacentHTML('afterend', slide);
        var track = $1('#v4slide', view), dots = $$('.v4dots i', view);
        if (track && track.addEventListener) track.addEventListener('scroll', function () {
          var card = track.children[0];
          if (!card) return;
          var i = Math.round(track.scrollLeft / (card.offsetWidth + 12));
          dots.forEach(function (d, j) { d.classList.toggle('on', j === i); });
        }, {passive: true});
      }
    }
  }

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
     softest/easiest, rank 1 = toughest). No Cow score, side, projection or
     verdict is read anywhere in this section, and both over/under prices
     are shown so no side is implied. Every other column is a real board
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
      '<td class="v4cs-l10">' + muDots(p) + '</td>' +
      '<td class="v4cs-grade"><span class="v4cs-pill ' + tier + '">' + muGrade(p) + '</span>' +
        '<span class="v4cs-rank">' + a.rank + '/' + a.n + ' vs ' + E(p.opp) + '</span>' +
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
    var head = '<h1>Matchups <span class="v4cs-title-sub">cheat sheet</span></h1>' +
      '<div class="v4mu-note"><b>Ranked on stats only — not Cow picks.</b> ' +
      'Every market below is one table ranked by defense-vs-position allowed alone: how much ' +
      'the opponent allows this stat to this position. <b>Rank 30/30 is the softest (easiest) ' +
      'defense, rank 1/30 the toughest</b> (32/32 and 1/32 in the NFL). No Cow score, side, ' +
      'projection or verdict is used, and nothing here is a recommendation.</div>';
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
    var pools = {};
    order.forEach(function (s) { pools[s] = muPool(l, s, hardestFirst); });
    var pool = pools[stat];
    var q = String(V4.mq || '').trim().toLowerCase();
    var rows = pool.rows.filter(function (p) {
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
        '<button type="button" class="' + (!hardestFirst ? 'on' : '') + '" data-v4msort="easy">Easiest first</button>' +
        '<button type="button" class="' + (hardestFirst ? 'on' : '') + '" data-v4msort="hard">Hardest first</button></div>' +
      '<label class="v4cs-search"><span class="v4cs-sr">Filter players</span>' +
        '<input type="search" data-v4mq placeholder="Filter player, team, opp, pos…" value="' + E(V4.mq || '') + '" autocomplete="off"></label>' +
      '</div>';
    var summary = '<div class="v4cs-summary"><b>' + E(STAT_SHORT[stat] || present[stat]) + '</b> · ' +
      rows.length + (q ? ' of ' + pool.rows.length : '') + ' players · ' +
      (hardestFirst ? 'hardest → easiest' : 'easiest → hardest') +
      (pool.missing ? ' · ' + pool.missing + ' without DvP data, not ranked' : '') + '</div>';
    if (!pool.rows.length) {
      return head + tabs + controls + summary +
        '<div class="empty">No upcoming ' + E(present[stat]) + ' props with defense-vs-position data on this slate yet.</div>';
    }
    var body = '', lastTier = null;
    rows.forEach(function (p, i) {
      var tier = muTier(p);
      if (tier !== lastTier) {
        lastTier = tier;
        var label = tier === 'easy' ? 'Easiest — softest defenses for ' + (STAT_SHORT[stat] || present[stat]) + ' at the position'
          : tier === 'hard' ? 'Hardest — toughest defenses for ' + (STAT_SHORT[stat] || present[stat]) + ' at the position'
          : 'Middle of the pack';
        body += '<tr class="v4cs-sect ' + tier + '"><td colspan="7">' + E(label) + '</td></tr>';
      }
      body += muRow(p, i);
    });
    var table = rows.length
      ? '<div class="v4cs-scroll"><table class="v4cs-table"><thead><tr>' +
        '<th class="v4cs-num">#</th><th>Player</th><th>Line · O/U</th>' +
        '<th>L10 over line</th><th>Matchup grade</th><th>Opp allows</th><th>Trend L3</th>' +
        '</tr></thead><tbody>' + body + '</tbody></table></div>'
      : '<div class="empty">No players match “' + E(V4.mq) + '” in this market.</div>';
    return head + tabs + controls + summary + table +
      '<p class="sub v4cs-foot">How to read it: one row per player (main line only, upcoming games only). ' +
      'Grade is the DvP rank percentile only — A+ top ~7% softest, F bottom ~23% toughest. ' +
      '“Opp allows” is the opponent’s per-game allowed to the position vs the league average for that position. ' +
      'L10 dots are the last 10 game values vs the posted line (green cleared it, red stayed under, yellow push) — ' +
      'they describe the line, they do not pick a side. Trend is last-3 average vs season average. ' +
      'Missing board fields show as —. Tap a player for his full card; a soft matchup alone does not make a leg ' +
      'playable — role, minutes, injuries, trend and price still decide that in Cow picks.</p>';
  }
  /* Test hook: lets test-matchups.js validate ranking/dedupe against the
     real board without scraping the rendered table. */
  if (typeof window !== 'undefined')
    window.COW_V4_MATCHUPS = {pool: muPool, grade: muGrade, tier: muTier, html: matchupsHtml};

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
      if (!V4.matchups && S.view === 'top') enhanceTop(view);
      enhanceCards(view);
      enhanceSlip();
      updateNav();
    } catch (e) { if (window.console) console.warn('cow-v4 enhance skipped:', e && e.message); }
  }
  var origRender = render;
  render = function () {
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
    var stat = t.closest('[data-v4stat]');
    if (stat) { V4.mstat = stat.getAttribute('data-v4stat'); render(); return; }
    var msort = t.closest('[data-v4msort]');
    if (msort) { V4.msort = msort.getAttribute('data-v4msort') === 'hard' ? 'hard' : 'easy'; render(); return; }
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
    if (!V4.matchups || (e.key !== 'Enter' && e.key !== ' ')) return;
    var row = e.target && e.target.closest ? e.target.closest('tr.v4cs-row[data-open]') : null;
    if (row && row.click) { e.preventDefault(); row.click(); }
  });
  setInterval(function () {
    $$('[data-v4cd]').forEach(function (el) {
      el.textContent = cdText(el.getAttribute('data-v4cd'), el.getAttribute('data-v4lg'));
    });
  }, 30000);
  enhance();
})();
