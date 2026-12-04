/**
 * 集計ロジック（GAS の API に依存しない純粋な関数だけを置くファイル）
 *
 * - SpreadsheetApp などの GAS の API は使わない。入力は配列、出力は配列・オブジェクト
 * - 日付はすべて 'YYYY-MM-DD' の文字列（日付キー）で扱う。タイムゾーンのずれを避けるため
 * - GAS ではすべてのファイルが同じグローバル空間で読まれるので、そのまま関数として呼べる
 * - Node（テスト）では末尾の module.exports から読み込む
 */

/** 日報シートの列名（1行目の見出し） */
var DAILY_COLUMNS = { date: '日付', customers: '客数', sales: '売上' };

/** 商品別シートの列名（1行目の見出し） */
var ITEM_COLUMNS = { date: '日付', item: '商品名', quantity: '数量', amount: '金額' };

var WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

// ---------------------------------------------------------------------------
// 日付
// ---------------------------------------------------------------------------

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

/**
 * いろいろな形の日付を 'YYYY-MM-DD' にそろえる。読めないときは null。
 * 受け付ける形: Date / '2026-11-23' / '2026/11/23' / '2026/1/5' / '2026.1.5'
 */
function toDateKey(value) {
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return value.getFullYear() + '-' + pad2_(value.getMonth() + 1) + '-' + pad2_(value.getDate());
  }
  if (typeof value !== 'string') return null;
  var m = value.trim().match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
  if (!m) return null;
  var y = Number(m[1]);
  var mo = Number(m[2]);
  var d = Number(m[3]);
  var t = new Date(Date.UTC(y, mo - 1, d));
  // 2026-02-30 のような存在しない日付ははじく
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return y + '-' + pad2_(mo) + '-' + pad2_(d);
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

/** 曜日（0=日 … 6=土） */
function dayOfWeek(key) {
  return new Date(dateKeyToUtc_(key)).getUTCDay();
}

/** その日が含まれる週の月曜日 */
function weekStartOf(key) {
  var offset = (dayOfWeek(key) + 6) % 7; // 月=0, 火=1, …, 日=6
  return addDays(key, -offset);
}

/** 「先週」の月曜日。月曜の朝に動かすと、前の月〜日の週になる */
function lastCompletedWeekStart(todayKey) {
  return addDays(weekStartOf(todayKey), -7);
}

/** '2026-11-23' → '2026/11/23（月）' */
function formatDateLabel(key, withYear) {
  var p = key.split('-');
  var head = (withYear === false ? '' : p[0] + '/') + Number(p[1]) + '/' + Number(p[2]);
  return head + '（' + WEEKDAY_LABELS[dayOfWeek(key)] + '）';
}

/** 週の表示: '2026/11/23（月）〜 11/29（日）' */
function formatWeekLabel(startKey) {
  return formatDateLabel(startKey) + ' 〜 ' + formatDateLabel(addDays(startKey, 6), false);
}

// ---------------------------------------------------------------------------
// 数値・表示
// ---------------------------------------------------------------------------

/**
 * セルの値を数値にする。'¥1,234' '1,234円' ' 12 ' も読める。空や読めない値は null。
 */
