// Background service worker: the only part of the extension that talks to the market-data
// hosts (the pages the workbench runs on may not read them). It answers one kind of message
// from the content scripts, fetches from a fixed list of endpoints and returns plain numbers.
// Nothing about the user or the page is ever sent, and no cookies: every request is the same.
//
//   { tvsc: 'quote', market: 'index' | 'night', part: 'quote' } -> { sym, last, ref, open, high, low, date, time, feed }
//   { tvsc: 'quote', market: 'index' | 'night', part: 'chart' } -> { date, points: [['HHMM', close], ...], feed }
//
// date is the day the session started (YYYYMMDD; a night session keeps its date past
// midnight), time is Taipei time HHMMSS, feed says which source answered.
//
// Two sources, tried in this order:
//   primary   CMoney's own quote API (the one its web pages use). Needs a guest token, which
//             its public forum page carries; the token lasts about a day.
//   fallback  the futures exchange's quote site, which also relays the cash index (TXF-S).
//             It is behind Cloudflare and went down for a whole morning on 2026-12-21 (520).
// The stock exchange's real-time page (mis.twse.com.tw) is not used: during trading it often
// did not answer for 20 s and more.
'use strict';

const TTL = { quote: 4000, chart: 20000 }; // several tabs share one request
const PRIMARY_REST = 60000;                // after the primary fails, use the fallback this long

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const pad = (n) => String(n).padStart(2, '0');

async function request(url, { body, headers, text } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: Object.assign(body ? { 'Content-Type': 'application/json' } : {}, headers || {}),
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit', cache: 'no-store', signal: ctl.signal,
    });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return await (text ? r.text() : r.json());
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('timed out');
    throw e;
  } finally { clearTimeout(timer); }
}

// Taipei wall clock of an epoch time in ms, and the session date it belongs to.
function taipei(ms, night) {
  const d = new Date(ms + 8 * 3600e3);
  const time = pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds());
  // a night session runs 15:00 to 05:00: before 15:00 the time belongs to yesterday's session
  const s = night && d.getUTCHours() < 15 ? new Date(d.getTime() - 86400e3) : d;
  return { time, date: `${s.getUTCFullYear()}${pad(s.getUTCMonth() + 1)}${pad(s.getUTCDate())}` };
}

// ---------- primary: CMoney ----------
const CM_PAGE = 'https://www.cmoney.tw/forum/futures/TXF1';
const CM_API = 'https://www.cmoney.tw/api/additionInformationRevisit-social/api/';
const CM = {
  index: { id: 'TWA00', target: 'IndexCalculation', chart: 'CandlestickChartTick<IndexCommodity,IndexTick>' },
  night: { id: 'TXF1PM', target: 'FuturesNightCalculation', chart: 'CandlestickChartTick<FuturesCommodityNight,FuturesTickNight>' },
};
let token = null, tokenUntil = 0, tokenLoading = null;
const jwtPayload = (t) => {
  try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return null; }
};
function getToken() {
  if (token && Date.now() < tokenUntil) return Promise.resolve(token);
  if (!tokenLoading) {
    tokenLoading = request(CM_PAGE, { text: true }).then((html) => {
      for (const t of html.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g) || []) {
        const p = jwtPayload(t);
        if (p && p.aud === 'cmoneyapi' && p.is_guest === true && p.exp) {
          token = t;
          tokenUntil = p.exp * 1000 - 3600e3; // renew an hour early
          return t;
        }
      }
      throw new Error('no guest token');
    }).finally(() => { tokenLoading = null; });
  }
  return tokenLoading;
}
async function cmoney(path, json) {
  for (let attempt = 0; ; attempt++) {
    const t = await getToken();
    try {
      return await request(CM_API + path, { body: { json }, headers: { Authorization: 'Bearer ' + t } });
    } catch (e) {
      if (attempt || (e.status !== 401 && e.status !== 403)) throw e;
      token = null; // expired or revoked: fetch a new one, once
    }
  }
}
const PRIMARY = {
  async quote(market) {
    const c = CM[market];
    const cols = ['標的', '即時成交價', '漲跌', '開盤價', '最高價', '最低價', '交易時間'].join(',');
    const rows = await cmoney(`GetTarget/${c.target}?keyNamePath=Commodity,CommKey&columns=${encodeURIComponent(cols)}`, `["${c.id}"]`);
    const r = Array.isArray(rows) && rows[0];
    const last = r && num(r[1]), at = r && num(r[6]);
    if (!r || last == null || !at) throw new Error('no data');
    const chg = num(r[2]);
    return Object.assign({ last, ref: chg == null ? null : +(last - chg).toFixed(2), open: num(r[3]), high: num(r[4]), low: num(r[5]) }, taipei(at, market === 'night'));
  },
  async chart(market) {
    const c = CM[market];
    const rows = await cmoney(`GetMultiple/${encodeURIComponent(c.chart)}?keyNamePath=Key&columns=${encodeURIComponent('時間,收盤價')}`, `{Commodity:"${c.id}",MinuteInterval:1}`);
    if (!Array.isArray(rows)) throw new Error('no data');
    const pts = [];
    let date = '';
    for (const row of rows) {
      const at = num(row && row[0]), v = num(row && row[1]);
      if (!at || v == null) continue;
      const t = taipei(at, market === 'night');
      pts.push([t.time.slice(0, 4), v]);
      date = t.date;
    }
    return { date, points: pts };
  },
};

