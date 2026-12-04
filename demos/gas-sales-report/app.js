// 売上日報の週次レポート（GAS）の静的デモ。
// 集計・差し込み・メールの文面は、本物の src/Aggregate.js（lib/Aggregate.js に同じものを置いている）の関数をそのまま呼ぶ。
// GAS の API（SpreadsheetApp・MailApp・DriveApp など）の部分だけを、この画面の中のまねに置きかえている。
import { createApp, h, esc, latency, mailCard, a4Viewer, printPage } from './sheetkit.js';
import { DAILY_CSV, ITEMS_CSV } from './data.js';

/* global toDateKey, addDays, weekStartOf, lastCompletedWeekStart, formatWeekLabel, formatYen, parseDailyValues, parseItemValues,
   buildWeeklyReport, buildTemplateVars, buildDailyTable, buildRankingTable, fillTemplate, renderText, parseSettings, resolveSettings,
   buildMailRecipients, buildPdfFileName, buildSummaryTable, aggregateAllWeeks, DEFAULT_SUBJECT, DEFAULT_BODY */

const SHEET = { DAILY: '日報', ITEMS: '商品別', SETTINGS: '設定', TEMPLATE: '週報テンプレート', LOG: '送信履歴', SUMMARY: '週次集計' };
const SELF_EMAIL = 'you@example.com'; // スクリプトを動かす人（テストモードの送り先）
const TRIGGER_HOUR = 7;

// ---------------------------------------------------------------------------
// 日付: サンプルは 2026/8/31〜11/29 の13週分。「先週」がサンプルの最後の週になるよう、週単位でずらす
// ---------------------------------------------------------------------------
const pad2 = (n) => (n < 10 ? '0' : '') + n;
const now = () => new Date();
const todayKey = () => { const d = now(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const SAMPLE_LAST_WEEK = '2026-11-23';
const SHIFT_DAYS = Math.round((Date.parse(lastCompletedWeekStart(todayKey())) - Date.parse(SAMPLE_LAST_WEEK)) / 86400000);
const shiftDate = (s) => { const k = toDateKey(s); return k ? addDays(k, SHIFT_DAYS).replace(/-/g, '/') : s; };
const fmtDateTime = (d) => d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());

function csvToValues(text) {
  return text.trim().split(/\r?\n/).map((line, i) => line.split(',').map((v, c) => {
    if (i === 0) return v;
    if (c === 0) return shiftDate(v);
    return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
  }));
}

// ---------------------------------------------------------------------------
// シートの中身（GAS の getValues() と同じ2次元配列で持つ）
// ---------------------------------------------------------------------------
let S;
function seed() {
  const lastWeek = lastCompletedWeekStart(todayKey());
  const ago = (days, h, m) => { const d = now(); d.setDate(d.getDate() - days); d.setHours(h, m, 12, 0); return d; };
  const mon = (weekStart) => { const k = addDays(weekStart, 7).split('-'); return new Date(+k[0], +k[1] - 1, +k[2], TRIGGER_HOUR, 6, 41); };
  S = {
    daily: csvToValues(DAILY_CSV),
    items: csvToValues(ITEMS_CSV),
    settings: [
      // src/Sheets.js の DEFAULT_SETTINGS_ROWS と同じ（宛先だけ架空のアドレスを入れてある）
      ['項目', '値', '説明'],
      ['店舗名', 'カフェ こもれび（架空）', '帳票とメールに出る店名'],
      ['宛先', 'owner@example.com', '週報を送る相手。複数はカンマ区切り。テストモードでは使わない'],
      ['CC', '', 'CC に入れる相手（空でもよい）'],
      ['件名', DEFAULT_SUBJECT, '{{店舗名}} {{期間}} などが使える'],
      ['本文', DEFAULT_BODY, '{{売上表示}} {{売上前週比}} {{客数}} {{一位の商品}} などが使える'],
      ['送信モード', 'テスト', '「テスト」は自分にだけ送る。「本番」で宛先に送る'],
      ['PDF保存フォルダID', '', 'Google ドライブのフォルダ ID。空ならマイドライブ直下（プレビュー時のみ）'],
      ['ランキング件数', 5, '商品別ランキングに出す件数（1〜20）'],
      ['作成者表記', 'ひまつくり工房', '帳票の右上に出す名前（屋号）'],
    ],
    log: [['日時', '対象の週', '種別', '結果', '宛先', 'PDF', 'メッセージ']],
    summary: null,
    trigger: true,
    pdfs: [],
    outbox: [],
  };
  // それらしい履歴: 3週前に PDF を試しに作り、2週前の週報は月曜の朝に自動で送った
  const w3 = addDays(lastWeek, -14);
  const w2 = addDays(lastWeek, -7);
  S.pdfs.push(makePdf(w3, ago(17, 21, 4)));
  S.log.push([fmtDateTime(ago(17, 21, 4)), formatWeekLabel(w3), 'プレビュー', 'PDF のみ', '', { pdf: 0 }, '']);
  S.pdfs.push(makePdf(w2, mon(w2)));
  S.log.push([fmtDateTime(mon(w2)), formatWeekLabel(w2), '自動', '送信（テスト）', SELF_EMAIL, '', '']);
  S.summary = buildSummaryTable(aggregateAllWeeks(loadData().daily, loadData().items));
}

// ---------------------------------------------------------------------------
// Sheets.js / Report.js / Main.js のまね（GAS の API を使う部分だけ）
// ---------------------------------------------------------------------------
function loadData() {
  const daily = parseDailyValues(S.daily);
  const items = parseItemValues(S.items);
  const errors = daily.errors.map((e) => SHEET.DAILY + ' ' + e.row + '行目: ' + e.message)
    .concat(items.errors.map((e) => SHEET.ITEMS + ' ' + e.row + '行目: ' + e.message));
  if (errors.length) throw new Error('読めない行があります。直してからもう一度動かしてください。\n' + errors.slice(0, 10).join('\n'));
  return { daily: daily.records, items: items.records };
}
const loadSettings = () => resolveSettings(parseSettings(S.settings));

function makePdf(weekStart, createdAt) {
  const settings = loadSettings();
  const data = loadData();
  const report = buildWeeklyReport(data.daily, data.items, weekStart, { topN: settings.topN });
  const d = createdAt || now();
  const vars = buildTemplateVars(report, settings, d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()));
  return { report, vars, settings, fileName: buildPdfFileName(settings, report) };
}

