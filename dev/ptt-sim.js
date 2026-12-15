// Offline stand-in for term.ptt.cc, used by dev/ptt-mock.html. It is not part of the
// extension. It provides the small surface src/ptt/hook.js reads (window.app with a cell
// buffer, pageState, connectState, send) and behaves like the real session for the screens
// the extension converts: main menu, article list, article reader, and a few prompts.
// All boards, authors and texts are made up.
//
// Query options:  ?lag=40      round-trip delay in ms
//                 ?split=1     draw each screen in two bursts (body first, last row later)
//                 ?sep=line    count the rule under the article header as line 4
//  boards in "Favourites" that are not Lab or Sandbox only have a row, they cannot be entered
//                 ?nolive=1    the reader has no live mode ('v' does nothing); ?nolive=2: its service is down
//                 ?live=1      a new comment on the newest article every 2 s, a new article every 25 s
//
// Like the real thing, a list does not notice new articles until it is read again: when
// the page changes, on entering the board and on coming back from an article. An article
// shows new comments only after it is entered again. window.__sim has hooks to add both.
(() => {
  'use strict';
  const COLS = 80, ROWS = 24;
  const q = new URLSearchParams(location.search);
  const LAG = Number(q.get('lag') || 40);
  const SPLIT = q.get('split') === '1';
  const SEP_IS_LINE = q.get('sep') === 'line';
  const WIDE = /[◎ˇΣ＠\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6★□●→※─【】《》◆◇…]/;

  // ---------- cell buffer ----------
  const cell = () => ({ ch: ' ', isDBCSLead: false, isDBCSTrail: false, fg: 7, bg: 0, bright: false, invert: false, underLine: false,
    getFg() { return this.fg + (this.bright ? 8 : 0); }, getBg() { return this.bg; } });
  const lines = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, cell));
  const listeners = {};
  const emitter = (ns) => ({ on: (name, fn) => { (listeners[ns + name] = listeners[ns + name] || []).push(fn); } });
  const emit = (key) => { for (const fn of listeners[key] || []) try { fn(); } catch (e) { console.error(e); } };
  const buf = Object.assign(emitter('buf:'), { lines, rows: ROWS, cols: COLS, cur_x: 0, cur_y: 0 });
  const clearRow = (r) => { for (const c of lines[r]) Object.assign(c, { ch: ' ', isDBCSLead: false, isDBCSTrail: false, fg: 7, bg: 0, bright: false, underLine: false }); };
  // Writes text at (row, col); returns the column after it. fg >= 8 means bright.
  const put = (r, col, text, fg = 7, bg = 0) => {
    for (const ch of String(text)) {
      const w = WIDE.test(ch) ? 2 : 1;
      if (col + w > COLS) break;
      Object.assign(lines[r][col], { ch, isDBCSLead: w === 2, isDBCSTrail: false, fg: fg & 7, bright: fg > 7, bg });
      if (w === 2) Object.assign(lines[r][col + 1], { ch: '', isDBCSLead: false, isDBCSTrail: true, fg: fg & 7, bright: fg > 7, bg });
      col += w;
    }
    return col;
  };
  const width = (s) => { let n = 0; for (const ch of String(s)) n += WIDE.test(ch) ? 2 : 1; return n; };
  const fit = (s, n) => { let out = '', w = 0; for (const ch of String(s)) { const x = WIDE.test(ch) ? 2 : 1; if (w + x > n) break; out += ch; w += x; } return out; };
  const bar = (r, text, bg = 4) => { for (const c of lines[r]) c.bg = bg; put(r, 0, text, 15, bg); for (const c of lines[r]) c.bg = bg; };

  // ---------- made-up data ----------
  const USERS = ['maple01', 'kiterunner', 'q7', 'OldPine', 'zz1987', 'teapot', 'neko3', 'LongUserNm12', 'rain', 'b0b'];
  const TAGS = ['閒聊', '問題', '心得', '情報', '討論'];
  const WORDS = ['今天', '設定檔', '測試', '結果', '版本', '更新', '有人', '知道', '怎麼', '處理', '感謝', '分享', '這個', '問題', '應該', '可以', '再看看', '沒錯', '原來如此', '學到了'];
  const say = (seed, n) => { let s = ''; for (let i = 0; i < n; i++) s += WORDS[(seed * 7 + i * 13 + (seed >> 2)) % WORDS.length]; return s; };
  const pad2 = (n) => String(n).padStart(2, '0');
  const pushLine = (a, i, given) => {
    const tagc = i % 11 === 5 ? '噓' : i % 4 === 3 ? '→' : '推';
    const user = USERS[(a.seed + i * 7) % USERS.length];
    const text = given != null ? given : i % 17 === 9 ? `https://example.com/img/${a.seed}-${i}.jpg` : say(a.seed + i * 3, 2 + (i % 6));
    const time = `12/14 ${pad2(9 + Math.floor(i / 60) % 12)}:${pad2(i % 60)}`;
    const left = `${tagc} ${user.padEnd(12)}: ${fit(text, 50)}`;
    return left + ' '.repeat(Math.max(1, 67 - width(left))) + time;
  };
  const mkArticle = (board, no, total, fresh) => {
    const author = USERS[(no * 3) % USERS.length];
    const reply = no % 6 === 4;
    const tag = TAGS[no % TAGS.length];
    const title = `[${tag}] ${say(no, 3)}第${no}篇`;
    const day = 1 + Math.floor((no / total) * 13);
    const s = (no * 13) % 131;
    return {
      no, seed: no, author, reply, title, date: `12/${pad2(day)}`, deleted: !fresh && no % 37 === 11,
      mark: no % 9 === 0 ? 'M' : no % 4 === 0 ? ' ' : '+',
      score: no % 37 === 11 ? '' : s > 115 ? '爆' : s > 108 ? 'X1' : s < 12 ? '' : String(s % 100),
      pushes: fresh ? 0 : no === total ? 400 : no === total - 1 ? 3 : (no * 5) % 70,
      bodyLen: 6 + (no % 5) * 9, board, _f: null,
    };
  };
  // The article as file lines (1-based; 1-3 are the header).
  const fileOf = (a) => {
    if (a._f) return a._f;
    const f = [null, `作者: ${a.author} (暱稱${a.seed}) 看板: ${a.board}`, `標題: ${a.reply ? 'Re: ' : ''}${a.title}`, `時間: Mon Dec 14 ${pad2(a.no % 24)}:${pad2(a.no % 60)}:00 2026`];
    if (SEP_IS_LINE) f.push('');
    if (a.reply) f.push(`※ 引述《${USERS[a.no % USERS.length]} (暱稱)》之銘言：`, `: ${say(a.no + 1, 6)}`, `: ${say(a.no + 2, 5)}`, '');
    for (let i = 0; i < a.bodyLen; i++) {
      if (i % 5 === 4) f.push('');
      else if (i === 2) f.push(`參考 https://example.com/${a.board}/${a.no} 這篇`);
      else f.push(say(a.no * 31 + i, 5 + ((a.no + i) % 9)) + '。');
    }
    f.push('', '--', `※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 192.0.2.${a.no % 250} (臺灣)`, `※ 文章網址: https://www.ptt.cc/bbs/${a.board}/M.${1700000000 + a.no}.A.html`);
    for (let i = 0; i < a.pushes; i++) f.push(pushLine(a, i));
    return (a._f = f);
  };
  const mkBoard = (name, desc, count, pins) => {
    const arts = Array.from({ length: count }, (_, i) => mkArticle(name, i + 1, count));
    const pinned = Array.from({ length: pins }, (_, i) => Object.assign(mkArticle(name, 900 + i, 1000), { no: null, seed: 900 + i, title: `[公告] ${name} 板規 v${i + 1}`, author: 'sysop', mark: '!', deleted: false, reply: false, pushes: 2 + i }));
    return { name, desc, arts, pinned, online: 100 + count, get all() { return arts.concat(pinned); } };
  };
  const BOARDS = { Lab: mkBoard('Lab', '[實驗] 測試用看板', 130, 3), Sandbox: mkBoard('Sandbox', '[沙盒] 隨便玩', 45, 0) };

  // ---------- screens ----------
  let st = { name: 'menu' };
  const PER = 20;
  // What a list state shows: the articles it knew when it last read the board, then the pinned ones.
  // (a search result: only what matched, numbered from 1)
  const rowsOf = (s) => { const b = BOARDS[s.board]; return s.hits || b.arts.slice(0, s.cnt).concat(b.pinned); };
  const pageTop = (n, idx) => { const top = Math.floor(idx / PER) * PER; return top + PER > n ? Math.max(0, n - PER) : top; };
  const newList = (board, idx) => { const b = BOARDS[board]; const cnt = b.arts.length; return { name: 'list', board, cnt, idx: Math.min(idx == null ? Infinity : idx, cnt + b.pinned.length - 1) }; };
  const drawMenu = () => {
    bar(0, '【主功能表】                     批踢踢實業坊（模擬）');
    ['(A)nnounce     【 精華公佈欄 】', '(F)avorite     【 我 的 最愛 】', '(C)lass        【 分組討論區 】', '(G)oodbye         離開，再見…'].forEach((t, i) => put(8 + i, 23, t));
    put(8, 21, '>');
    bar(23, '[12/14 星期一 12:00]  線上1234人, 我是guest     [呼叫器]關閉 ');
    buf.cur_x = 21; buf.cur_y = 8;
  };
  const drawList = () => {
    const b = BOARDS[st.board], all = rowsOf(st);
    const top = pageTop(all.length, st.idx);
    const head = `【板主:sysop】`;
    const tail = `${st.hits ? '系列' : '看板'}《${b.name}》`;
    bar(0, head);
    put(0, Math.floor((COLS - width(b.desc)) / 2), b.desc, 15, 4);
    put(0, COLS - 1 - width(tail), tail, 15, 4);
    put(1, 0, '[←]離開 [→]閱讀 [Ctrl-P]發表文章 [d]刪除 [z]精華區 [i]看板資訊/設定 [h]說明');
    bar(2, `   編號    日 期 作  者       文  章  標  題`, 7);
    put(2, 62, `人氣:${b.online}`, 15, 7);
    for (let i = 0; i < PER && top + i < all.length; i++) {
      const a = all[top + i], r = 3 + i;
      if (top + i === st.idx) { put(r, 0, '>', 15); buf.cur_x = 0; buf.cur_y = r; }
      if (a.no == null) put(r, 4, '★', 15); else put(r, 1, String(st.hits ? top + i + 1 : a.no).padStart(6));
      put(r, 8, a.mark, 14);
      if (a.score) put(r, 9, a.score === '爆' ? '爆' : a.score.padStart(2), a.score === '爆' ? 9 : /^X/.test(a.score) ? 8 : 10);
      put(r, 11, a.date.padStart(5));
      put(r, 17, a.deleted ? '-' : a.author);
      put(r, 30, fit(a.deleted ? `□ (本文已被刪除) [${a.author}]` : `${a.reply ? 'R:' : '□'} ${a.title}`, 48));
    }
    bar(23, (st.hits ? ' 系列文章' : ' 文章列表') + '  (^P)發表 (y)回應 (X)推文 (d)刪除 (→)閱讀 (b)進板  (←)離開 (h)說明');
  };
  // Favourites: boards, a separator and folders (more than one page of them).
  const brd = (name, cls, desc) => ({ name, cls, desc });
  const FAVS = [brd('Lab', '測試', '[實驗] 測試用看板'), brd('Sandbox', '測試', '[沙盒] 隨便玩'), { line: true },
    { dir: '工作用', kids: [brd('Sandbox', '測試', '[沙盒] 隨便玩'), brd('Night_Owl', '生活', '[夜貓] 睡不著'), { dir: '更裡面', kids: [brd('Deep-1', '測試', '[深處] 第一層')] }] },
    ...Array.from({ length: 19 }, (_, i) => brd(`Extra_${pad2(i + 1)}`, '雜項', `[雜項] 第${i + 1}個`)), { dir: '空的', kids: [] }];
  const drawBoards = () => {
    bar(0, '【看板列表】                  批踢踢實業坊（模擬）');
    put(1, 0, '[←]主選單 [→]閱讀 [↑↓]選擇 [PgUp][PgDn]翻頁 [c]新文章 [/]搜尋 [h]求助');
    bar(2, '   編號   看  板       類別   中   文   敘   述               人氣 板   主', 7);
    const top = Math.floor(st.idx / PER) * PER;
    if (!st.items.length) put(3, 10, '--- 空目錄，請按 a 新增或用 y 列出全部看板後按 z 增刪 ---');
    st.items.slice(top, top + PER).forEach((x, i) => {
      const r = 3 + i;
      if (top + i === st.idx) { put(r, 0, '>', 15); buf.cur_x = 0; buf.cur_y = r; }
      put(r, 1, String(top + i + 1).padStart(6));
      if (x.line) { put(r, 10, '------------      ------------------------------------------', 8); return; }
      if (x.dir) { put(r, 10, 'MyFavFolder', 14); put(r, 23, `目錄 □${x.dir}`); return; }
      if (i % 3 === 1) put(r, 8, 'ˇ', 9);
      put(r, 10, x.name, 14); put(r, 23, `${x.cls} ◎${x.desc}`); put(r, 64, i % 2 ? '99' : 'HOT', 9); put(r, 68, 'sysop');
    });
    bar(23, '  選擇看板  (a)增加看板 (s)進入已知板名 (y)列出全部 (v/V)已讀/未讀');
  };
  const BODY = ROWS - 1;
  const firstPageLines = () => (SEP_IS_LINE ? BODY : BODY - 1);
  const shownTo = (f, top) => Math.min(f.length - 1, top === 1 ? firstPageLines() : top + BODY - 1);
  const maxTop = (f) => (f.length - 1 <= firstPageLines() ? 1 : f.length - BODY);
  const drawLine = (r, text) => {
    const m = text.match(/^(推|噓|→) (\S+)(\s*): (.*?)(\s+)(\d\d\/\d\d \d\d:\d\d)$/);
    if (!m) { put(r, 0, fit(text, COLS - 1), /^※/.test(text) ? 2 : /^[:>] /.test(text) ? 6 : 7); return; }
    let c = put(r, 0, m[1], m[1] === '推' ? 15 : 9);
    c = put(r, c + 1, m[2] + m[3], 11);
    c = put(r, c, ': ' + m[4], 3);
    put(r, c + m[5].length, m[6]);
  };
  const drawReading = () => {
    const a = st.art, f = fileOf(a), top = st.top, to = shownTo(f, top);
    let r = 0, n = top;
    if (top === 1) {
      const hd = (row, label, text) => { bar(row, ` ${label} `, 4); for (let x = 6; x < COLS; x++) lines[row][x].bg = 7; put(row, 6, ' ' + fit(text, 70), 0, 7); };
      hd(0, '作者', `${a.author} (暱稱${a.seed})`);
      put(0, 62, ' 看板 ', 15, 4); put(0, 68, ' ' + a.board, 0, 7);
      hd(1, '標題', f[2].replace(/^標題: /, ''));
      hd(2, '時間', f[3].replace(/^時間: /, ''));
      put(3, 0, '─'.repeat(39), 6);
      r = 4; n = SEP_IS_LINE ? 5 : 4;
    }
    for (; n <= to; n++, r++) drawLine(r, f[n]);
    const total = f.length - 1;
    const pages = Math.max(1, Math.ceil(total / (BODY - 1)));
    const page = Math.min(pages, Math.floor((top - 1) / (BODY - 1)) + 1);
    const pct = to >= total ? 100 : Math.floor((to / total) * 100);
    // like the real reader, the page total is unknown until the end has been shown once since entering
    if (to >= total) { st.sawEnd = true; st.drawn = total; }
    bar(23, `  瀏覽 第 ${to >= total ? pages : page}${st.sawEnd ? '/' + pages : ''} 頁 (${String(pct).padStart(3)}%)  目前顯示: 第 ${pad2(top)}~${pad2(to)} 行  (y)回應(X%)推文(h)說明(←)離開`);
    buf.cur_x = COLS - 1; buf.cur_y = ROWS - 1;
  };
  // Live mode: the last page, a banner, then comments as they arrive.
  const drawLive = () => {
    const rows = st.rows.slice(-BODY);
    rows.forEach((t, r) => { if (t === BANNER) bar(r, ' '.repeat(34) + t, 1); else drawLine(r, t); });
    const sec = Math.floor((Date.now() - st.t0) / 1000);
    bar(23, ` 實況中 ${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)} [+${st.count}]  (X)推文 (B)鈴聲[關閉] (T/M/S)調時 (←/q)離開   12/14 14:54`, 2);
    buf.cur_x = COLS - 1; buf.cur_y = ROWS - 1;
  };
  const BANNER = '實 況 開 始';
  const prompt = (r, text, value) => { clearRow(r); const c = put(r, 0, text + value, 15); buf.cur_x = c; buf.cur_y = r; };
  // Draws the screen a prompt sits on top of.
  const under = () => { const keep = st; st = keep.back; try { DRAW[st.name](); } finally { st = keep; } };
  const DRAW = {
    menu: drawMenu,
    list: drawList,
    boards: drawBoards,
    find: () => { under(); prompt(23, { '/': '搜尋標題: ', a: '搜尋作者: ', Z: '搜尋推文數高於多少 (<0則搜噓文數) 的文章: ' }[st.by], st.buf); },
    nohit: () => { under(); prompt(22, ' 找不到符合條件的文章。', ''); bar(23, '                         請按任意鍵繼續                         ', 2); },
    reading: drawReading,
    jump: () => { under(); prompt(23, '跳至第幾項: ', st.buf); },
    sboard: () => { under(); clearRow(1); clearRow(0); prompt(0, '【 選擇看板 】', ''); prompt(1, '請輸入看板名稱(按空白鍵自動搜尋): ', st.buf); },
    anykey: () => { put(8, 20, `歡迎來到 ${st.next.board} 板（模擬進板畫面）`, 14); bar(23, '                         請按任意鍵繼續                         ', 2); buf.cur_x = COLS - 1; buf.cur_y = ROWS - 1; },
    live: drawLive,
    svcdown: () => { under(); prompt(22, ' 實況服務暫時無法使用，請稍後再試。', ''); bar(23, '                         請按任意鍵繼續                         ', 2); },
    push: () => { under(); prompt(st.back.name === 'live' ? 22 : 23, '您覺得這篇文章 1.值得推薦 2.給它噓聲 3.只加→註解 [1]? ', ''); },
  };
  const draw = () => {
    const paint = (from, to) => { for (let r = from; r < to; r++) clearRow(r); };
    const done = () => { emit('app:term:screen-update'); emit('buf:viewUpdate'); };
    if (!SPLIT) { paint(0, ROWS); DRAW[st.name](); done(); return; }
    // two bursts: everything but the last row, then the last row
    const snapshot = lines[ROWS - 1].map((c) => Object.assign({}, c));
    const cur = [buf.cur_x, buf.cur_y];
    paint(0, ROWS); DRAW[st.name]();
    const fresh = lines[ROWS - 1].map((c) => Object.assign({}, c));
    const next = [buf.cur_x, buf.cur_y];
    lines[ROWS - 1].forEach((c, i) => Object.assign(c, snapshot[i]));
    [buf.cur_x, buf.cur_y] = cur;
    done();
    setTimeout(() => { lines[ROWS - 1].forEach((c, i) => Object.assign(c, fresh[i])); [buf.cur_x, buf.cur_y] = next; done(); }, 35);
  };

  // ---------- keys ----------
  const TOK = /\x1b\[(?:[ABCD]|[1-6]~)|[\s\S]/g;
  const enterBoard = (name) => { st = newList(name); };
  const leave = () => (st.hits ? { name: 'list', board: st.board, cnt: st.hits.length, hits: st.hits, idx: st.idx, up: st.up } : Object.assign(newList(st.board, st.idx), { up: st.up }));
  const HANDLE = {
    menu(k) {
      if (k === 'F' || k === 'f') st.sel = 'F';
      else if (k === 's') st = { name: 'sboard', back: st, buf: '' };
      else if (k === '\r' || k === '\x1b[C') { if (st.sel === 'F') st = { name: 'boards', items: FAVS, idx: 0, up: { name: 'menu' } }; else enterBoard('Lab'); }
    },
    boards(k) {
      const last = Math.max(0, st.items.length - 1), x = st.items[st.idx];
      const to = (i) => { st.idx = Math.max(0, Math.min(last, i)); };
      if (k === '\x1b[A') to(st.idx ? st.idx - 1 : last);
      else if (k === '\x1b[B') to(st.idx === last ? 0 : st.idx + 1);
      else if (k === '\x1b[5~') to(st.idx ? st.idx - PER : last);
      else if (k === '\x1b[6~') to(st.idx === last ? 0 : st.idx + PER); // wraps around at the end
      else if (k === '\x1b[1~') to(0);
      else if (k === '\x1b[4~') to(last);
      else if (k === '\x1b[D' || k === 'q') st = st.up;
      else if (k === 's') st = { name: 'sboard', back: st, buf: '' };
      else if ((k === '\x1b[C' || k === '\r') && x && x.dir) st = { name: 'boards', items: x.kids, idx: 0, up: st };
      else if ((k === '\x1b[C' || k === '\r') && x && BOARDS[x.name]) { const from = st; enterBoard(x.name); st.up = from; }
    },
    find(k) {
      if (k === '\r') {
        const b = BOARDS[st.back.board], q = st.buf.trim();
        const ok = { '/': (a) => `${a.reply ? 'Re: ' : ''}${a.title}`.toLowerCase().includes(q.toLowerCase()), a: (a) => a.author.toLowerCase() === q.toLowerCase(), Z: (a) => (a.score === '爆' ? 100 : Number(a.score) || 0) >= Number(q) }[st.by];
        const hits = q ? b.arts.filter((a) => !a.deleted && ok(a)) : [];
        if (!q) st = st.back;
        else if (!hits.length) st = { name: 'nohit', back: st.back };
        else st = { name: 'list', board: b.name, cnt: hits.length, hits, idx: hits.length - 1, up: st.back };
      } else if (k === '\b' || k === '\x7f') st.buf = st.buf.slice(0, -1);
      else if (k >= ' ') st.buf += k;
    },
    nohit() { st = st.back; },
    list(k) {
      const b = BOARDS[st.board];
      const size = () => rowsOf(st).length;
      // moving to another page reads the board again (new articles appear), moving within a page does not
      const go = (want) => {
        const before = pageTop(size(), st.idx);
        let idx = Math.max(0, Math.min(size() - 1, want));
        if (!st.hits && pageTop(size(), idx) !== before) { st.cnt = b.arts.length; idx = Math.max(0, Math.min(size() - 1, want)); }
        st.idx = idx;
      };
      if (k === '\x1b[A' || k === 'k') go(st.idx - 1);
      else if (k === '\x1b[B' || k === 'j') go(st.idx + 1);
      else if (k === '\x1b[5~') go(st.idx - PER);
      else if (k === '\x1b[6~' || k === ' ') go(st.idx + PER);
      else if (k === '\x1b[1~') go(0);
      else if (k === '\x1b[4~' || k === '$') go(Infinity);
      else if (k === '\x1b[D' || k === 'q') st = st.up || { name: 'menu' };
      else if (k === '\x1b[C' || k === '\r') { const a = rowsOf(st)[st.idx]; if (!a.deleted) st = { name: 'reading', board: st.board, idx: st.idx, art: a, top: 1, hits: st.hits, up: st.up }; }
      else if (k === '/' || k === 'a' || k === 'Z') st = { name: 'find', by: k, back: st, buf: '' };
      else if (/^[0-9]$/.test(k)) st = { name: 'jump', back: st, buf: k };
      else if (k === 's') st = { name: 'sboard', back: st, buf: '' };
      else if (k === 'X') st = { name: 'push', back: st };
    },
    jump(k) {
      if (k === '\r') { const n = parseInt(st.buf, 10); const back = st.back; if (back.hits) { back.idx = Math.max(0, Math.min(back.hits.length, n) - 1); st = back; } else st = n > 0 ? newList(back.board, Math.min(BOARDS[back.board].arts.length, n) - 1) : back; }
      else if (k === '\b' || k === '\x7f') st.buf = st.buf.slice(0, -1);
      else if (/^[0-9]$/.test(k)) st.buf += k;
    },
    sboard(k) {
      if (k === '\r') {
        const name = Object.keys(BOARDS).find((n) => n.toLowerCase() === st.buf.trim().toLowerCase());
        // in a list of boards that shows the board, the cursor only moves there
        const row = st.back.name === 'boards' ? st.back.items.findIndex((x) => x.name && x.name.toLowerCase() === st.buf.trim().toLowerCase()) : -1;
        if (row >= 0) { st = st.back; st.idx = row; } else if (name) { const next = newList(name); st = name === 'Sandbox' ? { name: 'anykey', next } : next; }
        else st = st.back;
      } else if (k === '\b' || k === '\x7f') st.buf = st.buf.slice(0, -1);
      else if (k.length === 1 && k >= ' ') st.buf += k;
    },
    anykey() { st = st.next; },
    push() { st = st.back; if (st.name === 'live') window.__sim.addPush(st.art.board, st.art.no, 1); },
    svcdown() { st = st.out; },
    live(k) { if (k === '\x1b[D' || k === 'q') st = leave(); else if (/^[xX%]$/.test(k)) st = { name: 'push', back: st }; },
    reading(k) {
      if (k === 'v' && q.get('nolive') === '2') { const back = st; st = { name: 'svcdown', back, out: leave() }; return; }
      if (k === 'v' && q.get('nolive') !== '1') {
        const f = fileOf(st.art), shown = st.drawn || f.length - 1;
        st = Object.assign({}, st, { name: 'live', t0: Date.now(), count: 0, rows: [...f.slice(Math.max(1, shown - BODY + 1), shown + 1), BANNER, ...f.slice(shown + 1)] });
        return;
      }
      const f = fileOf(st.art), mt = maxTop(f), atEnd = shownTo(f, st.top) >= f.length - 1;
      const back = () => { st = leave(); }; // the cursor keeps its row number, whatever is on that row now
      const to = (t) => { st.top = Math.max(1, Math.min(mt, t)); };
      const step = BODY - 1;
      if (k === '\x1b[D' || k === 'q') back();
      else if (k === '\x1b[A' || k === 'k') to(st.top - 1);
      else if (k === '\x1b[B' || k === 'j' || k === '\r') { if (atEnd) { if (k !== 'j') back(); } else to(st.top + 1); }
      else if (k === '\x1b[5~' || k === 'b') to(st.top - step);
      else if (k === '\x1b[6~' || k === ' ' || k === '\x1b[C') { if (atEnd) back(); else to(st.top === 1 ? 1 + firstPageLines() : st.top + step); }
      else if (k === '\x1b[1~' || k === '0') to(1);
      else if (k === '\x1b[4~' || k === '$') to(mt);
      else if (k === 'X' || k === '%') st = { name: 'push', back: st };
      else if (k === 's') st = { name: 'sboard', back: leave(), buf: '' };
    },
  };
  const app = Object.assign(emitter('app:'), {
    buf, connectState: 1, connectedUrl: { url: 'sim' }, options: {}, sent: [],
    site: { get pageState() { return ({ menu: 1, list: 2, reading: 3 })[st.name] || 0; } },
    send(str) {
      app.sent.push(str);
      if (app.connectState !== 1) return;
      setTimeout(() => {
        for (const k of String(str).match(TOK) || []) { if (k === '\x0c') continue; HANDLE[st.name](k); }
        draw();
      }, LAG);
    },
    connect() { app.connectState = 1; st = { name: 'menu' }; draw(); },
    setInputAreaFocus() { const t = document.getElementById('t'); if (t) t.focus(); },
  });
  window.app = app;
  const find = (board, no) => (typeof no === 'string' ? BOARDS[board].pinned[Number(no.slice(3))] : BOARDS[board].arts[no - 1]);
  window.__sim = {
    get state() { return st; }, boards: BOARDS, fileOf, rowsOf,
    drop() { app.connectState = 2; emit('app:term:screen-update'); },
    // test hooks: nothing is redrawn, exactly like activity by other users
    addPush(board, no, count = 1) { const a = find(board, no), f = fileOf(a); for (let i = 0; i < count; i++) f.push(pushLine(a, a.pushes++)); a.score = a.pushes > 99 ? '爆' : String(a.pushes); if (st.name === 'live' && st.art === a) { st.rows.push(...f.slice(-count)); st.count += count; draw(); } return f.length - 1; },
    // pushes with the given texts (one push each)
    addPushText(board, no, texts) { const a = find(board, no), f = fileOf(a); for (const t of texts) f.push(pushLine(a, a.pushes++, t)); a.score = a.pushes > 99 ? '爆' : String(a.pushes); if (st.name === 'live' && st.art === a) { st.rows.push(...f.slice(-texts.length)); st.count += texts.length; draw(); } return f.length - 1; },
    // a message from another user lands in the live stream
    message(text) { if (st.name === 'live') { st.rows.push(text); draw(); } },
    addPost(board, count = 1) { const b = BOARDS[board]; for (let i = 0; i < count; i++) b.arts.push(mkArticle(board, b.arts.length + 1, b.arts.length + 1, true)); return b.arts.length; },
    removePost(board, no) { const b = BOARDS[board]; b.arts.splice(no - 1, 1); b.arts.forEach((a, i) => { a.no = i + 1; }); },
    editBody(board, no, extra = 2) { const f = fileOf(find(board, no)); for (let i = 0; i < extra; i++) f.splice(6, 0, '（補充一行）'); },
  };
  setInterval(() => { if (st.name === 'live') draw(); }, 1000); // its clock
  if (q.get('live') === '1') {
    setInterval(() => window.__sim.addPush('Lab', BOARDS.Lab.arts.length), 2000);
    setInterval(() => window.__sim.addPost('Lab'), 25000);
  }

  // ---------- keyboard: the hidden input the real site also uses ----------
  const KEYS = { ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D', Home: '\x1b[1~', End: '\x1b[4~', PageUp: '\x1b[5~', PageDown: '\x1b[6~', Enter: '\r', Backspace: '\b', Escape: '\x1b', Tab: '\t' };
  window.addEventListener('keydown', (e) => {
    const t = document.getElementById('t');
    if (!t || document.activeElement !== t) return;
    if (app.connectState === 2) { if (e.key === 'Enter') app.connect(); return; }
    let seq = KEYS[e.key] || '';
    if (!seq && e.key.length === 1) {
      if (e.ctrlKey) seq = String.fromCharCode(e.key.toUpperCase().charCodeAt(0) - 64);
      else if (!e.altKey && !e.metaKey) seq = e.key;
    }
    if (seq) { e.preventDefault(); app.send(seq); }
  });
  document.addEventListener('DOMContentLoaded', () => { draw(); app.setInputAreaFocus(); });
})();
