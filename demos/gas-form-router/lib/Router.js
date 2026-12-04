/**
 * 振り分けロジック（GAS の API に依存しない純粋な関数だけを置くファイル）
 *
 * - SpreadsheetApp / UrlFetchApp などの GAS の API は使わない。入力は配列・オブジェクト、出力も同じ
 * - 日時はすべて「ミリ秒の数値（epoch）」で扱い、表示のときだけ日本時間（+9時間）に直す
 * - GAS ではすべてのファイルが同じグローバル空間で読まれるので、そのまま関数として呼べる
 * - Node（テスト・シミュレーション）では末尾の module.exports から読み込む
 */

/** フォームの回答シートの列名（1行目の見出し = フォームの質問文） */
var FORM_COLUMNS = {
  timestamp: 'タイムスタンプ',
  name: 'お名前',
  company: '会社名',
  email: 'メールアドレス',
  phone: '電話番号',
  kind: 'お問い合わせの種別',
  message: 'お問い合わせ内容',
};

/** 振り分け先の種別 */
var CATEGORIES = ['見積', '資料請求', '採用', 'その他'];

/** 受付一覧の状態 */
var STATUSES = ['未対応', '対応中', '完了', '重複'];

/** フォームの「種別」の選択肢 → 種別。ここにない選択肢（お問い合わせ・その他）は本文のキーワードで決める */
var KIND_TO_CATEGORY = {
  '見積依頼': '見積',
  'お見積り': '見積',
  '資料請求': '資料請求',
  '採用について': '採用',
};

/** 本文のキーワード → 種別（上から順に見る） */
var CATEGORY_KEYWORDS = [
  { category: '採用', words: ['採用', '求人', '応募', '面接', 'アルバイト', 'インターン'] },
  { category: '見積', words: ['見積', '費用', '料金', '価格', '予算', 'いくら'] },
  { category: '資料請求', words: ['資料', 'パンフレット', 'カタログ', '事例集'] },
];

/** 優先度「高」にするキーワード */
var URGENT_WORDS = ['大至急', '至急', '今日中', '本日中', '急ぎ', '明日まで', '明日中'];

var WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];
var JST_OFFSET_MS = 9 * 3600000;
var HOUR_MS = 3600000;

// ---------------------------------------------------------------------------
// 日時
// ---------------------------------------------------------------------------

function pad_(n, width) {
  var s = String(n);
  while (s.length < (width || 2)) s = '0' + s;
  return s;
}

/**
 * 日時を epoch ミリ秒にする。読めないときは null。
 * 受け付ける形: Date / 数値 / '2026/12/03 9:05:12' / '2026-12-03 09:05' / '2026-12-03T09:05'（日本時間として読む）
 */
function toEpoch(value) {
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'number') return isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  var m = value.trim().match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return t - JST_OFFSET_MS;
}

/** 日本時間の年月日など */
function jstParts_(epoch) {
  var d = new Date(epoch + JST_OFFSET_MS);
  return {
    y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(),
    h: d.getUTCHours(), mi: d.getUTCMinutes(), dow: d.getUTCDay(),
  };
}

/** epoch → '2026-12-03'（日本時間の日付） */
function dateKeyOf(epoch) {
  var p = jstParts_(epoch);
  return p.y + '-' + pad_(p.mo) + '-' + pad_(p.d);
}

/** epoch → 曜日（0=日 … 6=土、日本時間） */
function weekdayOf(epoch) {
  return jstParts_(epoch).dow;
}

/** epoch → '2026/12/03（木） 09:05' */
function formatDateTime(epoch) {
  var p = jstParts_(epoch);
  return p.y + '/' + pad_(p.mo) + '/' + pad_(p.d) + '（' + WEEKDAY_LABELS[p.dow] + '） ' + pad_(p.h) + ':' + pad_(p.mi);
}

/** 経過時間の表示。26.5 → '1日2時間'、3.2 → '3時間'、0.4 → '24分' */
function formatElapsed(hours) {
  if (hours < 1) return Math.max(0, Math.floor(hours * 60)) + '分';
  var h = Math.floor(hours);
  if (h < 24) return h + '時間';
  return Math.floor(h / 24) + '日' + (h % 24 ? (h % 24) + '時間' : '');
}

// ---------------------------------------------------------------------------
// 正規化（表記ゆれをそろえる）
// ---------------------------------------------------------------------------

/** 全角の英数字・記号・空白を半角にする（ＡＢＣ１２３＠ → ABC123@） */
function toHalfWidth(s) {
  return String(s == null ? '' : s)
    .replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/　/g, ' ');
}

