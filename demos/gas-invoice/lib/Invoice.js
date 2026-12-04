/**
 * 見積書・請求書の計算ロジック（GAS の API に依存しない純粋な関数だけを置くファイル）
 *
 * - SpreadsheetApp などの GAS の API は使わない。入力は配列・オブジェクト、出力も同じ
 * - 日付はすべて 'YYYY-MM-DD' の文字列（日付キー）で扱う。タイムゾーンのずれを避けるため
 * - 金額はすべて「円」の整数。単価は税抜（外税）として扱う
 * - GAS ではすべてのファイルが同じグローバル空間で読まれるので、そのまま関数として呼べる
 * - Node（テスト）では末尾の module.exports から読み込む
 *
 * ※ 請求書に書く項目（インボイス制度の記載事項）の確認は、国税庁の案内や税理士に
 *   お願いします。このファイルは「項目をそろえて、決めたルールで計算する」だけです。
 */

/** 種別 */
var KIND = { QUOTE: '見積', INVOICE: '請求' };

/** 状態 */
var STATUS = { DRAFT: '下書き', CREATED: '作成済み', SENT: '送信済み' };

/** 端数処理の選び方 */
var ROUNDING_MODES = ['切り捨て', '四捨五入', '切り上げ'];

/** 使える税率（%）。10% と 8%（軽減税率）の2つ */
var TAX_RATES = [10, 8];

/** 明細の最大行数（帳票テンプレートの明細欄の行数と同じ） */
var MAX_LINES = 12;

/** 各シートの列名（1行目の見出し）。列の順番は自由 */
var CLIENT_COLUMNS = {
  code: '取引先コード',
  company: '会社名',
  dept: '部署',
  person: '担当者',
  honorific: '敬称',
  email: 'メール',
  terms: '支払条件',
};
var ITEM_COLUMNS = { code: '品目コード', name: '品名', unit: '単位', price: '単価', rate: '税率' };
var LINE_COLUMNS = {
  number: '番号',
  code: '品目コード',
  name: '品名',
  qty: '数量',
  unit: '単位',
  price: '単価',
  rate: '税率',
};
var DOC_COLUMNS = {
  kind: '種別',
  number: '番号',
  issueDate: '発行日',
  transactionDate: '取引日',
  client: '取引先',
  subject: '件名',
  due: '期限',
  total: '合計（税込）',
  status: '状態',
  pdf: 'PDF',
  sourceQuote: '元の見積番号',
  note: '備考',
};

var WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

// ---------------------------------------------------------------------------
// 日付
// ---------------------------------------------------------------------------

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

/** 全角の数字・記号を半角にする（'２０２６／１１／３０' なども読めるように） */
function toHalfWidth_(s) {
  return String(s)
    .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
    .replace(/[／]/g, '/')
    .replace(/[－ー−]/g, '-')
    .replace(/[．]/g, '.')
    .replace(/[％]/g, '%');
}

/**
 * いろいろな形の日付を 'YYYY-MM-DD' にそろえる。読めないときは null。
 * 受け付ける形: Date / '2026-11-30' / '2026/11/30' / '2026/1/5' / '2026年1月5日'
 */
function toDateKey(value) {
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return value.getFullYear() + '-' + pad2_(value.getMonth() + 1) + '-' + pad2_(value.getDate());
  }
  if (typeof value !== 'string') return null;
  var s = toHalfWidth_(value).trim();
  var m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/) || s.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (!m) return null;
  var y = Number(m[1]);
  var mo = Number(m[2]);
  var d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null; // 2026-02-30 などをはじく
  return y + '-' + pad2_(mo) + '-' + pad2_(d);
}

