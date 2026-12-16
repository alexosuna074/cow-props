/* Strategic cow mark (SVG, Midnight Barn palette): header mascot lives in
   index.html; this one is only for Ask Cow, best of the night, empty states. */
function cowMark(size) {
  const s = size || 22;
  return `<span class="cowmark" aria-hidden="true"><svg width="${s}" height="${s}" viewBox="0 0 64 64"><ellipse cx="14" cy="20" rx="9" ry="6" fill="#162A4D" transform="rotate(-30 14 20)"/><ellipse cx="50" cy="20" rx="9" ry="6" fill="#162A4D" transform="rotate(30 50 20)"/><path d="M18 12 Q32 4 46 12 L48 34 Q48 52 32 52 Q16 52 16 34 Z" fill="#F5EFE0"/><ellipse cx="24" cy="24" rx="7" ry="9" fill="#162A4D"/><circle cx="40" cy="26" r="3" fill="#162A4D"/><circle cx="24" cy="26" r="2.4" fill="#F5EFE0"/><ellipse cx="32" cy="44" rx="11" ry="7" fill="#e8a0a8"/><circle cx="27" cy="44" r="2" fill="#8a4b3a"/><circle cx="37" cy="44" r="2" fill="#8a4b3a"/><circle cx="32" cy="56" r="4" fill="#E8A33D"/></svg></span>`;
}
/* Prop cards, filter checklists, parlay + stress-test renderers. */
const SIDE_LABEL = {over: 'Over', under: 'Under'};

