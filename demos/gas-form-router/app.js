// フォームの問い合わせ振り分け（GAS）の静的デモ。
// 表記ゆれの整理・重複・種別・優先度・担当の割り振り（休みの曜日・休みの日）・受付番号・Slack/Chatwork の中身・自動返信・
// 毎朝のまとめは、本物の src/Router.js（lib/Router.js に同じものを置いている）の関数をそのまま呼ぶ。
// GAS の API（フォーム送信トリガー・UrlFetchApp・MailApp など）の部分だけを、この画面の中のまねに置きかえている。
import { createApp, h, esc, latency, mailCard } from './sheetkit.js';
import { RESPONSES_CSV, STAFF_CSV, SETTINGS_CSV, SNAPSHOT_CSV } from './data.js';

/* global FORM_COLUMNS, STATUSES, LIST_HEADER, DEFAULT_REPLY_SUBJECT, DEFAULT_REPLY_BODIES, toEpoch, dateKeyOf, formatDateTime, formatElapsed,
   parseStaff, isAvailable, handlesCategory, processResponse, shouldNotify, shouldAutoReply, buildSlackPayload, buildChatworkMessage,
   buildChatworkRequest, channelsFor, withRetry, buildAutoReply, isSlaBreached, applyStatusChange, buildDigests, parseSettings, resolveSettings */

const SHEET = { FORM: 'フォームの回答 1', LIST: '受付一覧', STAFF: '担当', SETTINGS: '設定', LOG: '送信ログ' };
const LOG_HEADER = ['日時', '送り先', '受付番号', '結果', '試行回数', '宛先', '中身'];
const STATUS_COLORS = { '未対応': '#fff8e1', '対応中': '#e3f2fd', '完了': '#e8f5e9', '重複': '#eeeeee' };
const SLA_COLOR = '#f8d7da';
const PROP = { SLACK_WEBHOOK: 'SLACK_WEBHOOK_URL', CHATWORK_TOKEN: 'CHATWORK_API_TOKEN' };
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const SHEET_URL = location.href.split('#')[0] + '#/' + SHEET.LIST;

// ---------------------------------------------------------------------------
// 日時: サンプルは 2026/12/1〜12/3、見本の「いま」は 12/3 10:00。いまの時刻に合わせて、まるごとずらす
// （担当の「休みの曜日」「休みの日」も同じ日数だけずらして、サンプルと同じ割り振りになるようにする）
// ---------------------------------------------------------------------------
const SAMPLE_NOW = toEpoch('2026/12/03 10:00');
const DELTA = Date.now() - SAMPLE_NOW;
const DAY_SHIFT = Math.round((Date.parse(dateKeyOf(SAMPLE_NOW + DELTA)) - Date.parse('2026-12-03')) / 86400000);
const JST = 9 * 3600000;
const pad2 = (n) => (n < 10 ? '0' : '') + n;
function jst(epoch) { const d = new Date(epoch + JST); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }; }
/** シートの日時の表示（yyyy/mm/dd hh:mm） */
const fmtCell = (t) => { if (t == null) return ''; const p = jst(t); return p.y + '/' + pad2(p.mo) + '/' + pad2(p.d) + ' ' + pad2(p.h) + ':' + pad2(p.mi); };
/** フォームの回答シートのタイムスタンプ（2026/12/03 9:05:12 の形） */
const fmtStamp = (t) => { const p = jst(t); return p.y + '/' + pad2(p.mo) + '/' + pad2(p.d) + ' ' + p.h + ':' + pad2(p.mi) + ':' + pad2(p.s); };
const hhmm = (t) => formatDateTime(t).slice(-5);

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}
const toObjects = (rows) => rows.slice(1).map((r) => Object.fromEntries(rows[0].map((hd, i) => [hd, r[i] == null ? '' : r[i]])));

// ---------------------------------------------------------------------------
// シートの中身
// ---------------------------------------------------------------------------
let S;
function seedStaff() {
  const rows = parseCsv(STAFF_CSV);
  for (let r = 1; r < rows.length; r++) {
    rows[r][4] = rows[r][4].split('・').filter(Boolean).map((w) => WEEK[(WEEK.indexOf(w) + DAY_SHIFT + 70) % 7]).join('・');
    rows[r][5] = rows[r][5] ? dateKeyOf(toEpoch(rows[r][5] + ' 12:00') + DAY_SHIFT * 86400000).replace(/-/g, '/') : '';
  }
  return rows;
}
function seedSettings() {
  // src/Sheets.js の DEFAULT_SETTINGS_ROWS に、sample-data/settings.csv の値を入れたもの
  const rows = [
    ['項目', '値', '説明'],
    ['送信モード', 'テスト', '「テスト」は Slack・Chatwork・メールに送らず「送信ログ」シートに中身を書く。「本番」で実際に送る'],
    ['割り振り方式', '順番', '「順番」= 種別ごとに順番に回す。「件数が少ない人」= 最近の担当件数が少ない人に回す'],
    ['件数を数える日数', 7, '「件数が少ない人」のとき、何日前までの件数を数えるか'],
    ['重複とみなす分数', 10, '同じメールアドレス・同じ内容が、この分数の中に2回来たら「重複」にする'],
    ['対応期限（時間）', 24, '未対応のままこの時間を過ぎたら、受付一覧で赤くし、毎朝のまとめで先頭に出す'],
    ['通知先:見積', '両方', 'Slack / Chatwork / 両方 / なし'],
    ['通知先:資料請求', 'Slack', 'Slack / Chatwork / 両方 / なし'],
    ['通知先:採用', 'Chatwork', 'Slack / Chatwork / 両方 / なし'],
    ['通知先:その他', 'Slack', 'Slack / Chatwork / 両方 / なし'],
    ['ChatworkルームID', '', '通知するルームの ID（ルームの URL の #!rid の後ろの数字）。種別ごとに分けるときは「ChatworkルームID:採用」の行を足す'],
    ['自動返信', 'する', '「する」/「しない」。送り主に受付番号つきのメールを返す'],
    ['自動返信の件名', DEFAULT_REPLY_SUBJECT, '{{受付番号}} {{会社名表記}} などが使える'],
    ['自動返信:見積', DEFAULT_REPLY_BODIES['見積'], '見積のときのメール本文（前後のあいさつは自動で付く）'],
    ['自動返信:資料請求', DEFAULT_REPLY_BODIES['資料請求'], ''],
    ['自動返信:採用', DEFAULT_REPLY_BODIES['採用'], ''],
    ['自動返信:その他', DEFAULT_REPLY_BODIES['その他'], ''],
    ['差出人の表記', 'ひまつくり工房（デモ）', 'メールの件名と署名に出る名前'],
    ['管理者メール', '', '担当が決まらなかった受付の、毎朝のまとめを送る先'],
  ];
  const sample = parseSettings(parseCsv(SETTINGS_CSV));
  rows.forEach((row) => { if (row[0] !== '項目' && Object.prototype.hasOwnProperty.call(sample, row[0])) row[1] = typeof row[1] === 'number' ? Number(sample[row[0]]) : sample[row[0]]; });
  return rows;
}