/** その月の日数（うるう年も考える）。month は 1〜12 */
function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dateKeyToUtc_(key) {
  var p = key.split('-');
  return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function utcToDateKey_(ms) {
  var d = new Date(ms);
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}

/** 日付キーに n 日を足す */
function addDays(key, n) {
  return utcToDateKey_(dateKeyToUtc_(key) + n * 86400000);
}

/** 年・月（1〜12、範囲外は繰り上げ・繰り下げ）・日から日付キーを作る。日はその月の末日で止める */
function makeDateKey_(year, month, day) {
  var y = year + Math.floor((month - 1) / 12);
  var mo = ((month - 1) % 12 + 12) % 12 + 1;
  var d = Math.min(day, daysInMonth(y, mo));
  return y + '-' + pad2_(mo) + '-' + pad2_(d);
}

/** '2026-11-30' → '2026年11月30日' */
function formatDateJa(key) {
  if (!key) return '';
  var p = key.split('-');
  return p[0] + '年' + Number(p[1]) + '月' + Number(p[2]) + '日';
}

/** '2026-11-30' → '2026/11/30（月）' */
function formatDateLabel(key) {
  if (!key) return '';
  var p = key.split('-');
  var w = new Date(dateKeyToUtc_(key)).getUTCDay();
  return p[0] + '/' + Number(p[1]) + '/' + Number(p[2]) + '（' + WEEKDAY_LABELS[w] + '）';
}

// ---------------------------------------------------------------------------
// 数値・表示
// ---------------------------------------------------------------------------

/**
 * セルの値を数値にする。'¥1,234' '1,234円' '１２' も読める。空や読めない値は null。
 */
function toNumber(value) {
  if (typeof value === 'number') return isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  var s = toHalfWidth_(value).replace(/[¥￥,，円\s]/g, '');
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** 1234567 → '¥1,234,567' */
function formatYen(n) {
  var sign = n < 0 ? '-' : '';
  var s = String(Math.round(Math.abs(n)));
  return sign + '¥' + s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 数量の表示。1 → '1'、1.5 → '1.5'、1200 → '1,200' */
function formatQty(n) {
  var fixed = String(Math.round(n * 1000) / 1000);
  var parts = fixed.split('.');
  return parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (parts[1] ? '.' + parts[1] : '');
}

// ---------------------------------------------------------------------------
// 端数処理・税率
// ---------------------------------------------------------------------------

/**
 * 1円未満の端数を処理する。
 * マイナス（値引き）のときは、絶対値に同じ処理をして符号を戻す（切り捨て = 0 に近づける）。
 * 0.1 * 3 のような小数の誤差は、先に 100万分の1 の位で丸めてから処理する。
 */
function roundYen(value, mode) {
  if (ROUNDING_MODES.indexOf(mode) < 0) throw new Error('端数処理は「' + ROUNDING_MODES.join('」「') + '」のどれかにしてください（今: ' + mode + '）');
  var sign = value < 0 ? -1 : 1;
  var abs = Math.round(Math.abs(value) * 1e6) / 1e6;
  var r;
  if (mode === '切り捨て') r = Math.floor(abs);
  else if (mode === '切り上げ') r = Math.ceil(abs);
  else r = Math.floor(abs + 0.5);
  return sign * r || 0; // -0 を 0 にする
}

/**
 * 税率の書き方をそろえる。10 / '10%' / 0.1 / '８％' / '軽減8%' / '8%※' → 10 か 8。読めなければ null。
 */
function parseTaxRate(value) {
  var n;
  if (typeof value === 'number') {
    n = value > 0 && value < 1 ? Math.round(value * 100) : value;
  } else if (typeof value === 'string') {
    var m = toHalfWidth_(value).match(/(\d+(?:\.\d+)?)/);
    if (!m) return null;
    n = Number(m[1]);
    if (n > 0 && n < 1) n = Math.round(n * 100);
  } else {
    return null;
  }
  return TAX_RATES.indexOf(n) >= 0 ? n : null;
}

/** 税率の表示。8% には軽減税率の印（※）をつける */
function taxRateLabel(rate) {
  return rate === 8 ? '8%※' : rate + '%';
}

/**
 * 明細1行の金額（税抜）。数量に小数があるときの1円未満は四捨五入する。
 */
function lineAmount(qty, price) {
  return roundYen(qty * price, '四捨五入');
}

/**
 * 明細の合計と、税率ごとの内訳を出す。
 * 消費税は「1枚の請求書につき、税率ごとに1回だけ」端数処理する（行ごとには計算しない）。
 *
 * @param {Array<{qty: number, price: number, rate: number}>} lines
 * @param {string} mode 端数処理（切り捨て / 四捨五入 / 切り上げ）
 * @return {{lines: Array, byRate: Array<{rate, label, subtotal, tax, total, count}>,
 *           subtotal: number, tax: number, total: number}}
 *   byRate は 10% → 8% の順で、明細がない税率も 0 円で入る（帳票の内訳欄を毎回同じ形にするため）
 */
function calcTotals(lines, mode) {
  var out = lines.map(function (l) {
    var copy = {};
    Object.keys(l).forEach(function (k) { copy[k] = l[k]; });
    copy.amount = lineAmount(l.qty, l.price);
    return copy;
  });
  var byRate = TAX_RATES.map(function (rate) {
    var mine = out.filter(function (l) { return l.rate === rate; });
    var subtotal = mine.reduce(function (s, l) { return s + l.amount; }, 0);
    // subtotal は整数なので、subtotal * rate / 100 は小数の誤差なしで比べられる
    var tax = roundYen(subtotal * rate / 100, mode);
    return {
      rate: rate,
      label: rate === 8 ? '8%対象（軽減税率）' : rate + '%対象',
      subtotal: subtotal,
      tax: tax,
      total: subtotal + tax,
      count: mine.length,
    };
  });
  out.forEach(function (l) {
    if (TAX_RATES.indexOf(l.rate) < 0) throw new Error('税率は 10% か 8% にしてください（品名: ' + l.name + '）');
  });
  var subtotal = byRate.reduce(function (s, r) { return s + r.subtotal; }, 0);
  var tax = byRate.reduce(function (s, r) { return s + r.tax; }, 0);
  return { lines: out, byRate: byRate, subtotal: subtotal, tax: tax, total: subtotal + tax };
}

// ---------------------------------------------------------------------------
// 番号（見積 Q-YYYYMM-### / 請求 INV-YYYYMM-###）
// ---------------------------------------------------------------------------

/** 番号の頭の部分。('請求', '2026-11-30') → 'INV-202611-' */
function numberPrefix(kind, issueKey) {
  if (kind !== KIND.QUOTE && kind !== KIND.INVOICE) throw new Error('種別は「見積」か「請求」にしてください（今: ' + kind + '）');
  var p = issueKey.split('-');
  return (kind === KIND.QUOTE ? 'Q' : 'INV') + '-' + p[0] + p[1] + '-';
}

/**
 * 次の番号を出す。同じ月・同じ種別の番号のうち、いちばん大きい連番 + 1。
 * 間の番号が欠けていても（消した行があっても）埋めずに、いちばん大きい番号の次にする。
 * 999 を超えたら 4けたになる（Q-202611-1000）。
 * @param {Array<string>} existing すでに使っている番号（一覧シートの番号列）
 */
function nextDocumentNumber(kind, issueKey, existing) {
  var prefix = numberPrefix(kind, issueKey);
  var max = 0;
  (existing || []).forEach(function (n) {
    var s = String(n || '').trim();
    if (s.indexOf(prefix) !== 0) return;
    var seq = s.slice(prefix.length);
    if (/^\d+$/.test(seq)) max = Math.max(max, Number(seq));
  });
  var next = String(max + 1);
  while (next.length < 3) next = '0' + next;
  return prefix + next;
}

/** 番号の形が正しいか（Q-202611-001 / INV-202611-001） */
function isValidDocumentNumber(s) {
  return /^(Q|INV)-\d{6}-\d{3,}$/.test(String(s || '').trim());
}

/** 同じ番号が2回以上出てくるものを返す（空は数えない） */
function findDuplicateNumbers(numbers) {
  var seen = {};
  var dup = [];
  numbers.forEach(function (n) {
    var s = String(n || '').trim();
    if (!s) return;
    if (seen[s] && dup.indexOf(s) < 0) dup.push(s);
    seen[s] = true;
  });
  return dup;
}

// ---------------------------------------------------------------------------
// 支払期限・有効期限
// ---------------------------------------------------------------------------

var MONTH_OFFSET_ = { '当月': 0, '翌月': 1, '翌々月': 2, '翌翌月': 2 };

/**
 * 支払条件の文を読む。読めないときは null。
 *   '月末締め翌月末払い'   → { type: 'closing', closingDay: 31, monthOffset: 1, payDay: 31 }
 *   '20日締め翌月10日払い' → { type: 'closing', closingDay: 20, monthOffset: 1, payDay: 10 }
 *   '15日締め当月末払い'   → { type: 'closing', closingDay: 15, monthOffset: 0, payDay: 31 }
 *   '請求日から30日以内'   → { type: 'days', days: 30 }
 * closingDay / payDay の 31 は「月末」の意味（その月の日数で止める）。
 */
function parsePaymentTerms(text) {
  var s = toHalfWidth_(text || '').replace(/\s/g, '');
  if (!s) return null;
  var m = s.match(/^(月末|末日?|\d{1,2}日)締め?(当月|翌月|翌々月|翌翌月)(末日?|\d{1,2}日)(払い?|支払い?)?$/);
  if (m) {
    var closing = /末/.test(m[1]) ? 31 : Number(m[1].replace('日', ''));
    var pay = /末/.test(m[3]) ? 31 : Number(m[3].replace('日', ''));
    if (closing < 1 || closing > 31 || pay < 1 || pay > 31) return null;
    return { type: 'closing', closingDay: closing, monthOffset: MONTH_OFFSET_[m[2]], payDay: pay };
  }
  m = s.match(/^(請求日|発行日|請求書発行日)から(\d{1,3})日(以内|後)?$/);
  if (m) return { type: 'days', days: Number(m[2]) };
  return null;
}

/**
 * 支払期限を出す。
 * - 締め日のある条件: 取引日が入る締め日を決め、その月から monthOffset か月後の支払日
 *   （例: 20日締め → 11/20 は 11月締め、11/21 は 12月締め）
 *   支払日がその月にない（2月30日・11月31日など）ときは、その月の末日にする
 * - 「請求日から◯日」: 発行日 + ◯日
 * 土日祝の繰り上げ・繰り下げはしない（取引先との約束によって違うため。必要なら期限の列を手で直す）。
 * @param {Object} terms parsePaymentTerms の結果
 * @param {string} transactionKey 取引日
 * @param {string} issueKey 発行日
 */
function calcDueDate(terms, transactionKey, issueKey) {
  if (!terms) return null;
  if (terms.type === 'days') return addDays(issueKey || transactionKey, terms.days);
  var p = transactionKey.split('-');
  var y = Number(p[0]);
  var mo = Number(p[1]);
  var d = Number(p[2]);
  var closingThisMonth = Math.min(terms.closingDay, daysInMonth(y, mo));
  var closeMonth = d <= closingThisMonth ? mo : mo + 1; // 締め日を過ぎたら翌月の締めに入る
  return makeDateKey_(y, closeMonth + terms.monthOffset, terms.payDay);
}

/** 見積の有効期限: 発行日 + 有効日数 */
function calcQuoteExpiry(issueKey, validDays) {
  return addDays(issueKey, validDays);
}

// ---------------------------------------------------------------------------
// シートの値 → レコード
// ---------------------------------------------------------------------------

function isBlank_(v) {
  return v === '' || v === null || v === undefined;
}

function headerIndex_(values, columns, required) {
  var header = (values[0] || []).map(function (h) { return String(h).trim(); });
  var index = {};
  Object.keys(columns).forEach(function (key) {
    var i = header.indexOf(columns[key]);
    if (i < 0 && required.indexOf(key) >= 0) throw new Error('見出し「' + columns[key] + '」の列が見つかりません');
    index[key] = i;
  });
  return index;
}

function cell_(row, i) {
  if (i < 0) return '';
  var v = row[i];
  if (isBlank_(v)) return '';
  return typeof v === 'string' ? v.trim() : v;
}

/** 取引先シートの値を読む */
function parseClientValues(values) {
  if (!values || values.length === 0) return { records: [], errors: [] };
  var idx = headerIndex_(values, CLIENT_COLUMNS, ['company', 'email', 'terms']);
  var records = [];
  var errors = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.every(isBlank_)) continue;
    var rec = {};
    Object.keys(CLIENT_COLUMNS).forEach(function (k) { rec[k] = String(cell_(row, idx[k])); });
    var problems = [];
    if (!rec.company && !rec.person) problems.push('会社名か担当者のどちらかを入れてください');
    if (rec.honorific && rec.honorific !== '様' && rec.honorific !== '御中') problems.push('敬称は「様」か「御中」にしてください');
    if (rec.email && !EMAIL_RE_.test(rec.email)) problems.push('メールの形がおかしいです（' + rec.email + '）');
    if (rec.terms && !parsePaymentTerms(rec.terms)) problems.push('支払条件が読めません（' + rec.terms + '）。例: 月末締め翌月末払い');
    if (problems.length) errors.push({ row: r + 1, message: problems.join('、') });
    else records.push(rec);
  }
  return { records: records, errors: errors };
}

/** 品目マスタの値を読む */
function parseItemValues(values) {
  if (!values || values.length === 0) return { records: [], errors: [] };
  var idx = headerIndex_(values, ITEM_COLUMNS, ['code', 'name', 'price', 'rate']);
  var records = [];
  var errors = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.every(isBlank_)) continue;
    var rec = {
      code: String(cell_(row, idx.code)),
      name: String(cell_(row, idx.name)),
      unit: String(cell_(row, idx.unit)),
      price: toNumber(cell_(row, idx.price)),
      rate: parseTaxRate(cell_(row, idx.rate)),
    };
    var problems = [];
    if (!rec.code) problems.push('品目コードが空です');
    if (!rec.name) problems.push('品名が空です');
    if (rec.price === null) problems.push('単価が数値ではありません');
    if (rec.rate === null) problems.push('税率は 10% か 8% にしてください');
    if (problems.length) errors.push({ row: r + 1, message: problems.join('、') });
    else records.push(rec);
  }
  return { records: records, errors: errors };
}

