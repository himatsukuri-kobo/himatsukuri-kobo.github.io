// 見積書・請求書の PDF 作成とメール送信（GAS）の静的デモ。
// 税の計算・番号・支払期限・宛名・メールの文面・帳票の型は、本物の src/Invoice.js と src/Template.js
// （lib/ に同じものを置いている）の関数をそのまま呼ぶ。GAS の API の部分だけを、この画面の中のまねに置きかえている。
import { createApp, h, esc, latency, mailCard, a4Viewer, printPage } from './sheetkit.js';
import { CLIENTS_CSV, ITEMS_CSV, DOCUMENTS_CSV, LINES_CSV } from './data.js';

/* global KIND, STATUS, ROUNDING_MODES, DOC_COLUMNS, DEFAULT_SETTINGS_ROWS, toDateKey, daysInMonth, formatYen, formatQty, taxRateLabel,
   calcTotals, nextDocumentNumber, parseClientValues, parseItemValues, parseLineValues, parseDocumentValues, convertQuoteToInvoice,
   buildDocumentModel, buildTemplateVars, buildMail, buildPdfFileName, parseSettings, resolveSettings,
   TEMPLATE_LAYOUT, parseRange, renderTemplateValues */

const SHEET = { CLIENTS: '取引先', ITEMS: '品目', DOCS: '見積・請求一覧', LINES: '明細', SETTINGS: '設定', TEMPLATE: '帳票テンプレート', LOG: '送信ログ' };
const LOG_HEADERS = ['日時', '番号', '種別', 'すること', '結果', '宛先', 'PDF', 'メッセージ'];
const SELF_EMAIL = 'you@example.com';
const DEMO_REG_NO = 'T0000000000001'; // デモ用の架空の登録番号（本番モードで送れるように、サンプルの値から1だけ変えたもの）

