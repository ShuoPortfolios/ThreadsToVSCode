// PTT (term.ptt.cc) adapter for the workbench shell.
//
// The site is one stateful terminal session: there are no URLs, only a screen. This file
// follows that screen. Every update is parsed (ptt/parse.js); an article list becomes a
// board file, an article becomes a post file (ptt/render.js), and the editor tab follows
// whatever the session is showing. Anything the parsers do not recognise (login, menus,
// prompts, the post editor) falls back to the mirrored terminal in the panel.
//
// The keyboard stays with the session while a followed tab is active, so the usual keys
// work. Things started from the editor (clicking an entry, scrolling into a part that is
// not loaded, switching tabs) go through one navigation loop that sends a key, waits for
// the screen to settle, looks at where the session actually is, and plans the next key.
//
// The session never pushes anything: an article or a list only changes when it is drawn
// again. "Fetching" therefore re-enters the article (or pages the list) while the reader is
// idle, and what arrived since is marked the way an editor marks uncommitted lines.
(() => {
  'use strict';
  if (window.top !== window) return;
  const T = globalThis.TVSC;
  if (!T || T.booted) return;
  T.booted = true;

  const README = (name) => `# ${name}

Session gateway: keeps long-lived upstream sessions open and maps them onto local files.

## Layout

- \`src/boards\` - one file per board, one call per entry
- \`src/posts\` - one file per entry that has been opened
- \`src/lib\` - HTTP client

## Keybindings

| Key | Action |
| --- | --- |
| \`Ctrl+P\` | Go to file - type a board name to open it |
| \`Ctrl+Shift+P\` / \`F1\` | Command palette |
| \`Ctrl+Backtick\` | Show / hide the terminal panel |
| \`Esc\` \`Esc\` | Hide the terminal and jump to \`client.ts\` |
| \`Ctrl+B\`, \`Ctrl+J\` | Toggle side bar / panel |
| \`Alt+Shift+T\` | Toggle the upstream page |

## Editor

- In a board file the session's own keys apply: arrows move the current line, \`Enter\` / \`Right\` opens it, \`Left\` goes back.
- Click a line to move there, click its \`id\` or \`title\` to open it.
- In a post file \`Up\` / \`Down\` / \`PageUp\` / \`PageDown\` / \`Space\` / \`Home\` / \`End\` scroll; \`Left\` goes back. Parts that are not loaded yet load as you scroll to them.
- The \`boards\` folder lists the starred boards; \`Explorer: Refresh Boards\` reads them again.
- Search looks in the titles of the board in front. \`@name\` searches by author, \`>30\` by score.
- Click the language mode in the status bar to switch between TypeScript and Python.

## Terminal

- Screens that have no file view (sign-in, menus, prompts, composing) open the terminal panel on their own.
- While the panel is open every key goes to the session. \`Ctrl+C\` copies when text is selected.
- Command palette: \`Terminal: Redraw\`, \`Terminal: Reconnect\`, \`View: Toggle Maximized Panel\`.
`;

  const boot = () => {
    const { h, ls, icon } = T;
    const PP = T.pttParse, R = T.pttRender;
    const ORIGIN = location.protocol === 'file:' ? '*' : location.origin;
    const PROJECT = ls.get('project', 'session-gateway');
    const CONN = ['connecting', 'online', 'offline'];
    const K = { up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', home: '\x1b[1~', end: '\x1b[4~' , pgup: '\x1b[5~', pgdn: '\x1b[6~' };
    const LH = 19;          // editor line height
    const PAGE = 22;        // article lines the session moves per page (a conservative guess)
    const IMG_MODES = ['hover', 'off'];
    const P = { lang: ls.get('lang', 'ts'), img: ls.get('img', 'hover') === 'off' ? 'off' : 'hover' };
    let D = R.dialect(P.lang);
    const scr = { conn: null, page: null, updates: 0, rows: [], cur: [0, 0] };
    const EMPTY = PP.row([]);
    const term = T.pttTerm();

    const post = (msg) => window.postMessage(Object.assign({ __tvsc: 'ui' }, msg), ORIGIN);
    const hash = (s) => { let x = 2166136261; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); return (x >>> 0).toString(36).padStart(6, '0').slice(0, 6); };

    // =====================================================================
    // models: what has been seen of each board and each article
    // =====================================================================
    const boards = new Map();   // name -> board
    const threads = new Map();  // id -> thread
    const bySig = new Map();    // board|signature -> thread
    let live = { kind: 'other' }; // what the session shows: { kind: 'list' | 'reading' | 'watch' | 'other', model, list | rd }
    let listGen = 0;            // counts list screens, to tell "same article" from "came back and opened another"
    let lastList = null;        // { list, board, find, entry }: where the list cursor was last (list: model name)
    let curThread = null;       // thread of the last article screen
    let shown = null;           // model whose lines are in the editor
    let started = false;        // the first screen has been looked at

    const base = (kind, props) => Object.assign({ kind, root: h('div', { class: 'pttdoc' }), els: new Map(), Ls: new Map(), gaps: [], stuck: new Set(), scroll: null, headSig: null, head: [], marks: new Map(), fetchedAt: 0 }, props);
    const boardOf = (name) => {
      let b = boards.get(name);
      if (!b) boards.set(name, (b = base('board', { id: 'b:' + name, name, desc: '', online: '', entries: new Map(), nums: [], pins: [], cursorKey: null, screen: [] })));
      return b;
    };
    // A search result is a list of its own with its own numbering: board "Stock?title:abc".
    // { board, type: 'title' | 'by' | 'score' | '', q }; type '' is a search made by other means.
    const findName = (f) => `${f.board}?${f.type}:${f.q}`;
    const findFile = (f) => `${f.board}-${{ title: '', by: 'by-', score: 'score-' }[f.type] || ''}${f.q.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 24) || 'related'}`;
    const findDesc = (f) => ({ title: `title ~ "${f.q}"`, by: `by = "${f.q}"`, score: `score >= ${f.q}` }[f.type] || 'related entries');
    function findModel(f) {
      const m = boardOf(findName(f));
      if (!m.find) { m.find = f; m.file = findFile(f); }
      return m;
    }
    let pendingFind = null;     // the search that is being typed or sent
    let curFind = null;         // the search whose result is on screen
    const newThread = (id, board, entry, found) => {
      const name = found ? 'post-' + hash(id) : entry ? (entry.no != null ? String(entry.no) : 'pinned-' + hash(entry.key)) : 'post-' + hash(id);
      const t = base('thread', { id, board, name, entry, header: null, sig: null, lines: new Map(), nums: [], first: 1, vp: null, end: false, total: 0, seenTotal: 0, newFrom: null, noLive: false, noPush: false, suspect: null, src: null, watched: null });
      threads.set(id, t);
      return t;
    };
    const resetThread = (t) => { t.lines.clear(); t.nums = []; t.header = null; t.sig = null; t.end = false; t.total = 0; t.first = 1; t.stuck.clear(); t.scroll = null; t.seenTotal = 0; t.newFrom = null; t.suspect = null; };
    const allModels = () => [...boards.values(), ...threads.values()];
    const fileOf = (m) => `${m.file || m.name}.${D.id}`;
    const pathOf = (m) => (m.kind === 'board' ? ['src', m.find ? 'search' : 'boards', fileOf(m)] : ['src', 'posts', m.board, fileOf(m)]);
    const titleOf = (m) => (m.kind === 'board' ? m.desc : (m.header && m.header.title) || (m.entry && m.entry.title) || '');

    // Where the session can enter an article: the list it was entered from last, else its board.
    const home = (t) => t.src || (t.entry ? { list: t.board, entry: t.entry } : null);

    // ---------- ingest: list ----------
    function ingestList(li) {
      let b;
      if (li.select) {
        if (pendingFind) {
          // a search that has just run: what an earlier run of it found may be numbered differently now
          curFind = pendingFind.board === li.board ? pendingFind : { board: li.board, type: '', q: '' };
          pendingFind = null;
          b = findModel(curFind);
          b.entries.clear(); b.nums = []; b.Ls.clear(); b.marks.clear(); b.stuck.clear(); b.cursorKey = null;
        } else {
          if (!curFind || curFind.board !== li.board) curFind = { board: li.board, type: '', q: '' };
          b = findModel(curFind);
        }
      } else {
        curFind = null;
        if (!nav) pendingFind = null;
        b = boardOf(li.board);
      }
      b.desc = b.find ? findDesc(b.find) : li.desc; b.online = b.find ? '' : li.online;
      let added = false;
      const pins = [];
      const newest = b.nums.length ? b.nums[b.nums.length - 1] : 0; // highest number known before this screen
      for (const e of li.entries) {
        const sig = [e.no, e.author, e.date, e.title, e.mark, e.score, e.deleted].join('\u0001');
        const old = b.entries.get(e.key);
        if (!old && e.no != null) { added = true; if (newest && !b.find && e.no > newest) b.marks.set(e.key, 'added'); }
        else if (old && !b.find && !e.deleted && old.score !== e.score && !b.marks.has(e.key)) b.marks.set(e.key, 'mod');
        if (!old || old.sig !== sig) b.entries.set(e.key, { key: e.key, no: e.no, pinned: e.pinned, author: e.author, date: e.date, title: e.title, mark: e.mark, score: e.score, deleted: e.deleted, sig });
        if (e.pinned) pins.push(e.key);
      }
      if (added) b.nums = [...b.entries.values()].filter((e) => e.no != null).map((e) => e.no).sort((x, y) => x - y);
      if (pins.length) b.pins = pins;
      const cur = li.entries.find((e) => e.cursor);
      b.cursorMoved = (cur ? cur.key : null) !== b.cursorKey;
      b.cursorKey = cur ? cur.key : null;
      b.screen = li.entries;
      listGen++;
      lastList = { list: b.name, board: li.board, find: b.find, entry: cur ? b.entries.get(cur.key) : null };
      render(b);
      return b;
    }

    // ---------- ingest: article ----------
    // The entry in a board whose row matches an article header (used when an article is
    // reached without passing its list row, e.g. the session's next/previous keys).
    const matchEntry = (board, hd) => {
      const b = hd && boards.get(board);
      if (!b) return null;
      const norm = (s) => s.replace(/^(Re|Fw):\s*/i, '').replace(/…$/, '').trim();
      const isRe = (s) => /^Re:/i.test(s);
      const c = [...b.entries.values()].filter((e) => !e.deleted && e.author === hd.author && isRe(e.title) === isRe(hd.title) && norm(hd.title).startsWith(norm(e.title)));
      return c.length === 1 ? c[0] : null;
    };
    function threadFor(sig, rd, src) {
      const board = (src && src.board) || (rd.header && rd.header.board) || (lastList && lastList.board) || 'misc';
      let t = null;
      if (src && src.entry && src.find) {
        // The number is only a position in the result. An article that was already opened from
        // its board is recognised by its header.
        const e = src.entry;
        const id = `t:${board}/~${hash([e.author, e.date, e.title].join('|'))}`;
        t = (sig && bySig.get(board + '|' + sig)) || threads.get(id);
        if (t && sig && t.sig && t.sig !== sig) { bySig.delete(board + '|' + t.sig); resetThread(t); }
        if (!t) t = newThread(id, board, Object.assign({}, e, { no: null, key: '' }), true);
        t.src = { list: src.list, entry: e };
      } else if (src && src.entry) {
        const id = `t:${board}/${src.entry.key}`;
        t = threads.get(id);
        // list numbers shift when entries are removed: the number may now be another article
        if (t && sig && t.sig && t.sig !== sig) { bySig.delete(board + '|' + t.sig); resetThread(t); }
        if (!t) t = newThread(id, board, src.entry);
        t.entry = src.entry;
        t.src = { list: src.list, entry: src.entry };
      } else if (sig) {
        t = bySig.get(board + '|' + sig);
        if (!t) {
          const e = matchEntry(board, rd.header);
          const via = e && threads.get(`t:${board}/${e.key}`);
          if (e && !(via && via.sig && via.sig !== sig)) t = via || newThread(`t:${board}/${e.key}`, board, e);
          else { const id = `t:${board}/~${hash(sig)}`; t = threads.get(id) || newThread(id, board, null); }
        }
      } else {
        const id = `t:${board}/~detached`;
        t = threads.get(id) || newThread(id, board, null);
      }
      if (sig && !t.sig) { t.sig = sig; bySig.set(board + '|' + sig, t); }
      return t;
    }
    function ingestReading(rd) {
      const st = rd.status;
      const sig = st.from !== 1 ? null
        : rd.header ? [rd.header.author, rd.header.title, rd.header.time].join('|')
          : rd.lines.length ? 'L:' + (rd.lines[0].raw || rd.lines[0].text) : null;
      const same = curThread && curThread.gen === listGen; // no list screen since the last article screen
      let t = same ? curThread : null;
      // Another article where this one was expected: the session moved on by itself, the list
      // number now belongs to something else, or the screen is only half drawn. The last one
      // looks the same and is the costly one to believe (cached lines are dropped), so look twice.
      const expected = t || (lastList && lastList.entry && !lastList.find && threads.get(`t:${lastList.board}/${lastList.entry.key}`)) || null;
      if (expected && sig && expected.sig && expected.sig !== sig && doubt !== sig) { doubt = sig; unsure = true; lookAgain(); return expected; }
      doubt = null;
      if (t && sig && t.sig && t.sig !== sig) t = threadFor(sig, rd, null); // moved to another article directly
      else if (!t) t = threadFor(sig, rd, lastList);
      if (!same) t.noLive = false; // entered again: a fetch that failed earlier may work now
      t.gen = listGen;
      curThread = t;

      // A line that no longer matches what was read at the same number means the article was
      // edited and everything after the edit moved, so only what is on screen can be trusted.
      // (Lines read on the first page are left out: their numbers are derived, not read.)
      const sigOf = (ln) => ln.type + '\u0001' + (ln.raw || ln.text);
      const p1 = st.from === 1;
      let grew = false;
      if (!p1 && rd.lines.some((ln) => { const o = t.lines.get(ln.n); return !!o && !o.p1 && !o.live && o.sig !== sigOf(ln); })) {
        const at = `${st.from}-${st.to}`;
        if (t.suspect !== at) { // possibly a half-drawn screen: look once more before believing it
          t.suspect = at; t.vp = st; unsure = true;
          lookAgain();
          return t;
        }
        t.lines.clear(); t.nums = []; t.end = false; t.total = 0; t.seenTotal = 0; t.newFrom = null; t.stuck.clear();
        grew = true;
      }
      t.suspect = null;

      if (rd.header) t.header = rd.header;
      if (rd.first != null) t.first = rd.first;
      t.watched = null;
      // Lines from live mode carry a number counted here. If one turns out wrong, none of them can
      // be trusted; they are read again when they come into view.
      const guess = rd.lines.some((ln) => { const o = t.lines.get(ln.n); return !!o && o.live && o.sig !== sigOf(ln); });
      for (const [k, o] of t.lines) if ((guess && o.live) || (st.pct === 100 && k > st.to)) { t.lines.delete(k); grew = true; }
      const seen = t.seenTotal; // lines past this arrived after the reader last saw the end
      for (const ln of rd.lines) {
        const s = sigOf(ln);
        const old = t.lines.get(ln.n);
        if (!old) grew = true;
        if (seen && ln.n > seen && t.newFrom == null) t.newFrom = seen + 1;
        if (!old || old.sig !== s) { ln.sig = s; ln.p1 = p1; t.lines.set(ln.n, ln); }
        else { if (!p1) old.p1 = false; old.live = false; }
      }
      if (grew) t.nums = [...t.lines.keys()].sort((a, b) => a - b);
      t.vp = st;
      const longer = st.pct === 100 && st.to > t.total;
      if (st.pct === 100) { t.end = true; t.total = st.to; t.seenTotal = st.to; t.fetchedAt = Date.now(); }
      else if (t.end && st.to > t.total) t.end = false;
      // someone watching the end of the file keeps watching it
      const stick = longer && tailInView(t);
      render(t);
      if (stick) scrollTail(t);
      return t;
    }
    // Live mode: the session pushes new comments by itself. They go to the end of the article the
    // reader was on; returns null when it is not known where that end is.
    let lost = false;           // the live screen moved on further than can be followed
    function ingestWatch(w) {
      const t = curThread && curThread.gen === listGen ? curThread : null;
      if (!t || !t.end) return null;
      let add;
      if (t.watched) {
        add = PP.appended(t.watched, w.texts);
        // the last row may have been caught half drawn
        if (!add && t.watched.length > 1 && (add = PP.appended(t.watched.slice(0, -1), w.texts))) add = add.slice(1);
      } else add = w.banner >= 0 ? w.texts.slice(w.banner + 1) : null;
      t.watched = w.texts;
      lost = !add;
      if (!add || !add.length) return t;
      const stick = tailInView(t);
      let any = false;
      for (const text of add) {
        const ln = PP.line(text);
        // messages from other users are printed in the same stream; they are not part of the article
        if (ln.type !== 'push' && ln.type !== 'sys') { if (text.trim()) sh.log('message: ' + text.trim()); continue; }
        ln.n = ++t.total; ln.live = true; ln.sig = ln.type + '\u0001' + (ln.raw || ln.text);
        t.lines.set(ln.n, ln); t.nums.push(ln.n);
        if (t.newFrom == null) t.newFrom = ln.n;
        any = true;
      }
      if (!any) return t;
      t.seenTotal = t.total;
      render(t);
      if (stick) scrollTail(t);
      return t;
    }
    // A screen that contradicts what is known is read once more before it is believed. While
    // it is still changing, the parse that follows the change does that.
    let recheck = 0, doubt = null, unsure = false;
    function lookAgain() { clearTimeout(recheck); recheck = setTimeout(() => { if (!followTimer) follow(); }, 250); }

    // =====================================================================
    // rendering: model -> keyed lines -> DOM (only what changed is touched)
    // =====================================================================
    // Line objects are cached by key + signature so an unchanged line keeps its identity
    // (and its element) across renders.
    const cached = (m, key, sig, make) => {
      const c = m.Ls.get(key);
      if (c && c.sig === sig) return c.L;
      const L = make();
      m.Ls.set(key, { sig, L });
      return L;
    };
    function boardItems(b) {
      const items = [];
      const add = (key, sig, make) => items.push({ key, L: cached(b, key, sig, make) });
      const hs = `${b.desc}|${b.online}`;
      if (b.headSig !== hs) { b.headSig = hs; b.head = R.boardHead(b, D); }
      b.head.forEach((L, i) => items.push({ key: 'h' + i, L }));
      let prev = 0;
      for (const n of b.nums) {
        if (n > prev + 1) { const a = prev + 1, z = n - 1; add(`g${a}-${z}`, '', () => R.boardGap(a, z, D)); }
        const e = b.entries.get('#' + n);
        add(e.key, e.sig, () => R.entry(e, D));
        prev = n;
      }
      for (const key of b.pins) { const e = b.entries.get(key); if (e) add(key, e.sig, () => R.entry(e, D)); }
      return items;
    }
    function threadItems(t) {
      const items = [];
      const add = (key, sig, make) => items.push({ key, L: cached(t, key, sig, make) });
      const hs = JSON.stringify([t.header, t.entry && t.entry.sig]);
      if (t.headSig !== hs) { t.headSig = hs; t.head = R.threadHead(t, D); }
      t.head.forEach((L, i) => items.push({ key: 'h' + i, L }));
      const nums = t.nums, get = (n) => t.lines.get(n);
      const line = (n) => { const ln = get(n); add('l' + n, ln.sig, () => R.line(ln, D)); };
      const blank = (n) => add('l' + n, 'blank', () => R.blank());
      let prev = t.first - 1;
      let i = 0;
      while (i < nums.length && nums[i] < t.first) i++;
      while (i < nums.length) {
        const n = nums[i];
        if (n > prev + 1) { const a = prev + 1, z = n - 1; add(`g${a}-${z}`, '', () => R.gap(a, z, D)); }
        if (get(n).type !== 'body') { line(n); prev = n; i++; continue; }
        // a run of consecutive body lines becomes one multi-line string; blank lines at
        // its edges stay outside
        let j = i;
        while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1 && get(nums[j + 1]).type === 'body') j++;
        let a = i, z = j;
        while (a <= z && !get(nums[a]).text.trim()) blank(nums[a++]);
        const after = [];
        while (z >= a && !get(nums[z]).text.trim()) after.unshift(nums[z--]);
        if (a <= z) {
          add('o' + nums[a], '', () => R.bodyOpen(D));
          for (let x = a; x <= z; x++) line(nums[x]);
          add('c' + nums[z], '', () => R.bodyClose(D));
        }
        after.forEach(blank);
        prev = nums[j];
        i = j + 1;
      }
      if (!t.end) { const a = prev + 1; add(`g${a}-`, '', () => R.gap(a, null, D)); }
      else add('eof', String(t.total), () => R.note(`EOF · ${t.total} lines`, D));
      return items;
    }
    function reconcile(m, items) {
      const box = m.root, index = m.els;
      const want = new Map(items.map((it) => [it.key, it.L]));
      const drop = (el) => { if (index.get(el._k) === el) index.delete(el._k); el.remove(); };
      let ref = box.firstChild;
      for (const it of items) {
        while (ref && want.get(ref._k) !== ref._L) { const nx = ref.nextSibling; drop(ref); ref = nx; }
        let el = index.get(it.key);
        if (!el || el._L !== it.L) {
          el = sh.lineEl(it.L);
          el._k = it.key; el._L = it.L;
          index.set(it.key, el);
        }
        if (el === ref) ref = ref.nextSibling;
        else box.insertBefore(el, ref);
      }
      while (ref) { const nx = ref.nextSibling; drop(ref); ref = nx; }
      for (const key of m.Ls.keys()) if (!want.has(key)) m.Ls.delete(key);
      m.gaps = items.filter((it) => it.key[0] === 'g').map((it) => index.get(it.key));
    }
    // Index of the first line at or below the top of the editor viewport.
    const firstVisible = (m) => {
      const kids = m.root.children, top = sh.ed.getBoundingClientRect().top;
      let lo = 0, hi = kids.length - 1, ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (kids[mid].getBoundingClientRect().bottom > top + 1) { ans = mid; hi = mid - 1; } else lo = mid + 1;
      }
      return ans;
    };
    // Lines get inserted above the reader (earlier entries, a filled gap): keep what they
    // are looking at where it is. The line to hold still is the first content line in view,
    // or, while a gap is being filled from its lower end, the line right under that gap.
    function keepPlace(m, fn) {
      if (shown !== m || sh.ed.hidden) { fn(); return; }
      const kids = m.root.children, top = sh.ed.getBoundingClientRect().top;
      const tg = nav && nav.target;
      let a = tg && tg.kind === 'lines' && tg.up && tg.id === m.id ? m.els.get('l' + (tg.under)) : null;
      if (a && !a.isConnected) a = null;
      const from = a ? -1 : firstVisible(m);
      for (let i = from; !a && i >= 0 && i < kids.length; i++) if (kids[i]._k[0] !== 'g' && kids[i]._k[0] !== 'h') a = kids[i];
      if (!a && from >= 0) a = kids[from];
      const off = a ? a.getBoundingClientRect().top - top : 0;
      fn();
      if (a && a.isConnected) {
        const d = a.getBoundingClientRect().top - top - off;
        if (Math.abs(d) > 0.5) sh.ed.scrollTop += d;
      }
    }
    function render(m) {
      const items = m.kind === 'board' ? boardItems(m) : threadItems(m);
      keepPlace(m, () => reconcile(m, items));
      applyMarks(m);
      if (shown === m) sh.buildMinimap();
    }

    // ---------- what arrived since the reader last looked ----------
    // Shown like uncommitted changes: a green bar for new lines (new entries in a board, new
    // comments in an article), a blue one for entries whose score changed.
    function applyMarks(m) {
      if (m.kind === 'board') {
        for (const [key, cls] of m.marks) { const el = m.els.get(key); if (el) el.classList.add(cls); }
      } else if (m.newFrom != null) {
        for (let i = m.nums.length - 1; i >= 0 && m.nums[i] >= m.newFrom; i--) { const el = m.els.get('l' + m.nums[i]); if (el) el.classList.add('added'); }
      }
    }
    function clearMarks(m, key) {
      if (key != null) { if (!m.marks.delete(key)) return; const el = m.els.get(key); if (el) el.classList.remove('added', 'mod'); return; }
      m.marks.clear();
      if (m.kind === 'thread') m.newFrom = null;
      for (const el of m.root.querySelectorAll('.added, .mod')) el.classList.remove('added', 'mod');
    }
    const countOf = (m, cls) => { let n = 0; for (const c of m.marks.values()) if (c === cls) n++; return n; };
    const addedIn = (m) => (m.kind === 'board' ? countOf(m, 'added') : m.newFrom != null ? Math.max(0, m.total - m.newFrom + 1) : 0);
    const scmBadge = h('span', { class: 'badge', hidden: true });
    let incoming = 0;
    function updateBadge() {
      const n = allModels().reduce((a, m) => a + addedIn(m), 0);
      if (n === incoming) return;
      if (n > incoming) lastNews = Date.now();
      incoming = n;
      scmBadge.hidden = !n;
      scmBadge.textContent = n > 99 ? '99+' : String(n);
      renderStatusSoon();
    }
    function commit() {
      for (const m of allModels()) clearMarks(m);
      updateBadge();
      sh.refreshSide();
      sh.log('nothing to commit, working tree clean');
    }

    // =====================================================================
    // shell
    // =====================================================================
    const pageInput = () => document.getElementById('t'); // the page's hidden input: the real keyboard / IME target
    const termFocused = () => { const t = pageInput(); return !!t && document.activeElement === t; };
    const activeModel = () => { const t = sh.activeTab(); return t && t.kind === 'main' ? t.model : null; };
    // The active tab shows what the session shows.
    const synced = () => live.kind !== 'other' && activeModel() === live.model;
    let termTimer = 0;        // pending auto-show of the terminal
    let termPending = false;
    let autoTerm = false;     // the terminal panel was opened by us, so we may close it again
    let hush = false;         // panic key: do not bring anything back until the user does
    let lastModel = null;     // the model that was live before the current unrecognised screen
    // Keys typed right after a prompt opens must not be lost while the terminal is on its way in.
    const bridging = () => live.kind === 'other' && termPending && !!lastModel && activeModel() === lastModel;
    // A background fetch of the article in front is passing through other screens: its tab
    // keeps the keyboard, and what is typed meanwhile is delivered when the fetch is done.
    const holding = () => !!nav && !!nav.target.bg && nav.target.id != null && !!activeModel() && activeModel().id === nav.target.id;

    const note = (text) => (body) => { body.replaceChildren(h('div', { class: 'snote', text })); };
    const sh = T.createShell({
      project: PROJECT,
      appTitle: ls.get('appTitle', 'Visual Studio Code'),
      decoys: T.decoys(PROJECT, README(PROJECT)),
      quickPlaceholder: 'Search files by name (prefix > for commands)',
      panelHeight: 35 + term.height(24) + 14,
      termView: term.el,
      onTermShow: () => { hush = false; focusPage(); },
      pageKeys: () => termFocused() && (sh.termShown() || synced() || bridging() || holding()),
      pageShortcut,
      onWheel,
      shortcut: (e, k) => { if (!isModifier(k)) { touched(); if (!(nav && nav.target.bg)) cancelNav(); if (synced() && !sh.selectionText()) focusPage(); } return false; },
      views: [
        { id: 'explorer', icon: 'files', title: 'Explorer', render: viewExplorer },
        { id: 'search', icon: 'search', title: 'Search', render: viewSearch },
        { id: 'scm', icon: 'scm', title: 'Source Control', badge: scmBadge, render: viewScm },
        { id: 'debug', icon: 'debug', title: 'Run and Debug', render: viewDebug },
        { id: 'ext', icon: 'ext', title: 'Extensions', render: note('No extensions installed.') },
      ],
      runAct,
      beforeActivate: (t) => {
        if (shown && !sh.ed.hidden) shown.scroll = sh.ed.scrollTop;
        if (t.kind === 'main' && !internal) { hush = false; if (!(live.kind !== 'other' && live.model === t.model)) goTo(t.model); }
      },
      onActivate: (t) => { hideHover(); if (t.kind === 'main') showModel(t.model); focusPage(); },
      commands: () => [
        ['Terminal: Focus Terminal', showTerminal, 'Ctrl+`'],
        ['Terminal: Redraw', redraw],
        ['Terminal: Reconnect', reconnect],
        ['Go to Last Line', goTail, 'End'],
        ['Change Language Mode', cycleLang],
        [`View: ${P.img === 'off' ? 'Enable' : 'Disable'} Media Preview`, cycleImg, 'Alt+I'],
        ['Explorer: Refresh Boards', () => fetchFavs([])],
        ['Search: Find in Files', openSearch],
        ['Git: Fetch', () => fetchNow(true)],
        [`Git: ${LIVE.on ? 'Disable' : 'Enable'} Auto Fetch`, toggleLive],
        ['Git: Commit (mark everything as seen)', commit],
      ],
      quick: quickItems,
      status: () => ({
        sync: { text: `${incoming}↓ 0↑`, onclick: () => fetchNow(true), title: 'Synchronize Changes' },
        lang: { label: D.name, onclick: cycleLang },
        spaces: D.unit,
        extra: [
          { kids: [`media: ${P.img}`], onclick: cycleImg, title: 'Media preview (Alt+I)' },
          { kids: [icon('terminal', 14), CONN[scr.conn] || 'starting'], onclick: showTerminal, title: 'Terminal session' },
        ],
        bell: () => sh.showPanelTab('output'),
      }),
      guard: dismissDialogs,
      onPanic: () => { hideHover(); hush = true; cancelNav(); autoTerm = false; sh.S.lent = null; if (sh.S.panel) sh.togglePanel(false); },
      onPeek: (on) => { hideHover(); const t = pageInput(); if (on && t) t.focus({ preventScroll: true }); else focusPage(); },
    });
    const { ed } = sh;
    sh.S.panel = false; // the terminal opens by itself when a screen needs it

    const isModifier = (k) => k === 'control' || k === 'shift' || k === 'alt' || k === 'meta';
    const syncFocus = () => term.setFocused(termFocused() && sh.termShown());
    // Hand the keyboard to the session when what is on screen belongs to it.
    function focusPage() {
      const t = pageInput();
      const inner = sh.root.activeElement;
      if (t && !sh.S.peek && !(inner && inner.tagName === 'INPUT') && (sh.termShown() || synced() || bridging() || holding())) t.focus({ preventScroll: true });
      syncFocus();
    }
    function showTerminal() { hush = false; if (sh.termShown()) focusPage(); else sh.showPanelTab('terminal'); }
    function redraw() { post({ type: 'send', data: '\x0c' }); }
    function reconnect() { post({ type: 'reconnect' }); }

    // ---------- tabs ----------
    let internal = false; // a tab switch made to follow the session, not asked for by the user
    const ensureTab = (m) => {
      if (sh.tabs.some((t) => t.id === m.id)) return;
      sh.addTab({ id: m.id, kind: 'main', model: m, file: () => fileOf(m), path: () => pathOf(m) });
      const posts = sh.tabs.filter((t) => t.kind === 'main' && t.model.kind === 'thread' && t.id !== m.id && t.id !== sh.activeId);
      if (posts.length > 7) sh.tabs.splice(sh.tabs.indexOf(posts[0]), 1);
    };
    function showModel(m) {
      if (shown !== m) { shown = m; sh.doc.replaceChildren(m.root); }
      sh.setIndent(D.unit);
      if (m.scroll != null) ed.scrollTop = m.scroll;
      else if (m.kind === 'board') { ed.scrollTop = 0; revealCursor(m); }
      else ed.scrollTop = 0;
      m.scroll = ed.scrollTop;
      markCursor(m);
      sh.buildMinimap();
      checkEdges(false);
    }
    // Show the model the session is on (a no-op when its tab is already in front).
    function activateModel(m) {
      ensureTab(m);
      if (sh.activeId === m.id) { focusPage(); return; }
      internal = true;
      try { sh.activate(m.id); } finally { internal = false; }
    }
    // The user picked a file: show what is cached now, and take the session there.
    function openModel(m) { ensureTab(m); sh.activate(m.id); }
    function goTo(m) {
      if (m.kind === 'board') requestNav({ kind: 'board', board: m.name });
      else { const from = home(m); if (from) requestNav({ kind: 'entry', board: from.list, key: from.entry.key, who: from.entry, id: m.id, open: true }); }
    }

    // ---------- board cursor ----------
    const reveal = (el) => {
      const e = ed.getBoundingClientRect(), r = el.getBoundingClientRect(), pad = LH * 3;
      if (r.top < e.top + pad) ed.scrollTop += r.top - e.top - pad;
      else if (r.bottom > e.bottom - pad) ed.scrollTop += r.bottom - e.bottom + pad;
    };
    const cursorEl = (m) => (m.kind === 'board' && m.cursorKey && m.els.get(m.cursorKey)) || null;
    function markCursor(m) {
      const el = cursorEl(m);
      if (el && shown === m && !ed.hidden && el.isConnected) sh.setCurLine(el);
    }
    function revealCursor(m) {
      const el = cursorEl(m);
      if (el && shown === m && !ed.hidden && el.isConnected) reveal(el);
    }

    // =====================================================================
    // following the session
    // =====================================================================
    function follow() {
      const navWas = !!nav;
      const n = scr.rows.length;
      const rows = Array.from({ length: n }, (_, i) => scr.rows[i] || EMPTY);
      const li = scr.conn === 1 ? PP.list(rows) : null;
      const rd = li || scr.conn !== 1 ? null : PP.reading(rows);
      const w = li || rd || scr.conn !== 1 ? null : PP.watch(rows, scr.cur);
      const prev = live;
      unsure = false; lost = false;
      const had = curThread ? curThread.total : 0;
      const wt = w && ingestWatch(w);
      if (wt) {
        live = { kind: 'watch', model: wt };
        updateBadge();
        if (lost && !nav) { sh.log('live update lost track, reading the end again'); requestNav({ kind: 'refresh', id: wt.id, bg: true }); return; }
        // the clock in its last row redraws this screen every second
        if (prev.kind === 'watch' && prev.model === wt && !termPending) {
          if (wt.total !== had) sh.refreshSide();
          if (nav) navKick();
          return;
        }
      } else
if (li) live = { kind: 'list', model: ingestList(li), list: li };
      else if (rd) live = { kind: 'reading', model: ingestReading(rd), rd };
      else {
        const brds = scr.conn === 1 ? PP.boardList(rows) : null;
        live = { kind: 'other', at: brds ? 'boards' : scr.conn === 1 && PP.isMenu(rows) ? 'menu' : '', brds };
        // a search typed by hand: remember what for, the result does not say
        const sp = !nav && lastList && PP.searchPrompt(rows[n - 1].text);
        if (sp) {
          const before = sp.more && curFind ? curFind.q + ' + ' : '';
          pendingFind = { board: lastList.board, type: before ? 'title' : sp.type, q: before + sp.q, fixed: !before };
        }
      }
      const moved = !started || live.kind !== prev.kind || live.model !== prev.model;
      started = true;
      if (live.kind === 'other') {
        if (moved) termSoon();
      } else {
        if (moved && live.kind === 'list') live.model.fetchedAt = Date.now();
        // leaving an article is having seen it; opening an entry is having seen that entry
        if (moved && !(nav && nav.target.bg) && lastModel && lastModel.kind === 'thread' && lastModel !== live.model) clearMarks(lastModel);
        if (live.kind === 'reading' && live.model.entry && boards.has(live.model.board)) clearMarks(boards.get(live.model.board), live.model.entry.key);
        updateBadge();
        lastModel = live.model;
        clearTimeout(termTimer); termPending = false;
        if (autoTerm) { autoTerm = false; giveBackPanel(); }
        // while a navigation is running the tab changes once, at its end
        if (!navWas && !hush) {
          if (moved) activateModel(live.model);
          if (live.kind === 'list') { markCursor(live.model); if (live.model.cursorMoved) revealCursor(live.model); }
        }
      }
      sh.refreshSide();
      renderStatusSoon();
      // a navigation does not act on a screen that is about to be read again
      if (nav) { if (!unsure) navKick(); } else checkEdges(false);
    }
    function termSoon() {
      termPending = true;
      clearTimeout(termTimer);
      termTimer = setTimeout(() => {
        termPending = false;
        if (live.kind !== 'other' || nav || hush) return;
        if (!sh.termShown()) {
          autoTerm = true;
          // the panel may be showing something else: remember it, the terminal only borrows the place
          sh.S.lent = sh.S.panel && sh.S.ptab !== 'terminal' ? sh.S.ptab : null;
          sh.showPanelTab('terminal');
        } else focusPage();
      }, 350);
    }
    function giveBackPanel() {
      const tab = sh.S.lent;
      sh.S.lent = null;
      if (!sh.S.panel || sh.S.ptab !== 'terminal') return; // closed or moved to another tab by hand: leave it
      if (tab) sh.showPanelTab(tab); else sh.togglePanel(false);
    }

    // =====================================================================
    // navigation loop
    // =====================================================================
    // target kinds:
    //   board  { board }                    the list of a board, or the result of a search (a model name)
    //   entry  { board, key, open, id, who} put the list cursor on an entry, optionally open it
    //   search { find }                     run a search in a board
    //   favs   { path, back }               read the favourites, or the folder at `path`, and go back
    //   leave  {}                           back to the main menu
    //   listAt { board, no, back }          load the list page holding entry `no`, then put the cursor back
    //   lines  { id, line }                 load the part of an article holding `line`
    //   tail   { id }                       go to the end of an article
    //   refresh   { id }                    leave an article, enter it again and go to its end (new comments)
    //   watch     { id }                    go to the end of an article and into live mode
    //   listFetch { board }                 page the list away and back, which makes the session re-read it
    // `bg` marks the fetches: they run on their own while the reader is idle, so keys must not be lost to them.
    let nav = null;
    let navTimer = 0;
    const rowText = (i) => (scr.rows[i] || EMPTY).text;
    const stateKey = () => (live.kind === 'watch' ? 'w:' + live.model.id : live.kind === 'reading' ? `r:${live.model.id}@${live.rd.status.from}`
      : live.kind === 'list' ? `l:${live.model.name}@${scr.cur[1]}:${live.list.entries.length ? live.list.entries[0].key : ''}`
        : 'o:' + scr.cur[1] + rowText(scr.rows.length - 1) + rowText(1) + (live.brds ? rowText(3) : ''));
    const sameBoard = (a, b) => a.toLowerCase() === b.toLowerCase();

    const reads = (L) => L.kind === 'reading' || L.kind === 'watch';
    // Sends what was typed. Live mode only knows leaving and commenting: for anything else the
    // article is entered again first, and the keys follow.
    const WATCH_KEYS = /^(?:[qQxX%]|\x1b\[D)/;
    function sendKeys(keys) {
      if (live.kind === 'watch' && !WATCH_KEYS.test(keys)) requestNav({ kind: 'refresh', id: live.model.id, bg: true, keys });
      else post({ type: 'send', data: keys });
    }

    function requestNav(target) {
      if (nav) endNav(false, '', true);
      if (scr.conn !== 1) { sh.log('session is offline'); return; }
      nav = { target, steps: 0, lates: 0, sentAt: 0, lastKey: '', deferred: target.keys || '' };
      navKick(0);
    }
    function navKick(ms) { clearTimeout(navTimer); navTimer = setTimeout(() => navStep(false), ms == null ? 90 : ms); }
    function cancelNav() { if (nav) endNav(false, ''); }
    function endNav(ok, why, quiet) {
      const n = nav;
      nav = null;
      clearTimeout(navTimer); clearTimeout(n.timer);
      const tg = n.target;
      if (!ok && why) sh.log(`sync stopped: ${why}`);
      if (tg.kind === 'refresh') {
        const t = threads.get(tg.id);
        if (t && !ok && why) t.noLive = true; // do not keep trying on a timer; a manual fetch still may
        if (t && ok) t.noLive = false;
      }
      if (tg.kind === 'watch' && !ok && why) {
        const t = threads.get(tg.id);
        t.noPush = true; // new comments are fetched by entering the article again instead
        // the service being down ends on the list: go back in
        if (live.kind === 'list' && home(t) && !quiet) { const from = home(t); requestNav({ kind: 'entry', board: from.list, key: from.entry.key, who: from.entry, id: t.id, open: true, bg: true }); return; }
      }
      // a gap that a load did not change cannot be filled from here: stop retrying on scroll
      if (tg.gap) { const m = tg.id ? threads.get(tg.id) : boards.get(tg.board); if (m && m.els.has(tg.gap)) m.stuck.add(tg.gap); }
      if (tg.kind === 'search') { searching = false; if (!ok) searchNote = why || 'cancelled'; }
      if (tg.kind === 'favs' || tg.favs) favLoading = '';
      pendingFind = null;
      if (tg.kind === 'search' || tg.kind === 'favs' || tg.favs) sh.refreshSide();
      if (quiet) return;
      // settle the UI on wherever the session ended up
      if (live.kind === 'other') termSoon();
      else if (!hush) {
        activateModel(live.model);
        // after loading earlier entries the reader stays where they were scrolling
        if (live.kind === 'list') { markCursor(live.model); if (tg.kind !== 'listAt' && !tg.restoring) revealCursor(live.model); }
      }
      if (ok && tg.then) tg.then();
      // keys typed while an article was being fetched
      if (n.deferred && ok && reads(live) && live.model.id === tg.id) sendKeys(n.deferred);
      updateBadge();
      checkEdges(false);
    }
    function navStep(late) {
      const n = nav;
      if (!n) return;
      if (scr.conn !== 1) { endNav(false, 'session offline'); return; }
      if (late && ++n.lates > 3) { endNav(false, 'no response'); return; }
      n.late = late;
      const a = plan(n);
      if (a.done) { endNav(true); return; }
      if (a.fail) { endNav(false, a.fail); return; }
      const now = Date.now();
      if (a.send) {
        // the same key for the same screen is not repeated right away: its effect may still be on the way
        const key = stateKey() + '|' + a.send;
        if (key === n.lastKey && now - n.sentAt < 700) { navKick(700 - (now - n.sentAt)); return; }
        if (++n.steps > 400) { endNav(false, 'too many steps'); return; }
        n.lastKey = key; n.sentAt = now;
        post({ type: 'send', data: a.send });
      }
      clearTimeout(n.timer);
      n.timer = setTimeout(() => navStep(true), Math.max(400, n.sentAt + (n.target.patience || 2500) - now));
    }
    const sameEntry = (a, b) => !a.deleted && a.author === b.author && a.title === b.title;
    const waitOr = (n, why) => (n.late ? { fail: why } : { wait: true });

    // Puts the list cursor on an entry of the board on screen. Returns the next step, or
    // null once the session's own cursor sits on that row.
    function cursorTo(n, L, key) {
      const es = L.list.entries;
      const e = es.find((x) => x.key === key), c = es.find((x) => x.cursor);
      if (!key) return { fail: 'entry not found' };
      if (!e) {
        if (n.jumped) return waitOr(n, 'entry not found');
        n.jumped = true;
        const no = (L.model.entries.get(key) || {}).no;
        return { send: no != null ? no + '\r' : K.end };
      }
      if (!c) return waitOr(n, 'no cursor');
      if (c !== e) { const d = e.row - c.row; return { send: (d > 0 ? K.down : K.up).repeat(Math.abs(d)) }; }
      if (scr.cur[1] !== e.row) return waitOr(n, 'cursor mismatch');
      return null;
    }
    // Brings the list `name` on screen, from any list, the menu or a list of boards.
    // Returns the next step, or null once it is there.
    function toList(n, L, name, again) {
      const m = boards.get(name), f = m && m.find, board = f ? f.board : name;
      if (reads(L)) return { send: K.left };
      if (L.kind === 'other') {
        if (n.phase === 'name' && /看板名稱/.test(rowText(0) + rowText(1) + rowText(scr.rows.length - 1))) { n.phase = 'enter'; return { send: board + '\r' }; }
        if (n.phase === 'ask' && PP.searchPrompt(rowText(scr.rows.length - 1))) { n.phase = 'found'; pendingFind = f; return { send: f.q + '\r' }; }
        if (n.phase === 'found' && scr.rows.some((r) => r && /找不到/.test(r.text))) { n.none = true; return { send: ' ' }; }
        if (n.phase === 'enter' && /任意鍵/.test(rowText(scr.rows.length - 1))) return { send: ' ' };
        // a list of boards that already shows the board only moves its cursor there
        const on = n.phase === 'enter' && L.brds && L.brds.items.find((x) => x.cursor);
        if (on && on.type === 'board' && sameBoard(on.name, board) && !n.entered) { n.entered = true; return { send: K.right }; }
        if (L.at && !n.phase) { n.phase = 'name'; return { send: 's' }; }
        return waitOr(n, 'unexpected screen');
      }
      const here = L.model.find;
      if (n.phase === 'found') {
        if (L.model === m) return null;
        return n.none ? { fail: 'no results' } : waitOr(n, 'no results');
      }
      if (n.phase === 'ask') return waitOr(n, 'no search prompt');
      if (L.model === m && !again) return null;
      if (here && sameBoard(here.board, board)) return { send: K.left }; // a search in this board is left first
      if (!sameBoard(here ? here.board : L.model.name, board)) {
        if (!n.phase) { n.phase = 'name'; return { send: 's' }; }
        return n.phase === 'name' ? waitOr(n, 'no board prompt') : { fail: `board ${board} not found` };
      }
      if (!f) return null;
      if (!f.type || f.fixed === false) return { fail: 'this search cannot be repeated' };
      n.phase = 'ask';
      return { send: { title: '/', by: 'a', score: 'Z' }[f.type] };
    }
    // Reads the favourites (or one folder in them) page by page from the top.
    function planFavs(n, L) {
      const tg = n.target;
      if (L.kind !== 'other') return n.phase ? { fail: 'left the favourites' } : { send: K.left };
      if (!n.phase) {
        if (L.at === 'boards') return { send: K.left };
        if (L.at !== 'menu') return waitOr(n, 'unexpected screen');
        n.phase = 'open'; n.depth = 0;
        return { send: 'F\r' };
      }
      if (n.phase === 'open') {
        if (L.at !== 'boards') return waitOr(n, 'favourites did not open');
        n.phase = 'top'; n.got = []; n.seen = new Set(); n.page = '';
        return { send: K.home };
      }
      if (L.at !== 'boards') return waitOr(n, 'left the favourites');
      const items = L.brds.items, cur = items.find((x) => x.cursor);
      const sig = items.map((x) => x.type + x.name).join('|');
      if (n.phase === 'top') {
        // on the first page the cursor sits on the first row; numbers are article counts in one display mode
        if (items.length && !(cur === items[0] && cur.no === 1) && !n.late) return { wait: true };
        n.phase = 'read';
      }
      if (n.phase === 'enter') {
        if (sig === n.page) return waitOr(n, 'folder did not open');
        n.depth++; n.got = []; n.seen = new Set(); n.page = '';
        n.phase = 'read';
      }
      if (sig === n.page && !n.late && items.length) return { wait: true }; // the next page is on its way
      const want = tg.path[n.depth];
      if (want != null) {
        const e = items.find((x) => x.type === 'folder' && x.name === want);
        if (e) {
          if (!cur) return waitOr(n, 'no cursor');
          if (cur !== e) { const d = e.row - cur.row; n.page = ''; return { send: (d > 0 ? K.down : K.up).repeat(Math.abs(d)) }; }
          n.phase = 'enter'; n.page = sig;
          return { send: K.right };
        }
      }
      let fresh = 0;
      for (const x of items) {
        const id = x.type + ':' + x.name;
        if (x.type === 'line' || n.seen.has(id)) continue;
        n.seen.add(id); fresh++;
        n.got.push(x.type === 'folder' ? { dir: x.name, kids: null } : { name: x.name, cls: x.cls, desc: x.desc });
      }
      if (L.brds.full && fresh && sig !== n.page) { n.page = sig; return { send: K.pgdn }; }
      if (want != null) return { fail: `folder ${want} not found` };
      saveFavs(tg.path, n.got);
      n.target = Object.assign({ favs: true }, tg.back);
      n.phase = ''; n.jumped = n.opened = n.entered = n.none = false;
      return plan(n);
    }
    // Leaves an article (or its live mode) and enters it again. Null once that is done.
    function reenter(n, L, t) {
      if (reads(L)) {
        if (L.model !== t) return { fail: 'another file is open' };
        if (!n.phase) { n.phase = 'list'; return { send: K.left }; }
        if (n.phase === 'list') return waitOr(n, 'could not leave the file');
        return null;
      }
      if (!n.phase) return { fail: 'not in the file' };
      const from = home(t);
      if (!from || L.model.name !== from.list) return { fail: 'board changed' };
      if (n.phase === 'open') return waitOr(n, 'entry did not open');
      // back on the list: the cursor may no longer be on this entry (new entries move pinned rows)
      const step = cursorTo(n, L, from.entry.key);
      if (step) return step;
      const e = L.list.entries.find((x) => x.key === from.entry.key);
      // numbers shift when a board is cleaned up: this number may now be someone else's article
      if (!sameEntry(e, from.entry)) return { fail: 'entry changed' };
      n.phase = 'open';
      return { send: K.right };
    }
    function plan(n) {
      const tg = n.target, L = live;
      if (tg.kind === 'watch' && L.kind === 'other' && n.phase && scr.rows.some((r) => r && /實況服務/.test(r.text))) return { send: ' ' };
      if (tg.kind === 'favs') return planFavs(n, L);
      if (tg.kind === 'leave') return L.at === 'menu' ? { done: true } : L.kind !== 'other' || L.at ? { send: K.left } : waitOr(n, 'unexpected screen');
      if (tg.kind === 'search') {
        const step = toList(n, L, findName(tg.find), n.phase !== 'found');
        return step || { done: true };
      }
      if (L.kind === 'other' && tg.kind !== 'board' && tg.kind !== 'entry') return waitOr(n, 'unexpected screen');
      switch (tg.kind) {
        case 'board':
        case 'entry': {
          if (reads(L)) {
            if (tg.kind === 'entry' && tg.open && (L.model.id === tg.id || n.opened)) return { done: true };
            return { send: K.left };
          }
          const way = toList(n, L, tg.board);
          if (way) return way;
          if (tg.kind === 'board') return { done: true };
          if (n.opened) return waitOr(n, 'entry did not open');
          // a search that was run again may have numbered its entries differently
          if (tg.who && L.model.find) {
            const e = L.list.entries.concat([...L.model.entries.values()]).find((x) => sameEntry(x, tg.who));
            if (!e) return waitOr(n, 'entry not found');
            tg.key = e.key;
          }
          const step = cursorTo(n, L, tg.key);
          if (step) return step;
          if (tg.who && tg.open && !sameEntry(L.list.entries.find((x) => x.key === tg.key), tg.who)) return { fail: 'entry changed' };
          if (!tg.open) return { done: true };
          n.opened = true;
          return { send: K.right };
        }
        case 'refresh': {
          const step = reenter(n, L, threads.get(tg.id));
          if (step) return step;
          return L.rd.status.pct === 100 ? { done: true } : { send: K.end }; // entered again: the end has what is new
        }
        case 'watch': {
          if (L.kind === 'list') return { fail: 'live mode is not available' };
          if (L.model.id !== tg.id) return { fail: 'another file is open' };
          if (L.kind === 'watch') return { done: true };
          if (n.phase) return waitOr(n, 'no live mode');
          if (L.rd.status.pct !== 100) return { send: K.end };
          n.phase = 'sent';
          return { send: 'v' };
        }
        case 'listFetch': {
          if (L.kind !== 'list' || L.model.name !== tg.board) return { done: true };
          if (!n.phase) { n.phase = 'sent'; return { send: K.pgup + K.end }; }
          return n.late || Date.now() - n.sentAt > 350 ? { done: true } : { wait: true };
        }
        case 'listAt': {
          if (L.kind !== 'list' || L.model.name !== tg.board) return { fail: 'left the list' };
          if (!n.jumped) {
            if (L.model.entries.has('#' + tg.no)) return { done: true };
            n.jumped = true;
            return { send: tg.no + '\r' };
          }
          if (!L.model.entries.has('#' + tg.no)) return waitOr(n, 'entries did not load');
          // loaded: put the cursor back where it was
          if (!tg.back || !L.model.entries.has(tg.back)) return { done: true };
          n.target = { kind: 'entry', board: tg.board, key: tg.back, open: false, gap: tg.gap, restoring: true };
          n.jumped = false;
          return plan(n);
        }
        case 'lines': {
          // live mode cannot page: enter the article again first
          if (L.kind === 'watch' || n.phase) { const step = reenter(n, L, threads.get(tg.id)); if (step) return step; }
          if (L.kind !== 'reading' || L.model.id !== tg.id) return { fail: 'left the file' };
          const t = L.model, vp = L.rd.status, x = tg.line;
          if (t.lines.has(x) || (x >= vp.from && x <= vp.to)) return { done: true };
          if (x > vp.to) {
            if (vp.pct === 100) return { done: true };
            const d = x - vp.to;
            return { send: d > PAGE * 8 && t.total && t.total - x < d ? K.end : K.pgdn };
          }
          const d = vp.from - x;
          return { send: d > PAGE * 8 && x < d ? K.home : K.pgup };
        }
        case 'tail': {
          if (!reads(L) || L.model.id !== tg.id) return { fail: 'left the file' };
          if (L.kind === 'watch') return { done: true };
          return L.rd.status.pct === 100 ? { done: true } : { send: K.end };
        }
      }
      return { fail: 'unknown target' };
    }

    // ---------- things that start a navigation ----------
    function runAct(a) {
      const m = shown;
      if (a.act === 'href') { hideHover(); window.open(a.href, '_blank', 'noopener'); return; }
      if (!m) return;
      if (a.act === 'open' && m.kind === 'board') requestNav({ kind: 'entry', board: m.name, key: a.key, id: `t:${m.name}/${a.key}`, open: true });
      else if (a.act === 'jump' && m.kind === 'board') loadGap(m, `g${gapFrom(m, a.no)}-${a.no}`, a);
      else if (a.act === 'load' && m.kind === 'thread') loadGap(m, `g${a.from}-${a.to == null ? '' : a.to}`, a);
    }
    // First entry number of the board gap that ends at `to`.
    const gapFrom = (m, to) => { let prev = 0; for (const n of m.nums) { if (n > to) break; prev = n; } return prev + 1; };
    function loadGap(m, key, a) {
      m.stuck.delete(key);
      if (!synced() || live.model !== m) { goTo(m); return; } // get the session there first; the gap loads on the next scroll
      if (m.kind === 'board') { requestNav({ kind: 'listAt', board: m.name, no: a.no, back: m.cursorKey, gap: key }); return; }
      // A gap in the upper half of the view was reached from below: fill it from its lower end.
      const g = m.els.get(key);
      let up = false;
      if (a.to != null && g && g.isConnected) {
        const r = g.getBoundingClientRect(), e = ed.getBoundingClientRect();
        up = (r.top + r.bottom) / 2 < (e.top + e.bottom) / 2;
      }
      requestNav({ kind: 'lines', id: m.id, line: up ? a.to : a.from, up, under: a.to + 1, gap: key });
    }
    // A part that is not loaded has come into view.
    function checkEdges(user) {
      const m = shown;
      if (nav || !m || ed.hidden || !synced() || live.model !== m || !m.gaps.length) return;
      if (m.kind === 'board' && !user) return; // loading list pages moves the session's cursor: only when asked
      const e = ed.getBoundingClientRect();
      for (const g of m.gaps) {
        if (!g || !g.isConnected || m.stuck.has(g._k)) continue;
        const r = g.getBoundingClientRect();
        if (r.bottom < e.top - 80 || r.top > e.bottom + 240) continue;
        loadGap(m, g._k, g._L.toks[0]);
        return;
      }
    }
    // Wheel-up counts as asking for earlier list entries, also at the very top where it no longer scrolls.
    let wheelUp = 0;
    function onWheel(e) { if (e.deltaY < 0 && e.composedPath().includes(ed)) { wheelUp = Date.now(); setTimeout(() => checkEdges(true), 0); } }
    ed.addEventListener('scroll', () => { sh.drawMinimap(); checkEdges(Date.now() - wheelUp < 500); }, { passive: true });
    // A click on a board line moves the session's cursor there (clickable tokens open it).
    ed.addEventListener('click', (e) => {
      if (sh.selectionText()) return;
      focusPage();
      const m = shown;
      const ln = e.target.closest && e.target.closest('.ln');
      if (!m || m.kind !== 'board' || !ln || !ln._k || (e.target.closest('.act'))) return;
      if (m.entries.has(ln._k) && ln._k !== m.cursorKey) requestNav({ kind: 'entry', board: m.name, key: ln._k, open: false });
    });
    // A click elsewhere in the workbench (activity bar, side bar, status bar) takes the browser's focus
    // with it; hand it back, or the next key would be spent on getting it back. Inputs keep theirs.
    sh.host.addEventListener('click', (e) => { if (!e.composedPath().includes(ed) && !sh.selectionText()) setTimeout(focusPage, 0); });
    // Keep the keyboard with the session when the editor surface is focused by anything but the mouse.
    let pointerDown = false;
    ed.addEventListener('pointerdown', () => { pointerDown = true; });
    window.addEventListener('pointerup', () => { pointerDown = false; }, true);
    ed.addEventListener('focus', () => { if (!pointerDown) setTimeout(focusPage, 0); });

    // =====================================================================
    // fetching: new comments in the article in front, new entries in the list in front
    // =====================================================================
    const LIVE = { on: ls.get('autoFetch', true), every: Math.max(3, Number(ls.get('fetchEvery', 3)) || 3) * 1000, idle: 3000, calm: 300000, slow: 15000 };
    // Entering an article again costs the BBS a request each time. While the article is busy or the
    // reader is around that is fine; with neither for a while, look less often.
    let lastNews = Date.now();
    const pace = () => (Date.now() - Math.max(lastNews, lastInput) > LIVE.calm ? Math.max(LIVE.every, LIVE.slow) : LIVE.every);
    let lastInput = 0;
    function touched() { lastInput = Date.now(); }
    sh.host.addEventListener('pointerdown', touched, true);
    function tailInView(t) {
      const last = t.root.lastElementChild;
      if (!last || shown !== t || ed.hidden) return false;
      const r = last.getBoundingClientRect(), e = ed.getBoundingClientRect();
      return r.top < e.bottom && r.bottom > e.top;
    }
    function scrollTail(t) {
      const last = t.root.lastElementChild;
      if (last && shown === t && !ed.hidden) ed.scrollTop += last.getBoundingClientRect().bottom - ed.getBoundingClientRect().bottom + LH * 2;
    }
    // manual: asked for by the user, so it may move the session's position; the timer may not.
    function fetchNow(manual) {
      const say = (why) => { if (manual) sh.log('fetch: ' + why); return false; };
      if (scr.conn !== 1) return say('session is offline');
      if (nav || sh.S.peek || sh.termShown() || !synced()) return say('open a board or a post first');
      const m = live.model;
      if (live.kind === 'watch') return say('up to date, watching for changes');
      const push = LIVE.on && !m.noPush;
      if (live.kind === 'reading') {
        if (!push && !home(m)) return say('this file has no entry in its board');
        if (!manual) {
          if ((m.noLive && !push) || !m.end) return false;
          // fetching moves the session to the end of the article: fine while the end is being
          // watched or nothing is left to load, a long detour for someone reading the middle
          if (!tailInView(m) && m.gaps.length) return false;
        }
        m.fetchedAt = Date.now();
        requestNav(push ? { kind: 'watch', id: m.id, bg: true, patience: 1500 } : { kind: 'refresh', id: m.id, bg: true });
        return true;
      }
      if (m.find) return say('a search result does not change; run the search again');
      // a list: new entries show up at its end, so the timer only fetches while the cursor is parked there
      const es = live.list.entries, last = es[es.length - 1];
      if (!last) return say('empty list');
      if (!manual && !(last.cursor && (last.pinned || last.no === m.nums[m.nums.length - 1]))) return false;
      m.fetchedAt = Date.now();
      requestNav({ kind: 'listFetch', board: m.name, bg: true, patience: 700 });
      return true;
    }
    setInterval(() => {
      if (!LIVE.on || hush || document.hidden || live.kind === 'other' || live.kind === 'watch' || !live.model) return;
      const now = Date.now();
      if (now - lastInput < LIVE.idle || now - live.model.fetchedAt < pace()) return;
      fetchNow(false);
    }, 250);
    function toggleLive() {
      LIVE.on = !LIVE.on;
      ls.set('autoFetch', LIVE.on);
      sh.log(`auto fetch ${LIVE.on ? 'enabled' : 'disabled'}`);
      if (!LIVE.on && live.kind === 'watch' && !nav) requestNav({ kind: 'refresh', id: live.model.id, bg: true }); // back to the plain reader
      sh.refreshSide();
    }

    // ---------- keys while a followed tab has the keyboard ----------
    function goTail() {
      const t = shown;
      if (!t || t.kind !== 'thread') return;
      if (synced() && live.model === t) requestNav({ kind: 'tail', id: t.id, then: () => scrollTail(t) });
      else scrollTail(t);
    }
    // What the page would have sent for a key (only the plain cases; anything else is not replayed).
    const SEQ = { arrowup: K.up, arrowdown: K.down, arrowleft: K.left, arrowright: K.right, enter: '\r', home: K.home, end: K.end, pageup: K.pgup, pagedown: K.pgdn };
    const keySeq = (e, k) => {
      if (e.altKey || e.metaKey) return '';
      if (e.ctrlKey) return /^[a-z]$/.test(k) ? String.fromCharCode(k.charCodeAt(0) - 96) : '';
      return SEQ[k] || (e.key.length === 1 ? e.key : '');
    };
    // An article is read in the editor, so the scrolling keys scroll the editor; the
    // session is only asked for the parts that are missing.
    const page = () => Math.max(LH, ed.clientHeight - LH * 3);
    const SCROLL = {
      arrowdown: () => { ed.scrollTop += LH * 2; },
      arrowup: () => { ed.scrollTop -= LH * 2; },
      pagedown: () => { ed.scrollTop += page(); },
      ' ': () => { ed.scrollTop += page(); },
      pageup: () => { ed.scrollTop -= page(); },
      home: () => { ed.scrollTop = 0; },
      end: () => goTail(),
    };
    function pageShortcut(e, k, mod) {
      if (isModifier(k)) return false;
      touched();
      const fused = !sh.termShown(); // with the terminal open every key is the session's
      const reading = (reads(live) && synced()) || holding();
      const scroll = fused && !mod && !e.altKey && reading ? SCROLL[k] : null;
      // a list fetch keeps the session on the list: keys can simply go through
      if (nav && nav.target.kind === 'listFetch') endNav(true);
      const bg = !!nav && !!nav.target.bg;
      // a key during a navigation only stops it - except scrolling on while parts of an article load
      if (nav && !bg && !(scroll && (nav.target.kind === 'lines' || nav.target.kind === 'tail'))) { cancelNav(); return true; }
      if (!fused) { if (bg) { cancelNav(); return true; } return false; }
      if (mod && !e.shiftKey && k === 'p') { sh.openQuick(''); return true; }
      if (mod && k === 'b') { sh.toggleSide(); return true; }
      if (mod && k === 'j') { showTerminal(); return true; }
      if (scroll) { scroll(); return true; }
      if (bg) {
        // the article is being fetched and the session is somewhere in between: keep the key for afterwards
        const seq = keySeq(e, k);
        if (seq) nav.deferred = (nav.deferred || '') + seq; else cancelNav();
        return true;
      }
      if (live.kind === 'watch' && synced()) {
        const seq = keySeq(e, k);
        if (seq && !WATCH_KEYS.test(seq)) { sendKeys(seq); return true; }
      }
      return false;
    }

    // =====================================================================
    // side bar, quick open, language
    // =====================================================================
    const sym = (text) => sh.row(0, [h('span', { class: 'sp' }), icon('symbol', 14), h('span', { class: 'nm', text })]);
    function modelOutline(m) {
      if (m.kind === 'board') return [sym('board'), sym(`push × ${m.nums.length}`), ...(m.pins.length ? [sym(`pin × ${m.pins.length}`)] : [])];
      const c = { '推': 0, '噓': 0, '→': 0 };
      for (const ln of m.lines.values()) if (ln.type === 'push') c[ln.tag]++;
      return [sym('post'), sym('body'), sym(`yea × ${c['推']}`), sym(`nay × ${c['噓']}`), sym(`say × ${c['→']}`)];
    }
    // ---------- favourites: the boards/ folder of the explorer ----------
    // [{ name, cls, desc } | { dir, kids: [...] | null }], kept in the browser so the tree is there
    // right after signing in. A folder in the favourites is read when it is first expanded.
    let favs = ls.get('favs', null);
    let favLoading = '';        // what is being read: '/' or a folder path
    const favOpen = new Set();  // expanded folders
    const favKids = (path) => path.reduce((a, name) => { const d = a && a.find((x) => x.dir === name); return d ? d.kids : null; }, favs);
    function saveFavs(path, got) {
      // folders that were read before keep their content until they are read again
      const old = favKids(path) || [];
      for (const x of got) if (x.dir) { const o = old.find((y) => y.dir === x.dir); if (o) x.kids = o.kids; }
      if (!path.length) favs = got;
      else { const up = favKids(path.slice(0, -1)); const d = up && up.find((x) => x.dir === path[path.length - 1]); if (d) d.kids = got; }
      ls.set('favs', favs);
    }
    const favBoards = (a) => (a || []).flatMap((x) => (x.dir ? favBoards(x.kids) : [x]));
    const knows = (name) => [...boards.values()].find((b) => !b.find && sameBoard(b.name, name));
    function fetchFavs(path) {
      if (scr.conn !== 1) { sh.log('session is offline'); return; }
      let back;
      if (reads(live) && home(live.model)) { const t = live.model, from = home(t); back = { kind: 'entry', board: from.list, key: from.entry.key, who: from.entry, id: t.id, open: true }; }
      else if (reads(live)) back = { kind: 'board', board: live.model.board };
      else if (live.kind === 'list') { const m = live.model; back = m.find ? { kind: 'board', board: m.find.board } : m.cursorKey ? { kind: 'entry', board: m.name, key: m.cursorKey, open: false } : { kind: 'board', board: m.name }; }
      else if (live.at) back = { kind: 'leave' };
      else { sh.log('boards: sign in first'); return; }
      requestNav({ kind: 'favs', path, back });
      favLoading = path.join('/') || '/';
      sh.refreshSide();
    }
    function openBoard(name) {
      const b = knows(name);
      if (b) openModel(b); else { hush = false; requestNav({ kind: 'board', board: name }); }
    }
    function favRows(list, depth, path) {
      const rows = [];
      for (const x of list) {
        if (!x.dir) { const b = knows(x.name); rows.push(sh.fileRow(depth, `${x.name}.${D.id}`, () => openBoard(x.name), !!b && sh.activeId === b.id)); continue; }
        const p = [...path, x.dir], id = p.join('/'), open = favOpen.has(id);
        rows.push(sh.row(depth, [icon(open ? 'chevD' : 'chevR', 14), h('span', { class: 'nm', text: x.dir })], () => {
          if (open) favOpen.delete(id); else { favOpen.add(id); if (!x.kids) fetchFavs(p); }
          sh.refreshSide();
        }));
        if (open && x.kids) rows.push(...favRows(x.kids, depth + 1, p));
        else if (open) rows.push(sh.row(depth + 1, [h('span', { class: 'sp' }), h('span', { class: 'dim', text: favLoading === id ? 'Loading…' : 'Not loaded' })], () => fetchFavs(p)));
      }
      return rows;
    }

    // ---------- search ----------
    let searching = false, searchNote = '', searchQ = '', searchIn = '';
    const boardHere = () => (live.kind === 'list' ? (live.model.find ? live.model.find.board : live.model.name) : reads(live) ? live.model.board : (lastList && lastList.board) || '');
    // "@user" searches by author, ">30" by score, anything else in titles.
    function parseQuery(q, board) {
      const by = q.match(/^@\s*([A-Za-z0-9]{2,12})$/), sc = q.match(/^>=?\s*(-?\d{1,3})$/);
      return by ? { board, type: 'by', q: by[1] } : sc ? { board, type: 'score', q: sc[1] } : { board, type: 'title', q };
    }
    function startSearch() {
      const q = searchQ.trim(), board = searchIn.trim().replace(/\.(ts|py)$/i, '').split(/[\\/]/).pop() || boardHere();
      if (!q) return;
      searchNote = '';
      if (!/^[\w.-]{2,}$/.test(board)) searchNote = 'Enter a board in "files to include".';
      else if (scr.conn !== 1 || (live.kind === 'other' && !live.at)) searchNote = 'Open a board first.';
      else {
        const b = knows(board);
        const find = parseQuery(q, b ? b.name : board);
        findModel(find);
        hush = false;
        requestNav({ kind: 'search', find });
        searching = true; lastFind = findName(find);
        const inner = sh.root.activeElement;
        if (inner && inner.tagName === 'INPUT') inner.blur(); // the keyboard goes to the result list
      }
      sh.refreshSide();
    }
    let lastFind = '';
    function openSearch() {
      if (!sh.S.side) sh.toggleSide();
      sh.S.view = 'search';
      sh.renderSide();
      const i = sh.root.querySelector('.sidebar .sinput input');
      if (i) i.focus();
    }
    function viewSearch(body) {
      const list = h('div');
      const q = sh.sinput('Search', startSearch), inc = sh.sinput('files to include', startSearch);
      const qi = q.querySelector('input'), ii = inc.querySelector('input');
      qi.value = searchQ; ii.value = searchIn;
      qi.title = 'Title text, @user for an author, >30 for a score';
      qi.addEventListener('input', () => { searchQ = qi.value; });
      ii.addEventListener('input', () => { searchIn = ii.value; });
      body.replaceChildren(q, inc, list);
      return () => {
        ii.placeholder = boardHere() ? `files to include (${boardHere()}.${D.id})` : 'files to include';
        // the result in front, or else the last one asked for
        const m = live.kind === 'list' && live.model.find ? live.model : boards.get(lastFind);
        const rows = [];
        if (searching) rows.push(h('div', { class: 'snote', text: 'Searching…' }));
        else if (searchNote) rows.push(h('div', { class: 'snote', text: searchNote === 'no results' ? 'No results found.' : searchNote }));
        else if (m && m.nums.length) {
          const total = m.nums[m.nums.length - 1];
          rows.push(h('div', { class: 'snote', text: `${total} result${total === 1 ? '' : 's'} in 1 file · ${m.desc}` }));
          rows.push(sh.row(0, [icon('chevD', 14), T.fileBadge(`${m.find.board}.${D.id}`), h('span', { class: 'nm', text: `${m.find.board}.${D.id}` }), h('span', { class: 'dim', text: 'src\\boards' }), h('span', { class: 'gstat', text: String(total) })], () => openModel(m)));
          for (const no of [...m.nums].reverse()) {
            const e = m.entries.get('#' + no);
            if (e.deleted) continue;
            rows.push(h('div', { class: 'row' + (live.model === m && m.cursorKey === e.key ? ' sel' : ''), style: '--d:2', title: `${e.title}\n${e.author} ${e.date}`, onclick: () => requestNav({ kind: 'entry', board: m.name, key: e.key, who: e, open: true }) }, ...hit(e.title, m.find), h('span', { class: 'dim', text: e.date })));
          }
          if (m.nums[0] > 1) rows.push(sh.row(2, [h('span', { class: 'dim', text: `… ${m.nums[0] - 1} earlier results` })], () => { const no = m.nums[0] - 1; loadGap(m, `g${gapFrom(m, no)}-${no}`, { no }); }));
        }
        list.replaceChildren(...rows);
      };
    }
    // A matched title with the search text marked.
    function hit(title, f) {
      const i = f.type === 'title' ? title.toLowerCase().indexOf(f.q.toLowerCase()) : -1;
      if (i < 0) return [h('span', { class: 'nm', text: title })];
      return [h('span', { class: 'nm' }, title.slice(0, i), h('span', { class: 'hit', text: title.slice(i, i + f.q.length) }), title.slice(i + f.q.length))];
    }

    function viewExplorer(body) {
      const tree = h('div');
      const outline = h('div');
      body.replaceChildren(...sh.section(PROJECT, tree), ...sh.section('Outline', outline, true), h('div', { class: 'sec-h' }, icon('chevR', 14), 'Timeline'));
      return () => {
        const rows = [sh.folder(0, 'src')];
        const own = [...boards.values()].filter((b) => !b.find);
        const listed = favBoards(favs);
        rows.push(sh.folder(1, 'boards'));
        if (favs) rows.push(...favRows(favs, 2, []));
        else if (live.kind !== 'other' || live.at) rows.push(sh.row(2, [h('span', { class: 'sp' }), h('span', { class: 'dim', text: favLoading ? 'Loading…' : 'Load starred boards' })], () => fetchFavs([])));
        for (const b of own) if (!listed.some((x) => sameBoard(x.name, b.name))) rows.push(sh.fileRow(2, fileOf(b), () => openModel(b), sh.activeId === b.id));
        const found = [...boards.values()].filter((b) => b.find && b.nums.length).slice(-8);
        if (found.length) {
          rows.push(sh.folder(1, 'search'));
          for (const b of found) rows.push(sh.fileRow(2, fileOf(b), () => openModel(b), sh.activeId === b.id));
        }
        const posts = [...threads.values()].slice(-40);
        if (posts.length) {
          rows.push(sh.folder(1, 'posts'));
          for (const name of new Set(posts.map((t) => t.board))) {
            rows.push(sh.folder(2, name));
            for (const t of posts) if (t.board === name) rows.push(sh.fileRow(3, fileOf(t), () => openModel(t), sh.activeId === t.id));
          }
        }
        rows.push(
          sh.folder(1, 'lib'),
          sh.fileRow(2, 'client.ts', () => sh.openDoc('client.ts'), sh.activeId === 'd:client.ts'),
          sh.fileRow(0, 'package.json', () => sh.openDoc('package.json'), sh.activeId === 'd:package.json'),
          sh.fileRow(0, 'README.md', () => sh.openDoc('README.md'), sh.activeId === 'd:README.md'));
        tree.replaceChildren(...rows);
        const m = activeModel();
        outline.replaceChildren(...(m ? modelOutline(m) : sh.docOutline(sh.activeTab())));
      };
    }
    function viewScm(body) {
      const list = h('div');
      body.replaceChildren(
        sh.sinput('Message (Ctrl+Enter to commit on "main")', commit),
        h('div', { class: 'sbtn', onclick: commit }, '✓ Commit'),
        list);
      return () => {
        const rows = allModels().map((m) => ({ m, add: addedIn(m), mod: countOf(m, 'mod') })).filter((c) => c.add || c.mod).map((c) =>
          sh.row(1, [T.fileBadge(fileOf(c.m)), h('span', { class: 'nm', text: fileOf(c.m) }), h('span', { class: 'dim', text: pathOf(c.m).slice(0, -1).join('\\') }),
            h('span', { class: 'gstat ' + (c.add ? 'a' : 'm'), text: [c.add ? '+' + c.add : '', c.mod ? '~' + c.mod : ''].filter(Boolean).join(' ') })], () => openChange(c.m)));
        if (!rows.length) rows.push(h('div', { class: 'snote', text: 'There are no changes in the working tree.' }));
        list.replaceChildren(
          h('div', { class: 'sec-h' }, icon('chevD', 14), 'Changes'),
          ...rows,
          h('div', { class: 'sec-h' }, icon('chevD', 14), 'Remotes'),
          sh.row(1, [icon('sync', 14), h('span', { class: 'nm', text: 'Fetch' }), h('span', { class: 'dim', text: 'origin' })], () => fetchNow(true)),
          sh.row(1, [h('span', { class: 'sp' }), h('span', { class: 'nm', text: `Auto Fetch: ${LIVE.on ? 'on' : 'off'}` }), h('span', { class: 'dim', text: !LIVE.on ? '' : live.kind === 'watch' ? `watching ${fileOf(live.model)}` : `every ${LIVE.every / 1000}s while idle` })], toggleLive));
      };
    }
    // Open a file with changes at its first changed line.
    function openChange(m) {
      openModel(m);
      setTimeout(() => { const el = m.root.querySelector('.added, .mod'); if (el && shown === m) reveal(el); }, 80);
    }
    function viewDebug(body) {
      body.replaceChildren(
        h('div', { class: 'sbtn', style: 'margin-top:8px', onclick: () => { if (scr.conn === 1) redraw(); else reconnect(); showTerminal(); } }, 'Run and Debug'),
        h('div', { class: 'snote', text: 'Restarts the session in the integrated terminal when it has exited.' }));
    }
    function quickItems(v) {
      const q = v.trim().toLowerCase();
      const items = [
        ...[...boards.values()].filter((b) => !b.find || b.nums.length).map((b) => [fileOf(b), () => openModel(b), `${pathOf(b).slice(0, -1).join('\\')}  ${b.desc}`, '']),
        ...favBoards(favs).filter((x) => !knows(x.name)).map((x) => [`${x.name}.${D.id}`, () => openBoard(x.name), `src\\boards  ${x.desc}`, '']),
        ...[...threads.values()].slice(-40).reverse().map((t) => [fileOf(t), () => openModel(t), `src\\posts\\${t.board}  ${titleOf(t)}`, '']),
        ...sh.decoyFiles(),
      ].filter((it) => (it[0] + ' ' + (it[2] || '')).toLowerCase().includes(q));
      // a board that has not been opened yet: go there by name
      const name = v.trim().replace(/\.(ts|py)$/i, '');
      if (/^[\w.-]{2,}$/.test(name) && !knows(name) && !favBoards(favs).some((x) => sameBoard(x.name, name)) && (live.kind !== 'other' || live.at)) {
        items.push([`${name}.${D.id}`, () => openBoard(name), 'src\\boards  (fetch)']);
      }
      return items;
    }
    // =====================================================================
    // hover preview for image links (pushes and body text)
    // =====================================================================
    // Image hosts refuse requests that come from term.ptt.cc (imgur answers 403), so nothing
    // here sends a referrer: images ask for none, videos are fetched without one and played
    // from memory (a <video> cannot be told to leave it out).
    const VIDEO_MAX = 25 * 1024 * 1024;
    const hoverw = h('div', { class: 'hoverw', hidden: true });
    sh.wb.append(hoverw);
    let hoverEl = null, hoverAbort = null;
    function hideHover() {
      if (hoverAbort) { hoverAbort.abort(); hoverAbort = null; }
      for (const v of hoverw.querySelectorAll('video')) {
        const src = v.src;
        v.pause(); v.removeAttribute('src'); v.load();
        if (src.startsWith('blob:')) URL.revokeObjectURL(src);
      }
      hoverw.hidden = true;
      hoverw.replaceChildren();
      hoverEl = null;
    }
    let mouse = { x: 0, y: 0 };
    const placeHover = () => {
      const w = hoverw.offsetWidth || 320, hh = hoverw.offsetHeight || 200;
      let x = mouse.x + 14, y = mouse.y + 18;
      if (x + w > window.innerWidth - 8) x = Math.max(8, mouse.x - w - 14);
      if (y + hh > window.innerHeight - 8) y = Math.max(8, mouse.y - hh - 14);
      hoverw.style.left = x + 'px';
      hoverw.style.top = y + 'px';
    };
    function showHover(el, href) {
      const m = P.img === 'off' ? null : R.media(href);
      if (!m) return;
      hideHover();
      hoverEl = el;
      const host = new URL(m.src).hostname;
      const cap = h('div', { class: 'cap', text: `${m.type} · ${host}` });
      const ready = () => { if (hoverEl === el) placeHover(); };
      let shown;
      if (m.type === 'image') {
        shown = h('img', { alt: '', referrerpolicy: 'no-referrer' });
        shown.addEventListener('load', () => { cap.textContent = `${shown.naturalWidth}×${shown.naturalHeight} · ${host}`; ready(); });
        shown.addEventListener('error', () => { cap.textContent = `could not load · ${host}`; ready(); });
        shown.src = m.src;
      } else {
        shown = h('video', { muted: true, loop: true, playsinline: true });
        shown.muted = true;
        cap.textContent = `loading video · ${host}`;
        const ctl = (hoverAbort = new AbortController());
        fetch(m.src, { referrerPolicy: 'no-referrer', credentials: 'omit', signal: ctl.signal })
          .then((r) => {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            if (Number(r.headers.get('content-length')) > VIDEO_MAX) throw new Error('too large to preview');
            return r.blob();
          })
          .then((b) => {
            if (ctl.signal.aborted || hoverEl !== el) return;
            hoverAbort = null;
            shown.src = URL.createObjectURL(b);
            shown.addEventListener('loadedmetadata', ready, { once: true });
            shown.play().catch(() => {});
            cap.textContent = `video · muted · click to open · ${host}`;
          })
          .catch((e) => { if (!ctl.signal.aborted && hoverEl === el) { cap.textContent = `could not load (${e.message}) · ${host}`; ready(); } });
      }
      hoverw.replaceChildren(shown, cap);
      hoverw.hidden = false;
      placeHover();
    }
    const linkAt = (t) => { const a = t && t.closest && t.closest('.act'); return a && a._a && a._a.act === 'href' ? a : null; };
    ed.addEventListener('mouseover', (e) => {
      mouse = { x: e.clientX, y: e.clientY };
      const a = linkAt(e.target);
      if (a && a !== hoverEl) showHover(a, a._a.href);
    });
    ed.addEventListener('mousemove', (e) => {
      mouse = { x: e.clientX, y: e.clientY };
      if (hoverEl) { if (hoverEl.isConnected) placeHover(); else hideHover(); }
    });
    ed.addEventListener('mouseout', (e) => { if (hoverEl && linkAt(e.target) === hoverEl && !hoverEl.contains(e.relatedTarget)) hideHover(); });
    ed.addEventListener('scroll', () => { if (hoverEl) hideHover(); }, { passive: true });
    // the line under the pointer can be redrawn by a live update without the pointer moving
    setInterval(() => { if (hoverEl && !hoverEl.isConnected) hideHover(); }, 500);
    sh.addShortcut((e, k) => {
      if (hoverEl && !isModifier(k)) hideHover();
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || k !== 'i') return false;
      cycleImg();
      return true;
    });
    function cycleImg() {
      P.img = IMG_MODES[(IMG_MODES.indexOf(P.img) + 1) % IMG_MODES.length];
      ls.set('img', P.img);
      hideHover();
      sh.log(`media preview: ${P.img}`);
      sh.renderStatus();
    }

    function cycleLang() {
      P.lang = P.lang === 'ts' ? 'py' : 'ts';
      ls.set('lang', P.lang);
      D = R.dialect(P.lang);
      for (const m of allModels()) { m.Ls.clear(); m.headSig = null; render(m); }
      sh.setIndent(D.unit);
      if (shown) markCursor(shown);
      sh.refresh();
    }

    // =====================================================================
    // page plumbing
    // =====================================================================
    // The site opens native <dialog>s (login helper, prompts). They sit in the browser's top
    // layer, above the workbench, and make everything else inert, so close them the way a
    // user would: with Escape. Logging in then happens in the terminal itself.
    function dismissDialogs() {
      if (sh.S.peek) return;
      const d = document.querySelector('dialog[open]');
      if (!d) return;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
      setTimeout(() => { if (d.open && !sh.S.peek) d.close(); focusPage(); }, 60);
    }

    const renderStatusSoon = T.debounce(() => sh.renderStatus(), 400);
    let followTimer = 0;
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (e.source !== window || !d || d.__tvsc !== 'hook') return;
      if (d.type === 'missing') { sh.log('terminal session not found - Alt+Shift+T shows the upstream page'); term.setNote('No session. Press Alt+Shift+T for the upstream page.'); return; }
      if (d.type !== 'screen') return;
      term.update(d);
      for (const [r, runs] of d.changed) scr.rows[r] = PP.row(runs);
      scr.rows.length = d.rows;
      scr.cur = d.cur;
      scr.page = d.page;
      if (d.changed.length) scr.updates++;
      if (d.conn !== scr.conn) {
        scr.conn = d.conn;
        sh.log(`session ${CONN[d.conn] || 'unknown'}`);
        term.setNote(d.conn === 2 ? 'Session closed. Press Enter to reconnect.' : '');
        sh.renderStatus();
      }
      // parse once the screen has stopped changing: a redraw can arrive in pieces
      clearTimeout(followTimer); clearTimeout(navTimer);
      followTimer = setTimeout(() => { followTimer = 0; follow(); }, 60);
    });

    document.addEventListener('focusin', syncFocus, true);
    document.addEventListener('focusout', () => setTimeout(syncFocus, 0), true);
    const watchDialogs = () => {
      if (!document.body) return false;
      new MutationObserver(dismissDialogs).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
      return true;
    };
    if (!watchDialogs()) document.addEventListener('DOMContentLoaded', watchDialogs);

    sh.openDoc('client.ts');
    sh.start();
    sh.log('opened src/lib/client.ts');
    post({ type: 'ready' });
    T.debug = { scr, sh, boards, threads, get live() { return live; }, get nav() { return nav; }, get shown() { return shown; }, live_: LIVE, fetchNow, commit, fetchFavs, get favs() { return favs; }, get hoverEl() { return hoverEl; } };
  };

  if (document.documentElement) boot();
  else {
    const mo = new MutationObserver(() => { if (document.documentElement) { mo.disconnect(); boot(); } });
    mo.observe(document, { childList: true });
  }
})();