/**
 * 明細シートの値を読む。品目コードがあれば、空の欄（品名・単位・単価・税率）を品目マスタで埋める。
 * @param {Array<Array<*>>} values
 * @param {Array<Object>} items parseItemValues の records
 * @return {{records: Array<{number, code, name, qty, unit, price, rate, row}>, errors}}
 */
function parseLineValues(values, items) {
  if (!values || values.length === 0) return { records: [], errors: [] };
  var idx = headerIndex_(values, LINE_COLUMNS, ['number', 'name', 'qty', 'price', 'rate']);
  var byCode = {};
  (items || []).forEach(function (it) { byCode[it.code] = it; });
  var records = [];
  var errors = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.every(isBlank_)) continue;
    var code = String(cell_(row, idx.code));
    var master = code ? byCode[code] : null;
    var problems = [];
    if (code && !master) problems.push('品目コード「' + code + '」が品目シートにありません');
    var pick = function (key) {
      var v = cell_(row, idx[key]);
      return isBlank_(v) && master ? master[key] : v;
    };
    var rec = {
      row: r + 1,
      number: String(cell_(row, idx.number)),
      code: code,
      name: String(pick('name')),
      qty: toNumber(cell_(row, idx.qty)),
      unit: String(pick('unit') || ''),
      price: toNumber(pick('price')),
      rate: parseTaxRate(pick('rate')),
    };
    if (!rec.number) problems.push('番号が空です');
    if (!rec.name) problems.push('品名が空です');
    if (rec.qty === null) problems.push('数量が数値ではありません');
    if (rec.price === null) problems.push('単価が数値ではありません');
    if (rec.rate === null) problems.push('税率は 10% か 8% にしてください');
    if (problems.length) errors.push({ row: r + 1, message: problems.join('、') });
    else records.push(rec);
  }
  return { records: records, errors: errors };
}