function toNumber(value) {
  if (typeof value === 'number') return isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  var s = value.replace(/[¥￥,，円\s]/g, '');
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** 1234567 → '¥1,234,567' */
function formatYen(n) {
  var sign = n < 0 ? '-' : '';
  var s = String(Math.round(Math.abs(n)));
  return sign + '¥' + s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 前週比の表示。0.1234 → '+12.3%'、null → '—' */
function formatChange(ratio) {
  if (ratio === null || ratio === undefined || !isFinite(ratio)) return '—';
  var pct = Math.round(ratio * 1000) / 10;
  if (pct === 0) return '±0.0%';
  return (pct > 0 ? '+' : '') + pct.toFixed(1) + '%';
}

/** (今週 - 前週) / 前週。前週が 0 なら比べられないので null */
function changeRatio(current, previous) {
  if (!previous) return null;
  return (current - previous) / previous;
}

// ---------------------------------------------------------------------------
// シートの値 → レコード
// ---------------------------------------------------------------------------

/**
 * 1行目を見出しとして、2次元配列をレコードの配列にする。
 * @param {Array<Array<*>>} values シートの値（1行目が見出し）
 * @param {Object} columns { キー: '見出し名' }（DAILY_COLUMNS など）
 * @param {Object} numberKeys 数値として読むキー { customers: true, ... }
 * @return {{records: Array<Object>, errors: Array<{row: number, message: string}>}}
 *   row はシート上の行番号（1始まり）
 */
function rowsToRecords(values, columns, numberKeys) {
  if (!values || values.length === 0) return { records: [], errors: [] };
  var header = values[0].map(function (h) { return String(h).trim(); });
  var index = {};
  Object.keys(columns).forEach(function (key) {
    var i = header.indexOf(columns[key]);
    if (i < 0) throw new Error('見出し「' + columns[key] + '」の列が見つかりません');
    index[key] = i;
  });

  var records = [];
  var errors = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var blank = row.every(function (c) { return c === '' || c === null || c === undefined; });
    if (blank) continue;

    var rec = {};
    var problems = [];
    Object.keys(columns).forEach(function (key) {
      var raw = row[index[key]];
      if (key === 'date') {
        rec.date = toDateKey(raw);
        if (!rec.date) problems.push('日付が読めません（' + raw + '）');
      } else if (numberKeys[key]) {
        rec[key] = toNumber(raw);
        if (rec[key] === null) problems.push(columns[key] + 'が数値ではありません（' + raw + '）');
      } else {
        rec[key] = String(raw).trim();
        if (rec[key] === '') problems.push(columns[key] + 'が空です');
      }
    });
    if (problems.length) {
      errors.push({ row: r + 1, message: problems.join('、') });
    } else {
      records.push(rec);
    }
  }
  return { records: records, errors: errors };
}

/** 日報シートの値を読む */
function parseDailyValues(values) {
  return rowsToRecords(values, DAILY_COLUMNS, { customers: true, sales: true });
}

/** 商品別シートの値を読む */
function parseItemValues(values) {
  return rowsToRecords(values, ITEM_COLUMNS, { quantity: true, amount: true });
}

// ---------------------------------------------------------------------------
// 集計
// ---------------------------------------------------------------------------

function avgSpend_(sales, customers) {
  return customers > 0 ? Math.round(sales / customers) : 0;
}

/**
 * 商品別のランキング（売上の多い順。同じなら数量、次に商品名の順）。
 * 売上が同じ商品は同じ順位にする（1, 2, 2, 4 …）。
 * @param {Array<Object>} itemRecords
 * @param {number=} topN 上位何件か。省略すると全部
 */
function rankItems(itemRecords, topN) {
  var byName = {};
  var total = 0;
  itemRecords.forEach(function (r) {
    if (!byName[r.item]) byName[r.item] = { item: r.item, quantity: 0, amount: 0 };
    byName[r.item].quantity += r.quantity;
    byName[r.item].amount += r.amount;
    total += r.amount;
  });
  var list = Object.keys(byName).map(function (k) { return byName[k]; });
  list.sort(function (a, b) {
    if (b.amount !== a.amount) return b.amount - a.amount;
    if (b.quantity !== a.quantity) return b.quantity - a.quantity;
    return a.item < b.item ? -1 : a.item > b.item ? 1 : 0;
  });
  list.forEach(function (x, i) {
    x.rank = i > 0 && list[i - 1].amount === x.amount ? list[i - 1].rank : i + 1;
    x.share = total > 0 ? x.amount / total : 0;
  });
  return typeof topN === 'number' ? list.slice(0, topN) : list;
}

/**
 * 1週間（月〜日）の集計。
 * @return {{weekStart, weekEnd, label, openDays, sales, customers, avgSpend, days, ranking}}
 *   ranking は全商品（順位つき）
 */
function summarizeWeek(dailyRecords, itemRecords, weekStartKey) {
  var weekEnd = addDays(weekStartKey, 6);
  var inWeek = function (r) { return r.date >= weekStartKey && r.date <= weekEnd; };

  var byDate = {};
  dailyRecords.filter(inWeek).forEach(function (r) {
    // 同じ日が2行あるときは足す（午前・午後で分けて書くお店もあるため）
    if (!byDate[r.date]) byDate[r.date] = { customers: 0, sales: 0 };
    byDate[r.date].customers += r.customers;
    byDate[r.date].sales += r.sales;
  });

  var days = [];
  var sales = 0;
  var customers = 0;
  var openDays = 0;
  for (var i = 0; i < 7; i++) {
    var key = addDays(weekStartKey, i);
    var d = byDate[key];
    if (d) {
      openDays++;
      sales += d.sales;
      customers += d.customers;
    }
    days.push({
      date: key,
      weekday: WEEKDAY_LABELS[dayOfWeek(key)],
      open: !!d,
      customers: d ? d.customers : 0,
      sales: d ? d.sales : 0,
      avgSpend: d ? avgSpend_(d.sales, d.customers) : 0,
    });
  }

  return {
    weekStart: weekStartKey,
    weekEnd: weekEnd,
    label: formatWeekLabel(weekStartKey),
    openDays: openDays,
    sales: sales,
    customers: customers,
    avgSpend: avgSpend_(sales, customers),
    days: days,
    ranking: rankItems(itemRecords.filter(inWeek)),
  };
}

/**
 * 週報1回分のデータ（対象の週＋前週との比較＋商品ランキング）。
 * @param {string} weekStartKey 対象の週の月曜日
 * @param {{topN: number}=} options
 */
function buildWeeklyReport(dailyRecords, itemRecords, weekStartKey, options) {
  var topN = (options && options.topN) || 5;
  var current = summarizeWeek(dailyRecords, itemRecords, weekStartKey);
  var previous = summarizeWeek(dailyRecords, itemRecords, addDays(weekStartKey, -7));
  var hasPrevious = previous.openDays > 0;

  var prevRankByItem = {};
  previous.ranking.forEach(function (x) { prevRankByItem[x.item] = x.rank; });

  var ranking = current.ranking.slice(0, topN).map(function (x) {
    return {
      rank: x.rank,
      item: x.item,
      quantity: x.quantity,
      amount: x.amount,
      share: x.share,
      previousRank: prevRankByItem[x.item] || null,
    };
  });

  return {
    weekStart: current.weekStart,
    weekEnd: current.weekEnd,
    label: current.label,
    current: current,
    previous: previous,
    hasPrevious: hasPrevious,
    change: {
      sales: hasPrevious ? changeRatio(current.sales, previous.sales) : null,
      customers: hasPrevious ? changeRatio(current.customers, previous.customers) : null,
      avgSpend: hasPrevious ? changeRatio(current.avgSpend, previous.avgSpend) : null,
    },
    ranking: ranking,
  };
}

/**
 * データにあるすべての週を古い順に集計する（「週次集計」シート用）。
 */
function aggregateAllWeeks(dailyRecords, itemRecords) {
  var starts = {};
  dailyRecords.forEach(function (r) { starts[weekStartOf(r.date)] = true; });
  return Object.keys(starts).sort().map(function (start) {
    var report = buildWeeklyReport(dailyRecords, itemRecords, start, { topN: 1 });
    return {
      weekStart: start,
      weekEnd: report.weekEnd,
      openDays: report.current.openDays,
      sales: report.current.sales,
      customers: report.current.customers,
      avgSpend: report.current.avgSpend,
      change: report.change,
      topItem: report.ranking.length ? report.ranking[0].item : '',
    };
  });
}

// ---------------------------------------------------------------------------
// 帳票（テンプレート）に入れる値
// ---------------------------------------------------------------------------

/** テンプレートの {{名前}} に入れる値 */
function buildTemplateVars(report, settings, todayKey) {
  var cur = report.current;
  var prev = report.previous;
  var p = report.hasPrevious;
  return {
    店舗名: settings.storeName,
    期間: report.label,
    作成日: formatDateLabel(todayKey),
    作成者: settings.author,
    売上: cur.sales,
    客数: cur.customers,
    客単価: cur.avgSpend,
    営業日数: cur.openDays,
    前週売上: p ? prev.sales : '—',
    前週客数: p ? prev.customers : '—',
    前週客単価: p ? prev.avgSpend : '—',
    前週営業日数: p ? prev.openDays : '—',
    売上前週比: formatChange(report.change.sales),
    客数前週比: formatChange(report.change.customers),
    客単価前週比: formatChange(report.change.avgSpend),
    売上表示: formatYen(cur.sales),
    客単価表示: formatYen(cur.avgSpend),
    一位の商品: report.ranking.length ? report.ranking[0].item : '—',
  };
}

/** 日別の表（日付, 曜日, 客数, 売上, 客単価）。休みの日は '定休日' */
function buildDailyTable(report) {
  return report.current.days.map(function (d) {
    if (!d.open) return [formatDateLabel(d.date, false), d.weekday, '定休日', '', ''];
    return [formatDateLabel(d.date, false), d.weekday, d.customers, d.sales, d.avgSpend];
  });
}

/** ランキングの表（順位, 商品名, 数量, 売上, 構成比, 前週順位） */
function buildRankingTable(report) {
  return report.ranking.map(function (x) {
    return [x.rank, x.item, x.quantity, x.amount, x.share, x.previousRank === null ? '—' : x.previousRank];
  });
}

/** 表を差し込む場所の名前（テンプレートのセルに {{日別表}} のように書く） */
var TABLE_ANCHORS = ['日別表', 'ランキング表'];

/**
 * テンプレートのセルの値から、書きかえるセルを求める。
 * - セルの中身がちょうど '{{売上}}' なら、数値のまま入れる（書式が効くように）
 * - 文の中に '{{期間}}' があれば、文字列として置きかえる
 * - '{{日別表}}' などは表を差し込む場所として返す
 * @return {{cells: Array<{row, col, value}>, anchors: Object, unknown: Array<string>}}
 *   row / col は 0 始まり
 */
function fillTemplate(values, vars) {
  var cells = [];
  var anchors = {};
  var unknown = [];
  var re = /\{\{\s*([^{}]+?)\s*\}\}/g;

  values.forEach(function (row, r) {
    row.forEach(function (cell, c) {
      if (typeof cell !== 'string' || cell.indexOf('{{') < 0) return;
      var whole = cell.match(/^\{\{\s*([^{}]+?)\s*\}\}$/);
      if (whole && TABLE_ANCHORS.indexOf(whole[1]) >= 0) {
        anchors[whole[1]] = { row: r, col: c };
        cells.push({ row: r, col: c, value: '' });
        return;
      }
      if (whole && Object.prototype.hasOwnProperty.call(vars, whole[1])) {
        cells.push({ row: r, col: c, value: vars[whole[1]] });
        return;
      }
      var replaced = cell.replace(re, function (all, name) {
        if (Object.prototype.hasOwnProperty.call(vars, name)) return String(vars[name]);
        if (unknown.indexOf(name) < 0) unknown.push(name);
        return '';
      });
      cells.push({ row: r, col: c, value: replaced });
    });
  });
  return { cells: cells, anchors: anchors, unknown: unknown };
}

/** 件名・本文の {{名前}} を置きかえる。知らない名前はそのまま残す */
function renderText(template, vars) {
  return String(template).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (all, name) {
    return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : all;
  });
}

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

