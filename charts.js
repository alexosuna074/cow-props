/* Small SVG/HTML chart helpers + formatting. No dependencies. */
/* numbers from data are coerced before they enter HTML/attribute text, so a string can never smuggle markup in as a "number" */
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const validAmerican = v => Number.isFinite(v) && (v >= 100 || v <= -100);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* Score and tier shown separately on every card: the tier badge says how trustworthy the leg is, the raw score is the model's own number before any cap. */
const tierBadge = p => p && p.tier_label ? `<span class="tb tb-${esc(p.tier_label.replace(' ', '-').toLowerCase())}" title="${esc((p.tier_why || []).join('; ') || 'passes every decisive check')}">${esc(p.tier_label)}</span>` : '';
const scoreTxt = (p, adj) => `score ${adj != null ? adj : p.score}${p.raw != null ? ' · raw ' + p.raw : ''}`;
/* a typed line with no typed price must not show another book's number: say so instead */
const noPriceFor = (p, m) => !!(m && m.noPrice) || (typeof MB !== 'undefined' && !!p && !!MB.legs[p.id] && MB.legs[p.id].line != null && (MB.legs[p.id].odds == null));
const oddsTxt = (p, m) => noPriceFor(p, m) ? 'price not entered' : fmtOdds(m.odds);
const bookTxt = (p, side, m) => noPriceFor(p, m) ? (typeof MB !== 'undefined' ? MB.name : 'my book') : p.best[side][1];
const fmtOdds = o => o == null ? '–' : (o > 0 ? '+' + o : '' + o);
const pct = (x, d = 0) => x == null ? '–' : (x * 100).toFixed(d) + '%';
const fnum = (x, d = 1) => x == null || isNaN(x) ? '–' : (+x).toFixed(d);
const ord = n => { const s = ['th','st','nd','rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const impl = o => o > 0 ? 100 / (o + 100) : -o / (-o + 100);
const decimal = o => 1 + (o > 0 ? o / 100 : 100 / -o);
const hitCls = r => r == null ? '' : r >= .7 ? 'hg' : r >= .5 ? 'ha' : 'hr';
const ratio = h => (h && h[1]) ? h[0] / h[1] : null;
const hs = h => h ? `${h[0]}/${h[1]}` : '–';
const fmtDate = d => { const s = String(d); return s.length === 8 ? `${+s.slice(4, 6)}/${+s.slice(6)}` : 'W' + s; };
/* Games tip ~10 min after listed start (7:00 listed = 7:10 tip). */
const fmtTime = iso => { try { return new Date(new Date(iso).getTime() + 10 * 60000).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'}) + ' tip'; } catch (e) { return ''; } };
const fmtDay = iso => { try { return new Date(iso).toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York'}); } catch (e) { return ''; } };

function hitsAt(vals, line, side, n) {
  const v = n ? vals.slice(-n) : vals;
  if (!v.length) return null;
  return [v.filter(x => side === 'over' ? x > line : x < line).length, v.length];
}

/* Full bar chart with line overlay (like a hit-rate chart). */
function barChart({vals, labels, dates, line, side = 'over', n = 15, h = 270}) {
  const v = vals.slice(-n), lb = labels.slice(-n), dt = dates.slice(-n);
  const W = Math.max(560, v.length * 54 + 70), pad = {l: 38, r: 14, t: 24, b: 44};
  const mx = Math.max(line * 1.3, ...v, 1) * 1.1, iw = W - pad.l - pad.r, ih = h - pad.t - pad.b;
  const y = x => pad.t + ih - (x / mx) * ih, bw = Math.min(40, iw / v.length * .66), gap = iw / v.length;
  let s = `<svg viewBox="0 0 ${W} ${h}" width="100%" style="max-width:100%;height:auto;max-height:${h}px" role="img">`;
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const val = mx * i / ticks, yy = y(val);
    s += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" stroke="#ffffff10" stroke-dasharray="3 5"/><text x="${pad.l - 8}" y="${yy + 4}" text-anchor="end" fill="#6d6d79" font-size="11">${Math.round(val)}</text>`;
  }
  v.forEach((x, i) => {
    const cx = pad.l + gap * i + gap / 2, ok = side === 'over' ? x > line : x < line, push = x === line;
    const col = push ? '#A9B7CC' : ok ? '#22c55e' : '#ef4444', top = y(x);
    s += `<g><title>${esc(fmtDate(dt[i]))} ${esc(lb[i])}: ${x}</title><rect x="${cx - bw / 2}" y="${top}" width="${bw}" height="${Math.max(2, y(0) - top)}" rx="7" fill="${col}"/>`;
    s += `<text x="${cx}" y="${top - 6}" text-anchor="middle" fill="#fff" font-size="13" font-weight="700">${Number.isInteger(x) ? x : x.toFixed(1)}</text>`;
    s += `<text x="${cx}" y="${h - 24}" text-anchor="middle" fill="#9a9aa6" font-size="11">${esc(fmtDate(dt[i]))}</text><text x="${cx}" y="${h - 10}" text-anchor="middle" fill="#6d6d79" font-size="10.5">${esc(lb[i])}</text></g>`;
  });
  const ly = y(line);
  s += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${ly}" y2="${ly}" stroke="#F0B24A" stroke-width="2" stroke-dasharray="7 5"/><rect x="${pad.l - 36}" y="${ly - 11}" width="34" height="22" rx="6" fill="#F0B24A"/><text x="${pad.l - 19}" y="${ly + 4}" text-anchor="middle" fill="#1a1204" font-size="12" font-weight="800">${line}</text></svg>`;
  return s;
}

/* Mini last-N bars for the prop card. */
function tinyBars(vals, line, side, labels) {
  const v = vals.slice(-5), l = labels.slice(-5), mx = Math.max(line * 1.15, ...v, 1);
  return `<div class="tiny">${v.map(x => {
    const ok = side === 'over' ? x > line : x < line;
    return `<div class="${ok ? '' : 'm'}" style="height:${Math.max(8, x / mx * 78)}px"><i>${Number.isInteger(x) ? x : x.toFixed(1)}</i></div>`;
  }).join('')}</div><div class="tinyl">${l.map(t => `<span>${esc(t.replace('vs ', 'vs ').slice(0, 7))}</span>`).join('')}</div>`;
}

/* 30-segment rank meter: segment N (rightmost) = softest defense. */
function rankMeter(rank, n) {
  if (!rank) return '';
  let s = '<div class="meter">';
  for (let i = 1; i <= n; i++) s += `<i class="${i === rank ? 'me' : ''}" style="${i > n - 10 ? 'background:#12303a' : i <= 10 ? 'background:#2a1218' : ''}${i === rank ? ';background:#F0B24A' : ''}"></i>`;
  return s + `</div><div class="legend"><span>1 = toughest</span><span style="margin-left:auto">${n} = softest</span></div>`;
}

function shotBar(shot) {
  if (!shot) return '';
  const parts = [['0-3', 'Rim', '#ff7a59'], ['3-10', 'Short', '#F0B24A'], ['10-16', 'Mid', '#6aa8ff'], ['16-3P', 'Long 2', '#8FB4E8'], ['3P', '3PT', '#3ddc97']];
  return `<div class="shot">${parts.map(([k, , c]) => `<i style="width:${(shot[k] || 0) * 100}%;background:${c}"></i>`).join('')}</div>
  <div class="legend">${parts.map(([k, n, c]) => `<span><b style="color:${c}">●</b> ${n} ${pct(shot[k])}</span>`).join('')}</div>`;
}

/* Player photo, same sources as the hosted space: ESPN headshot first for NBA
   (pid is the ESPN id), then the Action Network image the pipeline bundles in
   p.img (the only photo source for NFL, whose pid is a gsis id), then initials.
   Real photos only — a missing/broken image falls through, never a stand-in. */
function avatar(p, cls = 'av', fb = cls) {
  const ini = p.player.split(' ').map(w => w[0]).slice(0, 2).join('');
  const espn = p.lg === 'nba' && /^\d+$/.test(String(p.pid))
    ? `https://a.espncdn.com/i/headshots/nba/players/full/${p.pid}.png` : '';
  const feed = /^https:\/\//.test(p.img || '') ? p.img : '';
  const srcs = [espn, feed].filter((s, i, a) => s && a.indexOf(s) === i);
  if (!srcs.length) return `<div class="${fb}">${esc(ini)}</div>`;
  const rest = srcs.slice(1).join('|');
  const onerr = `var r=(this.dataset.rest||'').split('|').filter(Boolean);`
    + `if(r.length){this.dataset.rest=r.slice(1).join('|');this.src=r[0];}`
    + `else{this.replaceWith(Object.assign(document.createElement('div'),{className:'${fb}',textContent:${JSON.stringify(ini)}}));}`;
  return `<img ${cls ? `class="${cls}"` : ''} src="${esc(srcs[0])}" data-rest="${esc(rest)}" alt="${esc(p.player)}" loading="lazy" referrerpolicy="no-referrer" onerror="${esc(onerr)}">`;
}

/* Shot map: where a player actually shoots (hex cells from play-by-play coordinates), cells coloured by how the OPPONENT defends that zone.
   Tags show the opponent's rank in each zone (1 = toughest ... 30 = softest). Court is drawn basket-at-top like the reference cards. */
const SC = 8.2, OX = 5, OY = 6;
const cx_ = x => OX + x * SC, cy_ = y => OY + (y + 4.25) * SC;
function zoneCol(r) { return !r ? '#8a8a9a' : r >= 21 ? '#2ee66b' : r <= 10 ? '#ff3d5e' : '#93A3BE'; }
const ZNAME = {rim: 'Rim', paint: 'Paint', mid_l: 'Mid L', mid_r: 'Mid R', corner_l: 'Corner 3 L', corner_r: 'Corner 3 R', top3: 'Above-break 3'};
function hexPath(x, y, r) { let d = ''; for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k + Math.PI / 6; d += (k ? 'L' : 'M') + (x + r * Math.cos(a)).toFixed(1) + ',' + (y + r * Math.sin(a)).toFixed(1); } return d + 'Z'; }
const ZTAG = {rim: [25, 4.8], paint: [25, 11], mid_l: [10, 8], mid_r: [40, 8], corner_l: [4.5, 1.5], corner_r: [45.5, 1.5], top3: [25, 27.5]};

function shotMap(dotsP, zones, opp, label) {
  /* Proper half-court (basket at top): 50ft wide, baseline to half-court
     47ft, rim 5.25ft from baseline (y=1 here), key 16x19, FT circle r=6
     at y=14.75, corner 3s at x=3/47, arc 23.75ft from rim. Boundary +
     half-court line drawn so it reads as a court, tags inside zones. */
  const W = OX * 2 + 50 * SC, H = OY * 2 + 44 * SC;
  const rk = z => (zones && zones[z] && zones[z].rank) || null;
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:440px;display:block;margin:8px auto" role="img"><rect width="${W}" height="${H}" rx="18" fill="#05080F"/>`;
  svg += `<g fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.6">`
    + `<rect x="${cx_(0)}" y="${cy_(-4.25)}" width="${50 * SC}" height="${44 * SC}"/>`
    + `<line x1="${cx_(0)}" x2="${cx_(50)}" y1="${cy_(39.75)}" y2="${cy_(39.75)}"/>`
    + `<path d="M${cx_(19)},${cy_(39.75)} A${6 * SC},${6 * SC} 0 0 0 ${cx_(31)},${cy_(39.75)}"/>`
    + `<rect x="${cx_(17)}" y="${cy_(-4.25)}" width="${16 * SC}" height="${19 * SC}" fill="#ffffff08"/>`
    + `<path d="M${cx_(19)},${cy_(14.75)} A${6 * SC},${6 * SC} 0 0 1 ${cx_(31)},${cy_(14.75)}"/>`
    + `<path d="M${cx_(19)},${cy_(14.75)} A${6 * SC},${6 * SC} 0 0 0 ${cx_(31)},${cy_(14.75)}" stroke-dasharray="5 5" stroke-opacity=".35"/>`
    + `<path d="M${cx_(3)},${cy_(-4.25)} V${cy_(9.5)} A${23.75 * SC},${23.75 * SC} 0 0 0 ${cx_(47)},${cy_(9.5)} V${cy_(-4.25)}"/>`
    + `<path d="M${cx_(21)},${cy_(1)} A${4 * SC},${4 * SC} 0 0 0 ${cx_(29)},${cy_(1)}"/>`
    + `<line x1="${cx_(22)}" x2="${cx_(28)}" y1="${cy_(-0.5)}" y2="${cy_(-0.5)}" stroke-width="2.4"/>`
    + `<circle cx="${cx_(25)}" cy="${cy_(1)}" r="${0.75 * SC}" stroke="#F0B24A" stroke-opacity=".9"/></g>`;
  if (dotsP && dotsP.cells && dotsP.cells.length) {
    const ns = dotsP.cells.map(c => c[2]).sort((a, b) => a - b), ref = Math.max(2, ns[Math.floor(ns.length * 0.95)]);
    for (const [x, y, n, m, z] of dotsP.cells) {
      const r = Math.min(1.15 * SC, 0.9 * SC * Math.sqrt(n / ref) + 1.3), c = zoneCol(rk(z));
      svg += `<path d="${hexPath(cx_(x), cy_(y), r)}" fill="${c}" fill-opacity="${Math.min(.95, .45 + .5 * Math.sqrt(n / ref))}"><title>${n} shots, ${m} made (${Math.round(m / n * 100)}%)</title></path>`;
    }
  }
  const tag = (z) => { const r = rk(z); if (!r) return ''; const [x, y] = ZTAG[z], c = zoneCol(r), w = 40, h = 20, X = cx_(x), Y = cy_(y);
    return `<g><rect x="${X - w / 2}" y="${Y - h / 2}" width="${w}" height="${h}" rx="6" fill="#05080F" fill-opacity=".92" stroke="${c}" stroke-width="2"/><text x="${X}" y="${Y + 4.6}" text-anchor="middle" fill="${r >= 21 ? '#2ee66b' : r <= 10 ? '#ff8a7a' : '#fff'}" font-size="12.5" font-weight="800">${ord(r)}</text></g>`; };
  svg += Object.keys(ZTAG).map(tag).join('') + '</svg>';
  const hasDots = !!(dotsP && dotsP.cells && dotsP.cells.length && dotsP.att);
  const head = hasDots ? `Shot map · ${dotsP.made} of ${dotsP.att} · ${Math.round(dotsP.made / dotsP.att * 100)}%` : `${esc(opp)} defense by zone`;
  const cap = hasDots ? `Where he shoots, coloured by how ${esc(opp)} defend that zone. Green is soft, red is tough. Tags: ${esc(opp)}'s rank (30th softest).` : `Tags: ${esc(opp)}'s rank defending each zone by FG% allowed (30th softest). Green is soft, red is tough.`;
  /* Zone breakdown: his real attempts by zone when the bundle has his shot
     sample; otherwise the opponent's zone defense only — never invented dots. */
  const zrows = Object.keys(ZTAG).map(z => {
    const zd = (zones || {})[z], r = rk(z), mine = hasDots && dotsP.zones ? dotsP.zones[z] : null;
    const detail = mine ? `${mine[0]} att · ${mine[1]} made · ${mine[0] ? Math.round(mine[1] / mine[0] * 100) : 0}%`
      : zd ? `${esc(opp)} allow ${Math.round(zd.fg * 1000) / 10}% (lg ${Math.round(zd.lg * 1000) / 10}%) · ${zd.att} att faced` : 'no zone data';
    return {z, r, att: mine ? mine[0] : 0, html: `<div class="zrow"><span style="background:${zoneCol(r)}"></span><b>${ZNAME[z]}</b><em>${detail}</em><i style="color:${zoneCol(r)}">${r ? ord(r) : '–'}</i></div>`};
  }).sort((a, b) => hasDots ? b.att - a.att : (b.r || 0) - (a.r || 0));
  const breakdown = `<div class="zlist"><div class="mono" style="margin:10px 0 2px">Zone breakdown · ${esc(opp)} rank (30th softest)</div>${zrows.map(x => x.html).join('')}</div>`;
  const nosample = (hasDots || label === 'team') ? '' : `<div class="zempty">No shot sample for this player in the current data bundle, so no dots are drawn. Showing ${esc(opp)} zone-defense ranks only; his dots appear automatically when the pipeline includes his shots.</div>`;
  return `<div class="mono" style="text-align:center;margin:4px 0">${head}</div>${svg}${nosample}<div class="cap" style="text-align:center;font-size:12.5px;margin-top:4px">${cap}</div>${breakdown}`;
}

/* Opponent's rank by position × stat (30 = softest). Highlights the player's position row and the prop's stat column. */
function posGrid(opp, mine, stat, lg) {
  const g = (D.lg[lg].pos_grid || {})[opp];
  if (!g) return '';
  const HIDE = new Set(['steals', 'blocks', 'stocks', 'turnovers']);
  const labels = {}; D.lg[lg].props.forEach(p => labels[p.stat] = p.label);
  const ORDER = ['points', 'rebounds', 'assists', 'threes', 'pr', 'pa', 'ra', 'pra'];
  const have = new Set(); Object.values(g).forEach(o => Object.keys(o).forEach(k => have.add(k)));
  let cols = [...have].filter(k => labels[k] && !HIDE.has(k)).sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  const short = {points: 'PTS', rebounds: 'REB', assists: 'AST', threes: '3PM', pr: 'P+R', pa: 'P+A', ra: 'R+A', pra: 'PRA'};
  const poss = lg === 'nba' ? ['PG', 'SG', 'SF', 'PF', 'C'] : ['QB', 'RB', 'WR', 'TE'];
  const cell = (x, hl) => !x ? '<td class="gx">–</td>' : `<td class="${x.rank >= 21 ? 'gs' : x.rank <= 10 ? 'gt' : ''} ${hl ? 'ghl' : ''}"><b>${ord(x.rank)}</b><em>${x.val.toFixed(1)}</em></td>`;
  return `<div class="mono" style="margin:12px 0 6px;text-align:center">${esc(opp)} defense vs each position · rank (30th softest) and allowed per game</div><div style="overflow-x:auto"><table class="pgrid"><tr><th></th>${cols.map(k => `<th class="${k === stat ? 'colhl' : ''}">${short[k] || esc((labels[k] || k).slice(0, 6))}</th>`).join('')}</tr>${poss.filter(ps => g[ps]).map(ps => `<tr class="${ps === mine ? 'rowhl' : ''}"><th>${ps}</th>${cols.map(k => cell(g[ps][k], ps === mine || k === stat)).join('')}</tr>`).join('')}</table></div>`;
}