/**
 * 見積・請求一覧シートの値を読む。行番号（row, 1始まり）をつけて返す。
 * 番号・期限・合計などは空でもよい（あとで埋める）。
 */
function parseDocumentValues(values) {
  if (!values || values.length === 0) return { records: [], errors: [], index: {} };
  var idx = headerIndex_(values, DOC_COLUMNS, ['kind', 'number', 'issueDate', 'client', 'subject', 'status']);
  var records = [];
  var errors = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.every(isBlank_)) continue;
    var rec = {
      row: r + 1,
      kind: String(cell_(row, idx.kind)),
      number: String(cell_(row, idx.number)),
      issueDate: toDateKey(cell_(row, idx.issueDate)),
      transactionDate: toDateKey(cell_(row, idx.transactionDate)),
      client: String(cell_(row, idx.client)),
      subject: String(cell_(row, idx.subject)),
      due: toDateKey(cell_(row, idx.due)),
      status: String(cell_(row, idx.status)) || STATUS.DRAFT,
      pdf: String(cell_(row, idx.pdf)),
      sourceQuote: String(cell_(row, idx.sourceQuote)),
      note: String(cell_(row, idx.note)),
    };
    var problems = [];
    if (rec.kind !== KIND.QUOTE && rec.kind !== KIND.INVOICE) problems.push('種別は「見積」か「請求」にしてください');
    if (!rec.issueDate) problems.push('発行日が読めません');
    if (rec.number && !isValidDocumentNumber(rec.number)) problems.push('番号の形がおかしいです（' + rec.number + '）');
    if (problems.length) errors.push({ row: r + 1, message: problems.join('、') });
    else records.push(rec);
  }
  var dup = findDuplicateNumbers(records.map(function (d) { return d.number; }));
  dup.forEach(function (n) { errors.push({ row: 0, message: '番号「' + n + '」が2行以上あります' }); });
  return { records: records, errors: errors, index: idx };
}