/** 前後の空白を取り、続く空白を1つにする（改行は残す） */
function cleanText(s) {
  return String(s == null ? '' : s)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(function (line) { return line.replace(/[ \t　]+/g, ' ').trim(); })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** メールアドレス: 半角・小文字・空白なし */
function normalizeEmail(s) {
  return toHalfWidth(s).replace(/\s+/g, '').toLowerCase();
}

/** 電話番号: 半角にして、いろいろなハイフン・括弧をそろえる。数字とハイフン以外は消す */
function normalizePhone(s) {
  return toHalfWidth(s)
    .replace(/[ー−‐―–—‑]/g, '-')
    .replace(/[()]/g, '-')
    .replace(/[^\d-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
}

/** 会社名の略し方 → 正式な書き方 */
var COMPANY_ABBREVIATIONS = [
  { re: /[(（]\s*株\s*[)）]|㈱/g, full: '株式会社' },
  { re: /[(（]\s*有\s*[)）]|㈲/g, full: '有限会社' },
  { re: /[(（]\s*同\s*[)）]/g, full: '合同会社' },
];

/**
 * 会社名: 「(株)」「㈱」「（株）」を「株式会社」にそろえ、「株式会社 ○○」の間の空白を取る。
 * 英数字は半角にする（ＡＢＣ商事 → ABC商事）
 */
function normalizeCompany(s) {
  var t = cleanText(toHalfWidth(s));
  COMPANY_ABBREVIATIONS.forEach(function (a) { t = t.replace(a.re, a.full); });
  return t
    .replace(/(株式会社|有限会社|合同会社)\s+/g, '$1')
    .replace(/\s+(株式会社|有限会社|合同会社)/g, '$1')
    .trim();
}

/** メールアドレスの形として正しいか（ゆるめ。@ の前後があり、ドメインに . がある） */
function isValidEmail(s) {
  return /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+$/.test(String(s || '')) &&
    !/\.\./.test(String(s)) && !/^\./.test(String(s));
}

/**
 * フォームの1回答（見出し → 値のオブジェクト）を、そろえた形にする。
 * GAS の onFormSubmit の e.namedValues（値が配列）もそのまま渡せる。
 */
function normalizeResponse(raw, columns) {
  var cols = columns || FORM_COLUMNS;
  var get = function (key) {
    var v = raw[cols[key]];
    if (Array.isArray(v)) v = v.join(', ');
    return v == null ? '' : v;
  };
  var email = normalizeEmail(get('email'));
  return {
    receivedAt: toEpoch(get('timestamp')),
    name: cleanText(get('name')),
    company: normalizeCompany(get('company')),
    email: email,
    phone: normalizePhone(get('phone')),
    kind: cleanText(get('kind')),
    message: cleanText(get('message')),
    emailValid: isValidEmail(email),
  };
}

// ---------------------------------------------------------------------------
// 重複・種別・優先度
// ---------------------------------------------------------------------------

/** 重複の判定に使う「内容」: 空白と句読点を取り、全角を半角にしたもの */
function contentKey(message) {
  return toHalfWidth(message).replace(/[\s、。，．,.!！?？]/g, '').toLowerCase();
}

/**
 * 同じメールアドレス・同じ内容の回答が windowMinutes 分以内にあれば、その回答を返す（なければ null）。
 * recent: これまでの受付（{ receiptNo, receivedAt, email, message }）
 */
function findDuplicate(record, recent, windowMinutes) {
  var windowMs = (windowMinutes == null ? 10 : windowMinutes) * 60000;
  var key = contentKey(record.message);
  if (!record.email) return null;
  for (var i = recent.length - 1; i >= 0; i--) {
    var r = recent[i];
    if (r.email !== record.email) continue;
    if (contentKey(r.message) !== key) continue;
    var diff = record.receivedAt - r.receivedAt;
    if (diff >= 0 && diff <= windowMs) return r;
  }
  return null;
}

function includesAny_(text, words) {
  for (var i = 0; i < words.length; i++) {
    if (text.indexOf(words[i]) !== -1) return words[i];
  }
  return null;
}

/**
 * 種別を決める。フォームの選択肢で決まればそれ、決まらなければ本文のキーワード、どれでもなければ「その他」。
 * 戻り値: { category, reason }
 */
function categorize(record) {
  var byKind = KIND_TO_CATEGORY[record.kind];
  if (byKind) return { category: byKind, reason: '選択肢「' + record.kind + '」' };
  var text = toHalfWidth(record.message);
  for (var i = 0; i < CATEGORY_KEYWORDS.length; i++) {
    var hit = includesAny_(text, CATEGORY_KEYWORDS[i].words);
    if (hit) return { category: CATEGORY_KEYWORDS[i].category, reason: 'キーワード「' + hit + '」' };
  }
  return { category: 'その他', reason: 'キーワードなし' };
}

/**
 * 優先度: 至急・今日中などがあれば「高」、見積は「中」、それ以外は「低」。
 * 戻り値: { priority, reason }
 */
function decidePriority(record, category) {
  var hit = includesAny_(record.message, URGENT_WORDS);
  if (hit) return { priority: '高', reason: 'キーワード「' + hit + '」' };
  if (category === '見積') return { priority: '中', reason: '見積依頼' };
  return { priority: '低', reason: '' };
}

// ---------------------------------------------------------------------------
// 担当の割り振り
// ---------------------------------------------------------------------------

/** 担当シートの列名 */
var STAFF_COLUMNS = {
  name: '名前',
  email: 'メール',
  categories: '担当する種別',
  status: '状態',
  offWeekdays: '休みの曜日',
  offDates: '休みの日',
  slackId: 'SlackメンバーID',
  chatworkId: 'ChatworkアカウントID',
};

function splitList_(s) {
  return toHalfWidth(s).split(/[,、・\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
}

/**
 * 担当シートの値（1行目が見出し）を読む。
 * 戻り値: [{ name, email, categories: ['見積', …] | ['すべて'], active, offWeekdays: [3], offDates: ['2026-12-03'], slackId, chatworkId }]
 */
function parseStaff(values) {
  if (!values || values.length < 1) return [];
  var header = values[0].map(function (h) { return cleanText(h); });
  var idx = {};
  Object.keys(STAFF_COLUMNS).forEach(function (k) { idx[k] = header.indexOf(STAFF_COLUMNS[k]); });
  var cell = function (row, k) { return idx[k] === -1 ? '' : String(row[idx[k]] == null ? '' : row[idx[k]]); };
  var list = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    var name = cleanText(cell(row, 'name'));
    if (!name) continue;
    list.push({
      name: name,
      email: normalizeEmail(cell(row, 'email')),
      categories: splitList_(cell(row, 'categories')),
      active: cleanText(cell(row, 'status')) !== '休み',
      offWeekdays: splitList_(cell(row, 'offWeekdays'))
        .map(function (w) { return WEEKDAY_LABELS.indexOf(w.replace(/曜日?$/, '')); })
        .filter(function (n) { return n >= 0; }),
      offDates: splitList_(cell(row, 'offDates'))
        .map(function (d) { var t = toEpoch(d); return t == null ? null : dateKeyOf(t); })
        .filter(Boolean),
      slackId: cleanText(cell(row, 'slackId')),
      chatworkId: cleanText(cell(row, 'chatworkId')),
    });
  }
  return list;
}

/** その種別を受け持つ人か */
function handlesCategory(staff, category) {
  return staff.categories.indexOf('すべて') !== -1 || staff.categories.indexOf(category) !== -1;
}

/** その時刻に対応できるか（状態が「休み」でなく、休みの曜日・休みの日でない） */
function isAvailable(staff, epoch) {
  if (!staff.active) return false;
  if (staff.offWeekdays.indexOf(weekdayOf(epoch)) !== -1) return false;
  if (staff.offDates.indexOf(dateKeyOf(epoch)) !== -1) return false;
  return true;
}

/**
 * 順番（ラウンドロビン）で割り振る。種別ごとに「前回の担当」の次の人から探し、休みの人は飛ばす。
 * lastByCategory: { 見積: '鈴木 健太', … }（前回の担当。GAS ではスクリプト プロパティに保存）
 * 戻り値: { assignee: 担当 | null, skipped: [休みで飛ばした人の名前] }
 */
function assignRoundRobin(category, staffList, lastByCategory, epoch) {
  var candidates = staffList.filter(function (s) { return handlesCategory(s, category); });
  if (!candidates.length) return { assignee: null, skipped: [] };
  var last = (lastByCategory || {})[category];
  var start = 0;
  for (var i = 0; i < candidates.length; i++) {
    if (candidates[i].name === last) { start = i + 1; break; }
  }
  var skipped = [];
  for (var k = 0; k < candidates.length; k++) {
    var c = candidates[(start + k) % candidates.length];
    if (isAvailable(c, epoch)) return { assignee: c, skipped: skipped };
    skipped.push(c.name);
  }
  return { assignee: null, skipped: skipped };
}

/**
 * 「最近の担当件数が少ない人」に割り振る。件数が同じなら担当シートの上の人。
 * recentCounts: { '佐藤 美咲': 3, … }（直近 N 日の担当件数）
 */
function assignLeastLoaded(category, staffList, recentCounts, epoch) {
  var best = null;
  var skipped = [];
  staffList.forEach(function (s) {
    if (!handlesCategory(s, category)) return;
    if (!isAvailable(s, epoch)) { skipped.push(s.name); return; }
    var n = (recentCounts || {})[s.name] || 0;
    if (!best || n < best.n) best = { staff: s, n: n };
  });
  return { assignee: best ? best.staff : null, skipped: skipped };
}

/** 直近 days 日の担当件数を数える（重複は数えない） */
function countRecentAssignments(entries, now, days) {
  var from = now - (days == null ? 7 : days) * 24 * HOUR_MS;
  var counts = {};
  entries.forEach(function (e) {
    if (!e.assignee || e.status === '重複' || e.receivedAt < from || e.receivedAt > now) return;
    counts[e.assignee] = (counts[e.assignee] || 0) + 1;
  });
  return counts;
}

// ---------------------------------------------------------------------------
// 受付番号
// ---------------------------------------------------------------------------

/** 'F-20261203-0001' */
function formatReceiptNo(epoch, seq) {
  return 'F-' + dateKeyOf(epoch).replace(/-/g, '') + '-' + pad_(seq, 4);
}

/** その日の次の受付番号。existing はこれまでの受付番号の一覧（日付が違うものは無視） */
function nextReceiptNo(existing, epoch) {
  var prefix = 'F-' + dateKeyOf(epoch).replace(/-/g, '') + '-';
  var max = 0;
  (existing || []).forEach(function (no) {
    var s = String(no || '');
    if (s.indexOf(prefix) !== 0) return;
    var n = parseInt(s.slice(prefix.length), 10);
    if (n > max) max = n;
  });
  return formatReceiptNo(epoch, max + 1);
}

// ---------------------------------------------------------------------------
// 1件の回答をまとめて処理する
// ---------------------------------------------------------------------------

/**
 * 回答1件を「受付」にする。GAS でも Node のシミュレーションでも同じ関数を使う。
 * ctx: { staff, recent: これまでの受付, lastByCategory, settings, now }
 * 戻り値: { entry: 受付一覧の1行の中身, lastByCategory: 更新後の順番の状態 }
 */
function processResponse(raw, ctx) {
  var settings = ctx.settings || resolveSettings({});
  var rec = normalizeResponse(raw, ctx.columns);
  if (rec.receivedAt == null) rec.receivedAt = ctx.now;
  var recent = ctx.recent || [];
  var receiptNo = nextReceiptNo(recent.map(function (r) { return r.receiptNo; }), rec.receivedAt);
  var dup = findDuplicate(rec, recent, settings.duplicateMinutes);
  var cat = categorize(rec);
  var pri = decidePriority(rec, cat.category);
  var lastByCategory = Object.assign({}, ctx.lastByCategory || {});

  var assigned;
  if (dup) {
    assigned = { assignee: null, skipped: [] };
  } else if (settings.strategy === '件数が少ない人') {
    assigned = assignLeastLoaded(cat.category, ctx.staff, countRecentAssignments(recent, rec.receivedAt, settings.loadDays), rec.receivedAt);
  } else {
    assigned = assignRoundRobin(cat.category, ctx.staff, lastByCategory, rec.receivedAt);
  }
  if (assigned.assignee) lastByCategory[cat.category] = assigned.assignee.name;

  var notes = [];
  if (dup) notes.push('重複（' + dup.receiptNo + '）');
  if (!rec.emailValid) notes.push('メール形式エラー');
  if (!dup && !assigned.assignee) notes.push('担当者なし');

  var entry = Object.assign({}, rec, {
    receiptNo: receiptNo,
    category: cat.category,
    categoryReason: cat.reason,
    priority: pri.priority,
    priorityReason: pri.reason,
    status: dup ? '重複' : '未対応',
    assignee: dup ? dup.assignee : (assigned.assignee ? assigned.assignee.name : ''),
    assigneeStaff: dup ? null : assigned.assignee,
    skipped: assigned.skipped,
    duplicateOf: dup ? dup.receiptNo : '',
    notes: notes.join(' / '),
    startedAt: null,
    doneAt: null,
  });
  return { entry: entry, lastByCategory: lastByCategory };
}

/** この受付で、通知・自動返信をするか */
function shouldNotify(entry) {
  return entry.status !== '重複';
}

function shouldAutoReply(entry) {
  return entry.status !== '重複' && entry.emailValid;
}

// ---------------------------------------------------------------------------
// 通知（Slack・Chatwork）の中身を作る
// ---------------------------------------------------------------------------

/** 長い本文を1行の要約にする */
function summarize(text, max) {
  var limit = max || 60;
  var s = cleanText(text).replace(/\n+/g, ' ');
  return s.length > limit ? s.slice(0, limit - 1) + '…' : s;
}

var PRIORITY_MARK = { '高': ':red_circle: 高', '中': ':large_yellow_circle: 中', '低': ':white_circle: 低' };

/** Slack の文字で特別な意味を持つ & < > を逃がす */
function escapeSlack_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Slack の Incoming Webhook に送る JSON（Block Kit）。
 * opts: { sheetUrl }
 */
function buildSlackPayload(entry, opts) {
  var o = opts || {};
  var staff = entry.assigneeStaff;
  var who = staff && staff.slackId ? '<@' + staff.slackId + '>' : escapeSlack_(entry.assignee || '未割当');
  var title = '【' + entry.category + '】新しい受付 ' + entry.receiptNo;
  var blocks = [
    { type: 'header', text: { type: 'plain_text', text: title, emoji: true } },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: '*種別*\n' + entry.category },
        { type: 'mrkdwn', text: '*優先度*\n' + (PRIORITY_MARK[entry.priority] || entry.priority) },
        { type: 'mrkdwn', text: '*担当*\n' + who },
        { type: 'mrkdwn', text: '*受付日時*\n' + formatDateTime(entry.receivedAt) },
        { type: 'mrkdwn', text: '*会社名・お名前*\n' + escapeSlack_((entry.company ? entry.company + ' ' : '') + entry.name + ' 様') },
        { type: 'mrkdwn', text: '*連絡先*\n' + escapeSlack_(entry.email) + (entry.phone ? '\n' + entry.phone : '') },
      ],
    },
    { type: 'section', text: { type: 'mrkdwn', text: '*要約*\n>' + escapeSlack_(summarize(entry.message, 80)) } },
  ];
  if (entry.notes) {
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: ':warning: ' + escapeSlack_(entry.notes) }] });
  }
  if (o.sheetUrl) {
    blocks.push({
      type: 'actions',
      elements: [{
        type: 'button',
        text: { type: 'plain_text', text: '受付一覧を開く', emoji: true },
        url: o.sheetUrl,
        style: entry.priority === '高' ? 'danger' : 'primary',
      }],
    });
  }
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: '種別の決め方: ' + entry.categoryReason + (entry.priorityReason ? ' ／ 優先度の決め方: ' + entry.priorityReason : '') }] });
  return {
    text: title + ' ' + entry.priority + ' / 担当: ' + (entry.assignee || '未割当'), // 通知のポップアップに出る文
    blocks: blocks,
  };
}

