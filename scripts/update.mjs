// 每日更新：從臺灣證券交易所、證券櫃檯買賣中心 OpenAPI 下載上市／上櫃／興櫃公司的
// 基本資料、月營收、季財報、估值與收盤價，寫入 data/，並把歷史資料逐日累積。
// 執行：node scripts/update.mjs   （Node 20 以上，不需要安裝套件）
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const TWSE = 'https://openapi.twse.com.tw/v1';
const TPEX = 'https://www.tpex.org.tw/openapi/v1';
const SUFFIX = ['ci', 'basi', 'bd', 'fh', 'ins', 'mim'];
const MARKETS = {
  上市: { basic: [TWSE + '/opendata/t187ap03_L'], rev: [TWSE + '/opendata/t187ap05_L'],
    inc: SUFFIX.map(s => `${TWSE}/opendata/t187ap06_L_${s}`), bal: SUFFIX.map(s => `${TWSE}/opendata/t187ap07_L_${s}`),
    val: [TWSE + '/exchangeReport/BWIBBU_ALL'], px: [TWSE + '/exchangeReport/STOCK_DAY_ALL'] },
  上櫃: { basic: [TPEX + '/mopsfin_t187ap03_O'], rev: [TPEX + '/mopsfin_t187ap05_O'],
    inc: SUFFIX.map(s => `${TPEX}/mopsfin_t187ap06_O_${s}`), bal: SUFFIX.map(s => `${TPEX}/mopsfin_t187ap07_O_${s}`),
    val: [TPEX + '/tpex_mainboard_peratio_analysis'], px: [TPEX + '/tpex_mainboard_daily_close_quotes'] },
  // 興櫃公司只強制公布半年報與年報，Q1、Q3 只有自願公布的公司才有
  興櫃: { basic: [TPEX + '/mopsfin_t187ap03_R'], rev: [TPEX + '/t187ap05_R'],
    inc: SUFFIX.map(s => `${TPEX}/mopsfin_t187ap06_U_${s}`), bal: SUFFIX.map(s => `${TPEX}/mopsfin_t187ap07_U_${s}`),
    val: [], px: [TPEX + '/tpex_esb_latest_statistics'], eps: [TPEX + '/tpex_esb_eps_rank'] },
  // 公開發行但未上市櫃（例如金控旗下銀行、大型未上市公司）
  公開發行: { basic: [TWSE + '/opendata/t187ap03_P'], rev: [TWSE + '/opendata/t187ap05_P'],
    inc: SUFFIX.map(s => `${TWSE}/opendata/t187ap06_X_${s}`), bal: SUFFIX.map(s => `${TWSE}/opendata/t187ap07_X_${s}`), val: [], px: [] }
};
const INDUSTRY = {'01':'水泥工業','02':'食品工業','03':'塑膠工業','04':'紡織纖維','05':'電機機械','06':'電器電纜','08':'玻璃陶瓷','09':'造紙工業','10':'鋼鐵工業','11':'橡膠工業','12':'汽車工業','14':'建材營造','15':'航運業','16':'觀光餐旅','17':'金融保險','18':'貿易百貨','19':'綜合','20':'其他','21':'化學工業','22':'生技醫療','23':'油電燃氣','24':'半導體業','25':'電腦及週邊設備','26':'光電業','27':'通信網路','28':'電子零組件','29':'電子通路','30':'資訊服務','31':'其他電子','32':'文化創意','33':'農業科技','34':'電子商務','35':'綠能環保','36':'數位雲端','37':'運動休閒','38':'居家生活','80':'管理股票','91':'存託憑證'};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const failed = [];
let lastReq = 0;
async function get(url) {
  for (let i = 1; i <= 5; i++) {
    // 每次請求至少間隔 1.5 秒，避免觸發證交所的流量保護（會回 307）
    const wait = lastReq + 1500 - Date.now(); if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = (await r.text()).trim();
      if (!t) return [];
      const j = JSON.parse(t);
      return Array.isArray(j) ? j : [];
    } catch (e) {
      console.warn(`  第 ${i} 次失敗 ${url}: ${e.message}`);
      if (i < 5) await sleep(10000 * i);
    }
  }
  failed.push(url);
  return null;
}

