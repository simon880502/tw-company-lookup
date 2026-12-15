// 財報分析模組：讀取 GitHub Actions 每天更新的 data/ 檔案（同網域，不受瀏覽器跨網域限制）
window.Fin = (() => {
'use strict';
const BASE = 'data/';
let indexP = null, updated = '', loadErr = '';
const coCache = new Map();

async function json(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
function index() {
  if (!indexP) indexP = json(BASE + 'index.json')
    .then(j => { updated = j.updated || ''; return j.list || {}; })
    .catch(e => { loadErr = '無法讀取財報資料檔（' + e.message + '）'; indexP = null; return {}; });
  return indexP;
}
function company(code) {
  if (!coCache.has(code)) coCache.set(code, json(`${BASE}co/${encodeURIComponent(code)}.json`).catch(() => null));
  return coCache.get(code);
}

const ok = v => typeof v === 'number' && isFinite(v);
const div = (a, b) => ok(a) && ok(b) && b !== 0 ? a / b * 100 : null;
const sub = (a, b) => ok(a) && ok(b) ? a - b : null;

// 季報為「年度累計」，換算成單季
function quarters(hq) {
  const by = new Map((hq || []).map(r => [r.y * 10 + r.q, r]));
  return (hq || []).filter(r => r.y && r.q).sort((a, b) => a.k - b.k).map(r => {
    const p = r.q > 1 ? by.get(r.y * 10 + r.q - 1) : null;
    const one = k => r.q === 1 ? r[k] : p ? sub(r[k], p[k]) : null;
    const s = { key: r.y * 10 + r.q, label: `${r.y + 1911}Q${r.q}`, revenue: one('revenue'), gross: one('gross'), op: one('op'),
      ni: one('ni'), niP: ok(r.niP) ? one('niP') : one('ni'), eps: one('eps'),
      assets: r.assets, liab: r.liab, equity: r.equity, eqP: r.eqP };
    s.gm = div(s.gross, s.revenue); s.om = div(s.op, s.revenue); s.nm = div(s.ni, s.revenue);
    s.debt = div(r.liab, r.assets);
    const eq = ok(r.eqP) ? r.eqP : r.equity;
    s.roe = ok(s.niP) && ok(eq) && eq ? s.niP * 4 / eq * 100 : null;
    return s;
  });
}

function build(co) {
  const q = co.q, m = co.month, p = co.price || {};
  const f = {
    market: co.market, code: co.code, short: co.short, industry: co.industry, listDate: co.listDate,
    close: p.close, chg: p.chg, pe: p.pe, pb: p.pb, yld: p.yld, priceDate: p.d, est: co.est || null,
    month: m ? { ym: m.ym, cur: m.rev, prev: m.prev, ly: m.ly, mom: m.mom, yoy: m.yoy, cum: m.cum, cumYoy: m.cumYoy } : null,
    q: q ? { year: q.y, q: q.q, revenue: q.revenue, gross: q.gross, op: q.op, ni: q.ni, niParent: q.niP, eps: q.eps,
      assets: q.assets, liab: q.liab, equity: q.equity, eqParent: q.eqP, ca: q.ca, cl: q.cl } : null,
    hist: { m: (co.hist?.m || []).slice().sort((a, b) => a.ym - b.ym), q: quarters(co.hist?.q), d: (co.hist?.d || []).slice().sort((a, b) => a.d - b.d) }
  };
  if (f.q) {
    const x = f.q, qn = Math.min(4, Math.max(1, x.q || 4));
    const ni = ok(x.niParent) ? x.niParent : x.ni, eq = ok(x.eqParent) ? x.eqParent : x.equity;
    f.ratio = { gm: div(x.gross, x.revenue), om: div(x.op, x.revenue), nm: div(x.ni, x.revenue),
      roe: ok(ni) && ok(eq) && eq ? ni * 4 / qn / eq * 100 : null, debt: div(x.liab, x.assets), cur: div(x.ca, x.cl) };
  }
  // 月營收年增率：優先用官方數字，否則用 12 個月前資料計算
  const byYm = new Map(f.hist.m.map(r => [r.ym, r]));
  for (const r of f.hist.m) {
    if (!ok(r.yoy)) { const y = Math.floor(r.ym / 100), mm = r.ym % 100, ly = byYm.get((y - 1) * 100 + mm); r.yoy = ly ? div(sub(r.rev, ly.rev), ly.rev) : null; }
  }
  return f;
}

async function enrich(list, onProgress) {
  loadErr = '';
  const idx = await index();
  let n = 0;
  const targets = list.filter(r => /^\d{8}$/.test(r.id));
  await Promise.all(targets.map(async r => {
    const e = idx[r.id];
    r.fin = null;
    if (e) { const co = await company(e[0]); if (co) r.fin = build(co); }
    onProgress && onProgress(++n, targets.length);
  }));
  return loadErr ? [loadErr] : [];
}

// ---------- 格式 ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct = (v, d = 1) => ok(v) ? (v > 0 ? '+' : '') + v.toFixed(d) + '%' : '—';
const pctP = (v, d = 1) => ok(v) ? v.toFixed(d) + '%' : '—';
const x2 = v => ok(v) ? v.toFixed(2) : '—';
const amt = k => { if (!ok(k)) return '—'; const a = Math.abs(k), s = k < 0 ? '-' : '';   // 單位：千元
  return a >= 1e5 ? s + (a / 1e5).toLocaleString('zh-TW', { maximumFractionDigits: 1 }) + ' 億' : s + (a / 10).toLocaleString('zh-TW', { maximumFractionDigits: 0 }) + ' 萬'; };
const cls = v => ok(v) ? (v < 0 ? 'neg' : v > 0 ? 'pos' : '') : '';
const ymTxt = ym => ym ? `${Math.floor(ym / 100) + 1911}/${String(ym % 100).padStart(2, '0')}` : '';
const dTxt = d => { const s = String(d || ''); const m = s.match(/^(\d{2,3})(\d{2})(\d{2})$/); return m ? `${+m[1] + 1911}/${m[2]}/${m[3]}` : s; };
const qTxt = q => q ? `${q.year + 1911} 年 Q${q.q}` : '';

function bars(rows, fmt) {
  const max = Math.max(...rows.map(r => Math.abs(r.v)).filter(ok), 0) || 1;
  return `<div class="bars">${rows.map(r => `<div class="br"><span class="bl">${esc(r.label)}</span>
    <span class="bt"><i class="${r.hi ? 'hi ' : ''}${cls(r.v)}" style="width:${ok(r.v) ? Math.max(2, Math.abs(r.v) / max * 100) : 0}%"></i></span>
    <span class="bv ${cls(r.v)}">${esc(fmt(r.v))}</span></div>`).join('')}</div>`;
}

// ---------- 走勢圖（SVG，依容器寬度繪製）----------
const specs = new Map(); let seq = 0;
const COLORS = ['#e8251a', '#1f6feb', '#0f8a4a', '#b26b00', '#8a3ffc', '#00838f', '#c2185b', '#5d4037'];
function chart(spec) {
  const pts = spec.series.reduce((n, s) => Math.max(n, s.values.filter(ok).length), 0);
  if (pts < 2) return '';
  const id = 'ch' + (++seq);
  specs.set(id, spec);
  return `<figure class="chart"><figcaption>${esc(spec.title)}</figcaption><div class="cv" id="${id}"></div></figure>`;
}
function nice(min, max) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min, step0 = span / 4, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= step0) || mag * 10;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const t = []; for (let v = lo; v <= hi + step / 2; v += step) t.push(+v.toFixed(10));
  return t;
}
function draw(el) {
  const s = specs.get(el.id); if (!s) return;
  const W = Math.max(240, el.clientWidth), H = s.h || 190;
  const multi = s.series.length > 1;
  const m = { l: 56, r: s.type === 'line' && multi ? 78 : 14, t: 12, b: 26 };
  const vals = s.series.flatMap(x => x.values).filter(ok);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (s.type === 'bar' || s.zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  const ticks = nice(lo, hi); lo = ticks[0]; hi = ticks[ticks.length - 1];
  const n = s.labels.length, iw = W - m.l - m.r, ih = H - m.t - m.b;
  const y = v => m.t + ih - (v - lo) / (hi - lo) * ih;
  const band = iw / n, xc = i => m.l + band * (i + .5);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 64))));
  let g = '';
  for (const t of ticks) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" class="${t === 0 ? 'ax0' : 'gl'}"/><text x="${m.l - 6}" y="${y(t) + 4}" class="tk" text-anchor="end">${esc(s.axis(t))}</text>`;
  s.labels.forEach((l, i) => { if (i % every === 0 || i === n - 1 && n <= 8) g += `<text x="${xc(i)}" y="${H - 8}" class="tk" text-anchor="middle">${esc(l)}</text>`; });
  if (s.type === 'bar') {
    const k = s.series.length, bw = Math.max(2, Math.min(28, band * .72 / k));
    s.series.forEach((se, j) => se.values.forEach((v, i) => {
      if (!ok(v)) return;
      const x = xc(i) - bw * k / 2 + bw * j, y0 = y(0), y1 = y(v);
      g += `<rect x="${x}" y="${Math.min(y0, y1)}" width="${bw - 1}" height="${Math.max(1, Math.abs(y1 - y0))}" fill="${se.color || COLORS[j]}" opacity="${se.fade ? .45 : 1}"><title>${esc(s.labels[i] + ' ' + se.name + '：' + s.fmt(v))}</title></rect>`;
    }));
  } else {
    s.series.forEach((se, j) => {
      const c = se.color || COLORS[j % COLORS.length];
      let d = '', pen = false, last = null;
      se.values.forEach((v, i) => { if (!ok(v)) { pen = false; return; } d += (pen ? 'L' : 'M') + xc(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; last = [i, v]; });
      g += `<path d="${d}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>`;
      if (n <= 40) se.values.forEach((v, i) => { if (ok(v)) g += `<circle cx="${xc(i)}" cy="${y(v)}" r="3" fill="${c}"><title>${esc(s.labels[i] + ' ' + se.name + '：' + s.fmt(v))}</title></circle>`; });
      if (multi && last) g += `<text x="${xc(last[0]) + 6}" y="${y(last[1]) + 4 + j * 0}" class="sl" fill="${c}">${esc(se.name)}</text>`;
    });
  }
  // 最新值標示
  const s0 = s.series[0], li = s0.values.map((v, i) => ok(v) ? i : -1).filter(i => i >= 0).pop();
  const latest = !multi && li != null ? `<text x="${W - m.r}" y="${m.t + 2}" class="lv" text-anchor="end">最新 ${esc(s.labels[li])}：${esc(s.fmt(s0.values[li]))}</text>` : '';
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.title)}">${g}${latest}</svg>`;
}
let ro = null;
function drawAll() {
  const els = document.querySelectorAll('.cv');
  if (!ro) ro = new ResizeObserver(es => { for (const e of es) draw(e.target); });
  ro.disconnect();
  els.forEach(el => { draw(el); ro.observe(el); });
}
function begin() { specs.clear(); seq = 0; }

