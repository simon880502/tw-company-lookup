{
'use strict';
const $ = s => document.querySelector(s);
const GCIS = 'https://data.gcis.nat.gov.tw/od/data/api/';
const API = {
  company: '5F64D864-61CB-4D0D-8AD9-492047CC1EA6',   // 公司登記基本資料-應用一
  items: '236EE382-4942-41A9-BD03-CA0709025E7C',     // 公司登記基本資料-應用三（所營事業）
  board: '4E5F7653-1B91-4DDC-99D5-468530FAE396',     // 公司登記董監事資料
  biz: '7E6AFA72-AD6A-46D3-8681-ED77951D912D'        // 商業登記基本資料-應用一（行號）
};
const G0V = 'https://company.g0v.ronny.tw/api/show/';
const SAMPLE = '22099131\n04541302\n20828393';
const COLS = [
  ['id', '統一編號'], ['kind', '類別'], ['name', '名稱'], ['status', '狀態'],
  ['capital', '資本總額(元)'], ['paidIn', '實收資本額(元)'], ['rep', '代表人/負責人'],
  ['addr', '所在地'], ['setup', '核准設立日期'], ['changed', '最後核准變更日期'], ['org', '登記機關']
];

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = v => { const n = Number(String(v ?? '').replace(/,/g, '')); return v === '' || v == null || isNaN(n) ? '' : n.toLocaleString('zh-TW'); };
const rocDate = s => {
  if (s == null || s === '') return '';
  if (typeof s === 'object' && s.year) return `${s.year}-${String(s.month).padStart(2,'0')}-${String(s.day).padStart(2,'0')}（民${s.year - 1911}）`;
  const m = String(s).match(/^(\d{2,3})(\d{2})(\d{2})$/);
  if (!m) return String(s);
  const y = +m[1];
  return `${y + 1911}-${m[2]}-${m[3]}（民${y}）`;
};
const first = (...a) => { for (const v of a) { if (Array.isArray(v) && v.length) return v.join('、'); if (v != null && v !== '' && !Array.isArray(v)) return v; } return ''; };

// 統一編號檢查碼（含 2023 年起的新規則：可被 5 整除）
function checksum(id) {
  const w = [1,2,1,2,1,2,4,1];
  let s = 0;
  for (let i = 0; i < 8; i++) { const p = +id[i] * w[i]; s += Math.floor(p / 10) + (p % 10); }
  return s % 5 === 0 || (id[6] === '7' && (s + 1) % 5 === 0);
}

function parse(text) {
  const toks = (text.match(/\d+/g) || []);
  const seen = new Set(), ok = [], bad = [];
  for (const t of toks) {
    if (t.length !== 8) { bad.push(t); continue; }
    if (!seen.has(t)) { seen.add(t); ok.push(t); }
  }
  return { ok, bad };
}

async function gcis(uuid, field, id) {
  const url = `${GCIS}${uuid}?$format=json&$filter=${encodeURIComponent(field + ' eq ' + id)}&$skip=0&$top=100`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('GCIS HTTP ' + r.status);
  const t = (await r.text()).trim();
  if (!t) return [];
  const j = JSON.parse(t);
  return Array.isArray(j) ? j : [];
}

async function fromGcis(id) {
  const [c] = await gcis(API.company, 'Business_Accounting_NO', id);
  if (c) {
    const [items, board] = await Promise.all([
      gcis(API.items, 'Business_Accounting_NO', id).catch(() => []),
      gcis(API.board, 'Business_Accounting_NO', id).catch(() => [])
    ]);
    return {
      id, kind: '公司', name: c.Company_Name, status: c.Company_Status_Desc,
      capital: c.Capital_Stock_Amount, paidIn: c.Paid_In_Capital_Amount, rep: c.Responsible_Name,
      addr: c.Company_Location, setup: rocDate(c.Company_Setup_Date), changed: rocDate(c.Change_Of_Approval_Data),
      org: c.Register_Organization_Desc,
      directors: board.map(d => ({ title: d.Person_Position_Name, name: d.Person_Name, juristic: d.Juristic_Person_Name, shares: d.Person_Shareholding })),
      items: (items[0]?.Cmp_Business || []).map(b => ({ code: b.Business_Item, desc: b.Business_Item_Desc })),
      source: '經濟部商工登記公示資料'
    };
  }
  const [b] = await gcis(API.biz, 'President_No', id);
  if (b) return {
    id, kind: '商業（行號）', name: b.Business_Name, status: b.Business_Current_Status_Desc,
    capital: b.Business_Register_Funds, paidIn: '', rep: b.Responsible_Name, addr: b.Business_Address,
    setup: rocDate(b.Business_Setup_Approve_Date), changed: rocDate(b.Business_Last_Change_Date),
    org: b.Agency_Desc, directors: [], items: [], source: '經濟部商工登記公示資料'
  };
  return null;
}

async function fromG0v(id) {
  const r = await fetch(G0V + id);
  if (!r.ok) throw new Error('g0v HTTP ' + r.status);
  const d = (await r.json()).data;
  if (!d || !Object.keys(d).length) return null;
  const isBiz = !d['公司名稱'] && (d['商業名稱'] || d['名稱']);
  const items = (d['所營事業資料'] || d['營業項目'] || []);
  return {
    id, kind: isBiz ? '商業（行號）' : '公司',
    name: first(d['公司名稱'], d['商業名稱'], d['名稱']),
    status: first(d['公司狀況'], d['現況'], d['登記現況']),
    capital: first(d['資本總額(元)'], d['資本額(元)']), paidIn: first(d['實收資本額(元)']),
    rep: first(d['代表人姓名'], d['負責人姓名']),
    addr: first(d['公司所在地'], d['地址']),
    setup: rocDate(first(d['核准設立日期'])), changed: rocDate(first(d['最後核准變更日期'])),
    org: first(d['登記機關']),
    directors: (d['董監事名單'] || []).map(x => ({ title: x['職稱'], name: x['姓名'],
      juristic: Array.isArray(x['所代表法人']) ? x['所代表法人'][1] : x['所代表法人'], shares: x['出資額'] })),
    items: Array.isArray(items) ? items.map(x => Array.isArray(x) ? { code: x[0], desc: x[1] } : { code: '', desc: String(x) }) : [],
    source: 'g0v 公司資料 API'
  };
}

const cache = new Map();
async function lookup(id) {
  if (cache.has(id)) return cache.get(id);
  // g0v API 允許瀏覽器直接讀取；經濟部 API 不允許跨網域，只當備援
  let rec, errs = [];
  try { rec = await fromG0v(id); } catch (e) { errs.push(e.message); }
  if (rec === undefined) {
    try { rec = await fromGcis(id); } catch (e) { errs.push(e.message); }
  }
  const out = rec ? { ...rec, warn: checksum(id) ? '' : '檢查碼不符' }
    : rec === null ? { id, notFound: true, warn: checksum(id) ? '' : '檢查碼不符' }
    : { id, error: '無法連線資料來源（' + errs.join('；') + '）' };
  if (!out.error) cache.set(id, out);
  return out;
}

// ---------- render ----------
let results = [];
const tag = r => r.error ? '<span class="tag bad">錯誤</span>'
  : r.notFound ? '<span class="tag warn">查無資料</span>'
  : `<span class="tag ${/核准設立|核准登記|營業中/.test(r.status || '') ? 'ok' : 'bad'}">${esc(r.status || '未知')}</span>`;

const finCols = r => r.fin ? `<td><b>${esc(r.fin.code)}</b> <small>${esc(r.fin.market)}</small></td><td class="num">${r.fin.month && isFinite(r.fin.month.yoy) ? esc((r.fin.month.yoy > 0 ? '+' : '') + r.fin.month.yoy.toFixed(1) + '%') : '—'}</td>`
  : `<td>${r.finDone ? '非公開發行' : '…'}</td><td></td>`;
function row(r) {
  if (r.pending) return `<tr><td>${esc(r.id)}</td><td colspan="11">查詢中…</td></tr>`;
  if (r.error || r.notFound) return `<tr><td>${esc(r.id)}</td><td colspan="9">${tag(r)} ${esc(r.error || '此統一編號查無登記資料')}${r.warn ? '（' + esc(r.warn) + '）' : ''}</td>${finCols(r)}</tr>`;
  return `<tr><td>${esc(r.id)}</td><td>${esc(r.name)}<br><small>${esc(r.kind)}</small></td><td>${tag(r)}</td>
    <td class="num">${esc(money(r.capital))}</td><td class="num">${esc(money(r.paidIn))}</td><td>${esc(r.rep)}</td>
    <td class="addr">${esc(r.addr)}</td><td>${esc(r.setup)}</td><td>${esc(r.changed)}</td><td>${esc(r.org)}</td>${finCols(r)}</tr>`;
}

function card(r) {
  if (r.pending) return `<article class="card"><div class="id">${esc(r.id)}</div><p>查詢中…</p></article>`;
  if (r.error || r.notFound) return `<article class="card"><h3>${tag(r)}</h3><div class="id">${esc(r.id)}</div>
    <p class="${r.error ? 'err' : ''}">${esc(r.error || '此統一編號查無公司或商業登記資料。')}${r.warn ? '（' + esc(r.warn) + '）' : ''}</p>${Fin.section(r.fin)}</article>`;
  const f = [['類別', r.kind], ['狀態', null], ['資本總額', money(r.capital) && money(r.capital) + ' 元'],
    ['實收資本額', money(r.paidIn) && money(r.paidIn) + ' 元'], ['代表人', r.rep], ['所在地', r.addr],
    ['核准設立', r.setup], ['最後變更', r.changed], ['登記機關', r.org], ['資料來源', r.source]];
  const dl = f.filter(([k, v]) => k === '狀態' || v).map(([k, v]) => `<dt>${k}</dt><dd>${k === '狀態' ? tag(r) : esc(v)}</dd>`).join('');
  const dirs = r.directors.length ? `<details><summary>董監事（${r.directors.length}）</summary><div class="scroll"><table class="mini">
      <thead><tr><th>職稱</th><th>姓名</th><th>所代表法人</th><th>持股/出資</th></tr></thead><tbody>
      ${r.directors.map(d => `<tr><td>${esc(d.title)}</td><td>${esc(d.name)}</td><td>${esc(d.juristic)}</td><td class="num">${esc(money(d.shares))}</td></tr>`).join('')}
      </tbody></table></div></details>` : '';
  const items = r.items.length ? `<details><summary>所營事業（${r.items.length}）</summary><ul>
      ${r.items.map(i => `<li>${i.code ? esc(i.code) + ' ' : ''}${esc(i.desc)}</li>`).join('')}</ul></details>` : '';
  return `<article class="card"><h3>${esc(r.name)}</h3><div class="id">統一編號 ${esc(r.id)}${r.warn ? ' · ' + esc(r.warn) : ''}</div>
    <dl>${dl}</dl>${Fin.section(r.fin)}${dirs}${items}</article>`;
}

function render() {
  Fin.begin();
  $('#outBand').hidden = !results.length;
  $('#tbl tbody').innerHTML = results.map(row).join('');
  $('#cards').innerHTML = results.map(card).join('');
  $('#cmp').innerHTML = Fin.compare(results);
  Fin.drawAll();
  $('#cnt').textContent = results.length;
  $('#sOk').textContent = results.filter(r => r.name).length;
  $('#sNo').textContent = results.filter(r => r.notFound || r.error).length;
}

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2200); }