var DEFAULT_SUBJECT = '【週報】{{店舗名}} {{期間}}';
var DEFAULT_BODY = [
  'お疲れさまです。',
  '{{期間}} の週報をお送りします（PDF を添付しています）。',
  '',
  '売上: {{売上表示}}（前週比 {{売上前週比}}）',
  '客数: {{客数}}人（前週比 {{客数前週比}}）',
  '客単価: {{客単価表示}}（前週比 {{客単価前週比}}）',
  '売上1位: {{一位の商品}}',
  '',
  '※ このメールは自動で送っています。',
].join('\n');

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

function splitAddresses_(v) {
  if (v === undefined || v === null) return [];
  return String(v).split(/[,、;\s]+/).map(function (s) { return s.trim(); }).filter(Boolean);
}

var EMAIL_RE_ = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * 設定に既定値を補い、おかしな値を errors にまとめる。
 * @return {{storeName, to, cc, subject, body, mode, folderId, topN, author, errors: string[]}}
 */
function resolveSettings(raw) {
  raw = raw || {};
  var errors = [];
  var to = splitAddresses_(raw['宛先']);
  var cc = splitAddresses_(raw['CC']);
  to.concat(cc).forEach(function (a) {
    if (!EMAIL_RE_.test(a)) errors.push('メールアドレスの形がおかしいです: ' + a);
  });

  var mode = String(raw['送信モード'] || 'テスト').trim();
  if (mode !== 'テスト' && mode !== '本番') {
    errors.push('送信モードは「テスト」か「本番」にしてください（今: ' + mode + '）');
    mode = 'テスト';
  }
  if (mode === '本番' && to.length === 0) errors.push('送信モードが「本番」なのに宛先が空です');

  var topN = toNumber(raw['ランキング件数']);
  if (topN === null) topN = 5;
  topN = Math.max(1, Math.min(20, Math.floor(topN)));

  return {
    storeName: String(raw['店舗名'] || '（店舗名）'),
    to: to,
    cc: cc,
    subject: String(raw['件名'] || DEFAULT_SUBJECT),
    body: String(raw['本文'] || DEFAULT_BODY),
    mode: mode,
    folderId: String(raw['PDF保存フォルダID'] || ''),
    topN: topN,
    author: String(raw['作成者表記'] || 'ひまつくり工房'),
    errors: errors,
  };
}

