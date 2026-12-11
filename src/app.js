// The workbench: an opaque, editor-style UI drawn over the real page inside a shadow
// root. The real page keeps running underneath (it is what fetches the data and what
// we scroll to trigger pagination); this file only renders what hook.js captured.
(() => {
  'use strict';
  if (window.top !== window) return;
  const T = globalThis.TVSC;
  if (!T || T.booted) return;
  T.booted = true;

  const boot = () => {
    const { h, ls, ss, icon } = T;
    const MOCK = T.mock || null; // dev/mock.html sets this
    const ORIGIN = location.protocol === 'file:' ? '*' : location.origin;
    const PROJECT = ls.get('project', 'timeline-service');
    const APP = ls.get('appTitle', 'Visual Studio Code');
    const IMG_MODES = ['hover', 'inline', 'off'];
    const S = {
      lang: ls.get('lang', 'ts'), img: ls.get('img', 'hover'), side: ls.get('side', true),
      panel: ls.get('panel', false), view: 'explorer', ptab: 'terminal', peek: false,
    };
    const here = MOCK || location;
    const route = T.parseRoute(here.pathname, here.search);
    const decoys = T.decoys(PROJECT);
    const dialect = () => T.render.dialect(S.lang);
    const fileOf = (r) => `${r.base}.${r.ext || S.lang}`;
    const store = { groups: [], users: {}, seen: new Set() };

    // =====================================================================
    // host + shadow root
    // =====================================================================
    const host = h('div', { id: 'tvsc-host' });
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;background:#1f1f1f!important;';
    const root = host.attachShadow({ mode: 'open' });
    // A plain <style> in the shadow root: works from an isolated world in every browser
    // (constructable stylesheets do not), and the page CSP allows inline styles.
    root.append(h('style', { text: T.css }));
    // Hide the page's own scrollbar while the workbench is up (the page still scrolls programmatically).
    const pageStyle = h('style', { text: 'html{scrollbar-width:none!important}html::-webkit-scrollbar{display:none!important}' });
    const mount = () => {
      if (S.peek) return;
      if (host.parentNode !== document.documentElement) document.documentElement.append(host);
      if (!pageStyle.isConnected) (document.head || document.documentElement).append(pageStyle);
    };
    mount();

    // =====================================================================
    // skeleton
    // =====================================================================
    const logo = h('img', { class: 'logo', src: T.favicon, alt: '' });
    const cmdcenter = h('div', { class: 'cmdcenter', onclick: () => openQuick('') }, icon('search', 13), PROJECT);
    const tbBtn = (name, fn, title) => h('div', { class: 'tb-btn', title, onclick: fn }, icon(name, 16));
    const titlebar = h('div', { class: 'titlebar' },
      logo,
      h('div', { class: 'menu' }, ['File', 'Edit', 'Selection', 'View', 'Go', 'Run', 'Terminal', 'Help'].map((m) => h('span', { text: m, onclick: () => openQuick('>') }))),
      cmdcenter,
      h('div', { class: 'tb-right' },
        tbBtn('side', () => toggleSide(), 'Toggle Primary Side Bar (Ctrl+B)'),
        tbBtn('panel', () => togglePanel(), 'Toggle Panel (Ctrl+J)')));

    const actTop = h('div');
    const actBottom = h('div');
    const activity = h('div', { class: 'activity' }, actTop, actBottom);
    const sideTitle = h('div', { class: 'side-title' });
    const sideBody = h('div', { class: 'side-body' });
    const sidebar = h('div', { class: 'sidebar' }, sideTitle, sideBody);

    const tabsList = h('div', { class: 'tabs-list' });
    const tabsBar = h('div', { class: 'tabs' }, tabsList, h('div', { class: 'tabs-actions' }, icon('split', 16), icon('more', 16)));
    const crumbs = h('div', { class: 'crumbs' });

    // route document
    const sec = { head: h('div'), main: h('div'), replies: h('div'), related: h('div') };
    const tailCode = h('span', { class: 'code t-cmt' });
    const tail = h('div', { class: 'ln' }, tailCode);
    const doc = h('div', { class: 'doc' }, sec.head, sec.main, sec.replies, sec.related, tail);
    const ed = h('div', { class: 'editor', tabindex: '0' }, doc);
    const mmCanvas = h('canvas');
    const mmSlider = h('div', { class: 'mm-slider' });
    const minimap = h('div', { class: 'minimap' }, mmCanvas, mmSlider);
    // static documents (decoys) and media tabs
    const auxEd = h('div', { class: 'editor', tabindex: '0', hidden: true });
    const mediaView = h('div', { class: 'mediaview', hidden: true });
    const edwrap = h('div', { class: 'edwrap' }, ed, minimap, auxEd, mediaView);

    const panelTabs = h('div', { class: 'panel-tabs' });
    const panelBody = h('div', { class: 'pbody' });
    const panel = h('div', { class: 'panel' }, panelTabs, panelBody);
    const main = h('div', { class: 'main' }, tabsBar, crumbs, edwrap, panel);

    const stLeft = h('div');
    const stRight = h('div');
    const status = h('div', { class: 'status' }, stLeft, stRight);
    const hoverw = h('div', { class: 'hoverw', hidden: true });
    const wb = h('div', { class: 'wb' }, titlebar, h('div', { class: 'body' }, activity, sidebar, main), status, hoverw);
    root.append(wb);

    // =====================================================================
    // tabs
    // =====================================================================
    const routeTab = (r) => ({ id: 'r:' + r.key, kind: 'route', key: r.key, r });
    let tabs = [];
    for (const key of ss.get('tabs', [])) {
      try { const t = routeTab(T.routeFromKey(key)); if (!tabs.some((x) => x.id === t.id)) tabs.push(t); } catch (e) {}
    }
    if (!tabs.some((t) => t.key === route.key)) tabs.push(routeTab(route));
    while (tabs.filter((t) => t.kind === 'route').length > 8) {
      tabs.splice(tabs.findIndex((t) => t.kind === 'route' && t.key !== route.key), 1);
    }
    let activeId = 'r:' + route.key;
    const saveTabs = () => ss.set('tabs', tabs.filter((t) => t.kind === 'route').map((t) => t.key));
    const tabFile = (t) => (t.kind === 'route' ? fileOf(t.r) : t.file);
    const tabPath = (t) => (t.kind === 'route' ? ['src', t.r.dir, fileOf(t.r)].filter(Boolean) : t.path);
    const activeTab = () => tabs.find((t) => t.id === activeId);

    const navigate = (key) => {
      saveCache();
      saveTabs();
      if (MOCK) { log(`navigate ${key} (mock)`); return; }
      location.assign(key);
    };
    const openRoute = (key) => {
      const r = T.routeFromKey(key);
      if (!tabs.some((t) => t.key === r.key)) tabs.push(routeTab(r));
      activate('r:' + r.key);
    };
    const openDoc = (name) => {
      const d = decoys[name];
      if (!d) return;
      if (!tabs.some((t) => t.id === 'd:' + name)) tabs.push({ id: 'd:' + name, kind: 'doc', file: name, path: d.path, lang: d.lang, text: d.text });
      activate('d:' + name);
    };
    const openMedia = (post, idx) => {
      const m = post.media[idx];
      if (!m) return;
      const id = 'm:' + post.code;
      const file = T.mediaName(m, idx);
      const t = tabs.find((x) => x.id === id);
      if (t) Object.assign(t, { idx, file, path: ['media', post.code, file] });
      else tabs.push({ id, kind: 'media', post, idx, file, path: ['media', post.code, file] });
      activate(id);
    };
    let routeScroll = 0;
    const edScroll = () => (ed.hidden ? routeScroll : ed.scrollTop);
    const activate = (id) => {
      const t = tabs.find((x) => x.id === id);
      if (!t) return;
      if (t.kind === 'route' && t.key !== route.key) { navigate(t.key); return; }
      routeScroll = edScroll();
      activeId = id;
      const isRoute = t.kind === 'route';
      ed.hidden = !isRoute;
      minimap.hidden = !isRoute;
      auxEd.hidden = t.kind !== 'doc';
      mediaView.hidden = t.kind !== 'media';
      if (t.kind === 'doc') {
        auxEd.style.setProperty('--iu', '1');
        auxEd.replaceChildren(...T.highlight(t.text, t.lang).map(lineEl));
        auxEd.scrollTop = 0;
        auxEd.focus({ preventScroll: true });
      } else if (t.kind === 'media') {
        renderMedia(t);
      } else {
        ed.scrollTop = routeScroll;
        ed.focus({ preventScroll: true });
        drawMinimap();
      }
      hideHover();
      renderTabs(); renderCrumbs(); renderStatus(); refreshSide(); applyTitle();
    };
    const closeTab = (id) => {
      const i = tabs.findIndex((t) => t.id === id);
      if (i < 0) return;
      tabs.splice(i, 1);
      saveTabs();
      if (!tabs.length) { openDoc('client.ts'); return; }
      if (activeId === id) activate((tabs[i] || tabs[i - 1]).id);
      else renderTabs();
    };
    const renderTabs = () => {
      tabsList.replaceChildren(...tabs.map((t) =>
        h('div', { class: 'tab' + (t.id === activeId ? ' on' : ''), title: tabPath(t).join('\\'), onclick: () => activate(t.id), onauxclick: (e) => { if (e.button === 1) closeTab(t.id); } },
          T.fileBadge(tabFile(t)), h('span', { class: 'nm', text: tabFile(t) }),
          h('span', { class: 'x', onclick: (e) => { e.stopPropagation(); closeTab(t.id); } }, icon('close', 14)))));
    };
    const renderCrumbs = () => {
      const t = activeTab();
      if (!t) return;
      const parts = tabPath(t);
      crumbs.replaceChildren(...parts.flatMap((p, i) => [
        i ? icon('chevR', 13) : null,
        i === parts.length - 1 ? T.fileBadge(p) : null,
        h('span', { text: p }),
      ]).filter(Boolean));
    };

    // =====================================================================
    // route document rendering
    // =====================================================================
    function lineEl(ln) {
      const code = h('span', { class: 'code' });
      if (ln.kind === 'thumbs') {
        ln.post.media.forEach((m, i) => {
          const img = h('img', { class: 'thumb act', loading: 'lazy', decoding: 'async', src: m.thumb || m.poster || m.url, alt: '' });
          img._a = { act: 'media', post: ln.post, idx: i };
          code.append(img);
        });
      } else {
        for (const t of ln.toks) {
          const s = h('span', { class: 't-' + t.cls + (t.act ? ' act' : ''), text: t.text });
          if (t.act) s._a = t;
          code.append(s);
        }
      }
      return h('div', { class: 'ln' + (ln.kind ? ' ' + ln.kind : ''), style: `--i:${ln.ind}` }, code);
    }
    const renderHead = () => sec.head.replaceChildren(...T.render.header(route, store.users[route.user], dialect()).map(lineEl));
    const appendGroup = (g) => {
      const box = sec[g.sec] || sec.main;
      if (!box.firstChild && box !== sec.main) box.append(...T.render.divider(g.sec, dialect()).map(lineEl));
      const el = h('div', { class: 'grp' });
      el.append(...T.render.group(g, { d: dialect(), route, img: S.img }).map(lineEl));
      el._g = g;
      g._el = el;
      box.append(el);
    };
    const rebuild = () => {
      // keep the reader's place: anchor on the first group at/below the viewport top
      const top = ed.scrollTop;
      const anchor = store.groups.find((g) => g._el && g._el.offsetTop + g._el.offsetHeight > top);
      const delta = anchor ? top - anchor._el.offsetTop : 0;
      doc.style.setProperty('--iu', String(dialect().unit));
      sec.main.replaceChildren(); sec.replies.replaceChildren(); sec.related.replaceChildren();
      renderHead();
      for (const g of store.groups) appendGroup(g);
      if (anchor) ed.scrollTop = anchor._el.offsetTop + delta;
      buildMinimap();
    };

    const secOf = (g) => {
      if (route.type !== 'thread') return 'main';
      if (g.kind === 'related') return 'related';
      if (g.kind === 'self' || g.items.some((p) => p.code === route.code)) return 'main';
      return 'replies';
    };
    const ingest = (msg, quiet) => {
      let added = 0;
      for (const g of msg.groups || []) {
        const fresh = (g.items || []).filter((p) => p && p.id && !store.seen.has(p.id));
        if (!fresh.length) continue;
        const uniq = fresh.filter((p, i) => fresh.findIndex((q) => q.id === p.id) === i);
        const ng = { kind: g.kind, sec: g.sec || secOf(g), items: uniq };
        for (const p of uniq) store.seen.add(p.id);
        store.groups.push(ng);
        appendGroup(ng);
        added += uniq.length;
      }
      for (const u of msg.users || []) {
        store.users[u.username] = Object.assign(store.users[u.username] || {}, u);
        if (route.type === 'profile' && u.username === route.user) renderHead();
      }
      if (!added) return;
      if (!quiet) log(`synced ${added} ${added === 1 ? 'entry' : 'entries'} via ${msg.via}${msg.name ? ' (' + msg.name + ')' : ''}`);
      setTail();
      buildMinimap(); refreshSide(); renderStatus(); saveCacheSoon();
      // not enough to fill the viewport yet: ask the page for the next batch
      if (!quiet && doc.offsetHeight < ed.clientHeight * 1.5) setTimeout(pump, 900);
    };

    // ---------- tail line ----------
    let tailTimer = 0;
    const setTail = (text) => {
      const c = dialect().cmt;
      if (text) { tailCode.textContent = c + text; return; }
      if (route.type === 'activity') tailCode.textContent = c + 'this view is not mapped yet - Alt+Shift+T shows the upstream page';
      else tailCode.textContent = c + (store.groups.length ? 'scroll to fetch more' : 'fetching…');
    };
    setTimeout(() => { if (!store.groups.length) setTail('nothing captured for this view yet - Alt+Shift+T shows the upstream page'); }, 9000);

    // ---------- pagination: scroll the real page so it loads its next batch ----------
    let lastPump = 0;
    function pump() {
      const now = Date.now();
      if (now - lastPump < 1200 || S.peek || MOCK) return;
      lastPump = now;
      try {
        // The feed lives in an inner scroll container (not the window): scroll every
        // scrollable ancestor of the last rendered post to its end, then the window too.
        const links = document.querySelectorAll('a[href*="/post/"]');
        let n = links.length ? links[links.length - 1] : null;
        if (n) n.scrollIntoView({ block: 'end' });
        for (; n && n !== document.documentElement; n = n.parentElement) {
          if (n.scrollHeight > n.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(n).overflowY)) n.scrollTop = n.scrollHeight;
        }
        window.scrollTo(0, document.documentElement.scrollHeight);
      } catch (e) {}
      setTail('fetching more…');
      clearTimeout(tailTimer);
      tailTimer = setTimeout(() => setTail(), 3000);
    }
    ed.addEventListener('scroll', () => {
      if (ed.scrollTop + ed.clientHeight > doc.offsetHeight - 1400) pump();
      drawMinimap();
      saveCacheSoon();
    }, { passive: true });

    // ---------- per-route cache (so going back to a feed keeps your place) ----------
    const CACHE_KEY = 'cache:' + route.key;
    const CACHE_TTL = 30 * 60e3;
    function saveCache() {
      if (!store.groups.length) return;
      const data = {
        t: Date.now(), scroll: edScroll(), users: route.user && store.users[route.user] ? { [route.user]: store.users[route.user] } : {},
        groups: store.groups.slice(-300).map((g) => ({ kind: g.kind, sec: g.sec, items: g.items })),
      };
      let index = ss.get('cache-index', []).filter((k) => k !== route.key);
      index.push(route.key);
      while (index.length > 6) ss.del('cache:' + index.shift());
      if (!ss.set(CACHE_KEY, data)) {
        // quota: drop every other route's cache and retry once
        for (const k of index) if (k !== route.key) ss.del('cache:' + k);
        index = [route.key];
        if (!ss.set(CACHE_KEY, data)) { ss.del(CACHE_KEY); index = []; }
      }
      ss.set('cache-index', index);
    }
    const saveCacheSoon = T.debounce(saveCache, 700);
    window.addEventListener('pagehide', () => { saveCache(); saveTabs(); });
    const restoreCache = () => {
      const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      if (nav && nav.type === 'reload') { ss.del(CACHE_KEY); return; } // F5 = start fresh
      const c = ss.get(CACHE_KEY, null);
      if (!c || Date.now() - c.t > CACHE_TTL || !Array.isArray(c.groups)) return;
      ingest({ groups: c.groups, users: Object.values(c.users || {}) }, true);
      ed.scrollTop = c.scroll || 0;
      log(`restored ${store.seen.size} entries from workspace cache`);
    };

    // ---------- minimap ----------
    const MM_COLORS = { kw: '#569cd6', ctl: '#c586c0', var: '#9cdcfe', prop: '#9cdcfe', cst: '#4fc1ff', fn: '#dcdcaa', type: '#4ec9b0', str: '#ce9178', num: '#b5cea8', cmt: '#6a9955', p: '#b0b0b0' };
    const MM_LH = 2;
    let mmModel = [];
    const textWidth = (s) => { let w = 0; for (let i = 0; i < s.length && w < 110; i++) w += s.charCodeAt(i) > 0x2e7f ? 2 : 1; return w; };
    const buildMinimap = T.debounce(() => {
      const unit = dialect().unit;
      const model = [];
      for (const ln of doc.querySelectorAll('.ln')) {
        if (ln.classList.contains('lens') || ln.classList.contains('thumbs')) continue;
        const segs = [];
        let x = (parseInt(ln.style.getPropertyValue('--i'), 10) || 0) * unit;
        for (const s of ln.firstChild.childNodes) {
          const w = textWidth(s.textContent || '');
          const cls = (s.className || 't-p').split(' ')[0].slice(2);
          if ((s.textContent || '').trim()) segs.push(x, w, cls);
          x += w;
        }
        model.push(segs);
      }
      mmModel = model;
      drawMinimap();
    }, 200);
    function drawMinimap() {
      if (minimap.hidden) return;
      const W = minimap.clientWidth, H = minimap.clientHeight;
      if (!W || !H) return;
      const dpr = window.devicePixelRatio || 1;
      if (mmCanvas.width !== W * dpr || mmCanvas.height !== H * dpr) { mmCanvas.width = W * dpr; mmCanvas.height = H * dpr; }
      const ctx = mmCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const total = mmModel.length * MM_LH;
      const range = Math.max(1, ed.scrollHeight - ed.clientHeight);
      const ratio = Math.min(1, ed.scrollTop / range);
      const off = total > H ? ratio * (total - H) : 0;
      const first = Math.floor(off / MM_LH);
      const last = Math.min(mmModel.length, first + Math.ceil(H / MM_LH) + 1);
      ctx.globalAlpha = 0.7;
      for (let i = first; i < last; i++) {
        const segs = mmModel[i];
        const y = i * MM_LH - off;
        for (let j = 0; j < segs.length; j += 3) {
          ctx.fillStyle = MM_COLORS[segs[j + 2]] || MM_COLORS.p;
          ctx.fillRect(4 + segs[j] * 0.95, y, Math.min(segs[j + 1], 92 - segs[j]) * 0.95, 1.3);
        }
      }
      const shown = Math.min(total, H);
      const sh = Math.max(18, (ed.clientHeight / Math.max(1, ed.scrollHeight)) * total);
      mmSlider.style.height = sh + 'px';
      mmSlider.style.top = ratio * Math.max(0, shown - sh) + 'px';
    }
    minimap.addEventListener('mousedown', (e) => {
      const r = minimap.getBoundingClientRect();
      const shown = Math.min(mmModel.length * MM_LH, r.height) || 1;
      ed.scrollTop = ((e.clientY - r.top) / shown) * ed.scrollHeight - ed.clientHeight / 2;
    });
    window.addEventListener('resize', drawMinimap);

    // ---------- editor interaction ----------
    let curLine = null;
    const setCur = (ln) => {
      if (curLine) curLine.classList.remove('cur');
      curLine = ln;
      ln.classList.add('cur');
      const all = ln.closest('.editor').querySelectorAll('.ln:not(.lens):not(.thumbs)');
      S.ln = Array.prototype.indexOf.call(all, ln) + 1;
      renderStatus();
    };
    const threadKey = (p) => `/@${(p.user && p.user.username) || 'unknown'}/post/${p.code}`;
    const runAct = (a) => {
      if (a.act === 'user') openRoute('/@' + a.user);
      else if (a.act === 'thread') openRoute(threadKey(a.post));
      else if (a.act === 'media') openMedia(a.post, a.idx);
      else if (a.act === 'href') window.open(a.href, '_blank', 'noopener');
      else if (a.act === 'newtab') window.open(location.origin + threadKey(a.post), '_blank', 'noopener');
    };
    const onEdClick = (e) => {
      const sel = root.getSelection ? root.getSelection() : window.getSelection();
      if (sel && String(sel).length > 0) return; // finishing a text selection, not a click
      const a = e.target.closest && e.target.closest('.act');
      if (a && a._a) { runAct(a._a); return; }
      const ln = e.target.closest && e.target.closest('.ln');
      if (ln && !ln.classList.contains('lens') && !ln.classList.contains('thumbs')) setCur(ln);
    };
    ed.addEventListener('click', onEdClick);
    auxEd.addEventListener('click', onEdClick);

    // ---------- hover preview for media paths ----------
    const hideHover = () => {
      // stop playback and the download, not just the element
      for (const v of hoverw.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); }
      hoverw.hidden = true;
      hoverw.replaceChildren();
    };
    const placeHover = (e) => {
      const w = hoverw.offsetWidth || 320, hh = hoverw.offsetHeight || 200;
      let x = e.clientX + 14, y = e.clientY + 18;
      if (x + w > window.innerWidth - 8) x = Math.max(8, e.clientX - w - 14);
      if (y + hh > window.innerHeight - 8) y = Math.max(8, e.clientY - hh - 14);
      hoverw.style.left = x + 'px';
      hoverw.style.top = y + 'px';
    };
    ed.addEventListener('mouseover', (e) => {
      const a = e.target.closest && e.target.closest('.act');
      if (!a || !a._a || a._a.act !== 'media' || S.img === 'off') return;
      const m = a._a.post.media[a._a.idx];
      if (!m) return;
      hideHover();
      // videos play on hover: muted (no surprise audio) and looping; the poster shows until the first frame
      const el = m.type === 'video'
        ? h('video', { src: m.url, poster: m.thumb || m.poster || null, muted: true, autoplay: true, loop: true, playsinline: true, preload: 'auto' })
        : h('img', { src: m.thumb || m.poster || m.url, alt: '' });
      if (m.type === 'video') { el.muted = true; el.play().catch(() => {}); }
      el.addEventListener(m.type === 'video' ? 'loadedmetadata' : 'load', () => { if (!hoverw.hidden) placeHover(e); });
      const cap = [m.w && m.h ? `${m.w}×${m.h}` : '', m.type === 'video' ? 'video · muted · click to open with sound' : m.type, m.alt || ''].filter(Boolean).join(' · ');
      hoverw.replaceChildren(el, h('div', { class: 'cap', text: cap }));
      hoverw.hidden = false;
      placeHover(e);
    });
    ed.addEventListener('mousemove', (e) => { if (!hoverw.hidden) placeHover(e); });
    ed.addEventListener('mouseout', (e) => {
      const a = e.target.closest && e.target.closest('.act');
      if (a && a._a && a._a.act === 'media') hideHover();
    });

    // ---------- media tab ----------
    function renderMedia(t) {
      const list = t.post.media;
      const m = list[t.idx];
      const el = m.type === 'video'
        ? h('video', { src: m.url, poster: m.poster || null, controls: true, playsinline: true })
        : h('img', { src: m.url, alt: '' });
      const go = (d) => () => openMedia(t.post, t.idx + d);
      const nav = (name, d) => h('div', { class: 'tb-btn', 'aria-disabled': String(!list[t.idx + d]), onclick: go(d) }, icon(name, 15));
      mediaView.replaceChildren(el, h('div', { class: 'mv-bar' },
        nav('arrowL', -1),
        h('span', { text: `${t.idx + 1} / ${list.length}` + (m.w && m.h ? `   ${m.w}×${m.h}` : '') }),
        nav('arrowR', 1)));
    }

    const stepPost = (dir) => {
      const els = store.groups.map((g) => g._el).filter(Boolean).sort((a, b) => a.offsetTop - b.offsetTop);
      const top = ed.scrollTop;
      const target = dir > 0 ? els.find((el) => el.offsetTop > top + 4) : [...els].reverse().find((el) => el.offsetTop < top - 4);
      if (target) ed.scrollTop = target.offsetTop;
    };

    // =====================================================================
    // side bar
    // =====================================================================
    const VIEWS = [
      { id: 'explorer', icon: 'files', title: 'Explorer' },
      { id: 'search', icon: 'search', title: 'Search' },
      { id: 'scm', icon: 'scm', title: 'Source Control' },
      { id: 'debug', icon: 'debug', title: 'Run and Debug' },
      { id: 'ext', icon: 'ext', title: 'Extensions' },
    ];
    const abEls = {};
    const scmBadge = h('span', { class: 'badge', hidden: true });
    for (const v of VIEWS) {
      abEls[v.id] = h('div', { class: 'ab', title: v.title, onclick: () => { if (S.view === v.id && S.side) toggleSide(); else { S.view = v.id; if (!S.side) toggleSide(); else renderSide(); } } }, icon(v.icon, 24), v.id === 'scm' ? scmBadge : null);
      actTop.append(abEls[v.id]);
    }
    actBottom.append(
      h('div', { class: 'ab', title: 'Accounts', onclick: () => openQuick('@') }, icon('account', 24)),
      h('div', { class: 'ab', title: 'Manage', onclick: () => openQuick('>') }, icon('gear', 24)));

    const row = (depth, kids, onclick, extra) => h('div', Object.assign({ class: 'row', style: `--d:${depth}`, onclick }, extra), kids);
    const folder = (depth, name) => row(depth, [icon('chevD', 14), h('span', { class: 'nm', text: name })]);
    const fileRow = (depth, name, onclick, sel) =>
      row(depth, [h('span', { class: 'sp' }), T.fileBadge(name), h('span', { class: 'nm', text: name })], onclick, { class: 'row' + (sel ? ' sel' : '') });
    const section = (name, body, grow) => [h('div', { class: 'sec-h' }, icon('chevD', 14), name), h('div', { class: 'sec-b' + (grow ? ' grow' : '') }, body)];
    const sinput = (placeholder, onenter) =>
      h('div', { class: 'sinput' }, h('input', { placeholder, spellcheck: 'false', onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) onenter(e.target.value.trim()); } }));
    const searchKey = (q) => '/search?q=' + encodeURIComponent(q) + '&serp_type=default';
    const doSearch = (q) => {
      ls.set('queries', [q, ...ls.get('queries', []).filter((x) => x !== q)].slice(0, 8));
      openRoute(searchKey(q));
    };
    const hue = (s) => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
    const authors = () => {
      const seen = new Map();
      for (const g of store.groups) for (const p of g.items) if (p.user && !seen.has(p.user.username)) seen.set(p.user.username, p.user);
      return [...seen.values()];
    };
    const snippet = (p) => (p.text || (p.repostOf && p.repostOf.text) || (p.media.length ? `[${p.media.length} media]` : '')).replace(/\s+/g, ' ').slice(0, 60);

    let sideDynamic = null; // re-renders the data-driven part of the current view
    const renderSide = () => {
      for (const v of VIEWS) abEls[v.id].classList.toggle('on', S.side && S.view === v.id);
      sidebar.hidden = !S.side;
      if (!S.side) { sideDynamic = null; return; }
      const v = VIEWS.find((x) => x.id === S.view);
      sideTitle.replaceChildren(h('span', { text: v.title }), icon('more', 16));
      sideDynamic = null;

      if (S.view === 'explorer') {
        const tree = h('div');
        const outline = h('div');
        sideDynamic = () => {
          const cur = activeTab();
          const isSel = (key) => !!cur && cur.kind === 'route' && cur.key === key;
          const open = (type) => tabs.filter((t) => t.kind === 'route' && t.r.type === type);
          const dirRows = (name, list) => (list.length ? [folder(1, name), ...list.map((t) => fileRow(2, fileOf(t.r), () => activate(t.id), isSel(t.key)))] : []);
          tree.replaceChildren(
            folder(0, 'src'),
            folder(1, 'feeds'),
            ...[['/', 'for_you'], ['/following', 'following'], ['/liked', 'liked'], ['/saved', 'saved']].map(([key, base]) => fileRow(2, `${base}.${S.lang}`, () => openRoute(key), isSel(key))),
            folder(1, 'lib'),
            fileRow(2, 'client.ts', () => openDoc('client.ts'), activeId === 'd:client.ts'),
            ...dirRows('queries', open('search')),
            ...dirRows('threads', open('thread')),
            ...dirRows('users', open('profile')),
            fileRow(0, 'activity.log', () => openRoute('/activity'), isSel('/activity')),
            fileRow(0, 'package.json', () => openDoc('package.json'), activeId === 'd:package.json'),
            fileRow(0, 'README.md', () => openDoc('README.md'), activeId === 'd:README.md'));
          if (cur && cur.kind !== 'route') {
            const names = cur.kind === 'doc' && cur.lang === 'ts'
              ? [...cur.text.matchAll(/^(?:export )?(?:class|interface|const) (\w+)|^  (?:private |public |async |\*)*(\w+)\(/gm)].map((m) => m[1] || m[2])
              : [];
            outline.replaceChildren(...names.map((n) => row(0, [h('span', { class: 'sp' }), icon('symbol', 14), h('span', { class: 'nm', text: n })])));
            return;
          }
          const order = { main: 0, replies: 1, related: 2 };
          outline.replaceChildren(...[...store.groups].sort((a, b) => order[a.sec] - order[b.sec]).map((g) => {
            const p = g.items[0];
            return row(0, [h('span', { class: 'sp' }), icon('symbol', 14), h('span', { class: 'nm', text: (p.user && p.user.username) || '?' }), h('span', { class: 'dim', text: snippet(p) })], () => {
              if (activeId !== 'r:' + route.key) activate('r:' + route.key);
              ed.scrollTop = g._el.offsetTop;
              g._el.classList.remove('flash'); void g._el.offsetWidth; g._el.classList.add('flash');
            });
          }));
        };
        sideBody.replaceChildren(...section(PROJECT, tree), ...section('Outline', outline, true), h('div', { class: 'sec-h' }, icon('chevR', 14), 'Timeline'));
      } else if (S.view === 'search') {
        const recent = ls.get('queries', []);
        sideBody.replaceChildren(
          sinput('Search', doSearch),
          ...recent.map((q) => row(1, [icon('search', 14), h('span', { class: 'nm', text: q })], () => doSearch(q))),
          recent.length ? null : h('div', { class: 'snote', text: 'Type a query and press Enter. Results open as a file under src/queries.' }));
      } else if (S.view === 'scm') {
        const changes = h('div');
        sideDynamic = () => changes.replaceChildren(
          h('div', { class: 'sec-h' }, icon('chevD', 14), `Changes`),
          fileRow(1, 'activity.log', () => openRoute('/activity'), false),
          h('div', { class: 'snote', text: `${store.seen.size} entries synced in ${fileOf(route)} this session.` }));
        sideBody.replaceChildren(
          sinput('Message (Ctrl+Enter to commit on "main")', () => log('nothing to commit, working tree clean')),
          h('div', { class: 'sbtn', onclick: () => refresh() }, 'Sync Changes'),
          changes);
      } else if (S.view === 'debug') {
        sideBody.replaceChildren(
          h('div', { class: 'sbtn', style: 'margin-top:8px', onclick: () => refresh() }, 'Run and Debug'),
          h('div', { class: 'snote', text: 'Re-runs the current file from scratch (drops the workspace cache and fetches again).' }));
      } else if (S.view === 'ext') {
        const list = h('div');
        sideDynamic = () => list.replaceChildren(...authors().map((u) =>
          row(1, [h('span', { class: 'avatar', style: `background:hsl(${hue(u.username)} 45% 42%)`, text: u.username[0] }), h('span', { class: 'nm', text: u.username }), h('span', { class: 'dim', text: (u.name || '') + (u.verified ? ' ✓' : '') })], () => openRoute('/@' + u.username))));
        sideBody.replaceChildren(sinput('Search Extensions in Marketplace', (v) => openRoute('/@' + v.replace(/^@/, ''))), ...section('Installed', list, true));
      }
      if (sideDynamic) sideDynamic();
    };
    const refreshSide = T.debounce(() => { if (sideDynamic) sideDynamic(); }, 150);
    function toggleSide() { S.side = !S.side; ls.set('side', S.side); renderSide(); drawMinimap(); }

    // =====================================================================
    // panel: output + terminal
    // =====================================================================
    const PTABS = ['problems', 'output', 'debug console', 'terminal', 'ports'];
    const outEl = h('div');
    const termOut = h('div');
    const termInput = h('input', { spellcheck: 'false', autocomplete: 'off' });
    const PROMPT = `PS C:\\dev\\${PROJECT}> `;
    const termEl = h('div', null, termOut, h('div', { class: 'prompt' }, h('span', { text: PROMPT }), termInput));
    const pline = (parts) => h('div', { class: 'pline' }, parts.map((p) => (typeof p === 'string' ? p : h('span', { class: p[0], text: p[1] }))));
    function log(msg) {
      outEl.append(pline([['d', `${T.clock()} `], ['b', '[info] '], msg]));
      while (outEl.childNodes.length > 300) outEl.firstChild.remove();
      if (S.ptab === 'output') panelBody.scrollTop = panelBody.scrollHeight;
    }
    const print = (...parts) => { termOut.append(pline(parts)); panelBody.scrollTop = panelBody.scrollHeight; };
    termOut.append(
      pline([PROMPT, ['y', 'npm'], ' run dev']), pline(['']),
      pline([`> ${PROJECT}@0.4.2 dev`]), pline(['> tsx watch src/index.ts']), pline(['']),
      pline([['d', `[${T.clock()}] `], ['g', 'INFO'], '  server listening on http://localhost:5173']),
      pline([['d', `[${T.clock()}] `], ['g', 'INFO'], '  watching for file changes…']), pline(['']));
    const HELP = [
      ['feed | following | liked | saved | activity', 'open a feed'],
      ['open @name | <path>', 'open an author or any path'],
      ['search <text>', 'run a query'],
      ['img hover|inline|off', 'media preview mode'],
      ['lang ts|py', 'language mode'],
      ['reload', 'refetch the current file'],
      ['peek', 'toggle the upstream page (Alt+Shift+T)'],
      ['clear', 'clear the terminal'],
    ];
    const exec = (line) => {
      print(PROMPT + line);
      const [cmd, ...rest] = line.trim().split(/\s+/);
      const arg = rest.join(' ');
      if (!cmd) return;
      if (cmd === 'help') HELP.forEach(([c, d]) => print(['y', '  ' + c.padEnd(46)], ['d', d]));
      else if (cmd === 'feed' || cmd === 'home') openRoute('/');
      else if (['following', 'liked', 'saved', 'activity'].includes(cmd)) openRoute('/' + cmd);
      else if (cmd === 'open' && arg) openRoute(arg.startsWith('@') ? '/' + arg : arg.replace(/^https?:\/\/[^/]+/, ''));
      else if ((cmd === 'search' || cmd === 'grep') && arg) doSearch(arg);
      else if (cmd === 'img' && IMG_MODES.includes(arg)) { setImg(arg); print(['d', `media preview: ${arg}`]); }
      else if (cmd === 'lang' && T.render.dialects.includes(arg)) setLang(arg);
      else if (cmd === 'reload') refresh();
      else if (cmd === 'peek') togglePeek();
      else if (cmd === 'clear' || cmd === 'cls') termOut.replaceChildren();
      else print(['r', `${cmd} : The term '${cmd}' is not recognized as the name of a cmdlet, function, script file, or operable program.`]);
    };
    termInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = termInput.value; termInput.value = ''; exec(v); } });
    panelBody.addEventListener('click', () => { if (S.ptab === 'terminal' && !String(root.getSelection ? root.getSelection() : '')) termInput.focus(); });
    const renderPanel = () => {
      panel.hidden = !S.panel;
      if (!S.panel) return;
      panelTabs.replaceChildren(
        ...PTABS.map((p) => h('div', { class: 'pt' + (p === S.ptab ? ' on' : ''), text: p, onclick: () => { S.ptab = p; renderPanel(); } })),
        h('div', { class: 'tb-right' }, h('div', { class: 'tb-btn', onclick: () => togglePanel() }, icon('close', 15))));
      const empty = { problems: 'No problems have been detected in the workspace.', 'debug console': 'Please start a debug session to evaluate expressions.', ports: 'No forwarded ports. Forward a port to access your locally running services over the internet.' };
      if (S.ptab === 'terminal') { panelBody.replaceChildren(termEl); termInput.focus(); }
      else if (S.ptab === 'output') panelBody.replaceChildren(outEl);
      else panelBody.replaceChildren(h('div', { class: 'muted', text: empty[S.ptab] }));
      panelBody.scrollTop = panelBody.scrollHeight;
    };
    function togglePanel(force) { S.panel = force == null ? !S.panel : force; ls.set('panel', S.panel); renderPanel(); drawMinimap(); if (!S.panel) ed.focus({ preventScroll: true }); }

    // =====================================================================
    // settings + commands
    // =====================================================================
    function setLang(id) { S.lang = id; ls.set('lang', id); rebuild(); setTail(); renderTabs(); renderCrumbs(); renderStatus(); renderSide(); applyTitle(); }
    function setImg(mode) { S.img = mode; ls.set('img', mode); hideHover(); rebuild(); renderStatus(); }
    const cycleImg = () => setImg(IMG_MODES[(IMG_MODES.indexOf(S.img) + 1) % IMG_MODES.length]);
    const cycleLang = () => { const d = T.render.dialects; setLang(d[(d.indexOf(S.lang) + 1) % d.length]); };
    function refresh() { ss.del(CACHE_KEY); store.groups = []; saveTabs(); if (MOCK) { log('reload (mock)'); return; } location.reload(); }
    function togglePeek() {
      S.peek = !S.peek;
      if (S.peek) { host.remove(); pageStyle.remove(); }
      else { mount(); ed.focus({ preventScroll: true }); }
    }
    const panic = () => { closeQuick(); hideHover(); openDoc('client.ts'); };

    const COMMANDS = [
      ['Go to File: feeds/for_you', () => openRoute('/')],
      ['Go to File: feeds/following', () => openRoute('/following')],
      ['Go to File: feeds/liked', () => openRoute('/liked')],
      ['Go to File: feeds/saved', () => openRoute('/saved')],
      ['Go to File: activity.log', () => openRoute('/activity')],
      ['View: Cycle Media Preview (hover / inline / off)', cycleImg, 'Alt+I'],
      ['Change Language Mode', cycleLang],
      ['View: Toggle Primary Side Bar Visibility', () => toggleSide(), 'Ctrl+B'],
      ['View: Toggle Panel Visibility', () => togglePanel(), 'Ctrl+J'],
      ['Go: Next Entry', () => stepPost(1), 'Alt+Down'],
      ['Go: Previous Entry', () => stepPost(-1), 'Alt+Up'],
      ['File: Open client.ts', panic, 'Esc Esc'],
      ['Developer: Reload Window (refetch)', () => refresh()],
      ['Developer: Toggle Upstream Page', () => togglePeek(), 'Alt+Shift+T'],
      ['Help: Keybindings (README.md)', () => openDoc('README.md')],
    ];

    // ---------- quick input (Ctrl+P / Ctrl+Shift+P) ----------
    let quick = null;
    function closeQuick() { if (quick) { quick.el.remove(); quick = null; } }
    function openQuick(prefix) {
      closeQuick();
      const input = h('input', { spellcheck: 'false', placeholder: 'Search files by name (prefix > for commands, @ for authors)' });
      const list = h('div', { class: 'qlist' });
      const el = h('div', { class: 'quick' }, input, list);
      quick = { el };
      let items = [], sel = 0;
      const files = () => [
        ...[['/', 'for_you'], ['/following', 'following'], ['/liked', 'liked'], ['/saved', 'saved']].map(([key, b]) => [`${b}.${S.lang}`, () => openRoute(key), 'src\\feeds']),
        ...tabs.filter((t) => t.kind === 'route' && t.r.type !== 'feed').map((t) => [fileOf(t.r), () => activate(t.id), 'src\\' + t.r.dir]),
        ...Object.keys(decoys).map((n) => [n, () => openDoc(n), decoys[n].path.slice(0, -1).join('\\')]),
      ];
      const compute = () => {
        const v = input.value;
        if (v.startsWith('>')) {
          const q = v.slice(1).trim().toLowerCase();
          items = COMMANDS.filter((c) => c[0].toLowerCase().includes(q));
        } else if (v.startsWith('@')) {
          const q = v.slice(1).trim().toLowerCase();
          items = authors().filter((u) => u.username.toLowerCase().includes(q)).slice(0, 30).map((u) => [`${u.username}.${S.lang}`, () => openRoute('/@' + u.username), u.name || 'src\\users']);
          if (q && !items.some((i) => i[0] === `${q}.${S.lang}`)) items.unshift([`${q}.${S.lang}`, () => openRoute('/@' + q), 'src\\users']);
        } else {
          const q = v.trim().toLowerCase();
          items = files().filter((f) => f[0].toLowerCase().includes(q));
          if (q) items.push([`Search for "${v.trim()}"`, () => doSearch(v.trim()), 'src\\queries']);
        }
        sel = 0;
        paint();
      };
      const paint = () => {
        list.replaceChildren(...items.map((it, i) =>
          h('div', { class: 'qi' + (i === sel ? ' sel' : ''), onclick: () => run(i) }, h('span', { text: it[0] }), it[2] ? h('span', { class: 'dim', text: it[2] }) : null)));
        const s = list.children[sel];
        if (s) s.scrollIntoView({ block: 'nearest' });
      };
      const run = (i) => { const it = items[i]; closeQuick(); if (it) it[1](); };
      input.addEventListener('input', compute);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); paint(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); }
        else if (e.key === 'Enter') run(sel);
        else if (e.key === 'Escape') { closeQuick(); ed.focus({ preventScroll: true }); }
      });
      input.addEventListener('blur', () => setTimeout(() => { if (quick && quick.el === el && root.activeElement !== input) closeQuick(); }, 150));
      wb.append(el);
      input.value = prefix || '';
      compute();
      input.focus();
    }

    // =====================================================================
    // status bar, title, favicon
    // =====================================================================
    const st = (kids, onclick, cls, title) => h('div', { class: 'st' + (cls ? ' ' + cls : ''), onclick, title }, kids);
    function renderStatus() {
      const t = activeTab();
      const isRoute = !!t && t.kind === 'route';
      const lang = isRoute ? dialect().name : t && t.kind === 'doc' ? { ts: 'TypeScript', json: 'JSON', md: 'Markdown' }[t.lang] : 'Image';
      stLeft.replaceChildren(
        st([icon('remote', 14)], () => openQuick('>'), 'remote'),
        st([icon('branch', 14), 'main*'], () => openQuick('')),
        st([icon('sync', 14), `${store.seen.size}↓ 0↑`], () => refresh(), '', 'Refetch'),
        st([icon('error', 14), '0', icon('warn', 14), '0'], () => { S.ptab = 'problems'; togglePanel(true); }));
      stRight.replaceChildren(
        st([`Ln ${S.ln || 1}, Col 1`]),
        st([`Spaces: ${isRoute ? dialect().unit : 2}`]),
        st(['UTF-8']), st(['LF']),
        st(['{ } ' + lang], isRoute ? cycleLang : null, '', 'Select Language Mode'),
        st([`media: ${S.img}`], cycleImg, '', 'Media preview (Alt+I)'),
        st([icon('bell', 14)], () => openRoute('/activity')));
    }
    function applyTitle() {
      const t = activeTab();
      const want = `${t ? tabFile(t) : PROJECT} - ${PROJECT} - ${APP}`;
      if (document.title !== want) document.title = want;
    }
    const applyFavicon = () => {
      if (!document.head) return;
      let mine = null;
      for (const l of document.head.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')) {
        if (l.dataset.tvsc) mine = l; else l.remove();
      }
      if (!mine) {
        mine = h('link', { rel: 'icon', type: 'image/svg+xml', href: T.favicon });
        mine.dataset.tvsc = '1';
        document.head.append(mine);
      }
    };
    // The page keeps rewriting <title>; put ours back and keep the host mounted.
    const guard = () => { applyTitle(); applyFavicon(); mount(); };
    setInterval(guard, 400);
    const watchHead = () => {
      if (!document.head) return false;
      new MutationObserver(guard).observe(document.head, { childList: true, subtree: true, characterData: true });
      return true;
    };
    if (!watchHead()) document.addEventListener('DOMContentLoaded', watchHead);

    // =====================================================================
    // keyboard
    // =====================================================================
    let lastEsc = 0;
    const shortcut = (e) => {
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (e.altKey && e.shiftKey && k === 't') { togglePeek(); return true; }
      if (S.peek) return false;
      if (k === 'f1' || (mod && e.shiftKey && k === 'p')) { openQuick('>'); return true; }
      if (mod && !e.shiftKey && k === 'p') { openQuick(''); return true; }
      if (mod && k === 'b') { toggleSide(); return true; }
      if (mod && (k === 'j' || k === '`')) { togglePanel(); return true; }
      if (e.altKey && k === 'i') { cycleImg(); return true; }
      if (e.altKey && (k === 'arrowdown' || k === 'arrowup')) { stepPost(k === 'arrowdown' ? 1 : -1); return true; }
      if (k === 'escape') {
        const now = Date.now();
        if (now - lastEsc < 450) { lastEsc = 0; panic(); return true; }
        lastEsc = now;
        hideHover();
      }
      const t = activeTab();
      if (t && t.kind === 'media' && !mod && (k === 'arrowleft' || k === 'arrowright')) { openMedia(t.post, t.idx + (k === 'arrowleft' ? -1 : 1)); return true; }
      return false;
    };
    window.addEventListener('keydown', (e) => {
      if (shortcut(e)) { e.preventDefault(); e.stopPropagation(); return; }
      // keys aimed at the hidden page must not trigger its own shortcuts
      if (!S.peek && !e.composedPath().includes(host)) e.stopPropagation();
    }, true);
    for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());

    // =====================================================================
    // go
    // =====================================================================
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.__tvsc !== 'hook' || e.data.type !== 'data') return;
      ingest(e.data);
    });

    doc.style.setProperty('--iu', String(dialect().unit));
    renderHead();
    setTail();
    renderTabs(); renderCrumbs(); renderSide(); renderPanel(); renderStatus(); applyTitle();
    restoreCache();
    saveTabs();
    log(`opened ${['src', route.dir, fileOf(route)].filter(Boolean).join('/')}`);
    window.postMessage({ __tvsc: 'ui', type: 'ready' }, ORIGIN);
    ed.focus({ preventScroll: true });
    T.debug = { store, route, tabs: () => tabs, ingest };
  };

  if (document.documentElement) boot();
  else {
    const mo = new MutationObserver(() => { if (document.documentElement) { mo.disconnect(); boot(); } });
    mo.observe(document, { childList: true });
  }
})();