/**
 * Chatwork のメッセージ（API の body に入れる文字列）。
 * opts: { sheetUrl }
 * 戻り値: { body }
 */
function buildChatworkMessage(entry, opts) {
  var o = opts || {};
  var staff = entry.assigneeStaff;
  var to = staff && staff.chatworkId ? '[To:' + staff.chatworkId + ']' + staff.name + 'さん\n' : '';
  var lines = [
    '種別: ' + entry.category,
    '優先度: ' + entry.priority + (entry.priority === '高' ? '（' + entry.priorityReason + '）' : ''),
    '担当: ' + (entry.assignee || '未割当'),
    '受付日時: ' + formatDateTime(entry.receivedAt),
    'お客さま: ' + (entry.company ? entry.company + ' ' : '') + entry.name + ' 様',
    '連絡先: ' + entry.email + (entry.phone ? ' / ' + entry.phone : ''),
    '[hr]要約: ' + summarize(entry.message, 80),
  ];
  if (entry.notes) lines.push('注意: ' + entry.notes);
  if (o.sheetUrl) lines.push('受付一覧: ' + o.sheetUrl);
  var body = to + '[info][title]【' + entry.category + '】新しい受付 ' + entry.receiptNo + '[/title]' + lines.join('\n') + '[/info]';
  return { body: body };
}