function appendLog(entry) {
  S.log.push([fmtDateTime(now()), entry.weekStart ? formatWeekLabel(entry.weekStart) : '', entry.kind || '', entry.result || '',
    entry.to || '', entry.pdf != null ? { pdf: entry.pdf } : '', entry.message || '']);
  newLogs++;
  app.setTabBadge(SHEET.LOG, newLogs);
}
let newLogs = 0;

/** Report.js の generateReport_ と同じ流れ */
async function generateReport(weekStart, opts) {
  await latency(250, 450);
  const settings = loadSettings();
  if (opts.send && settings.errors.length) throw new Error('設定シートを直してください。\n' + settings.errors.join('\n'));
  const data = loadData();
  const report = buildWeeklyReport(data.daily, data.items, weekStart, { topN: settings.topN });
  if (report.current.openDays === 0) throw new Error(report.label + ' の日報がありません。');

  const pdf = makePdf(weekStart);
  S.pdfs.push(pdf);
  const pdfIndex = S.pdfs.length - 1;
  await latency(200, 400); // テンプレートのコピー → 値を入れる → PDF に書き出す

  let toText = '';
  if (opts.send) {
    const rcpt = buildMailRecipients(settings, SELF_EMAIL);
    if (rcpt.to.length === 0) throw new Error('送り先がありません。');
    const mail = {
      to: rcpt.to.join(','),
      cc: rcpt.cc.join(','),
      subject: rcpt.subjectPrefix + renderText(settings.subject, pdf.vars),
      body: renderText(settings.body, pdf.vars),
      name: settings.author,
    };
    toText = mail.to + (mail.cc ? '（CC: ' + mail.cc + '）' : '');
    addMail(mail, pdfIndex, settings.mode, opts.kind);
  }

  S.summary = buildSummaryTable(aggregateAllWeeks(data.daily, data.items));
  const keepPdf = !opts.send || settings.folderId; // フォルダの指定がなければ、送るときは PDF を保存しない（本物と同じ）
  appendLog({ weekStart, kind: opts.kind, result: opts.send ? '送信（' + settings.mode + '）' : 'PDF のみ', to: toText, pdf: keepPdf ? pdfIndex : null });
  app.refresh();
  return { label: report.label, pdfIndex, to: toText };
}