function seed() {
  S = {
    form: [Object.values(FORM_COLUMNS)],
    entries: [],
    staff: seedStaff(),
    settings: seedSettings(),
    log: [LOG_HEADER.slice()],
    last: {},
    feed: [], // { kind: 'slack'|'chatwork'|'mail', ... }
    trigger: true,
    props: {},
    sampleIndex: 0,
    lastResult: null,
  };
  const responses = toObjects(parseCsv(RESPONSES_CSV));
  const lastDay = dateKeyOf(SAMPLE_NOW + DELTA);
  const origNo = {}; // 見本の受付番号（ずらす前） → 受付
  const seqByDay = {};
  responses.forEach((raw) => {
    const t0 = toEpoch(raw['タイムスタンプ']);
    const t = t0 + DELTA;
    const named = Object.assign({}, raw, { 'タイムスタンプ': fmtStamp(t) });
    S.form.push(Object.values(FORM_COLUMNS).map((k) => named[k]));
    const { entry } = route(named, t, { feed: dateKeyOf(t) === lastDay, seed: true });
    const day = dateKeyOf(t0).replace(/-/g, '');
    seqByDay[day] = (seqByDay[day] || 0) + 1;
    origNo['F-' + day + '-' + String(seqByDay[day]).padStart(4, '0')] = entry;
  });
  // 見本の「12/3 10:00 時点の状態」（対応中・完了と、その日時）を当てる
  toObjects(parseCsv(SNAPSHOT_CSV)).forEach((s) => {
    const e = origNo[s['受付番号']];
    if (!e || e.status === '重複') return;
    e.status = s['状態'];
    e.startedAt = s['対応開始'] ? toEpoch(s['対応開始']) + DELTA : null;
    e.doneAt = s['完了'] ? toEpoch(s['完了']) + DELTA : null;
  });
}

// ---------------------------------------------------------------------------
// Main.js / Notify.js / Sheets.js のまね
// ---------------------------------------------------------------------------
const loadSettings = () => resolveSettings(parseSettings(S.settings));
const loadStaff = () => parseStaff(S.staff);

function appendSendLog(item, at) {
  S.log.push([fmtCell(at || Date.now()), item.channel, item.receiptNo || '', item.result, item.attempts || 0, item.target || '', String(item.content || '')]);
  if (app && !item.seed) { newLogs++; app.setTabBadge(SHEET.LOG, newLogs); }
}
let newLogs = 0;

/** 送る（テストモードなら送らずに記録だけ）。失敗したら1回やり直す（Notify.js の deliver_。待ち時間はなし） */
function deliver(settings, item) {
  if (settings.testMode) {
    appendSendLog({ channel: item.channel, receiptNo: item.receiptNo, result: 'テスト（送信せず）', attempts: 0, target: item.target, content: item.content, seed: item.seed }, item.at);
    return 'test';
  }
  const r = withRetry(item.send, 1);
  appendSendLog({
    channel: item.channel, receiptNo: item.receiptNo, attempts: r.attempts, target: item.target,
    result: r.ok ? (r.attempts > 1 ? '成功（やり直しで）' : '成功') : '失敗: ' + r.error, content: item.content, seed: item.seed,
  }, item.at);
  return r.ok ? 'ok' : 'fail:' + r.error;
}
const needProp = (key) => () => { if (!S.props[key]) throw new Error('スクリプト プロパティ ' + key + ' がありません'); };

function notifyEntry(entry, settings, o) {
  const opts = { sheetUrl: SHEET_URL };
  channelsFor(entry.category, settings).forEach((ch) => {
    if (ch === 'slack') {
      const payload = buildSlackPayload(entry, opts);
      const res = deliver(settings, { channel: 'Slack', receiptNo: entry.receiptNo, target: 'Incoming Webhook', content: JSON.stringify(payload, null, 2), send: needProp(PROP.SLACK_WEBHOOK), at: o.at, seed: o.seed });
      if (o.feed) S.feed.push({ kind: 'slack', entry, payload, res, at: o.at || Date.now(), fresh: !o.seed });
    } else if (ch === 'chatwork') {
      const roomId = settings.chatworkRooms[entry.category];
      const req = buildChatworkRequest(roomId || '(ルームID未設定)', buildChatworkMessage(entry, opts));
      const res = deliver(settings, {
        channel: 'Chatwork', receiptNo: entry.receiptNo, target: 'room ' + (roomId || '未設定'), content: req.payload.body, at: o.at, seed: o.seed,
        send: () => { if (!roomId) throw new Error('設定シートに ChatworkルームID がありません'); needProp(PROP.CHATWORK_TOKEN)(); },
      });
      if (o.feed) S.feed.push({ kind: 'chatwork', entry, body: req.payload.body, roomId, res, at: o.at || Date.now(), fresh: !o.seed });
    }
  });
}
function sendAutoReply(entry, settings, o) {
  const mail = buildAutoReply(entry, settings);
  const res = deliver(settings, { channel: '自動返信', receiptNo: entry.receiptNo, target: mail.to, content: '件名: ' + mail.subject + '\n\n' + mail.body, send: () => {}, at: o.at, seed: o.seed });
  if (o.feed) S.feed.push({ kind: 'mail', sub: '自動返信', mail, from: settings.senderName, res, at: o.at || Date.now(), fresh: !o.seed });
}