async function run(text) {
  const { ok, bad } = parse(text);
  $('#sBad').textContent = bad.length;
  $('#hint').textContent = (ok.length ? `共 ${ok.length} 個統一編號。` : '請輸入 8 位數的統一編號。') + (bad.length ? ` 略過格式錯誤：${bad.join('、')}` : '');
  if (!ok.length) return;
  try { localStorage.setItem('tw-ids', text); } catch {}
  try { history.replaceState(null, '', '?ids=' + ok.join(',')); } catch {}
  $('#go').disabled = true;
  results = ok.map(id => ({ id, notFound: false, pending: true }));
  let done = 0; const prog = () => { $('#prog').style.width = (done / ok.length * 100) + '%'; };
  prog();
  const q = ok.map((id, i) => [id, i]);
  const worker = async () => {
    while (q.length) {
      const [id, i] = q.shift();
      results[i] = await lookup(id);
      done++; prog(); render();
    }
  };
  render();
  await Promise.all(Array.from({ length: Math.min(3, ok.length) }, worker));
  $('#hint').textContent = '正在比對上市櫃公司並載入財報資料…（第一次約需數秒）';
  let errs = [];
  try { errs = await Fin.enrich(results, (n, t) => { $('#hint').textContent = `載入財報資料 ${n}/${t}…`; }); } catch {}
  results.forEach(r => r.finDone = true);
  render();
  $('#go').disabled = false;
  const listed = results.filter(r => r.fin).length;
  $('#hint').textContent = `完成：共 ${ok.length} 筆，其中 ${listed} 家為上市櫃、興櫃或公開發行公司，已附財務分析。` + (bad.length ? ` 略過格式錯誤：${bad.join('、')}` : '')
    + (errs.length ? ` 注意：${errs.join('、')}` : '');
}

