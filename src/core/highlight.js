// Tiny syntax highlighter for the static (decoy) documents.
// Token: { cls, text }   Line: { ind, toks }
(() => {
  'use strict';
  const T = globalThis.TVSC;
  const k = (cls, text) => ({ cls, text });
  const L = (ind, toks) => ({ ind, toks: toks || [] });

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