/** Main.js の routeResponse_ と同じ流れ。回答1件を受付にして、通知と自動返信を出す */
function route(named, now, o) {
  const settings = loadSettings();
  const result = processResponse(named, { staff: loadStaff(), recent: S.entries, lastByCategory: S.last, settings, now });
  S.entries.push(result.entry);
  S.last = result.lastByCategory;
  const entry = result.entry;
  const at = o.seed ? entry.receivedAt + 4000 : Date.now();
  if (shouldNotify(entry)) notifyEntry(entry, settings, { feed: o.feed, seed: o.seed, at });
  if (settings.autoReply && shouldAutoReply(entry)) sendAutoReply(entry, settings, { feed: o.feed, seed: o.seed, at: at + 1500 });
  return { entry, settings };
}

// ---------------------------------------------------------------------------
// フォーム（左のペイン）
// ---------------------------------------------------------------------------
const KINDS = ['見積依頼', '資料請求', '採用について', 'お問い合わせ', 'その他'];
const SAMPLES = [
  { お名前: '森田 光', 会社名: '(株)ひばり運送', メールアドレス: 'ＭＯＲＩＴＡ＠ｅｘａｍｐｌｅ．ｃｏｍ', 電話番号: '０３－００００－００００', 'お問い合わせの種別': '見積依頼', 'お問い合わせ内容': '配車表づくりを自動化したいです。至急、概算のお見積りをお願いします。' },
  { お名前: '長谷川 葵', 会社名: '株式会社　はるかぜ書房', メールアドレス: 'hasegawa@example.com', 電話番号: '03-0000-0000', 'お問い合わせの種別': '資料請求', 'お問い合わせ内容': '導入事例の資料を送ってください。' },
  { お名前: '村上 拓', 会社名: 'むらかみ整骨院', メールアドレス: 'murakami@example.com', 電話番号: '03(0000)0000', 'お問い合わせの種別': 'お問い合わせ', 'お問い合わせ内容': '予約の受付をスプレッドシートで管理したいのですが、料金はどのくらいかかりますか。' },
  { お名前: '森田 光', 会社名: '㈱ひばり運送', メールアドレス: 'morita@example.com', 電話番号: '03-0000-0000', 'お問い合わせの種別': '見積依頼', 'お問い合わせ内容': '配車表づくりを自動化したいです。 至急、概算のお見積りをお願いします' },
  { お名前: '近藤 遥', 会社名: '', メールアドレス: 'kondo@example.com', 電話番号: '090-0000-0000', 'お問い合わせの種別': '採用について', 'お問い合わせ内容': 'エンジニア職のアルバイトの募集はありますか。週3日の勤務を希望しています。' },
  { お名前: '坂本 結', 会社名: '（有）さかもと商店', メールアドレス: 'sakamoto@example', 電話番号: '03-0000-0000', 'お問い合わせの種別': 'その他', 'お問い合わせ内容': '在庫の数を毎朝メールで知らせる仕組みはできますか。' },
  { お名前: '原田 誠', 会社名: 'ＨＡＲＡＤＡ工業　株式会社', メールアドレス: 'harada@example.com', 電話番号: '03-0000-0000', 'お問い合わせの種別': 'その他', 'お問い合わせ内容': 'インターンの受け入れはしていますか。' },
  { お名前: '野口 彩', 会社名: '野口デザイン事務所', メールアドレス: 'noguchi@example.com', 電話番号: '080-0000-0000', 'お問い合わせの種別': 'お問い合わせ', 'お問い合わせ内容': 'ホームページの問い合わせをチャットに通知したいです。今日中にお電話いただけますか。' },
];
const SAMPLE_HINT = ['全角のメール・電話と「(株)」', '資料請求', '選択肢は「お問い合わせ」だが本文に「料金」', '1件目とほぼ同じ内容（二重送信）', '採用について', 'メールの書き間違い', '本文に「インターン」', '本文に「今日中」'];

const formEl = h('form', { class: 'fr-form', novalidate: true });
const fields = {};
function field(label, key, { required, type, multiline } = {}) {
  const id = 'f-' + key;
  const input = multiline
    ? h('textarea', { id, name: key, rows: '4' })
    : h('input', { id, name: key, type: type || 'text', autocomplete: 'off' });
  const err = h('div', { class: 'fr-err', hidden: true }, 'これは必須の質問です');
  fields[key] = { input, err, required };
  return h('div', { class: 'fr-q' }, h('label', { for: id, class: 'fr-label' }, label, required ? h('span', { class: 'fr-req' }, ' *') : null), input, err);
}
const kindBox = h('div', { class: 'fr-radios', role: 'radiogroup', 'aria-labelledby': 'fr-kind-label' },
  ...KINDS.map((k) => h('label', { class: 'fr-radio' }, h('input', { type: 'radio', name: 'kind', value: k }), h('span', {}, k))));
const formResult = h('div', { class: 'fr-result', hidden: true });
const sampleBtn = h('button', { type: 'button', class: 'fr-sample', onclick: () => runSample() }, '▶ サンプルの回答を流す');
const sampleNote = h('div', { class: 'fr-sample-note' });
function syncSampleNote() {
  const i = S.sampleIndex % SAMPLES.length;
  sampleNote.textContent = '次のサンプル（' + (i + 1) + '/' + SAMPLES.length + '）: ' + SAMPLE_HINT[i];
}
formEl.append(
  h('div', { class: 'fr-card fr-head' },
    h('div', { class: 'fr-title' }, 'お問い合わせフォーム'),
    h('div', { class: 'fr-desc' }, 'ひまつくり工房（デモ）へのお問い合わせ・資料請求・見積依頼はこちらから。送信すると、右のシートに受付が1行増え、担当者に通知が届きます（デモなので、どこにも送られません）。'),
    h('div', { class: 'fr-reqnote' }, '* 必須の質問です')),
  h('div', { class: 'fr-card' }, field('お名前', 'お名前', { required: true })),
  h('div', { class: 'fr-card' }, field('会社名', '会社名')),
  h('div', { class: 'fr-card' }, field('メールアドレス', 'メールアドレス', { required: true })),
  h('div', { class: 'fr-card' }, field('電話番号', '電話番号', { type: 'tel' })),
  h('div', { class: 'fr-card' }, h('div', { class: 'fr-q' }, h('div', { class: 'fr-label', id: 'fr-kind-label' }, 'お問い合わせの種別'), kindBox)),
  h('div', { class: 'fr-card' }, field('お問い合わせ内容', 'お問い合わせ内容', { required: true, multiline: true })),
  h('div', { class: 'fr-actions' }, h('button', { type: 'submit', class: 'fr-submit' }, '送信'), h('button', { type: 'button', class: 'fr-clear', onclick: () => clearForm() }, 'フォームをクリア')),
);
const leftEl = h('div', { class: 'fr-left' },
  h('div', { class: 'fr-samplebar' }, sampleBtn, sampleNote),
  formResult, formEl,
  h('div', { class: 'fr-foot' }, 'フォーム風の画面（デモ）。本物は Google フォームの回答がシートに入り、フォーム送信トリガーで振り分けが動きます。'));