/** Chatwork API に送るリクエスト（トークンはここでは扱わない。送る側でヘッダーに入れる） */
function buildChatworkRequest(roomId, message) {
  return {
    url: 'https://api.chatwork.com/v2/rooms/' + encodeURIComponent(String(roomId)) + '/messages',
    method: 'post',
    payload: { body: message.body },
  };
}

/** 種別ごとの通知先。設定の値（'Slack' 'Chatwork' '両方' 'なし'）→ ['slack', 'chatwork'] */
function channelsFor(category, settings) {
  var v = (settings.channels || {})[category] || '両方';
  if (v === 'なし') return [];
  if (v === 'Slack') return ['slack'];
  if (v === 'Chatwork') return ['chatwork'];
  return ['slack', 'chatwork'];
}

/**
 * 失敗したら1回だけやり直す（times = やり直す回数）。
 * fn は成功なら値を返し、失敗なら例外を投げる。戻り値: { ok, attempts, value, error }
 */
function withRetry(fn, times, onWait) {
  var max = (times == null ? 1 : times) + 1;
  var lastError = null;
  for (var i = 1; i <= max; i++) {
    try {
      return { ok: true, attempts: i, value: fn(i), error: '' };
    } catch (e) {
      lastError = e;
      if (i < max && onWait) onWait(i);
    }
  }
  return { ok: false, attempts: max, value: null, error: String(lastError && lastError.message || lastError) };
}