function snapTime(lg) {
  const s = ((window.PROP_DATA || {}).meta || {})[lg + '_odds_snapshot'];
  if (!s) return '';
  try { return new Date(s.replace(' ', 'T').replace(/(\+00:00)?$/, s.includes('Z') || s.includes('+') ? '' : 'Z')).toLocaleString('en-US', {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'}) + ' ET'; } catch (e) { return s; }
}

function chips(m) {
  return [...m.F, ...m.H].map(f => `<span class="${f.pass === true ? 'p' : f.pass === false ? 'f' : 'u'}" title="${esc(f.name + ': ' + f.note)}">${esc(f.id)} ${f.pass === true ? '✓' : f.pass === false ? '✕' : '–'}</span>`).join('');
}

function matchupText(p) {
  const a = p.allowed;
  if (!a || a.rank == null) return 'Not enough data for this position and stat.';
  return `${p.opp} allow ${fnum(a.val, 1)} ${p.label} a game to ${p.pos}s (league avg ${fnum(a.lg, 1)}), <b>${ord(a.rank)} of ${a.n}</b> (${a.n}th is softest)`;
}

function flagsHtml(p) {
  const f = [];
  if (p.status) f.push(`<span class="fg warn">⚠ ${esc(p.player.split(' ').slice(-1)[0])} ${esc(p.status.s)} — ${esc(p.status.note)}</span>`);
  const mv = p.move;
  if (mv) {
    const nowP = p.best[p.side][0], openP = p.side === 'over' ? mv.open_over : mv.open_under;
    if (mv.open_line !== mv.line) f.push(`<span class="fg mv">Line moved ${mv.open_line} → ${mv.line}${(p.side === 'over' ? mv.line > mv.open_line : mv.line < mv.open_line) ? ' (against this side)' : ' (toward this side)'}</span>`);
    else if (openP != null && nowP != null && Math.abs(impl(nowP) - impl(openP)) >= .03) f.push(`<span class="fg mv">Price ${fmtOdds(openP)} → ${fmtOdds(nowP)}${impl(nowP) > impl(openP) ? ' (market agreeing)' : ' (market cooling)'}</span>`);
  }
  const x = p.inj_x;
  if (x && x.disagree) f.push(`<span class="fg warn" title="Two sources, two answers: treated as uncertain, not guessed">Injury sources disagree: ESPN ${esc((x.src || {}).espn || 'not listed')} · CBS ${esc((x.src || {}).cbs || 'not listed')}</span>`);
  ((p.ctx || {}).top2 || []).forEach(t => {
    if (t.unverified) f.push(`<span class="fg warn">Star teammate status unverified: ${esc(t.name)} (${t.usg}% usage, played ${t.played_l5} of last 5, not listed in ESPN or CBS)</span>`);
    else if (t.disagree) f.push(`<span class="fg warn">Teammate ${esc(t.name)}: sources disagree (ESPN ${esc((t.src || {}).espn || 'not listed')} · CBS ${esc((t.src || {}).cbs || 'not listed')})</span>`);
  });
  (p.team_news || []).slice(-2).forEach(n => f.push(`<span class="fg">${esc(n.team)}: ${esc(n.name)} ${esc(n.from)} → ${esc(n.to)}</span>`));
  return f.length ? `<div class="flags">${f.join('')}</div>` : '';
}

function lineAge(p) {
  /* Per-prop snap when present; Muse-board props carry none, so fall back to
     the board-level odds snapshot / generated time (the header timestamp). */
  const meta = ((window.PROP_DATA || {}).meta || {});
  const raw = p.snap || meta[(p.lg || 'nba') + '_odds_snapshot'] || meta.generated || '';
  const t = Date.parse(String(raw).replace(' ', 'T').replace(/(\+00:00)?$/, /Z|\+/.test(String(raw)) ? '' : 'Z'));
  if (!t) return {txt: '', stale: false, mins: null};
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000)), txt = mins < 90 ? `${mins} min ago` : `${(mins / 60).toFixed(1)} h ago`;
  return {txt, stale: mins > 30, mins, snap: raw};
}

/* Per-card freshness: minutes since the line was checked, red past 30. A ticker (app.js) keeps the text current without re-rendering. */
function ageBadge(p) {
  const a = lineAge(p), mv = p.seen ? ` <span class="mvb" title="First shown at ${num(p.seen.line)}">moved ${num(p.seen.line)} → ${num(p.seen.now)}</span>` : '';
  return `${typeof watchBadge === 'function' ? watchBadge(p) : ''}${a.mins == null ? '' : `<span class="agebadge ${a.stale ? 'old' : ''}" data-snap="${esc(a.snap || '')}">line ${a.txt}</span>`}${mv}`;
}

function specBlock(p) {
  const side = p.side, m = p.m[side], c = p.ctx, pm = p.pm, age = lineAge(p), g = m.gap, mg = m.margin, tr = m.trigger;
  const need = ['assists', 'rebounds', 'ra'].includes(p.stat) ? 20 : 15;
  const rows = [];
  rows.push(`<div style="margin:6px 0">${watchBtn(p)}</div>`);
  rows.push(`<div class="kv"><div><span class="mono">Line · price · book</span><b>${side === 'over' ? 'O' : 'U'} ${num(p.line)} · ${oddsTxt(p, m)} · ${esc(bookTxt(p, side, m))}</b></div>
    <div><span class="mono">Line checked</span><b class="${age.stale ? 'hr' : 'hg'}">${esc(snapTime(p.lg))}${age.txt ? ` (${age.txt})` : ''}</b></div>
    <div><span class="mono">Gap vs line</span><b class="${g * 100 >= need ? 'hg' : 'hr'}">${g >= 0 ? '+' : ''}${(g * 100).toFixed(0)}% (need ${need}%)</b></div>
    <div><span class="mono">Edge vs price</span><b class="${m.edge > 0 ? 'hg' : 'hr'}">${m.edge >= 0 ? '+' : ''}${(m.edge * 100).toFixed(1)} pts (${Math.round(m.p * 100)}% vs ${Math.round(m.implied * 100)}% implied)</b></div>
    <div><span class="mono">Clearance margin</span><b>${mg.hits ? `${mg.abs} avg past line on ${mg.hits}/${mg.n} hits` : 'no hits last ' + mg.n}</b></div>
    <div><span class="mono">Projection</span><b>${fnum(p.proj, 1)} vs ${num(p.line)}</b></div></div>`);
  if (age.stale) rows.push(`<div class="warn">Line was checked ${age.txt}. Re-check your book: if the number moved, this grade no longer applies.</div>`);
  if (p.seen) rows.push(`<div class="warn">Line moved: first shown at ${num(p.seen.line)}, now ${num(p.seen.now)}.${(p.veto || []).some(w => /moved past/.test(w)) ? ' It is past the trigger, so this leg is demoted and left out of ranked lists.' : ' It still passes the trigger.'}</div>`);
  if (pm) {
    const d = pm.l10 != null ? pm.proj - pm.l10 : 0, flag = pm.l10 != null && Math.abs(d) >= 4;
    rows.push(`<div class="${flag ? 'warn' : 'cap'}" style="margin:6px 0"><b>Projected minutes ${pm.proj}</b>${pm.low != null ? ` <span class="mono">(range ${pm.low} – ${pm.high}: the chance above already averages over this range)</span>` : ''}${pm.l10 != null ? ` (last 10: ${pm.l10}${flag ? `; <b>${d > 0 ? '+' : ''}${d.toFixed(1)} min vs L10</b>` : ''})` : ''}${(pm.notes || []).length ? '<br>' + pm.notes.map(esc).join(' · ') : ''}</div>`);
  }
  const bits = [];
  if (c.usg) bits.push(`usage ${c.usg}%`);
  if (c.script && c.script.total) bits.push(`total ${c.script.total} (slate median ${c.script.lg_total})`);
  if (c.spread != null) bits.push(`spread ${c.spread > 0 ? '+' : ''}${c.spread}`);
  if (c.b2b) bits.push('back-to-back'); if (c.in4) bits.push('3rd game in 4 nights');
  if (bits.length) rows.push(`<div class="cap" style="margin:4px 0">${bits.join(' · ')}</div><div class="cap" style="margin:2px 0;font-size:11px">${esc(c.script_text || '')}</div>`);
  if (p.hybrid) rows.push(`<div class="warn">Hybrid: listed ${esc(p.pos_listed)}, plays ${esc(c.dvp_label)}. DvP is blended: low confidence.</div>`);
  if (tr) rows.push(`<div class="cap" style="margin:6px 0"><b>Trigger:</b> ${tr.playable == null ? esc(tr.note) : `playable at ${tr.playable} or ${side === 'over' ? 'lower' : 'higher'}, pass at ${tr.pass_at}${tr.passes_now ? ' (tonight\'s number passes)' : ' (tonight\'s number does not)'}; price at other numbers not checked`}</div>`);
  if ((p.corr || []).length) rows.push(`<div class="warn">Correlated: ${p.corr.map(x => `${x.level === 'heavy' ? '<b>HEAVY</b> ' : ''}${esc(x.text)}`).join(' · ')}</div>`);
  const bad = [...m.F, ...m.H].filter(f => f.pass === false);
  rows.push(bad.length ? `<div class="mono" style="margin-top:8px">Failed filters</div>${bad.map(f => `<div class="cap" style="margin:2px 0"><b>${esc(f.id)}</b> ${esc(f.note)}</div>`).join('')}` : '<div class="cap" style="margin-top:8px">No filter failed.</div>');
  const co = (p.ctx.cohort || {});
  if (co.n != null) rows.push(`<div class="cap" style="margin-top:6px">Similar-profile history vs ${esc(p.opp)}: ${co.n < 10 ? `<b>low confidence, only ${co.n} games</b>` : `${co.n} games`}${co.ratio ? `; they produced ${(co.ratio * 100).toFixed(0)}% of their usual ${esc(p.label)}` : ''}</div>`);
  return `<div class="sect"><div class="mono">Card detail</div>${rows.join('')}</div>`;
}


function cowBlock(p) {
  if (!p.cow) return '';
  var c = p.cow;
  return `<div class="cowbox"><div class="mono">Cow's verdict · ${esc(c.tier)} · score ${c.score}</div>
    <div class="cowrow"><span class="cowpill ${c.matchup.verdict}">Matchup ${c.matchup.verdict}</span>
    <span class="cowpill trig">${esc(c.trigger.text)}</span>
    <span class="cowpill">${c.passes}/${c.decisive} checks pass</span></div>
    <p class="cowreason">${esc(c.reason)}</p>
    <p class="cowrisk"><b>Risk:</b> ${esc(c.risk)}</p></div>`;
}

function propCard(p, idx) {
  const side = p.side, m = p.m[side], full = m.full, h = p.hit[side];
  const fails = [...m.F, ...m.H].filter(f => f.pass === false).map(f => f.id);
  const matchup = p.home ? `${p.opp} @ ${p.team}` : `${p.team} @ ${p.opp}`;
  const coh = (p.ctx.cohort || {}).last3 || [];
  const nF = m.F.length + m.H.length, tag = full ? `ALL ${nF} FILTERS PASS` : `${m.passes}/${nF} FILTERS`;
  return `<article class="card ok ${full ? 'full' : ''}" data-open="${esc(p.id)}">
  <div class="hero">${avatar(p, '', 'ini')}<span class="badge ${full ? 'ok' : 'miss'}">${tag}</span><span class="rankno">#${idx + 1} · score ${p.cow ? p.cow.score : p.score}</span><div class="hbadges">${tierBadge(p)} ${ageBadge(p)}</div>
    <span class="tag l">${esc(matchup)}</span><span class="tag r">${esc(p.pos)}</span></div>
  <div class="cbody">
    <div class="ctitle">${esc(p.player)}<em class="${side}">${SIDE_LABEL[side]} ${num(p.line)} ${esc(p.label)}</em></div>
    ${flagsHtml(p)}${cowBlock(p)}<div class="sect"><div class="mono">Model ${side} (shrunk toward market)</div><div class="big ${side}">${Math.round(m.p * 100)}%</div>
      <div class="cap">chance to clear ${num(p.line)}, price-adjusted</div>
      <div class="dual"><div class="box"><b>${oddsTxt(p, m)}</b><span>${noPriceFor(p, m) ? esc(bookTxt(p, side, m)) : 'Best price · ' + esc(p.best[side][1])}</span></div><div class="box"><b>${fnum(p.avg.season, 1)}</b><span>Season average</span></div></div></div>
    ${specBlock(p)}
    <div class="sect"><div class="mono">How often he ${side === 'over' ? 'clears' : 'stays under'} it</div>
      <div class="tri"><div class="box"><b>${hs(h.l5)}</b><span>last 5</span></div><div class="box"><b>${hs(h.l10)}</b><span>last 10</span></div><div class="box"><b>${hs(h.season)}</b><span>season</span></div></div></div>
    <div class="sect"><div class="mono">Last 5 games · ${esc(p.label)}</div>${tinyBars(p.vals, p.line, side, p.opps)}
      <div class="cap" style="font-size:11.5px">Oldest to newest. Line tonight: ${num(p.line)}.</div></div>
    <div class="sect"><div class="mono">The matchup</div><div class="matchup">${matchupText(p)}</div>${p.lg === 'nba' ? shotMap(D.lg.nba.dots[p.pid], (D.lg.nba.zones || {})[p.opp], p.opp) : ''}${posGrid(p.opp, p.pos, p.stat, p.lg)}
      ${coh.length ? `<div class="mono" style="margin:12px 0 2px">Last ${coh.length} ${esc(p.pos)}s vs ${esc(p.opp)} (vs own season avg)</div>${coh.map(c => `<div class="prow"><div class="n">${esc(c.name)}<s>${esc(c.team)} · ${fmtDate(c.date)}</s></div><span style="font-size:11px;opacity:.75">avg ${c.avg}</span><div class="v ${c.v > c.avg ? 'hi' : 'lo'}">${c.v}</div></div>`).join('')}` : ''}</div>
    <div class="sect"><div class="mono">Cow checks (tap card for reasons)</div><div class="chk">${chips(m)}</div></div>
    <div style="text-align:center;margin-top:12px"><button class="chip" data-slip="${esc(p.id)}">＋ Add to my slip</button></div><div class="foot">COW PROPS · MODEL ESTIMATE · NOT BETTING ADVICE · 21+<br>PRICES: ${esc(p.best[side][1])} · LINES AS OF ${esc(snapTime(p.lg))}</div>
  </div></article>`;
}

function filterList(m) {
  return [...m.F, ...m.H].map(f => `<div class="fl"><div class="d ${f.pass === true ? 'p' : f.pass === false ? 'f' : 'u'}">${f.pass === true ? '✓' : f.pass === false ? '✕' : '–'}</div><div><b>${esc(f.id)} · ${esc(f.name)}</b><br><span>${esc(f.note)}</span></div></div>`).join('');
}

function parlayCard(pr, byId) {
  
  return `<div class="panel parlay"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="margin:0">${/best of the night/i.test(pr.name) ? cowMark(24) : ''}${esc(pr.name)}</h2><span class="pill g">${Math.round(pr.est_prob * 100)}% all legs</span></div>
  <div class="sub" style="margin:4px 0 8px">${esc(pr.note)}</div>
  ${pr.legs.map(l => `<div class="leg" data-open="${esc(l.id)}" style="cursor:pointer"><span class="sidebadge ${l.side === 'over' ? 'o' : 'u'}">${l.side.toUpperCase()}</span><div class="n">${esc(l.player)} ${l.line} ${esc(l.label)}<s>${esc(l.matchup)} · ${fmtTime(l.start)} · ${esc(l.book)} · model ${Math.round(l.p * 100)}%</s></div><b class="odds">${fmtOdds(l.odds)}</b></div>`).join('')}
  <div class="kv"><div><span class="mono">Combined odds</span><b>${fmtOdds(pr.combined_odds)}</b></div><div><span class="mono">$10 pays</span><b>$${pr.payout10.toFixed(2)}</b></div>
  <div><span class="mono">Implied prob</span><b>${pct(pr.implied, 1)}</b></div><div><span class="mono">Est. true prob</span><b>${pct(pr.est_prob, 1)}</b></div>
  <div style="grid-column:1/3"><span class="mono">Expected value per $10</span><b class="${pr.ev10 >= 0 ? 'hg' : 'hr'}">${pr.ev10 >= 0 ? '+' : '−'}$${Math.abs(pr.ev10).toFixed(2)} ${pr.ev10 < 0 ? '(negative EV — do not force it)' : '(model estimate, not guaranteed)'}</b></div></div>
  ${pr.weakest ? `<div class="warn"><b>Weakest leg:</b> ${esc(pr.weakest.player)} ${pr.weakest.side} ${pr.weakest.line} ${esc(pr.weakest.label)} (${Math.round(pr.weakest.p * 100)}%): ${esc(pr.weakest.why)}</div>` : ''}
  <div class="warn">${esc(pr.corr)}</div>${pr.no_repeat ? `<div class="cap" style="margin-top:6px">${esc(pr.no_repeat)}</div>` : ''}</div>`;
}

function stressTest(parlay, props) {
  if (!parlay) return '';
  const legs = parlay.legs.map(l => ({...l, p0: props[l.id]}));
  const weakest = legs.reduce((a, b) => (a.p < b.p ? a : b));
  const items = [`<li><b>Most likely to fail:</b> ${esc(weakest.player)} ${weakest.side} ${weakest.line} ${esc(weakest.label)} — lowest model probability (${Math.round(weakest.p * 100)}%). ${esc((weakest.p0.m[weakest.side].F.find(f => f.pass === false) || {}).note || 'Main risk is ordinary variance in a noisy stat.')}</li>`];
  legs.forEach(l => {
    const m = l.p0.m[l.side], inj = (l.p0.ctx.inj_notes || []).filter(n => /Day-To-Day|Questionable|Doubtful|returns/i.test(n));
    if (inj.length) items.push(`<li><b>Drop if late news:</b> ${esc(l.player)} — ${esc(inj.join('; '))}</li>`);
    const mf = [...m.F, ...m.H].filter(f => f.pass === false);
    if (mf.length) items.push(`<li><b>Filter misses on ${esc(l.player)}:</b> ${mf.map(f => esc(f.id + ' ' + f.name)).join(', ')}</li>`);
  });
  items.push(`<li><b>Re-check before tip:</b> injury report and starting lineups, each leg's line and price (they move), and that the book offers the same line. If your book's line differs, re-price the leg on your number.</li>`);
  return `<div class="panel stress"><h2>Stress test</h2><ul style="padding-left:18px;margin:0">${items.join('')}</ul></div>`;
}