// ---------- fallback: the futures exchange ----------
const TAIFEX = 'https://mis.taifex.com.tw/futures/api/';
const NIGHT_SYM = /^TXF[A-L]\d-M$/; // contracts of the after-hours session; the list is ordered by expiry
const INDEX_SYM = 'TXF-S';           // the cash index, in the regular-session list
let nightSym = '';                   // the front contract, as last seen in the list
// marketType '0' is the regular session, '1' the after-hours one
async function quoteRow(marketType, pick) {
  const j = await request(TAIFEX + 'getQuoteList', { body: { MarketType: marketType, SymbolType: 'F', KindID: '1', CID: 'TXF', ExpireMonth: '', RowSize: '全部', PageNo: '', SortColumn: '', AscDesc: 'A' } });
  const q = ((j && j.RtData && j.RtData.QuoteList) || []).find(pick);
  if (!q) throw new Error('no data');
  return q;
}
const FALLBACK = {
  async quote(market) {
    const q = market === 'index' ? await quoteRow('0', (x) => x.SymbolID === INDEX_SYM) : await quoteRow('1', (x) => NIGHT_SYM.test(x.SymbolID));
    if (market === 'night') nightSym = q.SymbolID;
    return { last: num(q.CLastPrice), ref: num(q.CRefPrice), open: num(q.COpenPrice), high: num(q.CHighPrice), low: num(q.CLowPrice), date: String(q.CDate || ''), time: String(q.CTime || '') };
  },
  async chart(market) {
    if (market === 'night' && !nightSym) await FALLBACK.quote('night');
    const j = await request(TAIFEX + 'getChartData1M', { body: { SymbolID: market === 'index' ? INDEX_SYM : nightSym } });
    const d = (j && j.RtData) || {};
    const pts = [];
    for (const t of d.Ticks || []) { const v = num(t[4]); if (/^\d{4}/.test(String(t[0])) && v != null) pts.push([String(t[0]).slice(0, 4), v]); }
    return { date: String((d.Quote && d.Quote.CDate) || ''), points: pts };
  },
};

// ---------- one request, either source ----------
const SYM = { index: 't00', night: 'txf1pm' }; // the same name whichever source answers
let primaryRestUntil = 0;
async function fetchPart(market, part) {
  const errors = [];
  if (Date.now() >= primaryRestUntil) {
    try { return Object.assign(await PRIMARY[part](market), { feed: 'primary' }); } catch (e) {
      primaryRestUntil = Date.now() + PRIMARY_REST;
      errors.push('primary: ' + ((e && e.message) || e));
    }
  }
  try { return Object.assign(await FALLBACK[part](market), { feed: 'fallback' }); } catch (e) {
    errors.push('fallback: ' + ((e && e.message) || e));
  }
  throw new Error(errors.join('; '));
}

const cache = new Map(); // key -> { at, promise }
function load(market, part) {
  if (!Object.prototype.hasOwnProperty.call(SYM, market) || (part !== 'quote' && part !== 'chart')) return Promise.reject(new Error('bad request'));
  const key = `${market}/${part}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL[part]) return hit.promise;
  const promise = fetchPart(market, part).then((d) => (part === 'quote' ? Object.assign({ sym: SYM[market] }, d) : d));
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => { if (cache.get(key) && cache.get(key).promise === promise) cache.delete(key); });
  return promise;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.tvsc !== 'quote' || sender.id !== chrome.runtime.id) return undefined;
  load(msg.market, msg.part).then(
    (data) => reply({ ok: true, data }),
    (e) => reply({ ok: false, error: String((e && e.message) || e) }));
  return true; // the answer comes later
});
