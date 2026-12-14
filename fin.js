// 財報分析模組：統一編號 → 上市/上櫃/興櫃代號 → 月營收、最新一季損益/資產負債、估值、比率
window.Fin = (() => {
'use strict';
const TWSE = 'https://openapi.twse.com.tw/v1';
const TPEX = 'https://www.tpex.org.tw/openapi/v1';
const SUFFIX = ['ci', 'basi', 'bd', 'fh', 'ins', 'mim'];   // 一般業、銀行、證券、金控、保險、異業
const MARKETS = {
  上市: {
    basic: [TWSE + '/opendata/t187ap03_L'],
    rev: [TWSE + '/opendata/t187ap05_L'],
    inc: SUFFIX.map(s => `${TWSE}/opendata/t187ap06_L_${s}`),
    bal: SUFFIX.map(s => `${TWSE}/opendata/t187ap07_L_${s}`),
    val: [TWSE + '/exchangeReport/BWIBBU_ALL'],
    px: [TWSE + '/exchangeReport/STOCK_DAY_ALL']
  },
  上櫃: {
    basic: [TPEX + '/mopsfin_t187ap03_O'],
    rev: [TPEX + '/mopsfin_t187ap05_O'],
    inc: SUFFIX.map(s => `${TPEX}/mopsfin_t187ap06_O_${s}`),
    bal: SUFFIX.map(s => `${TPEX}/mopsfin_t187ap07_O_${s}`),
    val: [TPEX + '/tpex_mainboard_peratio_analysis'],
    px: [TPEX + '/tpex_mainboard_daily_close_quotes']
  },
  興櫃: {
    basic: [TPEX + '/mopsfin_t187ap03_R'],
    rev: [TPEX + '/mopsfin_t187ap05_R'],
    inc: [], bal: [], val: [], px: [TPEX + '/tpex_esb_latest_statistics']
  }
};
const INDUSTRY = {'01':'水泥工業','02':'食品工業','03':'塑膠工業','04':'紡織纖維','05':'電機機械','06':'電器電纜','08':'玻璃陶瓷','09':'造紙工業','10':'鋼鐵工業','11':'橡膠工業','12':'汽車工業','14':'建材營造','15':'航運業','16':'觀光餐旅','17':'金融保險','18':'貿易百貨','19':'綜合','20':'其他','21':'化學工業','22':'生技醫療','23':'油電燃氣','24':'半導體業','25':'電腦及週邊設備','26':'光電業','27':'通信網路','28':'電子零組件','29':'電子通路','30':'資訊服務','31':'其他電子','32':'文化創意','33':'農業科技','34':'電子商務','35':'綠能環保','36':'數位雲端','37':'運動休閒','38':'居家生活','80':'管理股票','91':'存託憑證'};

// ---- 取資料（每個網址只抓一次）----
const store = new Map();
const errors = new Set();
function get(url) {
  if (!store.has(url)) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
    store.set(url, fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(j => Array.isArray(j) ? j : [])
      .catch(e => { errors.add(new URL(url).host); return []; })
      .finally(() => clearTimeout(t)));
  }
  return store.get(url);
}

// ---- 欄位模糊比對：各資料集欄位名稱不一，用正規式挑 ----
const norm = k => String(k).replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')');
function pick(o, ...res) {
  if (!o) return undefined;
  const keys = Object.keys(o);
  for (const re of res) for (const k of keys) if (re.test(norm(k))) { const v = o[k]; if (v !== '' && v != null) return v; }
  return undefined;
}
const num = v => { if (v == null) return NaN; const n = Number(String(v).replace(/[,%\s]/g, '')); return isFinite(n) ? n : NaN; };
const K = {
  ban: [/統一編號|UnifiedBusiness|BusinessNo/i],
  code: [/^公司代號$|^Code$|^SecuritiesCompanyCode$|^CompanyCode$|股票代號|證券代號/i],
  short: [/公司簡稱|CompanyAbbreviation|^Name$|^CompanyName$/i],
  industry: [/^產業別$|Industry/i],
  listDate: [/上市日期|上櫃日期|興櫃日期|ListingDate|DateOfListing/i],
  chair: [/^董事長$|Chairman/i], gm: [/^總經理$|GeneralManager/i],
  ym: [/資料年月|^YearMonth$|DataYearMonth/i],
  rev: [/^營業收入-當月營收$|當月營收|MonthlyRevenue|CurrentMonthRevenue/i],
  revPrev: [/上月營收(?!.*增減)|LastMonthRevenue/i],
  revLY: [/去年當月營收|LastYearMonthRevenue|SameMonthLastYear/i],
  mom: [/上月比較增減|MoM|ComparedWithLastMonth/i],
  yoy: [/去年同月增減|YoY|ComparedWithLastYear/i],
  cum: [/當月累計營收|AccumulatedRevenue|Cumulative.*Current/i],
  cumYoy: [/前期比較增減|AccumulatedYoY/i],
  year: [/^年度$|^Year$/i], q: [/^季別$|^Season$|^Quarter$/i],
  revenue: [/^營業收入(合計)?$/, /^收益(合計)?$/, /^收入(合計)?$/, /^淨收益$/, /利息淨收益/, /^Revenue$|OperatingRevenue/i],
  gross: [/^營業毛利\(毛損\)淨額$/, /^營業毛利\(毛損\)$/, /^營業毛利/, /GrossProfit/i],
  op: [/^營業利益\(損失\)$/, /^營業利益/, /OperatingIncome/i],
  ni: [/^本期淨利\(淨損\)$/, /^本期稅後淨利\(淨損\)$/, /^本期淨利/, /^本期稅後淨利/, /NetIncome|ProfitLoss/i],
  niParent: [/淨利\(淨損\)?歸屬於母公司業主/, /淨利.*歸屬於母公司/, /^母公司業主\(淨利/],
  eps: [/基本每股盈餘/, /EPS|EarningsPerShare/i],
  assets: [/^資產總(額|計)$/, /^資產合計$/, /TotalAssets/i],
  liab: [/^負債總(額|計)$/, /^負債合計$/, /TotalLiabilities/i],
  equity: [/^權益總(額|計)$/, /^權益合計$/, /TotalEquity/i],
  eqParent: [/^歸屬於母公司業主之權益(合計)?$/, /^母公司業主權益/],
  ca: [/^流動資產(合計)?$/, /CurrentAssets/i], cl: [/^流動負債(合計)?$/, /CurrentLiabilities/i],
  pe: [/^PEratio$|本益比|PriceEarningRatio|^PE$/i], yld: [/DividendYield|殖利率|YieldRatio/i], pb: [/^PBratio$|淨值比|PriceBookRatio|^PB$/i],
  close: [/^ClosingPrice$|^Close$|收盤價|^LatestPrice$|^Average$/i], chg: [/^Change$|漲跌(價差)?$/i]
};
const P = (o, k) => pick(o, ...K[k]);
const codeOf = o => String(P(o, 'code') ?? '').trim();

// ---- 索引：統一編號 → {market, code, row} ----
let indexP = null;
function index() {
  if (!indexP) indexP = Promise.all(Object.entries(MARKETS).map(async ([m, c]) => {
    const rows = (await Promise.all(c.basic.map(get))).flat();
    return rows.map(row => ({ market: m, row, ban: String(P(row, 'ban') ?? '').replace(/\D/g, '').padStart(8, '0'), code: codeOf(row) }));
  })).then(all => { const map = new Map(); for (const e of all.flat()) if (e.ban !== '00000000' && !map.has(e.ban)) map.set(e.ban, e); return map; });
  return indexP;
}
async function findRow(urls, code) {
  for (const u of urls) { const r = (await get(u)).find(x => codeOf(x) === code); if (r) return r; }
  return null;
}

async function forId(id) {
  const hit = (await index()).get(id);
  if (!hit) return null;
  const c = MARKETS[hit.market], code = hit.code, b = hit.row;
  const [rev, inc, bal, val, px] = await Promise.all([findRow(c.rev, code), findRow(c.inc, code), findRow(c.bal, code), findRow(c.val, code), findRow(c.px, code)]);
  const ind = String(P(b, 'industry') ?? '');
  const f = {
    market: hit.market, code, short: P(b, 'short') || '', industry: INDUSTRY[ind.padStart(2, '0')] || ind,
    listDate: P(b, 'listDate') || '', chair: P(b, 'chair') || '', gm: P(b, 'gm') || '',
    close: num(P(px, 'close')), chg: num(P(px, 'chg')),
    pe: num(P(val, 'pe')), yld: num(P(val, 'yld')), pb: num(P(val, 'pb')),
    month: rev ? {
      ym: P(rev, 'ym') || '', cur: num(P(rev, 'rev')), prev: num(P(rev, 'revPrev')), ly: num(P(rev, 'revLY')),
      mom: num(P(rev, 'mom')), yoy: num(P(rev, 'yoy')), cum: num(P(rev, 'cum')), cumYoy: num(P(rev, 'cumYoy'))
    } : null,
    q: inc || bal ? {
      year: P(inc || bal, 'year') || '', q: P(inc || bal, 'q') || '',
      revenue: num(P(inc, 'revenue')), gross: num(P(inc, 'gross')), op: num(P(inc, 'op')),
      ni: num(P(inc, 'ni')), niParent: num(P(inc, 'niParent')), eps: num(P(inc, 'eps')),
      assets: num(P(bal, 'assets')), liab: num(P(bal, 'liab')), equity: num(P(bal, 'equity')),
      eqParent: num(P(bal, 'eqParent')), ca: num(P(bal, 'ca')), cl: num(P(bal, 'cl'))
    } : null,
    raw: { 基本資料: b, 月營收: rev, 損益表: inc, 資產負債表: bal, 估值: val, 行情: px }
  };
  const q = f.q;
  if (q) {
    const div = (a, b) => isFinite(a) && isFinite(b) && b !== 0 ? a / b * 100 : NaN;
    const qn = Math.min(4, Math.max(1, num(q.q) || 4));
    const ni = isFinite(q.niParent) ? q.niParent : q.ni, eq = isFinite(q.eqParent) ? q.eqParent : q.equity;
    f.ratio = {
      gm: div(q.gross, q.revenue), om: div(q.op, q.revenue), nm: div(q.ni, q.revenue),
      roe: div(ni * 4 / qn, eq), debt: div(q.liab, q.assets), cur: div(q.ca, q.cl)
    };
  }
  return f;
}

async function enrich(list, onProgress) {
  errors.clear();
  let n = 0;
  const targets = list.filter(r => /^\d{8}$/.test(r.id));
  await Promise.all(targets.map(async r => {
    try { r.fin = await forId(r.id); } catch { r.fin = null; }
    onProgress && onProgress(++n, targets.length);
  }));
  return [...errors];
}

// ---- 呈現 ----
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ok = v => typeof v === 'number' && isFinite(v);
const pct = (v, d = 1) => ok(v) ? (v > 0 ? '+' : '') + v.toFixed(d) + '%' : '—';
const pctP = (v, d = 1) => ok(v) ? v.toFixed(d) + '%' : '—';
const x2 = v => ok(v) ? v.toFixed(2) : '—';
// 財報與月營收單位為「千元」
const amt = k => { if (!ok(k)) return '—'; const a = Math.abs(k), s = k < 0 ? '-' : '';
  return a >= 1e5 ? s + (a / 1e5).toLocaleString('zh-TW', { maximumFractionDigits: 1 }) + ' 億' : s + (a / 10).toLocaleString('zh-TW', { maximumFractionDigits: 0 }) + ' 萬'; };
const cls = v => ok(v) ? (v < 0 ? 'neg' : 'pos') : '';
const ymTxt = s => { const m = String(s).match(/^(\d{2,3})(\d{2})$/); return m ? `${+m[1] + 1911} 年 ${+m[2]} 月` : String(s); };
const qTxt = q => q ? `${+q.year + 1911 || q.year} 年 Q${q.q}` : '';

function bars(rows, fmt) {
  const max = Math.max(...rows.map(r => Math.abs(r.v)).filter(ok), 0) || 1;
  return `<div class="bars">${rows.map(r => `<div class="br"><span class="bl">${esc(r.label)}</span>
    <span class="bt"><i class="${r.hi ? 'hi ' : ''}${cls(r.v)}" style="width:${ok(r.v) ? Math.max(2, Math.abs(r.v) / max * 100) : 0}%"></i></span>
    <span class="bv ${cls(r.v)}">${esc(fmt(r.v))}</span></div>`).join('')}</div>`;
}

function section(f) {
  if (f === null) return '';
  if (!f) return '';
  const m = f.month, q = f.q, r = f.ratio || {};
  const head = `<div class="fhead"><span class="tag mk">${esc(f.market)}</span> <b>${esc(f.code)}</b> ${esc(f.short)}
    ${f.industry ? `<span class="muted">· ${esc(f.industry)}</span>` : ''}
    ${ok(f.close) ? `<span class="px">收盤 <b>${f.close.toLocaleString('zh-TW')}</b> <span class="${cls(f.chg)}">${ok(f.chg) ? (f.chg > 0 ? '▲' : f.chg < 0 ? '▼' : '') + Math.abs(f.chg) : ''}</span></span>` : ''}</div>`;
  const kpi = (label, v, sub) => `<div class="kpi"><div class="kl">${label}</div><div class="kv">${v}</div>${sub ? `<div class="ks">${sub}</div>` : ''}</div>`;
  const rev = m ? `<h4>月營收 · ${esc(ymTxt(m.ym))}</h4>
    <div class="kpis">${kpi('當月營收', esc(amt(m.cur)), `月增 <b class="${cls(m.mom)}">${pct(m.mom)}</b> · 年增 <b class="${cls(m.yoy)}">${pct(m.yoy)}</b>`)}
    ${kpi('今年累計', esc(amt(m.cum)), `較去年 <b class="${cls(m.cumYoy)}">${pct(m.cumYoy)}</b>`)}</div>
    ${bars([{ label: '去年同月', v: m.ly }, { label: '上月', v: m.prev }, { label: '本月', v: m.cur, hi: 1 }], amt)}` : '';
  const pl = q ? `<h4>最新財報 · ${esc(qTxt(q))}（年度累計）</h4>
    <div class="kpis">${kpi('營業收入', esc(amt(q.revenue)))}${kpi('稅後淨利', `<span class="${cls(q.ni)}">${esc(amt(q.ni))}</span>`)}${kpi('EPS', `${x2(q.eps)} <small>元</small>`)}
    ${kpi('總資產', esc(amt(q.assets)))}${kpi('股東權益', esc(amt(q.equity)))}${kpi('總負債', esc(amt(q.liab)))}</div>
    <h4>關鍵指標</h4>
    ${bars([{ label: '毛利率', v: r.gm }, { label: '營業利益率', v: r.om }, { label: '淨利率', v: r.nm }, { label: 'ROE（年化）', v: r.roe }], v => pctP(v))}
    ${bars([{ label: '負債比', v: r.debt }, { label: '流動比率', v: r.cur }], v => pctP(v, 0))}` : '';
  const valn = [ok(f.pe) && kpi('本益比', x2(f.pe)), ok(f.pb) && kpi('股價淨值比', x2(f.pb)), ok(f.yld) && kpi('殖利率', pctP(f.yld, 2))].filter(Boolean).join('');
  const none = !m && !q && !valn ? '<p class="muted">已找到股票代號，但暫時取不到財報數字（來源可能尚未公布或無法連線）。</p>' : '';
  return `<section class="fin">${head}${rev}${pl}${valn ? `<h4>估值</h4><div class="kpis">${valn}</div>` : ''}${none}
    <details class="raw"><summary>原始資料欄位</summary><pre>${esc(JSON.stringify(f.raw, null, 1))}</pre></details>
    <p class="note">金額單位換算自千元；ROE 以年度累計淨利年化估算。資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI，自動計算僅供參考，非投資建議。</p></section>`;
}

const METRICS = [
  ['月營收年增率', f => f.month?.yoy, pct], ['累計營收年增率', f => f.month?.cumYoy, pct],
  ['毛利率', f => f.ratio?.gm, pctP], ['營業利益率', f => f.ratio?.om, pctP], ['淨利率', f => f.ratio?.nm, pctP],
  ['ROE（年化）', f => f.ratio?.roe, pctP], ['EPS（累計）', f => f.q?.eps, x2], ['負債比', f => f.ratio?.debt, pctP],
  ['本益比', f => f.pe, x2], ['殖利率', f => f.yld, v => pctP(v, 2)], ['當月營收', f => f.month?.cur, amt]
];
function compare(list) {
  const fs = list.filter(r => r.fin);
  if (fs.length < 2) return '';
  const label = r => `${r.fin.code} ${r.fin.short || r.name || ''}`.trim();
  const blocks = METRICS.map(([name, get, fmt]) => {
    const rows = fs.map(r => ({ label: label(r), v: get(r.fin) })).filter(x => ok(x.v));
    if (rows.length < 2) return '';
    const best = rows.reduce((a, b) => (name === '負債比' || name === '本益比' ? b.v < a.v : b.v > a.v) ? b : a);
    best.hi = 1;
    return `<div class="cmp"><h4>${name}</h4>${bars(rows, fmt)}</div>`;
  }).join('');
  return blocks ? `<h2>財務比較（${fs.length} 家）</h2><p class="muted">紅色長條為該項表現最佳者（負債比、本益比以低者為佳）。數字依台股慣例：紅色為增加、綠色為減少。</p><div class="cmps">${blocks}</div>` : '';
}

function flat(f) {
  if (!f) return { 股票代號: '', 市場: '' };
  const m = f.month || {}, q = f.q || {}, r = f.ratio || {};
  const n = (v, d = 2) => ok(v) ? +v.toFixed(d) : '';
  return {
    股票代號: f.code, 市場: f.market, 產業別: f.industry, 收盤價: n(f.close),
    營收年月: m.ym || '', '當月營收(千元)': n(m.cur, 0), '月增率(%)': n(m.mom), '年增率(%)': n(m.yoy), '累計營收(千元)': n(m.cum, 0), '累計年增率(%)': n(m.cumYoy),
    財報期間: q.year ? `${q.year}Q${q.q}` : '', '營業收入(千元)': n(q.revenue, 0), '稅後淨利(千元)': n(q.ni, 0), EPS: n(q.eps),
    '總資產(千元)': n(q.assets, 0), '總負債(千元)': n(q.liab, 0), '股東權益(千元)': n(q.equity, 0),
    '毛利率(%)': n(r.gm), '營業利益率(%)': n(r.om), '淨利率(%)': n(r.nm), 'ROE年化(%)': n(r.roe), '負債比(%)': n(r.debt), '流動比率(%)': n(r.cur),
    本益比: n(f.pe), 股價淨值比: n(f.pb), '殖利率(%)': n(f.yld)
  };
}

return { enrich, section, compare, flat, _test: { pick, K, ok } };
})();
