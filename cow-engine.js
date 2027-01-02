/* Cow Props ranking engine — Cow's reasoning, encoded.
   Runs in the browser on top of the pipeline's data.js (and in Node for tests).
   It re-judges every prop on both sides with Alejandro's Dec 1 parameters:
   role/minutes first, injury impact, DvP matchup-first (elite rank<=6 is a mechanical cut),
   teammate competition, last-3 trend + floor, 70%+ L10 hit rate, 15%+ gap
   (20%+ for rebound/assist/RA), usage + script. House rules: main lines only,
   no steals/blocks, no cold-shooter unders, no repeats across cards,
   minutes-risk = drop, overs-only headline/cards (unders app-only), Booker/Kuzma/Clowney/Okongwu/Castle/Bassey/Camara/Dosunmu banned (Castle Dec 25, Bassey+Camara Dec 26, Dosunmu Dec 27, 2026; Olave ban lifted Dec 20, 2026). Dec 26 Christmas fix: Q/returning-teammate WAIT gate, no-repeat player across window+Best cards, points-leg confidence cap.
   Every leg gets a matchup verdict, a play/drop trigger, a plain-English
   reason and a named risk. Probabilities stay shrunk toward the market
   (the pipeline's p); edge is capped so one loud number can't run the board.
   v4 (Dec 17 top-8 went 2/8 because picks bypassed card protections):
   picks use the same strict pool as cards (p>=55%, edge>=+2, no Q/Out/
   minutes-risk/F1/F2/tiny-line, threes-volume), dynamic count max 8 (never
   manufactured), max 1 threes total / 3 per game, regime
   unders (3+ teammates out) capped at score 88 and outside the top 2 unless
   the matchup helps strongly, stretch legs labeled with a reason and never
   Kelly-staked, fill legs never gated/banned/Q and never mutate the shared
   prop, and picks/cards only from the earliest ET slate date per league
   (later-date props stay browsable, flagged off-slate). */
