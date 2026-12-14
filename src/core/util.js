// Shared helpers for the UI (isolated world). Everything hangs off one namespace.
(() => {
  'use strict';
  const T = (globalThis.TVSC = globalThis.TVSC || {});
  T.plugins = T.plugins || []; // (shellApi) => void, run when a shell starts (see shell.js)

  // DOM is built with createElement/textContent only (never innerHTML).
  T.add = (el, kids) => {
    for (const k of kids.flat(Infinity)) {
      if (k == null || k === false) continue;
      el.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
    return el;
  };
  T.h = (tag, props, ...kids) => {
    const el = document.createElement(tag);
    if (props) {
      for (const k in props) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') el.style.cssText = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    return T.add(el, kids);
  };

  const mk = (pick) => ({
    get(k, d) { try { const v = pick().getItem('tvsc:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { pick().setItem('tvsc:' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { pick().removeItem('tvsc:' + k); } catch (e) {} },
  });
  T.ls = mk(() => localStorage);   // settings
  T.ss = mk(() => sessionStorage); // open tabs + per-route cache (per browser tab)

  // ---------- formatting ----------
  const pad = (n) => String(n).padStart(2, '0');
  T.fmtDate = (ts) => {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  T.rel = (ts) => {
    if (!ts) return 'unknown';
    const s = Math.max(0, Date.now() / 1000 - ts);
    const units = [[31536000, 'year'], [2592000, 'month'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
    for (const [sec, name] of units) {
      if (s >= sec) { const n = Math.floor(s / sec); return `${n} ${name}${n > 1 ? 's' : ''} ago`; }
    }
    return 'just now';
  };
  T.clock = () => {
    const d = new Date();
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  T.debounce = (fn, ms) => { let t = 0; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
})();