// ---------- export ----------
const flat = r => ({
  統一編號: r.id, 類別: r.kind || '', 名稱: r.name || '', 狀態: r.error ? '錯誤' : r.notFound ? '查無資料' : (r.status || ''),
  '資本總額(元)': r.capital ?? '', '實收資本額(元)': r.paidIn ?? '', '代表人/負責人': r.rep || '', 所在地: r.addr || '',
  核准設立日期: r.setup || '', 最後核准變更日期: r.changed || '', 登記機關: r.org || '',
  董監事: (r.directors || []).map(d => `${d.title || ''} ${d.name || ''}${d.juristic ? '（' + d.juristic + '）' : ''}`.trim()).join('；'),
  所營事業: (r.items || []).map(i => `${i.code || ''} ${i.desc || ''}`.trim()).join('；'),
  ...Fin.flat(r.fin),
  備註: [r.warn, r.error].filter(Boolean).join('；')
});
const finished = () => results.filter(r => !r.pending);
function save(name, type, data) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`; };

$('#csv').addEventListener('click', () => {
  const rows = finished().map(flat); if (!rows.length) return;
  const h = Object.keys(rows[0]);
  const q = v => '"' + String(v).replace(/"/g, '""') + '"';
  save(`小花花幫手_${stamp()}.csv`, 'text/csv;charset=utf-8', '﻿' + [h.map(q).join(','), ...rows.map(r => h.map(k => q(r[k])).join(','))].join('\r\n'));
});
$('#json').addEventListener('click', () => {
  save(`小花花幫手_${stamp()}.json`, 'application/json', JSON.stringify(finished().map(({ pending, ...r }) => r), null, 2));
});
$('#copy').addEventListener('click', async () => {
  const rows = finished().map(flat); if (!rows.length) return;
  const h = Object.keys(rows[0]);
  const tsv = [h.join('\t'), ...rows.map(r => h.map(k => String(r[k]).replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
  try { await navigator.clipboard.writeText(tsv); toast('已複製，可直接貼到 Excel 或 Google 試算表'); }
  catch { toast('無法存取剪貼簿，請改用下載 CSV'); }
});
$('#print').addEventListener('click', () => window.print());

// ---------- form ----------
$('#f').addEventListener('submit', e => { e.preventDefault(); run($('#ids').value); });
$('#sample').addEventListener('click', () => { $('#ids').value = SAMPLE; $('#ids').focus(); });
$('#clear').addEventListener('click', () => { $('#ids').value = ''; results = []; render(); $('#hint').textContent = ''; $('#prog').style.width = '0'; $('#sBad').textContent = '0'; try { history.replaceState(null, '', location.pathname); } catch {} });
$('#ids').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run($('#ids').value); } });

const qp = new URLSearchParams(location.search).get('ids');
let saved = ''; try { saved = localStorage.getItem('tw-ids') || ''; } catch {}
if (qp) { $('#ids').value = qp.split(',').join('\n'); run($('#ids').value); }
else $('#ids').value = saved;
}
