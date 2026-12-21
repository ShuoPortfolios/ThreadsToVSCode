// Stand-in for the background service worker on the offline mock pages: made-up prices,
// no network. Does nothing unless the page is opened with ?quote=...
//   ?quote=index   a weekday at 11:00 (cash index, trading)
//   ?quote=night   a weekday at 22:00 (after-hours future, trading)
//   ?quote=closed  a Sunday (last after-hours session, not trading)
//   ?qat=HHMM[SS]  another time of day      ?qfail=1  every request fails
// __quote.fail = true/false switches failures on the fly; __quote.back = true answers with a
// snapshot 10 s older than the clock (as the real source sometimes does); __quote.feed =
// 'fallback' marks answers as coming from the backup source; __quote.asked
// counts requests.
(() => {
  'use strict';
  const P = new URLSearchParams(location.search);
  const mode = P.get('quote');
  if (!mode) return;
  const T = (globalThis.TVSC = globalThis.TVSC || {});
  const pad = (n) => String(n).padStart(2, '0');
  // the pretend wall clock: 2026-12-14 is a Monday, 2026-12-13 a Sunday (times are Taipei, UTC+8)
  const at = P.get('qat') || { index: '1100', night: '2200', closed: '1100' }[mode] || '1100';
  const day = mode === 'closed' ? 13 : 14;
  const t0 = Date.UTC(2026, 11, day, +at.slice(0, 2) - 8, +at.slice(2, 4), +at.slice(4, 6) || 0), real0 = Date.now();
  T.quoteClock = () => t0 + (Date.now() - real0);
  const taipei = () => { const d = new Date(T.quoteClock() - (state.back ? 10000 : 0) + 8 * 3600e3); return { min: d.getUTCHours() * 60 + d.getUTCMinutes(), sec: d.getUTCSeconds() }; };

  const DEF = {
    index: { sym: 't00', start: 540, len: 270, ref: 36814.39, step: 9, digits: 2 },
    night: { sym: 'txf1pm', start: 900, len: 840, ref: 37104, step: 6, digits: 0 },
  };
  const walks = {};
  const walk = (m) => { // one close per minute for the whole session, the same on every call
    if (walks[m]) return walks[m];
    const d = DEF[m];
    let seed = m === 'index' ? 7 : 11, v = d.ref * 1.004;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
    const out = [];
    for (let i = 0; i < d.len; i++) { v += rnd() * 2 * d.step + Math.sin(i / 40) * d.step * 0.3; out.push(+v.toFixed(d.digits)); }
    return (walks[m] = out);
  };
  const state = (globalThis.__quote = { fail: P.get('qfail') === '1', back: false, feed: 'primary', asked: [] });
  T.quoteSource = (msg) => new Promise((res, rej) => setTimeout(() => {
    state.asked.push(`${msg.market}/${msg.part}`);
    const d = DEF[msg.market];
    if (state.fail || !d) return rej(new Error('HTTP 503'));
    const { min, sec } = taipei();
    const all = walk(msg.market);
    // minutes of the session that have passed; a closed session is complete
    const gone = mode === 'closed' ? d.len : Math.max(0, Math.min(d.len, (min - d.start + 1440) % 1440));
    const hhmm = (i) => { const m = (d.start + i) % 1440; return pad(Math.floor(m / 60)) + pad(m % 60); };
    if (msg.part === 'chart') return res({ date: '202612' + day, points: all.slice(0, gone).map((v, i) => [hhmm(i + 1), v]), feed: state.feed });
    const seen = all.slice(0, Math.max(1, gone));
    const jitter = mode === 'closed' ? 0 : +(Math.sin(Date.now() / 900) * d.step * 0.4).toFixed(d.digits);
    const last = +(seen[seen.length - 1] + jitter).toFixed(d.digits);
    res({ sym: d.sym, last, ref: d.ref, open: all[0], high: Math.max(...seen, last), low: Math.min(...seen, last), date: '202612' + day, time: mode === 'closed' ? '050000' : hhmm(gone) + pad(sec), feed: state.feed });
  }, 30));
})();