// ---------------------------------------------------------------------------
// メニュー
// ---------------------------------------------------------------------------
function sendLastWeek() { return sendWithConfirm(lastCompletedWeekStart(todayKey())); }

async function sendForWeek() {
  const example = addDays(lastCompletedWeekStart(todayKey()), 0).replace(/-/g, '/');
  const text = await app.prompt('週を指定して送る', 'その週の中の日付を入れてください（例: ' + example + '）', example);
  if (text == null) return;
  const key = toDateKey(text);
  if (!key) { await app.alert('週を指定して送る', '日付が読めませんでした: ' + text); return; }
  await sendWithConfirm(weekStartOf(key));
}

async function sendWithConfirm(weekStart) {
  const settings = loadSettings();
  const rcpt = buildMailRecipients(settings, SELF_EMAIL);
  const msg = formatWeekLabel(weekStart) + ' の週報を送ります。\n\n' +
    '送信モード: ' + settings.mode + '\n' +
    '宛先: ' + (rcpt.to.join(', ') || '（なし）') + '\n' +
    (rcpt.cc.length ? 'CC: ' + rcpt.cc.join(', ') + '\n' : '') +
    (settings.mode === 'テスト' ? '\n※ テストモードなので、自分にだけ送ります。' : '') +
    '\n\n（デモなので、実際にはメールを送りません。右の「送信箱」に表示します）';
  if (!(await app.confirm('週報を送る', msg))) return;
  let failed = null;
  const r = await app.run(async () => {
    try {
      return await generateReport(weekStart, { send: true, kind: '手動' });
    } catch (e) {
      appendLog({ weekStart, kind: '手動', result: '失敗', message: String((e && e.message) || e) });
      app.refresh();
      failed = e;
      return null;
    }
  });
  if (failed) { await app.alert('送れませんでした', String(failed.message || failed)); return; }
  if (r) {
    app.toast(r.label + ' の週報を送りました。', '週報');
    app.openRight('outbox');
  }
}

async function previewPdf() {
  const weekStart = lastCompletedWeekStart(todayKey());
  const r = await app.run(() => generateReport(weekStart, { send: false, kind: 'プレビュー' }));
  if (r) openPdf(r.pdfIndex, 'PDF を作りました（メールは送っていません）');
}

async function updateSummary() {
  const r = await app.run(async () => {
    await latency();
    S.summary = buildSummaryTable(aggregateAllWeeks(loadData().daily, loadData().items));
    return true;
  });
  if (r) {
    app.setSheet(SHEET.SUMMARY);
    app.toast('週次集計シートを更新しました。', '週報');
  }
}

async function installTrigger() {
  const r = await app.run(async () => { await latency(); S.trigger = true; return true; });
  if (r) { syncTriggerUi(); app.toast('毎週月曜 ' + TRIGGER_HOUR + '時台に、先週の週報を自動で送ります。', '週報'); }
}
async function removeTrigger() {
  const was = S.trigger;
  const r = await app.run(async () => { await latency(); S.trigger = false; return true; });
  if (r) { syncTriggerUi(); app.toast(was ? '自動送信をオフにしました。' : '自動送信はもともとオフです。', '週報'); }
}