// ---------------------------------------------------------------------------
// 自動返信・毎朝のまとめ
// ---------------------------------------------------------------------------

var DEFAULT_REPLY_SUBJECT = '【{{会社名表記}}】お問い合わせを受け付けました（受付番号 {{受付番号}}）';

var DEFAULT_REPLY_COMMON_HEAD = '{{お名前}} 様\n\nこのたびはお問い合わせいただき、ありがとうございます。\n下記の内容で受け付けました。\n\n受付番号: {{受付番号}}\n受付日時: {{受付日時}}\n種別: {{種別}}\n\n';
var DEFAULT_REPLY_COMMON_TAIL = '\n\nこのメールは自動でお送りしています。お心当たりのない場合は、お手数ですがこのメールを破棄してください。\n\n{{会社名表記}}';

/** 種別ごとの自動返信の本文（中ほどの部分）。「設定」シートで変えられる */
var DEFAULT_REPLY_BODIES = {
  '見積': 'お見積りのご依頼ありがとうございます。担当者が内容を確認し、2営業日以内にお見積りまたはご質問のご連絡をいたします。',
  '資料請求': '資料のご請求ありがとうございます。1営業日以内に、資料のダウンロード先をメールでお送りします。',
  '採用': '採用へのご関心ありがとうございます。採用担当から、3営業日以内に今後の流れをご連絡します。',
  'その他': '担当者が内容を確認し、2営業日以内にご連絡いたします。',
};