function fillForm(v) {
  ['お名前', '会社名', 'メールアドレス', '電話番号', 'お問い合わせ内容'].forEach((k) => { fields[k].input.value = v[k] || ''; });
  kindBox.querySelectorAll('input').forEach((r) => { r.checked = r.value === v['お問い合わせの種別']; });
}
function clearForm() {
  fillForm({});
  Object.values(fields).forEach((f) => { f.err.hidden = true; f.input.closest('.fr-card').classList.remove('bad'); });
}
function readForm() {
  const kind = (kindBox.querySelector('input:checked') || {}).value || '';
  return { お名前: fields['お名前'].input.value, 会社名: fields['会社名'].input.value, メールアドレス: fields['メールアドレス'].input.value, 電話番号: fields['電話番号'].input.value, 'お問い合わせの種別': kind, 'お問い合わせ内容': fields['お問い合わせ内容'].input.value };
}
function validateForm() {
  let ok = true;
  Object.values(fields).forEach((f) => {
    const bad = f.required && !f.input.value.trim();
    f.err.hidden = !bad;
    f.input.closest('.fr-card').classList.toggle('bad', bad);
    if (bad && ok) { f.input.focus(); ok = false; }
  });
  return ok;
}
formEl.addEventListener('submit', (e) => { e.preventDefault(); if (validateForm()) submitForm(readForm()); });

async function runSample() {
  if (app.isBusy() || submitting) return;
  const v = SAMPLES[S.sampleIndex % SAMPLES.length];
  S.sampleIndex++;
  formResult.hidden = true;
  formEl.hidden = false;
  clearForm();
  fillForm(v);
  formEl.classList.add('fr-filled');
  setTimeout(() => formEl.classList.remove('fr-filled'), 900);
  syncSampleNote();
  await latency(450, 650);
  submitForm(v);
}

let submitting = false;
async function submitForm(values) {
  if (submitting) return;
  submitting = true;
  const submitBtn = formEl.querySelector('.fr-submit');
  submitBtn.disabled = true;
  submitBtn.textContent = '送信しています…';
  try {
    await latency(200, 350); // フォームの送信
    const now = Date.now();
    const named = Object.assign({ 'タイムスタンプ': fmtStamp(now) }, values);
    S.form.push(Object.values(FORM_COLUMNS).map((k) => named[k] || ''));
    app.setTabBadge(SHEET.FORM, (formBadge += 1));
    let result = null;
    if (S.trigger) {
      result = await app.run(async () => { await latency(250, 450); return route(named, now, { feed: true }); });
    }
    showResult(result, named);
    app.refresh();
    renderFeed();
    if (result) {
      if (app.getSheetName() !== SHEET.LIST) app.setSheet(SHEET.LIST, { keepPane: true });
      const row = S.entries.indexOf(result.entry) + 1;
      app.flashRow(row);
    }
  } finally {
    submitting = false;
    submitBtn.disabled = false;
    submitBtn.textContent = '送信';
  }
}
let formBadge = 0;