/** Main.js の runWeeklyReport（時間トリガーから呼ばれる）を、ボタンで今すぐ動かす */
async function runTriggerNow() {
  if (!S.trigger) {
    await app.alert('月曜朝の自動実行を試す', '自動送信がオフです。メニューの「週報 → 毎週月曜の自動送信をオンにする」でオンにしてください。');
    return;
  }
  const weekStart = lastCompletedWeekStart(todayKey());
  let failed = null;
  const r = await app.run(async () => {
    try {
      return await generateReport(weekStart, { send: true, kind: '自動' });
    } catch (e) {
      appendLog({ weekStart, kind: '自動', result: '失敗', message: String((e && e.message) || e) });
      app.refresh();
      failed = e;
      return null;
    }
  });
  if (failed) {
    app.toast('自動送信が失敗しました。送信履歴に理由を残しました（本物では Google から失敗の通知メールも届きます）。', '週報', { error: true, ms: 7000 });
    app.setSheet(SHEET.LOG);
  } else if (r) {
    app.toast('時間トリガーが動き、' + r.label + ' の週報を送りました（確認ダイアログなし）。', '週報');
    app.openRight('outbox');
  }
}

async function setupSheets() {
  await app.run(() => latency());
  await app.alert('はじめの設定', '必要なシートはそろっています。');
}

// ---------------------------------------------------------------------------
// PDF（週報テンプレートに値を入れた A4 の帳票）
// ---------------------------------------------------------------------------
// src/Sheets.js の buildTemplateSheet_ と同じセルの並び
function templateRows() {
  const rows = [
    ['{{店舗名}}　週次売上レポート', '', '', '', '', ''],
    ['期間: {{期間}}', '', '', '', '作成: {{作成者}}', ''],
    ['', '', '', '', '{{作成日}}', ''],
    ['項目', '今週', '前週', '前週比', '', ''],
    ['売上', '{{売上}}', '{{前週売上}}', '{{売上前週比}}', '', ''],
    ['客数', '{{客数}}', '{{前週客数}}', '{{客数前週比}}', '', ''],
    ['客単価', '{{客単価}}', '{{前週客単価}}', '{{客単価前週比}}', '', ''],
    ['営業日数', '{{営業日数}}', '{{前週営業日数}}', '', '', ''],
    ['', '', '', '', '', ''],
    ['日別の売上', '', '', '', '', ''],
    ['日付', '曜日', '客数', '売上', '客単価', ''],
    ['{{日別表}}', '', '', '', '', ''],
  ];
  for (let i = 0; i < 6; i++) rows.push(['', '', '', '', '', '']);
  rows.push(['', '', '', '', '', '']);
  rows.push(['商品別ランキング（売上の多い順）', '', '', '', '', '']);
  rows.push(['順位', '商品名', '数量', '売上', '構成比', '前週の順位']);
  rows.push(['{{ランキング表}}', '', '', '', '', '']);
  return rows;
}
const TEMPLATE_COL_WIDTHS = [130, 150, 100, 100, 100, 100];
const inR = (r, c, r1, c1, r2, c2) => r >= r1 && r <= r2 && c >= c1 && c <= c2;
const yen0 = (n) => '¥' + Math.round(n).toLocaleString('en-US');
const num0 = (n) => Math.round(n).toLocaleString('en-US');

/** セルの見た目（buildTemplateSheet_ の書式と同じ）。行・列は 0 始まり */
function templateCellStyle(r, c, v) {
  const st = [];
  let text = v == null ? '' : v;
  let colspan = 1;
  let hidden = false;
  if (r === 0) { if (c === 0) { colspan = 6; st.push('font-size:16pt;font-weight:700'); } else hidden = true; }
  if (r === 1 || r === 2) {
    if (c === 4) { colspan = 2; st.push('text-align:right'); if (r === 2) st.push('color:#5f6368'); }
    if (c === 5) hidden = true;
  }
  if ((r === 3 && c <= 3) || (r === 10 && c <= 4) || (r === 20 && c <= 5)) st.push('font-weight:700;background:#1a73e8;color:#ffffff');
  if ((r === 9 || r === 19) && c === 0) st.push('font-weight:700;font-size:12pt');
  if (inR(r, c, 3, 0, 7, 3) || inR(r, c, 10, 0, 17, 4) || inR(r, c, 20, 0, 29, 5)) st.push('border:1px solid #dadce0');
  if (inR(r, c, 3, 1, 40, 5)) st.push('text-align:right');
  if (inR(r, c, 11, 1, 17, 1)) st.push('text-align:center');
  if (inR(r, c, 21, 1, 40, 1)) st.push('text-align:left');
  if (typeof v === 'number') {
    if (inR(r, c, 4, 1, 4, 2) || inR(r, c, 6, 1, 6, 2) || inR(r, c, 11, 3, 17, 4) || inR(r, c, 21, 3, 40, 3)) text = yen0(v);
    else if (inR(r, c, 5, 1, 5, 2)) text = num0(v) + '人';
    else if (inR(r, c, 11, 2, 17, 2) || inR(r, c, 21, 2, 40, 2)) text = num0(v);
    else if (inR(r, c, 21, 4, 40, 4)) text = (v * 100).toFixed(1) + '%';
  }
  return { text: String(text), style: st.join(';'), colspan, hidden };
}

