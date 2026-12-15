/* Phone tuning, run after every render: labels table cells so CSS can stack them into cards, and scrolls the sub-tab row to the active tab. Harmless on desktop (the CSS only applies at phone widths). */
function mobileTune() {
  const sn = document.querySelector('.subnav');
  if (sn) { const on = sn.querySelector('.on'); if (on) sn.scrollLeft = Math.max(0, on.offsetLeft - (sn.clientWidth - on.offsetWidth) / 2); }
  document.querySelectorAll('#view table.books, #view table.tbl').forEach(t => {
    if (t.closest('.gcard, .modal')) return;                // sportsbook grids keep their table layout
    const hr = [...t.rows].find(r => r.querySelector('th')); if (!hr) return;
    const heads = [...hr.cells].map(c => c.textContent.trim());
    if (heads.length < 4) { return; }
    t.classList.add('stack'); hr.classList.add('hd');
    [...t.rows].forEach(r => { if (r === hr) return; [...r.cells].forEach((c, i) => { if (c.colSpan > 1 || !heads[i]) c.classList.add('wide'); else c.dataset.label = heads[i]; }); });
  });
}
