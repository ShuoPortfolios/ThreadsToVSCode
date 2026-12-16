// Background service worker: the only part of the extension that talks to the market-data
// hosts (the pages the workbench runs on may not read them). It answers one kind of message
// from the content scripts, fetches from a fixed list of public endpoints and returns plain
// numbers. Nothing about the user or the page is ever sent: every request is the same.
//
//   { tvsc: 'quote', market: 'index' | 'night', part: 'quote' }        -> { sym, last, ref, open, high, low, date, time }
//   { tvsc: 'quote', market: 'index' | 'night', part: 'chart', sym? }  -> { date, points: [['HHMM', close], ...] }
'use strict';

// Everything comes from the futures exchange's quote site. It also carries the cash index
// (TXF-S, relayed every 5 s). The stock exchange's own real-time page (mis.twse.com.tw
// getStockInfo.jsp) was used first, but during trading it often did not answer for 20 s
// and more, so the line froze; its minute file was fine, its quote was not.
const TAIFEX = 'https://mis.taifex.com.tw/futures/api/';
const NIGHT_SYM = /^TXF[A-L]\d-M$/; // front contracts of the after-hours session
const INDEX_SYM = 'TXF-S';           // the cash index, in the regular-session list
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

// marketType '0' is the regular session, '1' the after-hours one; pick chooses the row
async function quoteRow(marketType, pick) {
  const j = await getJson(TAIFEX + 'getQuoteList', { MarketType: marketType, SymbolType: 'F', KindID: '1', CID: 'TXF', ExpireMonth: '', RowSize: '全部', PageNo: '', SortColumn: '', AscDesc: 'A' });
  const q = ((j && j.RtData && j.RtData.QuoteList) || []).find(pick);
  if (!q) throw new Error('no data');
  return q;
}
const shape = (sym, q) => ({ sym, last: num(q.CLastPrice), ref: num(q.CRefPrice), open: num(q.COpenPrice), high: num(q.CHighPrice), low: num(q.CLowPrice), date: String(q.CDate || ''), time: String(q.CTime || '') });
async function minutes(sym) {
  const j = await getJson(TAIFEX + 'getChartData1M', { SymbolID: sym });
  const d = (j && j.RtData) || {};
  return { date: String((d.Quote && d.Quote.CDate) || ''), points: points(d.Ticks || [], (t) => t[0], (t) => t[4]) };
}

const SOURCES = {
  index: {
    quote: async () => shape('t00', await quoteRow('0', (x) => x.SymbolID === INDEX_SYM)),
    chart: () => minutes(INDEX_SYM),
  },
  night: {
    // the list is ordered by expiry: the first contract is the front month
    quote: async () => { const q = await quoteRow('1', (x) => NIGHT_SYM.test(x.SymbolID)); return shape(q.SymbolID, q); },
    chart: (sym) => (NIGHT_SYM.test(sym) ? minutes(sym) : Promise.reject(new Error('bad symbol'))),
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