/**
 * 実際に送る宛先を決める。
 * テストモードのときは、設定の宛先ではなく自分（スクリプトを動かす人）にだけ送る。
 */
function buildMailRecipients(settings, selfEmail) {
  if (settings.mode === '本番') {
    return { to: settings.to.slice(), cc: settings.cc.slice(), subjectPrefix: '' };
  }
  return { to: selfEmail ? [selfEmail] : [], cc: [], subjectPrefix: '[テスト] ' };
}

/** PDF のファイル名 */
function buildPdfFileName(settings, report) {
  var safe = String(settings.storeName).replace(/[\\\/:*?"<>|]/g, '_');
  return '週報_' + safe + '_' + report.weekStart + '.pdf';
}

/** 「週次集計」シートに書く表（見出しつき） */
function buildSummaryTable(weeks) {
  var rows = [['週の始まり', '週の終わり', '営業日数', '売上', '売上 前週比', '客数', '客数 前週比', '客単価', '客単価 前週比', '売上1位の商品']];
  weeks.forEach(function (w) {
    rows.push([
      w.weekStart.replace(/-/g, '/'),
      w.weekEnd.replace(/-/g, '/'),
      w.openDays,
      w.sales,
      formatChange(w.change.sales),
      w.customers,
      formatChange(w.change.customers),
      w.avgSpend,
      formatChange(w.change.avgSpend),
      w.topItem,
    ]);
  });
  return rows;
}

// Node（テスト）用。GAS には module がないので、この行は動かない
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DAILY_COLUMNS: DAILY_COLUMNS,
    ITEM_COLUMNS: ITEM_COLUMNS,
    DEFAULT_SUBJECT: DEFAULT_SUBJECT,
    DEFAULT_BODY: DEFAULT_BODY,
    toDateKey: toDateKey,
    addDays: addDays,
    dayOfWeek: dayOfWeek,
    weekStartOf: weekStartOf,
    lastCompletedWeekStart: lastCompletedWeekStart,
    formatDateLabel: formatDateLabel,
    formatWeekLabel: formatWeekLabel,
    toNumber: toNumber,
    formatYen: formatYen,
    formatChange: formatChange,
    changeRatio: changeRatio,
    rowsToRecords: rowsToRecords,
    parseDailyValues: parseDailyValues,
    parseItemValues: parseItemValues,
    rankItems: rankItems,
    summarizeWeek: summarizeWeek,
    buildWeeklyReport: buildWeeklyReport,
    aggregateAllWeeks: aggregateAllWeeks,
    buildTemplateVars: buildTemplateVars,
    buildDailyTable: buildDailyTable,
    buildRankingTable: buildRankingTable,
    fillTemplate: fillTemplate,
    renderText: renderText,
    parseSettings: parseSettings,
    resolveSettings: resolveSettings,
    buildMailRecipients: buildMailRecipients,
    buildPdfFileName: buildPdfFileName,
    buildSummaryTable: buildSummaryTable,
  };
}