function chip(text, cls) { return h('span', { class: 'fr-chip ' + (cls || '') }, text); }
function showResult(result, named) {
  formEl.hidden = true;
  formResult.hidden = false;
  formResult.innerHTML = '';
  const again = h('button', { type: 'button', class: 'fr-link', onclick: () => { formResult.hidden = true; formEl.hidden = false; clearForm(); } }, '別の回答を送信');
  const head = h('div', { class: 'fr-card fr-head' }, h('div', { class: 'fr-title' }, 'お問い合わせフォーム'), h('div', { class: 'fr-desc' }, '回答を記録しました。'), again);
  formResult.append(head);
  if (!result) {
    formResult.append(h('div', { class: 'fr-card fr-what' }, h('b', {}, '自動振り分けがオフです'),
      h('p', {}, '「' + SHEET.FORM + '」シートに回答が1行増えただけで、受付一覧・通知・自動返信は動きません。メニューの「受付 → フォームの自動振り分けをオンにする」でオンにできます。')));
    return;
  }
  const e = result.entry;
  const s = result.settings;
  const channels = shouldNotify(e) ? channelsFor(e.category, s) : [];
  const replied = s.autoReply && shouldAutoReply(e);
  const rows = [
    ['受付番号', h('b', { class: 'mono' }, e.receiptNo)],
    ['状態', chip(e.status, 'st-' + e.status)],
    ['種別', [chip(e.category), h('span', { class: 'fr-why' }, e.categoryReason)]],
    ['優先度', [chip(e.priority, 'pri-' + e.priority), e.priorityReason ? h('span', { class: 'fr-why' }, e.priorityReason) : null]],
    ['担当', [e.status === '重複' ? h('span', {}, (e.assignee || '未割当') + '（元の受付の担当）') : h('b', {}, e.assignee || '未割当'),
      e.skipped.length ? h('span', { class: 'fr-why' }, '休みで飛ばした: ' + e.skipped.join('・')) : null]],
    ['表記をそろえた', h('span', { class: 'fr-small' }, [e.company, e.email, e.phone].filter(Boolean).join(' / ') || '—')],
    ['通知', channels.length ? channels.map((c) => chip(c === 'slack' ? 'Slack風' : 'Chatwork風', 'ch')) : h('span', { class: 'fr-small' }, e.status === '重複' ? '重複なので通知しない' : '通知しない設定')],
    ['自動返信', h('span', { class: 'fr-small' }, replied ? e.email + ' に受付番号つきで返信' : !e.emailValid ? 'メールの形がおかしいので返さない' : e.status === '重複' ? '重複なので返さない' : '返さない設定')],
  ];
  if (e.notes) rows.push(['チェック', h('span', { class: 'fr-warn' }, e.notes)]);
  formResult.append(h('div', { class: 'fr-card fr-what' },
    h('div', { class: 'fr-what-title' }, 'この回答で起きたこと', s.testMode ? chip('テストモード', 'test') : chip('本番モード', 'ok')),
    h('dl', {}, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('div', { class: 'fr-what-actions' },
      channels.length || replied ? h('button', { type: 'button', class: 'sk-tbtn primary', onclick: () => app.openRight(channels[0] || 'mail') }, '通知・メールを見る') : null,
      h('button', { type: 'button', class: 'sk-tbtn', onclick: () => { app.setSheet(SHEET.LIST); app.select(S.entries.indexOf(e) + 1, 0, { scroll: true }); app.flashRow(S.entries.indexOf(e) + 1); } }, '受付一覧で見る'),
      h('button', { type: 'button', class: 'sk-tbtn', onclick: runSample }, '次のサンプルを流す'))));
}

// ---------------------------------------------------------------------------
// 通知（右のパネル）: Slack風・Chatwork風・メール。docs/mockups と同じ見た目
// ---------------------------------------------------------------------------
const EMOJI = {
  ':red_circle:': '<span class="dot" style="background:#e01e5a"></span>',
  ':large_yellow_circle:': '<span class="dot" style="background:#ecb22e"></span>',
  ':white_circle:': '<span class="dot" style="background:#fff;border:1px solid #bbb"></span>',
  ':warning:': '<span class="warn">!</span>',
};
/** Slack の mrkdwn の一部（*太字* > 引用 <@ID> :絵文字:）を HTML にする（scripts/render-mockups.js と同じ） */
function mrkdwn(text) {
  const slackNames = Object.fromEntries(loadStaff().filter((s) => s.slackId).map((s) => [s.slackId, s.name]));
  const lines = String(text).split('\n').map((line) => {
    const quote = line.startsWith('>');
    let x = line.replace(/^>/, '');
    x = x.replace(/<@([A-Z0-9]+)>/g, (_, id) => '<span class="mention">@' + esc(slackNames[id] || id) + '</span>')
      .replace(/<(https?:[^|>]+)\|([^>]+)>/g, (_, u, t) => '<a>' + t + '</a>')
      .replace(/\*([^*]+)\*/g, '<b>$1</b>')
      .replace(/:[a-z_]+:/g, (m) => EMOJI[m] || '');
    return quote ? '<div class="quote">' + x + '</div>' : x;
  });
  return lines.join('<br>').replace(/<br><div class="quote">/g, '<div class="quote">');
}
function renderBlocks(blocks, entry) {
  return blocks.map((b) => {
    if (b.type === 'header') return '<div class="b-header">' + esc(b.text.text) + '</div>';
    if (b.type === 'section' && b.fields) return '<div class="b-fields">' + b.fields.map((f) => '<div>' + mrkdwn(f.text) + '</div>').join('') + '</div>';
    if (b.type === 'section') return '<div class="b-section">' + mrkdwn(b.text.text) + '</div>';
    if (b.type === 'context') return '<div class="b-context">' + b.elements.map((e) => mrkdwn(e.text)).join(' ') + '</div>';
    if (b.type === 'actions') return '<div class="b-actions">' + b.elements.map((e) => '<button type="button" class="btn ' + (e.style || '') + '" data-open="' + esc(entry.receiptNo) + '">' + esc(e.text.text) + '</button>').join('') + '</div>';
    return '';
  }).join('');
}
/** Chatwork の記法（[To:ID] [info][title] [hr]）を HTML にする（scripts/render-mockups.js と同じ） */
function chatworkToHtml(body) {
  const cwNames = Object.fromEntries(loadStaff().filter((s) => s.chatworkId).map((s) => [s.chatworkId, s.name]));
  let x = esc(body);
  x = x.replace(/\[To:(\d+)\]([^\n]*)\n?/g, (_, id, name) => '<div class="to"><span class="to-chip">TO</span>' + esc(cwNames[id] || '') + (name ? ' ' + name.replace(esc(cwNames[id] || ''), '').trim() : '') + '</div>');
  x = x.replace(/\[info\]\[title\]([\s\S]*?)\[\/title\]([\s\S]*?)\[\/info\]/g, (_, title, inner) =>
    '<div class="info"><div class="info-title"><span class="i">i</span>' + title + '</div><div class="info-body">' + inner + '</div></div>');
  x = x.replace(/\[hr\]/g, '<hr>');
  x = x.replace(/(https?:\/\/[^\s<]+)/g, '<span class="link">$1</span>');
  return x.replace(/\n/g, '<br>').replace(/<hr><br>|<br><hr>/g, '<hr>');
}
function resTag(res) {
  if (res === 'test') return '<span class="sk-tag test">テストモード: 送らずに送信ログへ</span>';
  if (res === 'ok') return '<span class="sk-tag ok">本番: 送信（シミュレーション）</span>';
  return '<span class="sk-tag" style="background:#fce8e6;color:#a50e0e">失敗（1回やり直し）: ' + esc(String(res).replace(/^fail:/, '')) + '</span>';
}
const dayLabel = (t) => { const p = jst(t); return p.mo + '月' + p.d + '日（' + WEEK[new Date(t + JST).getUTCDay()] + '）'; };

const slackEl = h('div', { class: 'fr-slack' });
const cwEl = h('div', { class: 'fr-cw' });
const mailEl = h('div', {});
function renderFeed() {
  const items = (k) => S.feed.filter((f) => f.kind === k).slice().reverse();
  // Slack 風
  const sl = items('slack');
  let lastDay = '';
  slackEl.innerHTML = '<div class="top"><div class="channel"># お問い合わせ通知</div><span class="sk-label">Slack風の表示（実際の画面ではありません）</span></div>' +
    (sl.length ? sl.map((f) => {
      const d = dayLabel(f.at);
      const dayHtml = d !== lastDay ? '<div class="day">' + d + '</div>' : '';
      lastDay = d;
      return dayHtml + '<div class="msg' + (f.fresh ? ' fresh' : '') + '"><div class="avatar">受</div><div class="body"><div class="meta"><span class="name">フォーム振り分け</span><span class="app">アプリ</span><span class="time">' + hhmm(f.at) + '</span></div>' +
        '<div class="card">' + renderBlocks(f.payload.blocks, f.entry) + '</div>' + resTag(f.res) + '</div></div>';
    }).join('') : '<div class="sk-empty">まだ通知はありません。</div>');
  // Chatwork 風
  const cw = items('chatwork');
  cwEl.innerHTML = '<div class="top"><div class="room">お問い合わせ対応</div><span class="sk-label">Chatwork風の表示（実際の画面ではありません）</span></div>' +
    (cw.length ? cw.map((f) => {
      const p = jst(f.at);
      return '<div class="msg' + (f.fresh ? ' fresh' : '') + '"><div class="avatar">受</div><div class="body"><div class="meta"><span class="name">フォーム振り分け（ボット）</span><span class="time">' + p.y + '年' + p.mo + '月' + p.d + '日 ' + hhmm(f.at) + '</span></div>' +
        '<div class="text">' + chatworkToHtml(f.body) + '</div>' + resTag(f.res) + '</div></div>';
    }).join('') : '<div class="sk-empty">まだ通知はありません。</div>');
  // メール（自動返信・毎朝のまとめ）
  mailEl.innerHTML = '';
  mailEl.append(h('div', { class: 'sk-note-sim' }, 'デモなので、メールは実際には送りません。送り主への自動返信と、担当ごとの「未対応まとめ」をここに出します。'));
  const ml = items('mail');
  if (!ml.length) mailEl.append(h('div', { class: 'sk-empty' }, 'まだメールはありません。'));
  ml.forEach((f) => {
    const card = mailCard({
      tag: f.sub, tagCls: f.sub === '自動返信' ? 'ok' : '',
      subject: f.mail.subject, from: f.from + ' <noreply@example.com>', to: f.mail.to || '（宛先なし）', date: formatDateTime(f.at), body: f.mail.body,
    });
    card.insertAdjacentHTML('beforeend', '<div style="padding:0 12px 10px">' + resTag(f.res) + '</div>');
    mailEl.append(card);
  });
  if (app) {
    app.setBadge('slack', S.feed.filter((f) => f.kind === 'slack' && f.fresh).length);
    app.setBadge('chatwork', S.feed.filter((f) => f.kind === 'chatwork' && f.fresh).length);
    app.setBadge('mail', S.feed.filter((f) => f.kind === 'mail' && f.fresh).length);
  }
}
slackEl.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]');
  if (!b) return;
  const i = S.entries.findIndex((x) => x.receiptNo === b.dataset.open);
  app.toggleRight(false);
  app.setSheet(SHEET.LIST);
  if (i >= 0) { app.select(i + 1, 0, { scroll: true }); app.flashRow(i + 1); }
});