/** テンプレートに値を入れる（Report.js の createPdf_ と同じ手順） */
function filledTemplate(pdf) {
  const values = templateRows();
  const filled = fillTemplate(values, pdf.vars);
  filled.cells.forEach((c) => { values[c.row][c.col] = c.value; });
  const put = (anchor, table) => {
    if (!anchor || table.length === 0) return;
    table.forEach((line, i) => {
      if (!values[anchor.row + i]) values[anchor.row + i] = ['', '', '', '', '', ''];
      line.forEach((v, j) => { values[anchor.row + i][anchor.col + j] = v; });
    });
  };
  put(filled.anchors['日別表'], buildDailyTable(pdf.report));
  put(filled.anchors['ランキング表'], buildRankingTable(pdf.report));
  while (values.length < 30) values.push(['', '', '', '', '', '']); // 枠線の範囲（A21:F30）まで
  return values;
}

const PAGE_CSS = '.wr-page{width:794px;min-height:1123px;background:#fff;padding:58px;box-sizing:border-box;color:#202124}' +
  '.wr-page table{border-collapse:collapse;table-layout:fixed;font-family:"Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif;font-size:10pt}' +
  '.wr-page td{height:21px;padding:2px 6px;white-space:nowrap;overflow:hidden;vertical-align:bottom}';

/**
 * 1行ぶんのセルの見た目。スプレッドシートと同じく、左寄せの文字は右どなりが空なら、はみ出して見せる
 * （はみ出す先のセルを結合したように描く）
 */
function styledRow(row, r) {
  const cells = row.map((v, c) => templateCellStyle(r, c, v));
  for (let c = 0; c < cells.length; c++) {
    const s = cells[c];
    if (s.hidden || !s.text || /text-align:(right|center)/.test(s.style)) continue;
    let k = c + s.colspan;
    while (k < cells.length && !cells[k].text && !cells[k].hidden && !cells[k].style) {
      cells[k].hidden = true;
      s.colspan++;
      k++;
    }
  }
  return cells;
}

function pageHtml(pdf) {
  const values = filledTemplate(pdf);
  const cols = '<colgroup>' + TEMPLATE_COL_WIDTHS.map((w) => '<col style="width:' + w + 'px">').join('') + '</colgroup>';
  const rows = values.map((row, r) => '<tr>' + styledRow(row, r).map((s) => {
    if (s.hidden) return '';
    return '<td' + (s.colspan > 1 ? ' colspan="' + s.colspan + '"' : '') + (s.style ? ' style="' + s.style + '"' : '') + '>' + esc(s.text) + '</td>';
  }).join('') + '</tr>').join('');
  return '<div class="wr-page"><table>' + cols + rows + '</table></div>';
}
document.head.append(h('style', {}, PAGE_CSS));

function openPdf(index, title) {
  const pdf = S.pdfs[index];
  if (!pdf) return;
  const page = h('div', { html: pageHtml(pdf) }).firstChild;
  const viewer = a4Viewer(page, {
    fileName: pdf.fileName,
    note: 'A4 縦・余白 0.6 インチ（本物はシートを PDF に書き出す）',
    onPrint: () => printPage(pdf.fileName, pageHtml(pdf), PAGE_CSS),
  });
  app.modal({ title: title || pdf.fileName, body: viewer, wide: true, bare: true });
}