/** 会社名か取引先コードで取引先を探す */
function findClient(clients, key) {
  var k = String(key || '').trim();
  if (!k) return null;
  for (var i = 0; i < clients.length; i++) {
    if (clients[i].code === k || clients[i].company === k) return clients[i];
  }
  return null;
}

// ---------------------------------------------------------------------------
// 見積 → 請求
// ---------------------------------------------------------------------------

/**
 * 見積から請求を作る（一覧の1行と、明細のコピー）。
 * @param {Object} quote 見積の行（parseDocumentValues の record）
 * @param {Array<Object>} allLines すべての明細
 * @param {Array<Object>} allDocs すべての一覧の行（番号の重なりと、作り直しの確認に使う）
 * @param {string} issueKey 請求の発行日（ふつうは今日）
 * @return {{doc: Object, lines: Array<Object>}}
 */
function convertQuoteToInvoice(quote, allLines, allDocs, issueKey) {
  if (quote.kind !== KIND.QUOTE) throw new Error('見積の行を選んでください（今: ' + quote.kind + '）');
  if (!quote.number) throw new Error('見積に番号がありません。先に PDF を作るか、番号を入れてください。');
  var already = allDocs.filter(function (d) { return d.kind === KIND.INVOICE && d.sourceQuote === quote.number; });
  if (already.length) throw new Error('この見積（' + quote.number + '）からは、もう請求 ' + already[0].number + ' を作っています。');
  var lines = allLines.filter(function (l) { return l.number === quote.number; });
  if (lines.length === 0) throw new Error('見積 ' + quote.number + ' の明細がありません。');

  var number = nextDocumentNumber(KIND.INVOICE, issueKey, allDocs.map(function (d) { return d.number; }));
  var doc = {
    kind: KIND.INVOICE,
    number: number,
    issueDate: issueKey,
    transactionDate: issueKey,
    client: quote.client,
    subject: quote.subject,
    due: null,
    status: STATUS.DRAFT,
    pdf: '',
    sourceQuote: quote.number,
    note: quote.note,
  };
  var copied = lines.map(function (l) {
    return { number: number, code: l.code, name: l.name, qty: l.qty, unit: l.unit, price: l.price, rate: l.rate };
  });
  return { doc: doc, lines: copied };
}

// ---------------------------------------------------------------------------
// 帳票のデータ
// ---------------------------------------------------------------------------

/**
 * 宛名を決める。
 * - 担当者がいて敬称が「様」: 1行目 = 会社名、2行目 = 部署 担当者 様
 * - それ以外（敬称が「御中」・担当者なし）: 1行目 = 会社名 御中
 * - 会社名がない（個人のお客さん）: 1行目 = 担当者 様
 */
function buildAddressee(client) {
  var company = client.company || '';
  var person = [client.dept, client.person].filter(Boolean).join(' ');
  if (!company) return { line1: (client.person || '') + ' 様', line2: '' };
  if (client.person && client.honorific !== '御中') return { line1: company, line2: person + ' 様' };
  return { line1: company + ' 御中', line2: client.person ? person + ' 様' : '' };
}

/**
 * 1枚の見積書・請求書に必要なものをまとめる。
 * @param {Object} doc 一覧の1行
 * @param {Array<Object>} clients
 * @param {Array<Object>} allLines
 * @param {Object} settings resolveSettings の結果
 * @return {Object} model（帳票・メールのもと）。errors に問題を入れる
 */