// ---------------------------------------------------------------------------
// 日付: サンプルは 2026年11〜12月。「見積 Q-202612-001」が今月になるよう、月単位でずらす（番号の年月もずらす）
// ---------------------------------------------------------------------------
const pad2 = (n) => (n < 10 ? '0' : '') + n;
const now = () => new Date();
const todayKey = () => { const d = now(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const MONTH_SHIFT = (now().getFullYear() * 12 + now().getMonth()) - (2026 * 12 + 11);
function shiftYm(y, m) { const t = y * 12 + (m - 1) + MONTH_SHIFT; return [Math.floor(t / 12), (t % 12) + 1]; }
function shiftDate(s) {
  const k = toDateKey(s);
  if (!k) return s;
  const p = k.split('-').map(Number);
  const [y, m] = shiftYm(p[0], p[1]);
  return y + '/' + pad2(m) + '/' + pad2(Math.min(p[2], daysInMonth(y, m)));
}
const shiftNumber = (s) => String(s).replace(/^(Q|INV)-(\d{4})(\d{2})-/, (all, k, y, m) => { const [yy, mm] = shiftYm(+y, +m); return k + '-' + yy + pad2(mm) + '-'; });
const fmtDateTime = (d) => d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
const keyToSlash = (k) => (k ? k.replace(/-/g, '/') : '');

/** かんたんな CSV の読み込み（scripts/sample.js と同じ。サンプルは値にカンマを含まない） */
const csv = (text) => text.replace(/^﻿/, '').trim().split(/\r?\n/).map((l) => l.split(','));

// ---------------------------------------------------------------------------
// シートの中身（GAS の getValues() と同じ2次元配列で持つ）
// ---------------------------------------------------------------------------
let S;
function seed() {
  const docs = csv(DOCUMENTS_CSV);
  for (let r = 1; r < docs.length; r++) {
    [2, 3].forEach((c) => { if (docs[r][c]) docs[r][c] = shiftDate(docs[r][c]); });
    [1, 10].forEach((c) => { if (docs[r][c]) docs[r][c] = shiftNumber(docs[r][c]); });
  }
  const lines = csv(LINES_CSV);
  for (let r = 1; r < lines.length; r++) lines[r][0] = shiftNumber(lines[r][0]);
  const settings = DEFAULT_SETTINGS_ROWS.map((row) => row.slice());
  settings.forEach((row) => {
    if (row[0] === '登録番号') { row[1] = DEMO_REG_NO; row[2] = '適格請求書発行事業者の登録番号（T + 13けた）。デモ用の架空の番号です'; }
    if (row[0] === '送信モード') row[1] = '本番';
  });
  S = {
    clients: csv(CLIENTS_CSV),
    items: csv(ITEMS_CSV),
    docs,
    lines,
    settings,
    log: [LOG_HEADERS.slice()],
    pdfs: [],
    outbox: [],
    focus: null, // 計算パネルに出す番号
  };
  // 最初の見積（Q-…-001）は、発行日にもう PDF を作って送ってある
  const first = parseDocumentValues(S.docs).records.find((d) => d.kind === KIND.QUOTE && d.status === STATUS.SENT);
  if (first) {
    const [y, m, d] = first.issueDate.split('-').map(Number);
    processDocument(first.row, { send: true, quiet: true, at: new Date(y, m - 1, d, 10, 15, 3) });
  }
  S.focus = (parseDocumentValues(S.docs).records.find((d) => d.kind === KIND.INVOICE) || {}).number || null;
}

// ---------------------------------------------------------------------------
// Sheets.js / Pdf.js のまね（GAS の API を使う部分だけ）
// ---------------------------------------------------------------------------
function throwIfErrors(label, errors) {
  if (!errors.length) return;
  throw new Error('「' + label + '」シートに直すところがあります。\n' +
    errors.slice(0, 10).map((e) => (e.row ? e.row + '行目: ' : '') + e.message).join('\n'));
}
const loadSettings = () => resolveSettings(parseSettings(S.settings));
function loadAll() {
  const items = parseItemValues(S.items);
  throwIfErrors(SHEET.ITEMS, items.errors);
  const clients = parseClientValues(S.clients);
  throwIfErrors(SHEET.CLIENTS, clients.errors);
  const lines = parseLineValues(S.lines, items.records);
  throwIfErrors(SHEET.LINES, lines.errors);
  const docs = parseDocumentValues(S.docs);
  throwIfErrors(SHEET.DOCS, docs.errors);
  return { items: items.records, clients: clients.records, lines: lines.records, docs: docs.records, docIndex: docs.index, settings: loadSettings() };
}
function updateDocRow(docIndex, row, values) {
  Object.keys(values).forEach((key) => {
    const c = docIndex[key];
    if (c === undefined || c < 0) return;
    S.docs[row - 1][c] = values[key];
  });
}
/** 番号が空の行に、次の番号を振る（本物はロックの中で読み直してから書く） */
function assignNumber(row) {
  const docs = parseDocumentValues(S.docs);
  const doc = docs.records.find((d) => d.row === row);
  if (!doc) throw new Error(row + '行目が読めません。種別と発行日を確かめてください。');
  if (doc.number) return doc.number;
  const number = nextDocumentNumber(doc.kind, doc.issueDate, docs.records.map((d) => d.number));
  updateDocRow(docs.index, row, { number });
  return number;
}
function appendLog(entry, at) {
  S.log.push([fmtDateTime(at || now()), entry.number || '', entry.kind || '', entry.action || '', entry.result || '', entry.to || '',
    entry.pdf != null ? { pdf: entry.pdf } : '', entry.message || '']);
  if (app) { newLogs++; app.setTabBadge(SHEET.LOG, newLogs); }
}
let newLogs = 0;

/** Pdf.js の processDocument_ と同じ流れ */
function processDocument(row, opts) {
  assignNumber(row);
  const data = loadAll();
  const settings = data.settings;
  if (settings.errors.length) throw new Error('「設定」シートを直してください。\n' + settings.errors.join('\n'));
  const doc = data.docs.find((d) => d.row === row);
  if (!doc) throw new Error(row + '行目が読めません。');

  const model = buildDocumentModel(doc, data.clients, data.lines, settings);
  if (model.errors.length) throw new Error(doc.number + ' を作れません。\n' + model.errors.join('\n'));

  const vars = buildTemplateVars(model, settings);
  S.pdfs.push({ vars, fileName: buildPdfFileName(model), number: model.number });
  const pdfIndex = S.pdfs.length - 1;

  let mail = null;
  if (opts.send) {
    mail = buildMail(model, settings, SELF_EMAIL);
    if (!mail.to) throw new Error('送り先がありません。');
    if (!opts.quiet) addMail(mail, settings, pdfIndex);
  }

  // 本番で送ったときだけ「送信済み」。テスト送信では、下書きを「作成済み」にするだけ（本物と同じ）
  let status = doc.status;
  if (opts.send && settings.mode === '本番') status = STATUS.SENT;
  else if (status === STATUS.DRAFT || !status) status = STATUS.CREATED;
  updateDocRow(data.docIndex, row, { due: keyToSlash(model.due), total: model.totals.total, status, pdf: { pdf: pdfIndex } });

  appendLog({
    number: model.number, kind: model.kind, action: opts.send ? 'メール送信' : 'PDF 作成',
    result: opts.send ? '送信（' + settings.mode + '）' : '作成', to: mail ? mail.to : '', pdf: pdfIndex, message: settings.warnings.join(' / '),
  }, opts.at);
  S.focus = model.number;
  return { number: model.number, kind: model.kind, pdfIndex, to: mail ? mail.to : '', mode: settings.mode };
}

/** 見積から作った請求を、一覧と明細に書き足す（Sheets.js の appendConvertedInvoice_） */
function appendConvertedInvoice(quoteRow, issueKey) {
  const data = loadAll();
  const fresh = data.docs.find((d) => d.row === quoteRow);
  const result = convertQuoteToInvoice(fresh, data.lines, data.docs, issueKey);
  const header = S.docs[0];
  S.docs.push(header.map((hd) => {
    const key = Object.keys(DOC_COLUMNS).find((k) => DOC_COLUMNS[k] === hd);
    const v = key ? result.doc[key] : '';
    if (v === null || v === undefined) return '';
    return /Date$/.test(key) && v ? v.replace(/-/g, '/') : v;
  }));
  result.lines.forEach((l) => S.lines.push([l.number, l.code, l.name, String(l.qty), l.unit, String(l.price), l.rate + '%']));
  S.focus = result.doc.number;
  return { number: result.doc.number, row: S.docs.length, lineCount: result.lines.length };
}

// ---------------------------------------------------------------------------
// メニュー（Main.js のまね）
// ---------------------------------------------------------------------------
function selectedDocRow() {
  const sel = app.getSelection();
  if (sel.sheet !== SHEET.DOCS) {
    app.alert('請求書', '「' + SHEET.DOCS + '」シートで、対象の行を選んでから動かしてください。');
    return null;
  }
  const row = sel.r + 1;
  if (row <= 1 || row > S.docs.length) {
    app.alert('請求書', '対象の行を選んでください（見出しの行は除きます）。');
    return null;
  }
  return row;
}
const errText = (e) => String((e && e.message) || e);

async function menuCreatePdf() {
  const row = selectedDocRow();
  if (!row) return;
  let failed = null;
  const r = await app.run(async () => {
    await latency(300, 500);
    try { return processDocument(row, { send: false }); } catch (e) {
      failed = e;
      appendLog({ action: 'PDF 作成', result: '失敗', message: row + '行目: ' + errText(e) });
      return null;
    } finally { app.refresh(); renderCalc(); }
  });
  if (failed) { await app.alert('PDF を作れませんでした', row + '行目: ' + errText(failed)); return; }
  if (r) openPdf(r.pdfIndex, 'PDF を作りました（' + r.number + '）');
}

async function menuSendMail() {
  const row = selectedDocRow();
  if (!row) return;
  const settings = loadSettings();
  let msg = '1 件の書類を PDF にしてメールで送ります。\n\n送信モード: ' + settings.mode + '\n' +
    (settings.mode === 'テスト'
      ? '※ テストモードなので、取引先には送らず、自分（' + SELF_EMAIL + '）にだけ送ります。'
      : '※ 本番モードです。取引先シートのメールアドレスに送ります。');
  if (settings.warnings.length) msg += '\n\n' + settings.warnings.join('\n');
  msg += '\n\n（デモなので、実際にはメールを送りません。右の「送信箱」に表示します）';
  if (!(await app.confirm('メールで送る', msg))) return;
  let failed = null;
  const r = await app.run(async () => {
    await latency(400, 700);
    try { return processDocument(row, { send: true }); } catch (e) {
      failed = e;
      appendLog({ action: 'メール送信', result: '失敗', message: row + '行目: ' + errText(e) });
      return null;
    } finally { app.refresh(); renderCalc(); }
  });
  if (failed) { await app.alert('送れませんでした', row + '行目: ' + errText(failed)); return; }
  if (r) {
    app.toast(r.number + ' → ' + r.to + (r.mode === '本番' ? '（状態を「送信済み」にしました）' : '（テスト送信なので、状態は「作成済み」のまま）'), 'メールを送りました（' + r.mode + '）', { ms: 6000 });
    app.openRight('outbox');
  }
}

async function menuConvertQuote() {
  const row = selectedDocRow();
  if (!row) return;
  let failed = null;
  const r = await app.run(async () => {
    await latency(300, 500);
    try {
      const quote = parseDocumentValues(S.docs).records.find((d) => d.row === row);
      if (!quote) throw new Error(row + '行目が読めません。');
      const res = appendConvertedInvoice(row, todayKey());
      return Object.assign(res, { quote: quote.number });
    } catch (e) { failed = e; return null; } finally { app.refresh(); renderCalc(); }
  });
  if (failed) { await app.alert('請求を作れませんでした', errText(failed)); return; }
  if (!r) return;
  app.select(r.row - 1, -1, { scroll: true });
  app.flashRow(r.row - 1);
  await app.alert('請求を作りました',
    '見積 ' + r.quote + ' から 請求 ' + r.number + ' を作りました（明細 ' + r.lineCount + ' 行をコピー）。\n\n' +
    '取引日・明細を確かめてから「選んだ行の PDF を作る」を動かしてください。支払期限は取引先の支払条件から自動で入ります。');
}

async function setupSheets() {
  await app.run(() => latency());
  await app.alert('初期設定', '必要なシートはそろっています。\n\n「設定」シートの発行者名・住所・登録番号・振込先を、ご自分のものに直してください。\n（最初に入っている値は架空のサンプルです）');
}

// ---------------------------------------------------------------------------
// 帳票（scripts/render-html.js と同じ方法で、TEMPLATE_LAYOUT から A4 の HTML を作る）
// ---------------------------------------------------------------------------
const DEFAULT_ROW_HEIGHT = 21;
function resolveCellStyles(layout) {
  const nRows = layout.rows.length;
  const nCols = layout.columns.length;
  const cells = [];
  for (let r = 0; r < nRows; r++) {
    cells.push([]);
    for (let c = 0; c < nCols; c++) cells[r].push({ border: {}, colspan: 1, hidden: false });
  }
  const rowHeights = new Array(nRows).fill(DEFAULT_ROW_HEIGHT);
  layout.styles.forEach((s) => {
    const g = parseRange(s.range);
    const color = s.borderColor || '#999999';
    for (let r = g.r1; r <= g.r2; r++) {
      if (s.height) rowHeights[r] = s.height;
      for (let c = g.c1; c <= g.c2; c++) {
        const cell = cells[r][c];
        ['bold', 'size', 'align', 'valign', 'bg', 'color', 'wrap'].forEach((k) => { if (s[k] !== undefined) cell[k] = s[k]; });
        const b = cell.border;
        if (s.border === 'all') Object.assign(b, { top: color, bottom: color, left: color, right: color });
        if (s.border === 'bottom' && r === g.r2) b.bottom = color;
        if (s.border === 'top' && r === g.r1) b.top = color;
        if (s.border === 'box') {
          if (r === g.r1) b.top = color;
          if (r === g.r2) b.bottom = color;
          if (c === g.c1) b.left = color;
          if (c === g.c2) b.right = color;
        }
      }
      if (s.merge) {
        cells[r][g.c1].colspan = g.c2 - g.c1 + 1;
        for (let c = g.c1 + 1; c <= g.c2; c++) cells[r][c].hidden = true;
      }
    }
  });
  cells.forEach((row) => row.forEach((cell, c) => {
    if (cell.colspan > 1 && row[c + cell.colspan - 1].border.right) cell.border.right = row[c + cell.colspan - 1].border.right;
  }));
  return { cells, rowHeights };
}
const STYLES = resolveCellStyles(TEMPLATE_LAYOUT);
function cellCss(s) {
  const css = [];
  if (s.bold) css.push('font-weight:700');
  if (s.size) css.push('font-size:' + s.size + 'pt');
  if (s.align) css.push('text-align:' + s.align);
  if (s.valign) css.push('vertical-align:' + s.valign);
  if (s.bg) css.push('background:' + s.bg);
  if (s.color) css.push('color:' + s.color);
  if (s.wrap) css.push('white-space:pre-wrap');
  ['top', 'bottom', 'left', 'right'].forEach((side) => { if (s.border[side]) css.push('border-' + side + ':1px solid ' + s.border[side]); });
  return css.join(';');
}
const TPL_WIDTH = TEMPLATE_LAYOUT.columns.reduce((a, b) => a + b, 0);
const PAGE_CSS = '.iv-page{width:794px;height:1123px;box-sizing:border-box;padding:58px;background:#fff;overflow:hidden}' +
  '.iv-page table{width:' + TPL_WIDTH + 'px;border-collapse:collapse;table-layout:fixed;font-family:"' + TEMPLATE_LAYOUT.font + '","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif;font-size:' + TEMPLATE_LAYOUT.baseSize + 'pt;color:#222222}' +
  '.iv-page td{padding:2px 6px;white-space:nowrap;overflow:hidden;vertical-align:middle}';
document.head.append(h('style', {}, PAGE_CSS));

function pageHtml(vars) {
  const { grid } = renderTemplateValues(TEMPLATE_LAYOUT, vars);
  const { cells, rowHeights } = STYLES;
  const rows = grid.map((row, r) => '<tr style="height:' + rowHeights[r] + 'px">' + row.map((v, c) => {
    const s = cells[r][c];
    if (s.hidden) return '';
    return '<td' + (s.colspan > 1 ? ' colspan="' + s.colspan + '"' : '') + ' style="' + cellCss(s) + '">' + esc(v) + '</td>';
  }).join('') + '</tr>').join('\n');
  const cols = TEMPLATE_LAYOUT.columns.map((w) => '<col style="width:' + w + 'px">').join('');
  return '<div class="iv-page"><table><colgroup>' + cols + '</colgroup>' + rows + '</table></div>';
}
function openPdf(index, title) {
  const pdf = S.pdfs[index];
  if (!pdf) return;
  const page = h('div', { html: pageHtml(pdf.vars) }).firstChild;
  app.modal({
    title: title || pdf.fileName, wide: true, bare: true,
    body: a4Viewer(page, { fileName: pdf.fileName, note: 'A4 縦（本物は帳票テンプレートのシートを PDF に書き出す）', onPrint: () => printPage(pdf.fileName, pageHtml(pdf.vars), PAGE_CSS) }),
  });
}

// ---------------------------------------------------------------------------
// 右のパネル: 税の計算（選んだ書類の明細を calcTotals で計算しなおす）と送信箱
// ---------------------------------------------------------------------------
const calcEl = h('div', {});
function renderCalc() {
  calcEl.innerHTML = '';
  const settings = loadSettings();
  const items = parseItemValues(S.items);
  const linesAll = parseLineValues(S.lines, items.records);
  const docs = parseDocumentValues(S.docs).records;
  const number = S.focus;
  const doc = docs.find((d) => d.number === number);
  if (!number || !doc) {
    calcEl.append(h('div', { class: 'sk-empty' }, '「見積・請求一覧」か「明細」で行を選ぶと、その書類の税の計算をここに出します。'));
    return;
  }
  const lines = linesAll.records.filter((l) => l.number === number);
  const badLines = linesAll.errors;
  let totals = null;
  let err = '';
  try { totals = calcTotals(lines, settings.rounding); } catch (e) { err = errText(e); }

  const roundSel = h('select', { class: 'sk-dd', 'aria-label': '端数処理' }, ...ROUNDING_MODES.map((m) => h('option', { selected: m === settings.rounding }, m)));
  roundSel.addEventListener('change', () => {
    S.settings.find((x) => x[0] === '端数処理')[1] = roundSel.value;
    app.refresh();
    renderCalc();
  });
  const head = h('div', { class: 'iv-calc-head' },
    h('div', { class: 'iv-calc-title' }, h('span', { class: 'sk-tag' }, doc.kind), number),
    h('div', { class: 'iv-calc-sub' }, doc.client + '　' + doc.subject),
  );
  const table = h('table', { class: 'iv-calc-lines' },
    h('thead', {}, h('tr', {}, h('th', {}, '品目'), h('th', {}, '数量'), h('th', {}, '単価'), h('th', {}, '税率'), h('th', {}, '金額（税抜）'))),
    h('tbody', {}, ...(totals ? totals.lines : lines).map((l) => h('tr', {},
      h('td', {}, l.name + (l.rate === 8 ? ' ※' : '')), h('td', { class: 'n' }, formatQty(l.qty) + (l.unit ? ' ' + l.unit : '')),
      h('td', { class: 'n' }, formatYen(l.price)), h('td', { class: 'c' }, taxRateLabel(l.rate)), h('td', { class: 'n' }, l.amount != null ? formatYen(l.amount) : '—')))));
  calcEl.append(head);
  if (!lines.length) calcEl.append(h('div', { class: 'sk-note-sim' }, 'この番号の明細がありません。'));
  else calcEl.append(h('div', { class: 'iv-calc-box' }, table));
  if (badLines.length) calcEl.append(h('div', { class: 'iv-calc-err' }, '明細シートに読めない行があります: ' + badLines.map((e) => e.row + '行目 ' + e.message).join(' / ')));
  if (err) calcEl.append(h('div', { class: 'iv-calc-err' }, err));
  if (totals) {
    const rateRows = totals.byRate.map((b) => {
      const raw = (b.subtotal * b.rate) / 100;
      return h('tr', {}, h('td', {}, b.label), h('td', { class: 'n' }, formatYen(b.subtotal)),
        h('td', { class: 'n' }, formatYen(b.tax), h('div', { class: 'iv-raw' }, raw === Math.floor(raw) ? '' : '（' + raw.toLocaleString('ja-JP', { maximumFractionDigits: 2 }) + ' 円 → ' + settings.rounding + '）')),
        h('td', { class: 'n' }, formatYen(b.total)));
    });
    calcEl.append(h('div', { class: 'iv-calc-box' },
      h('div', { class: 'iv-calc-cap' }, '税率ごとの内訳（消費税は税率ごとに1回だけ端数処理）'),
      h('table', { class: 'iv-calc-rates' },
        h('thead', {}, h('tr', {}, h('th', {}, '区分'), h('th', {}, '対象（税抜）'), h('th', {}, '消費税'), h('th', {}, '税込'))),
        h('tbody', {}, ...rateRows)),
      h('div', { class: 'iv-calc-total' },
        h('div', {}, h('span', {}, '小計（税抜）'), h('b', {}, formatYen(totals.subtotal))),
        h('div', {}, h('span', {}, '消費税'), h('b', {}, formatYen(totals.tax))),
        h('div', { class: 'big' }, h('span', {}, '合計（税込）'), h('b', {}, formatYen(totals.total)))),
      h('label', { class: 'iv-round' }, '端数処理: ', roundSel, h('span', { class: 'iv-hint' }, '（設定シートと同じ）')),
    ));
  }
  calcEl.append(h('div', { class: 'iv-calc-help' }, '「明細」シートの数量・単価・税率をダブルクリックで直すと、ここがすぐ計算しなおされます。帳票の金額は「PDF を作る」で書き戻されます。'));
  calcEl.append(h('div', { class: 'iv-calc-actions' },
    h('button', { type: 'button', class: 'sk-tbtn', onclick: () => { app.setSheet(SHEET.LINES); focusFirstLine(number); } }, 'この書類の明細を開く'),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: () => { app.setSheet(SHEET.DOCS); app.select(doc.row - 1, -1, { scroll: true }); } }, '一覧で選ぶ')));
}
function focusFirstLine(number) {
  const i = S.lines.findIndex((l, k) => k > 0 && l[0] === number);
  if (i > 0) { app.select(i, 3, { scroll: true, silent: true }); app.flashRow(i); }
}