// ---------------------------------------------------------------------------
// 送信箱（メールは送らずに、ここに出す）
// ---------------------------------------------------------------------------
const outboxList = h('div', {});
const outboxEmpty = h('div', { class: 'sk-empty' }, 'まだメールはありません。', h('br'), 'メニューの「週報 → 先週の週報を送る」を試してください。');
const outboxEl = h('div', {}, h('div', { class: 'sk-note-sim' }, 'デモなので、メールは実際には送りません。送るはずだったメール（件名・宛先・本文・添付の PDF）をここに出します。'), outboxEmpty, outboxList);

function addMail(mail, pdfIndex, mode, kind) {
  S.outbox.unshift({ mail, pdfIndex, mode, kind, at: now() });
  renderOutbox();
}
function renderOutbox() {
  outboxEmpty.hidden = S.outbox.length > 0;
  outboxList.innerHTML = '';
  S.outbox.forEach((m) => {
    outboxList.append(mailCard({
      tag: m.mode === 'テスト' ? 'テスト送信' : '本番送信', tagCls: m.mode === 'テスト' ? 'test' : 'ok',
      subject: m.mail.subject,
      from: m.mail.name + ' <' + SELF_EMAIL + '>',
      to: m.mail.to, cc: m.mail.cc,
      date: fmtDateTime(m.at) + '（' + (m.kind === '自動' ? '時間トリガー' : 'メニューから') + '）',
      body: m.mail.body,
      attachments: [S.pdfs[m.pdfIndex].fileName],
      onAttach: () => openPdf(m.pdfIndex),
    }));
  });
  app && app.setBadge('outbox', S.outbox.length);
}

// ---------------------------------------------------------------------------
// シートの描き方
// ---------------------------------------------------------------------------
const hdr = (cells) => ({ cls: 'sk-hdr', cells });
const numCell = (v, fmt) => (typeof v === 'number' ? { text: fmt ? fmt(v) : String(v), raw: v, cls: 'num' } : { text: v, cls: 'num' });

function editNumber(arr, r, c) {
  return { type: 'number', value: arr[r][c] };
}

function renderDaily() {
  const v = S.daily;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const row = v[r];
    const set = (c) => (val) => { S.daily[r][c] = val; };
    rows.push({
      cells: [
        { text: row[0], raw: row[0] },
        { text: row[1], cls: 'ctr' },
        { text: row[2], edit: { type: 'text' }, onEdit: set(2) },
        Object.assign(numCell(row[3]), { edit: editNumber(v, r, 3), onEdit: set(3) }),
        Object.assign(numCell(row[4], (n) => n.toLocaleString('en-US')), { edit: editNumber(v, r, 4), onEdit: set(4) }),
        { text: row[5], edit: { type: 'text' }, onEdit: set(5) },
      ],
      style: row[1] === '月' ? 'border-top:2px solid #c4c7c5' : '',
    });
  }
  return {
    cols: [96, 44, 64, 64, 90, 220], rows, frozen: 1,
    top: h('div', { style: { color: '#5f6368' } }, '1日1行の日報。', h('b', {}, '客数・売上はダブルクリック（またはセルを選んで上の欄）で直せます'), '。直すと週報・週次集計の数字が変わります（水曜定休）。'),
  };
}

function renderItems() {
  const v = S.items;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const row = v[r];
    rows.push({ cells: [row[0], row[1], row[2], numCell(row[3]), numCell(row[4]), numCell(row[5], (n) => n.toLocaleString('en-US'))] });
  }
  return { cols: [96, 170, 80, 60, 50, 80], rows, frozen: 1 };
}