function buildDocumentModel(doc, clients, allLines, settings) {
  var errors = [];
  var client = findClient(clients, doc.client);
  if (!client) errors.push('取引先「' + doc.client + '」が取引先シートにありません');
  if (!doc.number) errors.push('番号がありません');
  if (!doc.subject) errors.push('件名が空です');
  var lines = allLines.filter(function (l) { return l.number === doc.number && doc.number; });
  if (lines.length === 0) errors.push('明細がありません（明細シートで番号「' + doc.number + '」の行を作ってください）');
  if (lines.length > MAX_LINES) errors.push('明細は ' + MAX_LINES + ' 行までです（今: ' + lines.length + ' 行）');

  var isInvoice = doc.kind === KIND.INVOICE;
  var transactionDate = doc.transactionDate || doc.issueDate;
  var due = doc.due;
  if (!due && isInvoice && client) {
    due = calcDueDate(parsePaymentTerms(client.terms), transactionDate, doc.issueDate);
    if (!due) errors.push('支払期限を決められません（取引先の支払条件を入れるか、期限の列に日付を入れてください）');
  }
  if (!due && !isInvoice) due = calcQuoteExpiry(doc.issueDate, settings.quoteValidDays);

  var totals = calcTotals(lines, settings.rounding);
  return {
    doc: doc,
    kind: doc.kind,
    isInvoice: isInvoice,
    title: isInvoice ? '請 求 書' : '御 見 積 書',
    docName: isInvoice ? '請求書' : '見積書',
    number: doc.number,
    issueDate: doc.issueDate,
    transactionDate: transactionDate,
    due: due,
    client: client,
    addressee: client ? buildAddressee(client) : { line1: doc.client, line2: '' },
    subject: doc.subject,
    note: doc.note,
    totals: totals,
    errors: errors,
  };
}

/** 明細欄の表（MAX_LINES 行。足りない行は空） */
function buildLineTable(model) {
  var rows = model.totals.lines.map(function (l, i) {
    return [
      String(i + 1),
      l.name + (l.rate === 8 ? ' ※' : ''),
      formatQty(l.qty),
      l.unit || '',
      formatYen(l.price),
      taxRateLabel(l.rate),
      formatYen(l.amount),
    ];
  });
  while (rows.length < MAX_LINES) rows.push(['', '', '', '', '', '', '']);
  return rows;
}

/**
 * 帳票テンプレートの {{名前}} に入れる値。帳票の見た目がシートと HTML で同じになるよう、
 * すべて表示用の文字にしてから渡す。
 */
function buildTemplateVars(model, settings) {
  var t = model.totals;
  var r10 = t.byRate[0];
  var r8 = t.byRate[1];
  var inv = model.isInvoice;
  return {
    書類名: model.title,
    番号ラベル: inv ? '請求番号' : '見積番号',
    番号: model.number,
    発行日: formatDateJa(model.issueDate),
    宛名: model.addressee.line1,
    担当者: model.addressee.line2,
    件名: model.subject,
    前文: inv ? '下記のとおりご請求申し上げます。' : '下記のとおりお見積り申し上げます。',
    金額ラベル: inv ? 'ご請求金額（税込）' : 'お見積金額（税込）',
    合計表示: formatYen(t.total) + ' -',
    期限: (inv ? 'お支払期限　' : '有効期限　') + formatDateJa(model.due),
    取引年月日: inv ? '取引年月日　' + formatDateJa(model.transactionDate) : '',
    発行者名: settings.issuerName,
    発行者住所: settings.address,
    発行者連絡先: settings.contact,
    登録番号: settings.registrationNumber ? '登録番号　' + settings.registrationNumber : '',
    小計: formatYen(t.subtotal),
    消費税合計: formatYen(t.tax),
    合計: formatYen(t.total),
    '10%税抜': formatYen(r10.subtotal),
    '10%税額': formatYen(r10.tax),
    '10%税込': formatYen(r10.total),
    '8%税抜': formatYen(r8.subtotal),
    '8%税額': formatYen(r8.tax),
    '8%税込': formatYen(r8.total),
    端数処理: '消費税は税率ごとに合計して計算し、1円未満を' + settings.rounding + 'しています。',
    振込先見出し: inv ? 'お振込先' : 'お支払条件',
    振込先: inv ? settings.bank : (model.client && model.client.terms) || '別途ご相談',
    振込の注意: inv ? settings.bankNote : '',
    備考: model.note || (inv ? '' : settings.quoteNote),
    明細表: buildLineTable(model),
  };
}

// ---------------------------------------------------------------------------
// メール
// ---------------------------------------------------------------------------

var DEFAULT_INVOICE_SUBJECT = '【請求書】{{件名}}（{{番号}}）';
var DEFAULT_QUOTE_SUBJECT = '【お見積書】{{件名}}（{{番号}}）';
var DEFAULT_INVOICE_BODY = [
  '{{宛名}}',
  '{{担当者}}',
  '',
  'いつもお世話になっております。{{発行者名}}です。',
  '{{件名}}の請求書をお送りします。PDF を添付しておりますので、ご確認ください。',
  '',
  '　請求番号　　: {{番号}}',
  '　ご請求金額　: {{合計}}（税込）',
  '　お支払期限　: {{期限日}}',
  '',
  'お振込先は請求書の下の欄に記載しております。',
  'ご不明な点がございましたら、このメールにご返信ください。',
  'どうぞよろしくお願いいたします。',
  '',
  '--',
  '{{発行者名}}',
  '{{発行者住所}}',
  '{{発行者連絡先}}',
].join('\n');
var DEFAULT_QUOTE_BODY = [
  '{{宛名}}',
  '{{担当者}}',
  '',
  'いつもお世話になっております。{{発行者名}}です。',
  '{{件名}}のお見積書をお送りします。PDF を添付しておりますので、ご検討ください。',
  '',
  '　見積番号　　: {{番号}}',
  '　お見積金額　: {{合計}}（税込）',
  '　有効期限　　: {{期限日}}',
  '',
  'ご不明な点がございましたら、このメールにご返信ください。',
  'どうぞよろしくお願いいたします。',
  '',
  '--',
  '{{発行者名}}',
  '{{発行者住所}}',
  '{{発行者連絡先}}',
].join('\n');