/** {{名前}} を値に置きかえる。知らない名前はそのまま残す */
function renderText(template, vars) {
  return String(template).replace(/\{\{\s*([^}\s]+)\s*\}\}/g, function (all, key) {
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : all;
  });
}

/** 自動返信メール。戻り値: { to, subject, body } */
function buildAutoReply(entry, settings) {
  var vars = {
    お名前: entry.name,
    会社名: entry.company,
    受付番号: entry.receiptNo,
    受付日時: formatDateTime(entry.receivedAt),
    種別: entry.category,
    会社名表記: settings.senderName,
  };
  var middle = (settings.replyBodies || DEFAULT_REPLY_BODIES)[entry.category] || DEFAULT_REPLY_BODIES['その他'];
  return {
    to: entry.email,
    subject: renderText(settings.replySubject || DEFAULT_REPLY_SUBJECT, vars),
    body: renderText(DEFAULT_REPLY_COMMON_HEAD + middle + DEFAULT_REPLY_COMMON_TAIL, vars),
  };
}

/** 未対応のまま slaHours 時間を超えたか */
function isSlaBreached(entry, now, slaHours) {
  if (entry.status !== '未対応' || entry.receivedAt == null) return false;
  return now - entry.receivedAt > (slaHours == null ? 24 : slaHours) * HOUR_MS;
}

/**
 * 状態を変えたときの記録。対応中にしたら「対応開始」、完了にしたら「完了」の日時を入れる。
 * 未対応に戻したら両方を消す。戻り値: { startedAt, doneAt }
 */