(function (root) {
  'use strict';
  var BANNED = [/devin booker/i, /kyle kuzma/i, /noah clowney/i, /onyeka okongwu/i, /stephon castle/i, /charles bassey/i, /toumani camara/i, /ayo dosunmu/i, /derrick white/i];
  /* Dec 28, 2026 miss-fix: actual role that night, not listed position.
     White played PG (feed bucket SG) and Tatum SF (feed PF); the DvP
     matchup claimed off the wrong bucket flipped soft->elite and the
     card had to be withdrawn. If the feed bucket disagrees with the
     verified role, the matchup number is for the wrong position: cut
     until the pipeline supplies DvP for the actual bucket. */
  var POSITION_ROLE = {'derrick white': 'PG', 'jayson tatum': 'SF'};
  function positionBucketMismatch(p) {
    if (p.lg !== 'nba') return null;
    var role = POSITION_ROLE[String(p.player || '').trim().toLowerCase()];
    if (!role || !p.pos || String(p.pos).toUpperCase() === role) return null;
    return 'position bucket unverified: feed lists ' + p.pos + ', actual role ' + role +
      ' (DvP is for the wrong bucket, mechanical cut)';
  }
  var SINGLE = {assists: 1, rebounds: 1, ra: 1};            // noisy single-stat legs
  var NOISE = {points: 1.00, threes: 0.90, pra: 0.92, pr: 0.92, pa: 0.92, ra: 0.84,
    assists: 0.78, rebounds: 0.78, rushing_yards: 1.00, carries: 0.98, receptions: 0.98,
    receiving_yards: 0.94, rr_yards: 0.94, passing_yards: 0.90, completions: 0.88,
    attempts: 0.86, passing_tds: 0.84, pr_yards: 0.90, passing_interceptions: 0.80};
  var EDGE_CAP = 0.05; /* Dec 22 calibration: p55-60 bin hit 48.1% (n=1412), edge claims were overconfident */                                       // never claim more than +8 pts
  var r1 = function (x) { return Math.round(x * 10) / 10; };
  var clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
  var fmt = function (x) { return (Math.round(x * 10) / 10).toString().replace(/\.0$/, ''); };
  /* Trade-pending outs listed against DEN are not rotation outs: they were
     never in the rotation, so they must not inflate a regime-change count. */
  var TRADE_PENDING_DEN = [/rui hachimura/i, /derrick jones jr\.?/i, /kris dunn/i];
  var ET_FMT = (typeof Intl !== 'undefined' && Intl.DateTimeFormat)
    ? new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York',
        year: 'numeric', month: '2-digit', day: '2-digit'}) : null;
  function etDate(iso) {
    if (!iso || !ET_FMT) return null;
    var d = new Date(iso); if (isNaN(d.getTime())) return null;
    var parts = {};
    ET_FMT.formatToParts(d).forEach(function (x) { parts[x.type] = x.value; });
    return parts.year + '-' + parts.month + '-' + parts.day;
  }
  /* Earliest ET slate date for a league. An explicit slate_date (league or
     meta) wins only when props/games actually fall on it, so a stale meta
     date cannot zero the board and stale yesterday props cannot win. */
  function slateDateFor(L, meta, lg) {
    var dates = {};
    ((L && L.props) || []).forEach(function (p) { var d = etDate(p.start); if (d) dates[d] = 1; });
    ((L && L.games) || []).forEach(function (g) { var d = etDate(g.start); if (d) dates[d] = 1; });
    var explicit = (L && (L.slate_date || L.date)) || (meta && lg && meta[lg + '_slate_date']) || null;
    if (explicit && !/^\d{4}-\d{2}-\d{2}$/.test(explicit)) explicit = null;
    if (explicit && dates[explicit]) return explicit;
    var sorted = Object.keys(dates).sort();
    return sorted[0] || explicit || null;
  }
  function isBanned(p) { return BANNED.some(function (re) { return re.test(p.player || ''); }); }
  function isStealsBlocks(p) { return /steal|block/i.test((p.stat || '') + ' ' + (p.label || '')); }
  function statusBlocked(p) {
    if (p.q) return true;
    /* p.q / p.status are authoritative; ctx.self_status is a stale-able
       duplicate of the same read and is not consulted. Jan 1, 2027: the
       note text counts too -- feeds shipped s:"Day-To-Day" with
       "questionable for Saturday" in the note, and s:"Out" with a
       questionable note; either reading is a hard cut, never a pick. */
    var s = (p.status && (p.status.s || p.status.status)) ||
      (typeof p.status === 'string' ? p.status : null);
    if (s && /^(out|questionable|doubtful|day-to-day|injured reserve|ir)$/i.test(String(s).trim())) return true;
    var note = (p.status && p.status.note) || '';
    return /\b(questionable|doubtful|day-to-day|game[- ]time decision|will not play|ruled out)\b/i.test(note);
  }
  function usedHas(opts, p) {
    var u = opts && opts.used; if (!u) return false;
    if (Array.isArray(u)) return u.indexOf(p.id) >= 0;
    if (typeof u.has === 'function') return u.has(p.id);
    return !!u[p.id];
  }
  /* Teammates-out parse for the regime ceiling. Sources: "Teammates out:"
     inj_notes (pm notes too) and structured teammates_out/mates_out/
     rotation_outs fields. "Opponent missing:" never counts. Trade-pending
     names (DEN list, a "(trade pending)" tag, or a separate trade note
     naming the player) are excluded from the rotation-out count. */
  function teammatesOut(p) {
    var notes = [].concat((p.ctx && p.ctx.inj_notes) || [], p.inj_notes || [],
      (p.pm && p.pm.notes) || [], (p.ctx && p.ctx.pm && p.ctx.pm.notes) || []);
    /* Separate trade notes naming a player exclude him; the teammates-out
       list note itself is handled per entry ("A (trade pending), B, C"
       excludes only A), so it must not count as naming everyone. */
    var tradeNotes = notes.filter(function (n) {
      return typeof n === 'string' && /trade/i.test(n) &&
        !/teammates?\s+(?:out|missing)\s*:/i.test(n); });
    var entries = [], seen = {};
    function addName(raw) {
      if (raw == null) return;
      var name = String(raw).replace(/\([^)]*\)/g, '')
        .replace(/\b(out|questionable|doubtful|day-to-day|injured reserve)\b.*$/i, '')
        .trim().replace(/[.;]+$/, '');
      if (!name || name.toLowerCase() === String(p.player || '').toLowerCase()) return;
      var key = name.toLowerCase(); if (seen[key]) return; seen[key] = 1;
      entries.push({name: name, raw: String(raw)});
    }
    notes.forEach(function (n) {
      if (typeof n !== 'string') return;
      var m = n.match(/teammates?\s+(?:out|missing)\s*:\s*([^;]+)/i);
      if (m) m[1].split(',').forEach(addName);
    });
    [p.teammates_out, p.ctx && p.ctx.teammates_out, p.ctx && p.ctx.mates_out,
     p.ctx && p.ctx.rotation_outs, p.pm && p.pm.teammates_out,
     p.ctx && p.ctx.pm && p.ctx.pm.teammates_out].forEach(function (v) {
      if (Array.isArray(v)) v.forEach(function (x) { addName(typeof x === 'string' ? x : x && x.name); });
    });
    var extra = 0;
    [p.ctx && p.ctx.teammates_out_count, p.ctx && p.ctx.mates_out_count].forEach(function (v) {
      if (typeof v === 'number') extra = Math.max(extra, v);
    });
    var counted = [], excluded = [];
    entries.forEach(function (e) {
      var namedInTrade = tradeNotes.some(function (n) {
        return n.toLowerCase().indexOf(e.name.toLowerCase()) >= 0; });
      var denTrade = p.team === 'DEN' &&
        TRADE_PENDING_DEN.some(function (re) { return re.test(e.name); });
      if (denTrade || /trade/i.test(e.raw) || namedInTrade) excluded.push(e.name);
      else counted.push(e.name);
    });
    return {names: counted, excluded: excluded,
      n: Math.max(counted.length, extra)};
  }
  /* Hard exclusions shared by picks, cards and fill legs. Returns a reason
     string, or null when the leg may be recommended. Fill legs may be
     below the p/edge floors (stretch), but never hard-blocked. */
  function hardBlocked(p) {
    if (isBanned(p)) return 'banned player';
    if (isStealsBlocks(p)) return 'steals/blocks are never carded';
    if (statusBlocked(p)) return 'listed Out/questionable';
    if (p.line <= 0.5) return 'tiny line <=0.5';
    if (p.side === 'under') return 'under: app-only, never headline/card';
    if (p.cow) {
      if (p.cow.mechanical && p.cow.mechanical.length) return p.cow.mechanical[0];
      if (p.cow.off_slate) return 'off-slate date';
      if (p.cow.gates && p.cow.gates.length) return p.cow.gates[0];
      if (p.cow.minutesRisk) return 'minutes risk';
      if ((p.cow.fails || []).some(function (f) { return f.id === 'F1' || f.id === 'F2'; }))
        return 'F1/F2 fail (role/injury flag is a drop)';
    }
    return null;
  }

  function hitRate(p, side, line) {
    var v = (p.vals || []).slice(-10); if (!v.length) return {h: 0, n: 0, rate: 0};
    var h = v.filter(function (x) { return side === 'over' ? x > line : x < line; }).length;
    return {h: h, n: v.length, rate: h / v.length};
  }
  function gapAt(p, side, line) { return line > 0 ? (side === 'over' ? (p.proj - line) / line : (line - p.proj) / line) : 0; }
  function needGap(stat) { return SINGLE[stat] ? 0.20 : 0.15; }
  /* Parameters v2.3 (adopted Dec 27, 2026; 3-4 leg amendment same day,
     Alejandro: "you gotta do it so it's 3-4 leggers that's what i play"):
     best-available ALWAYS fills 4 (3 only if hard cuts leave <4), because
     that is the product he plays. Coin-flip -119..-105 (14-28 log) and
     combo surcharge (combos 7-12) are ranking/flag/stake penalties in
     best-available, NOT hard cuts that shrink the card; strict gates keep
     them. Hard cuts intact: injury/verify/elite/script/bans/no-repeat/
     threes-anchor. Claimed edge >8% hit 38.6%: re-verify, never A alone. */
  var COMBO = {pra: 1, pr: 1, pa: 1, ra: 1, rr_yards: 1};
  function isCoinFlip(odds) { return odds != null && odds <= -105 && odds >= -119; }
  function priceBand(odds) {
    if (odds == null) return 'unpriced';
    if (isCoinFlip(odds)) return 'coin-flip';
    if (odds <= -150) return 'heavy-favorite';
    if (odds <= -120) return 'favorite';
    if (odds < 0) return 'short';
    return 'plus-money';
  }
  function medianVal(p) {
    var v = (p.vals || []).slice(-10).sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    var m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }

  /* Play/drop trigger: the worst number that still clears BOTH the 70% L10 bar
     and the projection-gap bar. Play at that number or better; drop past it. */
  function trigger(p, side) {
    var need = needGap(p.stat), good = [];
    for (var k = -24; k <= 24; k++) {
      var l = Math.round((p.line + 0.5 * k) * 10) / 10;
      if (l <= 0) continue;
      if (hitRate(p, side, l).rate >= 0.7 && gapAt(p, side, l) >= need) good.push(l);
    }
    if (!good.length) return {play: null, drop: null, passes: false,
      text: 'No number near this line clears both the 70% hit-rate and ' + Math.round(need * 100) + '% gap bars. Pass unless your book is far off this price.'};
    var play = side === 'over' ? Math.max.apply(null, good) : Math.min.apply(null, good);
    var drop = side === 'over' ? play + 0.5 : play - 0.5;
    return {play: play, drop: drop, passes: side === 'over' ? p.line <= play : p.line >= play,
      text: 'Play ' + fmt(play) + (side === 'over' ? ' or lower' : ' or higher') + ', drop ' + fmt(drop) + (side === 'over' ? '+' : ' or lower') + '.'};
  }

  /* Matchup verdict: helps / neutral / fights. A flag with a number, never a veto. */
  function matchup(p, side) {
    var a = p.allowed;
    if (!a || a.rank == null || !a.n) return {verdict: 'neutral', pts: 0, text: 'Matchup: not enough defense-vs-position data to call it. Neutral.'};
    var soft = (a.rank - 1) / (a.n - 1);                    // 1 = softest defense
    var lean = side === 'over' ? soft : 1 - soft;           // how much the matchup favors this side
    var verdict = lean >= 0.62 ? 'helps' : lean <= 0.38 ? 'fights' : 'neutral';
    var pct = a.lg ? Math.round((a.val / a.lg - 1) * 100) : 0;
    var text = 'Matchup ' + verdict + ': ' + p.opp + ' allow ' + fmt(a.val) + ' ' + p.label.toLowerCase() +
      ' a game to ' + p.pos + 's (' + (pct >= 0 ? '+' : '') + pct + '% vs league), v2.2 rank ' + (a.n + 1 - a.rank) + ' of ' + a.n + ' (1 = most allowed).';
    if (verdict === 'fights') text += (a.rank <= 6 ? ' Elite unit: mechanical cut for an over.' : ' Matchup-first: ranked below legs attacking soft units.');
    return {verdict: verdict, pts: r1((lean - 0.5) * 8), text: text};   // -4..+4 score points
  }

  function minutesRisk(p) {
    if (p.lg !== 'nba') return null;
    var pm = p.pm || (p.ctx && p.ctx.pm), share = p.ctx && p.ctx.starter_share;
    var proj = pm && pm.proj;
    if (proj != null && proj < 26) return 'projected ' + fmt(proj) + ' min (bar 26)';
    if (p.ctx && p.ctx.starter === false && !(proj >= 28))
      return 'bench role, projected ' + fmt(proj || 0) + ' min (bench bar 28)';
    if (share != null && share < 0.6 && !(proj >= 28)) return 'started ' + Math.round(share * 100) + '% of last 5';
    if (p.ctx && p.ctx.min_flag_down) return 'minutes trending down';
    var mins = (p.mins || []).filter(function (x) { return x != null && x > 0; });
    if (mins.length >= 7) {
      var last2 = mins.slice(-2), prior = mins.slice(-7, -2);
      var a2 = last2.reduce(function (a, b) { return a + b; }, 0) / 2;
      var ap = prior.reduce(function (a, b) { return a + b; }, 0) / prior.length;
      if (ap > 0 && a2 < ap * 0.75 && a2 < 26)
        return 'minutes crash: last-2 avg ' + fmt(a2) + ' vs prior-5 ' + fmt(ap);
      var l5 = mins.slice(-5);
      if (Math.max.apply(null, l5) - Math.min.apply(null, l5) >= 18 && Math.min.apply(null, l5) < 20)
        return 'unstable bench minutes: last-5 range ' + fmt(Math.min.apply(null, l5)) + '-' + fmt(Math.max.apply(null, l5));
    }
    return null;
  }

  /* Dec 20, 2026 mechanical-cut gate (implemented Dec 22 after headline
     26-28, -12.9% ROI): auto-cut from headline picks/cards/Cow's Play and
     fill legs, no exceptions, never an anchor. A soft matchup, big name,
     high edge or stretch label does not override a cut. Unders stay in the
     raw board labeled app-only. Extreme single-stat (reb/ast/RA) exception,
     defined: gap >=20% AND L10 hit >=70% AND softest-6 matchup (DvP rank
     >=25 of 30) AND starter with projected 30+ min AND spread <8.5. */
  function illnessFlag(p) {
    var texts = [];
    if (p.status) texts.push(typeof p.status === 'string' ? p.status : (p.status.s || '') + ' ' + (p.status.note || ''));
    [p.illness, p.practice, p.practice_status, p.ctx && p.ctx.illness,
     p.ctx && p.ctx.practice_status].forEach(function (x) { if (x) texts.push(String(x)); });
    var name = String(p.player || '').toLowerCase();
    [].concat((p.ctx && p.ctx.inj_notes) || [], p.inj_notes || []).forEach(function (n) {
      if (typeof n === 'string' && name && n.toLowerCase().indexOf(name) >= 0) texts.push(n);
    });
    var t = texts.join(' ');
    return /illness|ill\b|limited (in )?practice|did not practice|\bdnp\b|chest\/illness/i.test(t)
      ? 'illness/DNP/limited practice week: mechanical cut, soft matchup does not override' : null;
  }
  /* Dec 26, 2026 miss fix: a player in his first game back from a long
     absence / on a minutes restriction is WAIT, not a pick (Caleb Wilson
     returned after 20 missed games, bench 22 min, rebound leg died).
     Confirmed starter with 30+ projected minutes is the only exception.
     Dec 29, 2026 miss fix: Wilson was headline again in his SECOND game
     back (bench, 18:35, o12.5 pts died at 8) because the note phrasing
     missed the narrow regex, and Lillard headlined on a stated minutes
     restriction under the starter-30+ exception (played 25:50; won, but
     the projection was fiction). So: ramp-up phrasings (second/third
     game back, working his way back, easing/ramping back, limited
     minutes) count as return flags, and an explicit minutes
     restriction/limit/cap overrides the starter exception -- a stated
     limit means projected minutes cannot be trusted at 30+. */
  function returnFlag(p) {
    var texts = [];
    if (p.status) texts.push(typeof p.status === 'string' ? p.status : (p.status.s || '') + ' ' + (p.status.note || ''));
    var name = String(p.player || '').toLowerCase();
    [].concat((p.ctx && p.ctx.inj_notes) || [], p.inj_notes || []).forEach(function (n) {
      if (typeof n === 'string' && name && n.toLowerCase().indexOf(name) >= 0) texts.push(n);
    });
    var t = texts.join(' ');
    var restricted = /minutes restriction|minutes limit|minutes cap|minute restriction|minute limit|limited minutes|on a (minutes )?limit|restricted minutes|minutes[- ]managed|managed minutes|monitor(ed)? (his )?minutes|eased back/i.test(t);
    var returning = /returning from|return from|first game back|second game back|third game back|games? back from|working (his |her |their )?way back|easing back|ramping (back|up)|ramp[- ]up|back in (the )?lineup|cleared to return|missed \d+ (straight )?games|missed the (last|previous)|available after missing|back after missing|returns? (tonight|today|from)/i.test(t);
    /* Structured return fields when the feed supplies them (Jan 1, 2027
       Eason: available off the bench after missing two, minutes-managed
       risk carried no ramp phrasing the regex could see). First two
       games back after any absence is WAIT. */
    var c = p.ctx || {};
    var gamesBack = c.games_back != null ? c.games_back : p.games_back;
    var missed = c.missed_games != null ? c.missed_games : p.missed_games;
    if (gamesBack != null && gamesBack <= 2 && (missed == null || missed >= 1)) returning = true;
    if (c.minutes_managed || p.minutes_managed || c.minutes_restriction) restricted = true;
    /* Dec 30, 2026 miss fix: Shamet headlined twice (PRA+PA, both died)
       as a reserve in his first games back from a calf absence; chat cut
       him, the app did not, because the feed note carried only the injury
       tag (calf, available), no ramp phrasing. A body-part injury tag on
       a non-starter / sub-30 projection is a return-ramp WAIT; a confirmed
       starter at 30+ keeps the exception below. */
    var injuryTag = /\b(calf|hamstring|ankle|knee|groin|quad|achilles|foot|hip|back|shoulder|wrist|hand|elbow|oblique|adductor|toe)\b/i.test(t) &&
      /available|probable|questionable|game[- ]time|will play|good to go/i.test(t);
    if (!restricted && !returning && !injuryTag) return null;
    var pm = p.pm || (p.ctx && p.ctx.pm);
    /* Dec 31, 2026 clarification: second game back stays WAIT unless 30+
       minutes are CONFIRMED, not projected. Exception needs an explicit
       confirmed-starter flag from the feed, not a projection. */
    if (!restricted && p.ctx && p.ctx.starter && pm && pm.proj >= 30 &&
        (p.ctx.starter_confirmed || p.starting_confirmed)) return null;
    return 'WAIT: return-from-absence/minutes restriction, first games back are not a pick (mechanical cut)';
  }
  function mechanicalCuts(p, side, hr, gap) {
    var cuts = [], a = p.allowed, pm = p.pm || (p.ctx && p.ctx.pm);
    var spread = Math.abs((p.ctx && p.ctx.spread) || 0);
    if (side === 'under') cuts.push('under: app-only, never headline/card (overs-only)');
    var ill = illnessFlag(p); if (ill) cuts.push(ill);
    if (side === 'over') { var ret = returnFlag(p); if (ret) cuts.push(ret); }
    var mr = minutesRisk(p); if (mr) cuts.push('minutes risk (' + mr + '): mechanical cut');
    var pbm = positionBucketMismatch(p); if (pbm && side === 'over') cuts.push(pbm);
    if (side === 'over' && a && a.rank != null && a.n >= 20 && a.rank <= 6)
      cuts.push('elite positional defense: ' + p.opp + ' v2.2 rank ' + (a.n + 1 - a.rank) + ' of ' + a.n +
        ' (1 = most allowed) vs ' + p.pos + ' ' + p.label.toLowerCase() + ' (6 stingiest, mechanical cut, matchup-first)');
    /* Adjacent bucket flip (Dec 28 White/Tatum, hardened Jan 1): if the
       adjacent position bucket is elite-stingy for this stat, the soft
       listed-bucket rank cannot carry the leg. */
    if (side === 'over' && p.allowed_adj && p.allowed_adj.rank != null &&
        p.allowed_adj.n >= 20 && p.allowed_adj.rank <= 6)
      cuts.push('elite positional defense (adjacent bucket): matchup flips soft to elite-stingy at the adjacent position, mechanical cut');
    if (gap < 0.15) cuts.push('projection gap ' + Math.round(gap * 100) + '% under the 15% mechanical bar');
    if (SINGLE[p.stat]) {
      var extreme = gap >= 0.20 && hr.rate >= 0.7 && a && a.rank >= 25 &&
        p.ctx && p.ctx.starter && pm && pm.proj >= 30 && spread < 8.5;
      if (!extreme) cuts.push('rebound/assist-only leg without the extreme exception ' +
        '(needs gap >=20%, hit >=70%, v2.2 DvP rank 1-6 softest, starter 30+ proj min, spread <8.5)');
      if (spread >= 8.5) cuts.push('assist/rebound leg at spread ' + fmt(spread) + ' (blowout mechanical cut)');
    }
    if (side === 'over' && p.lg === 'nba' && a && a.rank != null && a.n >= 20 && a.rank < a.n - 9)
      cuts.push('matchup not v2.2 rank 1-10: ' + p.opp + ' v2.2 rank ' + (a.n + 1 - a.rank) + ' of ' + a.n +
        ' (1 = most allowed) vs ' + p.pos + ' ' + p.label.toLowerCase() + ' (overs need v2.2 rank 1-10)');
    if (side === 'over' && (p.stat === 'points' || p.stat === 'rebounds') && (p.vals || []).length >= 5) {
      var l3v = p.vals.slice(-3), l3a = l3v.reduce(function (x, y) { return x + y; }, 0) / l3v.length;
      if (!(l3a > p.line) || hr.rate < 0.7)
        cuts.push('form filter: L3 avg ' + fmt(l3a) + ' vs line ' + fmt(p.line) +
          ', L10 hit ' + hr.h + '/' + hr.n + ' (points/rebounds overs need L3 above line AND >=70% L10)');
    }
    /* Dec 26, 2026 Christmas fix: a leg whose minutes/usage depend on a
       questionable/returning teammate is WAIT, never carded on the
       optimistic branch (bench leg died when the returning starter
       cleared; starter usage trimmed when the Q star played). Top-2-usage
       Q/returning teammate cuts any over; a rotation (key_ret/debut)
       teammate cuts a non-starter or unstable-minutes leg. */
    if (side === 'over' && p.lg === 'nba' && p.ctx) {
      var qTop = (p.ctx.top2 || []).filter(function (t) {
        return t && (t.state === 'questionable' || t.state === 'returning'); });
      var qRot = [].concat(p.ctx.key_ret || [], p.ctx.debut || [])
        .map(function (e) { return Array.isArray(e) ? e[0] : (e && e.name); }).filter(Boolean);
      var unstable = !p.ctx.starter || (p.ctx.starter_share != null && p.ctx.starter_share < 0.6) ||
        (pm && pm.low != null && pm.high != null && pm.high - pm.low >= 10);
      if (qTop.length)
        cuts.push('WAIT: top-usage teammate ' + qTop.map(function (t) { return t.name; }).join(', ') +
          ' questionable/returning: minutes/usage depend on his status (mechanical cut)');
      else if (qRot.length && unstable)
        cuts.push('WAIT: rotation teammate ' + qRot.join(', ') +
          ' questionable/returning and this leg is bench/unstable-minutes: role depends on his status (mechanical cut)');
    }
    if (p.lg === 'nba' && (!pm || pm.proj == null))
      cuts.push('WAIT: projected minutes unclear in feed, not a pick');
    if (p.stat === 'threes' && side === 'over' && (p.proj || 0) < 2.6)
      cuts.push('threes leg without volume: projected ' + fmt(p.proj || 0) + ' made (bar 2.6)');
    if (isStealsBlocks(p)) cuts.push('steals/blocks are never carded');
    if (isBanned(p)) cuts.push('banned player');
    return cuts;
  }

  /* Cow-adjusted chips: the softened rebound/assist rule and blowout downgrade
     turn two old hard fails into warnings when the leg still earns its place. */
  function adjustedChips(p, side, m) {
    var hr = hitRate(p, side, p.line), gap = gapAt(p, side, p.line);
    var spread = Math.abs((p.ctx && p.ctx.spread) || 0);
    return m.F.concat(m.H).map(function (f) {
      var c = {id: f.id, name: f.name, pass: f.pass, warn: !!f.warn, note: f.note};
      if (f.pass === false && f.id === 'H2' && hr.rate >= 0.7 && gap >= 0.20 && !minutesRisk(p)) {
        c.pass = true; c.warn = true;
        c.note = 'Softened rule: ' + hr.h + '/' + hr.n + ' hit rate and ' + Math.round(gap * 100) + '% gap with confirmed minutes earns the leg; it still ranks below points/threes/combos.';
      }
      if (f.pass === false && f.id === 'F8' && SINGLE[p.stat] && spread >= 8.5 && /blowout|spread/i.test(f.note || '')) {
        c.pass = true; c.warn = true;
        c.note = 'Blowout downgrade, not a fail: spread ' + fmt(spread) + ' puts late minutes at risk for a ' + p.label.toLowerCase() + ' leg. ' + f.note;
      }
      if (f.id === 'F3' && (f.pass === false || (p.allowed && p.allowed.rank != null && p.allowed.n >= 20 && p.allowed.rank <= 6))) {               // matchup-first: elite rank<=6 cuts in mechanicalCuts
        var elite = p.allowed && p.allowed.rank != null && p.allowed.n >= 20 && p.allowed.rank <= 6;
        c.pass = !elite; c.warn = !elite;
        c.note = (elite ? 'Elite positional defense (mechanical cut): ' : 'Matchup flag: ') + f.note;
      }
      return c;
    });
  }

  /* Jan 1, 2027 overhaul (Alejandro: "matchup usage and injuries should
     be priority... it goes by the last 10 games only"). Priority score
     0-100: matchup (exact-stat DvP) 35, role/minutes/usage 30, injury
     context (own + teammate funnel + opponent outs) 20, form 15.
     Form is confirmation only: L5/L10 median and floor vs the line, and
     a hot L10 into an elite matchup or low minutes cannot headline --
     elite DvP and minutes risk stay mechanical cuts above this score. */
  function priorityScore(p, side, hr) {
    var c = p.ctx || {}, pm = p.pm || c.pm, a = p.allowed;
    var parts = {matchup: 0, role: 0, injury: 0, form: 0}, flags = [];
    if (a && a.rank != null && a.n >= 2) {
      var soft = (a.rank - 1) / (a.n - 1);
      parts.matchup = (side === 'over' ? soft : 1 - soft) * 35;
      var shares = c.shares ? Object.keys(c.shares).filter(function (k) { return c.shares[k] > 0.15; }) : [];
      if ((c.hybrid || shares.length > 1) && !p.allowed_adj) {
        parts.matchup *= 0.8;
        flags.push('adjacent position bucket unverified (hybrid role): matchup discounted');
      }
      if (p.allowed_adj && p.allowed_adj.rank != null && p.allowed_adj.n >= 20 &&
          p.allowed_adj.rank <= 6 && side === 'over')
        flags.push('adjacent bucket is elite-stingy: matchup claim pulled');
    } else { parts.matchup = 10; flags.push('matchup rank unverified: neutral-low, not soft'); }
    var projMin = pm && pm.proj;
    if (p.lg === 'nba') {
      parts.role += projMin != null ? clamp((projMin - 20) / 16, 0, 1) * 16 : 0;
      parts.role += c.starter ? 6 : (projMin >= 28 ? 3 : 0);
      if (c.usg != null) parts.role += clamp((c.usg - 12) / 18, 0, 1) * 8;
      else { parts.role += 3; flags.push('usage unverified in feed: role scored on minutes/starter only'); }
      if (c.competition) parts.role -= 3;
      if (c.min_flag_down) parts.role -= 4;
    } else parts.role = 18;
    var mates = teammatesOut(p);
    parts.injury = 8 + Math.min(mates.n, 3) * 2 - (mates.n >= 4 ? 2 : 0);
    var oppOut = 0;
    [].concat(c.inj_notes || [], p.inj_notes || []).forEach(function (n) {
      var m = typeof n === 'string' && n.match(/opponent missing:\s*([^;]+)/i);
      if (m) oppOut = Math.max(oppOut, m[1].split(',').length);
    });
    parts.injury += Math.min(oppOut, 3) * 1.5;
    (c.top2 || []).forEach(function (t) {
      if (!t) return;
      if (t.state === 'out') parts.injury += 2;
      else if (t.state === 'questionable' || t.state === 'returning') parts.injury -= 4;
    });
    if (statusBlocked(p)) parts.injury -= 8;
    else parts.injury += 2;
    parts.injury = clamp(parts.injury, 0, 20);
    var vals = (p.vals || []).slice(-10), l5 = vals.slice(-5);
    function med(v) { if (!v.length) return null; var s = v.slice().sort(function (x, y) { return x - y; });
      var m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
    var med10 = med(vals), med5 = med(l5);
    var floor = vals.length ? vals.slice().sort(function (x, y) { return x - y; })[Math.floor(vals.length / 4)] : null;
    if (p.line > 0 && med10 != null) {
      parts.form = hr.rate * 6 +
        clamp((med10 / p.line - 0.85) / 0.30, 0, 1) * 5 +
        clamp(((med5 != null ? med5 : med10) / p.line - 0.85) / 0.30, 0, 1) * 4;
      if (med5 != null && med5 < p.line) parts.form = Math.min(parts.form, 6);
      if (floor != null && floor < p.line * 0.6) parts.form = Math.min(parts.form, 8);
    }
    parts.role = clamp(parts.role, 0, 30);
    var total = r1(parts.matchup + parts.role + parts.injury + parts.form);
    return {total: total, parts: {matchup: r1(parts.matchup), role: r1(parts.role),
      injury: r1(parts.injury), form: r1(parts.form)}, flags: flags,
      med5: med5, med10: med10, floor: floor};
  }

  function evaluate(p, side) {
    var m = p.m[side]; if (!m) return null;
    var hr = hitRate(p, side, p.line), gap = gapAt(p, side, p.line);
    var chips = adjustedChips(p, side, m);
    var decisive = chips.filter(function (c) { return c.pass !== null; });
    var passes = decisive.filter(function (c) { return c.pass === true; }).length;
    var fails = decisive.filter(function (c) { return c.pass === false; });
    var mu = matchup(p, side), trig = trigger(p, side), mr = minutesRisk(p);
    var fm = finalMath(p, side);
    var edge = fm.edge; /* Final % edge, uncapped; min-edge gate below */
    var l3 = (p.vals || []).slice(-3), l3avg = l3.length ? l3.reduce(function (a, b) { return a + b; }, 0) / l3.length : null;
    var trendOk = l3avg == null ? null : (side === 'over' ? l3avg > p.line : l3avg < p.line);
    var steam = p.steam && p.steam.steam ? 1.5 : 0;         // market moving with us, small credit
    var juice = (m.odds != null && m.odds < -160) ? Math.min(8, (-m.odds - 160) / 12) : 0;

    /* Jan 1, 2027: priority (matchup/role/injury/form 35/30/20/15) is
       85% of raw; edge+gap share the last 15%. The old raw was 28% L10
       hit rate + 20% gap + 24% chips with matchup worth +-8 points, so
       hot form into bad spots headlined. Chips stay as gates/flags. */
    var prio = priorityScore(p, side, hr);
    var raw = 0.85 * prio.total
      + 7.5 * ((clamp(edge / EDGE_CAP, -1, 1) + 1) / 2)
      + 7.5 * clamp(gap / 0.30, 0, 1);
    raw = raw * (0.92 + 0.08 * (NOISE[p.stat] != null ? NOISE[p.stat] : 0.90)) + steam - juice
      - 1 * chips.filter(function (c) { return c.warn; }).length
      + (trendOk === true ? 1 : trendOk === false ? -2 : 0);
    /* Threes variance penalty (Dec 16 lesson: Castle 0, Siakam 1, Clowney 1,
       Kenrich 0 killed cards while top picks hit). Elite volume (proj 3.4+
       made) escapes; ordinary volume pays, low volume pays more. */
    if (p.stat === 'threes' && side === 'over')
      raw -= (p.proj || 0) >= 3.4 ? 0 : (p.proj || 0) >= 2.6 ? 4 : 8;
    /* Blowout gate tightened Dec 16: spread 8.5+ downgrades EVERY market for
       a favored starter (late minutes die), hardest on reb/ast/RA. */
    var spreadTeam = (p.ctx && p.ctx.spread) || 0;
    if (Math.abs(spreadTeam) >= 8.5 && side === 'over') {
      raw -= SINGLE[p.stat] ? 6 : 3.5;
      if (spreadTeam <= -8.5 && p.ctx && p.ctx.starter) raw -= 2;  // favored starter sits late
    }
    if (p.line <= 0.5) raw -= 8;                       // tiny-line markets are filler, never headline legs
    if (gap > 0.60) raw -= 5;                          // gap too good: stale role/news until verified

    /* Hard gates: banned, steals/blocks, cold-shooter under, minutes risk,
       trigger fail, juice without the extra edge to pay for it. */
    var gates = mechanicalCuts(p, side, hr, gap);
    if (BANNED.some(function (re) { return re.test(p.player); }) && gates.indexOf('banned player') < 0) gates.push('banned player');
    if (/steal|block/i.test(p.stat + ' ' + p.label) && gates.indexOf('steals/blocks are never carded') < 0) gates.push('steals/blocks are never carded');
    if (side === 'under' && chips.some(function (c) { return c.id === 'H3' && c.pass === false; })) gates.push('cold-shooter under');
    if (mr && !gates.some(function (g) { return /minutes risk/.test(g); })) gates.push('minutes risk (' + mr + '): a flag here is a drop');
    if (!trig.passes) gates.push('trigger fail at ' + fmt(p.line) + (trig.play != null ? ' (playable ' + fmt(trig.play) + ')' : ''));
    if (m.odds != null && m.odds < -130 && edge < 0.04) gates.push('juice ' + m.odds + ' without +4 pts of edge to pay for it (headline juice cap -130)');
    /* v2.3 price discipline (strict): -149..-130 needs edge>=8%; strict
       cap -170 / floor +130; coin-flip strict needs Final>=60% (named
       market-wrong reason is chat-only, engine cannot verify it). */
    if (side === 'over' && m.odds != null && m.odds <= -130 && m.odds >= -149 && edge < 0.08)
      gates.push('v2.3 price: ' + m.odds + ' needs edge >=8% (have ' + r1(edge * 100) + '%)');
    if (side === 'over' && m.odds != null && (m.odds < -170 || m.odds > 130))
      gates.push('v2.3 price: ' + m.odds + ' outside strict cap -170 / floor +130');
    if (side === 'over' && isCoinFlip(m.odds) && fm.final_p < 0.60)
      gates.push('v2.3 coin-flip price ' + m.odds + ': strict needs Final>=60% + named market-wrong reason (Final ' + Math.round(fm.final_p * 100) + '%)');
    /* v2.3 combos surcharge: edge>=8% + gap>=20% until n=50 (same-player
       points comparison is chat-only). RA/reb/ast stretch edge>=8%. */
    if (side === 'over' && COMBO[p.stat] && !(edge >= 0.08 && gap >= 0.20))
      gates.push('v2.3 combo surcharge: combos need edge >=8% + gap >=20% (edge ' + r1(edge * 100) + '%, gap ' + Math.round(gap * 100) + '%)');
    if (fm.recheck) gates.push('RECHECK: model ' + Math.round(fm.model_p * 100) + '% vs market ' +
      Math.round(fm.market_p * 100) + '% differ >20pp, hunt missed news/minutes first');
    if (edge < 0.05) gates.push('below 5% min edge: Final ' + Math.round(fm.final_p * 100) +
      '% edge ' + (edge >= 0 ? '+' : '') + r1(edge * 100) + '% at ' + m.odds + ' (fair ' + fm.fair_odds + ')');
    /* Injury-inflated minutes (Alejandro Dec 15, Champagnie; softened
       Dec 17 at his order): an under on a starter whose team is missing 3+
       rotation players can die on minutes alone (30+). But Champagnie's
       unders hit Dec 15 (12 vs 17.5) and Dec 16 (15 vs 18.5) at big
       minutes, and Murray under 4.5 reb was excluded Dec 17 despite 13/13
       filters — minutes up does not mean production up. So: score penalty
       + honest risk flag, never exclusion. Penalty is small when the
       matchup favors the under a lot and/or the prop is genuinely good
       (strong edge + projection gap), large when matchup is neutral/fights
       or the edge is thin. Base 8 score points, scaled, capped 1..11. */
    var mates = teammatesOut(p), nOut = mates.n;
    var pmx = p.pm || (p.ctx && p.ctx.pm);
    var injMin = null;
    if (side === 'under' && p.ctx && p.ctx.starter && nOut >= 3 && pmx && pmx.high >= 30) {
      var muScale = mu.pts >= 2 ? 0.35 : mu.verdict === 'helps' ? 0.55
        : mu.verdict === 'fights' ? 1.4 : 1.0;
      var goodScale = (edge >= 0.04 && gap >= 0.25) ? 0.5
        : (edge >= 0.02 || gap >= 0.20) ? 0.75 : 1.15;
      var penalty = r1(clamp(8 * muScale * goodScale, 1, 11));
      injMin = {nOut: nOut, high: pmx.high, penalty: penalty,
        text: 'Injury-inflated minutes risk: ' + nOut + ' teammates out, minutes could hit ' +
          fmt(pmx.high) + ' — flagged and docked ' + fmt(penalty) + ' pts, not excluded' +
          (mu.verdict === 'helps' ? ' (matchup favors this under)' : '') + '.'};
    }
    if (p.status && p.status.s === 'Out') gates.push('listed Out');
    if (p.line < 2.5 && chips.some(function (c) { return c.id === 'F1' && c.pass === false; })) gates.push('tiny line without a real role');
    /* Dec 1 assist rule: floor of 4 in 8 of last 10, clear primary creator.
       A spiky 8,2,9,1 profile is not a 70% leg even if the average clears. */
    if (p.stat === 'assists' && side === 'over') {
      var floorHits = (p.vals || []).slice(-10).filter(function (x) { return x >= 4; }).length;
      if ((p.vals || []).length >= 8 && floorHits < 8) gates.push('assist floor fails: 4+ in only ' + floorHits + '/10 (bar 8/10)');
      if (chips.some(function (c) { return c.id === 'F4' && c.pass === false; })) gates.push('not the clear primary creator: teammate competition splits assists');
      if (p.ctx && p.ctx.ast_l10 != null && p.ctx.ast_l10 < 5)
        gates.push('not a clear primary creator: ' + fmt(p.ctx.ast_l10) + ' assists L10 (proxy bar 5+)');
    }
    /* NFL: run game + receptions prioritized (Alejandro Nov 22); passing
       volume legs carry weather risk the feed cannot verify. */
    if (p.lg === 'nfl' && /rushing|receptions|carries/.test(p.stat)) raw += 2;
    if (p.lg === 'nfl' && /passing|completions|attempts/.test(p.stat)) raw -= 2;

    var tier, score;
    if (gates.length) { tier = 'Excluded'; score = Math.min(r1(raw), 59); }
    else if (fails.length === 0) { tier = 'Clean'; score = r1(clamp(80 + 0.20 * raw, 80, 100)); }
    else if (fails.some(function (c) { return c.id === 'F1' || c.id === 'F2'; })) { tier = 'Capped'; score = Math.min(r1(raw), 69); }
    else { tier = 'Minor fail'; score = r1(clamp(70 + 0.09 * raw, 70, 79.9)); }
    if (injMin && !gates.length) score = r1(score - injMin.penalty);
    /* Matchup-first ranking (Dec 20 Lamb/Corum): soft-unit legs must
       actually outrank name/volume into strong units, so matchup moves
       the final score, not just raw. Rank >=25 softest-6: +3; rank 7-10
       strong (not elite-cut): -3; scaled mu.pts on top. */
    if (!gates.length && side === 'over' && p.allowed && p.allowed.rank != null) {
      score = r1(clamp(score + mu.pts * 1.5 +
        (p.allowed.rank >= 25 ? 3 : p.allowed.rank <= 10 ? -3 : 0), 0, 98));
    }
    /* Regime-change under ceiling (Dec 17: Flemings under ranked #1 with
       Johnson/McCollum out; the new regime, not the old sample, sets his
       minutes/usage). Broader than injMin: any under with 3+ counted
       teammates out is capped at score 88 and rank-capped outside the
       top 2, unless the matchup helps strongly (mu.pts >= 2.5). It is a
       ceiling, not an exclusion: the leg can still make picks at 3+. */
    var regime = null;
    if (side === 'under' && nOut >= 3) {
      var strongMu = mu.verdict === 'helps' && mu.pts >= 2.5;
      regime = {nOut: nOut, names: mates.names, excluded: mates.excluded,
        cap: 88, rankCap: strongMu ? null : 2, exempt: strongMu,
        text: strongMu
          ? 'Regime-change under: ' + nOut + ' teammates out (' + mates.names.join(', ') +
            '), but the matchup helps strongly (+' + fmt(mu.pts) + ' pts), so no score/rank cap.'
          : 'Regime-change under ceiling: ' + nOut + ' teammates out (' + mates.names.join(', ') +
            ') inflates minutes/usage beyond the sample; score capped at 88 and rank capped ' +
            'outside the top 2 (matchup does not help strongly enough to exempt it).'};
      if (!strongMu && !gates.length) score = Math.min(score, 88);
    }
    /* Stretch labeling: below the top-pick cliff (score <90) or near/below
       the picks floor (p 55%, edge +2). Named reason, no Kelly stake. */
    var stretchReasons = [];
    if (score < 90) stretchReasons.push('score ' + fmt(score) + ' below 90');
    if (edge < 0.05) stretchReasons.push('edge ' + (edge >= 0 ? '+' : '') + r1(edge * 100) + '% below the 5% min');
    else if (edge < 0.08) stretchReasons.push('edge +' + r1(edge * 100) + '% near the 5% min');

    /* Points-only calibration leak (log Dec 26: 10-12 vs 56.4 FINAL, n=22):
       no formula change on that sample, but a points leg earns A only on a
       wide gap + softest-5 matchup + fat edge; otherwise capped at B. */
    /* v2.3: edge >8% = re-verify, never A on edge alone; threes B at
       -130 or shorter w/ volume+form, weakest/C at -140 or shorter. */
    var reverify = edge > 0.08;
    var conf = (!gates.length && !reverify && gap >= (p.stat === 'points' ? 0.25 : 0.20) &&
        p.allowed && p.allowed.rank >= 26 && edge >= 0.05) ? 'A'
      : (!gates.length && edge >= 0.05 && fails.length <= 1) ? 'B' : 'C';
    if (p.stat === 'threes' && side === 'over' && !gates.length) {
      if (m.odds != null && m.odds <= -140) conf = 'C';
      else if (m.odds != null && m.odds <= -130 && (p.proj || 0) >= 2.6 && hr.rate >= 0.6 && conf === 'C') conf = 'B';
      if (conf === 'A') conf = 'B';
    }
    /* v2.3 best-available eligibility: loosened flagged gates, hard cuts
       intact. Form 6/10+median, gap 10% (single-stat 15%), matchup
       v2.3 rank 11-15 flagged / 16-20 weakest, bench 24+ stable,
       blowout 8.5-10.5 flagged, edge>=0. Combo surcharge still applies. */
    var v23flags = [], bestOk = side === 'over' && !isBanned(p) && !isStealsBlocks(p) &&
      !statusBlocked(p) && p.line > 0.5 && edge >= 0;
    if (reverify) v23flags.push('RE-VERIFY: claimed edge >8% (log: edge>=8% hit 38.6%)');
    if (isCoinFlip(m.odds)) v23flags.push('coin-flip price ' + m.odds + ': ranking/stake penalty in best-available (strict: max 1, never weakest)');
    if (p.stat === 'threes' && m.odds != null && m.odds <= -140) v23flags.push('threes at ' + m.odds + ': weakest leg only');
    if (bestOk) {
      var hardRe = /illness|WAIT:|elite positional|position bucket|banned player|steals\/blocks|threes leg without|app-only/;
      if (gates.some(function (g) { return hardRe.test(g); })) bestOk = false;
      var med = medianVal(p);
      if (!(hr.rate >= 0.6 && med != null && med > p.line)) bestOk = false;
      else if (hr.rate < 0.7) v23flags.push('best-available form ' + hr.h + '/' + hr.n + ' + median ' + fmt(med) + ' (strict needs 7/10)');
      var needBest = SINGLE[p.stat] ? 0.15 : 0.10;
      if (gap < needBest) bestOk = false;
      else if (gap < needGap(p.stat)) v23flags.push('best-available gap ' + Math.round(gap * 100) + '% (strict ' + Math.round(needGap(p.stat) * 100) + '%)');
      if (p.allowed && p.allowed.rank != null && p.allowed.n >= 20) {
        var v23rank = p.allowed.n + 1 - p.allowed.rank;
        if (v23rank > 20) bestOk = false;
        else if (v23rank >= 16) v23flags.push('matchup rank ' + v23rank + ': weakest-leg zone 16-20');
        else if (v23rank >= 11) v23flags.push('matchup rank ' + v23rank + ' flagged (strict 1-10)');
      } else v23flags.push('matchup rank unverified');
      var pmB = p.pm || (p.ctx && p.ctx.pm);
      if (p.lg === 'nba') {
        if (!pmB || pmB.proj == null || pmB.proj < 24) bestOk = false;
        else if (mr && !/bench role|projected .* min \(bar 26\)/.test(mr)) bestOk = false;
        else if (mr) v23flags.push('best-available bench ' + fmt(pmB.proj) + ' proj min (strict bench 28+)');
      }
      var spB = Math.abs((p.ctx && p.ctx.spread) || 0);
      if (SINGLE[p.stat] && spB > 10.5) bestOk = false;
      else if (spB >= 8.5) v23flags.push('blowout spread ' + fmt(spB) + ' flagged (best-available to 10.5)');
      if (COMBO[p.stat] && !(edge >= 0.08 && gap >= 0.20))
        v23flags.push('combo surcharge missed (edge ' + r1(edge * 100) + '%, gap ' + Math.round(gap * 100) + '% vs 8%/20%): ranking/stake penalty in best-available, strict cut stands');
      if (edge < 0.05) v23flags.push('best-available edge ' + r1(edge * 100) + '% below strict 5%');
    }
    var v23penalty = (isCoinFlip(m.odds) ? 4 : 0) +
      (COMBO[p.stat] && !(edge >= 0.08 && gap >= 0.20) ? 4 : 0) +
      (edge < 0 ? 4 : edge < 0.05 ? 2 : 0) + v23flags.length;
    /* Jan 1, 2027 fill-pool tightening: the old fill admitted any leg
       not illness/WAIT/elite/banned -- minutes-risk, matchup rank 21-24,
       negative edge, sub-24-minute bench and form-dead legs filled Best
       Available (Eason/Risacher class). Loosening now stops at: proj
       minutes 24+, no minutes crash/unstable/down, matchup rank 1-20,
       L10 hit 5/10+ with L5 median at least 95% of the line, gap >=-5%,
       edge >=-2%, single-stat spread <=10.5. Hard cuts never loosen. */
    var pmF = p.pm || (p.ctx && p.ctx.pm);
    var rankF = (p.allowed && p.allowed.rank != null && p.allowed.n >= 20)
      ? p.allowed.n + 1 - p.allowed.rank : null;
    var v23fill = side === 'over' && !isBanned(p) && !isStealsBlocks(p) &&
      !statusBlocked(p) && p.line > 0.5 && edge >= -0.02 && gap >= -0.05 &&
      hr.rate >= 0.5 && (prio.med5 == null || prio.med5 >= p.line * 0.95) &&
      (rankF == null || rankF <= 20) &&
      (p.lg !== 'nba' || (pmF && pmF.proj >= 24)) &&
      !(mr && /crash|unstable|trending down/.test(mr)) &&
      !(SINGLE[p.stat] && Math.abs((p.ctx && p.ctx.spread) || 0) > 10.5) &&
      !gates.some(function (g) { return /illness|WAIT:|elite positional|position bucket|banned player|steals\/blocks|threes leg without|app-only|listed Out/.test(g); });
    prio.flags.forEach(function (f) { if (v23flags.indexOf(f) < 0) v23flags.push(f); });
    /* Stale DvP cannot support a grade-A matchup claim: snapshot older
       than 10 days (or undated) caps confidence at B. */
    var dvpDate = (p.allowed && (p.allowed.asof || p.allowed.date)) ||
      (p.ctx && p.ctx.dvp_date) || null;
    var dvpStale = !dvpDate || (p.start && (Date.parse(p.start) - Date.parse(dvpDate)) > 10 * 864e5);
    if (dvpStale && conf === 'A') conf = 'B';
    return {side: side, score: score, raw: r1(raw), tier: tier, gates: gates,
      model_p: fm.model_p, market_p: fm.market_p, final_p: fm.final_p,
      fair_odds: fm.fair_odds, walk_away_odds: fm.walk_away_odds,
      walk_away_line: trig.play, confidence: conf, recheck: fm.recheck,
      prob_method: fm.method, push_p: fm.push_p, mechanical: gates.filter(function (g) { return /mechanical|app-only|elite positional|rebound\/assist-only|threes leg without|blowout mechanical|WAIT:/.test(g); }), app_only: side === 'under', chips: chips,
      passes: passes, decisive: decisive.length, fails: fails, matchup: mu, trigger: trig,
      hit: hr, gap: gap, edge: edge, p: m.p, trendOk: trendOk, l3avg: l3avg, minutesRisk: mr,
      priority: prio.total, priority_parts: prio.parts, med5: prio.med5, med10: prio.med10,
      dvp_stale: dvpStale, dvp_date: dvpDate,
      injMin: injMin, regime: regime, matesOut: mates,
      stretch: stretchReasons.length > 0,
      stretch_reason: stretchReasons.length ? stretchReasons.join('; ') : null,
      v23: {flags: v23flags, best_eligible: bestOk, fill_eligible: v23fill, penalty: v23penalty, price_band: priceBand(m.odds),
        coin_flip: isCoinFlip(m.odds), combo: !!COMBO[p.stat], reverify: reverify,
        shadow_p: Math.max(0, fm.final_p - 0.075)},
      eligible: !gates.length && edge >= 0.05};
  }

  function reason(p, ev) {
    var m = p.m[ev.side], bits = [];
    var pm = p.pm || (p.ctx && p.ctx.pm);
    if (p.lg === 'nba' && pm && pm.proj != null)
      bits.push((p.ctx && p.ctx.starter ? 'Starting, ' : 'Rotation, ') + 'projected ' + fmt(pm.proj) + ' min');
    if (p.ctx && p.ctx.usg) bits.push(fmt(p.ctx.usg) + '% usage');
    bits.push(ev.hit.h + '/' + ev.hit.n + ' last 10 at this number, averaging ' + fmt(p.avg.l10) + ' vs the ' + fmt(p.line) + ' line');
    if (ev.l3avg != null) bits.push('last-3 average ' + fmt(ev.l3avg) + (ev.trendOk ? ' trending the right way' : ' trending against it'));
    bits.push('projection ' + fmt(p.proj) + ' (' + (ev.gap >= 0 ? '+' : '') + Math.round(ev.gap * 100) + '% gap)');
    if (ev.priority_parts) bits.push('priority ' + fmt(ev.priority) + ' (matchup ' + fmt(ev.priority_parts.matchup) +
      '/35, role/usage ' + fmt(ev.priority_parts.role) + '/30, injuries ' + fmt(ev.priority_parts.injury) +
      '/20, form ' + fmt(ev.priority_parts.form) + '/15)');
    var inj = ((p.ctx && p.ctx.inj_notes) || []).filter(function (n) { return /missing|returning|Out/i.test(n); })[0];
    var s = bits.join('; ') + '. ' + ev.matchup.text;
    if (inj) s += ' Injury context: ' + inj.replace(/\.$/, '') + '.';
    if (p.ctx && p.ctx.competition) s += ' Teammate competition: ' + (p.ctx.competition_note || 'shared stat') + '.';
    return s;
  }
  function risk(p, ev) {
    if (ev.gates.length) return ev.gates[0].charAt(0).toUpperCase() + ev.gates[0].slice(1) + '.';
    if (ev.regime && !ev.regime.exempt)
      return ev.regime.text + (ev.injMin ? ' ' + ev.injMin.text : '');
    if (ev.injMin) return ev.injMin.text;
    if (ev.fails.length) return 'Weakest point: ' + ev.fails[0].id + ' ' + ev.fails[0].name.toLowerCase() + '. ' + ev.fails[0].note;
    if (ev.matchup.verdict === 'fights') return 'The matchup fights it; if the role or minutes dip, this is the leg that dies.';
    if (SINGLE[p.stat]) return 'Noisy single stat: it dies first if the game blows out and starters sit.';
    return 'Ordinary variance in a noisy stat; re-check the line and injury report before tip.';
  }

  function tipWindow(startIso) {
    var h = new Date(startIso).toLocaleString('en-US', {hour: 'numeric', hour12: false, timeZone: 'America/New_York'});
    h = parseInt(h, 10);
    return h <= 20 ? 'early' : h < 22 ? 'mid' : 'late';
  }
  function decimal(odds) { return odds > 0 ? 1 + odds / 100 : 1 + 100 / -odds; }
  function american(dec) { return dec >= 2 ? Math.round((dec - 1) * 100) : -Math.round(100 / (dec - 1)); }

  /* ---- Dec 22, 2026 standing-prompt method (v6) ----
     Final % = 50% model + 50% market (both sides, margin removed) - 2.5pp (Parameters v2.2, Alejandro adopted Dec 27, 2026; supersedes Dec 24 40/60-5pp).
     Model % recomputed from projection + game-log variance: normal for
     points/combos, Poisson / negative-binomial (var>mean) for counting
     stats (rebounds/assists/3PM), blended 70/30 with smoothed L20 hit
     rate to shrink small samples. Market % = median same-book de-vig
     across p.books when available, else best-price pair de-vig.
     Edge = Final% x decimal - 1 (push mass on integer lines excluded
     from win prob). Min edge 5% props / 3% team; RECHECK when model
     and market differ >25pp props / >15pp team (v2.2). RANK: internal allowed.rank n=softest,1=toughest; v2.2 display rank=n+1-internal (1=most allowed). Gates use internal rank, functionally identical; display text converts. */
  var COUNTING = {rebounds: 1, assists: 1, threes: 1, ra: 1, steals: 1, blocks: 1};
  function phi(z) { var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989422804014327 * Math.exp(-z * z / 2);
    var pr = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z > 0 ? 1 - pr : pr; }
  function poissonCdf(k, lam) { var term = Math.exp(-lam), sum = term;
    for (var i = 1; i <= k; i++) { term *= lam / i; sum += term; } return sum; }
  function negbinCdf(k, mean, variance) { /* size r, prob q: var = mean/q */
    var q = clamp(mean / variance, 0.02, 0.98), r = mean * q / (1 - q);
    var term = Math.pow(q, r), sum = term;
    for (var i = 1; i <= k; i++) { term *= (r + i - 1) / i * (1 - q); sum += term; }
    return sum; }
  function modelProb(p, side) {
    var vals = (p.vals || []).slice(-20), proj = p.proj != null ? p.proj : p.line;
    var mean = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : proj;
    var variance = vals.length > 1
      ? vals.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (vals.length - 1) : null;
    var sd = p.sd || (variance ? Math.sqrt(variance) : Math.max(1, Math.sqrt(Math.max(proj, 1))));
    sd = Math.max(sd, 0.7);
    var dist, push = 0, whole = Math.abs(p.line - Math.round(p.line)) < 1e-9;
    if (COUNTING[p.stat] && p.lg === 'nba') {
      var k = Math.floor(p.line), lam = Math.max(proj, 0.05);
      var cdf = (variance && variance > lam && vals.length >= 8)
        ? negbinCdf(k, lam, variance) : poissonCdf(k, lam);
      dist = side === 'over' ? 1 - cdf : (whole ? poissonCdf(k - 1, lam) : cdf);
      if (whole) push = Math.max(0, cdf - poissonCdf(k - 1, lam));
    } else {
      dist = side === 'over' ? 1 - phi((p.line - proj) / sd) : phi((p.line - proj) / sd);
      if (whole) push = Math.max(0, phi((p.line + 0.5 - proj) / sd) - phi((p.line - 0.5 - proj) / sd));
    }
    var hits = vals.filter(function (x) { return side === 'over' ? x > p.line : x < p.line; }).length;
    var emp = vals.length ? (hits + 2.5) / (vals.length + 5) : 0.5;
    return {p: clamp(0.7 * dist + 0.3 * emp, 0.02, 0.98), dist: dist, push: push,
      method: COUNTING[p.stat] && p.lg === 'nba'
        ? (variance && variance > Math.max(proj, 0.05) && vals.length >= 8 ? 'negative-binomial' : 'Poisson')
        : 'normal'};
  }
  function marketProb(p, side) {
    var pairs = [];
    (p.books || []).forEach(function (b) {
      if (Array.isArray(b) && b[1] != null && b[2] != null)
        pairs.push([b[1], b[2]]); });
    if (!pairs.length && p.m && p.m.over && p.m.under &&
        p.m.over.odds != null && p.m.under.odds != null)
      pairs.push([p.m.over.odds, p.m.under.odds]);
    if (!pairs.length) return null;
    var devigs = pairs.map(function (pr) {
      var io = 1 / decimal(pr[0]), iu = 1 / decimal(pr[1]);
      return side === 'over' ? io / (io + iu) : iu / (io + iu); }).sort(function (a, b) { return a - b; });
    return devigs[Math.floor(devigs.length / 2)];
  }
  function finalMath(p, side) {
    var m = p.m[side], mod = modelProb(p, side), mkt = marketProb(p, side);
    if (mkt == null) mkt = m.fair != null ? m.fair : 1 / decimal(m.odds);
    var fin = Math.max(0.01, 0.5 * mod.p + 0.5 * mkt - 0.025); /* Parameters v2.2 adopted Dec 27, 2026 */
    var dec = decimal(m.odds);
    var edge = fin * (1 - mod.push) * dec + mod.push - 1; /* push returns stake */
    var needDec = 1.05 / Math.max(fin * (1 - mod.push), 0.01);
    return {model_p: mod.p, market_p: mkt, final_p: fin, edge: edge,
      fair_odds: american(1 / Math.max(fin, 0.01)),
      walk_away_odds: american(needDec), push_p: mod.push,
      method: mod.method, recheck: Math.abs(mod.p - mkt) > 0.25} /* v2.2 props RECHECK >25pp; team >15pp, no team model in engine */;
  }

  function buildCard(name, note, legs, minLegs) {
    if (legs.length < (minLegs || 2)) return null;
    var dec = 1, prob = 1, games = {}, teams = {};
    legs.forEach(function (p) {
      var m = p.m[p.side]; dec *= decimal(m.odds); prob *= (p.cow.final_p != null ? p.cow.final_p : m.p);
      games[p.game] = (games[p.game] || 0) + 1; teams[p.team] = (teams[p.team] || 0) + 1;
    });
    var corr = [];
    Object.keys(games).forEach(function (g) { if (games[g] > 1) corr.push(games[g] + ' legs from the same game: they rise and fall together, so the true chance is not the product below.'); });
    Object.keys(teams).forEach(function (t) { if (teams[t] > 1) corr.push(teams[t] + ' legs on ' + t + ': one bad team night sinks both.'); });
    var weakest = legs.slice().sort(function (a, b) { return a.cow.score - b.cow.score; })[0];
    return {name: name, note: note, combined_odds: american(dec), payout10: Math.round(10 * dec * 100) / 100,
      implied: 1 / dec, est_prob: prob, ev10: prob * 10 * (dec - 1) - (1 - prob) * 10,
      corr: corr.length ? 'Correlation: ' + corr.join(' ') : 'No same-game or same-team stacking on this card.',
      no_repeat: 'No leg repeats across tonight\'s cards.',
      weakest: {player: weakest.player, side: weakest.side, line: weakest.line, label: weakest.label,
        p: weakest.cow.final_p, why: weakest.cow.risk},
      legs: legs.map(function (p) {
        var m = p.m[p.side];
        return {id: p.id, player: p.player, side: p.side, line: p.line, label: p.label, odds: m.odds,
          book: (p.best[p.side] || [])[1] || '', p: p.cow.final_p, model_p: p.cow.model_p, market_p: p.cow.market_p, final_p: p.cow.final_p, fair_odds: p.cow.fair_odds, walk_away_odds: p.cow.walk_away_odds, confidence: p.cow.confidence, full: m.full, start: p.start,
          matchup: (p.home ? p.opp + ' @ ' + p.team : p.team + ' @ ' + p.opp),
          cow: {score: p.cow.score, tier: p.cow.tier, matchup: p.cow.matchup.verdict, trigger: p.cow.trigger.text}};
      })};
  }


  /* Reasoning trail in Cow's chat order. Missing inputs are labeled
     unverified, never filled in. */
  function trail(p) {
    var ev = p.cow, m = p.m[p.side], c = p.ctx || {}, steps = [];
    var chip = function (id) { return ev.chips.filter(function (x) { return x.id === id; })[0]; };
    var add = function (k, t) { if (t) steps.push({k: k, t: t}); };
    add('Role/minutes', chip('F1') ? chip('F1').note : 'unverified: no role/minutes read in feed');
    add('Injury impact', chip('F2') ? chip('F2').note : 'unverified: no injury-impact read');
    add('Matchup DvP', ev.matchup.text + (c.dvp_blend_note ? ' (' + c.dvp_blend_note + ')' : ''));
    add('Teammate competition', chip('F4') ? chip('F4').note : (c.competition_note || 'unverified'));
    add('Last-3 + floor', chip('F5') ? chip('F5').note : 'unverified');
    add('Hit rate', ev.hit.h + '/' + ev.hit.n + ' last 10 ' + p.side + ' ' + fmt(p.line) +
      ' (season ' + (p.hit[p.side].season || []).join('/') + '); bar is 70%+');
    add('Projection gap', 'projection ' + fmt(p.proj) + ' vs line ' + fmt(p.line) + ' = ' +
      (ev.gap >= 0 ? '+' : '') + Math.round(ev.gap * 100) + '% (bar ' + Math.round(needGap(p.stat) * 100) + '%+)');
    add('Usage/script', [c.usg ? fmt(c.usg) + '% usage' : 'usage unverified',
      p.script || c.script_text || 'script unverified'].join('; '));
    add('Team context', [c.pace_proj ? 'projected pace ' + fmt(c.pace_proj) : 'pace unverified',
      c.total ? 'game total ' + fmt(c.total) : 'total unverified',
      c.spread != null ? 'spread ' + fmt(c.spread) : 'spread unverified',
      'master-KB style/ratings snapshot Dec 1, 2026 (not re-pulled nightly): direction only, unverified for tonight'].join('; '));
    if (c.cohort && c.cohort.n) add('Opponent-history cohort',
      'last ' + c.cohort.n + ' similar-profile players vs ' + p.opp +
      (c.cohort.seasons && c.cohort.seasons.length ? ' (' + c.cohort.seasons.join(', ') + ')' : '') + ' averaged ' +
      Math.round(c.cohort.ratio * 100) + '% of their own season average' +
      (c.cohort.low_conf ? ' (low confidence sample)' : '') +
      (c.cohort.last3 && c.cohort.last3.length ? '; recent: ' + c.cohort.last3.map(function (x) {
        return x.name + ' ' + x.v + ' (avg ' + x.avg + ')'; }).join(', ') : ''));
    else add('Opponent-history cohort', 'unverified: no similar-profile cohort in feed');
    if (p.h2h && p.h2h.vals && p.h2h.vals.length)
      add('Head-to-head', p.h2h.vals.length + ' past meeting' + (p.h2h.vals.length > 1 ? 's' : '') +
        ' vs ' + p.opp + (p.h2h.seasons && p.h2h.seasons.length ?
          ' (' + p.h2h.seasons[0] + ' to ' + p.h2h.seasons[p.h2h.seasons.length - 1] + ')' : '') +
        ': averaged ' + fmt(p.h2h.avg != null ? p.h2h.avg : p.h2h.vals.reduce(function (a, b) { return a + b; }, 0) / p.h2h.vals.length) +
        ' ' + p.label.toLowerCase() + (p.h2h.min_avg ? ' in ' + fmt(p.h2h.min_avg) + ' min' : '') +
        '; last meetings: ' + p.h2h.vals.slice(-3).join(', '));
    else add('Head-to-head', 'unverified: no prior meeting in 5-year history');
    if (p.similar && p.similar.defense && p.similar.defense.n)
      add('Similar teams', 'last ' + p.similar.defense.n + ' vs similar-defense teams (' +
        p.similar.defense.teams.join(', ') + '): averaged ' + fmt(p.similar.defense.avg) +
        ' vs season average ' + fmt(p.similar.defense.season_avg) +
        (p.similar.style && p.similar.style.n ? '; similar-playstyle (' + p.similar.style.teams.join(', ') +
          '): ' + fmt(p.similar.style.avg) + ' over last ' + p.similar.style.n : ''));
    if (p.lg === 'nfl') add('Weather', 'unverified in this feed: check forecast before kickoff');
    add('Trigger', ev.trigger.text);
    return steps;
  }
  function cardPool(L) {
    /* Strict pool shared by picks, Cow's Play and cards (v4: picks no
       longer bypass these). Flagged risk = drop: no F1/F2 fails, no
       Q/Out, no minutes risk, no gates, no tiny lines, earliest ET slate
       date only, and the p>=55% / edge>=+2 floor. Position caps (threes
       count, per-game, one per player, regime rank) are selection-level. */
    var slate = slateDateFor(L);
    return L.props.filter(function (p) {
      if (p.side !== 'over') return false; /* overs-only headline/cards */
      if (!p.cow || !p.cow.eligible || hardBlocked(p)) return false;
      var m = p.m[p.side];
      if (!m || p.cow.final_p < 0.50 || p.cow.edge < 0.05) return false;
      /* volume shooters only for threes overs: projection 2.6+ made */
      if (p.stat === 'threes' && p.side === 'over' && (p.proj || 0) < 2.6) return false;
      var d = etDate(p.start);
      if (slate && d && d !== slate) return false;
      return true;
    }).sort(function (a, b) { return ((b.cow.priority||0) - (a.cow.priority||0)) || (b.cow.score - a.cow.score); });
  }
  function bestAvailablePool(L) {
    /* v2.3 3-4 amendment: primary loosened pool first, then fill pool
       (hard cuts intact, loosened-gate misses flagged) so best-available
       fills 4; 3 only when hard cuts/no-repeat leave fewer. Ranked by
       score minus coin-flip/combo/edge penalties. Earliest slate only. */
    var slate = slateDateFor(L);
    function ok(p, primary) {
      if (p.side !== 'over' || !p.cow || !p.cow.v23) return false;
      if (primary ? !p.cow.v23.best_eligible : !(p.cow.v23.fill_eligible && !p.cow.v23.best_eligible)) return false;
      if (isBanned(p) || isStealsBlocks(p) || statusBlocked(p) || p.cow.off_slate) return false;
      var d = etDate(p.start);
      return !(slate && d && d !== slate);
    }
    function rank(a, b) {
      /* Jan 1, 2027: rank by priority (matchup/role/injury/form), not the
         capped display score -- gated legs all capped at 59, so BA order
         was penalty-only noise. */
      return (((b.cow.priority || 0) - (b.cow.v23.penalty || 0) * 2) -
        ((a.cow.priority || 0) - (a.cow.v23.penalty || 0) * 2)) ||
        (b.cow.matchup.pts - a.cow.matchup.pts);
    }
    return L.props.filter(function (p) { return ok(p, true); }).sort(rank)
      .concat(L.props.filter(function (p) { return ok(p, false); }).sort(rank));
  }
  /* Stat-pool components: teammates chasing the same pool (assists,
     rebounds, points incl. combos) never share a card (Jan 1, 2027). */
  var POOL = {points: ['pts'], threes: ['pts'], rebounds: ['reb'], assists: ['ast'],
    ra: ['reb', 'ast'], pr: ['pts', 'reb'], pa: ['pts', 'ast'], pra: ['pts', 'reb', 'ast']};
  function poolConflict(legs, p) {
    var mine = POOL[p.stat] || [p.stat];
    return legs.some(function (l) {
      return l.team === p.team && (POOL[l.stat] || [l.stat]).some(function (x) {
        return mine.indexOf(x) >= 0; });
    });
  }
  function pickLegs(pool, opts) {
    /* Alejandro Dec 16 late: max ONE threes leg per card; points/combos carry.
       Threes killed cards Mon+Wed (Castle 0, Siakam 1, Clowney 1, Kenrich 0). */
    var legs = [], pp = {}, gp = {}, threes = 0, coinFlips = 0, plusMoney = 0, remaining = pool.slice();
    /* One-at-a-time first-allowable scan: a regime under deferred out of
       the top 2 is reconsidered once two legs are in, in score order. */
    while (legs.length < opts.max) {
      var idx = -1;
      for (var pass = 0; pass < 2 && idx < 0; pass++) {
      for (var i = 0; i < remaining.length; i++) {
        var p = remaining[i];
        if (pp[p.pid] || usedHas(opts, p) || (opts.used && opts.used['pid:' + p.pid])) continue;
        if (poolConflict(legs, p)) continue;
        /* v2.3 best-available pool already hard-cut filtered; soft strict
           gates are flags there, so hardBlocked (any gate) must not apply. */
        if (opts.best ? (isBanned(p) || isStealsBlocks(p) || statusBlocked(p) || p.side !== 'over') : hardBlocked(p)) continue;
        if (p.stat === 'threes' && threes >= 1) continue;
        /* Dec 26, 2026: threes never anchor/best leg — deferred out of the
           first slot of every card/singles list, weakest/stretch at best. */
        if (p.stat === 'threes' && legs.length === 0) continue;
        /* v2.3 price discipline: coin-flip max 1, never weakest (not the
           last slot, so a lower-scored leg sits below it); plus max 1. */
        var pOdds = p.m[p.side] && p.m[p.side].odds;
        /* v2.3 3-4 amendment: in best-available, coin-flip/plus-money caps
           and per-game cap are first-pass preferences (ranking penalty),
           relaxed on pass 2 so the card fills 3-4. Strict cards keep caps. */
        var soft = opts.best && pass === 1;
        if (!opts.best && isCoinFlip(pOdds) && (coinFlips >= 1 || legs.length >= opts.max - 1)) continue; /* BA: price caps are penalties, not selection cuts */
        if (!opts.best && pOdds != null && pOdds > 0 && plusMoney >= 1) continue;
        if (opts.game && String(p.game) !== String(opts.game)) continue;
        if (opts.window && tipWindow(p.start) !== opts.window) continue;
        if (!soft && !opts.perGame && !opts.noCap && (gp[p.game] || 0) >= 2) continue;
        if (!soft && p.cow.regime && !p.cow.regime.exempt && legs.length < 2) continue;
        idx = i; break;
      }
      }
      if (idx < 0) break;
      var leg = remaining.splice(idx, 1)[0];
      gp[leg.game] = (gp[leg.game] || 0) + 1; pp[leg.pid] = 1;
      if (leg.stat === 'threes') threes++;
      var legOdds = leg.m[leg.side] && leg.m[leg.side].odds;
      if (isCoinFlip(legOdds)) coinFlips++;
      if (legOdds != null && legOdds > 0) plusMoney++;
      legs.push(leg);
    }
    return legs;
  }
  function enrichCard(card, legs, kind, L) {
    if (!card) return null;
    card.kind = kind;
    /* matchup comparison ranked across this card's legs, best to worst */
    var ranked = legs.slice().sort(function (a, b) { return b.cow.matchup.pts - a.cow.matchup.pts; });
    card.matchup_rank = ranked.map(function (p) { return p.player + ' (' + p.cow.matchup.verdict + ')'; });
    card.legs.forEach(function (l, i) {
      var p = legs[i], m = p.m[p.side];
      l.edge = Math.round(p.cow.edge * 1000) / 10; l.model_p = p.cow.model_p; l.market_p = p.cow.market_p; l.final_p = p.cow.final_p; l.fair_odds = p.cow.fair_odds; l.walk_away_odds = p.cow.walk_away_odds; l.walk_away_line = p.cow.walk_away_line; l.confidence = p.cow.confidence;
      l.score = p.cow.score; l.tier = p.cow.tier; l.v23_flags = (p.cow.v23 && p.cow.v23.flags) || []; l.price_band = p.cow.v23 && p.cow.v23.price_band;
      l.matchup_rank = ranked.indexOf(p) + 1;
      /* Stretch = score <90 or near/below the p/edge floor, or a fill leg
         (clone carries its own stretch flag/reason). One definition
         everywhere; the reason travels with the leg. */
      l.stretch = !!p.cow.stretch;
      l.stretch_reason = p.cow.stretch_reason || null;
      l.reason = (l.stretch ? 'Stretch leg (' + (l.stretch_reason || 'below the strict bar') + '). ' : '') + p.cow.reason; l.risk = p.cow.risk; l.trail = trail(p);
      l.trigger = p.cow.trigger.text;
      l.clv = p.seen ? ('first seen ' + fmt(p.seen.line) + ', now ' + fmt(p.line) +
        ' — line moved ' + (p.side === 'over' ? (p.line < p.seen.line ? 'toward us' : 'against us')
          : (p.line > p.seen.line ? 'toward us' : 'against us'))) : 'no earlier snapshot: CLV unverified yet';
    });
    var g = (L.games || []).filter(function (x) { return legs.some(function (p) { return p.game === x.id; }); });
    card.script = g.map(function (x) {
      return x.away + ' @ ' + x.home + ': spread ' + x.home + ' ' + (x.spread_home > 0 ? '+' : '') +
        x.spread_home + ', total ' + x.total;
    }).join('; ') || 'script unverified';
    card.watch = 'What would change it: a scratch or starter change on any leg, steam through a trigger (' +
      legs.map(function (p) { return p.player.split(' ').slice(-1)[0] + ' ' + p.cow.trigger.text.replace(/\.$/, ''); }).join('; ') +
      '), or a returning teammate taking usage. Rebuilt on every refresh; locked at tip.';
    card.tip = legs.map(function (p) { return p.start; }).sort()[0];
    /* Quarter-Kelly on model chance, capped: stake sizing by edge, not
       vibes. No Kelly on stretch legs: one stretch leg zeroes the stake. */
    var dec = 1; legs.forEach(function (p) { dec *= decimal(p.m[p.side].odds); });
    var kelly = dec > 1 ? (card.est_prob * dec - 1) / (dec - 1) : 0;
    var stretchLegs = legs.filter(function (p) { return p.cow.stretch; });
    card.stretch_legs = stretchLegs.map(function (p) { return p.player; });
    if (stretchLegs.length) {
      card.stake = 0;
      card.stake_note = 'No Kelly stake on stretch legs: ' + stretchLegs.map(function (p) {
        return p.player + ' (' + (p.cow.stretch_reason || 'stretch') + ')'; }).join('; ') +
        '. Pass or fun money only; Kelly resumes only when every leg clears the strict bar.';
    } else {
      card.stake = kelly > 0 ? Math.max(1, Math.min(25, Math.round(1000 * kelly / 4))) : 0;
      card.stake_note = kelly > 0 ? 'Quarter-Kelly on a $1,000 bankroll, capped at $25. Model chance is an estimate; size down if your book number is worse.'
        : 'No positive Kelly stake at this price: pass or play for fun money only.';
    }
    return card;
  }
  function fillTo4(L, legs, opts) {
    /* Dec 22 standing prompt: NO FILLER. Every leg clears min edge alone;
       cards are short or empty ("no qualifying") rather than filled to 4
       with sub-threshold/stretch legs. Kept as a no-op for API parity. */
    return legs;
  }
  function buildCowCards(L) {
    var pool = cardPool(L), used = {}, cards = {per_game: [], windows: [], best: null};
    [['early', 'Early Night'], ['late', 'Late Night']].forEach(function (w) {
      var legs = fillTo4(L, pickLegs(pool, {max: 4, window: w[0], used: used}), {window: w[0], used: used});
      if (legs.length >= 2) legs.forEach(function (p) { used[p.id] = 1; used['pid:' + p.pid] = 1; });
      var c = enrichCard(buildCard(w[1] + ' (' + legs.length + ' legs)',
        'Best legs from the ' + w[0] + ' tips, chosen the chat way. No repeats across windows.', legs), legs, w[0], L);
      cards.windows.push(c || {kind: w[0], name: w[1], legs: [], empty: 'No qualifying legs in this window at 5% min edge. Rejected/watch below; do not force it.'});
    });
    /* Dec 25 no-repeat-player rule: Best is built ONLY from players not
       used on a window card (same player, any market, counts); short or
       empty beats repeating exposure. */
    var bestLegs = fillTo4(L, pickLegs(pool, {max: 4, used: used}), {});
    bestLegs.forEach(function (p) { used[p.id] = 1; used['pid:' + p.pid] = 1; });
    cards.best = enrichCard(buildCard('Best of the Night (' + bestLegs.length + ' legs)',
      'Strongest legs from players not already used on a window card (no-repeat rule); short beats repeat exposure.', bestLegs, 1), bestLegs, 'best', L)
      || {kind: 'best', name: 'Best of the Night (0 legs)', legs: [],
          empty: 'No qualifying unused players left after the window cards (no-repeat rule). Best dropped rather than repeating exposure.'};
    /* v2.3 best-available 3-4 (amended Dec 27): ALWAYS fills 4 from
       unused players, 3 only if hard cuts/no-repeat leave fewer; that is
       the product Alejandro plays. Coin-flip/combo = flags + stake penalty. */
    var baLegs = pickLegs(bestAvailablePool(L), {max: 4, used: used, best: true});
    baLegs.forEach(function (p) { used[p.id] = 1; used['pid:' + p.pid] = 1; });
    cards.best_available = enrichCard(buildCard('Best Available ' + baLegs.length + '-Legger (' + baLegs.length + ' legs)',
      'Parameters v2.3 best-available 3-4: fills 4 (3 only if hard cuts leave fewer), loosened flagged gates, hard cuts intact, coin-flip/combo flags named per leg. Small stake only (<=1/4 of a single); strict singles/2-legger still shown.', baLegs, 1), baLegs, 'best_available', L)
      || {kind: 'best_available', name: 'Best Available (0 legs)', legs: [],
          empty: 'Hard cuts/no-repeat left no best-available legs from unused players.'};
    if (cards.best_available.legs && cards.best_available.legs.length) {
      var baCoin = baLegs.filter(function (p) { return p.cow.v23 && p.cow.v23.coin_flip; }).length;
      var baCombo = baLegs.filter(function (p) { return p.cow.v23 && p.cow.v23.combo; }).length;
      cards.best_available.coin_flip_legs = baCoin;
      cards.best_available.combo_legs = baCombo;
      cards.best_available.stake_guidance = 'v2.3 3-4: stake <= 1/4 of a single stake' +
        (baCoin > 1 ? '; ' + baCoin + ' coin-flip legs flagged, stake penalty applied' : '') +
        (baCombo ? '; ' + baCombo + ' combo leg(s) flagged' : '') + '.';
      cards.best_available.stake_note = (cards.best_available.stake_note || '') + ' ' + cards.best_available.stake_guidance;
      var baCap = baCoin > 1 ? 4 : 6;
      if (cards.best_available.stake > baCap) cards.best_available.stake = baCap;
    }
    var slate = slateDateFor(L);
    (L.games || []).forEach(function (g) {
      var legs = fillTo4(L, pickLegs(pool, {max: 4, game: g.id, perGame: true}), {game: g.id});
      var c = enrichCard(buildCard(g.away + ' @ ' + g.home + ' (' + legs.length + ' legs)',
        'Same-game card: correlation is real, chance is approximate.', legs), legs, 'game', L);
      var offSlate = slate && etDate(g.start) && etDate(g.start) !== slate;
      cards.per_game.push(c || {kind: 'game', name: g.away + ' @ ' + g.home, legs: [],
        empty: offSlate
          ? 'Off-slate date (' + etDate(g.start) + ' ET; picks/cards are ' + slate + ' ET only). Props remain browsable.'
          : 'No leg in this game clears the bar. Watch list below.'});
    });
    cards.scope = {scanned: L.props.length, eligible: pool.length, slate_date: slate,
      note: 'Super-deep scan: every published main-line prop judged both sides; steals/blocks scanned, never carded. Picks/cards: earliest ET slate date only.'};
    return cards;
  }

  /* Cow's Play: the exact chat answer. Top 3 singles, or a named 2-legger
     when the top two are clean and in different games, one leg only, or an
     honest pass. Weakest leg, correlation and quarter-Kelly capped stake
     named; never force a card the board does not support. */
  function buildCowPlay(L) {
    var pool = cardPool(L);
    var singles = pickLegs(pool, {max: 3, noCap: true});  /* best overall, no forced split (Muse parity) */
    if (!singles.length) return {verdict: 'pass', name: "Cow's Play: no qualifying leg today",
      note: 'No qualifying strict leg today at 5% min edge (Final % 50/50-2.5, v2.3). Singles/2-legger lead; best-available 4 is flagged small-stake only. Rejected closest misses below; do not force strict.',
      legs: [], stake: 0};
    var top2 = singles.slice(0, 2);
    var twoLeg = top2.length === 2 && top2[0].game !== top2[1].game &&
      top2.every(function (p) { return p.cow.tier === 'Clean'; });
    var legs = twoLeg ? top2 : singles;
    var card = enrichCard(buildCard(
      twoLeg ? "Cow's Play: the 2-legger" : singles.length === 1 ? "Cow's Play: one leg only" : "Cow's Play: top 3 singles",
      twoLeg ? 'Top two clean legs, different games. Play as the 2-legger or as singles.'
        : singles.length === 1 ? 'Only one leg clears the bar. Play it alone or pass.'
        : 'Best three legs on the board as singles, best overall, no forced split.', legs, 1), legs, 'play', L);
    if (!card) return {verdict: 'pass', name: "Cow's Play: no qualifying leg today",
      note: 'No playable card could be built from the legs that clear the bar. Watch list only; do not force it.',
      legs: [], stake: 0};
    card.verdict = twoLeg ? '2-legger' : singles.length === 1 ? 'one-leg' : 'singles';
    card.recheck = 'Pre-tip recheck: injury report and starters for ' +
      legs.map(function (p) { return p.player; }).join(', ') +
      '; drop any leg whose line moves past its trigger or whose minutes role changes.';
    return card;
  }

  /* Re-judge the whole board, rebuild picks and tip-window cards. */
  function apply(D) {
    if (!D || !D.lg) return D;
    D.meta = D.meta || {};
    D.meta.cow_engine = 'Cow Props Jan 1 2027 priority overhaul (matchup 35/role-usage 30/injuries 20/form 15; form confirmation only; fill pool hard floors minutes24+/matchup rank<=20/L5 median>=95% line; return first-two-games WAIT confirmed-30+ only; bans incl Derrick White hard everywhere; stat-pool pairing blocked) on Parameters v2.3 adopted Dec 27 2026 (strict gates unchanged; best-available loosened flagged form6/10+median gap10 matchup11-15 bench24+; best-available always 3-4 legger (4 default, 3 only hard cuts); coin-flip/combo = ranking/flag/stake penalties in best-available, strict gates keep max1/surcharge/Final>=60; edge>8 re-verify not A; threes B <=-130 weakest -140+; strict singles/2-legger shown, best stake <=1/4 single) on v2.2 base: Final% 50% model (normal points/combos, Poisson/neg-bin counting) + 50% market de-vig both sides - 2.5pp, min edge 5% props, RECHECK >25pp props/>15pp team, v2.2 rank 1=most allowed (internal rank n=softest, gates unchanged), cardable matchup v2.2 1-10, elite cut v2.2 NBA 25-30/NFL 27-32, L3+70% L10 points/rebounds, no filler/no forced cards, walk-away + confidence A/B/C, rejected closest misses; plus v5 Dec 22 2026: Dec 1 parameters + Dec 20 mechanical-cut gate (overs-only headline/cards, elite DvP rank<=6 cut, gap<15% cut, illness/minutes cut, reb/ast extreme-only, max 1 threes, matchup-first ranking), trigger lines, bans Booker/Kuzma/Clowney/Okongwu/Castle (Castle banned for life Dec 25, 2026); picks p>=55%, edge>=+2, dynamic max 8, earliest ET slate date only';
    Object.keys(D.lg).forEach(function (lg) {
      var L = D.lg[lg];
      var slateDate = slateDateFor(L, D.meta, lg);
      L.slate_date = slateDate;
      L.props.forEach(function (p) {
        /* Scrambled-form guard (Dec 29): vals/mins/opps must be oldest ->
           newest. If dates prove the array is newest-first, reverse the
           parallel arrays once; undated arrays are left as shipped. */
        if (p.dates && p.dates.length > 1 && p.dates[0] > p.dates[p.dates.length - 1] && !p._form_fixed) {
          ['vals', 'mins', 'opps', 'dates'].forEach(function (k) {
            if (Array.isArray(p[k]) && p[k].length === p.dates.length) p[k] = p[k].slice().reverse();
          });
          p._form_fixed = true;
        }
        p.ale = {side: p.side, score: p.score, tier_label: p.tier_label};
        /* Overs-only law (Dec 19/22, reaffirmed Dec 29: 'only showing unders'):
           the displayed/judged side is ALWAYS the over. Unders are never
           picks, cards, play, best-available, watch or board rows; the under
           price is still read inside finalMath for de-vig only. */
        var evs = ['over'].map(function (s) { return evaluate(p, s); }).filter(Boolean);
        evs.sort(function (a, b) { return (b.eligible - a.eligible) || ((b.v23 && b.v23.best_eligible ? 1 : 0) - (a.v23 && a.v23.best_eligible ? 1 : 0)) || (b.score - a.score); });
        var ev = evs[0];
        p.side = ev.side; p.score = ev.score; p.tier_label = ev.tier;
        p.tier = ev.tier === 'Excluded' ? 2 : ev.tier === 'Capped' ? 1 : 0;
        p.veto = ev.gates.slice(); p.tier_why = ev.gates.concat(ev.fails.map(function (c) { return c.id + ' ' + c.name; }));
        p.trig = ev.trigger.passes;
        ev.reason = reason(p, ev); ev.risk = risk(p, ev);
        /* Multi-date guard: later-date props stay browsable but flagged
           off-slate and never enter picks/cards (earliest ET date only). */
        ev.slate_date = slateDate;
        ev.off_slate = !!(slateDate && etDate(p.start) && etDate(p.start) !== slateDate);
        p.off_slate = ev.off_slate;
        p.cow = ev;
      });
      var eligiblePool = L.props.filter(function (p) { return p.cow.eligible; });
      var pool = cardPool(L);
      /* Picks (v4): strict card pool only, dynamic count max 8 — the floor
         decides how many, never manufactured to 8. One per player, max 3
         per game, max 1 threes in the top 4 and 2 in the top 8 (extra
         threes defer past the top 4 in score order), regime unders
         rank-capped outside the top 2. */
      var picks = [], seenPlayer = {}, gameCount = {}, threesCount = 0,
        remaining = pool.slice();
      while (picks.length < 8) {
        var idx = -1;
        for (var i = 0; i < remaining.length; i++) {
          var cand = remaining[i];
          if (seenPlayer[cand.pid] || (gameCount[cand.game] || 0) >= 3) continue;
          if (cand.stat === 'threes' && threesCount >= 1) continue; /* max 1 threes in picks list */
          if (cand.stat === 'threes' && picks.length === 0) continue; /* threes never rank 1 (Dec 26) */
          if (cand.cow.regime && !cand.cow.regime.exempt && picks.length < 2) continue;
          idx = i; break;
        }
        if (idx < 0) break;
        var chosen = remaining.splice(idx, 1)[0];
        seenPlayer[chosen.pid] = 1;
        gameCount[chosen.game] = (gameCount[chosen.game] || 0) + 1;
        if (chosen.stat === 'threes') threesCount++;
        picks.push(chosen);
      }
      picks.forEach(function (p, i) { p.cow.pick_rank = i + 1; });
      L.picks = picks.map(function (p) { return p.id; });
      L.picks_meta = {count: picks.length, max: 8, dynamic: true,
        slate_date: slateDate, floor: {final_p: 0.50, edge: 0.05},
        caps: {threes_total: 1, per_game: 3, overs_only: true, mechanical_gate: 'dec20-v1'},
        note: 'Dynamic count (max 8, not manufactured): ' + picks.length +
          ' leg(s) cleared Final% edge>=5% and card protections (no Q/Out/' +
          'minutes-risk/F1/F2/tiny-line/threes-volume) plus mechanical cuts (overs-only, elite DvP v2.2 rank 25-30 NBA, gap<15%, illness/minutes, single-stat extreme-only), earliest ET slate date ' +
          (slateDate || 'n/a') + ', max 1 threes total / 3 per ' +
          'game, regime unders capped outside the top 2.'};
      /* Honest thin-slate state: closest legs that are one number or one news
         item away, shown as a watch list instead of forcing a card. */
      /* Rejected closest misses: highest Final-edge overs that failed a
         gate, with the filter each failed (standing prompt section C). */
      var rejSeen = {};
      L.cow_rejected = L.props.filter(function (p) {
          return p.side === 'over' && !p.cow.eligible && !p.cow.off_slate &&
            !/banned player|steals\/blocks/.test(p.cow.gates.join(' ')); })
        .sort(function (a, b) { return b.cow.edge - a.cow.edge; })
        .filter(function (p) { if (rejSeen[p.pid]) return false; rejSeen[p.pid] = 1; return true; })
        .slice(0, 8)
        .map(function (p) { return {id: p.id, player: p.player, line: p.line, label: p.label,
          odds: p.m[p.side].odds, model_p: p.cow.model_p, market_p: p.cow.market_p,
          final_p: p.cow.final_p, edge: p.cow.edge, fair_odds: p.cow.fair_odds,
          confidence: p.cow.confidence, recheck: p.cow.recheck,
          failed: p.cow.gates[0] || 'below min edge'}; });
      L.no_qualifying = picks.length === 0;
      var watchSeen = {};
      L.cow_watch = L.props.filter(function (p) { return p.side === 'over' && !p.cow.eligible && !p.cow.off_slate && !/banned|steals|Out|WAIT:|minutes risk|illness/.test(p.cow.gates.join(' ')); })
        .sort(function (a, b) { return b.cow.score - a.cow.score; })
        .filter(function (p) { if (watchSeen[p.pid]) return false; watchSeen[p.pid] = 1; return true; }).slice(0, 6)
        .map(function (p) { return {id: p.id, why: p.cow.gates[0] || 'edge too thin at this price'}; });
      /* Cards by tip window; a leg used on one card never repeats on another. */
      var used = {}, cards = [];
      [['early', 'Early card', 'Best legs from the early tips. Ranked best to worst; matchup shown on every leg.'],
       ['mid', 'Mid card', 'Best legs from the 8 PM window. No repeats from the early card.'],
       ['late', 'Late card', 'Best legs from the late tips. No repeats from earlier cards.']]
      .forEach(function (w) {
        var legs = pickLegs(pool, {max: 4, window: w[0], used: used});
        legs.forEach(function (p) { used[p.id] = 1; used['pid:' + p.pid] = 1; });
        var card = buildCard(w[1] + ' (' + legs.length + ' legs)', w[2], legs);
        if (card) cards.push(card);
      });
      var best = pickLegs(pool, {max: 4, used: used});
      var bestCard = buildCard('Best of the night (' + best.length + ' legs)', 'Strongest legs from players not used on a window card (Dec 25 no-repeat rule); short beats repeat exposure.', best);
      L.parlays = cards.concat(bestCard ? [bestCard] : []);
      L.cow_cards = buildCowCards(L);
      L.cow_play = buildCowPlay(L);
      L.cow_scope = {scanned: L.props.length, eligible: eligiblePool.length,
        pool: pool.length, slate_date: slateDate,
        excluded: L.props.filter(function (p) { return p.cow.gates.length; }).length};
    });
    return D;
  }

  var api = {apply: apply, evaluate: evaluate, trigger: trigger, matchup: matchup,
    hitRate: hitRate, tipWindow: tipWindow, BANNED: BANNED, buildCowCards: buildCowCards,
    buildCowPlay: buildCowPlay, trail: trail, cardPool: cardPool, pickLegs: pickLegs,
    fillTo4: fillTo4, bestAvailablePool: bestAvailablePool, isCoinFlip: isCoinFlip, priceBand: priceBand, mechanicalCuts: mechanicalCuts, illnessFlag: illnessFlag, teammatesOut: teammatesOut, etDate: etDate,
    slateDateFor: slateDateFor, hardBlocked: hardBlocked, finalMath: finalMath, modelProb: modelProb, marketProb: marketProb};
  root.COW = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root.PROP_DATA) apply(root.PROP_DATA);
})(typeof window !== 'undefined' ? window : globalThis);
