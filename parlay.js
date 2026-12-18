/* Build my parlay: tell it what you want (games, number of legs, style) and it assembles the best legs the model has, using the same vetoes as the Favorites tab.
   Pure client-side from window.PROP_DATA; nothing is placed or sent anywhere. */
const PB_KEY = 'cow_pb';
const PB_DEF = {text: '', games: [], legs: 3, side: 'any', style: 'balanced', mk: [], floor: -200, relaxed: false, sameGame: false, target: 0, built: true, pick: null};
const PB = (() => { try { return Object.assign({}, PB_DEF, JSON.parse(localStorage.getItem(PB_KEY) || '{}'), {pick: null}); } catch (e) { return Object.assign({}, PB_DEF); } })();
const pbSave = () => { try { localStorage.setItem(PB_KEY, JSON.stringify(Object.assign({}, PB, {pick: null}))); } catch (e) { /* storage blocked */ } };
const PB_TEAMS = {ATL: 'hawks atlanta', BOS: 'celtics boston', BKN: 'nets brooklyn', CHA: 'hornets charlotte', CHI: 'bulls chicago', CLE: 'cavaliers cavs cleveland', DAL: 'mavericks mavs dallas',
  DEN: 'nuggets denver', DET: 'pistons detroit', GS: 'warriors golden', GSW: 'warriors golden', HOU: 'rockets houston', IND: 'pacers indiana', LAC: 'clippers', LAL: 'lakers', MEM: 'grizzlies memphis',
  MIA: 'heat miami', MIL: 'bucks milwaukee', MIN: 'timberwolves wolves minnesota', NO: 'pelicans orleans', NOP: 'pelicans orleans', NY: 'knicks york', NYK: 'knicks york', OKC: 'thunder oklahoma',
  ORL: 'magic orlando', PHI: '76ers sixers philadelphia', PHX: 'suns phoenix', POR: 'blazers portland', SAC: 'kings sacramento', SA: 'spurs antonio', SAS: 'spurs antonio', TOR: 'raptors toronto',
  UTAH: 'jazz utah', WSH: 'wizards washington'};
const PB_MK = {points: ['points', 'pts', 'scoring'], threes: ['threes', '3s', '3-pointers', 'three-pointers', '3pm'], rebounds: ['rebounds', 'boards', 'rebs'], assists: ['assists', 'dimes', 'ast'],
  pra: ['pra', 'points rebounds assists'], pr: ['pts+reb', 'points rebounds'], pa: ['pts+ast', 'points assists'], ra: ['reb+ast', 'rebounds assists']};
const PB_WORDS = {one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10};

const pbStarted = p => p.start && Date.parse(p.start) <= Date.now();
const pbGames = () => (L().games || []).filter(g => !g.start || Date.parse(g.start) > Date.now());
const pbTime = s => { try { return new Date(s).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}); } catch (e) { return ''; } };
const pbDec = o => o > 0 ? 1 + o / 100 : 1 + 100 / -o;
const pbAm = d => d >= 2 ? '+' + Math.round((d - 1) * 100) : '-' + Math.round(100 / (d - 1));