const outboxList = h('div', {});
const outboxEmpty = h('div', { class: 'sk-empty' }, 'まだメールはありません。', h('br'), '一覧で行を選んで「メールで送る」を試してください。');
const outboxEl = h('div', {}, h('div', { class: 'sk-note-sim' }, 'デモなので、メールは実際には送りません。送るはずだったメール（件名・宛先・本文・添付の PDF）をここに出します。'), outboxEmpty, outboxList);
function addMail(mail, settings, pdfIndex) {
  S.outbox.unshift({ mail, mode: settings.mode, from: settings.issuerName, pdfIndex, at: now() });
  renderOutbox();
}
function renderOutbox() {
  outboxEmpty.hidden = S.outbox.length > 0;
  outboxList.innerHTML = '';
  S.outbox.forEach((m) => outboxList.append(mailCard({
    tag: m.mode === 'テスト' ? 'テスト送信' : '本番送信', tagCls: m.mode === 'テスト' ? 'test' : 'ok',
    subject: m.mail.subject, from: m.from + ' <' + SELF_EMAIL + '>', to: m.mail.to, date: fmtDateTime(m.at), body: m.mail.body,
    attachments: [m.mail.fileName], onAttach: () => openPdf(m.pdfIndex),
  })));
  if (app) app.setBadge('outbox', S.outbox.length);
}

