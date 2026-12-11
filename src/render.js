// Turns normalised posts into "source code": arrays of lines, each a list of
// syntax tokens. Two dialects (TypeScript / Python) share one generator.
// Token: { cls, text, act?, ... }   Line: { ind, toks, kind? }
(() => {
  'use strict';
  const T = globalThis.TVSC;
  const k = (cls, text, extra) => (extra ? Object.assign({ cls, text }, extra) : { cls, text });
  const L = (ind, toks, extra) => Object.assign({ ind, toks: toks || [] }, extra);
  const joinToks = (parts) => parts.flatMap((p, i) => (i ? [k('p', ', '), ...p] : p));
  const snake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

  const DIALECTS = {
    ts: {
      id: 'ts', name: 'TypeScript', unit: 2, cmt: '// ',
      header: () => [
        L(0, [k('ctl', 'import'), k('p', ' { '), k('var', 'feed'), k('p', ', '), k('var', 'thread'), k('p', ', '), k('kw', 'type'), k('p', ' '), k('type', 'Post'), k('p', ' } '), k('ctl', 'from'), k('p', ' '), k('str', '"@core/timeline"'), k('p', ';')]),
        L(0),
      ],
      open: (obj, fn) => [k('var', obj), k('p', '.'), k('fn', fn), k('p', '({')],
      close: '});',
      key: (name) => [k('prop', name), k('p', ': ')],
      textOpen: '`', textClose: '`',
      nestOpen: () => [k('p', '{')], nestClose: '}',
      stats: (pairs) => [k('p', '{ '), ...joinToks(pairs.map(([n, v]) => [k('prop', n), k('p', ': '), k('num', String(v))])), k('p', ' }')],
    },
    py: {
      id: 'py', name: 'Python', unit: 4, cmt: '# ',
      header: () => [
        L(0, [k('ctl', 'from'), k('p', ' '), k('type', 'core.timeline'), k('p', ' '), k('ctl', 'import'), k('p', ' feed, thread, '), k('type', 'Post'), k('p', ', '), k('type', 'Stats')]),
        L(0),
      ],
      open: (obj, fn) => [k('var', obj), k('p', '.'), k('fn', fn === 'push' ? 'append' : fn), k('p', '('), k('type', 'Post'), k('p', '(')],
      close: '))',
      key: (name) => [k('var', snake(name)), k('p', '=')],
      textOpen: '"""', textClose: '"""',
      nestOpen: () => [k('type', 'Post'), k('p', '(')], nestClose: ')',
      stats: (pairs) => [k('type', 'Stats'), k('p', '('), ...joinToks(pairs.map(([n, v]) => [k('var', n), k('p', '='), k('num', String(v))])), k('p', ')')],
    },
  };

  // Post body text: keep it as one string token run, but make URLs and @mentions clickable.
  const RICH = /(https?:\/\/[^\s]+)|(?<![\w@.])@([\w.]*\w)/g;
  const rich = (line) => {
    const out = [];
    let last = 0, m;
    RICH.lastIndex = 0;
    while ((m = RICH.exec(line))) {
      if (m.index > last) out.push(k('str', line.slice(last, m.index)));
      if (m[1]) out.push(k('str', m[1], { act: 'href', href: m[1] }));
      else out.push(k('str', m[0], { act: 'user', user: m[2] }));
      last = m.index + m[0].length;
    }
    if (last < line.length) out.push(k('str', line.slice(last)));
    return out;
  };

  const mediaExt = (m) => (m.type === 'video' ? 'mp4' : 'jpg');
  T.mediaName = (m, i) => `${i + 1}.${mediaExt(m)}`;

  const fields = (p, d, ind, ctx, out) => {
    const u = p.user || { username: 'unknown' };
    const kv = (name, val, cmt) =>
      out.push(L(ind, [...d.key(name), ...val, k('p', ','), ...(cmt ? [k('cmt', '  ' + d.cmt + cmt)] : [])]));

    const note = [u.name && u.name !== u.username ? u.name : '', u.verified ? '✓' : '', p.pinned ? 'pinned' : ''].filter(Boolean).join(' ');
    kv('author', [k('str', `"${u.username}"`, { act: 'user', user: u.username })], note);
    if (p.replyTo) kv('replyTo', [k('str', `"${p.replyTo}"`, { act: 'user', user: p.replyTo })]);
    if (p.topic) kv('topic', [k('str', `"${p.topic}"`)]);
    if (p.ts) kv('at', [k('str', `"${T.fmtDate(p.ts)}"`)]);

    if (p.repostOf) {
      out.push(L(ind, [...d.key('repost'), ...d.nestOpen()]));
      fields(p.repostOf, d, ind + 1, ctx, out);
      out.push(L(ind, [k('p', d.nestClose + ',')]));
    }
    if (p.text) {
      const lines = p.text.replace(/\r/g, '').split('\n');
      if (lines.length === 1) kv('text', [k('str', '"'), ...rich(lines[0]), k('str', '"')]);
      else {
        out.push(L(ind, [...d.key('text'), k('str', d.textOpen)]));
        for (const ln of lines) out.push(L(ind + 1, rich(ln)));
        out.push(L(ind, [k('str', d.textClose), k('p', ',')]));
      }
    }
    if (p.media && p.media.length) {
      out.push(L(ind, [...d.key('media'), k('p', '[')]));
      p.media.forEach((m, i) => {
        const dims = m.w && m.h ? `${m.w}×${m.h}` : '';
        out.push(L(ind + 1, [
          k('str', `"./media/${p.code}/${T.mediaName(m, i)}"`, { act: 'media', post: p, idx: i }),
          k('p', ','),
          ...(dims ? [k('cmt', '  ' + d.cmt + dims)] : []),
        ]));
      });
      if (ctx.img === 'inline') out.push(L(ind + 1, [], { kind: 'thumbs', post: p }));
      out.push(L(ind, [k('p', '],')]));
    }
    if (p.link) kv('link', [k('str', `"${p.link.url}"`, { act: 'href', href: p.link.url })], p.link.title.replace(/\s+/g, ' ').slice(0, 70));
    if (p.quoted) {
      out.push(L(ind, [...d.key('quote'), ...d.nestOpen()]));
      fields(p.quoted, d, ind + 1, ctx, out);
      out.push(L(ind, [k('p', d.nestClose + ',')]));
    }
    const pairs = [['likes', p.likes], ['replies', p.replies], ['reposts', p.reposts], ['shares', p.shares]].filter((x) => x[1] != null);
    if (pairs.length) kv('stats', d.stats(pairs));
  };

  // GitLens-style annotation above each post: who / when / jump to the thread.
  const lens = (p) => {
    const u = (p.user && p.user.username) || 'unknown';
    const n = p.replies;
    return [
      k('lens', `${u}, ${T.rel(p.ts)}`),
      k('lens', ' | '),
      k('lens', n == null ? 'open thread' : `${n} ${n === 1 ? 'reply' : 'replies'}`, { act: 'thread', post: p }),
      k('lens', ' | '),
      k('lens', 'open in new window', { act: 'newtab', post: p }),
    ];
  };

  const callee = (route, sec, p) => {
    if (route.type === 'thread') {
      if (sec === 'main') return ['thread', p.code === route.code ? 'root' : 'push'];
      if (sec === 'related') return ['related', 'push'];
      return ['thread', 'reply'];
    }
    if (route.type === 'profile') return ['posts', 'push'];
    if (route.type === 'search') return ['results', 'push'];
    return ['feed', 'push'];
  };

  T.render = {
    dialect: (id) => DIALECTS[id] || DIALECTS.ts,
    dialects: Object.keys(DIALECTS),

    header(route, user, d) {
      const out = d.header();
      const c = (s) => out.push(L(0, [k('cmt', d.cmt + s)]));
      if (route.type === 'profile') {
        c(`@${route.user}` + (user && user.name ? ` · ${user.name}` : '') + (user && user.verified ? ' ✓' : ''));
        if (user) {
          if (user.followers != null) c(`${user.followers.toLocaleString('en-US')} followers`);
          for (const ln of (user.bio || '').split('\n')) if (ln.trim()) c(ln);
          for (const url of user.links || []) out.push(L(0, [k('cmt', d.cmt), k('cmt', url, { act: 'href', href: url })]));
        }
        out.push(L(0));
      } else if (route.type === 'search') {
        c(`query: ${JSON.stringify(route.q || '')}`);
        out.push(L(0));
      }
      return out;
    },

    divider(sec, d) {
      const label = sec === 'related' ? 'related' : 'replies';
      return [L(0, [k('cmt', `${d.cmt}── ${label} ${'─'.repeat(48)}`)]), L(0)];
    },

    group(g, ctx) {
      const out = [];
      g.items.forEach((p, i) => {
        const [obj, fn] = callee(ctx.route, g.sec, p);
        // follow-ups inside a reply chain are nested one level under the first reply
        const ind = g.sec === 'replies' && i > 0 ? 1 : 0;
        out.push(L(ind, lens(p), { kind: 'lens' }));
        out.push(L(ind, ctx.d.open(obj, fn)));
        fields(p, ctx.d, ind + 1, ctx, out);
        out.push(L(ind, [k('p', ctx.d.close)]));
        out.push(L(0));
      });
      return out;
    },
  };

  // ---------- tiny highlighter for the static (decoy) documents ----------
  const TS_RE = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(\d[\d_.]*)\b|\b(import|from|export|return|if|else|for|while|do|await|yield|try|catch|throw|break|continue|default|of|in)\b|\b(const|let|var|function|class|interface|type|extends|implements|async|private|public|readonly|static|this|super|new|null|undefined|true|false|void|typeof|keyof|as)\b|\b([A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*)\b|\b([A-Z][A-Z0-9_]+)\b|\b([a-zA-Z_$][\w$]*)(?=\s*[(<](?!\/))|\b([a-zA-Z_$][\w$]*)\b/g;
  const TS_CLS = [null, 'cmt', 'str', 'num', 'ctl', 'kw', 'type', 'cst', 'fn', 'var'];
  const JSON_RE = /("(?:[^"\\]|\\.)*")(\s*:)?|\b(-?\d[\d.]*)\b|\b(true|false|null)\b/g;

  const scan = (line, re, pick) => {
    const toks = [];
    let last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(line))) {
      if (m.index > last) toks.push(k('p', line.slice(last, m.index)));
      toks.push(...pick(m));
      last = m.index + m[0].length;
      if (!m[0].length) re.lastIndex++;
    }
    if (last < line.length) toks.push(k('p', line.slice(last)));
    return toks;
  };

  T.highlight = (text, lang) =>
    text.split('\n').map((line) => {
      const trimmed = line.trim();
      if (lang === 'ts') {
        if (/^(\/\*\*|\*\/|\*( |$))/.test(trimmed)) return L(0, [k('cmt', line)]);
        return L(0, scan(line, TS_RE, (m) => { for (let i = 1; i < TS_CLS.length; i++) if (m[i] != null) return [k(TS_CLS[i], m[0])]; return [k('p', m[0])]; }));
      }
      if (lang === 'json') {
        return L(0, scan(line, JSON_RE, (m) => {
          if (m[1] != null) return m[2] ? [k('prop', m[1]), k('p', m[2])] : [k('str', m[1])];
          return [k(m[3] != null ? 'num' : 'kw', m[0])];
        }));
      }
      if (lang === 'md') {
        if (/^#{1,6} /.test(line)) return L(0, [k('kw', line)]);
        return L(0, scan(line, /`[^`]+`/g, (m) => [k('str', m[0])]));
      }
      return L(0, [k('p', line)]);
    });
})();