const norm = k => String(k).replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')');
function pick(o, res) {
  if (!o) return undefined;
  const keys = Object.keys(o);
  for (const re of res) for (const k of keys) if (re.test(norm(k))) { const v = o[k]; if (v !== '' && v != null && String(v).trim() !== '') return v; }
  return undefined;
}
const num = v => { if (v == null) return null; const n = Number(String(v).replace(/[,%\s+]/g, '')); return Number.isFinite(n) ? n : null; };
const str = v => v == null ? '' : String(v).trim();
const K = {
  ban: [/統一編號|UnifiedBusiness/i],
  code: [/^公司代號$|^Code$|^SecuritiesCompanyCode$|^CompanyCode$/i],
  name: [/^公司名稱$|^CompanyName$/i], short: [/公司簡稱|CompanyAbbreviation|^Name$/i],
  industry: [/^產業別$|SecuritiesIndustryCode|Industry/i],
  listDate: [/上市日期|上櫃日期|興櫃日期|DateOfListing|ListingDate/i],
  chair: [/^董事長$|^Chairman$/i], gm: [/^總經理$|^GeneralManager$/i],
  ym: [/資料年月|YearMonth/i],
  rev: [/營業收入-當月營收/], revPrev: [/營業收入-上月營收/], revLY: [/營業收入-去年當月營收/],
  mom: [/上月比較增減/], yoy: [/去年同月增減/], cum: [/累計營業收入-當月累計營收/], cumLY: [/累計營業收入-去年累計營收/], cumYoy: [/前期比較增減/],
  year: [/^年度$|^Year$/i], q: [/^季別$|^Season$/i],
  revenue: [/^營業收入(合計)?$/, /^收益(合計)?$/, /^收入(合計)?$/, /^淨收益$/],
  nii: [/^利息淨收益$/], nonii: [/^利息以外淨(損益|收益)$/],
  gross: [/^營業毛利\(毛損\)淨額$/, /^營業毛利\(毛損\)$/],
  op: [/^營業利益\(損失\)$/],
  ni: [/^本期淨利\(淨損\)$/, /^本期稅後淨利\(淨損\)$/, /^繼續營業單位本期淨利\(淨損\)$/],
  niP: [/^淨利\(淨損\)歸屬於母公司業主$/, /淨利.*歸屬於母公司業主/],
  eps: [/基本每股盈餘/],
  assets: [/^資產總(額|計)$/, /^資產合計$/], liab: [/^負債總(額|計)$/, /^負債合計$/],
  equity: [/^權益總(額|計)$/, /^權益合計$/], eqP: [/^歸屬於母公司業主之權益(合計)?$/],
  ca: [/^流動資產(合計)?$/], cl: [/^流動負債(合計)?$/], bvps: [/每股參考淨值/],
  date: [/^出表日期$|^Date$/i],
  epsR: [/^EPS$/],
  pe: [/^PEratio$|^PriceEarningRatio$/i], yld: [/^DividendYield$|^YieldRatio$/i], pb: [/^PBratio$|^PriceBookRatio$/i],
  close: [/^ClosingPrice$|^Close$|^LatestPrice$/i], chg: [/^Change$/i]
};
const P = (o, k) => pick(o, K[k]);
const codeOf = o => str(P(o, 'code'));

async function all(urls) {
  const out = new Map();
  for (const u of urls) {
    const rows = await get(u);
    for (const r of rows || []) { const c = codeOf(r); if (c && !out.has(c)) out.set(c, r); }
  }
  return out;
}