// ---------------------------------------------------------------------------
// シートの描き方
// ---------------------------------------------------------------------------
const hdr = (cells) => ({ cls: 'sk-hdr', cells });
const STATUS_CHIP = { '下書き': 'background-color:#e8eaed;color:#3c4043', '作成済み': 'background-color:#d3e3fd;color:#0b57d0', '送信済み': 'background-color:#c4eed0;color:#0d652d' };
const setter = (arr, r, c, after) => (v) => { arr[r][c] = v == null ? '' : String(v); if (after) after(); };

function renderDocs() {
  const v = S.docs;
  const rows = [hdr(v[0])];
  const sel = app ? app.getSelection() : { r: -1 };
  for (let r = 1; r < v.length; r++) {
    const row = v[r];
    const cells = row.map((val, c) => {
      const key = Object.keys(DOC_COLUMNS).find((k) => DOC_COLUMNS[k] === v[0][c]);
      if (key === 'status') return { text: val, edit: { type: 'select', options: [STATUS.DRAFT, STATUS.CREATED, STATUS.SENT], value: val, chipStyle: STATUS_CHIP[val] || '' }, onEdit: setter(S.docs, r, c) };
      if (key === 'pdf') return val && val.pdf != null ? { text: 'PDF を開く', cls: 'link', raw: S.pdfs[val.pdf].fileName, onClick: () => openPdf(val.pdf) } : '';
      if (key === 'total') return val === '' ? '' : { text: formatYen(Number(val)), raw: val, cls: 'num' };
      if (key === 'kind') return { text: val, cls: 'ctr', style: val === KIND.INVOICE ? 'color:#0b57d0;font-weight:700' : 'color:#7b5800;font-weight:700' };
      if (key === 'number') return { text: val || '（自動）', style: val ? 'font-family:Menlo,Consolas,monospace;font-size:12px' : 'color:#9aa0a6' };
      if (['issueDate', 'transactionDate', 'subject', 'note'].indexOf(key) >= 0) return { text: val, title: key === 'note' ? val : '', edit: { type: 'text', value: val }, onEdit: setter(S.docs, r, c, renderCalc) };
      if (key === 'due') return { text: val, edit: { type: 'text', value: val }, onEdit: setter(S.docs, r, c) };
      return { text: val };
    });
    rows.push({ cells });
  }
  const selDoc = sel.r >= 1 && sel.r < v.length ? parseDocumentValues(S.docs).records.find((d) => d.row === sel.r + 1) : null;
  const top = h('div', { class: 'iv-top' },
    selDoc
      ? h('span', {}, '選んだ行: ', h('b', {}, (selDoc.number || '（番号は自動）') + '　' + selDoc.kind + '・' + selDoc.client))
      : h('span', { style: { color: '#5f6368' } }, '行を選んでから、上の「請求書」メニュー（または右のボタン）を押します。1行が1通の見積書・請求書です。'),
    h('span', { class: 'sk-sp', style: { flex: '1' } }),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: menuCreatePdf }, 'PDF を作る'),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: menuSendMail }, 'メールで送る'),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: menuConvertQuote, disabled: !(selDoc && selDoc.kind === KIND.QUOTE) }, '見積から請求を作る'),
  );
  return { cols: [48, 130, 88, 88, 190, 270, 88, 96, 92, 84, 120, 360], rows, frozen: 1, minRows: 30, top };
}