const yiAxis = v => v === 0 ? '0' : ok(v) ? (Math.abs(v) >= 1e5 ? (v / 1e5).toLocaleString('zh-TW', { maximumFractionDigits: 1 }) + '億' : (v / 10).toLocaleString('zh-TW', { maximumFractionDigits: 0 }) + '萬') : '';
const pAxis = v => v + '%';

function trends(f) {
  const hm = f.hist.m.slice(-60), hq = f.hist.q.slice(-20), hd = f.hist.d;
  const out = [
    chart({ title: '月營收', type: 'bar', labels: hm.map(r => ymTxt(r.ym)), series: [{ name: '營收', values: hm.map(r => r.rev), color: '#4b545c' }], fmt: amt, axis: yiAxis }),
    chart({ title: '月營收年增率', type: 'line', zero: true, labels: hm.map(r => ymTxt(r.ym)), series: [{ name: '年增率', values: hm.map(r => r.yoy) }], fmt: v => pct(v), axis: pAxis }),
    chart({ title: '單季營收與稅後淨利', type: 'bar', labels: hq.map(r => r.label), series: [{ name: '營收', values: hq.map(r => r.revenue), color: '#4b545c' }, { name: '稅後淨利', values: hq.map(r => r.ni), color: '#e8251a' }], fmt: amt, axis: yiAxis }),
    chart({ title: '單季 EPS（元）', type: 'bar', labels: hq.map(r => r.label), series: [{ name: 'EPS', values: hq.map(r => r.eps), color: '#e8251a' }], fmt: x2, axis: v => v }),
    chart({ title: '單季利潤率', type: 'line', labels: hq.map(r => r.label), series: [{ name: '毛利率', values: hq.map(r => r.gm) }, { name: '營益率', values: hq.map(r => r.om) }, { name: '淨利率', values: hq.map(r => r.nm) }], fmt: v => pctP(v), axis: pAxis }),
    chart({ title: 'ROE（單季年化）與負債比', type: 'line', labels: hq.map(r => r.label), series: [{ name: 'ROE', values: hq.map(r => r.roe) }, { name: '負債比', values: hq.map(r => r.debt) }], fmt: v => pctP(v), axis: pAxis }),
    chart({ title: '收盤價', type: 'line', labels: hd.map(r => dTxt(r.d).slice(2)), series: [{ name: '收盤價', values: hd.map(r => r.c), color: '#1f6feb' }], fmt: v => ok(v) ? v.toLocaleString('zh-TW') : '—', axis: v => v.toLocaleString('zh-TW') }),
    chart({ title: '本益比', type: 'line', labels: hd.map(r => dTxt(r.d).slice(2)), series: [{ name: '本益比', values: hd.map(r => r.pe), color: '#b26b00' }], fmt: x2, axis: v => v })
  ].filter(Boolean);
  const first = [f.hist.m[0] && ymTxt(f.hist.m[0].ym), f.hist.d[0] && dTxt(f.hist.d[0].d)].filter(Boolean);
  const note = `<p class="note">歷史資料每天自動累積${first.length ? `（月營收自 ${esc(first[0])} 起${first[1] ? `，股價自 ${esc(first[1])} 起` : ''}）` : ''}；資料點越多，走勢越完整。</p>`;
  return out.length ? `<h4>歷史走勢</h4><div class="charts">${out.join('')}</div>${note}` : `<h4>歷史走勢</h4>${note}`;
}