// 興櫃「EPS 排名」是最近一次「必須公布」的財報：半年報（Q2 累計）或年報（Q4）。
// 依台灣日期推斷期間：9～12 月為今年上半年；1～3 月為去年上半年；4～8 月為去年全年。
function mandatoryPeriod() {
  const t = new Date(Date.now() + 8 * 3600e3), y = t.getUTCFullYear() - 1911, m = t.getUTCMonth() + 1;
  return m >= 9 ? { y, q: 2 } : m <= 3 ? { y: y - 1, q: 2 } : { y: y - 1, q: 4 };
}
// 沒有官方本益比時（興櫃），以最近一期 EPS 年化估算
function estimate(co, rankEps) {
  const cands = [];
  if (co.q && co.q.eps != null && co.q.y && co.q.q) cands.push({ y: co.q.y, q: co.q.q, eps: co.q.eps });
  if (rankEps != null) {
    let p = mandatoryPeriod();
    if (co.q && co.q.eps != null && Math.abs(co.q.eps - rankEps) < 0.005) p = { y: co.q.y, q: co.q.q };
    cands.push({ ...p, eps: rankEps });
  }
  if (!cands.length) return null;
  const b = cands.sort((a, c) => (c.y * 10 + c.q) - (a.y * 10 + a.q))[0];
  const annual = b.eps * 4 / b.q;
  const close = co.price?.close;
  const bvps = co.q?.bvps;
  return {
    basis: b, annualEps: +annual.toFixed(2),
    pe: close > 0 && annual > 0 ? +(close / annual).toFixed(2) : null,
    pb: close > 0 && bvps > 0 ? +(close / bvps).toFixed(2) : null
  };
}

const ymAdd = (ym, d) => { const y = Math.floor(ym / 100), m = ym % 100 - 1 + d; return (y + Math.floor(m / 12)) * 100 + ((m % 12) + 12) % 12 + 1; };
function upsert(arr, key, rec, keyName) {
  const i = arr.findIndex(x => x[keyName] === key);
  if (i < 0) arr.push(rec); else arr[i] = { ...arr[i], ...Object.fromEntries(Object.entries(rec).filter(([, v]) => v != null)) };
}

