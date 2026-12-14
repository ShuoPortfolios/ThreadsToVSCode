// The workbench shell: an opaque, editor-style UI drawn over the real page inside a
// shadow root. It owns everything that is the same for every site (title bar, side bar,
// tabs, editor surface, minimap, panel, status bar, quick input, keyboard routing) and
// calls back into a site adapter for the rest.
//
//   const sh = T.createShell({ project, appTitle, decoys, views, ...hooks });
//   sh.start();
//
// Hooks (all optional unless noted):
//   views            [{ id, icon, title, badge?, render(body) -> refreshFn|null }]  (required)
//   lineKinds        { kind: (line, codeEl) => void }   custom line renderers
//   runAct(a)        a clickable token was clicked
//   beforeActivate(tab) -> false to cancel (the site navigates instead)
//   onActivate(tab), onTabsChanged()
//   commands()       -> [[label, fn, keyHint?]] shown first in the command palette
//   quick(value)     -> [[label, fn, hint?]] for quick-open input that is not a ">" command
//   exec(cmd, arg)   -> true when the fake terminal command was handled;  help: [[cmd, text]]
//   termView         element shown in the TERMINAL tab instead of the fake prompt
//   onTermShow()     the TERMINAL tab became visible
//   status()         -> { sync:{text,onclick,title}, lang:{label,onclick}, spaces, extra:[{kids,onclick,title}], bell }
//   shortcut(e, key, mod) -> true when the site handled the key
//   pageKeys()       -> true when keystrokes currently belong to the page (a live terminal)
//   pageShortcut(e, key, mod) -> true to keep a key from the page while pageKeys() is true
//   guard()          runs with the periodic title/favicon guard
//   onWheel(e)       a wheel event over the workbench (it never reaches workbench elements)
//   onPeek(on), onPanic()
//
// Features that are the same on every site register themselves in T.plugins and get the
// shell's API when it starts; they add to it with addPanelTab / addStatus / addCommands /
// addShortcut.
(() => {
  'use strict';
  const T = globalThis.TVSC;

  // Events that must never leak from the workbench into the page underneath: sites act on
  // them globally (a click or a paste becomes a command sent to the server).
  const CONTAINED = ['mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'auxclick', 'contextmenu', 'wheel',
    'pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchmove', 'touchend',
    'keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend',
    'paste', 'copy', 'cut', 'dragstart', 'drop'];
  // The page may also listen in the capture phase on window, which a listener on our host
  // cannot pre-empt. Those are stopped at window (we are registered first, at document_start);
  // keydown has its own router further down.
  const PREEMPTED = ['wheel', 'contextmenu'];

  T.createShell = (cfg) => {
    const { h, ls, icon } = T;
    const PROJECT = cfg.project;
    const APP = cfg.appTitle;
    const decoys = cfg.decoys || {};
    const VIEWS = cfg.views;
    const S = {
      side: ls.get('side', true), panel: ls.get('panel', !!cfg.panelOpen), pmax: false,
      view: VIEWS[0].id, ptab: 'terminal', peek: false, ln: 1,
    };

    // =====================================================================
    // host + shadow root
    // =====================================================================
    const host = h('div', { id: 'tvsc-host' });
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;background:#1f1f1f!important;';
    const root = host.attachShadow({ mode: 'open' });
    // A plain <style> in the shadow root: works from an isolated world in every browser
    // (constructable stylesheets do not), and the page CSP allows inline styles.
    root.append(h('style', { text: T.css }));
    // Hide the page's own scrollbar while the workbench is up (the page still scrolls programmatically).
    const pageStyle = h('style', { text: 'html{scrollbar-width:none!important}html::-webkit-scrollbar{display:none!important}' });
    const mount = () => {
      if (S.peek) return;
      if (host.parentNode !== document.documentElement) document.documentElement.append(host);
      if (!pageStyle.isConnected) (document.head || document.documentElement).append(pageStyle);
    };
    for (const type of CONTAINED) host.addEventListener(type, (e) => e.stopPropagation());
    for (const type of PREEMPTED) {
      window.addEventListener(type, (e) => {
        if (S.peek || !e.composedPath().includes(host)) return;
        e.stopImmediatePropagation();
        // nothing inside the workbench sees a stopped wheel event either, so hand it to the site adapter here
        if (type === 'wheel' && cfg.onWheel) cfg.onWheel(e);
      }, { capture: true, passive: true });
    }
    const keysToPage = (e) => !e.composedPath().includes(host) && !!cfg.pageKeys && cfg.pageKeys();
    for (const type of ['keyup', 'keypress']) {
      window.addEventListener(type, (e) => { if (!S.peek && e.isTrusted && !keysToPage(e)) e.stopImmediatePropagation(); }, true);
    }

    // =====================================================================
    // skeleton
    // =====================================================================
    const logo = h('img', { class: 'logo', src: T.favicon, alt: '' });
    const cmdcenter = h('div', { class: 'cmdcenter', onclick: () => openQuick('') }, icon('search', 13), PROJECT);
    const tbBtn = (name, fn, title) => h('div', { class: 'tb-btn', title, onclick: fn }, icon(name, 16));
    const titlebar = h('div', { class: 'titlebar' },
      logo,
      h('div', { class: 'menu' }, ['File', 'Edit', 'Selection', 'View', 'Go', 'Run', 'Terminal', 'Help'].map((m) => h('span', { text: m, onclick: () => openQuick('>') }))),
      cmdcenter,
      h('div', { class: 'tb-right' },
        tbBtn('side', () => toggleSide(), 'Toggle Primary Side Bar (Ctrl+B)'),
        tbBtn('panel', () => togglePanel(), 'Toggle Panel (Ctrl+J)')));

    const actTop = h('div');
    const actBottom = h('div');
    const activity = h('div', { class: 'activity' }, actTop, actBottom);
    const sideTitle = h('div', { class: 'side-title' });
    const sideBody = h('div', { class: 'side-body' });
    const sidebar = h('div', { class: 'sidebar' }, sideTitle, sideBody);

    const tabsList = h('div', { class: 'tabs-list' });
    const tabsBar = h('div', { class: 'tabs' }, tabsList, h('div', { class: 'tabs-actions' }, icon('split', 16), icon('more', 16)));
    const crumbs = h('div', { class: 'crumbs' });

    // `doc` is the site's main document; `auxEd` shows static (decoy) documents.
    const doc = h('div', { class: 'doc' });
    const ed = h('div', { class: 'editor', tabindex: '0' }, doc);
    const mmCanvas = h('canvas');
    const mmSlider = h('div', { class: 'mm-slider' });
    const minimap = h('div', { class: 'minimap' }, mmCanvas, mmSlider);
    const auxEd = h('div', { class: 'editor', tabindex: '0', hidden: true });
    const edwrap = h('div', { class: 'edwrap' }, ed, minimap, auxEd);
    const customViews = [];
    const addView = (el) => { el.hidden = true; customViews.push(el); edwrap.append(el); return el; };

    const panelTabs = h('div', { class: 'panel-tabs' });
    const panelBody = h('div', { class: 'pbody' });
    const panel = h('div', { class: 'panel' }, panelTabs, panelBody);
    const main = h('div', { class: 'main' }, tabsBar, crumbs, edwrap, panel);

    const stLeft = h('div');
    const stRight = h('div');
    const status = h('div', { class: 'status' }, stLeft, stRight);
    const wb = h('div', { class: 'wb' }, titlebar, h('div', { class: 'body' }, activity, sidebar, main), status);
    root.append(wb);

    const selectionText = () => { const s = root.getSelection ? root.getSelection() : window.getSelection(); return s ? String(s) : ''; };
    // Give keyboard focus to whichever editor surface is visible, or at least take it away
    // from the page.
    const focusEditor = () => {
      const el = !ed.hidden ? ed : !auxEd.hidden ? auxEd : null;
      if (el) el.focus({ preventScroll: true });
      else if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    };

    // =====================================================================
    // tabs
    // =====================================================================
    // tab: { id, kind: 'main' | 'doc' | 'view', file, path, ... }  (file/path may be functions)
    const tabs = [];
    let activeId = '';
    const val = (v, t) => (typeof v === 'function' ? v(t) : v);
    const tabFile = (t) => val(t.file, t);
    const tabPath = (t) => val(t.path, t);
    const activeTab = () => tabs.find((t) => t.id === activeId);
    const tabsChanged = () => { if (cfg.onTabsChanged) cfg.onTabsChanged(); };
    const addTab = (t) => { if (!tabs.some((x) => x.id === t.id)) tabs.push(t); return t; };

    const openDoc = (name) => {
      const d = decoys[name];
      if (!d) return;
      addTab({ id: 'd:' + name, kind: 'doc', file: name, path: d.path, lang: d.lang, text: d.text });
      activate('d:' + name);
    };
    let mainScroll = 0;
    const edScroll = () => (ed.hidden ? mainScroll : ed.scrollTop);
    function activate(id) {
      const t = tabs.find((x) => x.id === id);
      if (!t) return;
      if (cfg.beforeActivate && cfg.beforeActivate(t) === false) return;
      mainScroll = edScroll();
      activeId = id;
      const isMain = t.kind === 'main';
      ed.hidden = !isMain;
      minimap.hidden = !isMain;
      auxEd.hidden = t.kind !== 'doc';
      for (const v of customViews) v.hidden = !(t.kind === 'view' && t.view === v);
      if (t.kind === 'doc') {
        auxEd.style.setProperty('--iu', '1');
        auxEd.replaceChildren(...T.highlight(t.text, t.lang).map(lineEl));
        auxEd.scrollTop = 0;
        auxEd.focus({ preventScroll: true });
      } else if (t.kind === 'view') {
        if (t.show) t.show(t);
      } else {
        ed.scrollTop = mainScroll;
        ed.focus({ preventScroll: true });
        drawMinimap();
      }
      if (cfg.onActivate) cfg.onActivate(t);
      refresh();
    }
    const closeTab = (id) => {
      const i = tabs.findIndex((t) => t.id === id);
      if (i < 0) return;
      tabs.splice(i, 1);
      tabsChanged();
      if (!tabs.length) { openDoc('client.ts'); return; }
      if (activeId === id) activate((tabs[i] || tabs[i - 1]).id);
      else renderTabs();
    };
    const renderTabs = () => {
      tabsList.replaceChildren(...tabs.map((t) =>
        h('div', { class: 'tab' + (t.id === activeId ? ' on' : ''), title: tabPath(t).join('\\'), onclick: () => activate(t.id), onauxclick: (e) => { if (e.button === 1) closeTab(t.id); } },
          T.fileBadge(tabFile(t)), h('span', { class: 'nm', text: tabFile(t) }),
          h('span', { class: 'x', onclick: (e) => { e.stopPropagation(); closeTab(t.id); } }, icon('close', 14)))));
    };
    const renderCrumbs = () => {
      const t = activeTab();
      if (!t) return;
      const parts = tabPath(t);
      crumbs.replaceChildren(...parts.flatMap((p, i) => [
        i ? icon('chevR', 13) : null,
        i === parts.length - 1 ? T.fileBadge(p) : null,
        h('span', { text: p }),
      ]).filter(Boolean));
    };

    // =====================================================================
    // editor surface
    // =====================================================================
    const lineKinds = cfg.lineKinds || {};
    function lineEl(ln) {
      const code = h('span', { class: 'code' });
      if (ln.kind && lineKinds[ln.kind]) lineKinds[ln.kind](ln, code);
      else {
        for (const t of ln.toks) {
          const s = h('span', { class: 't-' + t.cls + (t.act ? ' act' : ''), text: t.text });
          if (t.act) s._a = t;
          code.append(s);
        }
      }
      return h('div', { class: 'ln' + (ln.kind ? ' ' + ln.kind : ''), style: `--i:${ln.ind}` }, code);
    }
    const NUMBERED = '.ln:not(.lens):not(.thumbs)';
    let indentUnit = 2;
    const setIndent = (n) => { indentUnit = n; doc.style.setProperty('--iu', String(n)); };

    let curLine = null;
    const setCur = (ln) => {
      if (curLine) curLine.classList.remove('cur');
      curLine = ln;
      ln.classList.add('cur');
      const all = ln.closest('.editor').querySelectorAll(NUMBERED);
      S.ln = Array.prototype.indexOf.call(all, ln) + 1;
      renderStatus();
    };
    const onEdClick = (e) => {
      if (selectionText().length > 0) return; // finishing a text selection, not a click
      const a = e.target.closest && e.target.closest('.act');
      if (a && a._a) { if (cfg.runAct) cfg.runAct(a._a); return; }
      const ln = e.target.closest && e.target.closest('.ln');
      if (ln && ln.matches(NUMBERED)) setCur(ln);
    };
    ed.addEventListener('click', onEdClick);
    auxEd.addEventListener('click', onEdClick);

    // ---------- minimap ----------
    const MM_COLORS = { kw: '#569cd6', ctl: '#c586c0', var: '#9cdcfe', prop: '#9cdcfe', cst: '#4fc1ff', fn: '#dcdcaa', type: '#4ec9b0', str: '#ce9178', num: '#b5cea8', cmt: '#6a9955', p: '#b0b0b0' };
    const MM_LH = 2;
    let mmModel = [];
    const textWidth = (s) => { let w = 0; for (let i = 0; i < s.length && w < 110; i++) w += s.charCodeAt(i) > 0x2e7f ? 2 : 1; return w; };
    const buildMinimap = T.debounce(() => {
      const model = [];
      for (const ln of doc.querySelectorAll('.ln')) {
        if (!ln.matches(NUMBERED)) continue;
        const segs = [];
        let x = (parseInt(ln.style.getPropertyValue('--i'), 10) || 0) * indentUnit;
        for (const s of ln.firstChild.childNodes) {
          const w = textWidth(s.textContent || '');
          const cls = (s.className || 't-p').split(' ')[0].slice(2);
          if ((s.textContent || '').trim()) segs.push(x, w, cls);
          x += w;
        }
        model.push(segs);
      }
      mmModel = model;
      drawMinimap();
    }, 200);
    function drawMinimap() {
      if (minimap.hidden) return;
      const W = minimap.clientWidth, H = minimap.clientHeight;
      if (!W || !H) return;
      const dpr = window.devicePixelRatio || 1;
      if (mmCanvas.width !== W * dpr || mmCanvas.height !== H * dpr) { mmCanvas.width = W * dpr; mmCanvas.height = H * dpr; }
      const ctx = mmCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const total = mmModel.length * MM_LH;
      const range = Math.max(1, ed.scrollHeight - ed.clientHeight);
      const ratio = Math.min(1, ed.scrollTop / range);
      const off = total > H ? ratio * (total - H) : 0;
      const first = Math.floor(off / MM_LH);
      const last = Math.min(mmModel.length, first + Math.ceil(H / MM_LH) + 1);
      ctx.globalAlpha = 0.7;
      for (let i = first; i < last; i++) {
        const segs = mmModel[i];
        const y = i * MM_LH - off;
        for (let j = 0; j < segs.length; j += 3) {
          ctx.fillStyle = MM_COLORS[segs[j + 2]] || MM_COLORS.p;
          ctx.fillRect(4 + segs[j] * 0.95, y, Math.min(segs[j + 1], 92 - segs[j]) * 0.95, 1.3);
        }
      }
      const shown = Math.min(total, H);
      const sh = Math.max(18, (ed.clientHeight / Math.max(1, ed.scrollHeight)) * total);
      mmSlider.style.height = sh + 'px';
      mmSlider.style.top = ratio * Math.max(0, shown - sh) + 'px';
    }
    minimap.addEventListener('mousedown', (e) => {
      const r = minimap.getBoundingClientRect();
      const shown = Math.min(mmModel.length * MM_LH, r.height) || 1;
      ed.scrollTop = ((e.clientY - r.top) / shown) * ed.scrollHeight - ed.clientHeight / 2;
    });
    window.addEventListener('resize', drawMinimap);

    // =====================================================================
    // side bar
    // =====================================================================
    const abEls = {};
    for (const v of VIEWS) {
      abEls[v.id] = h('div', { class: 'ab', title: v.title, onclick: () => { if (S.view === v.id && S.side) toggleSide(); else { S.view = v.id; if (!S.side) toggleSide(); else renderSide(); } } }, icon(v.icon, 24), v.badge || null);
      actTop.append(abEls[v.id]);
    }
    actBottom.append(
      h('div', { class: 'ab', title: 'Accounts', onclick: () => openQuick('@') }, icon('account', 24)),
      h('div', { class: 'ab', title: 'Manage', onclick: () => openQuick('>') }, icon('gear', 24)));

    // An input whose keys are delivered by the shell's key router (see "keyboard").
    const keyed = (input, fn) => { input._key = fn; return input; };
    const row = (depth, kids, onclick, extra) => h('div', Object.assign({ class: 'row', style: `--d:${depth}`, onclick }, extra), kids);
    const folder = (depth, name) => row(depth, [icon('chevD', 14), h('span', { class: 'nm', text: name })]);
    const fileRow = (depth, name, onclick, sel) =>
      row(depth, [h('span', { class: 'sp' }), T.fileBadge(name), h('span', { class: 'nm', text: name })], onclick, { class: 'row' + (sel ? ' sel' : '') });
    const section = (name, body, grow) => [h('div', { class: 'sec-h' }, icon('chevD', 14), name), h('div', { class: 'sec-b' + (grow ? ' grow' : '') }, body)];
    const sinput = (placeholder, onenter) => {
      const input = h('input', { placeholder, spellcheck: 'false' }); // the event's target is the shadow host here
      return h('div', { class: 'sinput' }, keyed(input, (e) => { if (e.key === 'Enter' && !e.isComposing && input.value.trim()) onenter(input.value.trim()); }));
    };
    // Outline rows for a static document: its top-level declarations and methods.
    const docOutline = (t) => {
      const names = t && t.kind === 'doc' && t.lang === 'ts'
        ? [...t.text.matchAll(/^(?:export )?(?:class|interface|const) (\w+)|^  (?:private |public |async |\*)*(\w+)\(/gm)].map((m) => m[1] || m[2])
        : [];
      return names.map((n) => row(0, [h('span', { class: 'sp' }), icon('symbol', 14), h('span', { class: 'nm', text: n })]));
    };

    let sideDynamic = null; // re-renders the data-driven part of the current view
    function renderSide() {
      for (const v of VIEWS) abEls[v.id].classList.toggle('on', S.side && S.view === v.id);
      sidebar.hidden = !S.side;
      sideDynamic = null;
      if (!S.side) return;
      const v = VIEWS.find((x) => x.id === S.view);
      sideTitle.replaceChildren(h('span', { text: v.title }), icon('more', 16));
      sideBody.replaceChildren();
      sideDynamic = v.render(sideBody) || null;
      if (sideDynamic) sideDynamic();
    }
    const refreshSide = T.debounce(() => { if (sideDynamic) sideDynamic(); }, 150);
    function toggleSide() { S.side = !S.side; ls.set('side', S.side); renderSide(); drawMinimap(); }

    // =====================================================================
    // panel: output + terminal
    // =====================================================================
    const PTABS = ['problems', 'output', 'debug console', 'terminal', 'ports'];
    // tabs added by plugins: { id, el, height?, onShow?(), onHide?() }
    const ptabs = new Map();
    let shownTab = null;
    const addPanelTab = (def) => { if (!ptabs.has(def.id)) PTABS.push(def.id); ptabs.set(def.id, def); };
    const removePanelTab = (id) => {
      if (!ptabs.delete(id)) return;
      PTABS.splice(PTABS.indexOf(id), 1);
      if (S.ptab === id) S.ptab = 'terminal';
    };
    const setShownTab = (def) => {
      if (shownTab === def) return;
      const was = shownTab;
      shownTab = def;
      if (was && was.onHide) was.onHide();
    };
    const outEl = h('div');
    const termOut = h('div');
    const PROMPT = `PS C:\\dev\\${PROJECT}> `;
    const pline = (parts) => h('div', { class: 'pline' }, parts.map((p) => (typeof p === 'string' ? p : h('span', { class: p[0], text: p[1] }))));
    function log(msg) {
      outEl.append(pline([['d', `${T.clock()} `], ['b', '[info] '], msg]));
      while (outEl.childNodes.length > 300) outEl.firstChild.remove();
      if (S.ptab === 'output') panelBody.scrollTop = panelBody.scrollHeight;
    }
    const print = (...parts) => { termOut.append(pline(parts)); panelBody.scrollTop = panelBody.scrollHeight; };
    const exec = (line) => {
      print(PROMPT + line);
      const [cmd, ...rest] = line.trim().split(/\s+/);
      if (!cmd) return;
      if (cmd === 'help') (cfg.help || []).concat([['clear', 'clear the terminal']]).forEach(([c, d]) => print(['y', '  ' + c.padEnd(46)], ['d', d]));
      else if (cmd === 'clear' || cmd === 'cls') termOut.replaceChildren();
      else if (!(cfg.exec && cfg.exec(cmd, rest.join(' ')))) print(['r', `${cmd} : The term '${cmd}' is not recognized as the name of a cmdlet, function, script file, or operable program.`]);
    };
    const termInput = keyed(h('input', { spellcheck: 'false', autocomplete: 'off' }), (e) => { if (e.key === 'Enter') { const v = termInput.value; termInput.value = ''; exec(v); } });
    const termEl = h('div', null, termOut, h('div', { class: 'prompt' }, h('span', { text: PROMPT }), termInput));
    termOut.append(
      pline([PROMPT, ['y', 'npm'], ' run dev']), pline(['']),
      pline([`> ${PROJECT}@0.4.2 dev`]), pline(['> tsx watch src/index.ts']), pline(['']),
      pline([['d', `[${T.clock()}] `], ['g', 'INFO'], '  server listening on http://localhost:5173']),
      pline([['d', `[${T.clock()}] `], ['g', 'INFO'], '  watching for file changes…']), pline(['']));
    const termShown = () => S.panel && S.ptab === 'terminal' && !S.peek;
    panelBody.addEventListener('click', () => {
      if (S.ptab !== 'terminal' || selectionText()) return;
      if (cfg.termView) { if (cfg.onTermShow) cfg.onTermShow(); } else termInput.focus();
    });
    function renderPanel() {
      const own = (S.panel && ptabs.get(S.ptab)) || null;
      panel.hidden = !S.panel;
      main.classList.toggle('pmax', S.panel && S.pmax);
      panelBody.classList.toggle('fill', !!own);
      setShownTab(own);
      if (!S.panel) return;
      const ph = (own && own.height) || cfg.panelHeight;
      if (ph) panel.style.setProperty('--ph', ph + 'px'); else panel.style.removeProperty('--ph');
      panelTabs.replaceChildren(
        ...PTABS.map((p) => h('div', { class: 'pt' + (p === S.ptab ? ' on' : ''), text: p, onclick: () => showPanelTab(p) })),
        h('div', { class: 'tb-right' },
          h('div', { class: 'tb-btn', title: S.pmax ? 'Restore Panel Size' : 'Maximize Panel Size', onclick: () => toggleMaxPanel() }, icon(S.pmax ? 'chevD' : 'chevU', 15)),
          h('div', { class: 'tb-btn', title: 'Close Panel', onclick: () => togglePanel() }, icon('close', 15))));
      const empty = { problems: 'No problems have been detected in the workspace.', 'debug console': 'Please start a debug session to evaluate expressions.', ports: 'No forwarded ports. Forward a port to access your locally running services over the internet.' };
      if (own) {
        panelBody.replaceChildren(own.el);
        if (own.onShow) own.onShow();
        return;
      }
      if (S.ptab === 'terminal') {
        panelBody.replaceChildren(cfg.termView || termEl);
        if (cfg.termView) { if (cfg.onTermShow) cfg.onTermShow(); } else termInput.focus();
      } else if (S.ptab === 'output') panelBody.replaceChildren(outEl);
      else panelBody.replaceChildren(h('div', { class: 'muted', text: empty[S.ptab] }));
      panelBody.scrollTop = panelBody.scrollHeight;
    }
    function showPanelTab(p) {
      S.ptab = p;
      if (!S.panel) { togglePanel(true); return; }
      if (p !== 'terminal' && cfg.termView) focusEditor();
      renderPanel();
    }
    function togglePanel(force) {
      S.panel = force == null ? !S.panel : force;
      ls.set('panel', S.panel);
      renderPanel(); drawMinimap();
      if (!S.panel) focusEditor();
    }
    function toggleMaxPanel() { S.pmax = !S.pmax; if (!S.panel) togglePanel(true); else renderPanel(); drawMinimap(); }

    // =====================================================================
    // commands + quick input (Ctrl+P / Ctrl+Shift+P)
    // =====================================================================
    function togglePeek() {
      S.peek = !S.peek;
      if (S.peek) { host.remove(); pageStyle.remove(); }
      else { mount(); focusEditor(); }
      if (cfg.onPeek) cfg.onPeek(S.peek);
    }
    // Panic key: jump to a page of real code and put anything live out of sight.
    const panic = () => { closeQuick(); if (shownTab) togglePanel(false); if (cfg.onPanic) cfg.onPanic(); openDoc('client.ts'); };
    const moreCommands = [];
    const addCommands = (fn) => { moreCommands.push(fn); };
    const commands = () => [
      ...(cfg.commands ? cfg.commands() : []),
      ...moreCommands.flatMap((fn) => fn()),
      ['View: Toggle Primary Side Bar Visibility', () => toggleSide(), 'Ctrl+B'],
      ['View: Toggle Panel Visibility', () => togglePanel(), 'Ctrl+J'],
      ['View: Toggle Maximized Panel', () => toggleMaxPanel()],
      ['File: Open client.ts', panic, 'Esc Esc'],
      ['Developer: Toggle Upstream Page', () => togglePeek(), 'Alt+Shift+T'],
      ['Help: Keybindings (README.md)', () => openDoc('README.md')],
    ];
    const decoyFiles = () => Object.keys(decoys).map((n) => [n, () => openDoc(n), decoys[n].path.slice(0, -1).join('\\')]);

    let quick = null;
    function closeQuick() { if (quick) { quick.el.remove(); quick = null; } }
    function openQuick(prefix) {
      closeQuick();
      const input = h('input', { spellcheck: 'false', placeholder: cfg.quickPlaceholder || 'Search files by name (prefix > for commands)' });
      const list = h('div', { class: 'qlist' });
      const el = h('div', { class: 'quick' }, input, list);
      quick = { el };
      let items = [], sel = 0;
      const compute = () => {
        const v = input.value;
        if (v.startsWith('>')) {
          const q = v.slice(1).trim().toLowerCase();
          items = commands().filter((c) => c[0].toLowerCase().includes(q));
        } else if (cfg.quick) {
          items = cfg.quick(v);
        } else {
          const q = v.trim().toLowerCase();
          items = decoyFiles().filter((f) => f[0].toLowerCase().includes(q));
        }
        sel = 0;
        paint();
      };
      const paint = () => {
        list.replaceChildren(...items.map((it, i) =>
          h('div', { class: 'qi' + (i === sel ? ' sel' : ''), onclick: () => run(i) }, h('span', { text: it[0] }), it[2] ? h('span', { class: 'dim', text: it[2] }) : null)));
        const s = list.children[sel];
        if (s) s.scrollIntoView({ block: 'nearest' });
      };
      const run = (i) => { const it = items[i]; closeQuick(); if (it) it[1](); };
      input.addEventListener('input', compute);
      keyed(input, (e) => {
        if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); paint(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); }
        else if (e.key === 'Enter') run(sel);
        else if (e.key === 'Escape') { closeQuick(); focusEditor(); }
      });
      input.addEventListener('blur', () => setTimeout(() => { if (quick && quick.el === el && root.activeElement !== input) closeQuick(); }, 150));
      wb.append(el);
      input.value = prefix || '';
      compute();
      input.focus();
    }

    // =====================================================================
    // status bar, title, favicon
    // =====================================================================
    const st = (kids, onclick, cls, title) => h('div', { class: 'st' + (cls ? ' ' + cls : ''), onclick, title }, kids);
    const moreStatus = []; // () => { kids, onclick, title } | null, shown at the end of the left side
    const addStatus = (fn) => { moreStatus.push(fn); };
    function renderStatus() {
      const t = activeTab();
      const isMain = !!t && t.kind === 'main';
      const s = (cfg.status && cfg.status()) || {};
      const sync = s.sync || { text: '0↓ 0↑' };
      const mainLang = s.lang || { label: 'Plain Text' };
      const lang = isMain ? mainLang.label : t && t.kind === 'doc' ? { ts: 'TypeScript', json: 'JSON', md: 'Markdown' }[t.lang] : 'Image';
      stLeft.replaceChildren(
        st([icon('remote', 14)], () => openQuick('>'), 'remote'),
        st([icon('branch', 14), 'main*'], () => openQuick('')),
        st([icon('sync', 14), sync.text], sync.onclick, '', sync.title),
        st([icon('error', 14), '0', icon('warn', 14), '0'], () => showPanelTab('problems')),
        ...moreStatus.map((fn) => fn()).filter(Boolean).map((x) => st(x.kids, x.onclick, '', x.title)));
      stRight.replaceChildren(
        st([`Ln ${S.ln || 1}, Col 1`]),
        st([`Spaces: ${isMain ? s.spaces || indentUnit : 2}`]),
        st(['UTF-8']), st(['LF']),
        st(['{ } ' + lang], isMain ? mainLang.onclick : null, '', 'Select Language Mode'),
        ...(s.extra || []).map((x) => st(x.kids, x.onclick, '', x.title)),
        st([icon('bell', 14)], s.bell));
    }
    function applyTitle() {
      const t = activeTab();
      const want = `${t ? tabFile(t) : PROJECT} - ${PROJECT} - ${APP}`;
      if (document.title !== want) document.title = want;
    }
    const applyFavicon = () => {
      if (!document.head) return;
      let mine = null;
      for (const l of document.head.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')) {
        if (l.dataset.tvsc) mine = l; else l.remove();
      }
      if (!mine) {
        mine = h('link', { rel: 'icon', type: 'image/svg+xml', href: T.favicon });
        mine.dataset.tvsc = '1';
        document.head.append(mine);
      }
    };
    // The page keeps rewriting <title>; put ours back and keep the host mounted.
    const guard = () => { if (S.peek) return; applyTitle(); applyFavicon(); mount(); if (cfg.guard) cfg.guard(); };
    const refresh = () => { renderTabs(); renderCrumbs(); renderStatus(); refreshSide(); applyTitle(); };

    // =====================================================================
    // keyboard
    // =====================================================================
    // One capture listener on window, registered before any page script, decides who gets
    // each key: a workbench shortcut, the page (only while pageKeys() says a live terminal
    // has focus), or a workbench input. Workbench inputs get their keys through `_key`
    // because the event is stopped right here: the page may have capture listeners on
    // window too, and those must not see what is typed into the workbench.
    let lastEsc = 0;
    const moreShortcuts = []; // (e, key, mod) => true when handled; asked before the page gets the key
    const addShortcut = (fn) => { moreShortcuts.push(fn); };
    const shortcut = (e, toPage) => {
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (k === 'f1' || (mod && e.shiftKey && k === 'p')) { openQuick('>'); return true; }
      if (moreShortcuts.some((fn) => fn(e, k, mod))) return true;
      if (mod && k === '`') { togglePanel(); return true; }
      if (k === 'escape' && !e.repeat) {
        const now = Date.now();
        if (now - lastEsc < 450) { lastEsc = 0; panic(); return true; }
        lastEsc = now;
      }
      if (toPage) {
        // Ctrl+C with text selected in the workbench copies it instead of sending ^C.
        if (mod && k === 'c' && selectionText()) { navigator.clipboard.writeText(selectionText()).catch(() => {}); return true; }
        // everything else belongs to the terminal, unless the site wants it first
        return !!(cfg.pageShortcut && cfg.pageShortcut(e, k, mod));
      }
      if (mod && !e.shiftKey && k === 'p') { openQuick(''); return true; }
      if (mod && k === 'b') { toggleSide(); return true; }
      if (mod && k === 'j') { togglePanel(); return true; }
      return !!(cfg.shortcut && cfg.shortcut(e, k, mod));
    };
    window.addEventListener('keydown', (e) => {
      if (!e.isTrusted) return; // synthetic keys are ours, aimed at the page (see guard hooks)
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); e.stopImmediatePropagation(); togglePeek(); return; }
      if (S.peek) return;
      const toPage = keysToPage(e);
      if (shortcut(e, toPage)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (toPage) return;
      e.stopImmediatePropagation();
      const target = e.composedPath()[0];
      if (target && target._key) target._key(e);
    }, true);

    // =====================================================================
    // go
    // =====================================================================
    const start = () => {
      for (const plug of T.plugins || []) plug(api);
      mount();
      setInterval(guard, 400);
      const watchHead = () => {
        if (!document.head) return false;
        new MutationObserver(guard).observe(document.head, { childList: true, subtree: true, characterData: true });
        return true;
      };
      if (!watchHead()) document.addEventListener('DOMContentLoaded', watchHead);
      renderTabs(); renderCrumbs(); renderSide(); renderPanel(); renderStatus(); applyTitle();
    };

    const api = {
      S, host, root, wb, ed, doc, auxEd, edwrap, PROJECT,
      tabs, addTab, activate, closeTab, openDoc, activeTab, tabFile, tabPath, renderTabs, renderCrumbs,
      get activeId() { return activeId; }, set activeId(v) { activeId = v; },
      addView, lineEl, setCurLine: setCur, setIndent, edScroll, buildMinimap, drawMinimap, focusEditor, selectionText,
      row, folder, fileRow, section, sinput, keyed, docOutline, renderSide, refreshSide, toggleSide,
      log, print, togglePanel, toggleMaxPanel, showPanelTab, renderPanel, termShown,
      addPanelTab, removePanelTab, addStatus, addCommands, addShortcut,
      openQuick, closeQuick, decoyFiles, togglePeek, panic,
      renderStatus, applyTitle, refresh, mount, start,
    };
    return api;
  };
})();