function section(f) {
  if (!f) return '';
  const m = f.month, q = f.q, r = f.ratio || {};
  const head = `<div class="fhead"><span class="tag mk">${esc(f.market)}</span> <b>${esc(f.code)}</b> ${esc(f.short)}
    ${f.industry ? `<span class="muted">· ${esc(f.industry)}</span>` : ''}
    ${ok(f.close) ? `<span class="px">${f.market === '興櫃' ? '成交價' : '收盤'} <b>${f.close.toLocaleString('zh-TW')}</b> <span class="${cls(f.chg)}">${ok(f.chg) && f.chg ? (f.chg > 0 ? '▲' : '▼') + Math.abs(f.chg) : ''}</span></span>` : ''}</div>`;
  const kpi = (label, v, s) => `<div class="kpi"><div class="kl">${label}</div><div class="kv">${v}</div>${s ? `<div class="ks">${s}</div>` : ''}</div>`;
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
  const e = f.est, eb = e && e.basis;
  const ebTxt = eb ? `${eb.y + 1911} 年${eb.q === 4 ? '全年' : eb.q === 2 ? '上半年' : `前 ${eb.q} 季`} EPS ${x2(eb.eps)} 元` : '';
  const valn = e ? [
      kpi('本益比（估）', ok(f.pe) ? x2(f.pe) : ok(e.annualEps) && e.annualEps <= 0 ? '虧損' : '—', eb ? `年化 EPS ${x2(e.annualEps)} 元` : ''),
      ok(f.pb) && kpi('股價淨值比（估）', x2(f.pb))].filter(Boolean).join('')
    : [ok(f.pe) && kpi('本益比', x2(f.pe)), ok(f.pb) && kpi('股價淨值比', x2(f.pb)), ok(f.yld) && kpi('殖利率', pctP(f.yld, 2))].filter(Boolean).join('');
  const estNote = e ? `<p class="note">興櫃公司沒有官方本益比，此處以 ${esc(ebTxt)} 換算全年（× 4 ÷ 季數）後估算：本益比 = 最新成交價 ÷ 年化 EPS；股價淨值比 = 成交價 ÷ 每股淨值。興櫃公司沒有公開的股利資料，因此不提供殖利率。</p>` : '';
  const none = !m && !q && !valn ? '<p class="muted">已找到股票代號，但目前沒有財報數字（可能尚未公布）。</p>' : '';
  return `<section class="fin">${head}${rev}${pl}${valn ? `<h4>估值${f.priceDate ? ` · ${esc(dTxt(f.priceDate))}` : ''}</h4><div class="kpis">${valn}</div>${estNote}` : ''}${none}
    ${trends(f)}
    <p class="note">金額由千元換算；ROE 以淨利年化估算。資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI${updated ? `，更新於 ${esc(new Date(updated).toLocaleString('zh-TW', { hour12: false }))}` : ''}。自動計算僅供參考，非投資建議。</p></section>`;
}

