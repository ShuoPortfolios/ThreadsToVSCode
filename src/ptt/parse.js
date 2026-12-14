// Pure screen parsers for PTT (no DOM, so they can be unit-tested with captured screens).
// Input is the rows ptt/hook.js sends: each row a list of runs [fg, bg, flags, text].
// The article list is cut by terminal column, not by regex: fields touch each other on
// screen ("+1412/13" is 14 pushes on 12/13).
(() => {
  'use strict';
  const T = (globalThis.TVSC = globalThis.TVSC || {});

  // runs -> { text, chars, cols }; cols[i] is the terminal column chars[i] starts at.
  const row = (runs) => {
    const chars = [], cols = [];
    let c = 0;
    for (const run of runs || []) {
      const w = run[2] & 1 ? 2 : 1;
      for (const ch of run[3]) { chars.push(ch); cols.push(c); c += w; }
    }
    return { chars, cols, text: chars.join('').replace(/\s+$/, '') };
  };
  // Text occupying terminal columns [c0, c1).
  const at = (r, c0, c1) => {
    let s = '';
    for (let i = 0; i < r.chars.length; i++) {
      const c = r.cols[i];
      if (c >= c0 && (c1 == null || c < c1)) s += r.chars[i];
    }
    return s;
  };

  // Terminal column of the last non-blank character of a row (-1 for an empty row).
  const endCol = (r) => {
    for (let i = r.chars.length - 1; i >= 0; i--) if (r.chars[i].trim()) return r.cols[i];
    return -1;
  };

  // ---------- article list ----------
  // col 0 cursor | 1-6 number | 8 mark | 9-10 pushes | 11-15 date | 17-28 author | 30.. title
  const score = (s) => {
    if (!s) return null;
    if (s === '爆') return 100;
    if (s === 'XX') return -100;
    const x = s.match(/^X(\d)$/);
    if (x) return -10 * Number(x[1]);
    return /^\d+$/.test(s) ? Number(s) : null;
  };
  const list = (rows) => {
    const n = rows.length;
    if (n < 6) return null;
    // "看板《X》" is a board, "系列《X》" the result of a search in it (with its own numbering)
    const m = rows[0].text.match(/(看板|系列)《([\w.-]+)》/);
    if (!m || !/編號/.test(rows[2].text) || !/作\s*者/.test(rows[2].text)) return null;
    const last = rows[n - 1].text, select = m[1] === '系列';
    // a prompt replaces the last row: then the list is not what has the keyboard
    if (!/^\s*(文章列表|系列文章|文章選讀)/.test(last) && !(select && (last.match(/\([^()\s]+\)\S/g) || []).length >= 3)) return null;
    const entries = [];
    for (let r = 3; r < n - 1; r++) {
      const rw = rows[r];
      const date = at(rw, 11, 16).trim();
      if (!/^\d{1,2}\/\d{2}$/.test(date)) continue;
      const lead = at(rw, 0, 8);
      const id = lead.replace(/^[>●]/, '').trim();
      const no = /^\d+$/.test(id) ? Number(id) : null;
      const author = at(rw, 17, 29).trim();
      const rest = at(rw, 30).replace(/\s+$/, '');
      const km = rest.match(/^(□|R:|=R:|轉|◇|◆)\s*(.*)$/);
      const kind = km ? km[1] : '';
      const raw = km ? km[2] : rest.trim();
      const title = (kind === 'R:' || kind === '=R:' ? 'Re: ' : kind === '轉' ? 'Fw: ' : '') + raw;
      entries.push({
        row: r, no, pinned: no == null, author, date, title,
        mark: at(rw, 8, 9).trim(), score: score(at(rw, 9, 11).trim()),
        deleted: author === '-',
        key: no != null ? '#' + no : `pin:${author}:${raw}`,
        cursor: /^[>●]/.test(lead),
      });
    }
    return {
      board: m[2], select,
      desc: rows[0].text.replace(/^\s*【[^】]*】/, '').replace(/(看板|系列)《[^》]*》.*$/, '').trim(),
      online: ((rows[2].text.match(/人氣:\s*(\d+)/) || [])[1]) || '',
      entries,
    };
  };

  // ---------- list of boards (favourites, a class, all boards) ----------
  // Cut at the columns where the header row puts its labels. A favourites list can also hold
  // folders ("MyFavFolder  目錄 □name") and separators ("------------").
  const colOf = (r, re) => { const m = r.text.match(re); return m ? r.cols[[...r.text.slice(0, m.index)].length] : -1; };
  const boardList = (rows) => {
    const n = rows.length;
    if (n < 6) return null;
    const hd = rows[2];
    const cName = colOf(hd, /看\s*板/), cClass = colOf(hd, /類\s*別/), cDesc = colOf(hd, /中\s*文\s*敘\s*述/), cHot = colOf(hd, /人\s*氣/);
    if (cName < 4 || cClass < cName || cDesc < cClass) return null;
    const items = [];
    for (let r = 3; r < n - 1; r++) {
      const rw = rows[r];
      const name = at(rw, cName, cClass).trim();
      if (!name) continue;
      const lead = at(rw, 0, cName);
      const it = { row: r, cursor: /^\s*[>●]/.test(lead), no: Number((lead.match(/\d+/) || [0])[0]) };
      if (/^-{6,}$/.test(name)) it.type = 'line';
      else if (/^MyFavFolder/.test(name)) { it.type = 'folder'; it.name = at(rw, cClass).replace(/^[^□]*□?/, '').trim(); }
      else if (/^[A-Za-z0-9][\w.-]*$/.test(name)) {
        it.type = 'board'; it.name = name; it.cls = at(rw, cClass, cDesc).replace(/[◎Σ＠\s]+$/, '').trim();
        it.desc = at(rw, cDesc, cHot > 0 ? cHot : undefined).trim();
      } else continue;
      items.push(it);
    }
    return { items, full: items.length >= n - 4 };
  };
  const isMenu = (rows) => /主功能表/.test(rows[0] ? rows[0].text : '');
  // "搜尋標題: abc" on the last row -> { type, q }
  const searchPrompt = (text) => {
    const m = text.match(/^\s*(搜尋|增加條件)\s*(作者|標題|推文數)[^:：]*[:：]\s*(.*)$/);
    return m ? { type: { '作者': 'by', '標題': 'title', '推文數': 'score' }[m[2]], more: m[1] === '增加條件', q: m[3].trim() } : null;
  };

  // ---------- article ----------
  // "第 1 頁" has no "/145" until the reader has seen the end of the article once since entering it.
  const STATUS = /瀏覽\s*第\s*(\d+)(?:\/(\d+))?\s*頁\s*\(\s*(\d+)%\)\s*(?:目前顯示|顯示範圍):\s*第\s*0*(\d+)~0*(\d+)\s*行/;
  const PUSH = /^(推|噓|→)\s*([A-Za-z0-9]+)\s*:\s?(.*?)(?:\s+(\d{1,3}(?:\.\d{1,3}){3}))?\s+(\d{2}\/\d{2}(?:\s+\d{2}:\d{2})?)\s*$/;
  const line = (text) => {
    const p = text.match(PUSH);
    if (p) return { type: 'push', tag: p[1], user: p[2], text: p[3], time: p[5], raw: text };
    if (/^※/.test(text)) return { type: 'sys', text };
    if (/^[:>]( |$)/.test(text)) return { type: 'quote', text };
    return { type: 'body', text };
  };
  const reading = (rows) => {
    const n = rows.length;
    const s = n ? rows[n - 1].text.match(STATUS) : null;
    if (!s) return null;
    const status = { page: +s[1], pages: s[2] ? +s[2] : 0, pct: +s[3], from: +s[4], to: +s[5] };
    const body = rows.slice(0, n - 1);
    let header = null, skip = 0, shift = 1;
    if (status.from === 1) {
      const a = body[0] && body[0].text.match(/^\s*作者\s+(\S+)\s*(?:\((.*)\))?\s*(?:看板\s+(\S+))?\s*$/);
      const t = body[1] && body[1].text.match(/^\s*標題\s+(.*)$/);
      const d = body[2] && body[2].text.match(/^\s*時間\s+(.*)$/);
      if (a && t) {
        header = { author: a[1], nick: a[2] || '', board: a[3] || '', title: t[1].trim(), time: d ? d[1].trim() : '' };
        skip = 3;
        // The reader draws a rule under the header. When it is not a line of the article the
        // first page shows one line fewer than it has rows ("第 1~22 行" on 23 rows); when
        // the range covers every row, the rule stands for line 4.
        if (body[3] && /^─+$/.test(body[3].text.replace(/\s/g, ''))) {
          skip = 4;
          shift = status.to >= body.length ? 1 : 0;
        }
      }
    }
    let no = status.from === 1 ? skip + shift : status.from;
    const first = no;
    // More rows than lines: a long line was wrapped onto the next row (marked with a
    // trailing backslash in the last columns). Join such rows back into one line.
    let spare = (body.length - skip) - (status.to - no + 1);
    const lines = [];
    for (let i = skip; i < body.length && no <= status.to; i++) {
      let text = body[i].text;
      while (spare > 0 && i + 1 < body.length && /\\$/.test(text) && endCol(body[i]) >= 77) {
        text = text.slice(0, -1) + body[++i].text;
        spare--;
      }
      lines.push(Object.assign({ n: no++ }, line(text)));
    }
    return { status, header, lines, first: status.from === 1 ? first : null };
  };

  // ---------- live mode of the article reader ----------
  // The end of the article, a banner, then every comment as it arrives, scrolling; the last row
  // is " 實況中 00:05 [+1]". A prompt (commenting) is drawn above that row and takes the cursor.
  const BANNER = /^\s*實\s*況\s*開\s*始\s*$/;
  const watch = (rows, cur) => {
    const n = rows.length;
    const m = n ? rows[n - 1].text.match(/^\s*實況中\s+-?\d+:\d+\s*\[\+(\d+)\]/) : null;
    if (!m || (cur && cur[1] !== n - 1)) return null;
    const texts = rows.slice(0, n - 1).map((r) => r.text);
    while (texts.length && !texts[texts.length - 1]) texts.pop();
    return { count: Number(m[1]), texts, banner: texts.findIndex((t) => BANNER.test(t)) };
  };
  // Rows that were added below `prev` when the screen became `cur` (it may have scrolled),
  // or null when the two have nothing in common.
  const appended = (prev, cur) => {
    for (let k = 0; k < prev.length; k++) {
      const keep = prev.length - k;
      if (keep > cur.length) continue;
      let i = 0;
      while (i < keep && prev[k + i] === cur[i]) i++;
      if (i === keep) return cur.slice(keep);
    }
    return prev.length ? null : cur.slice();
  };

  T.pttParse = { row, at, list, boardList, isMenu, searchPrompt, reading, watch, appended, line };
})();
