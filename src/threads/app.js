// Threads adapter for the workbench shell. The real page keeps running underneath (it is
// what fetches the data and what we scroll to trigger pagination); this file renders what
// hook.js captured and maps Threads navigation onto editor tabs.
(() => {
  'use strict';
  if (window.top !== window) return;
  const T = globalThis.TVSC;
  if (!T || T.booted) return;
  T.booted = true;

  const README = (name) => `# ${name}

Sync worker and read API for timeline feeds.

## Layout

- \`src/feeds\` - feed snapshots (\`for_you\`, \`following\`, \`liked\`, \`saved\`)
- \`src/threads\` - a single entry with its replies
- \`src/users\` - per-author entries
- \`src/queries\` - saved searches
- \`src/lib\` - HTTP client

## Keybindings

| Key | Action |
| --- | --- |
| \`Ctrl+P\` | Go to file - type \`@name\` for an author, anything else to search |
| \`Ctrl+Shift+P\` / \`F1\` | Command palette |
| \`Esc\` \`Esc\` | Jump to \`client.ts\` |
| \`Alt+I\` | Media preview: hover / inline / off |
| \`Alt+Down\` / \`Alt+Up\` | Next / previous entry |
| \`Ctrl+B\` | Toggle side bar |
| \`Ctrl+J\` | Toggle panel (terminal) |
| \`Alt+Shift+T\` | Toggle the upstream page |

## Editor

- Click an \`author\` value to open that author, click the annotation above an entry to open its replies.
- Hover a \`./media/...\` path to peek, click to open it in a tab.
- Click the language mode in the status bar to switch between TypeScript and Python.

## Terminal

\`help\`, \`feed\`, \`following\`, \`open @name\`, \`search <text>\`, \`img hover|inline|off\`, \`lang ts|py\`, \`reload\`
`;

  const boot = () => {
    const { h, ls, ss, icon } = T;
    const MOCK = T.mock || null; // dev/mock.html sets this
    const ORIGIN = location.protocol === 'file:' ? '*' : location.origin;
    const PROJECT = ls.get('project', 'timeline-service');
    const IMG_MODES = ['hover', 'inline', 'off'];
    const P = { lang: ls.get('lang', 'ts'), img: ls.get('img', 'hover') };
    const here = MOCK || location;
    const route = T.parseRoute(here.pathname, here.search);
    const dialect = () => T.render.dialect(P.lang);
    const fileOf = (r) => `${r.base}.${r.ext || P.lang}`;
    const store = { groups: [], users: {}, seen: new Set() };
    const FEEDS = [['/', 'for_you'], ['/following', 'following'], ['/liked', 'liked'], ['/saved', 'saved']];

    const scmBadge = h('span', { class: 'badge', hidden: true });
    const sh = T.createShell({
      project: PROJECT,
      appTitle: ls.get('appTitle', 'Visual Studio Code'),
      decoys: T.decoys(PROJECT, README(PROJECT)),
      quickPlaceholder: 'Search files by name (prefix > for commands, @ for authors)',
      views: [
        { id: 'explorer', icon: 'files', title: 'Explorer', render: viewExplorer },
        { id: 'search', icon: 'search', title: 'Search', render: viewSearch },
        { id: 'scm', icon: 'scm', title: 'Source Control', badge: scmBadge, render: viewScm },
        { id: 'debug', icon: 'debug', title: 'Run and Debug', render: viewDebug },
        { id: 'ext', icon: 'ext', title: 'Extensions', render: viewExt },
      ],
      lineKinds: { thumbs: thumbsLine },
      runAct,
      beforeActivate: (t) => { if (t.kind === 'main' && t.key !== route.key) { navigate(t.key); return false; } },
      onActivate: () => hideHover(),
      onTabsChanged: () => saveTabs(),
      commands: () => COMMANDS,
      quick: quickItems,
      exec: execCommand,
      help: [
        ['feed | following | liked | saved | activity', 'open a feed'],
        ['open @name | <path>', 'open an author or any path'],
        ['search <text>', 'run a query'],
        ['img hover|inline|off', 'media preview mode'],
        ['lang ts|py', 'language mode'],
        ['reload', 'refetch the current file'],
        ['peek', 'toggle the upstream page (Alt+Shift+T)'],
      ],
      status: () => ({
        sync: { text: `${store.seen.size}↓ 0↑`, onclick: () => reload(), title: 'Refetch' },
        lang: { label: dialect().name, onclick: cycleLang },
        spaces: dialect().unit,
        extra: [{ kids: [`media: ${P.img}`], onclick: cycleImg, title: 'Media preview (Alt+I)' }],
        bell: () => openRoute('/activity'),
      }),
      shortcut: siteShortcut,
    });
    const { ed, doc, log } = sh;

    // =====================================================================
    // document skeleton, tabs
    // =====================================================================
    const sec = { head: h('div'), main: h('div'), replies: h('div'), related: h('div') };
    const tailCode = h('span', { class: 'code t-cmt' });
    const tail = h('div', { class: 'ln' }, tailCode);
    doc.append(sec.head, sec.main, sec.replies, sec.related, tail);
    const mediaView = sh.addView(h('div', { class: 'mediaview' }));
    const hoverw = h('div', { class: 'hoverw', hidden: true });
    sh.wb.append(hoverw);

    const isRoute = (t) => t.kind === 'main';
    const routeTab = (r) => ({ id: 'r:' + r.key, kind: 'main', key: r.key, r, file: (t) => fileOf(t.r), path: (t) => ['src', t.r.dir, fileOf(t.r)].filter(Boolean) });
    for (const key of ss.get('tabs', [])) {
      try { sh.addTab(routeTab(T.routeFromKey(key))); } catch (e) {}
    }
    sh.addTab(routeTab(route));
    while (sh.tabs.filter(isRoute).length > 8) {
      sh.tabs.splice(sh.tabs.findIndex((t) => isRoute(t) && t.key !== route.key), 1);
    }
    sh.activeId = 'r:' + route.key;
    function saveTabs() { ss.set('tabs', sh.tabs.filter(isRoute).map((t) => t.key)); }

    function navigate(key) {
      saveCache();
      saveTabs();
      if (MOCK) { log(`navigate ${key} (mock)`); return; }
      location.assign(key);
    }
    function openRoute(key) {
      const r = T.routeFromKey(key);
      sh.addTab(routeTab(r));
      sh.activate('r:' + r.key);
    }
    function openMedia(post, idx) {
      const m = post.media[idx];
      if (!m) return;
      const id = 'm:' + post.code;
      const file = T.mediaName(m, idx);
      const t = sh.tabs.find((x) => x.id === id);
      if (t) Object.assign(t, { idx, file, path: ['media', post.code, file] });
      else sh.addTab({ id, kind: 'view', view: mediaView, show: renderMedia, post, idx, file, path: ['media', post.code, file] });
      sh.activate(id);
    }

    // =====================================================================
    // route document rendering
    // =====================================================================
    function thumbsLine(ln, code) {
      ln.post.media.forEach((m, i) => {
        const img = h('img', { class: 'thumb act', loading: 'lazy', decoding: 'async', src: m.thumb || m.poster || m.url, alt: '' });
        img._a = { act: 'media', post: ln.post, idx: i };
        code.append(img);
      });
    }
    const lineEl = sh.lineEl;
    const renderHead = () => sec.head.replaceChildren(...T.render.header(route, store.users[route.user], dialect()).map(lineEl));
    const appendGroup = (g) => {
      const box = sec[g.sec] || sec.main;
      if (!box.firstChild && box !== sec.main) box.append(...T.render.divider(g.sec, dialect()).map(lineEl));
      const el = h('div', { class: 'grp' });
      el.append(...T.render.group(g, { d: dialect(), route, img: P.img }).map(lineEl));
      el._g = g;
      g._el = el;
      box.append(el);
    };
    const rebuild = () => {
      // keep the reader's place: anchor on the first group at/below the viewport top
      const top = ed.scrollTop;
      const anchor = store.groups.find((g) => g._el && g._el.offsetTop + g._el.offsetHeight > top);
      const delta = anchor ? top - anchor._el.offsetTop : 0;
      sh.setIndent(dialect().unit);
      sec.main.replaceChildren(); sec.replies.replaceChildren(); sec.related.replaceChildren();
      renderHead();
      for (const g of store.groups) appendGroup(g);
      if (anchor) ed.scrollTop = anchor._el.offsetTop + delta;
      sh.buildMinimap();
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
      sh.buildMinimap(); sh.refreshSide(); sh.renderStatus(); saveCacheSoon();
      // not enough to fill the viewport yet: ask the page for the next batch
      if (!quiet && doc.offsetHeight < ed.clientHeight * 1.5) setTimeout(pump, 900);
    };

    // ---------- tail line ----------
    let tailTimer = 0;
    function setTail(text) {
      const c = dialect().cmt;
      if (text) { tailCode.textContent = c + text; return; }
      if (route.type === 'activity') tailCode.textContent = c + 'this view is not mapped yet - Alt+Shift+T shows the upstream page';
      else tailCode.textContent = c + (store.groups.length ? 'scroll to fetch more' : 'fetching…');
    }
    setTimeout(() => { if (!store.groups.length) setTail('nothing captured for this view yet - Alt+Shift+T shows the upstream page'); }, 9000);

    // ---------- pagination: scroll the real page so it loads its next batch ----------
    let lastPump = 0;
    function pump() {
      const now = Date.now();
      if (now - lastPump < 1200 || sh.S.peek || MOCK) return;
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
      sh.drawMinimap();
      saveCacheSoon();
    }, { passive: true });

    // ---------- per-route cache (so going back to a feed keeps your place) ----------
    const CACHE_KEY = 'cache:' + route.key;
    const CACHE_TTL = 30 * 60e3;
    function saveCache() {
      if (!store.groups.length) return;
      const data = {
        t: Date.now(), scroll: sh.edScroll(), users: route.user && store.users[route.user] ? { [route.user]: store.users[route.user] } : {},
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

    // ---------- editor interaction ----------
    const threadKey = (p) => `/@${(p.user && p.user.username) || 'unknown'}/post/${p.code}`;
    function runAct(a) {
      if (a.act === 'user') openRoute('/@' + a.user);
      else if (a.act === 'thread') openRoute(threadKey(a.post));
      else if (a.act === 'media') openMedia(a.post, a.idx);
      else if (a.act === 'href') window.open(a.href, '_blank', 'noopener');
      else if (a.act === 'newtab') window.open(location.origin + threadKey(a.post), '_blank', 'noopener');
    }

    // ---------- hover preview for media paths ----------
    function hideHover() {
      // stop playback and the download, not just the element
      for (const v of hoverw.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); }
      hoverw.hidden = true;
      hoverw.replaceChildren();
    }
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
      if (!a || !a._a || a._a.act !== 'media' || P.img === 'off') return;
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
    // side bar views
    // =====================================================================
    const { row, folder, fileRow, section, sinput } = sh;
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

    function viewExplorer(body) {
      const tree = h('div');
      const outline = h('div');
      body.replaceChildren(...section(PROJECT, tree), ...section('Outline', outline, true), h('div', { class: 'sec-h' }, icon('chevR', 14), 'Timeline'));
      return () => {
        const cur = sh.activeTab();
        const isSel = (key) => !!cur && isRoute(cur) && cur.key === key;
        const open = (type) => sh.tabs.filter((t) => isRoute(t) && t.r.type === type);
        const dirRows = (name, list) => (list.length ? [folder(1, name), ...list.map((t) => fileRow(2, fileOf(t.r), () => sh.activate(t.id), isSel(t.key)))] : []);
        tree.replaceChildren(
          folder(0, 'src'),
          folder(1, 'feeds'),
          ...FEEDS.map(([key, base]) => fileRow(2, `${base}.${P.lang}`, () => openRoute(key), isSel(key))),
          folder(1, 'lib'),
          fileRow(2, 'client.ts', () => sh.openDoc('client.ts'), sh.activeId === 'd:client.ts'),
          ...dirRows('queries', open('search')),
          ...dirRows('threads', open('thread')),
          ...dirRows('users', open('profile')),
          fileRow(0, 'activity.log', () => openRoute('/activity'), isSel('/activity')),
          fileRow(0, 'package.json', () => sh.openDoc('package.json'), sh.activeId === 'd:package.json'),
          fileRow(0, 'README.md', () => sh.openDoc('README.md'), sh.activeId === 'd:README.md'));
        if (cur && !isRoute(cur)) { outline.replaceChildren(...sh.docOutline(cur)); return; }
        const order = { main: 0, replies: 1, related: 2 };
        outline.replaceChildren(...[...store.groups].sort((a, b) => order[a.sec] - order[b.sec]).map((g) => {
          const p = g.items[0];
          return row(0, [h('span', { class: 'sp' }), icon('symbol', 14), h('span', { class: 'nm', text: (p.user && p.user.username) || '?' }), h('span', { class: 'dim', text: snippet(p) })], () => {
            if (sh.activeId !== 'r:' + route.key) sh.activate('r:' + route.key);
            ed.scrollTop = g._el.offsetTop;
            g._el.classList.remove('flash'); void g._el.offsetWidth; g._el.classList.add('flash');
          });
        }));
      };
    }
    function viewSearch(body) {
      const recent = ls.get('queries', []);
      body.replaceChildren(...[
        sinput('Search', doSearch),
        ...recent.map((q) => row(1, [icon('search', 14), h('span', { class: 'nm', text: q })], () => doSearch(q))),
        recent.length ? null : h('div', { class: 'snote', text: 'Type a query and press Enter. Results open as a file under src/queries.' }),
      ].filter(Boolean));
    }
    function viewScm(body) {
      const changes = h('div');
      body.replaceChildren(
        sinput('Message (Ctrl+Enter to commit on "main")', () => log('nothing to commit, working tree clean')),
        h('div', { class: 'sbtn', onclick: () => reload() }, 'Sync Changes'),
        changes);
      return () => changes.replaceChildren(
        h('div', { class: 'sec-h' }, icon('chevD', 14), `Changes`),
        fileRow(1, 'activity.log', () => openRoute('/activity'), false),
        h('div', { class: 'snote', text: `${store.seen.size} entries synced in ${fileOf(route)} this session.` }));
    }
    function viewDebug(body) {
      body.replaceChildren(
        h('div', { class: 'sbtn', style: 'margin-top:8px', onclick: () => reload() }, 'Run and Debug'),
        h('div', { class: 'snote', text: 'Re-runs the current file from scratch (drops the workspace cache and fetches again).' }));
    }
    function viewExt(body) {
      const list = h('div');
      body.replaceChildren(sinput('Search Extensions in Marketplace', (v) => openRoute('/@' + v.replace(/^@/, ''))), ...section('Installed', list, true));
      return () => list.replaceChildren(...authors().map((u) =>
        row(1, [h('span', { class: 'avatar', style: `background:hsl(${hue(u.username)} 45% 42%)`, text: u.username[0] }), h('span', { class: 'nm', text: u.username }), h('span', { class: 'dim', text: (u.name || '') + (u.verified ? ' ✓' : '') })], () => openRoute('/@' + u.username))));
    }

    // =====================================================================
    // settings, commands, keys
    // =====================================================================
    function setLang(id) { P.lang = id; ls.set('lang', id); rebuild(); setTail(); sh.refresh(); sh.renderSide(); }
    function setImg(mode) { P.img = mode; ls.set('img', mode); hideHover(); rebuild(); sh.renderStatus(); }
    function cycleImg() { setImg(IMG_MODES[(IMG_MODES.indexOf(P.img) + 1) % IMG_MODES.length]); }
    function cycleLang() { const d = T.render.dialects; setLang(d[(d.indexOf(P.lang) + 1) % d.length]); }
    function reload() { ss.del(CACHE_KEY); store.groups = []; saveTabs(); if (MOCK) { log('reload (mock)'); return; } location.reload(); }

    function execCommand(cmd, arg) {
      if (cmd === 'feed' || cmd === 'home') openRoute('/');
      else if (['following', 'liked', 'saved', 'activity'].includes(cmd)) openRoute('/' + cmd);
      else if (cmd === 'open' && arg) openRoute(arg.startsWith('@') ? '/' + arg : arg.replace(/^https?:\/\/[^/]+/, ''));
      else if ((cmd === 'search' || cmd === 'grep') && arg) doSearch(arg);
      else if (cmd === 'img' && IMG_MODES.includes(arg)) { setImg(arg); sh.print(['d', `media preview: ${arg}`]); }
      else if (cmd === 'lang' && T.render.dialects.includes(arg)) setLang(arg);
      else if (cmd === 'reload') reload();
      else if (cmd === 'peek') sh.togglePeek();
      else return false;
      return true;
    }

    const COMMANDS = [
      ...FEEDS.map(([key, base]) => [`Go to File: feeds/${base}`, () => openRoute(key)]),
      ['Go to File: activity.log', () => openRoute('/activity')],
      ['View: Cycle Media Preview (hover / inline / off)', cycleImg, 'Alt+I'],
      ['Change Language Mode', cycleLang],
      ['Go: Next Entry', () => stepPost(1), 'Alt+Down'],
      ['Go: Previous Entry', () => stepPost(-1), 'Alt+Up'],
      ['Developer: Reload Window (refetch)', () => reload()],
    ];

    function quickItems(v) {
      if (v.startsWith('@')) {
        const q = v.slice(1).trim().toLowerCase();
        const items = authors().filter((u) => u.username.toLowerCase().includes(q)).slice(0, 30).map((u) => [`${u.username}.${P.lang}`, () => openRoute('/@' + u.username), u.name || 'src\\users']);
        if (q && !items.some((i) => i[0] === `${q}.${P.lang}`)) items.unshift([`${q}.${P.lang}`, () => openRoute('/@' + q), 'src\\users']);
        return items;
      }
      const q = v.trim().toLowerCase();
      const files = [
        ...FEEDS.map(([key, b]) => [`${b}.${P.lang}`, () => openRoute(key), 'src\\feeds']),
        ...sh.tabs.filter((t) => isRoute(t) && t.r.type !== 'feed').map((t) => [fileOf(t.r), () => sh.activate(t.id), 'src\\' + t.r.dir]),
        ...sh.decoyFiles(),
      ];
      const items = files.filter((f) => f[0].toLowerCase().includes(q));
      if (q) items.push([`Search for "${v.trim()}"`, () => doSearch(v.trim()), 'src\\queries']);
      return items;
    }

    function siteShortcut(e, k, mod) {
      if (e.altKey && k === 'i') { cycleImg(); return true; }
      if (e.altKey && (k === 'arrowdown' || k === 'arrowup')) { stepPost(k === 'arrowdown' ? 1 : -1); return true; }
      if (k === 'escape') hideHover();
      const t = sh.activeTab();
      if (t && t.kind === 'view' && !mod && (k === 'arrowleft' || k === 'arrowright')) { openMedia(t.post, t.idx + (k === 'arrowleft' ? -1 : 1)); return true; }
      return false;
    }

    // =====================================================================
    // go
    // =====================================================================
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.__tvsc !== 'hook' || e.data.type !== 'data') return;
      ingest(e.data);
    });

    sh.setIndent(dialect().unit);
    renderHead();
    setTail();
    sh.start();
    restoreCache();
    saveTabs();
    log(`opened ${['src', route.dir, fileOf(route)].filter(Boolean).join('/')}`);
    window.postMessage({ __tvsc: 'ui', type: 'ready' }, ORIGIN);
    ed.focus({ preventScroll: true });
    T.debug = { store, route, tabs: () => sh.tabs, ingest };
  };

  if (document.documentElement) boot();
  else {
    const mo = new MutationObserver(() => { if (document.documentElement) { mo.disconnect(); boot(); } });
    mo.observe(document, { childList: true });
  }
})();
