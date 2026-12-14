// term.ptt.cc, MAIN world, document_start.
// The site draws its terminal on a canvas, so there is no DOM to read. It does expose its
// instance as window.app; this file turns app.buf (the 80x24 cell grid) into plain data
// for the UI in the isolated world, and relays the few things the UI may ask for.
// It never listens to key or send events, so it cannot see what is typed.
//
// hook -> ui  { type:'screen', full, changed:[[row, runs]], cols, rows, cur:[x,y], page, conn }
//             run = [fg 0-15, bg 0-7, flags (1 = double-width cells, 2 = underline), text]
// ui -> hook  { type:'ready' } | { type:'send', data } | { type:'reconnect' }
(() => {
  'use strict';
  if (window.top !== window || window.__tvscPtt) return;
  Object.defineProperty(window, '__tvscPtt', { value: true });

  const ORIGIN = location.protocol === 'file:' ? '*' : location.origin; // file: only for dev/ptt-mock.html
  let app = null;
  let sent = [];      // last JSON sent per row, to post only rows that changed
  let lastMeta = '';
  let timer = 0;

  const post = (msg) => { msg.__tvsc = 'hook'; window.postMessage(msg, ORIGIN); };

  const encodeRow = (line, cols) => {
    const runs = [];
    let run = null;
    for (let x = 0; x < cols; x++) {
      const c = line[x];
      if (c && (c.isDBCSTrail || c.ch === '')) continue; // second half of a double-width character
      const ch = c && c.ch ? c.ch : ' ';
      const fg = c ? (typeof c.getFg === 'function' ? c.getFg() : c.fg + (c.bright ? 8 : 0)) : 7;
      const bg = c ? (typeof c.getBg === 'function' ? c.getBg() : c.bg) : 0;
      const flags = (c && c.isDBCSLead ? 1 : 0) | (c && c.underLine ? 2 : 0);
      if (run && run[0] === fg && run[1] === bg && run[2] === flags) run[3] += ch;
      else runs.push((run = [fg, bg, flags, ch]));
    }
    // trailing blanks on the default background carry no information
    while (runs.length) {
      const last = runs[runs.length - 1];
      if (last[1] !== 0 || last[2] & 2 || last[3].trim()) break;
      runs.pop();
    }
    return runs;
  };

  const emit = (full) => {
    const b = app && app.buf;
    if (!b || !Array.isArray(b.lines)) return;
    if (sent.length !== b.rows) { sent = []; full = true; }
    const changed = [];
    for (let r = 0; r < b.rows; r++) {
      const runs = encodeRow(b.lines[r] || [], b.cols);
      const s = JSON.stringify(runs);
      if (full || s !== sent[r]) { sent[r] = s; changed.push([r, runs]); }
    }
    const meta = {
      cols: b.cols, rows: b.rows, cur: [b.cur_x, b.cur_y],
      page: app.site && typeof app.site.pageState === 'number' ? app.site.pageState : null,
      conn: typeof app.connectState === 'number' ? app.connectState : null,
    };
    const m = JSON.stringify(meta);
    if (!full && !changed.length && m === lastMeta) return;
    lastMeta = m;
    post(Object.assign({ type: 'screen', full: !!full, changed }, meta));
  };
  const schedule = () => { if (!timer) timer = setTimeout(() => { timer = 0; emit(false); }, 30); };

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__tvsc !== 'ui' || !app) return;
    if (d.type === 'ready') emit(true);
    else if (d.type === 'send' && typeof d.data === 'string' && app.connectState === 1) app.send(d.data);
    else if (d.type === 'reconnect' && app.connectState !== 1) {
      const url = (app.connectedUrl && app.connectedUrl.url) || (app.options && app.options.siteUrl);
      if (url) app.connect(url);
    }
  });

  let tries = 0;
  const wait = setInterval(() => {
    if (window.app && window.app.buf) {
      clearInterval(wait);
      app = window.app;
      try { app.on('term:screen-update', schedule); } catch (e) {}
      try { app.buf.on('viewUpdate', schedule); } catch (e) {}
      // cursor moves and connection changes do not always come with a screen update
      setInterval(() => emit(false), 500);
      emit(true);
    } else if (++tries > 300) { // 60s
      clearInterval(wait);
      post({ type: 'missing' });
    }
  }, 200);
})();