// ---------------------------------------------------------------------------
// メニュー
// ---------------------------------------------------------------------------
const toast = (msg) => app.toast(msg, '受付', { ms: 6000 });
async function setupSheets() { await app.run(() => latency()); await app.alert('はじめの設定', '必要なシートはそろっています。'); }
async function installTriggers() {
  const r = await app.run(async () => { await latency(); S.trigger = true; return true; });
  if (r) { syncTriggerUi(); toast('フォームが送られたら自動で振り分けます。毎朝 9時台に未対応のまとめを送ります。'); }
}
async function removeTriggers() {
  const was = S.trigger;
  const r = await app.run(async () => { await latency(); S.trigger = false; return true; });
  if (r) { syncTriggerUi(); toast(was ? '自動振り分けと毎朝のまとめをオフにしました。' : 'もともとオフです。'); }
}
async function replayLast() {
  if (S.form.length < 2) { await app.alert('受付', '「' + SHEET.FORM + '」シートに回答がありません。フォームから1件送ってください。'); return; }
  const header = S.form[0];
  const last = S.form[S.form.length - 1];
  const named = {};
  header.forEach((hd, i) => { named[hd] = last[i]; });
  const r = await app.run(async () => { await latency(250, 450); return route(named, Date.now(), { feed: true }); });
  if (!r) return;
  app.setSheet(SHEET.LIST);
  app.flashRow(S.entries.length);
  renderFeed();
  const e = r.entry;
  toast(e.receiptNo + ' を「' + e.category + '」として ' + (e.assignee || '未割当') + ' さんに割り振りました。' + (e.status === '重複' ? '（10分以内の同じ内容なので「重複」）' : ''));
}
async function sendDigestNow() {
  const r = await app.run(async () => {
    await latency(300, 500);
    const settings = loadSettings();
    const now = Date.now();
    const digests = buildDigests(S.entries, loadStaff(), now, Object.assign({ sheetUrl: SHEET_URL }, settings));
    digests.forEach((d) => {
      const res = deliver(settings, {
        channel: '毎朝のまとめ', receiptNo: d.items.length + '件', target: d.email || '(宛先なし)', content: '件名: ' + d.subject + '\n\n' + d.body,
        send: () => { if (!d.email) throw new Error(d.assignee + ' のメールアドレスがありません（担当シート・管理者メール）'); },
      });
      S.feed.push({ kind: 'mail', sub: '毎朝のまとめ', mail: { to: d.email, subject: d.subject, body: d.body }, from: settings.senderName, res, at: now, fresh: true });
    });
    return { n: digests.length, test: settings.testMode };
  });
  if (!r) return;
  renderFeed();
  app.refresh();
  toast(r.n + ' 人分のまとめを' + (r.test ? '「送信ログ」に書きました（テストモード）。' : '送りました。') + '右の「メール」に中身を出しています。');
  app.openRight('mail');
}
async function refreshFormatting() { await app.run(() => latency()); app.refresh(); toast('受付一覧の色分けを付け直しました。'); }
async function promptSecret(key, title, help) {
  const has = S.props[key] ? '（登録ずみ。入れ直すと上書きします）' : '（まだ登録されていません）';
  const v = await app.prompt(title, help + '\n' + has + '\n\n※ デモなので、入れた値は保存も送信もしません（本物はスクリプト プロパティに入れ、シートには書きません）。', '');
  if (v == null || !String(v).trim()) return;
  S.props[key] = true;
  toast(title + ' を登録しました。');
}

// ---------------------------------------------------------------------------
// シートの描き方
// ---------------------------------------------------------------------------
const hdr = (cells) => ({ cls: 'sk-hdr', cells });
const PRI_STYLE = { '高': 'color:#c62828;font-weight:800', '中': 'color:#9a6700;font-weight:700', '低': 'color:#5f6368' };