/* ---- plain-English request -> controls (rule based, so what it understood is shown and can be edited) ---- */
function pbParse(text) {
  const t = ' ' + text.toLowerCase().replace(/[,.;!?]/g, ' ') + ' ', out = {}, said = [];
  let m = t.match(/(\d+)\s*[- ]?\s*(leg|legs|pick|picks|team|teamer)/) || t.match(/\b(one|single|two|three|four|five|six|seven|eight|nine|ten)\s*[- ]?\s*(leg|legs|pick|picks|team|teamer)/);
  if (m) { out.legs = Math.max(1, Math.min(10, +m[1] || PB_WORDS[m[1]])); said.push(out.legs + (out.legs === 1 ? ' leg' : ' legs')); }
  else if (/\b(single|one) (best )?(pick|bet|leg|prop)\b|\bbest (pick|bet|prop|leg)\b/.test(t)) { out.legs = 1; said.push('1 leg'); }
  m = t.match(/\+\s?(\d{3,5})/);
  if (m) { out.target = +m[1]; said.push('payout around +' + m[1]); }
  if (/\b(whole night|all games|every game|tonight|entire slate|full slate)\b/.test(t)) { out.games = []; said.push('whole night'); }
  const gs = pbGames(), hit = new Set();
  gs.forEach(g => [g.away, g.home].forEach(c => { const w = (PB_TEAMS[c] || '').split(' ').filter(Boolean);
    if (new RegExp('\\b' + c.toLowerCase() + '\\b').test(t) || w.some(x => x.length > 3 && t.includes(' ' + x))) hit.add(g.id); }));
  const slate = new Set(gs.flatMap(g => [g.away, g.home])), absent = Object.keys(PB_TEAMS).filter(c => !slate.has(c) && (new RegExp('\\b' + c.toLowerCase() + '\\b').test(t) || PB_TEAMS[c].split(' ').some(x => x.length > 3 && t.includes(' ' + x))));
  if (absent.length) said.push(absent.join(', ') + (absent.length > 1 ? ' are' : ' is') + ' not playing in an upcoming game tonight, so ' + (absent.length > 1 ? 'they are' : 'it is') + ' ignored');
  if (hit.size) { out.games = [...hit].map(String); said.push([...hit].map(id => { const g = gs.find(x => x.id === id); return g.away + '@' + g.home; }).join(', ')); }
  if (/\b(overs?|over only)\b/.test(t) && !/\bunders?\b/.test(t)) { out.side = 'over'; said.push('overs'); }
  else if (/\bunders?\b/.test(t) && !/\bovers?\b/.test(t)) { out.side = 'under'; said.push('unders'); }
  if (/\b(safe|safest|conservative|lock|locks|high percentage|likely)\b/.test(t)) { out.style = 'safe'; said.push('safest'); }
  else if (/\b(value|edge|best price|plus money)\b/.test(t)) { out.style = 'value'; said.push('best value'); }
  else if (/\b(long ?shot|big payout|high payout|lottery|moonshot)\b/.test(t)) { out.style = 'value'; out.relaxed = true; said.push('longshot: best value, relaxed filters'); }
  const mk = Object.keys(PB_MK).filter(k => PB_MK[k].some(w => t.includes(' ' + w + ' ') || t.includes(' ' + w + 's ')));
  if (mk.length) { out.mk = mk; said.push(mk.join('/')); }
  if (/\b(same game|sgp)\b/.test(t)) { out.sameGame = true; said.push('same-game allowed'); }
  return {out, said};
}

/* ---- the pool of legs the builder may use: same rules as the Favorites top lists ---- */
function pbEligible(p, o) {
  const m = p.m[p.side];
  if (pbStarted(p) || !(m.edge > 0 && m.p >= 0.5) || (p.status && p.status.s === 'Out')) return false;
  if (p.tier === 2 || p.q || p.trig === false || p.h3u) return false;            // Tier A vetoes, questionable, trigger fail, cold-shooter under
  const n = [...m.F, ...m.H].filter(f => f.pass !== null).length;
  if (m.passes < Math.ceil((o.relaxed ? 10 : 11) * n / 12)) return false;
  if (m.odds < o.floor) return false;
  if (o.side !== 'any' && p.side !== o.side) return false;
  if (o.mk.length && !o.mk.includes(p.stat)) return false;
  if (o.games.length && !o.games.includes(String(p.game))) return false;
  const h = ratio(p.hit[p.side].l10);
  if (o.style === 'safe' && !(h != null && h >= 0.7)) return false;
  if (o.style === 'value' && m.edge < 0.03) return false;
  return true;
}
const pbKey = (p, style) => { const m = p.m[p.side]; return style === 'safe' ? m.p * 100 + 0.1 * p.score : style === 'value' ? m.edge * 400 + 0.3 * p.score : p.score; };

function pbBuild(o, n) {
  const pool = effProps().filter(p => pbEligible(p, o)).sort((a, b) => pbKey(b, o.style) - pbKey(a, o.style));
  const ngames = o.games.length || new Set(pool.map(p => p.game)).size || 1;
  const perGame = o.sameGame || ngames < n ? Math.ceil(n / Math.max(1, ngames)) : 1;       // too few games for the leg count: legs must share a game
  const perStat = Math.max(1, Math.ceil(n / 2)), chosen = [], seen = new Set(), pg = {}, ps = {};
  for (const p of pool) {
    if (chosen.length >= n) break;
    if (seen.has(p.pid) || (pg[p.game] || 0) >= perGame || (ps[p.stat] || 0) >= perStat) continue;
    if (chosen.some(k => k.game === p.game && k.stat === p.stat && k.side === p.side)) continue;   // same game + market + direction move together
    chosen.push(p); seen.add(p.pid); pg[p.game] = (pg[p.game] || 0) + 1; ps[p.stat] = (ps[p.stat] || 0) + 1;
  }
  return {legs: chosen, pool, shared: perGame > 1 && chosen.length > 1 && new Set(chosen.map(p => p.game)).size < chosen.length};
}

