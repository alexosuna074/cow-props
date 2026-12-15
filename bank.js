/* Bankroll and stake sizing. Everything is entered by hand (the books are not in the odds feed) and kept only in this browser. Nothing here places or suggests a bet:
   the stake line is arithmetic on the numbers you typed, and it refuses when the slip is negative EV. */
const BK_KEY = 'cow_bank';
const BK_BOOKS = ['Underdog', 'Hard Rock', 'PrizePicks', 'Other'];
const BK = (() => { try { const o = JSON.parse(localStorage.getItem(BK_KEY) || '{}'); return {tx: Array.isArray(o.tx) ? o.tx : [], frac: +o.frac > 0 && +o.frac <= 1 ? +o.frac : 0.25, cap: 0.05}; } catch (e) { return {tx: [], frac: 0.25, cap: 0.05}; } })();
const bkSave = () => { try { localStorage.setItem(BK_KEY, JSON.stringify({tx: BK.tx, frac: BK.frac})); } catch (e) { /* storage blocked */ } };
const bkMoney = x => (x < 0 ? '−' : '') + '$' + Math.abs(x).toFixed(2);

/* tx: {t, book, kind: 'deposit'|'withdrawal'|'bet', amt (deposit/withdrawal), stake, ret (bet: total returned, 0 if lost)} */
function bkBook(b) {
  const x = BK.tx.filter(t => t.book === b), dep = x.filter(t => t.kind === 'deposit').reduce((a, t) => a + t.amt, 0), wd = x.filter(t => t.kind === 'withdrawal').reduce((a, t) => a + t.amt, 0);
  const bets = x.filter(t => t.kind === 'bet'), staked = bets.reduce((a, t) => a + t.stake, 0), net = bets.reduce((a, t) => a + t.ret - t.stake, 0);
  return {book: b, dep, wd, bets: bets.length, staked, net, roi: staked ? net / staked : null, balance: dep - wd + net};
}
const bkTotal = () => BK_BOOKS.map(bkBook).reduce((a, b) => a + b.balance, 0);

/* fractional Kelly for a slip: p = correlation-adjusted chance all legs hit, pay = payout multiplier (total return per $1). f* = (p*pay - 1) / (pay - 1). */
function kelly(p, pay, bankroll, frac, cap) {
  if (!(pay > 1) || !(p > 0)) return {ok: false, why: 'Enter the payout multiplier to size a stake.'};
  const ev = p * pay - 1;
  if (ev <= 0) return {ok: false, ev, why: `Negative EV (${(p * 100).toFixed(1)}% × ${pay}x − 1 = ${ev.toFixed(3)} per $1). No stake: this slip loses money on average at your book's payout.`};
  const full = ev / (pay - 1), f = frac * full, capped = Math.min(f, cap);
  return {ok: true, ev, full, f, capped, hitCap: f > cap, stake: bankroll > 0 ? capped * bankroll : null, bankroll};
}
function kellyHtml(adj, pay) {
  const br = bkTotal(), k = kelly(adj, pay, br, BK.frac, BK.cap);
  if (!k.ok) return `<div class="warn" style="margin-top:8px"><b>Stake: none.</b> ${esc(k.why)}</div>`;
  return `<div class="panel" style="margin-top:8px"><b>Suggested stake: ${k.stake == null ? 'log your bankroll first' : bkMoney(k.stake)}</b>
    <div class="sub">Fractional Kelly: full Kelly f* = (p × pay − 1) ÷ (pay − 1) = (${(adj * 100).toFixed(1)}% × ${pay} − 1) ÷ ${(pay - 1).toFixed(2)} = ${(k.full * 100).toFixed(2)}% of bankroll.
    × ${BK.frac} (your Kelly fraction) = ${(k.f * 100).toFixed(2)}%${k.hitCap ? `, capped at ${(BK.cap * 100)}% of bankroll` : ` (under the ${(BK.cap * 100)}% cap)`} → ${(k.capped * 100).toFixed(2)}% × bankroll ${br > 0 ? bkMoney(br) : '(none logged)'}.
    Uses the correlation-adjusted chance and the payout you entered. A model estimate, not a guarantee; the app never places bets.</div></div>`;
}