async function main() {
  await mkdir('data/co', { recursive: true });
  const index = {};
  const done = new Set();
  let count = 0;
  for (const [market, src] of Object.entries(MARKETS)) {
    console.log(`== ${market}`);
    const basic = await all(src.basic);
    if (!basic.size) { console.warn(`  ${market} 基本資料取得失敗，略過`); continue; }
    const [rev, inc, bal, val, px] = [await all(src.rev), await all(src.inc), await all(src.bal), await all(src.val), await all(src.px)];
    const epsRank = await all(src.eps || []);
    for (const [code, b] of basic) {
      const ban = str(P(b, 'ban')).replace(/\D/g, '');
      const ind = str(P(b, 'industry'));
      const industry = INDUSTRY[ind.padStart(2, '0')] || ind;
      const short = str(P(b, 'short')) || str(P(b, 'name'));
      if (done.has(code)) continue;   // 同一代號已在前面的市場處理過
      done.add(code);
      if (ban && !index[ban.padStart(8, '0')]) index[ban.padStart(8, '0')] = [code, market, short, industry];

      const file = `data/co/${code}.json`;
      let co = {};
      if (existsSync(file)) { try { co = JSON.parse(await readFile(file, 'utf8')); } catch {} }
      const h = co.hist || {};
      h.m ||= []; h.q ||= []; h.d ||= [];
      Object.assign(co, {
        code, market, ban, name: str(P(b, 'name')), short, industry,
        chair: str(P(b, 'chair')), gm: str(P(b, 'gm')), listDate: str(P(b, 'listDate'))
      });

      const r = rev.get(code);
      if (r) {
        const ym = num(P(r, 'ym'));
        co.month = { ym, rev: num(P(r, 'rev')), prev: num(P(r, 'revPrev')), ly: num(P(r, 'revLY')),
          mom: num(P(r, 'mom')), yoy: num(P(r, 'yoy')), cum: num(P(r, 'cum')), cumLY: num(P(r, 'cumLY')), cumYoy: num(P(r, 'cumYoy')) };
        if (ym) {
          upsert(h.m, ym, { ym, rev: co.month.rev, cum: co.month.cum, yoy: co.month.yoy }, 'ym');
          // 同一筆資料內也有上月與去年同月，一併補進歷史
          if (co.month.prev != null && !h.m.some(x => x.ym === ymAdd(ym, -1))) h.m.push({ ym: ymAdd(ym, -1), rev: co.month.prev });
          if (co.month.ly != null && !h.m.some(x => x.ym === ymAdd(ym, -12))) h.m.push({ ym: ymAdd(ym, -12), rev: co.month.ly, cum: co.month.cumLY });
          h.m.sort((a, b) => a.ym - b.ym);
        }
      }

      const i = inc.get(code), s = bal.get(code);
      if (i || s) {
        const y = num(P(i || s, 'year')), q = num(P(i || s, 'q'));
        // 銀行業沒有「營業收入」，以 利息淨收益 + 利息以外淨損益 作為淨收益
        let revenue = num(P(i, 'revenue'));
        if (revenue == null && i) { const a = num(P(i, 'nii')), b2 = num(P(i, 'nonii')); if (a != null || b2 != null) revenue = (a || 0) + (b2 || 0); }
        const rec = { y, q, revenue, gross: num(P(i, 'gross')), op: num(P(i, 'op')),
          ni: num(P(i, 'ni')), niP: num(P(i, 'niP')), eps: num(P(i, 'eps')),
          assets: num(P(s, 'assets')), liab: num(P(s, 'liab')), equity: num(P(s, 'equity')), eqP: num(P(s, 'eqP')),
          ca: num(P(s, 'ca')), cl: num(P(s, 'cl')), bvps: num(P(s, 'bvps')) };
        co.q = rec;
        if (y && q) { const key = y * 10 + q; rec.k = key; upsert(h.q, key, rec, 'k'); h.q.sort((a, b) => a.k - b.k); }
      }

      const v = val.get(code), p = px.get(code);
      if (v || p) {
        const d = num(P(p || v, 'date'));
        // 興櫃股票當天沒有成交時成交價為 0，改用當日均價或前一日均價
        let close = num(P(p, 'close'));
        if (!(close > 0)) close = num(pick(p, [/^Average$/i])) || num(pick(p, [/^PreviousAveragePrice$/i]));
        if (!(close > 0)) close = null;
        co.price = { d, close, chg: num(P(p, 'chg')), pe: num(P(v, 'pe')), pb: num(P(v, 'pb')), yld: num(P(v, 'yld')) };
        delete co.est;
        if (co.price.pe == null && market === '興櫃') {
          const e = estimate(co, num(P(epsRank.get(code), 'epsR')));
          if (e) { co.est = e; co.price.pe = e.pe; co.price.pb = e.pb; }
        }
        if (d) { upsert(h.d, d, { d, c: co.price.close, pe: co.price.pe, pb: co.price.pb, y: co.price.yld }, 'd'); h.d.sort((a, b) => a.d - b.d); if (h.d.length > 2000) h.d = h.d.slice(-2000); }
      }
      co.hist = h;
      delete co.updated;
      await writeFile(file, JSON.stringify(co));
      count++;
    }
    console.log(`  ${basic.size} 家`);
  }
  if (!count) throw new Error('沒有取得任何公司資料');
  await writeFile('data/index.json', JSON.stringify({ updated: new Date().toISOString(), failed, list: index }));
  console.log(`完成：${count} 家公司，索引 ${Object.keys(index).length} 筆；失敗的資料集 ${failed.length} 個`);
}
main().catch(e => { console.error(e); process.exit(1); });