function renderSettings() {
  const v = S.settings;
  const resolved = loadSettings();
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const key = v[r][0];
    const set = (val) => { S.settings[r][1] = val; syncModeSwitch(); };
    let valueCell;
    if (key === '送信モード') valueCell = { text: v[r][1], edit: { type: 'select', options: ['テスト', '本番'], value: v[r][1] }, onEdit: set };
    else if (key === 'ランキング件数') valueCell = { text: v[r][1], cls: 'num', edit: { type: 'number', value: v[r][1] }, onEdit: set };
    else if (key === '本文') valueCell = { text: v[r][1], cls: 'wrap', edit: { type: 'text', multiline: true, value: v[r][1] }, onEdit: set };
    else valueCell = { text: v[r][1], cls: key === '件名' ? '' : '', edit: { type: 'text', value: v[r][1] }, onEdit: set };
    rows.push({ cells: [{ text: key, style: 'font-weight:600' }, valueCell, { text: v[r][2], cls: 'muted' }] });
  }
  const errs = resolved.errors;
  return {
    cols: [150, 380, 440], rows, frozen: 1, minRows: 24,
    top: h('div', {},
      errs.length ? h('span', { style: { color: '#c5221f', fontWeight: '700' } }, '設定のまちがい: ' + errs.join(' / ')) :
        h('span', { style: { color: '#5f6368' } }, 'B列の値はダブルクリックで直せます（本文は Shift+Enter で改行）。宛先・件名・本文・ランキング件数を変えると、次に作る週報とメールに反映されます。')),
  };
}

