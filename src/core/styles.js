// Workbench stylesheet, injected as a <style> element inside the shadow root
// (kept in JS so it needs no web-accessible resource and no async load).
(() => {
  'use strict';
  const T = globalThis.TVSC;
  T.css = String.raw`
:host { all: initial; }
* { box-sizing: border-box; }
.wb {
  position: absolute; inset: 0; display: grid; grid-template-rows: 35px minmax(0, 1fr) 22px;
  font: 13px/1.4 "Segoe UI", system-ui, -apple-system, "Microsoft JhengHei", sans-serif;
  color: #ccc; background: #1f1f1f; user-select: none; -webkit-font-smoothing: antialiased;
  --mono: Consolas, "Cascadia Mono", Menlo, "Courier New", "Microsoft JhengHei", monospace;
  --border: #2b2b2b; --chrome: #181818; --accent: #0078d4;
}
.ic { flex: none; display: block; }
[hidden] { display: none !important; }
::-webkit-scrollbar { width: 14px; height: 10px; }
::-webkit-scrollbar-thumb { background: rgba(121,121,121,.4); }
::-webkit-scrollbar-thumb:hover { background: rgba(100,100,100,.7); }
::-webkit-scrollbar-corner { background: transparent; }

/* ---------- title bar ---------- */
.titlebar { display: flex; align-items: center; background: var(--chrome); border-bottom: 1px solid var(--border); padding: 0 8px; position: relative; }
.logo { width: 16px; height: 16px; margin: 0 8px 0 4px; }
.menu { display: flex; }
.menu span { padding: 3px 8px; border-radius: 5px; cursor: default; }
.menu span:hover { background: #2d2d2d; }
.cmdcenter {
  position: absolute; left: 50%; transform: translateX(-50%); width: min(38vw, 560px); height: 24px;
  border: 1px solid #383838; background: #242424; border-radius: 6px; display: flex; align-items: center;
  justify-content: center; gap: 6px; color: #b4b4b4; font-size: 12px; cursor: pointer;
}
.cmdcenter:hover { background: #2d2d2d; }
.tb-right { margin-left: auto; display: flex; gap: 2px; }
.tb-btn { width: 28px; height: 24px; display: grid; place-items: center; border-radius: 5px; color: #bbb; cursor: pointer; }
.tb-btn:hover { background: #2d2d2d; }

/* ---------- body ---------- */
.body { display: flex; min-height: 0; }
.activity { width: 48px; flex: none; background: var(--chrome); border-right: 1px solid var(--border); display: flex; flex-direction: column; justify-content: space-between; }
.ab { height: 48px; display: grid; place-items: center; color: #868686; position: relative; cursor: pointer; }
.ab:hover, .ab.on { color: #d7d7d7; }
.ab.on::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 2px; background: var(--accent); }
.badge { position: absolute; right: 7px; bottom: 9px; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: var(--accent); color: #fff; font-size: 9px; line-height: 16px; text-align: center; font-weight: 600; }

.sidebar { width: 270px; flex: none; background: var(--chrome); border-right: 1px solid var(--border); display: flex; flex-direction: column; min-width: 0; }
.side-title { height: 35px; flex: none; padding: 0 8px 0 20px; display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: #bbb; text-transform: uppercase; }
.side-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.sec-h { height: 22px; flex: none; display: flex; align-items: center; gap: 2px; padding: 0 2px; font-size: 11px; font-weight: 700; color: #ccc; border-top: 1px solid var(--border); text-transform: uppercase; cursor: pointer; }
.sec-h:first-child { border-top: 0; }
.sec-b { overflow-y: auto; overflow-x: hidden; min-height: 0; }
.sec-b.grow { flex: 1 1 0; }
.row { height: 22px; display: flex; align-items: center; gap: 5px; padding-left: calc(6px + var(--d, 0) * 10px); padding-right: 8px; cursor: pointer; white-space: nowrap; color: #ccc; }
.row > span.nm { overflow: hidden; text-overflow: ellipsis; }
.row .dim { color: #8b8b8b; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0; font-size: 12px; }
.row:hover { background: #2a2d2e; }
.row.sel { background: #37373d; }
.row .sp { width: 16px; flex: none; }
.fbadge { flex: none; width: 18px; text-align: center; font: 700 9px/1 "Segoe UI", sans-serif; letter-spacing: -.02em; }
.avatar { flex: none; width: 16px; height: 16px; border-radius: 3px; font: 700 10px/16px "Segoe UI", sans-serif; text-align: center; color: #fff; text-transform: uppercase; }
.sinput { margin: 2px 12px 8px 20px; display: flex; }
.sinput input, .quick input {
  flex: 1; width: 100%; background: #313131; border: 1px solid #3c3c3c; color: #ccc; padding: 3px 6px;
  border-radius: 2px; font: 13px "Segoe UI", system-ui, "Microsoft JhengHei", sans-serif; outline: 0;
}
.sinput input:focus, .quick input { border-color: var(--accent); }
.sbtn { margin: 2px 12px 10px 20px; background: var(--accent); color: #fff; border-radius: 2px; padding: 4px; text-align: center; cursor: pointer; }
.sbtn:hover { background: #026ec1; }
.snote { margin: 4px 12px 8px 20px; color: #9d9d9d; white-space: normal; line-height: 1.5; }

/* ---------- editor group ---------- */
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.tabs { height: 35px; flex: none; display: flex; background: var(--chrome); border-bottom: 1px solid var(--border); }
.tabs-list { display: flex; min-width: 0; flex: 1; overflow: hidden; }
.tab { height: 35px; display: flex; align-items: center; gap: 6px; padding: 0 6px 0 10px; border-right: 1px solid var(--border); color: #9d9d9d; cursor: pointer; white-space: nowrap; min-width: 0; flex: 0 1 auto; border-top: 1px solid transparent; }
.tab .nm { overflow: hidden; text-overflow: ellipsis; }
.tab.on { background: #1f1f1f; color: #fff; border-top-color: var(--accent); height: 36px; }
.tab .x { width: 20px; height: 20px; display: grid; place-items: center; border-radius: 4px; visibility: hidden; flex: none; }
.tab:hover .x, .tab.on .x { visibility: visible; }
.tab .x:hover { background: #333; }
.tabs-actions { display: flex; align-items: center; padding: 0 8px; gap: 4px; color: #bbb; }
.crumbs { height: 22px; flex: none; display: flex; align-items: center; padding: 0 16px; gap: 3px; color: #a9a9a9; white-space: nowrap; overflow: hidden; }
.crumbs .ic { opacity: .7; }
.edwrap { flex: 1; min-height: 0; display: flex; position: relative; overflow: hidden; }
.editor {
  flex: 1; min-width: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; outline: 0;
  font: 14px/19px var(--mono); color: #d4d4d4; counter-reset: ln; user-select: text; cursor: text;
}
/* room to scroll past the end; a pseudo-element, not padding, so a short editor can still shrink */
.editor::after { content: ''; display: block; height: min(45vh, calc(100% - 57px)); }
.editor::-webkit-scrollbar-thumb { background: rgba(121,121,121,.3); }
.ln { display: flex; min-height: 19px; }
.ln::before { counter-increment: ln; content: counter(ln); flex: 0 0 46px; text-align: right; padding-right: 26px; box-sizing: content-box; color: #6e7681; user-select: none; }
.ln.lens::before, .ln.thumbs::before { counter-increment: none; content: ''; }
.ln.cur::before { color: #ccc; }
.ln.cur .code { box-shadow: inset 0 1px #2a2a2a, inset 0 -1px #2a2a2a; }
/* documents that follow a live session: the current line also carries the text cursor */
.pttdoc .ln.cur .code { background: linear-gradient(#aeafad, #aeafad) 0 0 / 2px 19px no-repeat; }
.ln.gap .t-cmt { color: #7d8590; font-style: italic; }
/* uncommitted-change bars between the line numbers and the code */
.ln.added::before { background: linear-gradient(#2ea043, #2ea043) right 14px top / 3px 100% no-repeat; }
.ln.mod::before { background: linear-gradient(#1b81a8, #1b81a8) right 14px top / 3px 100% no-repeat; }
.row .gstat { flex: none; font-size: 12px; }
.row .gstat.a { color: #73c991; }
.row .gstat.m { color: #e2c08d; }
.row .hit { background: rgba(234, 92, 0, .33); }
.code { flex: 1; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; padding-left: calc(var(--i, 0) * var(--iu, 2) * 1ch); padding-right: 20px; }
.ln.lens { min-height: 17px; font: 12px/17px var(--mono); color: #8f8f8f; cursor: default; }
.t-lens.act:hover { color: #4daafc; text-decoration: none; }
.t-kw { color: #569cd6; } .t-ctl { color: #c586c0; } .t-var, .t-prop { color: #9cdcfe; } .t-cst { color: #4fc1ff; }
.t-fn { color: #dcdcaa; } .t-type { color: #4ec9b0; } .t-str { color: #ce9178; } .t-num { color: #b5cea8; }
.t-cmt { color: #6a9955; } .t-p { color: #d4d4d4; }
.act { cursor: pointer; }
.act:hover { text-decoration: underline; }
.ln.thumbs .code { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 3px; padding-bottom: 4px; }
.thumb { height: 92px; max-width: 170px; object-fit: cover; border: 1px solid #333; border-radius: 2px; opacity: .78; filter: saturate(.75); background: #262626; }
.thumb:hover { opacity: 1; filter: none; }
.grp.flash { animation: flash 1.2s ease-out; }
@keyframes flash { from { background: rgba(0,120,212,.22); } to { background: transparent; } }

.minimap { width: 92px; flex: none; position: relative; cursor: pointer; }
.minimap canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.mm-slider { position: absolute; left: 0; right: 0; background: rgba(121,121,121,.18); pointer-events: none; }

.mediaview { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 20px; overflow: auto;
  background-color: #1f1f1f; background-image: linear-gradient(45deg, #252525 25%, transparent 25%, transparent 75%, #252525 75%), linear-gradient(45deg, #252525 25%, transparent 25%, transparent 75%, #252525 75%); background-size: 20px 20px; background-position: 0 0, 10px 10px; }
.mediaview img, .mediaview video { max-width: 100%; max-height: calc(100% - 40px); min-height: 0; object-fit: contain; }
.mv-bar { display: flex; align-items: center; gap: 12px; background: #1f1f1f; border: 1px solid var(--border); border-radius: 4px; padding: 2px 8px; color: #aaa; font-size: 12px; }
.mv-bar .tb-btn[aria-disabled="true"] { opacity: .3; pointer-events: none; }

/* ---------- panel ---------- */
.panel { height: var(--ph, 230px); flex: 0 1 auto; min-height: 96px; border-top: 1px solid var(--border); background: var(--chrome); display: flex; flex-direction: column; }
.panel-tabs { height: 35px; flex: none; display: flex; align-items: center; gap: 20px; padding: 0 12px 0 20px; font-size: 11px; text-transform: uppercase; color: #9d9d9d; }
.pt { height: 26px; line-height: 26px; cursor: pointer; border-bottom: 1px solid transparent; }
.pt:hover { color: #e7e7e7; }
.pt.on { color: #e7e7e7; border-bottom-color: var(--accent); }
.panel-tabs .tb-right { margin-left: auto; }
.pbody { flex: 1; min-height: 0; overflow-y: auto; font: 14px/18px var(--mono); padding: 2px 20px 8px; color: #ccc; user-select: text; white-space: pre-wrap; overflow-wrap: anywhere; cursor: text; }
.pbody .muted { color: #8b8b8b; font: 13px/1.6 "Segoe UI", sans-serif; }
.pline .g { color: #23d18b; } .pline .y { color: #e5e510; } .pline .b { color: #3b8eea; } .pline .d { color: #8b8b8b; } .pline .r { color: #f14c4c; }
.prompt { display: flex; }
.prompt input { flex: 1; min-width: 0; background: transparent; border: 0; outline: 0; color: inherit; font: inherit; padding: 0; margin: 0; }

/* a panel tab that lays out its own content (see addPanelTab) */
.pbody.fill { display: flex; flex-direction: column; overflow: hidden; white-space: normal; cursor: default; user-select: none; padding: 0 12px 6px 20px; }
.qv { flex: 1; min-height: 0; display: flex; flex-direction: column; font: 12px/1.4 var(--mono); color: #ccc; }
.qhead { flex: none; height: 26px; display: flex; align-items: baseline; gap: 14px; white-space: nowrap; overflow: hidden; }
.qhead .qlast { font-size: 16px; color: #e7e7e7; }
.qhead .dim { color: #8b8b8b; }
.qhead .qstate { margin-left: auto; color: #8b8b8b; }
.qplot { flex: 1; min-height: 0; position: relative; }
.qplot canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.qtip { position: absolute; top: 2px; pointer-events: none; background: #252526; border: 1px solid #454545; border-radius: 3px; padding: 1px 6px; white-space: nowrap; }
.qtip .dim { color: #8b8b8b; }

.main.pmax > .tabs, .main.pmax > .crumbs, .main.pmax > .edwrap { display: none; }
.main.pmax > .panel { flex: 1 1 auto; height: auto; border-top: 0; }

/* ---------- terminal mirror (live session rendered with the editor's ANSI palette) ---------- */
.term { font: 14px/18px var(--mono); color: #cccccc; }
.tgrid { position: relative; white-space: pre; }
.trow { display: flex; height: 18px; overflow: hidden; }
.trow > span { flex: none; }
.trow .w { display: inline-block; width: 2ch; text-align: center; overflow: hidden; vertical-align: top; }
.trow .u { text-decoration: underline; }
.tcur { position: absolute; width: 1ch; height: 18px; box-shadow: inset 0 0 0 1px #aeafad; pointer-events: none; z-index: 1; }
.term.focus .tcur { background: #aeafad; box-shadow: none; mix-blend-mode: difference; }
.tnote { margin-top: 4px; color: #8b8b8b; }
.f0 { color: #000000; } .f1 { color: #cd3131; } .f2 { color: #0dbc79; } .f3 { color: #e5e510; } .f4 { color: #2472c8; } .f5 { color: #bc3fbc; } .f6 { color: #11a8cd; } .f7 { color: #cccccc; } .f8 { color: #666666; } .f9 { color: #f14c4c; } .f10 { color: #23d18b; } .f11 { color: #f5f543; } .f12 { color: #3b8eea; } .f13 { color: #d670d6; } .f14 { color: #29b8db; } .f15 { color: #ffffff; }
.b1 { background: #cd3131; } .b2 { background: #0dbc79; } .b3 { background: #e5e510; } .b4 { background: #2472c8; } .b5 { background: #bc3fbc; } .b6 { background: #11a8cd; } .b7 { background: #e5e5e5; }

/* ---------- status bar ---------- */
.status { display: flex; justify-content: space-between; background: var(--chrome); border-top: 1px solid var(--border); font-size: 12px; color: #ccc; white-space: nowrap; overflow: hidden; }
.status > div { display: flex; min-width: 0; }
.st { display: flex; align-items: center; gap: 4px; padding: 0 7px; cursor: pointer; }
.st:hover { background: #2d2d2d; }
.st.remote { background: var(--accent); color: #fff; padding: 0 10px; }

/* ---------- overlays ---------- */
.quick { position: absolute; top: 5px; left: 50%; transform: translateX(-50%); width: min(600px, 84vw); background: #222; border: 1px solid #454545; border-radius: 8px; box-shadow: 0 4px 18px rgba(0,0,0,.55); padding: 6px; z-index: 50; }
.qlist { margin-top: 6px; max-height: 330px; overflow-y: auto; }
.qi { height: 24px; padding: 0 8px; border-radius: 3px; display: flex; align-items: center; gap: 8px; color: #ccc; cursor: pointer; white-space: nowrap; }
.qi .dim { color: #8b8b8b; font-size: 12px; margin-left: auto; overflow: hidden; text-overflow: ellipsis; }
.qi.sel { background: #04395e; color: #fff; }
.hoverw { position: fixed; z-index: 60; background: #202020; border: 1px solid #454545; border-radius: 3px; padding: 6px; box-shadow: 0 2px 8px rgba(0,0,0,.4); pointer-events: none; }
.hoverw video { display: block; max-width: 360px; max-height: 360px; min-width: 120px; min-height: 80px; background: #000; }
.hoverw img { display: block; max-width: 300px; max-height: 300px; min-width: 60px; min-height: 40px; background: #2a2a2a; }
.hoverw .cap { font-size: 12px; color: #9d9d9d; margin-top: 5px; max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
})();
