// Background service worker: the only part of the extension that talks to the market-data
// hosts (the pages the workbench runs on may not read them). It answers one kind of message
// from the content scripts, fetches from a fixed list of public endpoints and returns plain
// numbers. Nothing about the user or the page is ever sent: every request is the same.
//
//   { tvsc: 'quote', market: 'index' | 'night', part: 'quote' }        -> { sym, last, ref, open, high, low, date, time }
//   { tvsc: 'quote', market: 'index' | 'night', part: 'chart', sym? }  -> { date, points: [['HHMM', close], ...] }
'use strict';

const TWSE = 'https://mis.twse.com.tw/stock/';
const TAIFEX = 'https://mis.taifex.com.tw/futures/api/';
const NIGHT_SYM = /^TXF[A-L]\d-M$/; // front contracts of the after-hours session
const TTL = { quote: 4000, chart: 20000 }; // several tabs share one request

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

async function getJson(url, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit', cache: 'no-store', signal: ctl.signal,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

const SOURCES = {
  index: {
    async quote() {
      const j = await getJson(`${TWSE}api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0&_=${Date.now()}`);
      const m = j && j.msgArray && j.msgArray[0];
      if (!m) throw new Error('no data');
      return { sym: 't00', last: num(m.z), ref: num(m.y), open: num(m.o), high: num(m.h), low: num(m.l), date: String(m.d || ''), time: String(m.t || '').replace(/:/g, '') };
    },
    async chart() {
      const j = await getJson(`${TWSE}data/mis_ohlc_TSE.txt?_=${Date.now()}`);
      const key = String((j && j.staticObj && j.staticObj.key) || '');
      return { date: key.replace(/^\D+/, ''), points: points((j && j.ohlcArray) || [], (p) => p.ts, (p) => p.c) };
    },
  },
  night: {
    async quote() {
      const j = await getJson(TAIFEX + 'getQuoteList', { MarketType: '1', SymbolType: 'F', KindID: '1', CID: 'TXF', ExpireMonth: '', RowSize: '全部', PageNo: '', SortColumn: '', AscDesc: 'A' });
      const list = (j && j.RtData && j.RtData.QuoteList) || [];
      const q = list.find((x) => NIGHT_SYM.test(x.SymbolID)); // the list is ordered by expiry: the first is the front month
      if (!q) throw new Error('no data');
      return { sym: q.SymbolID, last: num(q.CLastPrice), ref: num(q.CRefPrice), open: num(q.COpenPrice), high: num(q.CHighPrice), low: num(q.CLowPrice), date: String(q.CDate || ''), time: String(q.CTime || '') };
    },
    async chart(sym) {
      if (!NIGHT_SYM.test(sym)) throw new Error('bad symbol');
      const j = await getJson(TAIFEX + 'getChartData1M', { SymbolID: sym });
      const d = (j && j.RtData) || {};
      return { date: String((d.Quote && d.Quote.CDate) || ''), points: points(d.Ticks || [], (t) => t[0], (t) => t[4]) };
    },
  },
};
function points(list, time, close) {
  const out = [];
  for (const p of list) {
    const t = String(time(p) || ''), v = num(close(p));
    if (/^\d{4}/.test(t) && v != null) out.push([t.slice(0, 4), v]);
  }
  return out;
}

const cache = new Map(); // key -> { at, promise }
function load(market, part, sym) {
  const src = Object.prototype.hasOwnProperty.call(SOURCES, market) ? SOURCES[market] : null;
  if (!src || (part !== 'quote' && part !== 'chart')) return Promise.reject(new Error('bad request'));
  const key = `${market}/${part}/${part === 'chart' && sym ? sym : ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL[part]) return hit.promise;
  const promise = src[part](typeof sym === 'string' ? sym : '');
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => { if (cache.get(key) && cache.get(key).promise === promise) cache.delete(key); });
  return promise;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.tvsc !== 'quote' || sender.id !== chrome.runtime.id) return undefined;
  load(msg.market, msg.part, msg.sym).then(
    (data) => reply({ ok: true, data }),
    (e) => reply({ ok: false, error: String((e && e.message) || e) }));
  return true; // the answer comes later
});