function renderList() {
  const settings = loadSettings();
  const now = Date.now();
  const rows = [hdr(LIST_HEADER)];
  const count = { '未対応': 0, '対応中': 0, '完了': 0, '重複': 0 };
  let late = 0;
  S.entries.forEach((e) => {
    count[e.status] = (count[e.status] || 0) + 1;
    const breached = isSlaBreached(e, now, settings.slaHours);
    if (breached) late++;
    const bg = breached ? SLA_COLOR : STATUS_COLORS[e.status] || '#fff';
    rows.push({
      cellStyle: 'background:' + bg + ';' + (breached ? 'color:#a50e0e;font-weight:700;' : ''),
      cells: [
        { text: e.receiptNo, style: 'font-family:Menlo,Consolas,monospace;font-size:12px' },
        { text: fmtCell(e.receivedAt), title: breached ? '受付から' + formatElapsed((now - e.receivedAt) / 3600000) + '（' + settings.slaHours + '時間を超えた未対応）' : '' },
        {
          text: e.status,
          edit: { type: 'select', options: STATUSES, value: e.status, chipStyle: breached ? 'background-color:#c62828;color:#fff' : 'background-color:rgba(0,0,0,.07)' },
          onEdit: (v) => {
            const next = applyStatusChange(e, v, Date.now());
            e.status = v;
            e.startedAt = next.startedAt;
            e.doneAt = next.doneAt;
            toast(e.receiptNo + ' を「' + v + '」にしました。' + (v === '対応中' ? '対応開始の日時を入れました。' : v === '完了' ? '完了の日時を入れました。' : v === '未対応' ? '対応開始・完了の日時を消しました。' : ''));
          },
        },
        { text: e.priority, cls: 'ctr', style: breached ? '' : PRI_STYLE[e.priority] || '' },
        { text: e.category },
        e.assignee ? { text: e.assignee } : { text: '未割当', style: 'color:#c62828', raw: '' },
        { text: e.company },
        { text: e.name },
        { text: e.email, style: e.emailValid ? '' : 'color:#c62828;text-decoration:underline wavy' },
        { text: e.phone },
        { text: e.message, title: e.message },
        { text: e.notes, style: e.notes ? 'color:#9a3412' : '', title: e.notes },
        { text: fmtCell(e.startedAt) },
        { text: fmtCell(e.doneAt) },
      ],
    });
  });
  const top = h('div', { class: 'fr-sum' },
    h('span', {}, '状態:'),
    chip('未対応 ' + count['未対応'] + '件', 'st-未対応'),
    late ? chip('うち ' + settings.slaHours + '時間超え ' + late + '件（赤）', 'late') : null,
    chip('対応中 ' + count['対応中'] + '件', 'st-対応中'),
    chip('完了 ' + count['完了'] + '件', 'st-完了'),
    chip('重複 ' + count['重複'] + '件', 'st-重複'),
    h('span', { class: 'fr-sum-hint' }, '「状態」のプルダウンを変えると、対応開始・完了の日時が自動で入ります'));
  return { cols: [128, 124, 96, 52, 70, 82, 170, 90, 190, 110, 320, 190, 112, 112], rows, frozen: 1, minRows: 34, top };
}

function renderForm() {
  const rows = [hdr(S.form[0])].concat(S.form.slice(1).map((r) => ({ cells: r.map((v) => ({ text: v, title: v })) })));
  return {
    cols: [140, 100, 170, 220, 150, 120, 380], rows, frozen: 1, minRows: 34,
    top: h('div', { style: { color: '#5f6368' } }, 'フォームの回答がそのまま入るシート（全角のメールや「(株)」も、送られたとおり）。整えた値は「受付一覧」に入ります。'),
  };
}

function renderStaff() {
  const v = S.staff;
  const staff = loadStaff();
  const now = Date.now();
  const rows = [hdr(v[0].concat(['（デモ表示）いま受けられるか']))];
  for (let r = 1; r < v.length; r++) {
    const set = (c) => (val) => { S.staff[r][c] = val == null ? '' : String(val); };
    const st = staff.find((s) => s.name === v[r][0]);
    let avail = '';
    if (st) {
      const reason = !st.active ? '状態が「休み」' : st.offWeekdays.indexOf(new Date(now + JST).getUTCDay()) >= 0 ? '休みの曜日' : st.offDates.indexOf(dateKeyOf(now)) >= 0 ? '休みの日' : '';
      avail = isAvailable(st, now) ? { text: '○ 受けられる', style: 'color:#137333;font-weight:700' } : { text: '× ' + reason, style: 'color:#c5221f;font-weight:700' };
    }
    rows.push({
      style: st && !st.active ? 'background:#f1f3f4' : '',
      cells: [
        { text: v[r][0], style: 'font-weight:600' },
        { text: v[r][1] },
        { text: v[r][2], edit: { type: 'text', value: v[r][2] }, onEdit: set(2) },
        { text: v[r][3], edit: { type: 'select', options: ['有効', '休み'], value: v[r][3], chipStyle: v[r][3] === '休み' ? 'background-color:#fce8e6;color:#a50e0e' : 'background-color:#e6f4ea;color:#137333' }, onEdit: set(3) },
        { text: v[r][4], edit: { type: 'text', value: v[r][4] }, onEdit: set(4) },
        { text: v[r][5], edit: { type: 'text', value: v[r][5] }, onEdit: set(5) },
        { text: v[r][6], cls: 'muted' },
        { text: v[r][7], cls: 'muted' },
        avail,
      ],
    });
  }
  const cats = ['見積', '資料請求', '採用', 'その他'];
  const top = h('div', { class: 'fr-stafftop' },
    h('div', {}, '「状態」を休みにする・「休みの曜日」（例: 水、土・日）や「休みの日」（例: ' + dateKeyOf(now).replace(/-/g, '/') + '）を入れると、次の受付からその人を飛ばします。'),
    h('div', { class: 'fr-rr' }, h('span', {}, '前回の担当（順番の続き）:'), ...cats.map((c) => {
      const who = cats.length && S.last[c];
      const can = staff.filter((s) => handlesCategory(s, c)).length;
      return chip(c + ': ' + (who || '—') + (can ? '' : '（担当なし）'));
    })));
  return { cols: [90, 170, 130, 80, 90, 100, 120, 160, 170], rows, frozen: 1, minRows: 24, top };
}