/** 件名・本文の {{名前}} を置きかえる。知らない名前はそのまま残す。空の行（担当者なし）は詰める */
function renderText(template, vars) {
  var text = String(template).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (all, name) {
    return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : all;
  });
  return text.replace(/^(.+)\n\n\n/, '$1\n\n'); // 2行目（担当者）が空のときの余分な空行を消す
}

/**
 * 送るメールを組み立てる。
 * テストモードのときは、取引先ではなく自分（スクリプトを動かす人）にだけ送り、件名に [テスト] をつける。
 * @return {{to: string, subject: string, body: string, fileName: string}}
 */
function buildMail(model, settings, selfEmail) {
  var vars = buildTemplateVars(model, settings);
  vars.期限日 = formatDateLabel(model.due);
  var inv = model.isInvoice;
  var subject = renderText(inv ? settings.invoiceSubject : settings.quoteSubject, vars);
  var body = renderText(inv ? settings.invoiceBody : settings.quoteBody, vars);
  var to;
  if (settings.mode === '本番') {
    to = model.client ? model.client.email : '';
    if (!to) throw new Error('取引先「' + model.doc.client + '」のメールが空です');
  } else {
    to = selfEmail || '';
    subject = '[テスト] ' + subject;
  }
  return { to: to, subject: subject, body: body, fileName: buildPdfFileName(model) };
}

