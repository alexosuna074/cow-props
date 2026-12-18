/* Cow Props v4 redesign overlay (Dec 18, 2026).
   Loaded AFTER app.js. No app.js/custom.js edits: this file wraps the
   global render()/renderSlip(), injects the 5-tab bottom nav, the Picks
   slide + record strip, move/countdown/injury chips, the stats-only
   Matchups view, and slip sharing. Every number shown comes from the
   existing board data (p.move / p.seen / p.status / p.allowed /
   window.RECORD); absent fields render nothing, never an invented value.
   Nav mapping: Picks->S.view 'top', Cow Cards->'cards', Ask Cow->'ask',
   Players->'pg', Matchups->new view rendered into #view by this file.
   Record/Games/Alerts/Parlay/Full board/Injuries stay reachable from
   the small link row in the header (data-view, handled by app.js). */
(function () {
  'use strict';
  if (typeof S === 'undefined' || typeof render !== 'function') return;
  var V4 = {matchups: false, mstat: null};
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

  /* ---------- Matchups: stats-only DvP ranking ---------- */
  var NBA_STATS = ['points', 'rebounds', 'assists', 'threes', 'pa', 'pr', 'pra'];
  var NFL_STATS = ['passing_yards', 'rushing_yards', 'receiving_yards', 'receptions',
                   'carries', 'completions', 'attempts', 'passing_tds',
                   'passing_interceptions', 'rr_yards', 'pr_yards'];
  function matchupsHtml() {
    var head = '<h1>Matchups</h1><div class="v4mu-note"><b>Ranked on stats only — not Cow picks.</b> ' +
      'Easiest and hardest spots by defense-vs-position allowed stats alone (opponent rank allowing ' +
      'this stat to this position; highest rank = softest). No model score, projection, hit rate, ' +
      'price or Cow verdict is used here, and nothing on this tab is a recommendation.</div>';
    if (S.lg === 'ucl' || !D.lg[S.lg]) {
      return head + '<div class="empty">No defense-vs-position prop data for this league on the board. ' +
        'Switch to NBA or NFL for matchup rankings.</div>';
    }
    var l = L();
    var present = {};
    (l.props || []).forEach(function (p) { present[p.stat] = p.label; });
    var order = (S.lg === 'nfl' ? NFL_STATS : NBA_STATS).filter(function (s) { return present[s]; });
    Object.keys(present).forEach(function (s) { if (order.indexOf(s) < 0) order.push(s); });
    if (!order.length) return head + '<div class="empty">No props with matchup data on this slate yet.</div>';
    if (!V4.mstat || order.indexOf(V4.mstat) < 0) V4.mstat = order[0];
    var stat = V4.mstat;
    var upIds = {};
    (typeof upcomingGames === 'function' ? upcomingGames(l) : []).forEach(function (g) { upIds[String(g.id)] = 1; });
    var seenPid = {}, pool = [];
    (l.props || []).forEach(function (p) {
      if (p.stat !== stat || !p.allowed || p.allowed.rank == null) return;
      if (Object.keys(upIds).length && !upIds[String(p.game)]) return;
      if (seenPid[p.pid]) return;
      seenPid[p.pid] = 1; pool.push(p);
    });
    var ratio = function (p) { return p.allowed.lg ? p.allowed.val / p.allowed.lg : 1; };
    var easy = pool.slice().sort(function (a, b) {
      return b.allowed.rank - a.allowed.rank || ratio(b) - ratio(a) || b.allowed.val - a.allowed.val;
    }).slice(0, 5);
    var easyIds = {};
    easy.forEach(function (p) { easyIds[p.id] = 1; });
    var hard = pool.slice().sort(function (a, b) {
      return a.allowed.rank - b.allowed.rank || ratio(a) - ratio(b) || a.allowed.val - b.allowed.val;
    }).filter(function (p) { return pool.length < 10 || !easyIds[p.id]; }).slice(0, 5);
    var row = function (p) {
      var a = p.allowed, pctPos = a.n > 1 ? ((a.rank - 1) / (a.n - 1)) * 100 : 50;
      return '<button type="button" class="v4mu-row" data-open="' + E(p.id) + '">' +
        '<span class="v4mu-pic">' + pic(p, 'v4av') + injBadge(p) + '</span>' +
        '<span class="v4mu-main"><span class="v4mu-name">' + E(p.player) + '</span>' +
        '<span class="v4mu-sub" style="display:block">' + E(p.pos || '') + ' · ' + E(p.team) +
          (p.home ? ' vs ' : ' @ ') + E(p.opp) + ' · ' + E(p.opp) + ' allow ' +
          (a.val != null ? (+a.val).toFixed(1) : '–') + ' ' + E(p.label) + '/g to ' + E(p.pos || '') +
          's (league avg ' + (a.lg != null ? (+a.lg).toFixed(1) : '–') + ')</span>' +
        '<span class="v4spec" style="display:block"><i style="left:' + pctPos.toFixed(1) + '%"></i></span>' +
        '<span class="v4spec-lab"><span>1 toughest</span><span>' + a.n + ' softest</span></span></span>' +
        '<span class="v4mu-rank"><b>' + (typeof ord === 'function' ? ord(a.rank) : a.rank) + '</b>' +
        '<span>of ' + a.n + ' vs ' + E(p.opp) + '</span></span></button>';
    };
    var col = function (cls, title, sub, rows) {
      return '<section class="v4mu-col ' + cls + '"><h2>' + title + '</h2>' +
        '<div class="sub" style="margin-bottom:6px">' + sub + '</div>' +
        (rows.length ? rows.map(row).join('') : '<div class="empty">No data for this stat yet.</div>') +
        '</section>';
    };
    return head +
      '<div class="v4mu-chips">' + order.map(function (s) {
        return '<button type="button" class="chip' + (s === stat ? ' on' : '') +
          '" data-v4stat="' + E(s) + '">' + E(present[s]) + '</button>';
      }).join('') + '</div>' +
      '<div class="v4mu-cols">' +
        col('easy', 'Easiest matchups', 'Softest defenses for ' + E(present[stat]) + ' at the position.', easy) +
        col('hard', 'Hardest matchups', 'Toughest defenses for ' + E(present[stat]) + ' at the position.', hard) +
      '</div>' +
      '<p class="sub" style="margin-top:12px">Tap a player for his full card. A soft matchup alone ' +
      'does not make a leg playable — role, minutes, injuries, trend and price still decide that in Cow picks.</p>';
  }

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
  setInterval(function () {
    $$('[data-v4cd]').forEach(function (el) {
      el.textContent = cdText(el.getAttribute('data-v4cd'), el.getAttribute('data-v4lg'));
    });
  }, 30000);
  enhance();
})();