function pbResult() {
  const o = PB;
  let n = o.legs, r = pbBuild(o, n);
  if (o.target && !PB._explicitLegs) {                                                   // payout target and no leg count: smallest parlay that reaches it
    for (n = 1; n <= 8; n++) { r = pbBuild(o, n); if (r.legs.length < n || r.legs.reduce((d, p) => d * pbDec(p.m[p.side].odds), 1) >= pbDec(o.target)) break; }
  }
  if (PB.pick) { const idx = effProps().reduce((a, p) => (a[p.id] = p, a), {}); r.legs = PB.pick.map(id => idx[id]).filter(Boolean); }
  return Object.assign(r, {n});
}

function pbWhy(p) {
  const m = p.m[p.side], w = [], h = p.hit[p.side].l10, g = gapOf(p);
  if (h && h[1]) w.push(`hit ${h[0]}/${h[1]} of the last 10 (${pct(h[0] / h[1])})`);
  w.push(`projection ${fnum(p.proj)} vs line ${p.line}: ${g >= 0 ? '+' : ''}${(g * 100).toFixed(0)}% gap`);
  if (p.allowed && p.allowed.rank) w.push(`${p.opp} rank ${p.allowed.rank}/${p.allowed.n} defending ${p.pos} (${p.allowed.rank > p.allowed.n / 2 === (p.side === 'over') ? 'helps' : 'works against'} this ${p.side})`);
  const fails = [...m.F, ...m.H].filter(f => f.pass === false), warns = [...m.F, ...m.H].filter(f => f.warn && f.pass !== false);
  if (fails.length) w.push(`<span class="pbwarn">Heads up, it misses ${fails.length === 1 ? 'a check' : fails.length + ' checks'} (${fails.map(f => esc(f.name)).join(', ')}): ${esc(fails[0].note.slice(0, 120))}</span>`);
  else if (warns.length) w.push(`downgraded on ${warns.map(f => esc(f.name)).join(', ')}`);
  else w.push('passes every safety check');
  return w;
}

function pbLegHtml(p, i, r) {
  const m = p.m[p.side], alts = r.pool.filter(x => !r.legs.some(l => l.pid === x.pid)).slice(0, 4);
  return `<article class="pbleg ${m.full ? 'ok' : ''}"><div class="pbtop" data-open="${esc(p.id)}">${avatar(p)}
    <div class="pbinfo"><div class="pbname">${i + 1}. ${esc(p.player)}</div><div class="pbbet">${tierBadge(p)} ${ageBadge(p)} <span class="sidebadge ${p.side === 'over' ? 'o' : 'u'}">${p.side.toUpperCase()}</span> ${num(p.line)} ${esc(p.label)}</div>
    <div class="sub">${esc(p.team)} ${p.home ? 'vs' : '@'} ${esc(p.opp)} · ${pbTime(p.start)} · ${oddsTxt(p, m)} ${noPriceFor(p, m) ? '' : esc(p.best[p.side][1])}</div></div>
    <div class="pbprob"><b>${pct(m.p)}</b><span>chance to hit</span><span class="sub">${scoreTxt(p)}</span></div></div>
    <ul class="pbwhy">${pbWhy(p).map(x => `<li>${x}</li>`).join('')}</ul>
    ${mbBox(p)}${alts.length ? `<div class="pbswap"><span class="sub">Swap for:</span>${alts.map(a => `<button class="pbb sm" data-pbswap="${i}|${esc(a.id)}">${esc(a.player.split(' ').slice(-1)[0])} ${a.side[0].toUpperCase()} ${num(a.line)} ${esc(a.label)}</button>`).join('')}</div>` : ''}</article>`;
}