const METRICS = [
  ['月營收年增率', f => f.month?.yoy, pct], ['累計營收年增率', f => f.month?.cumYoy, pct],
  ['毛利率', f => f.ratio?.gm, pctP], ['營業利益率', f => f.ratio?.om, pctP], ['淨利率', f => f.ratio?.nm, pctP],
  ['ROE（年化）', f => f.ratio?.roe, pctP], ['EPS（累計）', f => f.q?.eps, x2], ['負債比', f => f.ratio?.debt, pctP],
  ['本益比（興櫃為估算）', f => f.pe, x2], ['殖利率', f => f.yld, v => pctP(v, 2)], ['當月營收', f => f.month?.cur, amt]
];
function overlay(title, fs, rows, keyOf, labelOf, val, fmt, axis) {
  const keys = [...new Set(fs.flatMap(r => rows(r.fin).map(keyOf)))].sort((a, b) => a - b);
  const map = keys.map(labelOf);
  return chart({ title, type: 'line', labels: map, fmt, axis,
    series: fs.map(r => { const m = new Map(rows(r.fin).map(x => [keyOf(x), val(x)])); return { name: r.fin.short || r.fin.code, values: keys.map(k => m.get(k) ?? null) }; }) });
}
function compare(list) {
  const fs = list.filter(r => r.fin);
  if (fs.length < 2) return '';
  const label = r => `${r.fin.code} ${r.fin.short || r.name || ''}`.trim();
  const blocks = METRICS.map(([name, get, fmt]) => {
    const rows = fs.map(r => ({ label: label(r), v: get(r.fin) })).filter(x => ok(x.v));
    if (rows.length < 2) return '';
    const best = rows.reduce((a, b) => (name === '負債比' || name.startsWith('本益比') ? b.v < a.v : b.v > a.v) ? b : a);
    best.hi = 1;
    return `<div class="cmp"><h4>${name}</h4>${bars(rows, fmt)}</div>`;
  }).join('');
  const tr = [
    overlay('月營收走勢比較', fs, f => f.hist.m.slice(-36), x => x.ym, ymTxt, x => x.rev, amt, yiAxis),
    overlay('月營收年增率比較', fs, f => f.hist.m.slice(-36), x => x.ym, ymTxt, x => x.yoy, v => pct(v), pAxis),
    overlay('單季毛利率比較', fs, f => f.hist.q.slice(-12), x => x.key, k => `${Math.floor(k / 10) + 1911}Q${k % 10}`, x => x.gm, v => pctP(v), pAxis),
    overlay('本益比比較', fs, f => f.hist.d.slice(-500), x => x.d, k => dTxt(k).slice(2), x => x.pe, x2, v => v)
  ].filter(Boolean).join('');
  return blocks || tr ? `<h2>財務比較（${fs.length} 家）</h2><p class="muted">紅色長條為該項表現最佳者（負債比、本益比以低者為佳）。數字依台股慣例：紅色為增加、綠色為減少。</p>
    <div class="cmps">${blocks}</div>${tr ? `<div class="charts wide">${tr}</div>` : ''}` : '';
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

return { enrich, section, compare, flat, begin, drawAll };
})();