function applyStatusChange(current, newStatus, now) {
  var started = current.startedAt || null;
  var done = current.doneAt || null;
  if (newStatus === '未対応') return { startedAt: null, doneAt: null };
  if (newStatus === '対応中') return { startedAt: started || now, doneAt: null };
  if (newStatus === '完了') return { startedAt: started || now, doneAt: done || now };
  return { startedAt: started, doneAt: done };
}

/**
 * 毎朝のまとめ。担当ごとに「未対応・対応中」を集める。担当のいない受付は「未割当」にまとめる。
 * 戻り値: [{ assignee, email, items: [{ entry, elapsedHours, breached }], subject, body }]
 */
function buildDigests(entries, staffList, now, settings) {
  var sla = settings.slaHours;
  var groups = {};
  var order = [];
  entries.forEach(function (e) {
    if (e.status !== '未対応' && e.status !== '対応中') return;
    var key = e.assignee || '未割当';
    if (!groups[key]) { groups[key] = []; order.push(key); }
    groups[key].push({ entry: e, elapsedHours: (now - e.receivedAt) / HOUR_MS, breached: isSlaBreached(e, now, sla) });
  });
  var rank = { '高': 0, '中': 1, '低': 2 };
  return order.map(function (key) {
    var items = groups[key].sort(function (a, b) {
      return (b.breached - a.breached) || (rank[a.entry.priority] - rank[b.entry.priority]) || (a.entry.receivedAt - b.entry.receivedAt);
    });
    var staff = staffList.filter(function (s) { return s.name === key; })[0];
    var open = items.filter(function (x) { return x.entry.status === '未対応'; }).length;
    var late = items.filter(function (x) { return x.breached; }).length;
    var lines = items.map(function (x) {
      var e = x.entry;
      return (x.breached ? '[期限切れ] ' : '') + e.receiptNo + ' ' + e.status + ' / ' + e.priority + ' / ' + e.category +
        ' / ' + (e.company || e.name) + ' / 受付から' + formatElapsed(x.elapsedHours) + '\n    ' + summarize(e.message, 50);
    });
    return {
      assignee: key,
      email: staff ? staff.email : settings.adminEmail,
      items: items,
      subject: '【未対応まとめ】' + key + ' さん 未対応' + open + '件' + (late ? '（' + sla + '時間超え ' + late + '件）' : ''),
      body: key + ' さん\n\n' + formatDateTime(now) + ' 時点で、対応が終わっていない受付です。\n\n' + lines.join('\n') +
        (settings.sheetUrl ? '\n\n受付一覧: ' + settings.sheetUrl : '') + '\n',
    };
  });
}

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

/** 設定シートの値（項目, 値, …）をオブジェクトにする */
function parseSettings(values) {
  var out = {};
  (values || []).forEach(function (row, i) {
    if (i === 0 && row[0] === '項目') return;
    var k = cleanText(row[0]);
    if (k) out[k] = row[1];
  });
  return out;
}

/** 設定に既定値を入れ、型をそろえる。間違いは errors に入れる */
function resolveSettings(raw) {
  var r = raw || {};
  var errors = [];
  var num = function (key, def, min, max) {
    var v = r[key];
    if (v === '' || v == null) return def;
    var n = Number(toHalfWidth(v));
    if (!isFinite(n) || n < min || n > max) { errors.push(key + ' は ' + min + '〜' + max + ' の数で入れてください'); return def; }
    return n;
  };
  var mode = cleanText(r['送信モード']) || 'テスト';
  if (mode !== 'テスト' && mode !== '本番') { errors.push('送信モードは「テスト」か「本番」です'); mode = 'テスト'; }
  var strategy = cleanText(r['割り振り方式']) || '順番';
  if (strategy !== '順番' && strategy !== '件数が少ない人') { errors.push('割り振り方式は「順番」か「件数が少ない人」です'); strategy = '順番'; }
  var channels = {};
  var rooms = {};
  var replyBodies = {};
  CATEGORIES.forEach(function (c) {
    var ch = cleanText(r['通知先:' + c]) || '両方';
    if (['Slack', 'Chatwork', '両方', 'なし'].indexOf(ch) === -1) { errors.push('通知先:' + c + ' は Slack / Chatwork / 両方 / なし のどれかです'); ch = '両方'; }
    channels[c] = ch;
    rooms[c] = cleanText(toHalfWidth(r['ChatworkルームID:' + c] || r['ChatworkルームID'] || ''));
    replyBodies[c] = cleanText(r['自動返信:' + c]) || DEFAULT_REPLY_BODIES[c];
  });
  return {
    mode: mode,
    testMode: mode === 'テスト',
    strategy: strategy,
    duplicateMinutes: num('重複とみなす分数', 10, 1, 1440),
    slaHours: num('対応期限（時間）', 24, 1, 720),
    loadDays: num('件数を数える日数', 7, 1, 90),
    channels: channels,
    chatworkRooms: rooms,
    autoReply: cleanText(r['自動返信']) !== 'しない',
    replySubject: cleanText(r['自動返信の件名']) || DEFAULT_REPLY_SUBJECT,
    replyBodies: replyBodies,
    senderName: cleanText(r['差出人の表記']) || 'ひまつくり工房（デモ）',
    adminEmail: normalizeEmail(r['管理者メール'] || ''),
    errors: errors,
  };
}