function renderSettings() {
  const v = S.settings;
  const resolved = loadSettings();
  const rows = [hdr(v[0])];
  const SELECTS = { '送信モード': ['テスト', '本番'], '割り振り方式': ['順番', '件数が少ない人'], '自動返信': ['する', 'しない'] };
  for (let r = 1; r < v.length; r++) {
    const key = v[r][0];
    const set = (val) => { S.settings[r][1] = val; syncModeSwitch(); };
    let cell;
    const opts = SELECTS[key] || (/^通知先:/.test(key) ? ['Slack', 'Chatwork', '両方', 'なし'] : null);
    if (opts) cell = { text: v[r][1], edit: { type: 'select', options: opts, value: v[r][1] }, onEdit: set };
    else cell = { text: v[r][1], cls: /^自動返信:/.test(key) ? 'wrap' : '', edit: { type: typeof v[r][1] === 'number' ? 'number' : 'text', value: v[r][1], multiline: /^自動返信:/.test(key) }, onEdit: set };
    rows.push({ cells: [{ text: key, style: 'font-weight:600' }, cell, { text: v[r][2], cls: 'muted', title: v[r][2] }] });
  }
  return {
    cols: [170, 380, 440], rows, frozen: 1, minRows: 24,
    top: h('div', {}, resolved.errors.length ? h('span', { style: { color: '#c5221f', fontWeight: '700' } }, resolved.errors.join(' / '))
      : h('span', { style: { color: '#5f6368' } }, '種別ごとの通知先・割り振り方式・重複の分数・対応期限・自動返信の文面を変えられます（次の受付から効きます）。')),
  };
}

function renderLog() {
  const v = S.log;
  const rows = [hdr(v[0])];
  for (let r = v.length - 1; r >= 1; r--) {
    const row = v[r];
    const failed = /^失敗/.test(row[3]);
    rows.push({
      style: failed ? 'background:#fce8e6' : '',
      cells: row.map((val, c) => {
        if (c === 6) return { text: String(val).replace(/\s+/g, ' ').slice(0, 120), cls: 'link', title: 'クリックで中身を表示', raw: String(val).slice(0, 200), onClick: () => app.modal({ title: row[1] + '（' + row[2] + '）の中身', body: h('pre', { class: 'fr-pre' }, val), buttons: [{ label: '閉じる', primary: true }] }) };
        if (c === 3) return { text: val, style: failed ? 'color:#c5221f;font-weight:700' : '' };
        if (c === 4) return { text: val, cls: 'num' };
        return { text: val };
      }),
    });
  }
  return {
    cols: [120, 90, 128, 150, 60, 190, 520], rows, frozen: 1, minRows: 24,
    top: h('div', { style: { color: '#5f6368' } }, '新しい順（本物は下に足していく）。テストモードでは、送るはずだった中身（Slack の JSON・Chatwork の本文・メール）をここに書くだけです。中身の列をクリックすると全文を見られます。'),
  };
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
  toast(modeInput.checked
    ? '本番モード: Slack・Chatwork・メールに送ります（デモなので実際には送りません）。Webhook URL・API トークンを登録していないと、本物と同じく「失敗」になります。'
    : 'テストモード: どこにも送らず、送るはずだった中身を送信ログに書きます。');
});
function syncModeSwitch() {
  const mode = S.settings.find((x) => x[0] === '送信モード')[1];
  modeInput.checked = mode === '本番';
  modeLabel.textContent = '送信モード: ' + (mode === '本番' ? '本番' : 'テスト');
}
const triggerChip = h('span', { class: 'sk-tbtn', style: { cursor: 'default' } });
function syncTriggerUi() {
  triggerChip.innerHTML = '';
  triggerChip.append(h('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: S.trigger ? '#1e8e3e' : '#9aa0a6' } }),
    S.trigger ? '自動振り分け: オン' : '自動振り分け: オフ');
}

// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
let app = null;
seed();
syncSampleNote();
app = createApp({
  repo: 'gas-form-router',
  docTitle: 'お問い合わせ受付（デモ）',
  menus: [{
    label: '受付',
    items: [
      { label: 'はじめの設定（シートを作る）', run: setupSheets },
      '-',
      { label: 'フォームの自動振り分けをオンにする', run: installTriggers },
      { label: '自動振り分け・毎朝のまとめをオフにする', run: removeTriggers },
      '-',
      { label: '最後の回答をもう一度振り分ける（試し）', run: replayLast },
      { label: '未対応のまとめを今すぐ送る', run: sendDigestNow },
      { label: '受付一覧の色分けを付け直す', run: refreshFormatting },
      '-',
      { label: 'Slack の Webhook URL を登録…', run: () => promptSecret(PROP.SLACK_WEBHOOK, 'Slack の Incoming Webhook URL', 'https://hooks.slack.com/services/… の形の URL を貼ってください。') },
      { label: 'Chatwork の API トークンを登録…', run: () => promptSecret(PROP.CHATWORK_TOKEN, 'Chatwork の API トークン', 'Chatwork の「サービス連携 → API トークン」で出る文字列を貼ってください。') },
    ],
  }],
  sheets: [
    { name: SHEET.LIST, render: renderList },
    { name: SHEET.FORM, render: renderForm },
    { name: SHEET.STAFF, render: renderStaff },
    { name: SHEET.SETTINGS, render: renderSettings },
    { name: SHEET.LOG, render: renderLog },
  ],
  onSheetChange: (name) => {
    if (!app) return;
    if (name === SHEET.LOG) { newLogs = 0; app.setTabBadge(SHEET.LOG, 0); }
    if (name === SHEET.FORM) { formBadge = 0; app.setTabBadge(SHEET.FORM, 0); }
  },
  left: { label: 'お問い合わせフォーム', el: leftEl, dockMin: 900 },
  toolbar: [
    modeSwitch, h('span', { class: 'sk-tsep' }), triggerChip,
    h('button', { type: 'button', class: 'sk-tbtn', onclick: sendDigestNow, title: '本物では毎朝 9時台に自動で動く処理を、いま動かします' }, '▶ 毎朝9時のまとめを試す'),
  ],
  right: {
    toggleLabel: '通知・メール',
    dockMin: 1560,
    startCollapsed: false,
    tabs: [{ id: 'slack', label: 'Slack風', el: slackEl }, { id: 'chatwork', label: 'Chatwork風', el: cwEl }, { id: 'mail', label: 'メール', el: mailEl }],
  },
});
syncModeSwitch();
syncTriggerUi();
renderFeed();
// 24時間を過ぎた未対応を赤くするため、1分ごとに描き直す（本物は NOW() を1時間ごとに計算し直す）
setInterval(() => { if (!app.isBusy() && !document.querySelector('.sk-editing')) app.refresh(); }, 60000);