function pbSummary(r) {
  const legs = r.legs; if (!legs.length) return '';
  const dec = legs.reduce((d, p) => d * pbDec(p.m[p.side].odds), 1), naiveP = legs.reduce((a, p) => a * p.m[p.side].p, 1), prob = legs.length > 1 ? corrJoint(legs.map(p => ({p, side: p.side}))).adj : naiveP;
  const ev = prob * 10 * (dec - 1) - (1 - prob) * 10, weak = legs.reduce((w, p) => p.m[p.side].p < w.m[w.side].p ? p : w, legs[0]);
  const games = legs.map(p => p.game), shared = new Set(games).size < games.length;
  return `<div class="panel"><div class="kv"><div><span class="mono">Combined odds</span><b>${pbAm(dec)}</b></div><div><span class="mono">$10 pays</span><b>$${(10 * dec).toFixed(2)}</b></div>
    <div><span class="mono">Chance every leg hits</span><b>${pct(prob, 1)}</b><span class="sub">book implies ${pct(1 / dec, 1)}</span></div><div><span class="mono">Expected on $10</span><b class="${ev >= 0 ? 'hg' : ''}">${ev >= 0 ? '+' : '−'}$${Math.abs(ev).toFixed(2)}</b></div></div>
    <p class="sub">Fair price for that chance is ${pbAm(1 / Math.max(prob, 1e-4))}. Weakest leg: <b>${esc(weak.player)}</b> at ${pct(weak.m[weak.side].p)}.${shared ? ' <span class="warn">Some legs share a game, so their outcomes move together and the product of chances is only approximate.</span>' : ''}
    Every added leg multiplies the risk: even strong legs make a parlay a long shot, and model chances are estimates, not guarantees.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="chip" data-pbslip="1">＋ Add all to my slip</button><button class="chip" data-pbcopy="1">Copy</button></div></div>`;
}

