// Feasibility probe for term.ptt.cc. Runs in the page's MAIN world at document_start.
//
// It answers three questions before any real work is built on top:
//   1. Can we read the terminal screen as text?      (window.app.buf)
//   2. Do we get told when the screen changes?       (term:screen-update / viewUpdate)
//   3. Can we send keys, and does a refresh surface new pushes?
//
// It only reads the screen. It never listens to key or send events (so it cannot see
// what you type, including the password) and it sends nothing unless you click a button.
(() => {
  'use strict';
  if (window.top !== window || window.__pttProbe) return;

  const PAGE = ['NORMAL', 'MENU', 'LIST', 'READING', 'MAPLE_LIST', 'PASS', 'EDITING'];
  const RE_STATUS = /瀏覽\s*第\s*(\d+)(?:\/(\d+))?\s*頁\s*\(\s*(\d+)%\)/;
  const RE_PUSH = /^(推|噓|→)\s*([A-Za-z0-9]+)\s*:\s?(.*?)(?:\s+(\d{1,3}(?:\.\d{1,3}){3}))?\s+(\d{2}\/\d{2}(?:\s+\d{2}:\d{2})?)\s*$/;
  const RE_LIST = /^[>●]?\s*(\d+|★)\s+(.*?)(\d{1,2}\/\d{2})\s+(\S+)\s+(.*)$/;
  const RE_HEAD = /^\s*作者\s+(\S+)/;

  const st = { app: null, screen: 0, view: 0, last: 0, tests: [], log: [], busy: false };
  const app = () => st.app;
  const buf = () => (st.app && st.app.buf) || null;
  const note = (msg) => { st.log.push(`${new Date().toTimeString().slice(0, 8)} ${msg}`); if (st.log.length > 30) st.log.shift(); paint(); };
  const esc = (s) => String(s).replace(/[\x00-\x1f\x7f]/g, (c) => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));

  // ---------- reading ----------
  const rows = () => {
    const b = buf();
    if (!b || typeof b.getRowText !== 'function') return [];
    const out = [];
    for (let r = 0; r < b.rows; r++) {
      let t = '';
      try { t = b.getRowText(r, 0, b.cols); } catch (e) { t = `<<getRowText threw: ${e.message}>>`; }
      out.push(String(t).replace(/\s+$/, ''));
    }
    return out;
  };

  // Colour runs per row ("col:fg/bg", "*" = bright). The parser will need these to tell
  // push tags and highlighted list rows apart, so record what the cells actually expose.
  const attrs = () => {
    const b = buf();
    if (!b || !Array.isArray(b.lines)) return [];
    return b.lines.slice(0, b.rows).map((line) => {
      const runs = [];
      let prev = '';
      (line || []).forEach((c, x) => {
        if (!c) return;
        const key = `${c.fg}/${c.bg}${c.bright ? '*' : ''}`;
        if (key !== prev) { runs.push(`${x}:${key}`); prev = key; }
      });
      return runs.join(' ');
    });
  };

  const pageState = () => {
    const a = app();
    const v = a && a.site ? a.site.pageState : undefined;
    return { v, name: v == null ? 'unknown' : PAGE[v] || String(v) };
  };

  const parse = (lines) => {
    const pushes = [], list = [];
    let header = null, status = null;
    lines.forEach((t, r) => {
      let m;
      if ((m = t.match(RE_PUSH))) pushes.push({ row: r, tag: m[1], user: m[2], text: m[3], ip: m[4] || '', time: m[5] });
      else if ((m = t.match(RE_LIST))) list.push({ row: r, cur: /^[>●]/.test(t), no: m[1], flags: m[2].trim(), date: m[3], author: m[4], title: m[5] });
      else if (r < 4 && !header && (m = t.match(RE_HEAD))) header = { row: r, author: m[1] };
    });
    const tail = lines[lines.length - 1] || '';
    const s = tail.match(RE_STATUS);
    if (s) status = { page: +s[1], pages: s[2] ? +s[2] : null, pct: +s[3] };
    return { pushes, list, header, status };
  };

  const checks = () => {
    const a = app(), b = buf();
    const fn = (o, k) => !!o && typeof o[k] === 'function';
    return {
      'window.app': !!a,
      'app.buf': !!b,
      'buf.getRowText()': fn(b, 'getRowText'),
      'buf.lines[][]': !!b && Array.isArray(b.lines) && Array.isArray(b.lines[0]),
      'buf.rows/cols': !!b && b.rows > 0 && b.cols > 0,
      'buf.cur_x/cur_y': !!b && typeof b.cur_x === 'number' && typeof b.cur_y === 'number',
      'cell.fg/bg': !!b && !!b.lines && !!b.lines[0] && !!b.lines[0][0] && 'fg' in b.lines[0][0] && 'bg' in b.lines[0][0],
      'site.pageState': !!a && !!a.site && typeof a.site.pageState === 'number',
      'app.on()': fn(a, 'on'),
      'buf.on()': fn(b, 'on'),
      'app.send()': fn(a, 'send'),
      'app.connectState': !!a && typeof a.connectState === 'number',
      'site.getRefreshLiveThreadCommand()': !!a && fn(a.site, 'getRefreshLiveThreadCommand'),
    };
  };

  const snapshot = () => {
    const a = app(), b = buf();
    const lines = rows();
    return {
      state: {
        pageState: pageState(),
        connectState: a ? a.connectState : null,
        size: b ? [b.cols, b.rows] : null,
        cursor: b ? [b.cur_x, b.cur_y] : null,
        canvas: a && a.view ? !!a.view.useCanvasEngine : null,
        siteName: a && a.site ? a.site.name : null,
      },
      events: { screenUpdate: st.screen, viewUpdate: st.view, msSinceLast: st.last ? Date.now() - st.last : null },
      screen: lines,
      parse: parse(lines),
    };
  };

  const report = () => Object.assign(
    { probe: 1, at: new Date().toISOString(), ua: navigator.userAgent, checks: checks() },
    snapshot(),
    { attrs: attrs(), tests: st.tests, log: st.log });

  // ---------- sending (only ever from a button click) ----------
  // Resolves once the screen has been quiet for `quiet` ms, or after `max` ms.
  const settle = (quiet, max) => new Promise((resolve) => {
    const t0 = Date.now();
    const base = st.screen + st.view;
    const iv = setInterval(() => {
      const now = Date.now();
      const moved = st.screen + st.view > base;
      if ((moved && now - st.last >= quiet) || now - t0 >= max) {
        clearInterval(iv);
        resolve({ ms: now - t0, updates: st.screen + st.view - base });
      }
    }, 50);
  });

  const runTest = async (name, cmd, allowed) => {
    const a = app();
    if (st.busy) return;
    if (!a || typeof a.send !== 'function' || a.connectState !== 1) { note(`${name}: not connected`); return; }
    const before = snapshot();
    if (!allowed(before)) { note(`${name}: refused in ${before.state.pageState.name} (wrong screen for this test)`); return; }
    st.busy = true;
    try {
      a.send(cmd);
      const waited = await settle(400, 5000);
      const after = snapshot();
      const had = new Set(before.screen);
      const key = (p) => `${p.tag}|${p.user}|${p.text}|${p.time}`;
      const hadPush = new Set(before.parse.pushes.map(key));
      const result = {
        name, sent: esc(cmd), at: new Date().toISOString(), ms: waited.ms, updates: waited.updates,
        pageBefore: before.state.pageState.name, pageAfter: after.state.pageState.name,
        statusBefore: before.parse.status, statusAfter: after.parse.status,
        changedRows: after.screen.filter((t) => !had.has(t)).length,
        newPushes: after.parse.pushes.filter((p) => !hadPush.has(key(p))),
        screenBefore: before.screen, screenAfter: after.screen,
      };
      st.tests.push(result);
      if (st.tests.length > 10) st.tests.shift();
      note(`${name}: ${waited.updates ? 'ok' : 'NO SCREEN UPDATE'} · ${waited.updates} updates in ${waited.ms}ms · ${result.pageBefore}→${result.pageAfter} · ${result.newPushes.length} new push line(s)`);
    } catch (e) {
      note(`${name}: threw ${e.message}`);
    } finally {
      st.busy = false;
    }
  };

  const ACTIONS = {
    // Ctrl+L is a plain redraw on menu / list / article screens.
    redraw: () => runTest('redraw', '\x0c', (s) => [1, 2, 3].includes(s.state.pageState.v)),
    // The site's own "refresh live thread" keys (leave the article, re-enter, jump to the end).
    // Only while an article is open and its status bar is on the last row, i.e. not while
    // a push/reply prompt is open.
    refresh: () => {
      const a = app();
      let cmd = '';
      try { cmd = a.site.getRefreshLiveThreadCommand(a.buf) || ''; } catch (e) {}
      return runTest('refresh', cmd || '\x1b[D\x1b[C\x1b[4~', (s) => s.state.pageState.v === 3 && !!s.parse.status);
    },
    copy: async () => {
      const text = JSON.stringify(report(), null, 1);
      console.log('[ptt-probe] report\n' + text);
      try { await navigator.clipboard.writeText(text); note(`report copied (${text.length} chars)`); }
      catch (e) { note('clipboard blocked - the report is in the DevTools console instead'); }
    },
    fold: () => { st.folded = !st.folded; paint(); },
  };

  // ---------- panel ----------
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;top:6px!important;right:6px!important;z-index:2147483647!important;';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .p{font:11px/1.45 Consolas,"Cascadia Mono",monospace;color:#ccc;background:#1f1f1fee;border:1px solid #3c3c3c;border-radius:4px;width:380px;max-height:92vh;overflow:auto;padding:6px 8px;box-sizing:border-box}
    .p.fold{width:auto;max-height:none}
    .h{display:flex;justify-content:space-between;color:#fff;font-weight:bold}
    .b{display:inline-block;margin:4px 4px 0 0;padding:2px 7px;background:#0e639c;color:#fff;border-radius:2px;cursor:pointer;user-select:none}
    .b.x{background:#3c3c3c}
    .ok{color:#89d185}.no{color:#f48771}.d{color:#8a8a8a}
    .r{white-space:pre-wrap;word-break:break-all}
    .s{margin-top:4px;border-top:1px solid #3c3c3c;padding-top:4px}`;
  const box = document.createElement('div');
  box.className = 'p';
  root.append(style, box);

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (act, label, cls) => { const b = el('span', 'b' + (cls ? ' ' + cls : ''), label); b.dataset.act = act; return b; };

  // The buttons are built once and never replaced: a repaint between mousedown and mouseup
  // would otherwise swallow the click.
  const foldBtn = btn('fold', '–', 'x');
  const head = el('div', 'h');
  head.append(el('span', '', 'ptt probe'), foldBtn);
  const checksEl = el('div', 's');
  const infoEl = el('div', 's');
  const actsEl = el('div', 's');
  actsEl.append(btn('copy', 'Copy report'), btn('redraw', 'Send Ctrl+L'), btn('refresh', 'Refresh thread'));
  const logEl = el('div', 's');
  box.append(head, checksEl, infoEl, actsEl, logEl);

  let paintTimer = 0;
  function paint() {
    if (paintTimer) return;
    paintTimer = setTimeout(() => { paintTimer = 0; paintNow(); }, 150);
  }
  function paintNow() {
    const folded = !!st.folded;
    box.className = 'p' + (folded ? ' fold' : '');
    foldBtn.textContent = folded ? '+' : '–';
    for (const n of [checksEl, infoEl, actsEl, logEl]) n.hidden = folded;
    if (folded) return;
    actsEl.hidden = !app();
    if (!app()) { checksEl.replaceChildren(el('div', 'no', 'window.app not found (yet)')); infoEl.replaceChildren(); return; }

    const c = checks();
    checksEl.replaceChildren(...Object.keys(c).map((k) => el('div', c[k] ? 'ok' : 'no', `${c[k] ? '✔' : '✘'} ${k}`)));

    const s = snapshot();
    const conn = ['connecting', 'connected', 'disconnected'][s.state.connectState] || String(s.state.connectState);
    infoEl.replaceChildren(
      el('div', '', `page: ${s.state.pageState.name} (${s.state.pageState.v}) · ${conn}`),
      el('div', '', `size: ${s.state.size ? s.state.size.join('×') : '?'} · cursor: ${s.state.cursor ? s.state.cursor.join(',') : '?'} · ${s.state.canvas ? 'canvas' : 'dom'}`),
      el('div', '', `updates: screen ${st.screen} · view ${st.view}` + (s.events.msSinceLast != null ? ` · last ${(s.events.msSinceLast / 1000).toFixed(1)}s ago` : '')),
      el('div', '', `parsed: ${s.parse.list.length} list rows · ${s.parse.pushes.length} pushes · header ${s.parse.header ? s.parse.header.author : '-'} · ${s.parse.status ? s.parse.status.pct + '%' : 'no status bar'}`),
      el('div', 'd r', `row 0: ${s.screen[0] || ''}`),
      el('div', 'd r', `last : ${s.screen[s.screen.length - 1] || ''}`));
    logEl.replaceChildren(...st.log.slice(-6).map((l) => el('div', 'd r', l)));
  }

  // The page turns clicks and wheel movement on the terminal into BBS keys. These listeners
  // are registered before any page script, so events aimed at the panel never reach it;
  // preventDefault on mousedown keeps keyboard focus in the terminal.
  for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'wheel', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) {
    window.addEventListener(type, (e) => {
      const path = e.composedPath();
      if (!path.includes(host)) return;
      e.stopImmediatePropagation();
      if (type === 'mousedown' || type === 'contextmenu') e.preventDefault();
      if (type !== 'click') return;
      const hit = path.find((n) => n.dataset && n.dataset.act);
      if (hit && ACTIONS[hit.dataset.act]) ACTIONS[hit.dataset.act]();
    }, { capture: true, passive: false });
  }

  // ---------- attach ----------
  const mount = () => { if (!host.isConnected && document.documentElement) document.documentElement.append(host); };
  const attach = (a) => {
    st.app = a;
    const bump = (k) => () => { st[k]++; st.last = Date.now(); paint(); };
    try { a.on('term:screen-update', bump('screen')); } catch (e) { note('app.on failed: ' + e.message); }
    try { a.buf.on('viewUpdate', bump('view')); } catch (e) { note('buf.on failed: ' + e.message); }
    note('attached to window.app');
    setInterval(() => { mount(); paint(); }, 1000);
  };

  let tries = 0;
  const wait = setInterval(() => {
    mount();
    if (window.app && window.app.buf) { clearInterval(wait); attach(window.app); return; }
    if (++tries === 150) { clearInterval(wait); paintNow(); } // 30s
    else if (tries % 5 === 0) paint();
  }, 200);

  Object.defineProperty(window, '__pttProbe', { value: { report, snapshot, checks, rows, attrs } });
})();