/** PDF のファイル名: 請求書_INV-202611-001_株式会社あおば商事.pdf */
function buildPdfFileName(model) {
  var who = model.client ? model.client.company || model.client.person : model.doc.client;
  var safe = String(who).replace(/[\\\/:*?"<>|]/g, '_');
  return model.docName + '_' + model.number + '_' + safe + '.pdf';
}

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

/** サンプルの登録番号（架空）。このままでは本番で送れない */
var SAMPLE_REGISTRATION_NUMBER = 'T0000000000000';

/**
 * 設定シートの初期値（項目, 値, 説明）。「初期設定」でこの内容の設定シートができる。
 * 住所・連絡先・登録番号・振込先はすべて架空のサンプル。
 */
var DEFAULT_SETTINGS_ROWS = [
  ['項目', '値', '説明'],
  ['発行者名', 'ひまつくり工房', '帳票の右上とメールの署名に出る名前（屋号・会社名）'],
  ['住所', '〒000-0000 東京都架空区サンプル町1-2-3（架空）', '帳票に出る住所'],
  ['連絡先', 'TEL 00-0000-0000 / info@example.com', '帳票に出る電話・メール'],
  ['登録番号', SAMPLE_REGISTRATION_NUMBER, '適格請求書発行事業者の登録番号（T + 13けた）。この値は架空のサンプルなので、ご自分の番号に直す'],
  ['振込先', 'サンプル銀行 ひまわり支店（店番 000） 普通 0000000 口座名義 ヒマツクリコウボウ（架空）', '請求書の下に出る振込先'],
  ['振込の注意', '恐れ入りますが、振込手数料は貴社にてご負担くださいますようお願いいたします。', '振込先の下に小さく出る文'],
  ['端数処理', '切り捨て', '消費税の1円未満の扱い。切り捨て / 四捨五入 / 切り上げ（税率ごとに1回だけ処理する）'],
  ['見積の有効日数', 30, '見積の「期限」が空のとき、発行日 + この日数を有効期限にする'],
  ['見積の備考', '本お見積りの有効期限は発行日から30日間です。', '見積書の備考欄（一覧の備考が空のとき）'],
  ['送信モード', 'テスト', '「テスト」は自分にだけ送る（件名に [テスト]）。「本番」で取引先に送る'],
  ['PDF保存フォルダID', '', 'Google ドライブのフォルダ ID。空ならマイドライブ直下に保存'],
  ['請求メールの件名', DEFAULT_INVOICE_SUBJECT, '{{件名}} {{番号}} {{合計}} {{期限日}} {{宛名}} {{担当者}} {{発行者名}} が使える'],
  ['請求メールの本文', DEFAULT_INVOICE_BODY, '同上'],
  ['見積メールの件名', DEFAULT_QUOTE_SUBJECT, '同上'],
  ['見積メールの本文', DEFAULT_QUOTE_BODY, '同上'],
];

/**
 * 設定シートの値（1行目が見出し、A列=項目、B列=値）を {項目: 値} にする。
 */
function parseSettings(values) {
  var out = {};
  (values || []).slice(1).forEach(function (row) {
    var key = String(row[0] === undefined ? '' : row[0]).trim();
    if (!key) return;
    var v = row[1];
    out[key] = typeof v === 'string' ? v.trim() : v;
  });
  return out;
}

var EMAIL_RE_ = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** 適格請求書発行事業者の登録番号の形（T + 13けた）か */
function isValidRegistrationNumber(s) {
  return /^T\d{13}$/.test(String(s || '').trim());
}

/**
 * 設定に既定値を補い、おかしな値を errors に、気をつけることを warnings にまとめる。
 */
function resolveSettings(raw) {
  raw = raw || {};
  var errors = [];
  var warnings = [];
  var str = function (key, def) {
    var v = raw[key];
    return isBlank_(v) ? def : String(v);
  };

  var mode = str('送信モード', 'テスト').trim();
  if (mode !== 'テスト' && mode !== '本番') {
    errors.push('送信モードは「テスト」か「本番」にしてください（今: ' + mode + '）');
    mode = 'テスト';
  }

  var reg = toHalfWidth_(str('登録番号', '')).replace(/[\s-]/g, '').toUpperCase();
  if (reg && !isValidRegistrationNumber(reg)) errors.push('登録番号は「T」+ 13けたの数字にしてください（今: ' + reg + '）');
  if (!reg) warnings.push('登録番号が空です。適格請求書（インボイス）として出すときは入れてください');
  if (reg === SAMPLE_REGISTRATION_NUMBER) {
    var msg = '登録番号がサンプルの値（' + SAMPLE_REGISTRATION_NUMBER + '）のままです';
    if (mode === '本番') errors.push(msg + '。本番で送る前に、ご自分の登録番号に直してください');
    else warnings.push(msg);
  }

  var rounding = str('端数処理', '切り捨て').trim();
  if (ROUNDING_MODES.indexOf(rounding) < 0) {
    errors.push('端数処理は「' + ROUNDING_MODES.join('」「') + '」のどれかにしてください（今: ' + rounding + '）');
    rounding = '切り捨て';
  }

  var validDays = toNumber(raw['見積の有効日数']);
  if (validDays === null || validDays < 1) validDays = 30;

  return {
    issuerName: str('発行者名', 'ひまつくり工房'),
    address: str('住所', ''),
    contact: str('連絡先', ''),
    registrationNumber: reg,
    bank: str('振込先', ''),
    bankNote: str('振込の注意', '恐れ入りますが、振込手数料は貴社にてご負担ください。'),
    rounding: rounding,
    quoteValidDays: Math.floor(validDays),
    quoteNote: str('見積の備考', ''),
    mode: mode,
    folderId: str('PDF保存フォルダID', ''),
    invoiceSubject: str('請求メールの件名', DEFAULT_INVOICE_SUBJECT),
    invoiceBody: str('請求メールの本文', DEFAULT_INVOICE_BODY),
    quoteSubject: str('見積メールの件名', DEFAULT_QUOTE_SUBJECT),
    quoteBody: str('見積メールの本文', DEFAULT_QUOTE_BODY),
    errors: errors,
    warnings: warnings,
  };
}

// Node（テスト）用。GAS には module がないので、この行は動かない
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    KIND: KIND,
    STATUS: STATUS,
    ROUNDING_MODES: ROUNDING_MODES,
    TAX_RATES: TAX_RATES,
    MAX_LINES: MAX_LINES,
    CLIENT_COLUMNS: CLIENT_COLUMNS,
    ITEM_COLUMNS: ITEM_COLUMNS,
    LINE_COLUMNS: LINE_COLUMNS,
    DOC_COLUMNS: DOC_COLUMNS,
    SAMPLE_REGISTRATION_NUMBER: SAMPLE_REGISTRATION_NUMBER,
    DEFAULT_SETTINGS_ROWS: DEFAULT_SETTINGS_ROWS,
    DEFAULT_INVOICE_SUBJECT: DEFAULT_INVOICE_SUBJECT,
    DEFAULT_INVOICE_BODY: DEFAULT_INVOICE_BODY,
    DEFAULT_QUOTE_SUBJECT: DEFAULT_QUOTE_SUBJECT,
    DEFAULT_QUOTE_BODY: DEFAULT_QUOTE_BODY,
    toDateKey: toDateKey,
    daysInMonth: daysInMonth,
    addDays: addDays,
    formatDateJa: formatDateJa,
    formatDateLabel: formatDateLabel,
    toNumber: toNumber,
    formatYen: formatYen,
    formatQty: formatQty,
    roundYen: roundYen,
    parseTaxRate: parseTaxRate,
    taxRateLabel: taxRateLabel,
    lineAmount: lineAmount,
    calcTotals: calcTotals,
    numberPrefix: numberPrefix,
    nextDocumentNumber: nextDocumentNumber,
    isValidDocumentNumber: isValidDocumentNumber,
    findDuplicateNumbers: findDuplicateNumbers,
    parsePaymentTerms: parsePaymentTerms,
    calcDueDate: calcDueDate,
    calcQuoteExpiry: calcQuoteExpiry,
    parseClientValues: parseClientValues,
    parseItemValues: parseItemValues,
    parseLineValues: parseLineValues,
    parseDocumentValues: parseDocumentValues,
    findClient: findClient,
    convertQuoteToInvoice: convertQuoteToInvoice,
    buildAddressee: buildAddressee,
    buildDocumentModel: buildDocumentModel,
    buildLineTable: buildLineTable,
    buildTemplateVars: buildTemplateVars,
    renderText: renderText,
    buildMail: buildMail,
    buildPdfFileName: buildPdfFileName,
    parseSettings: parseSettings,
    isValidRegistrationNumber: isValidRegistrationNumber,
    resolveSettings: resolveSettings,
  };
}