function renderTemplate() {
  const values = templateRows();
  while (values.length < 30) values.push(['', '', '', '', '', '']);
  const rows = values.map((row, r) => ({
    height: r === 0 ? 30 : null,
    cells: styledRow(row, r).map((s) => {
      const ph = /\{\{/.test(s.text);
      return { text: s.text, style: s.style + (ph ? ';color:' + (s.style.includes('#1a73e8') ? '#fff' : '#b06000') : ''), colspan: s.colspan, hidden: s.hidden };
    }),
  }));
  return {
    cols: TEMPLATE_COL_WIDTHS, rows, noGrid: true, minRows: 36,
    top: h('div', { style: { color: '#5f6368' } }, '帳票の型。{{名前}} のセルに値が入り、{{日別表}} {{ランキング表}} のセルから下に表が入ります。本物ではこのシートの色や文字の大きさを自由に直せます。',
      h('button', { type: 'button', class: 'sk-tbtn', style: { marginLeft: '8px' }, onclick: previewPdf }, '先週の値で PDF を作ってみる')),
  };
}

function renderLog() {
  const v = S.log;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const row = v[r];
    const failed = row[3] === '失敗';
    rows.push({
      cells: row.map((val, c) => {
        if (c === 5 && val && val.pdf != null) {
          return { text: 'PDF を開く', cls: 'link', raw: S.pdfs[val.pdf].fileName, onClick: () => openPdf(val.pdf) };
        }
        if (c === 3) return { text: val, style: failed ? 'color:#c5221f;font-weight:700' : '' };
        if (c === 6) return { text: val, title: val, style: failed ? 'color:#c5221f' : '' };
        return { text: val };
      }),
      style: failed ? 'background:#fce8e6' : '',
    });
  }
  return {
    cols: [140, 210, 80, 110, 210, 90, 420], rows, frozen: 1,
    top: h('div', { style: { color: '#5f6368' } }, 'いつ・どの週を・だれに送ったか。失敗したときも理由が残ります。PDF の列の「PDF を開く」で、そのとき作った帳票を見られます。'),
  };
}

function renderSummary() {
  const v = S.summary;
  const rows = [hdr(v[0])];
  const lastWeek = lastCompletedWeekStart(todayKey()).replace(/-/g, '/');
  for (let r = 1; r < v.length; r++) {
    const row = v[r];
    const chg = (s) => ({ text: s, cls: 'num', style: /^\+/.test(s) ? 'color:#137333' : /^-/.test(s) ? 'color:#c5221f' : '' });
    rows.push({
      cells: [row[0], row[1], numCell(row[2]), numCell(row[3], yen0), chg(row[4]), numCell(row[5], num0), chg(row[6]), numCell(row[7], yen0), chg(row[8]), row[9]],
      style: row[0] === lastWeek ? 'font-weight:700' : '',
    });
  }
  const max = Math.max(...v.slice(1).map((x) => x[3]));
  const spark = h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '3px', height: '34px' }, title: '週ごとの売上（左が古い週）' },
    ...v.slice(1).map((x) => h('span', { style: { width: '12px', height: Math.max(3, Math.round((x[3] / max) * 34)) + 'px', background: x[0] === lastWeek ? '#0b57d0' : '#a8c7fa', borderRadius: '2px 2px 0 0' } })));
  return {
    cols: [96, 96, 70, 96, 90, 70, 90, 80, 100, 150], rows, frozen: 1,
    top: h('div', { style: { display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', color: '#5f6368' } }, spark, h('span', {}, 'すべての週の数字を1つの表に（メニュー「週次集計シートを更新する」・週報を作るたびに書き直す）。太字が先週。')),
  };
}

// ---------------------------------------------------------------------------
// ツールバー（送信モード・自動送信）
// ---------------------------------------------------------------------------
const modeInput = h('input', { type: 'checkbox', 'aria-label': '本番モード' });
const modeLabel = h('span', {}, '');
const modeSwitch = h('label', { class: 'sk-switch', title: '設定シートの「送信モード」と同じ' }, modeInput, h('span', { class: 'sk-knob' }), modeLabel);
modeInput.addEventListener('change', () => {
  const row = S.settings.find((x) => x[0] === '送信モード');
  row[1] = modeInput.checked ? '本番' : 'テスト';
  syncModeSwitch();
  app.refresh();
  app.toast(modeInput.checked ? '本番モード: 設定シートの宛先（' + (loadSettings().to.join(', ') || 'なし') + '）に送ります。' : 'テストモード: 自分（' + SELF_EMAIL + '）にだけ送ります。件名に [テスト] が付きます。', '送信モード');
});
function syncModeSwitch() {
  const mode = (S.settings.find((x) => x[0] === '送信モード') || [])[1];
  modeInput.checked = mode === '本番';
  modeLabel.textContent = '送信モード: ' + (mode === '本番' ? '本番' : 'テスト');
}
const triggerChip = h('span', { class: 'sk-tbtn', style: { cursor: 'default' } });
function syncTriggerUi() {
  triggerChip.innerHTML = '';
  triggerChip.append(h('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: S.trigger ? '#1e8e3e' : '#9aa0a6' } }),
    S.trigger ? '自動送信: オン（毎週月曜 ' + TRIGGER_HOUR + '時台）' : '自動送信: オフ');
}

// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
seed();
let app = null;
app = createApp({
  repo: 'gas-sales-report',
  docTitle: '売上日報（デモ）',
  menus: [{
    label: '週報',
    items: [
      { label: '先週の週報を送る', run: sendLastWeek },
      { label: '週を指定して送る…', run: sendForWeek },
      { label: 'PDF だけ作る（送らない）', run: previewPdf },
      '-',
      { label: '週次集計シートを更新する', run: updateSummary },
      '-',
      { label: '毎週月曜の自動送信をオンにする', run: installTrigger },
      { label: '自動送信をオフにする', run: removeTrigger },
      '-',
      { label: 'はじめの設定（シートを作る）', run: setupSheets },
    ],
  }],
  sheets: [
    { name: SHEET.DAILY, render: renderDaily },
    { name: SHEET.ITEMS, render: renderItems },
    { name: SHEET.SETTINGS, render: renderSettings },
    { name: SHEET.TEMPLATE, render: renderTemplate },
    { name: SHEET.LOG, render: renderLog },
    { name: SHEET.SUMMARY, render: renderSummary },
  ],
  onSheetChange: (name) => { if (name === SHEET.LOG) { newLogs = 0; app && app.setTabBadge(SHEET.LOG, 0); } },
  toolbar: [
    modeSwitch,
    h('span', { class: 'sk-tsep' }),
    triggerChip,
    h('button', { type: 'button', class: 'sk-tbtn', onclick: runTriggerNow, title: '本物では毎週月曜 7時台に自動で動く処理を、いま動かします' }, '▶ 月曜朝の自動実行を試す'),
    h('span', { class: 'sk-sp' }),
    h('button', { type: 'button', class: 'sk-tbtn primary', onclick: sendLastWeek }, '先週の週報を送る'),
  ],
  right: { toggleLabel: '送信箱', tabs: [{ id: 'outbox', label: '送信箱（シミュレーション）', el: outboxEl }], dockMin: 1240 },
});
syncModeSwitch();
syncTriggerUi();
renderOutbox();
