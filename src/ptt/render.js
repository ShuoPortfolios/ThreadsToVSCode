// PTT data -> "source code" lines for the editor (same token/line shape as threads/render.js).
// A board is one file with one call per article. An article is one file in which every line
// of the article is one editor line, so it can be filled in page by page, in any order.
// Token: { cls, text, act?, ... }   Line: { ind, toks, kind? }
(() => {
  'use strict';
  const T = globalThis.TVSC;
  const k = (cls, text, extra) => (extra ? Object.assign({ cls, text }, extra) : { cls, text });
  const p = (text) => k('p', text);
  const L = (ind, toks, extra) => Object.assign({ ind, toks: toks || [] }, extra);
  const str = (s) => k('str', `"${s}"`);
  const num = (n) => k('num', String(n));
  // [a, b, c] -> a, b, c
  const join = (groups, sep) => groups.flatMap((g, i) => (i ? [p(sep), ...g] : g));

  // Text with clickable URLs, kept in one colour. A URL ends at the first non-ASCII
  // character: pushes often run straight into Chinese text or full-width punctuation.
  const URL_RE = /https?:\/\/[^\s"'`<>\u0080-\uffff]+/g;
  const rich = (text, cls) => {
    const out = [];
    let last = 0, m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(text))) {
      if (m.index > last) out.push(k(cls, text.slice(last, m.index)));
      out.push(k(cls, m[0], { act: 'href', href: m[0] }));
      last = m.index + m[0].length;
    }
    if (last < text.length || !out.length) out.push(k(cls, text.slice(last)));
    return out;
  };

  // A link that can be previewed on hover: { type: 'image' | 'video', src } or null.
  // Image hosts are recognised by the file name; imgur page links point at a single image
  // whose file is on i.imgur.com. Albums, galleries and other pages are not previews.
  const IMG_EXT = /\.(?:jpe?g|png|gif|webp|avif|bmp)$/i;
  const VID_EXT = /\.(?:mp4|webm)$/i;
  const media = (href) => {
    let u;
    try { u = new URL(String(href).replace(/[)\].,;:!?]+$/, '')); } catch (e) { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    u.protocol = 'https:'; // the page is https: plain http media would be blocked or upgraded anyway
    const host = u.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
    if (host === 'imgur.com' || host === 'i.imgur.com') {
      const m = /^\/([A-Za-z0-9]{5,8})(?:\.([A-Za-z0-9]+))?$/.exec(u.pathname);
      if (!m) return null;
      const ext = (m[2] || '').toLowerCase();
      if (ext === 'gifv' || VID_EXT.test('.' + ext)) return { type: 'video', src: `https://i.imgur.com/${m[1]}.mp4` };
      if (!ext || IMG_EXT.test('.' + ext)) return { type: 'image', src: `https://i.imgur.com/${m[1]}.${ext || 'jpg'}` };
      return null;
    }
    if (IMG_EXT.test(u.pathname) || /^(?:jpe?g|png|webp)$/i.test(u.searchParams.get('format') || '')) return { type: 'image', src: u.href };
    if (VID_EXT.test(u.pathname)) return { type: 'video', src: u.href };
    return null;
  };

  const PUSH_FN = { '推': 'yea', '噓': 'nay', '→': 'say' };

  const DIALECTS = {
    ts: {
      id: 'ts', name: 'TypeScript', unit: 2, cmt: '// ', end: ';', gap: ' ',
      imp: (names) => [k('ctl', 'import'), p(' { '), ...join(names, ', '), p(' } '), k('ctl', 'from'), p(' '), k('str', '"@core/boards"'), p(';')],
      typeName: (n) => [k('kw', 'type'), p(' '), k('type', n)],
      // board.push({ a: 1, b: "x" });
      call: (obj, fn, fields) => [k('var', obj), p('.'), k('fn', fn), p('({ '), ...join(fields.map(([n, v]) => [k('prop', n), p(': '), ...v]), ', '), p(' });')],
      openDecl: () => [k('kw', 'export'), p(' '), k('kw', 'const'), p(' '), k('cst', 'post'), p(' = '), k('var', 'thread'), p('.'), k('fn', 'open'), p('({')],
      field: (n, v) => [k('prop', n), p(': '), ...v, p(',')],
      closeDecl: '});',
      bodyOpen: () => [k('var', 'thread'), p('.'), k('fn', 'body'), p('('), k('str', '`')],
      bodyClose: () => [k('str', '`'), p(');')],
    },
    py: {
      id: 'py', name: 'Python', unit: 4, cmt: '# ', end: '', gap: '  ',
      imp: (names) => [k('ctl', 'from'), p(' '), k('type', 'core.boards'), p(' '), k('ctl', 'import'), p(' '), ...join(names, ', ')],
      typeName: (n) => [k('type', n)],
      // board.append(Post(a=1, b="x"))
      call: (obj, fn, fields) => [k('var', obj), p('.'), k('fn', fn === 'push' ? 'append' : fn), p('('), k('type', 'Post'), p('('), ...join(fields.map(([n, v]) => [k('var', n), p('='), ...v]), ', '), p('))')],
      openDecl: () => [k('cst', 'post'), p(' = '), k('var', 'thread'), p('.'), k('fn', 'open'), p('(')],
      field: (n, v) => [k('var', n), p('='), ...v, p(',')],
      closeDecl: ')',
      bodyOpen: () => [k('var', 'thread'), p('.'), k('fn', 'body'), p('('), k('str', '"""')],
      bodyClose: () => [k('str', '"""'), p(')')],
    },
  };

  T.pttRender = {
    media,
    dialect: (id) => DIALECTS[id] || DIALECTS.ts,
    dialects: Object.keys(DIALECTS),

    // ---------- board file ----------
    boardHead(b, d) {
      return [
        L(0, d.imp([[k('var', 'board')], d.typeName('Post')])),
        L(0),
        L(0, [k('cmt', d.cmt + [b.find ? b.find.board : b.name, b.desc, b.online ? `${b.online} online` : ''].filter(Boolean).join(' · '))]),
        L(0),
      ];
    },
    entry(e, d) {
      if (e.deleted) return L(0, [k('cmt', `${d.cmt}${e.no != null ? e.no + ' ' : ''}${e.title}`)]);
      const open = { act: 'open', key: e.key };
      const fields = [];
      if (e.no != null) fields.push(['id', [k('num', String(e.no), open)]]);
      fields.push(['by', [str(e.author)]], ['at', [str(e.date)]]);
      if (e.score != null) fields.push(['score', [num(e.score)]]);
      if (e.mark) fields.push(['flag', [str(e.mark)]]);
      fields.push(['title', [k('str', `"${e.title}"`, open)]]);
      return L(0, d.call('board', e.pinned ? 'pin' : 'push', fields));
    },
    // Entries from..to of a board are not loaded.
    boardGap(from, to, d) {
      const n = to - from + 1;
      return L(0, [k('cmt', `${d.cmt}… ${n} earlier ${n === 1 ? 'entry' : 'entries'} (${from}-${to}) not loaded - click or scroll here to load`, { act: 'jump', no: to })], { kind: 'gap' });
    },

    // ---------- article file ----------
    threadHead(t, d) {
      const hd = t.header || {};
      const e = t.entry || {};
      const out = [L(0, d.imp([[k('var', 'thread')]])), L(0), L(0, d.openDecl())];
      const f = (n, v, note) => out.push(L(1, [...d.field(n, v), ...(note ? [k('cmt', d.gap + d.cmt + note)] : [])]));
      f('board', [str(t.board)]);
      if (e.no != null) f('id', [num(e.no)]);
      f('author', [str(hd.author || e.author || '')], hd.nick);
      f('title', [str(hd.title || e.title || '')]);
      if (hd.time || e.date) f('at', [str(hd.time || e.date)]);
      out.push(L(0, [p(d.closeDecl)]), L(0));
      return out;
    },
    // One article line (push, system note, quote, or a line of body text inside a
    // bodyOpen/bodyClose pair).
    line(ln, d) {
      if (ln.type === 'push') {
        return L(0, [
          k('var', 'thread'), p('.'), k('fn', PUSH_FN[ln.tag] || 'say'), p('('),
          str(ln.user), p(',' + ' '.repeat(Math.max(1, 13 - ln.user.length))),
          k('str', '"'), ...rich(ln.text, 'str'), k('str', '"'), p(')' + d.end),
          k('cmt', d.gap + d.cmt + ln.time),
        ]);
      }
      if (ln.type === 'sys' || ln.type === 'quote') return L(0, [k('cmt', d.cmt), ...rich(ln.text, 'cmt')]);
      return L(1, ln.text ? rich(ln.text, 'str') : []);
    },
    blank: () => L(0),
    bodyOpen: (d) => L(0, d.bodyOpen()),
    bodyClose: (d) => L(0, d.bodyClose()),
    // Lines from..to of an article are not loaded (to == null: everything after from - 1).
    gap(from, to, d) {
      const what = to == null ? 'more below' : from === to ? `line ${from}` : `lines ${from}-${to}`;
      return L(0, [k('cmt', `${d.cmt}… ${what} not loaded - click or scroll here to load`, { act: 'load', from, to })], { kind: 'gap' });
    },
    note: (text, d) => L(0, [k('cmt', d.cmt + text)]),
  };
})();
