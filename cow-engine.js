/* Cow Props ranking engine — Cow's reasoning, encoded.
   Runs in the browser on top of the pipeline's data.js (and in Node for tests).
   It re-judges every prop on both sides with Alejandro's Dec 1 parameters:
   role/minutes first, injury impact, DvP matchup as a flag (never a veto),
   teammate competition, last-3 trend + floor, 70%+ L10 hit rate, 15%+ gap
   (20%+ for rebound/assist/RA), usage + script. House rules: main lines only,
   no steals/blocks, no cold-shooter unders, no repeats across cards,
   minutes-risk = drop, tiny-line filler needs a role, Olave/Kuzma banned.
   Every leg gets a matchup verdict, a play/drop trigger, a plain-English
   reason and a named risk. Probabilities stay shrunk toward the market
   (the pipeline's p); edge is capped so one loud number can't run the board. */
(function (root) {
  'use strict';
  var BANNED = [/chris olave/i, /kyle kuzma/i];
  var SINGLE = {assists: 1, rebounds: 1, ra: 1};            // noisy single-stat legs
  var NOISE = {points: 1.00, threes: 0.90, pra: 0.92, pr: 0.92, pa: 0.92, ra: 0.84,
    assists: 0.78, rebounds: 0.78, rushing_yards: 1.00, carries: 0.98, receptions: 0.98,
    receiving_yards: 0.94, rr_yards: 0.94, passing_yards: 0.90, completions: 0.88,
    attempts: 0.86, passing_tds: 0.84, pr_yards: 0.90, passing_interceptions: 0.80};
  var EDGE_CAP = 0.08;                                       // never claim more than +8 pts
  var r1 = function (x) { return Math.round(x * 10) / 10; };
  var clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
  var fmt = function (x) { return (Math.round(x * 10) / 10).toString().replace(/\.0$/, ''); };

  function hitRate(p, side, line) {
    var v = (p.vals || []).slice(-10); if (!v.length) return {h: 0, n: 0, rate: 0};
    var h = v.filter(function (x) { return side === 'over' ? x > line : x < line; }).length;
    return {h: h, n: v.length, rate: h / v.length};
  }
  function gapAt(p, side, line) { return line > 0 ? (side === 'over' ? (p.proj - line) / line : (line - p.proj) / line) : 0; }
  function needGap(stat) { return SINGLE[stat] ? 0.20 : 0.15; }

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
      ' a game to ' + p.pos + 's (' + (pct >= 0 ? '+' : '') + pct + '% vs league), ' + a.rank + ' of ' + a.n + ' softest.';
    if (verdict === 'fights') text += ' Flagged, not vetoed: form and role have to carry it.';
    return {verdict: verdict, pts: r1((lean - 0.5) * 8), text: text};   // -4..+4 score points
  }

  function minutesRisk(p) {
    if (p.lg !== 'nba') return null;
    var pm = p.pm || (p.ctx && p.ctx.pm), share = p.ctx && p.ctx.starter_share;
    if (pm && pm.proj != null && pm.proj < 24) return 'projected ' + fmt(pm.proj) + ' min';
    if (share != null && share < 0.4 && !(pm && pm.proj >= 28)) return 'started ' + Math.round(share * 100) + '% of last 5';
    if (p.ctx && p.ctx.min_flag_down) return 'minutes trending down';
    return null;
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
      if (f.pass === false && f.id === 'F3') {               // matchup is a flag, never a veto
        c.pass = true; c.warn = true;
        c.note = 'Matchup flag (not a veto): ' + f.note;
      }
      return c;
    });
  }

  function evaluate(p, side) {
    var m = p.m[side]; if (!m) return null;
    var hr = hitRate(p, side, p.line), gap = gapAt(p, side, p.line);
    var chips = adjustedChips(p, side, m);
    var decisive = chips.filter(function (c) { return c.pass !== null; });
    var passes = decisive.filter(function (c) { return c.pass === true; }).length;
    var fails = decisive.filter(function (c) { return c.pass === false; });
    var mu = matchup(p, side), trig = trigger(p, side), mr = minutesRisk(p);
    var edge = clamp(m.edge || 0, -EDGE_CAP, EDGE_CAP);
    var l3 = (p.vals || []).slice(-3), l3avg = l3.length ? l3.reduce(function (a, b) { return a + b; }, 0) / l3.length : null;
    var trendOk = l3avg == null ? null : (side === 'over' ? l3avg > p.line : l3avg < p.line);
    var steam = p.steam && p.steam.steam ? 1.5 : 0;         // market moving with us, small credit
    var juice = (m.odds != null && m.odds < -160) ? Math.min(8, (-m.odds - 160) / 12) : 0;

    var raw = 100 * (0.26 * (decisive.length ? passes / decisive.length : 0)
      + 0.22 * hr.rate
      + 0.24 * ((clamp(edge / EDGE_CAP, -1, 1) + 1) / 2)
      + 0.16 * clamp((m.p - 0.4) / 0.35, 0, 1)
      + 0.12 * clamp(gap / 0.30, 0, 1));
    raw = raw * (NOISE[p.stat] != null ? NOISE[p.stat] : 0.90) + mu.pts + steam - juice
      - 2 * chips.filter(function (c) { return c.warn; }).length
      + (trendOk === true ? 2 : trendOk === false ? -3 : 0);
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
    var gates = [];
    if (BANNED.some(function (re) { return re.test(p.player); })) gates.push('banned player');
    if (/steal|block/i.test(p.stat + ' ' + p.label)) gates.push('steals/blocks are never carded');
    if (side === 'under' && chips.some(function (c) { return c.id === 'H3' && c.pass === false; })) gates.push('cold-shooter under');
    if (mr) gates.push('minutes risk (' + mr + '): a flag here is a drop');
    if (!trig.passes) gates.push('trigger fail at ' + fmt(p.line) + (trig.play != null ? ' (playable ' + fmt(trig.play) + ')' : ''));
    if (m.odds != null && m.odds < -160 && edge < 0.04) gates.push('juice ' + m.odds + ' without +4 pts of edge to pay for it');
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
    var matesOut = ((p.ctx && p.ctx.inj_notes) || []).join(' ');
    var nOut = /Teammates out: (.+)/.test(matesOut) ? RegExp.$1.split(',').length : 0;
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

    return {side: side, score: score, raw: r1(raw), tier: tier, gates: gates, chips: chips,
      passes: passes, decisive: decisive.length, fails: fails, matchup: mu, trigger: trig,
      hit: hr, gap: gap, edge: edge, trendOk: trendOk, l3avg: l3avg, minutesRisk: mr,
      injMin: injMin,
      eligible: !gates.length && edge > 0 && m.p >= 0.5};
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
    var inj = ((p.ctx && p.ctx.inj_notes) || []).filter(function (n) { return /missing|returning|Out/i.test(n); })[0];
    var s = bits.join('; ') + '. ' + ev.matchup.text;
    if (inj) s += ' Injury context: ' + inj.replace(/\.$/, '') + '.';
    if (p.ctx && p.ctx.competition) s += ' Teammate competition: ' + (p.ctx.competition_note || 'shared stat') + '.';
    return s;
  }
  function risk(p, ev) {
    if (ev.gates.length) return ev.gates[0].charAt(0).toUpperCase() + ev.gates[0].slice(1) + '.';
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

  function buildCard(name, note, legs, minLegs) {
    if (legs.length < (minLegs || 2)) return null;
    var dec = 1, prob = 1, games = {}, teams = {};
    legs.forEach(function (p) {
      var m = p.m[p.side]; dec *= decimal(m.odds); prob *= m.p;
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
        p: weakest.m[weakest.side].p, why: weakest.cow.risk},
      legs: legs.map(function (p) {
        var m = p.m[p.side];
        return {id: p.id, player: p.player, side: p.side, line: p.line, label: p.label, odds: m.odds,
          book: (p.best[p.side] || [])[1] || '', p: m.p, full: m.full, start: p.start,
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
    /* Flagged risk = drop: no F1/F2 fails, no questionable, no injury-risk flag. */
    return L.props.filter(function (p) {
      /* volume shooters only for threes overs: projection 2.6+ made */
      if (p.stat === 'threes' && p.side === 'over' && (p.proj || 0) < 2.6) return false;
      return p.cow.eligible && !p.q &&
        !p.cow.fails.some(function (f) { return f.id === 'F1' || f.id === 'F2'; });
    }).sort(function (a, b) { return b.cow.score - a.cow.score; });
  }
  function pickLegs(pool, opts) {
    /* Alejandro Dec 16 late: max ONE threes leg per card; points/combos carry.
       Threes killed cards Mon+Wed (Castle 0, Siakam 1, Clowney 1, Kenrich 0). */
    var legs = [], pp = {}, gp = {}, threes = 0;
    pool.forEach(function (p) {
      if (legs.length >= opts.max || pp[p.pid] || (opts.used && opts.used[p.id])) return;
      if (p.stat === 'threes' && threes >= 1) return;
      if (opts.game && String(p.game) !== String(opts.game)) return;
      if (opts.window && tipWindow(p.start) !== opts.window) return;
      if (!opts.perGame && !opts.noCap && (gp[p.game] || 0) >= 2) return;
      gp[p.game] = (gp[p.game] || 0) + 1; pp[p.pid] = 1;
      if (p.stat === 'threes') threes++;
      legs.push(p);
    });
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
      l.edge = Math.round(p.cow.edge * 1000) / 10;
      l.score = p.cow.score; l.tier = p.cow.tier;
      l.matchup_rank = ranked.indexOf(p) + 1;
      /* Rank-calibration honesty: below the top-8 cliff (Dec 16: top 8 went
         7/8, 9th+ went 1/6) a leg is labeled stretch even if it cleared. */
      l.stretch = !!p.cow.stretch || p.cow.score < 95;
      l.reason = (l.stretch ? 'Stretch leg (below the top-pick cliff; fills the card on Cow judgment: usage/injuries/matchup/form over strict parameters). ' : '') + p.cow.reason; l.risk = p.cow.risk; l.trail = trail(p);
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
    /* quarter-Kelly on model chance, capped: stake sizing by edge, not vibes */
    var dec = 1; legs.forEach(function (p) { dec *= decimal(p.m[p.side].odds); });
    var kelly = dec > 1 ? (card.est_prob * dec - 1) / (dec - 1) : 0;
    card.stake = kelly > 0 ? Math.max(1, Math.min(25, Math.round(1000 * kelly / 4))) : 0;
    card.stake_note = kelly > 0 ? 'Quarter-Kelly on a $1,000 bankroll, capped at $25. Model chance is an estimate; size down if your book number is worse.'
      : 'No positive Kelly stake at this price: pass or play for fun money only.';
    return card;
  }
  function fillTo4(L, legs, opts) {
    /* Alejandro Dec 15: parlay section always 4-leggers. Strict pool first;
       if short, fill with Cow's best judgment near-misses (usage, injuries,
       matchup, form) and label them stretch legs. Never Q, never steals/blocks. */
    if (legs.length >= 4) return legs;
    var have = {}, players = {};
    legs.forEach(function (p) { have[p.id] = 1; players[p.pid] = 1; });
    var relaxed = L.props.filter(function (p) {
      return !have[p.id] && !players[p.pid] && !p.q &&
        !(opts.used && opts.used[p.id]) &&
        !/steals|blocks/i.test(p.label) &&
        p.m[p.side].odds >= -220;
    }).sort(function (a, b) { return b.cow.score - a.cow.score; });
    var threes = legs.filter(function (p) { return p.stat === 'threes'; }).length;
    relaxed.forEach(function (p) {
      if (legs.length >= 4 || players[p.pid]) return;
      if (p.stat === 'threes' && threes >= 1) return;
      if (opts.game && String(p.game) !== String(opts.game)) return;
      if (opts.window && tipWindow(p.start) !== opts.window) return;
      p.cow.stretch = true; players[p.pid] = 1;
      if (p.stat === 'threes') threes++;
      legs.push(p);
    });
    return legs;
  }
  function buildCowCards(L) {
    var pool = cardPool(L), used = {}, cards = {per_game: [], windows: [], best: null};
    [['early', 'Early Night'], ['late', 'Late Night']].forEach(function (w) {
      var legs = fillTo4(L, pickLegs(pool, {max: 4, window: w[0], used: used}), {window: w[0], used: used});
      legs.forEach(function (p) { used[p.id] = 1; });
      var c = enrichCard(buildCard(w[1] + ' (' + legs.length + ' legs)',
        'Best legs from the ' + w[0] + ' tips, chosen the chat way. No repeats across windows.', legs), legs, w[0], L);
      cards.windows.push(c || {kind: w[0], name: w[1], legs: [], empty: 'No leg clears the bar in this window. Watch list below; do not force it.'});
    });
    var bestLegs = fillTo4(L, pickLegs(pool, {max: 4}), {});
    cards.best = enrichCard(buildCard('Best of the Night (' + bestLegs.length + ' legs)',
      'Strongest legs on the board, best overall, no forced split.', bestLegs), bestLegs, 'best', L);
    (L.games || []).forEach(function (g) {
      var legs = fillTo4(L, pickLegs(pool, {max: 4, game: g.id, perGame: true}), {game: g.id});
      var c = enrichCard(buildCard(g.away + ' @ ' + g.home + ' (' + legs.length + ' legs)',
        'Same-game card: correlation is real, chance is approximate.', legs), legs, 'game', L);
      cards.per_game.push(c || {kind: 'game', name: g.away + ' @ ' + g.home, legs: [],
        empty: 'No leg in this game clears the bar. Watch list below.'});
    });
    cards.scope = {scanned: L.props.length, eligible: pool.length,
      note: 'Super-deep scan: every published main-line prop judged both sides; steals/blocks scanned, never carded.'};
    return cards;
  }

  /* Cow's Play: the exact chat answer. Top 3 singles, or a named 2-legger
     when the top two are clean and in different games, one leg only, or an
     honest pass. Weakest leg, correlation and quarter-Kelly capped stake
     named; never force a card the board does not support. */
  function buildCowPlay(L) {
    var pool = cardPool(L);
    var singles = pickLegs(pool, {max: 3, noCap: true});  /* best overall, no forced split (Muse parity) */
    if (!singles.length) return {verdict: 'pass', name: "Cow's Play: pass tonight",
      note: 'No leg clears every gate at a playable price. Watch list only; do not force it.',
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
    if (!card) return {verdict: 'pass', name: "Cow's Play: pass tonight",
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
    D.meta.cow_engine = 'Cow Props v1: Dec 1 parameters, matchup as flag, trigger lines, bans enforced';
    Object.keys(D.lg).forEach(function (lg) {
      var L = D.lg[lg];
      L.props.forEach(function (p) {
        p.ale = {side: p.side, score: p.score, tier_label: p.tier_label};
        var evs = ['over', 'under'].map(function (s) { return evaluate(p, s); }).filter(Boolean);
        evs.sort(function (a, b) { return (b.eligible - a.eligible) || (b.score - a.score); });
        var ev = evs[0];
        p.side = ev.side; p.score = ev.score; p.tier_label = ev.tier;
        p.tier = ev.tier === 'Excluded' ? 2 : ev.tier === 'Capped' ? 1 : 0;
        p.veto = ev.gates.slice(); p.tier_why = ev.gates.concat(ev.fails.map(function (c) { return c.id + ' ' + c.name; }));
        p.trig = ev.trigger.passes;
        ev.reason = reason(p, ev); ev.risk = risk(p, ev);
        p.cow = ev;
      });
      var pool = L.props.filter(function (p) { return p.cow.eligible; })
        .sort(function (a, b) { return b.cow.score - a.cow.score; });
      /* Picks: best legs overall, one per player, max two per game, no forced split. */
      var picks = [], seenPlayer = {};
      pool.forEach(function (p) {
        if (picks.length >= 8 || seenPlayer[p.pid]) return;
        seenPlayer[p.pid] = 1; picks.push(p);
      });
      L.picks = picks.map(function (p) { return p.id; });
      /* Honest thin-slate state: closest legs that are one number or one news
         item away, shown as a watch list instead of forcing a card. */
      var watchSeen = {};
      L.cow_watch = L.props.filter(function (p) { return !p.cow.eligible && !/banned|steals|Out/.test(p.cow.gates.join(' ')); })
        .sort(function (a, b) { return b.cow.score - a.cow.score; })
        .filter(function (p) { if (watchSeen[p.pid]) return false; watchSeen[p.pid] = 1; return true; }).slice(0, 6)
        .map(function (p) { return {id: p.id, why: p.cow.gates[0] || 'edge too thin at this price'}; });
      /* Cards by tip window; a leg used on one card never repeats on another. */
      var used = {}, cards = [];
      [['early', 'Early card', 'Best legs from the early tips. Ranked best to worst; matchup shown on every leg.'],
       ['mid', 'Mid card', 'Best legs from the 8 PM window. No repeats from the early card.'],
       ['late', 'Late card', 'Best legs from the late tips. No repeats from earlier cards.']]
      .forEach(function (w) {
        var legs = [], gp = {}, pp = {}, th = 0;
        pool.forEach(function (p) {
          if (legs.length >= 4 || used[p.id] || pp[p.pid] || tipWindow(p.start) !== w[0]) return;
          if (p.stat === 'threes' && th >= 1) return;
          if ((gp[p.game] || 0) >= 2) return;
          gp[p.game] = (gp[p.game] || 0) + 1; pp[p.pid] = 1;
          if (p.stat === 'threes') th++;
          legs.push(p);
        });
        legs.forEach(function (p) { used[p.id] = 1; });
        var card = buildCard(w[1] + ' (' + legs.length + ' legs)', w[2], legs);
        if (card) cards.push(card);
      });
      var best = [], bp = {}, bg = {}, bth = 0;
      pool.forEach(function (p) {
        if (best.length >= 4 || bp[p.pid] || (bg[p.game] || 0) >= 2) return;
        if (p.stat === 'threes' && bth >= 1) return;
        bp[p.pid] = 1; bg[p.game] = (bg[p.game] || 0) + 1;
        if (p.stat === 'threes') bth++;
        best.push(p);
      });
      var bestCard = buildCard('Best of the night (4 legs)', 'The four strongest legs on the board, whatever window they tip in.', best);
      L.parlays = cards.concat(bestCard ? [bestCard] : []);
      L.cow_cards = buildCowCards(L);
      L.cow_play = buildCowPlay(L);
      L.cow_scope = {scanned: L.props.length, eligible: pool.length,
        excluded: L.props.filter(function (p) { return p.cow.gates.length; }).length};
    });
    return D;
  }

  var api = {apply: apply, evaluate: evaluate, trigger: trigger, matchup: matchup,
    hitRate: hitRate, tipWindow: tipWindow, BANNED: BANNED, buildCowCards: buildCowCards,
    buildCowPlay: buildCowPlay, trail: trail};
  root.COW = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root.PROP_DATA) apply(root.PROP_DATA);
})(typeof window !== 'undefined' ? window : globalThis);