function viewPB() {
  const gs = pbGames(), r = PB.built ? pbResult() : null, sel = PB.games.map(String);
  const btn = (attr, label, on) => `<button class="pbb ${on ? 'on' : ''}" ${attr}>${label}</button>`;
  const short = r && r.legs.length < r.n;
  const parsed = PB._said && PB._said.length ? `<div class="sub" style="margin-top:8px">I understood: ${PB._said.map(esc).join(' · ')}.</div>` : '';
  return `<h1>Build my parlay</h1>${mbPanel()}<p class="sub">Tell me what you want, or just pick below. I only use picks that pass the app's safety checks.</p>
  <div class="panel pbp"><textarea id="pbtext" rows="3" placeholder="Try: safest 4 legs for tonight, overs only&#10;or: 3 legs from BOS and MIL, points and threes&#10;or: something that pays about +600">${esc(PB.text)}</textarea>
    <button class="pbgo" data-pbgo="1">Build my parlay</button>${parsed}</div>
  <div class="panel pbp"><div class="pbh">Which games?</div><div class="pbgrid">${btn('data-pbgame="all"', 'Whole night', !sel.length)}${gs.map(g => btn(`data-pbgame="${esc(String(g.id))}"`, `${esc(g.away)} @ ${esc(g.home)}<small>${pbTime(g.start)}</small>`, sel.includes(String(g.id)))).join('') || '<span class="sub">No upcoming games left today.</span>'}</div>
    <div class="pbh">How many legs?</div><div class="pbrow"><button class="pbb sq" data-pbleg="-1">−</button><b class="pbn">${PB.legs}</b><button class="pbb sq" data-pbleg="1">+</button></div>
    <div class="pbh">What kind?</div><div class="pbgrid three">${[['safe', 'Safest', 'likeliest to hit'], ['balanced', 'Balanced', 'best overall'], ['value', 'Best value', 'biggest edge']].map(([k, n, s]) => btn(`data-pbstyle="${k}"`, `${n}<small>${s}</small>`, PB.style === k)).join('')}</div>
    <details class="pbmore"><summary>More options</summary>
      <div class="pbh">Over or under?</div><div class="pbgrid three">${['any', 'over', 'under'].map(s => btn(`data-pbside="${s}"`, s === 'any' ? 'Either' : s[0].toUpperCase() + s.slice(1) + 's', PB.side === s)).join('')}</div>
      <div class="pbh">Only these bets (none = all)</div><div class="pbgrid">${Object.keys(PB_MK).map(k => btn(`data-pbmk="${k}"`, k === 'pra' ? 'Pts+Reb+Ast' : k === 'pr' ? 'Pts+Reb' : k === 'pa' ? 'Pts+Ast' : k === 'ra' ? 'Reb+Ast' : k[0].toUpperCase() + k.slice(1), PB.mk.includes(k))).join('')}</div>
      <label class="pbck"><input type="checkbox" data-pbcb="sameGame" ${PB.sameGame ? 'checked' : ''}> Allow two legs from the same game</label>
      <label class="pbck"><input type="checkbox" data-pbcb="relaxed" ${PB.relaxed ? 'checked' : ''}> Loosen the safety checks a little (finds more legs)</label>
      <div class="pbh">Worst price I will take</div><select data-pbfloor>${[-150, -200, -250, -300].map(v => `<option value="${v}" ${PB.floor === v ? 'selected' : ''}>${v}</option>`).join('')}</select></details></div>
  ${!r ? '' : r.legs.length === 0 ? `<div class="panel pbp"><b>Nothing qualifies for that request.</b><div class="sub">Try more games, remove the bet-type or over/under limit, or loosen the safety checks. I will not fill a parlay with risky picks.</div></div>`
    : `${short ? `<div class="panel pbp warn">Only ${r.legs.length} of the ${r.n} legs you asked for pass the safety checks. I did not fill the rest with weak picks.</div>` : ''}${pbSummary(r)}${r.legs.map((p, i) => pbLegHtml(p, i, r)).join('')}`}
  <p class="sub" style="margin-top:16px">Model estimates, not betting advice. Nothing is placed for you. 21+.</p>`;
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-pbgo],[data-pbreset],[data-pbgame],[data-pbleg],[data-pbside],[data-pbstyle],[data-pbmk],[data-pbswap],[data-pbslip],[data-pbcopy]');
  if (!t) return;
  const d = t.dataset;
  if ('pbgo' in d) {
    const ta = document.getElementById('pbtext'); PB.text = ta ? ta.value : PB.text;
    const {out, said} = pbParse(PB.text); PB._explicitLegs = out.legs != null; PB._said = said;
    Object.assign(PB, {target: 0}, out); if (out.legs == null && !out.target) PB._explicitLegs = true; PB.built = true; PB.pick = null;
  } else if ('pbreset' in d) { Object.assign(PB, PB_DEF); PB._said = null; }
  else {
    PB.pick = null; PB._explicitLegs = true;
    if (d.pbgame) { PB.games = d.pbgame === 'all' ? [] : PB.games.includes(d.pbgame) ? PB.games.filter(x => x !== d.pbgame) : PB.games.concat(d.pbgame); PB.built = true; }
    else if (d.pbleg) { PB.legs = Math.max(1, Math.min(10, PB.legs + +d.pbleg)); PB.target = 0; PB.built = true; }
    else if (d.pbside) { PB.side = d.pbside; PB.built = true; }
    else if (d.pbstyle) { PB.style = d.pbstyle; PB.built = true; }
    else if (d.pbmk) { PB.mk = PB.mk.includes(d.pbmk) ? PB.mk.filter(x => x !== d.pbmk) : PB.mk.concat(d.pbmk); PB.built = true; }
    else if (d.pbswap) { const [i, id] = d.pbswap.split('|'), r = pbResult(); r.legs[+i] = effProps().find(x => x.id === id) || r.legs[+i]; PB.pick = r.legs.map(p => p.id); }
    else if ('pbslip' in d) {
      pbResult().legs.forEach(p => { if (!SLIP.legs.some(x => x.lg === S.lg && x.id === p.id && x.side === p.side)) SLIP.legs.push({lg: S.lg, id: p.id, side: p.side, line: p.line, odds: p.m[p.side].odds, player: p.player, label: p.label, team: p.team, opp: p.opp, home: p.home, game: p.game, start: p.start}); });
      saveSlip(); renderSlip(); toast('Parlay added to your slip.'); return;
    } else if ('pbcopy' in d) {
      const txt = pbResult().legs.map(p => `${p.player} ${p.side} ${num(p.line)} ${p.label} (${p.team} ${p.home ? 'vs' : '@'} ${p.opp}) ${fmtOdds(p.m[p.side].odds)}`).join('\n');
      try { navigator.clipboard.writeText(txt).then(() => toast('Copied.'), () => toast('Copy was blocked here: select the legs and copy by hand.')); } catch (err) { toast('Copy was blocked here: select the legs and copy by hand.'); }
      return;
    }
  }
  pbSave(); render();
});
document.addEventListener('change', e => {
  const d = e.target.dataset || {};
  if (d.pbcb) { PB[d.pbcb] = e.target.checked; PB.pick = null; PB.built = true; pbSave(); render(); }
  else if ('pbfloor' in d) { PB.floor = +e.target.value; PB.pick = null; PB.built = true; pbSave(); render(); }
});
document.addEventListener('input', e => { if (e.target.id === 'pbtext') { PB.text = e.target.value; pbSave(); } });