function renderLines() {
  const v = S.lines;
  const items = parseItemValues(S.items).records;
  const byCode = {};
  items.forEach((it) => { byCode[it.code] = it; });
  const parsed = parseLineValues(S.lines, items);
  const badRows = {};
  parsed.errors.forEach((e) => { badRows[e.row] = e.message; });
  const rows = [hdr(v[0])];
  const RATE_FROM_ITEM = '（品目から）';
  for (let r = 1; r < v.length; r++) {
    const row = v[r];
    const master = byCode[row[1]];
    const fromMaster = (c, key, fmt) => {
      const own = row[c];
      if (own !== '' && own != null) return { text: fmt ? fmt(own) : own, raw: own };
      if (master && master[key] != null && master[key] !== '') return { text: fmt ? fmt(master[key]) : String(master[key]), raw: '', style: 'color:#80868b;font-style:italic', title: '空なので品目マスタ（' + row[1] + '）の値を使う' };
      return { text: '' };
    };
    const yenFmt = (x) => (isFinite(Number(x)) ? formatYen(Number(x)) : String(x));
    const set = (c) => setter(S.lines, r, c, renderCalc);
    const inFocus = row[0] === S.focus;
    const bad = badRows[r + 1];
    rows.push({
      style: bad ? 'background:#fce8e6' : inFocus ? 'background:#eef4ff' : '',
      cells: [
        { text: row[0], style: 'font-family:Menlo,Consolas,monospace;font-size:12px' + (inFocus ? ';font-weight:700;color:#0b57d0' : ''), title: bad || '' },
        { text: row[1], edit: { type: 'text', value: row[1] }, onEdit: set(1) },
        Object.assign(fromMaster(2, 'name'), { edit: { type: 'text', value: row[2] }, onEdit: set(2) }),
        { text: row[3], cls: 'num', edit: { type: 'number', value: row[3] }, onEdit: set(3) },
        Object.assign(fromMaster(4, 'unit'), { cls: 'ctr', edit: { type: 'text', value: row[4] }, onEdit: set(4) }),
        Object.assign(fromMaster(5, 'price', yenFmt), { cls: 'num', edit: { type: 'number', value: row[5] }, onEdit: set(5) }),
        {
          text: row[6], edit: {
            type: 'select', options: [RATE_FROM_ITEM, '10%', '8%'], value: row[6] === '' ? RATE_FROM_ITEM : row[6],
            chipStyle: row[6] === '' ? 'background-color:#f1f3f4;color:#80868b;font-weight:400' : row[6] === '8%' ? 'background-color:#fde7c4;color:#7b4a00' : '',
          },
          onEdit: (val) => { S.lines[r][6] = val === RATE_FROM_ITEM ? '' : val; renderCalc(); },
        },
        bad ? { text: bad, style: 'color:#c5221f', title: bad } : '',
      ],
    });
  }
  const top = h('div', { class: 'iv-top' },
    h('span', { style: { color: '#5f6368' } }, '数量・単価・税率をダブルクリックで直すと、右の「税の計算」がすぐ変わります。灰色の斜体は「空なので品目マスタの値」。'),
    h('span', { style: { flex: '1' } }),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: addLine }, '＋ 選んだ書類に行を足す'),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: deleteLine }, '選んだ行を消す'),
  );
  return { cols: [130, 80, 250, 60, 60, 96, 110, 300], rows, frozen: 1, minRows: 30, top };
}
function addLine() {
  const number = S.focus;
  if (!number) { app.alert('明細', '先に「見積・請求一覧」か「明細」で書類を選んでください。'); return; }
  let at = -1;
  S.lines.forEach((l, i) => { if (i > 0 && l[0] === number) at = i; });
  const line = [number, '', '追加の作業', '1', '式', '10000', '10%'];
  if (at < 0) { S.lines.push(line); at = S.lines.length - 1; } else { S.lines.splice(at + 1, 0, line); at++; }
  app.refresh();
  renderCalc();
  app.select(at, 2, { scroll: true, silent: true });
  app.flashRow(at);
  app.toast(number + ' に明細の行を足しました（品名・数量・単価・税率を直してみてください）。', '明細');
}
function deleteLine() {
  const sel = app.getSelection();
  if (sel.sheet !== SHEET.LINES || sel.r < 1 || sel.r >= S.lines.length) { app.alert('明細', '消す行を選んでください（見出しの行は除きます）。'); return; }
  const [removed] = S.lines.splice(sel.r, 1);
  app.refresh();
  renderCalc();
  app.toast(removed[0] + ' の明細「' + (removed[2] || removed[1]) + '」を消しました。', '明細');
}

