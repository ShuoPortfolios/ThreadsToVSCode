// A read-only mirror of the PTT terminal, drawn as DOM inside the workbench panel with the
// editor's terminal palette. It only displays what ptt/hook.js reports; typing still goes to
// the page's own hidden input, so IME, paste and the site's key mapping keep working.
(() => {
  'use strict';
  const T = globalThis.TVSC;
  const LH = 18; // row height in px, matches .trow in styles.js

  T.pttTerm = () => {
    const { h } = T;
    const rows = [];
    const cursor = h('div', { class: 'tcur' });
    const grid = h('div', { class: 'tgrid' }, cursor);
    const note = h('div', { class: 'tnote', hidden: true });
    const el = h('div', { class: 'term' }, grid, note);

    const renderRow = (rowEl, runs) => {
      rowEl.replaceChildren(...runs.map(([fg, bg, flags, text]) => {
        const s = h('span', { class: `f${fg}` + (bg ? ` b${bg}` : '') + (flags & 2 ? ' u' : '') });
        // Double-width characters each get a fixed two-cell box: the CJK fallback font is
        // not exactly twice the width of the monospace font, and columns must line up.
        if (flags & 1) for (const ch of text) s.append(h('span', { class: 'w', text: ch }));
        else s.textContent = text;
        return s;
      }));
    };

    return {
      el,
      update(msg) {
        while (rows.length < msg.rows) { const r = h('div', { class: 'trow' }); rows.push(r); grid.append(r); }
        while (rows.length > msg.rows) rows.pop().remove();
        grid.style.width = msg.cols + 'ch';
        for (const [r, runs] of msg.changed) if (rows[r]) renderRow(rows[r], runs);
        cursor.style.left = `calc(${msg.cur[0]} * 1ch)`;
        cursor.style.top = msg.cur[1] * LH + 'px';
      },
      setFocused(on) { el.classList.toggle('focus', !!on); },
      setNote(text) { note.hidden = !text; note.textContent = text || ''; },
      height: (nRows) => nRows * LH,
    };
  };
})();
