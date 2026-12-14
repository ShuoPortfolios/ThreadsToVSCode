// Threads URL <-> editor file mapping.
(() => {
  'use strict';
  const T = globalThis.TVSC;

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
})();
