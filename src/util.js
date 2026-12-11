// Shared helpers for the UI (isolated world). Everything hangs off one namespace.
(() => {
  'use strict';
  const T = (globalThis.TVSC = globalThis.TVSC || {});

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

  // ---------- routes ----------
  const slug = (s) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  const FEEDS = { '/': 'for_you', '/for_you': 'for_you', '/following': 'following', '/liked': 'liked', '/saved': 'saved' };

  T.parseRoute = (pathname, search) => {
    const p = (pathname || '/').replace(/\/+$/, '') || '/';
    let m;
    if (FEEDS[p]) return { type: 'feed', key: p === '/for_you' ? '/' : p, dir: 'feeds', base: FEEDS[p] };
    if (p === '/search') {
      const q = new URLSearchParams(search || '').get('q') || '';
      return { type: 'search', key: '/search?q=' + encodeURIComponent(q) + '&serp_type=default', dir: 'queries', base: slug(q) || 'search', q };
    }
    if ((m = p.match(/^\/@([\w.]+)\/post\/([\w-]+)/))) {
      return { type: 'thread', key: `/@${m[1]}/post/${m[2]}`, dir: 'threads', base: m[2], user: m[1], code: m[2] };
    }
    if ((m = p.match(/^\/@([\w.]+)(?:\/(replies|media|reposts))?$/))) {
      return { type: 'profile', key: p, dir: 'users', base: m[1] + (m[2] ? '.' + m[2] : ''), user: m[1] };
    }
    if (p === '/activity') return { type: 'activity', key: p, dir: '', base: 'activity', ext: 'log' };
    return { type: 'other', key: p + (search || ''), dir: 'misc', base: slug(p) || 'index' };
  };
  T.routeFromKey = (key) => {
    const u = new URL(key, 'https://x.invalid');
    return T.parseRoute(u.pathname, u.search);
  };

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
