// "Metrics": a panel tab with one live line and a number in the status bar. The same on
// every site, so it is a shell plugin (see T.plugins in shell.js).
//
// The line is the Taiwan cash index during the day and the front-month index future of the
// after-hours session the rest of the time. The numbers come from the background service
// worker (src/bg/quote.js); this file only decides when to ask and draws the answer.
// Closing the panel leaves the number in the status bar; clicking it brings the line back.
//
// Dev hooks: T.quoteSource(msg) -> Promise replaces the service worker, T.quoteClock() -> ms
// replaces the wall clock that picks the session.
(() => {
  'use strict';
  const T = globalThis.TVSC;
  const ID = 'metrics';

  // What is shown when, in Taipei time (UTC+8, no daylight saving):
  //   weekdays 09:00-15:00   the cash index (it trades until 13:30; after that, its close)
  //   any other time         the index future, which trades weekdays 15:00 to 05:00 the next morning
  // `start`/`len` are the plotted session in minutes, `hours` the spacing of the time labels.
  const SESS = {
    index: { start: 9 * 60, len: 270, hours: 1, digits: 2 },
    night: { start: 15 * 60, len: 840, hours: 2, digits: 0 },
  };
  const phase = (now) => {
    const d = new Date(now + 8 * 3600e3);
    const dow = d.getUTCDay(), min = d.getUTCHours() * 60 + d.getUTCMinutes();
    const weekday = dow >= 1 && dow <= 5;
    if (weekday && min >= 540 && min < 900) return { market: 'index', open: min < 815 };
    return { market: 'night', open: (weekday && min >= 900) || (dow >= 2 && dow <= 6 && min < 300) };
  };
  // minutes into the session of a wall-clock 'HHMM[SS]'
  const pos = (s, t) => {
    const m = +t.slice(0, 2) * 60 + +t.slice(2, 4) + (+t.slice(4, 6) || 0) / 60;
    return Math.min(s.len, (m - s.start + 1440) % 1440);
  };
  const pad = (n) => String(n).padStart(2, '0');
  const label = (s, x) => { const m = (s.start + Math.round(x)) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
  const fmt = (v, digits) => (v == null ? '--' : v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  const signed = (v, digits) => (v < 0 ? '-' : '+') + fmt(Math.abs(v), digits);
  const niceStep = (range, n) => {
    const raw = range / n, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    return mag * [1, 2, 5, 10].find((k) => k * mag >= raw);
  };

  const COLOR = { line: '#3794ff', surface: '#181818', grid: '#2b2b2b', ref: '#6e7681', ink: '#cccccc', dim: '#8b8b8b' };
  const FONT = '11px Consolas, "Cascadia Mono", Menlo, monospace';
  const PLOT = { left: 2, right: 60, top: 8, bottom: 18 };

  T.plugins.push((sh) => {
    const { h, ls, icon } = T;
    const hasWorker = () => { try { return !!(chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage); } catch (e) { return false; } };
    if (!T.quoteSource && !hasWorker()) return; // a dev page without a data source

    const ask = (msg) => {
      if (T.quoteSource) return T.quoteSource(msg);
      return new Promise((res, rej) => {
        try {
          chrome.runtime.sendMessage(Object.assign({ tvsc: 'quote' }, msg), (r) => {
            const e = chrome.runtime.lastError;
            if (e || !r) rej(new Error(e ? e.message : 'no answer'));
            else if (!r.ok) rej(new Error(r.error));
            else res(r.data);
          });
        } catch (e) { rej(e); }
      });
    };
    const clock = () => (T.quoteClock ? T.quoteClock() : Date.now());

    const FAST = Math.max(5, Number(ls.get('quoteEvery', 5)) || 5) * 1000; // while a session is trading
    const SLOW = 60000;   // trading hours, but nothing has moved for a while (a holiday, a halt)
    const QUIET = 180000;
    const IDLE = 600000;  // outside trading hours
    const CHART = 60000;  // the minute series; in between, the line's end follows the last price
    const mk = () => ({ quote: null, points: [], askedAt: 0, chartAt: 0, changedAt: 0, sig: '', fail: 0, err: '', feed: '' });
    const data = { index: mk(), night: mk() };
    let on = ls.get('quote', true);
    let market = phase(clock()).market;
    let open = false, busy = false, dead = false, hover = null, timer = 0;

    // ---------- data ----------
    async function poll(ph) {
      const d = data[ph.market], s = SESS[ph.market];
      busy = true;
      d.askedAt = Date.now();
      try {
        let q = await ask({ market: ph.market, part: 'quote' });
        // the source sometimes answers with a snapshot older than the last one: keep the newer
        // (times are compared by their place in the session, which runs past midnight at night)
        const at = (x) => (/^\d{4}/.test(x.time) ? pos(s, x.time) : -1);
        if (d.quote && q.date === d.quote.date && at(q) < at(d.quote)) q = d.quote;
        if (q.last == null && d.quote) q.last = d.quote.last; // no print in this snapshot
        const sig = `${q.date} ${q.time} ${q.last}`;
        if (sig !== d.sig) { d.sig = sig; d.changedAt = Date.now(); }
        if (d.quote && d.quote.date !== q.date) { d.points = []; d.chartAt = 0; } // a new session began
        d.quote = q;
        if (!d.chartAt || (ph.open && Date.now() - d.chartAt >= CHART)) {
          const c = await ask({ market: ph.market, part: 'chart', sym: q.sym });
          d.chartAt = Date.now();
          d.points = c.points.map(([t, v]) => [pos(s, t), v]);
        }
        // which source answered (the service worker falls back on its own); say when it changes
        if (q.feed && d.feed && q.feed !== d.feed) sh.log(`metrics: ${q.sym} now from the ${q.feed} feed`);
        if (q.feed) d.feed = q.feed;
        if (d.fail) sh.log(`metrics: ${q.sym} is reporting again`);
        d.fail = 0; d.err = '';
      } catch (e) {
        d.err = String((e && e.message) || e);
        if (/context invalidated/i.test(d.err)) { dead = true; d.err = 'collector was restarted, reload the window'; }
        if (!d.fail++ || dead) sh.log(`metrics: no data (${d.err})`);
      } finally { busy = false; paint(); }
    }
    function tick() {
      if (!on || dead || busy || document.hidden) return;
      const ph = phase(clock());
      if (ph.market !== market || ph.open !== open) { market = ph.market; open = ph.open; hover = null; paint(); }
      const d = data[market], now = Date.now();
      let every = !open ? IDLE : d.changedAt && now - d.changedAt > QUIET ? SLOW : FAST;
      if (d.fail) every = Math.max(every, Math.min(SLOW, FAST * Math.pow(2, d.fail)));
      if (now - d.askedAt >= every) poll(ph);
    }
    // the minute closes, with the line's end at the last price
    function series() {
      const d = data[market], s = SESS[market], q = d.quote;
      const pts = d.points.slice();
      if (q && q.last != null && /^\d{6}/.test(q.time)) {
        const x = pos(s, q.time), end = pts[pts.length - 1];
        if (!end || x > end[0]) pts.push([x, q.last]);
        else if (end[0] - x <= 1) pts[pts.length - 1] = [end[0], q.last]; // the minute still being formed
      }
      return pts;
    }

    // ---------- panel tab ----------
    const el = { name: h('span'), last: h('span', { class: 'qlast' }), chg: h('span'), meta: h('span', { class: 'dim' }), state: h('span', { class: 'qstate' }) };
    const canvas = h('canvas');
    const tip = h('div', { class: 'qtip', hidden: true });
    const plot = h('div', { class: 'qplot' }, canvas, tip);
    const view = h('div', { class: 'qv' }, h('div', { class: 'qhead' }, el.name, el.last, el.chg, el.meta, el.state), plot);
    const showing = () => sh.S.panel && sh.S.ptab === ID;

    function paintHead() {
      const d = data[market], s = SESS[market], q = d.quote;
      const n = (v) => fmt(v, s.digits);
      el.name.textContent = q ? q.sym.toLowerCase() : market;
      el.last.textContent = q ? n(q.last) : '--';
      el.chg.textContent = q && q.last != null && q.ref ? `${signed(q.last - q.ref, s.digits)} (${signed(((q.last - q.ref) / q.ref) * 100, 2)}%)` : '';
      el.meta.textContent = q ? `open ${n(q.open)}  high ${n(q.high)}  low ${n(q.low)}  prev ${n(q.ref)}` : '';
      const t = q && /^\d{6}/.test(q.time) ? `${q.time.slice(0, 2)}:${q.time.slice(2, 4)}:${q.time.slice(4, 6)}` : '';
      el.state.textContent = [t, dead || d.fail ? 'offline' : open ? 'live' : 'closed', d.feed === 'fallback' && !d.fail ? 'fallback' : ''].filter(Boolean).join(' · ');
    }
    function draw() {
      const W = plot.clientWidth, H = plot.clientHeight;
      if (!W || !H) return;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      const g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      g.font = FONT;
      g.textBaseline = 'middle';
      const d = data[market], s = SESS[market], pts = series();
      const x0 = PLOT.left, x1 = W - PLOT.right, y0 = PLOT.top, y1 = H - PLOT.bottom;
      tip.hidden = true;
      if (!pts.length || x1 - x0 < 40 || y1 - y0 < 20) {
        g.fillStyle = COLOR.dim;
        g.textAlign = 'center';
        g.fillText(pts.length ? '' : d.err ? `No data (${d.err})` : d.askedAt && !busy ? 'No data for this session yet.' : 'Loading…', W / 2, H / 2);
        return;
      }
      const ref = d.quote && d.quote.ref;
      let lo = Infinity, hi = -Infinity;
      for (const p of pts) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
      if (ref) { lo = Math.min(lo, ref); hi = Math.max(hi, ref); }
      const room = Math.max((hi - lo) * 0.08, hi * 0.0002);
      lo -= room; hi += room;
      const X = (m) => x0 + (m / s.len) * (x1 - x0);
      const Y = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);

      // grid and axis labels: recessive, the line is the subject
      const step = niceStep(hi - lo, Math.max(2, Math.min(5, Math.floor((y1 - y0) / 34))));
      g.lineWidth = 1;
      g.strokeStyle = COLOR.grid;
      g.fillStyle = COLOR.dim;
      g.textAlign = 'left';
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
        const y = Math.round(Y(v)) + 0.5;
        g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
        g.fillText(fmt(v, step < 1 ? 2 : 0), x1 + 8, y);
      }
      for (let m = 0; m <= s.len; m += s.hours * 60) {
        const x = Math.round(X(m)) + 0.5;
        g.beginPath(); g.moveTo(x, y1); g.lineTo(x, y1 + 4); g.stroke();
        g.textAlign = m === 0 ? 'left' : m === s.len ? 'right' : 'center';
        g.fillText(label(s, m), x, y1 + 11);
      }
      g.beginPath(); g.moveTo(x0, y1 + 0.5); g.lineTo(x1, y1 + 0.5); g.stroke();
      if (ref) { // the previous close: where "unchanged" is
        const y = Math.round(Y(ref)) + 0.5;
        g.strokeStyle = COLOR.ref;
        g.setLineDash([4, 4]);
        g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
        g.setLineDash([]);
      }

      // the line, a faint wash under it, and a marker on the last value
      const path = () => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); };
      const end = pts[pts.length - 1];
      const wash = g.createLinearGradient(0, y0, 0, y1);
      wash.addColorStop(0, 'rgba(55,148,255,.16)');
      wash.addColorStop(1, 'rgba(55,148,255,0)');
      path(); g.lineTo(X(end[0]), y1); g.lineTo(X(pts[0][0]), y1); g.closePath();
      g.fillStyle = wash; g.fill();
      path();
      g.strokeStyle = COLOR.line; g.lineWidth = 2; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke();
      const dot = (p) => {
        g.beginPath(); g.arc(X(p[0]), Y(p[1]), 6, 0, Math.PI * 2); g.fillStyle = COLOR.surface; g.fill();
        g.beginPath(); g.arc(X(p[0]), Y(p[1]), 4, 0, Math.PI * 2); g.fillStyle = COLOR.line; g.fill();
      };
      dot(end);

      // crosshair on the minute nearest the pointer
      if (hover == null || hover < x0 || hover > x1) return;
      const want = ((hover - x0) / (x1 - x0)) * s.len;
      let near = pts[0];
      for (const p of pts) if (Math.abs(p[0] - want) < Math.abs(near[0] - want)) near = p;
      const hx = Math.round(X(near[0])) + 0.5;
      g.strokeStyle = COLOR.ref; g.lineWidth = 1;
      g.beginPath(); g.moveTo(hx, y0); g.lineTo(hx, y1); g.stroke();
      dot(near);
      tip.replaceChildren(
        h('span', { class: 'dim', text: label(s, near[0]) + '  ' }), fmt(near[1], s.digits),
        ref ? h('span', { class: 'dim', text: `  ${signed(((near[1] - ref) / ref) * 100, 2)}%` }) : null);
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = (hx + 10 + tw > x1 ? Math.max(0, hx - 10 - tw) : hx + 10) + 'px';
    }
    function paint() {
      sh.renderStatus();
      if (!showing()) return;
      paintHead();
      draw();
    }
    plot.addEventListener('mousemove', (e) => { hover = e.clientX - plot.getBoundingClientRect().left; draw(); });
    plot.addEventListener('mouseleave', () => { hover = null; draw(); });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (showing()) draw(); }).observe(plot);

    const tab = {
      id: ID, el: view, height: Math.max(160, Number(ls.get('quoteHeight', 280)) || 280),
      onShow: () => { ls.set('quoteOpen', true); paintHead(); draw(); },
      // the terminal may borrow the panel for a moment (S.lent): that is not the user closing it
      onHide: () => { hover = null; if (sh.S.lent !== ID) ls.set('quoteOpen', false); },
    };
    // Opening the chart over another panel tab (a terminal in use) is a look, not a switch:
    // closing it again puts that tab back.
    let under = null;
    const toggle = () => {
      if (!showing()) { under = sh.S.panel && sh.S.ptab !== ID ? sh.S.ptab : null; sh.showPanelTab(ID); return; }
      const tab = under;
      under = null;
      if (tab) sh.showPanelTab(tab); else sh.togglePanel(false);
    };

    // ---------- status bar, commands, on/off ----------
    sh.addStatus(() => {
      if (!on) return null;
      const d = data[market], q = d.quote;
      const text = q && q.last != null ? [fmt(q.last, SESS[market].digits), q.ref ? ` ${signed(((q.last - q.ref) / q.ref) * 100, 2)}%` : ''].join('') : '--';
      return { kids: [icon('pulse', 14), text], onclick: toggle, title: 'Metrics (Alt+M)' };
    });
    sh.addCommands(() => [
      ...(on ? [['View: Toggle Metrics', toggle, 'Alt+M']] : []),
      [`Metrics: ${on ? 'Disable' : 'Enable'} Collection`, () => setOn(!on)],
    ]);
    sh.addShortcut((e, k) => {
      if (!on || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || k !== 'm') return false;
      toggle();
      return true;
    });
    function setOn(v) {
      on = v;
      ls.set('quote', on);
      clearInterval(timer);
      if (on) {
        sh.addPanelTab(tab);
        timer = setInterval(tick, 1000);
        tick();
      } else {
        if (showing()) sh.togglePanel(false);
        sh.removePanelTab(ID);
      }
      sh.renderPanel();
      sh.renderStatus();
    }
    document.addEventListener('visibilitychange', tick);

    if (on) {
      sh.addPanelTab(tab);
      if (ls.get('quoteOpen', false)) { sh.S.panel = true; sh.S.ptab = ID; }
      timer = setInterval(tick, 1000);
      tick();
    }
    T.quoteDebug = { data, phase, series, tick, get market() { return market; }, get open() { return open; } };
  });
})();