function bkChart() {
  const bets = BK.tx.filter(t => t.kind === 'bet').sort((a, b) => a.t - b.t);
  if (bets.length < 2) return '<div class="sub">The chart needs at least two settled bets.</div>';
  const W = 640, H = 200, P = 40, cols = {Underdog: '#E8A33D', 'Hard Rock': '#2ee66b', PrizePicks: '#ffe08a', Other: '#93A3BE'}, cum = {}, series = {};
  bets.forEach((t, i) => { cum[t.book] = (cum[t.book] || 0) + t.ret - t.stake; (series[t.book] = series[t.book] || []).push([i, cum[t.book]]); });
  const all = Object.values(series).flat().map(p => p[1]), lo = Math.min(0, ...all), hi = Math.max(0, ...all), span = hi - lo || 1, x = i => P + i * (W - P - 10) / (bets.length - 1), y = v => H - 24 - (v - lo) / span * (H - 44);
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Net by book over time"><line x1="${P}" x2="${W - 10}" y1="${y(0)}" y2="${y(0)}" stroke="#ffe08a" stroke-dasharray="4 4"/>
    <text x="2" y="${y(hi) + 4}" fill="#93A3BE" font-size="10">${bkMoney(hi)}</text><text x="2" y="${y(lo) + 4}" fill="#93A3BE" font-size="10">${bkMoney(lo)}</text>
    ${Object.entries(series).map(([b, pts]) => `<polyline fill="none" stroke="${cols[b] || '#fff'}" stroke-width="2.5" points="${pts.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>`).join('')}</svg>
    <div class="sub">${Object.keys(series).map(b => `<span style="color:${cols[b] || '#fff'}">■</span> ${esc(b)}`).join(' · ')} · cumulative net per book, in the order bets were settled</div>`;
}

function viewBank() {
  const rows = BK_BOOKS.map(bkBook), tot = bkTotal(), staked = rows.reduce((a, r) => a + r.staked, 0), net = rows.reduce((a, r) => a + r.net, 0);
  const sel = id => `<select id="${id}">${BK_BOOKS.map(b => `<option>${b}</option>`).join('')}</select>`;
  return `<h1>Bankroll</h1><div class="sub">Entered by hand and kept in this browser only. Underdog, Hard Rock and PrizePicks are not in the odds feed, so nothing here is pulled from a book.</div>
  <div class="grid2" style="margin-top:12px"><div class="panel"><h2>Total</h2><div class="kv"><div><span class="mono">Bankroll</span><b>${bkMoney(tot)}</b></div><div><span class="mono">Net from bets</span><b class="${net >= 0 ? 'hg' : 'hr'}">${bkMoney(net)}</b></div><div><span class="mono">ROI</span><b class="${net >= 0 ? 'hg' : 'hr'}">${staked ? (net / staked * 100).toFixed(1) + '%' : '–'}</b></div></div>
      <div class="sub" style="margin-top:8px">Kelly fraction <input id="kfrac" class="mbin" type="number" step="0.05" min="0.05" max="1" value="${BK.frac}"> (default 0.25 = quarter Kelly) · stake never above ${BK.cap * 100}% of bankroll</div></div>
    <div class="panel"><h2>Net by book, over time</h2>${bkChart()}</div></div>
  <div class="panel" style="margin-top:12px"><h2>By book</h2><table class="books"><tr><th>Book</th><th>Deposited</th><th>Withdrawn</th><th>Bets</th><th>Staked</th><th>Net</th><th>ROI</th><th>Balance</th></tr>${rows.map(r => `<tr><td>${esc(r.book)}</td><td>${bkMoney(r.dep)}</td><td>${bkMoney(r.wd)}</td><td>${r.bets}</td><td>${bkMoney(r.staked)}</td><td class="${r.net >= 0 ? 'hg' : 'hr'}">${bkMoney(r.net)}</td><td>${r.roi == null ? '–' : (r.roi * 100).toFixed(1) + '%'}</td><td><b>${bkMoney(r.balance)}</b></td></tr>`).join('')}</table></div>
  <div class="grid2" style="margin-top:12px"><div class="panel"><h2>Deposit or withdrawal</h2>${sel('bkbook')} <select id="bkkind"><option value="deposit">Deposit</option><option value="withdrawal">Withdrawal</option></select> $<input id="bkamt" class="mbin" type="number" min="0" step="1"> <button class="chip on" data-bkadd="cash">Log it</button></div>
    <div class="panel"><h2>Settled bet</h2>${sel('bkbbook')} stake $<input id="bkstake" class="mbin" type="number" min="0" step="1"> returned $<input id="bkret" class="mbin" type="number" min="0" step="1"> <button class="chip on" data-bkadd="bet">Log it</button><div class="sub">Returned = total paid back including your stake; 0 for a loss.</div></div></div>
  <h2 style="margin-top:16px">History</h2><div style="overflow-x:auto"><table class="books">${BK.tx.slice().reverse().slice(0, 60).map(t => `<tr><td>${new Date(t.t).toLocaleDateString()}</td><td>${esc(t.book)}</td><td>${t.kind === 'bet' ? `bet: stake ${bkMoney(t.stake)}, returned ${bkMoney(t.ret)}` : esc(t.kind) + ' ' + bkMoney(t.amt)}</td><td><button class="x2" data-bkdel="${t.t}" aria-label="Delete">×</button></td></tr>`).join('') || '<tr><td>Nothing logged yet.</td></tr>'}</table></div>`;
}

document.addEventListener('click', e => {
  const a = e.target.closest('[data-bkadd],[data-bkdel]'); if (!a) return;
  if (a.dataset.bkdel) { BK.tx = BK.tx.filter(t => String(t.t) !== a.dataset.bkdel); bkSave(); render(); return; }
  const v = id => document.getElementById(id), n = id => parseFloat(v(id).value);
  if (a.dataset.bkadd === 'cash') { const amt = n('bkamt'); if (!(amt > 0)) return toast('Enter an amount above zero.'); BK.tx.push({t: Date.now(), book: v('bkbook').value, kind: v('bkkind').value, amt}); }
  else { const st = n('bkstake'), ret = n('bkret'); if (!(st > 0) || !(ret >= 0)) return toast('Enter a stake above zero and what came back (0 for a loss).'); BK.tx.push({t: Date.now(), book: v('bkbbook').value, kind: 'bet', stake: st, ret}); }
  bkSave(); render();
});
document.addEventListener('change', e => { if (e.target.id === 'kfrac') { const f = parseFloat(e.target.value); if (f > 0 && f <= 1) { BK.frac = f; bkSave(); render(); } } });