function renderClients() {
  const v = S.clients;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    rows.push({
      cells: v[r].map((val, c) => (c === 0 ? { text: val } : c === 4
        ? { text: val, edit: { type: 'select', options: ['様', '御中'], value: val }, onEdit: setter(S.clients, r, c, renderCalc) }
        : { text: val, edit: { type: 'text', value: val }, onEdit: setter(S.clients, r, c, renderCalc) })),
    });
  }
  return {
    cols: [90, 200, 90, 100, 60, 200, 190], rows, frozen: 1, minRows: 20,
    top: h('div', { style: { color: '#5f6368' } }, '支払条件（例: 月末締め翌月末払い／20日締め翌月10日払い／請求日から30日以内）から支払期限を自動で出します。担当者がいれば「会社名／部署 担当者 様」、いなければ「会社名 御中」。'),
  };
}
function renderItems() {
  const v = S.items;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    rows.push({
      cells: v[r].map((val, c) => {
        if (c === 3) return { text: formatYen(Number(val)), raw: val, cls: 'num', edit: { type: 'number', value: val }, onEdit: setter(S.items, r, c, renderCalc) };
        if (c === 4) return { text: val, edit: { type: 'select', options: ['10%', '8%'], value: val, chipStyle: val === '8%' ? 'background-color:#fde7c4;color:#7b4a00' : '' }, onEdit: setter(S.items, r, c, renderCalc) };
        return { text: val };
      }),
    });
  }
  return { cols: [90, 240, 60, 96, 80], rows, frozen: 1, minRows: 20, top: h('div', { style: { color: '#5f6368' } }, '品目マスタ。明細に品目コードだけ書けば、品名・単位・単価・税率がここから入ります（8% は軽減税率）。') };
}
function renderSettings() {
  const v = S.settings;
  const resolved = loadSettings();
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const key = v[r][0];
    const val = v[r][1];
    const set = (x) => { S.settings[r][1] = x; syncModeSwitch(); renderCalc(); };
    let cell;
    if (key === '端数処理') cell = { text: val, edit: { type: 'select', options: ROUNDING_MODES, value: val }, onEdit: set };
    else if (key === '送信モード') cell = { text: val, edit: { type: 'select', options: ['テスト', '本番'], value: val }, onEdit: set };
    else if (/本文/.test(key)) cell = { text: val, cls: 'wrap', edit: { type: 'text', multiline: true, value: val }, onEdit: set };
    else cell = { text: val, edit: { type: typeof val === 'number' ? 'number' : 'text', value: val }, onEdit: set };
    rows.push({ cells: [{ text: key, style: 'font-weight:600' }, cell, { text: v[r][2], cls: 'muted', title: v[r][2] }] });
  }
  const notes = resolved.errors.map((e) => h('div', { style: { color: '#c5221f', fontWeight: '700' } }, e))
    .concat(resolved.warnings.map((w) => h('div', { style: { color: '#9a6700' } }, w)));
  return {
    cols: [150, 420, 420], rows, frozen: 1, minRows: 22,
    top: h('div', {}, ...(notes.length ? notes : [h('span', { style: { color: '#5f6368' } }, 'B列はダブルクリックで直せます（本文は Shift+Enter で改行）。発行者・振込先・端数処理・メールの文面はすべてここで変えられます。住所・登録番号・振込先は架空です。')])),
  };
}
function renderTemplate() {
  const { cells, rowHeights } = STYLES;
  const rows = TEMPLATE_LAYOUT.rows.map((row, r) => ({
    height: rowHeights[r],
    cells: row.map((val, c) => {
      const s = cells[r][c];
      const css = cellCss(s) + (/\{\{/.test(val) && !s.bg ? ';color:#b06000' : '');
      return { text: val, style: css, colspan: s.colspan, hidden: s.hidden };
    }),
  }));
  return {
    cols: TEMPLATE_LAYOUT.columns, rows, noGrid: true, minRows: 44,
    top: h('div', { style: { color: '#5f6368' } }, '見積書・請求書で共通の帳票の型（src/Template.js の TEMPLATE_LAYOUT から作ったもの）。{{名前}} に値が入り、{{明細表}} から下に12行の明細が入ります。'),
  };
}
function renderLog() {
  const v = S.log;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const row = v[r];
    const failed = row[4] === '失敗';
    rows.push({
      style: failed ? 'background:#fce8e6' : '',
      cells: row.map((val, c) => {
        if (c === 6) return val && val.pdf != null ? { text: 'PDF を開く', cls: 'link', raw: S.pdfs[val.pdf].fileName, onClick: () => openPdf(val.pdf) } : '';
        if (c === 4) return { text: val, style: failed ? 'color:#c5221f;font-weight:700' : '' };
        if (c === 7) return { text: val, title: val, style: failed ? 'color:#c5221f' : 'color:#5f6368' };
        return { text: val };
      }),
    });
  }
  return { cols: [140, 130, 50, 90, 110, 200, 90, 460], rows, frozen: 1, minRows: 20, top: h('div', { style: { color: '#5f6368' } }, 'いつ・どの番号を・だれに送ったか。失敗したときも理由が残ります。') };
}

// ---------------------------------------------------------------------------
// ツールバー
// ---------------------------------------------------------------------------
const modeInput = h('input', { type: 'checkbox', 'aria-label': '本番モード' });
const modeLabel = h('span', {});
const modeSwitch = h('label', { class: 'sk-switch', title: '設定シートの「送信モード」と同じ' }, modeInput, h('span', { class: 'sk-knob' }), modeLabel);
modeInput.addEventListener('change', () => {
  S.settings.find((x) => x[0] === '送信モード')[1] = modeInput.checked ? '本番' : 'テスト';
  syncModeSwitch();
  app.refresh();
  app.toast(modeInput.checked ? '本番モード: 取引先のメールアドレスに送り、状態を「送信済み」にします。' : 'テストモード: 取引先には送らず、自分（' + SELF_EMAIL + '）にだけ送ります。件名に [テスト] が付きます。', '送信モード');
});
function syncModeSwitch() {
  const mode = S.settings.find((x) => x[0] === '送信モード')[1];
  modeInput.checked = mode === '本番';
  modeLabel.textContent = '送信モード: ' + (mode === '本番' ? '本番' : 'テスト');
}

// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
let app = null;
seed();
const pickFocus = (sheet) => ({ r }) => {
  let number = null;
  if (sheet === SHEET.DOCS && r >= 1 && r < S.docs.length) number = S.docs[r][1];
  if (sheet === SHEET.LINES && r >= 1 && r < S.lines.length) number = S.lines[r][0];
  if (sheet === SHEET.DOCS) app.refresh();
  if (number && number !== S.focus) {
    S.focus = number;
    if (sheet === SHEET.LINES) app.refresh();
    renderCalc();
  }
};
app = createApp({
  repo: 'gas-invoice',
  docTitle: '見積・請求（デモ）',
  menus: [{
    label: '請求書',
    items: [
      { label: '選んだ行の PDF を作る', run: menuCreatePdf },
      { label: '選んだ行をメールで送る', run: menuSendMail },
      '-',
      { label: '見積から請求を作る', run: menuConvertQuote },
      '-',
      { label: '初期設定（シートを作る）', run: setupSheets },
    ],
  }],
  sheets: [
    { name: SHEET.DOCS, render: renderDocs, onSelect: pickFocus(SHEET.DOCS) },
    { name: SHEET.LINES, render: renderLines, onSelect: pickFocus(SHEET.LINES) },
    { name: SHEET.CLIENTS, render: renderClients },
    { name: SHEET.ITEMS, render: renderItems },
    { name: SHEET.SETTINGS, render: renderSettings },
    { name: SHEET.TEMPLATE, render: renderTemplate },
    { name: SHEET.LOG, render: renderLog },
  ],
  onSheetChange: (name) => { if (name === SHEET.LOG) { newLogs = 0; if (app) app.setTabBadge(SHEET.LOG, 0); } },
  toolbar: [modeSwitch, h('span', { class: 'sk-tsep' }), h('span', { style: { fontSize: '12.5px', color: '#444746', whiteSpace: 'nowrap' } }, '端数処理・発行者・文面は「設定」シート')],
  right: {
    toggleLabel: '計算・送信箱',
    dockMin: 1240,
    tabs: [{ id: 'calc', label: '税の計算', el: calcEl }, { id: 'outbox', label: '送信箱（シミュレーション）', el: outboxEl }],
  },
});
// 最初は、明細が 10% と 8% でまざった請求の行を選んでおく
const firstInv = parseDocumentValues(S.docs).records.find((d) => d.number === S.focus);
if (firstInv && app.getSheetName() === SHEET.DOCS) app.select(firstInv.row - 1, -1, { silent: true });
app.refresh();
syncModeSwitch();
renderCalc();
renderOutbox();
