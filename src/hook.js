// Runs in the page's MAIN world at document_start.
// Captures the post data Threads itself loads (SSR-embedded JSON + GraphQL XHR/fetch
// responses), normalises it and hands it to the UI (isolated world) via postMessage.
// It never issues requests of its own.
(() => {
  'use strict';
  if (window.__tvscHooked) return;
  Object.defineProperty(window, '__tvscHooked', { value: true });

  // ---------- normalisation ----------
  const isPost = (n) =>
    !!n && typeof n === 'object' && typeof n.code === 'string' && !!n.user &&
    typeof n.user.username === 'string' && ('text_post_app_info' in n || 'caption' in n);

  const isProfile = (n) => typeof n.username === 'string' && 'biography' in n;

  const bestImage = (iv) => {
    const c = ((iv && iv.candidates) || []).filter((x) => x && x.url);
    if (!c.length) return null;
    const sorted = [...c].sort((a, b) => (b.width || 0) - (a.width || 0));
    const full = sorted[0];
    // smallest candidate that is still >= 240px wide and not a cropped (different aspect) variant
    const ratio = full.width && full.height ? full.width / full.height : 0;
    const sameShape = (x) => !ratio || !x.width || !x.height || Math.abs(x.width / x.height - ratio) / ratio < 0.06;
    const thumb = [...sorted].reverse().find((x) => (x.width || 0) >= 240 && sameShape(x)) || full;
    return { url: full.url, w: full.width || 0, h: full.height || 0, thumb: thumb.url };
  };

  const mediaOf = (m) => {
    if (!m) return null;
    const img = bestImage(m.image_versions2);
    const vid = (m.video_versions || []).find((v) => v && v.url);
    if (vid) {
      return { type: 'video', url: vid.url, thumb: img ? img.thumb : '', poster: img ? img.url : '',
        w: m.original_width || (img && img.w) || 0, h: m.original_height || (img && img.h) || 0 };
    }
    if (img) return { type: 'image', url: img.url, thumb: img.thumb, w: img.w, h: img.h, alt: m.accessibility_caption || '' };
    return null;
  };

  const unwrapLink = (url) => {
    try {
      const u = new URL(url);
      if (/^l\.(threads|instagram|facebook)\./.test(u.hostname) && u.searchParams.get('u')) return u.searchParams.get('u');
    } catch (e) {}
    return url;
  };

  const normUser = (u) => {
    if (!u || typeof u.username !== 'string') return null;
    const out = { username: u.username, name: u.full_name || '', verified: !!u.is_verified };
    if ('biography' in u) {
      out.bio = u.biography || '';
      out.followers = typeof u.follower_count === 'number' ? u.follower_count : null;
      out.links = (u.bio_links || []).map((l) => l && l.url).filter(Boolean).map(unwrapLink);
    }
    return out;
  };

  const normPost = (p, depth) => {
    if (!isPost(p)) return null;
    depth = depth || 0;
    const info = p.text_post_app_info || {};
    const share = info.share_info || {};
    let media = [];
    if (Array.isArray(p.carousel_media) && p.carousel_media.length) media = p.carousel_media.map(mediaOf).filter(Boolean);
    else { const m = mediaOf(p); if (m) media = [m]; }
    let text = (p.caption && p.caption.text) || '';
    if (!text && info.text_fragments && Array.isArray(info.text_fragments.fragments)) {
      text = info.text_fragments.fragments.map((f) => (f && f.plaintext) || '').join('');
    }
    const lp = info.link_preview_attachment;
    const num = (v) => (typeof v === 'number' ? v : null);
    return {
      id: String(p.pk || p.id || p.code),
      code: p.code,
      user: normUser(p.user),
      text,
      ts: p.taken_at || 0,
      likes: num(p.like_count),
      replies: num(info.direct_reply_count),
      reposts: num(info.repost_count),
      quotes: num(info.quote_count),
      shares: num(info.reshare_count),
      media,
      link: lp && lp.url ? { url: unwrapLink(lp.url), title: lp.title || '' } : null,
      topic: (info.tag_header && info.tag_header.display_name) || '',
      replyTo: (info.reply_to_author && info.reply_to_author.username) || '',
      pinned: !!(info.pinned_post_info && info.pinned_post_info.is_pinned_to_profile),
      quoted: depth < 2 ? normPost(share.quoted_post, depth + 1) : null,
      repostOf: depth < 2 ? normPost(share.reposted_post, depth + 1) : null,
    };
  };

  // ---------- generic tree walk ----------
  // Known containers:
  //   feed / profile / search : {thread_items:[{post}]}
  //   post page               : data.media (post) -> text_post_app_info.{self_thread,direct_replies}
  //                             -> ...posts.edges[].node (post)
  const KIND = { direct_replies: 'reply', self_thread: 'self', relatedPosts: 'related', related_posts: 'related' };

  const walkInfo = (p, out, depth) => {
    const info = p && p.text_post_app_info;
    if (!info) return;
    for (const k in info) {
      if (k === 'share_info') continue; // quotes/reposts are embedded by normPost
      const v = info[k];
      if (v && typeof v === 'object') walk(v, out, KIND[k] || 'nested', depth + 1);
    }
  };

  const walk = (n, out, kind, depth) => {
    if (!n || typeof n !== 'object' || depth > 80) return;
    if (Array.isArray(n)) { for (const x of n) walk(x, out, kind, depth + 1); return; }
    if (Array.isArray(n.thread_items)) {
      const items = n.thread_items.map((i) => i && normPost(i.post)).filter(Boolean);
      if (items.length) out.groups.push({ kind: kind || 'thread', items });
      return;
    }
    if (n.posts && Array.isArray(n.posts.edges) && n.posts.edges.some((e) => e && isPost(e.node))) {
      const nodes = n.posts.edges.map((e) => e && e.node).filter(isPost);
      out.groups.push({ kind: kind || 'thread', items: nodes.map((x) => normPost(x)) });
      for (const x of nodes) walkInfo(x, out, depth);
      return;
    }
    if (isPost(n)) {
      out.groups.push({ kind: kind || 'post', items: [normPost(n)] });
      walkInfo(n, out, depth);
      return;
    }
    if (isProfile(n)) { const u = normUser(n); if (u) out.users.push(u); }
    for (const k in n) {
      const v = n[k];
      if (v && typeof v === 'object') walk(v, out, KIND[k] || kind, depth + 1);
    }
  };

  // ---------- transport ----------
  const ORIGIN = location.protocol === 'file:' ? '*' : location.origin; // file:// (dev mock) has an opaque origin
  const backlog = [];
  const emit = (msg) => {
    msg.__tvsc = 'hook';
    backlog.push(msg);
    if (backlog.length > 300) backlog.shift();
    window.postMessage(msg, ORIGIN);
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__tvsc !== 'ui' || e.data.type !== 'ready') return;
    for (const m of backlog) window.postMessage(m, ORIGIN);
  });

  // Returns true when the text was parsed (or is irrelevant), false when it looks truncated.
  const handleText = (text, via, name) => {
    if (typeof text !== 'string' || text.length < 64) return true;
    if (!text.includes('"text_post_app_info"') && !text.includes('"biography"')) return true;
    const out = { groups: [], users: [] };
    const tryParse = (s) => { try { walk(JSON.parse(s), out, '', 0); return true; } catch (e) { return false; } };
    const body = text.startsWith('for (;;);') ? text.slice(9) : text;
    let ok = tryParse(body);
    if (!ok) {
      for (const line of body.split('\n')) {
        const l = line.trim();
        if (l.charCodeAt(0) === 123 && tryParse(l)) ok = true;
      }
    }
    if (out.groups.length || out.users.length) {
      emit({ type: 'data', via, name: name || '', path: location.pathname, groups: out.groups, users: out.users });
    }
    return ok;
  };

  const friendlyName = (body) => {
    try {
      const s = typeof body === 'string' ? body : body instanceof URLSearchParams ? body.toString() : '';
      const m = s.match(/fb_api_req_friendly_name=([^&]+)/);
      return m ? decodeURIComponent(m[1]) : '';
    } catch (e) { return ''; }
  };

  // ---------- XHR ----------
  const xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    try {
      const name = friendlyName(body);
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') handleText(this.responseText, 'xhr', name);
        } catch (e) {}
      });
    } catch (e) {}
    return xhrSend.apply(this, arguments);
  };

  // ---------- fetch ----------
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const p = origFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (/graphql|\/api\//.test(url)) {
          const name = friendlyName(init && init.body);
          p.then((res) => res.clone().text().then((t) => handleText(t, 'fetch', name))).catch(() => {});
        }
      } catch (e) {}
      return p;
    };
  }

  // ---------- SSR-embedded JSON ----------
  const scanned = new WeakSet();
  const scan = (final) => {
    for (const s of document.querySelectorAll('script[type="application/json"]')) {
      if (scanned.has(s)) continue;
      const t = s.textContent;
      if (!t) continue;
      // While the document is still streaming a script may be incomplete: only mark it
      // as done when it parsed, or when the document has finished loading.
      if (handleText(t, 'ssr', '') || final) scanned.add(s);
    }
  };
  let scanTimer = 0;
  const mo = new MutationObserver(() => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = 0; scan(false); }, 60);
  });
  mo.observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', () => scan(false));
  window.addEventListener('load', () => {
    scan(true);
    setTimeout(() => { scan(true); mo.disconnect(); }, 3000);
  });
})();