// ---------------------------------------------------------------------------
// 受付一覧の行 ⇔ 受付
// ---------------------------------------------------------------------------

/** 受付一覧シートの見出し（この順に書く） */
var LIST_HEADER = ['受付番号', '受付日時', '状態', '優先度', '種別', '担当', '会社名', 'お名前', 'メール', '電話', 'お問い合わせ内容', 'チェック', '対応開始', '完了'];

/** 受付 → 受付一覧の1行（日時は Date のまま。シート側で表示形式をつける） */
function entryToRow(e) {
  var d = function (t) { return t == null ? '' : new Date(t); };
  return [e.receiptNo, d(e.receivedAt), e.status, e.priority, e.category, e.assignee, e.company, e.name,
    e.email, e.phone, e.message, e.notes, d(e.startedAt), d(e.doneAt)];
}

/** 受付一覧の1行 → 受付（重複判定・件数・まとめに使う分だけ） */
function rowToEntry(row) {
  var t = function (v) { return v === '' || v == null ? null : toEpoch(v); };
  return {
    receiptNo: String(row[0] || ''),
    receivedAt: t(row[1]),
    status: String(row[2] || ''),
    priority: String(row[3] || ''),
    category: String(row[4] || ''),
    assignee: String(row[5] || ''),
    company: String(row[6] || ''),
    name: String(row[7] || ''),
    email: String(row[8] || ''),
    phone: String(row[9] || ''),
    message: String(row[10] || ''),
    notes: String(row[11] || ''),
    startedAt: t(row[12]),
    doneAt: t(row[13]),
  };
}

// Node（テスト）用。GAS には module がないので、この行は動かない
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FORM_COLUMNS: FORM_COLUMNS,
    STAFF_COLUMNS: STAFF_COLUMNS,
    CATEGORIES: CATEGORIES,
    STATUSES: STATUSES,
    LIST_HEADER: LIST_HEADER,
    DEFAULT_REPLY_BODIES: DEFAULT_REPLY_BODIES,
    toEpoch: toEpoch,
    dateKeyOf: dateKeyOf,
    weekdayOf: weekdayOf,
    formatDateTime: formatDateTime,
    formatElapsed: formatElapsed,
    toHalfWidth: toHalfWidth,
    cleanText: cleanText,
    normalizeEmail: normalizeEmail,
    normalizePhone: normalizePhone,
    normalizeCompany: normalizeCompany,
    isValidEmail: isValidEmail,
    normalizeResponse: normalizeResponse,
    contentKey: contentKey,
    findDuplicate: findDuplicate,
    categorize: categorize,
    decidePriority: decidePriority,
    parseStaff: parseStaff,
    handlesCategory: handlesCategory,
    isAvailable: isAvailable,
    assignRoundRobin: assignRoundRobin,
    assignLeastLoaded: assignLeastLoaded,
    countRecentAssignments: countRecentAssignments,
    formatReceiptNo: formatReceiptNo,
    nextReceiptNo: nextReceiptNo,
    processResponse: processResponse,
    shouldNotify: shouldNotify,
    shouldAutoReply: shouldAutoReply,
    summarize: summarize,
    buildSlackPayload: buildSlackPayload,
    buildChatworkMessage: buildChatworkMessage,
    buildChatworkRequest: buildChatworkRequest,
    channelsFor: channelsFor,
    withRetry: withRetry,
    renderText: renderText,
    buildAutoReply: buildAutoReply,
    isSlaBreached: isSlaBreached,
    applyStatusChange: applyStatusChange,
    buildDigests: buildDigests,
    parseSettings: parseSettings,
    resolveSettings: resolveSettings,
    entryToRow: entryToRow,
    rowToEntry: rowToEntry,
  };
}
