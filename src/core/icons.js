// Inline SVG icons (the page CSP only allows data: fonts, so no icon font).
// Each icon is a list of path strings or [tag, attrs] pairs on a 24x24 grid.
(() => {
  'use strict';
  const T = globalThis.TVSC;
  const NS = 'http://www.w3.org/2000/svg';
  const branch = [
    'M7 8a2.3 2.3 0 1 0 0-4.6A2.3 2.3 0 0 0 7 8z', 'M7 20.6A2.3 2.3 0 1 0 7 16a2.3 2.3 0 0 0 0 4.6z',
    'M17 10.5a2.3 2.3 0 1 0 0-4.6a2.3 2.3 0 0 0 0 4.6z', 'M7 8v8', 'M17 10.5c0 4.2-10 1.6-10 5.5',
  ];
  const DEFS = {
    files: ['M13.5 3h-6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8l-5-5z', 'M13.5 3v5h5', 'M6.5 7h-2a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2'],
    search: ['M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z', 'M15.2 15.2L21 21'],
    scm: branch,
    branch,
    debug: ['M10 6.5v11l8.5-5.5z', 'M4.5 9.5l2 1.5M4.5 14.5l2-1.5M4 12h2.5'],
    ext: ['M4 11h6v6H4z', 'M10 17h6v-6h-6', 'M4 11V5h6v6', 'M14 3.5h6v6h-6z'],
    account: ['M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8z', 'M4.5 20c.8-3.5 3.8-5.5 7.5-5.5s6.7 2 7.5 5.5'],
    gear: [['circle', { cx: 12, cy: 12, r: 3 }], ['circle', { cx: 12, cy: 12, r: 7.6, 'stroke-width': 2.6, 'stroke-dasharray': '3.4 2.57' }], ['circle', { cx: 12, cy: 12, r: 6.2 }]],
    chevR: ['M9 6l6 6l-6 6'],
    chevD: ['M6 9l6 6l6-6'],
    chevU: ['M6 15l6-6l6 6'],
    close: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
    more: [['circle', { cx: 5, cy: 12, r: 1.1, fill: 'currentColor' }], ['circle', { cx: 12, cy: 12, r: 1.1, fill: 'currentColor' }], ['circle', { cx: 19, cy: 12, r: 1.1, fill: 'currentColor' }]],
    sync: ['M19.5 9A8 8 0 0 0 5 7', 'M4.5 3.5V7.5h4', 'M4.5 15A8 8 0 0 0 19 17', 'M19.5 20.5v-4h-4'],
    error: ['M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17z', 'M9 9l6 6', 'M15 9l-6 6'],
    warn: ['M12 4L3 20h18z', 'M12 10v5', 'M12 17.3v.4'],
    bell: ['M6 17v-6a6 6 0 0 1 12 0v6l1.5 2h-15z', 'M10 21.5h4'],
    split: ['M4 4.5h16v15H4z', 'M12 4.5v15'],
    side: ['M4 4.5h16v15H4z', 'M9.5 4.5v15'],
    panel: ['M4 4.5h16v15H4z', 'M4 14h16'],
    remote: ['M9 5l-4.5 4.5L9 14', 'M15 10l4.5 4.5L15 19'],
    terminal: ['M5 7l5 5l-5 5', 'M12.5 18h7'],
    plus: ['M12 5v14', 'M5 12h14'],
    check: ['M5 12.5l4.5 4.5L19 7'],
    refresh: ['M19 12a7 7 0 1 1-2.2-5.1', 'M19.5 4v4h-4'],
    collapse: ['M8 8h11v11H8z', 'M5 16V5h11'],
    newfile: ['M13 4H7a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4', 'M13 4v5h5v2', 'M13 4l5 5', 'M17 14v6', 'M14 17h6'],
    arrowL: ['M19 12H5', 'M11 6l-6 6l6 6'],
    arrowR: ['M5 12h14', 'M13 6l6 6l-6 6'],
    file: ['M14 3.5H7a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-12z', 'M14 3.5v4h4'],
    pulse: ['M3 12.5h4l2.5-6.5l4.5 12l2.5-5.5H21'],
    symbol: ['M12 4l7 4v8l-7 4l-7-4V8z', 'M5 8l7 4l7-4', 'M12 12v8'],
  };

  T.icon = (name, size) => {
    const svg = document.createElementNS(NS, 'svg');
    const s = size || 16;
    const attrs = { viewBox: '0 0 24 24', width: s, height: s, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'ic' };
    for (const k in attrs) svg.setAttribute(k, attrs[k]);
    for (const d of DEFS[name] || []) {
      const [tag, a] = typeof d === 'string' ? ['path', { d }] : d;
      const el = document.createElementNS(NS, tag);
      for (const k in a) el.setAttribute(k, a[k]);
      svg.append(el);
    }
    return svg;
  };

  // Text badges standing in for file-type icons.
  const BADGE = { ts: ['TS', '#519aba'], py: ['PY', '#4b8bbe'], json: ['{}', '#cbcb41'], md: ['M↓', '#519aba'], log: ['≡', '#a8a8a8'], jpg: ['▣', '#a074c4'], mp4: ['▶', '#a074c4'] };
  T.fileBadge = (file) => {
    const ext = (file.split('.').pop() || '').toLowerCase();
    const [txt, color] = BADGE[ext] || ['≡', '#a8a8a8'];
    return T.h('span', { class: 'fbadge', style: `color:${color}`, text: txt });
  };

  // Generic "code" tab icon as a data URL.
  T.favicon =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#1f7fd1"/><path d="M12.5 10.5 7 16l5.5 5.5M19.5 10.5 25 16l-5.5 5.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    );
})();
