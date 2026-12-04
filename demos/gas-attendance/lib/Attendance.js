/**
 * 勤怠の計算（GAS の API に依存しない純粋な関数だけを置くファイル）
 *
 * - SpreadsheetApp などの GAS の API は使わない。入力は配列・オブジェクト、出力も同じ
 * - 日時は「壁時計のミリ秒」で扱う: 2026/11/05 09:00 → Date.UTC(2026, 10, 5, 9, 0)。
 *   タイムゾーンの計算をしないので、日本時間のまま足し引きできる（夜をまたぐ勤務も同じ）
 * - GAS ではすべてのファイルが同じグローバル空間で読まれるので、そのまま関数として呼べる
 * - Node（テスト・サンプル作成）では末尾の module.exports から読み込む
 */

/** 打刻の種類（Google フォームの選択肢と同じ文字） */
var PUNCH_TYPES = ['出勤', '退勤', '休憩開始', '休憩終了'];

/** 休暇の区分。日数は有給の消化日数 */
var LEAVE_TYPES = {
  '有給（全日）': { paid: 1, skipLate: true, skipEarly: true },
  '有給（午前半休）': { paid: 0.5, skipLate: true, skipEarly: false },
  '有給（午後半休）': { paid: 0.5, skipLate: false, skipEarly: true },
  '欠勤': { paid: 0, absent: true, skipLate: true, skipEarly: true },
};

/** 区分の文字（全角・半角のかっこの違いは同じとみなす）→ LEAVE_TYPES のキー。なければ '' */
function leaveTypeOf(s) {
  var t = toHalfWidth(s);
  var keys = Object.keys(LEAVE_TYPES);
  for (var i = 0; i < keys.length; i++) if (toHalfWidth(keys[i]) === t) return keys[i];
  return '';
}

/** 各シートの見出し（1行目）。列の順番は自由で、この名前で探す */
var COLUMNS = {
  staff: { name: '名前', store: '所属店舗', type: '雇用区分', status: '状態', start: '始業', end: '終業', email: 'メール' },
  punch: { at: 'タイムスタンプ', store: '店舗', name: '名前', type: '打刻の種類', check: '確認' },
  leave: { date: '日付', name: '名前', type: '区分', memo: 'メモ' },
  shift: { date: '日付', name: '名前', store: '店舗', start: '開始', end: '終了' },
  correction: { at: '記録日時', by: '修正した人', name: '名前', date: '日付', type: '打刻の種類', before: '修正前', after: '修正後', reason: '理由' },
};

var DAY_MS = 86400000;
var MIN_MS = 60000;
var WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

// ---------------------------------------------------------------------------
// 文字・日時
// ---------------------------------------------------------------------------

/** 全角英数字を半角に、全角スペースを半角に、前後の空白を取る */
function toHalfWidth(s) {
  return String(s == null ? '' : s)
    .replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
    .replace(/　/g, ' ')
    .trim();
}

/** 名前の照合用のキー（空白をすべて取る）。「佐藤 美咲」「佐藤　美咲」「佐藤美咲」を同じ人とみなす */
function nameKey(s) {
  return toHalfWidth(s).replace(/\s+/g, '');
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

/**
 * 日時を壁時計のミリ秒にする。読めなければ null。
 * 受け付ける形: Date（シートの日時）、数値（壁時計のミリ秒）、'2026/11/05 9:03'、'2026-11-05 09:03:12'
 */
function parseDateTime(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return null;
    return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds());
  }
  var m = toHalfWidth(v).match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  var y = +m[1], mo = +m[2], d = +m[3], h = +(m[4] || 0), mi = +(m[5] || 0), s = +(m[6] || 0);
  var ms = Date.UTC(y, mo - 1, d, h, mi, s);
  var back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  return ms;
}

/** 日付だけ（'2026-11-05'）。読めなければ null */
function toDateKey(v) {
  var ms = parseDateTime(v);
  if (ms == null) return null;
  var d = new Date(ms);
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}

/** '2026-11-05' → その日の 0時の壁時計ミリ秒 */
function dayStart(dateKey) {
  return parseDateTime(dateKey.replace(/-/g, '/'));
}

/** '9:00' '09:00' '25:30'（夜をまたぐ）→ 分。シートの時刻（Date・1日の割合の数値）も読む。読めなければ null */
function parseClock(v) {
  if (v == null || v === '') return null;
  if (Object.prototype.toString.call(v) === '[object Date]') return v.getHours() * 60 + v.getMinutes();
  if (typeof v === 'number') return v >= 0 && v < 2 ? Math.round(v * 1440) : null;
  var m = toHalfWidth(v).replace('：', ':').match(/^(\d{1,2}):(\d{2})$/);
  if (!m || +m[2] > 59 || +m[1] > 47) return null;
  return +m[1] * 60 + +m[2];
}

/** 分 → '9:05'（夜をまたぐ時刻は '25:30'） */
function formatClock(min) {
  if (min == null) return '';
  return Math.floor(min / 60) + ':' + pad2(min % 60);
}

/** 壁時計ミリ秒 → その日（dateKey）の 0時からの分。翌日なら 24時以降になる */
function minutesFrom(dateKey, ms) {
  return Math.floor((ms - dayStart(dateKey)) / MIN_MS); // 秒は切り捨て（9:03:59 は 9:03）
}

/** 分の長さ → '8:15'（0 は '0:00'、null は ''） */
function formatDuration(min) {
  if (min == null) return '';
  var sign = min < 0 ? '-' : '';
  min = Math.abs(Math.round(min));
  return sign + Math.floor(min / 60) + ':' + pad2(min % 60);
}

function formatDateTime(ms) {
  var d = new Date(ms);
  return d.getUTCFullYear() + '/' + pad2(d.getUTCMonth() + 1) + '/' + pad2(d.getUTCDate()) + ' ' +
    pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds());
}

function weekdayOf(dateKey) {
  return WEEKDAYS[new Date(dayStart(dateKey)).getUTCDay()];
}

/** '2026-11' の日付の一覧 */
function daysInMonth(ym) {
  var p = ym.split('-');
  var n = new Date(Date.UTC(+p[0], +p[1], 0)).getUTCDate();
  var out = [];
  for (var d = 1; d <= n; d++) out.push(ym + '-' + pad2(d));
  return out;
}

/** '2026-11' → '2026年11月' */
function formatMonth(ym) {
  var p = ym.split('-');
  return p[0] + '年' + (+p[1]) + '月';
}

// ---------------------------------------------------------------------------
// シートの読み込み（2次元配列 → オブジェクト）
// ---------------------------------------------------------------------------

/**
 * 1行目の見出しで列を探して、行をオブジェクトにする。
 * required の見出しがなければ throw する。空の行は飛ばす。row は シートの行番号（1始まり）
 */
function readTable(values, columns, required) {
  if (!values || values.length === 0) return [];
  var header = values[0].map(function (h) { return toHalfWidth(h); });
  var idx = {};
  Object.keys(columns).forEach(function (k) { idx[k] = header.indexOf(columns[k]); });
  (required || []).forEach(function (k) {
    if (idx[k] < 0) throw new Error('見出し「' + columns[k] + '」の列が見つかりません');
  });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.every(function (v) { return v === '' || v == null; })) continue;
    var o = { row: r + 1 };
    Object.keys(idx).forEach(function (k) { o[k] = idx[k] >= 0 ? row[idx[k]] : ''; });
    out.push(o);
  }
  return out;
}

/** スタッフ一覧。状態が「退職」の人は active: false */
function parseStaff(values) {
  return readTable(values, COLUMNS.staff, ['name', 'store']).map(function (o) {
    return {
      name: toHalfWidth(o.name),
      key: nameKey(o.name),
      store: toHalfWidth(o.store),
      type: toHalfWidth(o.type) || '社員',
      active: toHalfWidth(o.status) !== '退職',
      start: parseClock(o.start),
      end: parseClock(o.end),
      email: toHalfWidth(o.email).toLowerCase(),
    };
  });
}

/** 店舗の一覧（スタッフの所属店舗から、出てきた順） */
function storesOf(staff) {
  var out = [];
  staff.forEach(function (s) { if (s.store && out.indexOf(s.store) < 0) out.push(s.store); });
  return out;
}

/**
 * 打刻1件を確かめる（フォームから届いたとき・デモの打刻）。
 * 戻り値: { ok, punch, message }。ok でなくても、打刻のシートには「確認」欄にメッセージを入れて残す
 */
function checkPunch(input, staff) {
  var at = parseDateTime(input.at);
  var type = toHalfWidth(input.type);
  var store = toHalfWidth(input.store);
  var key = nameKey(input.name);
  var person = null;
  for (var i = 0; i < staff.length; i++) if (staff[i].key === key) person = staff[i];
  var punch = { at: at, store: store, name: person ? person.name : toHalfWidth(input.name), type: type };
  var stores = storesOf(staff);
  if (at == null) return { ok: false, punch: punch, message: '日時が読めません' };
  if (!person) return { ok: false, punch: punch, message: 'スタッフの一覧にない名前です' };
  if (!person.active) return { ok: false, punch: punch, message: '退職したスタッフです' };
  if (PUNCH_TYPES.indexOf(type) < 0) return { ok: false, punch: punch, message: '打刻の種類が読めません' };
  if (stores.indexOf(store) < 0) return { ok: false, punch: punch, message: '店舗の名前が一覧にありません' };
  return { ok: true, punch: punch, message: 'OK' };
}

/**
 * 打刻のシート。「確認」欄が OK 以外（エラー）の行は集計に入れない。
 * 戻り値: { punches: [{ at, store, name, key, type, row }], skipped: [{ row, message }] }
 */
function parsePunches(values) {
  var out = { punches: [], skipped: [] };
  readTable(values, COLUMNS.punch, ['at', 'name', 'type']).forEach(function (o) {
    var check = toHalfWidth(o.check);
    var at = parseDateTime(o.at);
    if (check && check !== 'OK') { out.skipped.push({ row: o.row, message: check }); return; }
    if (at == null) { out.skipped.push({ row: o.row, message: '日時が読めません' }); return; }
    out.punches.push({ at: at, store: toHalfWidth(o.store), name: toHalfWidth(o.name), key: nameKey(o.name), type: toHalfWidth(o.type), row: o.row });
  });
  return out;
}

/** 休暇のシート。区分が読めない行はエラー */
function parseLeaves(values) {
  var out = { leaves: [], errors: [] };
  readTable(values, COLUMNS.leave, ['date', 'name', 'type']).forEach(function (o) {
    var date = toDateKey(o.date);
    var type = leaveTypeOf(o.type);
    if (!date) { out.errors.push({ row: o.row, message: '日付が読めません' }); return; }
    if (!type) { out.errors.push({ row: o.row, message: '区分は ' + Object.keys(LEAVE_TYPES).join('・') + ' のどれかにしてください' }); return; }
    out.leaves.push({ date: date, name: toHalfWidth(o.name), key: nameKey(o.name), type: type, memo: toHalfWidth(o.memo), row: o.row });
  });
  return out;
}

/** シフトのシート（なくてもよい）。終了が開始より前なら翌日とみなす */
function parseShifts(values) {
  var out = { shifts: [], errors: [] };
  if (!values || values.length === 0) return out;
  readTable(values, COLUMNS.shift, ['date', 'name', 'start', 'end']).forEach(function (o) {
    var date = toDateKey(o.date);
    var start = parseClock(o.start);
    var end = parseClock(o.end);
    if (!date || start == null || end == null) { out.errors.push({ row: o.row, message: '日付・開始・終了が読めません' }); return; }
    if (end <= start) end += 1440;
    out.shifts.push({ date: date, name: toHalfWidth(o.name), key: nameKey(o.name), store: toHalfWidth(o.store), start: start, end: end, row: o.row });
  });
  return out;
}

/** 修正記録のシート。理由が空の行は使わない（エラーにする） */
function parseCorrections(values) {
  var out = { corrections: [], errors: [] };
  if (!values || values.length === 0) return out;
  readTable(values, COLUMNS.correction, ['name', 'date', 'type', 'before', 'after', 'reason']).forEach(function (o) {
    var c = {
      at: parseDateTime(o.at), by: toHalfWidth(o.by), name: toHalfWidth(o.name), key: nameKey(o.name), date: toDateKey(o.date),
      type: toHalfWidth(o.type), before: parseClock(o.before), after: parseClock(o.after), reason: toHalfWidth(o.reason), row: o.row,
    };
    var err = validateCorrection(c);
    if (err) out.errors.push({ row: o.row, message: err });
    else out.corrections.push(c);
  });
  return out;
}

/** 修正1件を確かめる。問題がなければ ''、あればその理由 */
function validateCorrection(c) {
  if (!c.name) return '名前が空です';
  if (!c.date) return '日付が読めません';
  if (PUNCH_TYPES.indexOf(c.type) < 0) return '打刻の種類が読めません';
  if (c.before == null && c.after == null) return '修正前・修正後のどちらかに時刻を入れてください';
  if (c.before != null && c.after != null && c.before === c.after) return '修正前と修正後が同じです';
  if (!c.reason) return '理由を書いてください（記録に残すため必須です）';
  return '';
}

/** 設定シート（項目, 値, 説明） → { 項目: 値 } */
function parseSettings(values) {
  var o = {};
  (values || []).slice(1).forEach(function (row) {
    var k = toHalfWidth(row[0]); // 全角のかっこも半角にそろえる（resolveSettings でも同じようにそろえて探す）
    if (k) o[k] = row[1];
  });
  return o;
}

/** 設定の既定値を補い、間違いを集める */
function resolveSettings(raw) {
  var src = raw || {};
  raw = {};
  Object.keys(src).forEach(function (k) { raw[toHalfWidth(k)] = src[k]; });
  var get = function (key) { return raw[toHalfWidth(key)]; };
  var errors = [];
  var num = function (key, def, min, max) {
    var v = get(key);
    if (v === '' || v == null) return def;
    var n = Number(toHalfWidth(v));
    if (!isFinite(n) || n < min || n > max) { errors.push(key + ' は ' + min + '〜' + max + ' の数にしてください'); return def; }
    return n;
  };
  var managers = toHalfWidth(get('管理者のメール')).split(/[,、\s]+/).filter(Boolean).map(function (s) { return s.toLowerCase(); });
  return {
    company: String(get('会社名') == null ? '' : get('会社名')).trim(),
    managers: managers,
    standardMinutes: Math.round(num('1日の所定労働時間', 8, 1, 12) * 60),
    graceMinutes: num('遅刻・早退の猶予（分）', 0, 0, 30),
    folderId: toHalfWidth(get('PDF保存フォルダID')),
    errors: errors,
  };
}

/** 修正記録・設定を直せる人か（設定の「管理者のメール」に入っている人だけ） */
function isManager(email, settings) {
  return !!email && settings.managers.indexOf(String(email).toLowerCase()) >= 0;
}

// ---------------------------------------------------------------------------
// 修正 → 勤務日 → 月の集計
// ---------------------------------------------------------------------------

/**
 * 修正記録を打刻に当てる（記録日時の古い順）。打刻のシートそのものは書きかえない。
 * - 修正前だけ: その打刻を消す / 修正後だけ: 打刻を足す / 両方: 時刻を直す
 * - 修正前の時刻の打刻が見つからなければ、当てずにエラーとして返す
 * 戻り値: { punches, applied: [correction], errors: [{ row, message }] }
 */
function applyCorrections(punches, corrections, staff) {
  var list = punches.map(function (p) { return Object.assign({}, p); });
  var applied = [];
  var errors = [];
  var sorted = corrections.slice().sort(function (a, b) { return (a.at || 0) - (b.at || 0) || a.row - b.row; });
  sorted.forEach(function (c) {
    var base = dayStart(c.date);
    var idx = -1;
    if (c.before != null) {
      var target = base + c.before * MIN_MS;
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (p.key === c.key && p.type === c.type && Math.floor(p.at / MIN_MS) === Math.floor(target / MIN_MS)) { idx = i; break; }
      }
      if (idx < 0) { errors.push({ row: c.row, message: c.name + ' ' + c.date + ' の' + c.type + '（' + formatClock(c.before) + '）の打刻が見つかりません' }); return; }
    }
    if (c.after == null) {
      list.splice(idx, 1);
    } else if (idx >= 0) {
      list[idx].at = base + c.after * MIN_MS;
      list[idx].corrected = true;
    } else {
      var person = (staff || []).filter(function (s) { return s.key === c.key; })[0];
      list.push({ at: base + c.after * MIN_MS, store: person ? person.store : '', name: c.name, key: c.key, type: c.type, row: null, corrected: true });
    }
    applied.push(c);
  });
  list.sort(function (a, b) { return a.at - b.at; });
  return { punches: list, applied: applied, errors: errors };
}

/**
 * 1人の打刻を、時刻の順に「勤務」にまとめる。
 * 出勤で始まり、退勤で終わる。夜をまたいでも、出勤した日の勤務になる。
 * 戻り値: [{ date, store, inAt, outAt, breaks: [{start, end}], breakMin, workMin, issues: [] }]
 */
function buildWorkdays(punches) {
  var days = [];
  var cur = null;
  var close = function () { if (cur) { finishDay(cur); days.push(cur); cur = null; } };
  punches.slice().sort(function (a, b) { return a.at - b.at; }).forEach(function (p) {
    if (p.type === '出勤') {
      if (cur) { cur.issues.push('退勤の打刻がありません'); close(); }
      cur = { date: toDateKey(p.at), store: p.store, inAt: p.at, outAt: null, breaks: [], issues: [], corrected: !!p.corrected };
      return;
    }
    if (!cur) {
      days.push({ date: toDateKey(p.at), store: p.store, inAt: null, outAt: p.type === '退勤' ? p.at : null, breaks: [], issues: ['出勤の打刻がありません（' + p.type + ' ' + formatTime(p.at) + '）'], breakMin: 0, workMin: null });
      return;
    }
    if (p.corrected) cur.corrected = true;
    var open = cur.breaks.length && cur.breaks[cur.breaks.length - 1].end == null ? cur.breaks[cur.breaks.length - 1] : null;
    if (p.type === '休憩開始') {
      if (open) cur.issues.push('休憩終了の打刻がありません（' + formatTime(open.start) + ' の休憩）');
      cur.breaks.push({ start: p.at, end: null });
    } else if (p.type === '休憩終了') {
      if (open) open.end = p.at;
      else cur.issues.push('休憩開始の打刻がありません（休憩終了 ' + formatTime(p.at) + '）');
    } else if (p.type === '退勤') {
      if (open) cur.issues.push('休憩終了の打刻がありません（' + formatTime(open.start) + ' の休憩）');
      cur.outAt = p.at;
      close();
    }
  });
  if (cur) { cur.issues.push('退勤の打刻がありません'); close(); }
  return days;
}

function formatTime(ms) {
  var d = new Date(ms);
  return d.getUTCHours() + ':' + pad2(d.getUTCMinutes());
}

/** 壁時計ミリ秒 → 分（秒は切り捨て）。表に出す時刻どうしの引き算と同じ答えになる */
function toMinute(ms) {
  return Math.floor(ms / MIN_MS);
}

/** 休憩・実働の分を数える。退勤がない勤務は実働を出さない（null） */
function finishDay(day) {
  day.breakMin = day.breaks.reduce(function (sum, b) {
    return b.end != null && b.end > b.start ? sum + (toMinute(b.end) - toMinute(b.start)) : sum;
  }, 0);
  day.workMin = day.inAt != null && day.outAt != null ? Math.max(0, toMinute(day.outAt) - toMinute(day.inAt) - day.breakMin) : null;
}

/**
 * 勤務1日の判定（遅刻・早退・残業・応援）。
 * 予定は、その日のシフトがあればシフト、なければスタッフの始業・終業。どちらもなければ遅刻・早退は見ない
 */
function evaluateDay(day, person, shift, leave, settings) {
  var plan = shift ? { start: shift.start, end: shift.end, store: shift.store } :
    person && person.start != null && person.end != null ? { start: person.start, end: person.end > person.start ? person.end : person.end + 1440, store: '' } : null;
  var rule = leave ? LEAVE_TYPES[leave.type] : null;
  var r = { plan: plan, lateMin: 0, earlyMin: 0, overtimeMin: 0, support: false };
  if (plan && day.inAt != null && !(rule && rule.skipLate)) {
    var late = minutesFrom(day.date, day.inAt) - plan.start;
    if (late > settings.graceMinutes) r.lateMin = late;
  }
  if (plan && day.outAt != null && !(rule && rule.skipEarly)) {
    var early = plan.end - minutesFrom(day.date, day.outAt);
    if (early > settings.graceMinutes) r.earlyMin = early;
  }
  if (day.workMin != null) r.overtimeMin = Math.max(0, day.workMin - settings.standardMinutes);
  var home = person ? person.store : '';
  r.support = !!(day.store && home && day.store !== home);
  return r;
}

/**
 * 月の集計（いちばん外側の入口）。
 * input: { staffValues, punchValues, leaveValues, shiftValues, correctionValues, settingsValues }（どれもシートの getValues() の形）
 * ym: '2026-11'
 * opts.today: '2026-11-28'（この日より前の日だけ「シフトがあるのに打刻がない」を調べる。この日から先のまだ退勤していない勤務は「勤務中」とし、
 *   打刻漏れにしない。なければ月末まで調べる）
 * 戻り値: { ym, settings, staff, stores, people: [{ person, days, totals }], storeRows, problems, corrections, skipped }
 */
function buildMonth(input, ym, opts) {
  var today = (opts && opts.today) || '9999-12-31';
  var settings = resolveSettings(parseSettings(input.settingsValues));
  var staff = parseStaff(input.staffValues);
  var punchesRead = parsePunches(input.punchValues);
  var leavesRead = parseLeaves(input.leaveValues);
  var shiftsRead = parseShifts(input.shiftValues);
  var corrRead = parseCorrections(input.correctionValues);
  var corr = applyCorrections(punchesRead.punches, corrRead.corrections, staff);
  var dates = daysInMonth(ym);
  var inMonth = function (d) { return d && d.slice(0, 7) === ym; };

  var people = staff.filter(function (s) {
    return s.active || corr.punches.some(function (p) { return p.key === s.key && inMonth(toDateKey(p.at)); });
  }).map(function (person) {
    var mine = function (x) { return x.key === person.key; };
    var workdays = buildWorkdays(corr.punches.filter(mine));
    var leaves = leavesRead.leaves.filter(mine);
    var shifts = shiftsRead.shifts.filter(mine);
    var days = dates.map(function (date) {
      var work = workdays.filter(function (w) { return w.date === date; });
      var leave = leaves.filter(function (l) { return l.date === date; })[0] || null;
      var shift = shifts.filter(function (s) { return s.date === date; })[0] || null;
      var entries = work.map(function (w) {
        return Object.assign({}, w, evaluateDay(w, person, shift, leave, settings));
      });
      // 今日（から先）のまだ退勤していない勤務は「勤務中」。打刻漏れにしない
      if (date >= today) entries.forEach(function (e) {
        if (e.inAt != null && e.outAt == null) {
          e.working = true;
          e.issues = e.issues.filter(function (m) { return m.indexOf('退勤の打刻') < 0 && m.indexOf('休憩終了の打刻') < 0; });
        }
      });
      var issues = [];
      entries.forEach(function (e) { issues = issues.concat(e.issues); });
      if (shift && entries.length === 0 && !leave && date < today) issues.push('シフトがありますが打刻がありません');
      if (entries.length > 1) issues.push('1日に ' + entries.length + ' 回出勤しています');
      return { date: date, weekday: weekdayOf(date), shift: shift, leave: leave, entries: entries, issues: issues };
    });
    return { person: person, days: days, totals: sumDays(days) };
  });

  var stores = storesOf(staff);
  corr.punches.forEach(function (p) { if (p.store && stores.indexOf(p.store) < 0) stores.push(p.store); });
  var storeRows = stores.map(function (store) {
    var t = { store: store, people: 0, workDays: 0, workMin: 0, overtimeMin: 0, supportDays: 0, problems: 0 };
    people.forEach(function (pp) {
      var worked = false;
      pp.days.forEach(function (d) {
        d.entries.forEach(function (e) {
          if (e.store !== store) return;
          worked = true;
          t.workDays++;
          t.workMin += e.workMin || 0;
          t.overtimeMin += e.overtimeMin || 0;
          if (e.support) t.supportDays++;
        });
        if (d.issues.length && (d.entries[0] ? d.entries[0].store : (d.shift ? d.shift.store : pp.person.store)) === store) t.problems += d.issues.length;
      });
      if (worked) t.people++;
    });
    return t;
  });

  var problems = [];
  people.forEach(function (pp) {
    pp.days.forEach(function (d) {
      d.issues.forEach(function (msg) { problems.push({ name: pp.person.name, date: d.date, message: msg }); });
    });
  });

  return {
    ym: ym, settings: settings, staff: staff, stores: stores, people: people, storeRows: storeRows, problems: problems,
    corrections: { applied: corr.applied, errors: corrRead.errors.concat(corr.errors) },
    skipped: punchesRead.skipped, leaveErrors: leavesRead.errors, shiftErrors: shiftsRead.errors,
  };
}

/** 1人の月の合計 */
function sumDays(days) {
  var t = { workDays: 0, workMin: 0, breakMin: 0, overtimeMin: 0, late: 0, early: 0, paidDays: 0, absentDays: 0, supportDays: 0, problems: 0 };
  days.forEach(function (d) {
    if (d.entries.length) t.workDays++;
    d.entries.forEach(function (e) {
      t.workMin += e.workMin || 0;
      t.breakMin += e.breakMin || 0;
      t.overtimeMin += e.overtimeMin || 0;
      if (e.lateMin) t.late++;
      if (e.earlyMin) t.early++;
      if (e.support) t.supportDays++;
    });
    if (d.leave) {
      var rule = LEAVE_TYPES[d.leave.type];
      t.paidDays += rule.paid;
      if (rule.absent) t.absentDays++;
    }
    t.problems += d.issues.length;
  });
  return t;
}

// ---------------------------------------------------------------------------
// シートに書く表・出勤簿
// ---------------------------------------------------------------------------

var SUMMARY_HEADER = ['年月', '名前', '所属店舗', '雇用区分', '出勤日数', '実働', '休憩', '残業（1日8時間超）', '遅刻', '早退', '有給（日）', '欠勤', '応援（他店）', '要確認'];

/** 月次集計シートの行（見出しつき）。時間は '160:30' の文字で書く */
function summaryRows(month) {
  var rows = [SUMMARY_HEADER.slice()];
  rows[0][7] = '残業（1日' + month.settings.standardMinutes / 60 + '時間超）';
  month.people.forEach(function (pp) {
    var t = pp.totals;
    rows.push([formatMonth(month.ym), pp.person.name, pp.person.store, pp.person.type, t.workDays, formatDuration(t.workMin), formatDuration(t.breakMin),
      formatDuration(t.overtimeMin), t.late, t.early, t.paidDays, t.absentDays, t.supportDays, t.problems]);
  });
  return rows;
}

var STORE_HEADER = ['年月', '店舗', '出勤した人数', '延べ出勤日数', '実働の合計', '残業の合計', '応援で来た日数', '要確認'];

function storeSummaryRows(month) {
  var rows = [STORE_HEADER.slice()];
  month.storeRows.forEach(function (s) {
    rows.push([formatMonth(month.ym), s.store, s.people, s.workDays, formatDuration(s.workMin), formatDuration(s.overtimeMin), s.supportDays, s.problems]);
  });
  return rows;
}

var TIMESHEET_HEADER = ['日付', '曜日', '勤務店舗', '予定', '出勤', '退勤', '休憩', '実働', '残業', '区分・メモ'];

/**
 * 1人ぶんの出勤簿（PDF にする表）。
 * 戻り値: { title, info: [[項目, 値]], header, rows: [[...10列]], totals: [[項目, 値]], fileName }
 */
function buildTimesheet(month, name) {
  var pp = month.people.filter(function (x) { return x.person.key === nameKey(name); })[0];
  if (!pp) throw new Error(name + ' さんがスタッフの一覧にいません');
  var rows = [];
  pp.days.forEach(function (d) {
    var md = (+d.date.slice(5, 7)) + '/' + (+d.date.slice(8, 10));
    var plan = d.shift ? formatClock(d.shift.start) + '〜' + formatClock(d.shift.end) : '';
    var notes = [];
    if (d.leave) notes.push(d.leave.type);
    var list = d.entries.length ? d.entries : [null];
    list.forEach(function (e, i) {
      var n = notes.slice();
      if (e) {
        if (e.working) n.push('勤務中');
        if (e.support) n.push('応援');
        if (e.lateMin) n.push('遅刻' + e.lateMin + '分');
        if (e.earlyMin) n.push('早退' + e.earlyMin + '分');
        if (e.corrected) n.push('修正あり');
      }
      if (i === 0) d.issues.forEach(function (msg) { n.push('要確認: ' + msg); });
      rows.push([
        i === 0 ? md : '', i === 0 ? d.weekday : '', e ? e.store : '', i === 0 ? plan : '',
        e && e.inAt != null ? formatClock(minutesFrom(d.date, e.inAt)) : '',
        e && e.outAt != null ? formatClock(minutesFrom(d.date, e.outAt)) : '',
        e && e.breakMin ? formatDuration(e.breakMin) : '',
        e && e.workMin != null ? formatDuration(e.workMin) : '',
        e && e.overtimeMin ? formatDuration(e.overtimeMin) : '',
        n.join('・'),
      ]);
    });
  });
  var t = pp.totals;
  return {
    title: '出勤簿　' + formatMonth(month.ym),
    info: [['氏名', pp.person.name], ['所属店舗', pp.person.store], ['雇用区分', pp.person.type]],
    header: TIMESHEET_HEADER.slice(),
    rows: rows,
    totals: [
      ['出勤日数', t.workDays + '日'], ['実働', formatDuration(t.workMin)], ['休憩', formatDuration(t.breakMin)], ['残業', formatDuration(t.overtimeMin)],
      ['遅刻', t.late + '回'], ['早退', t.early + '回'], ['有給', t.paidDays + '日'], ['欠勤', t.absentDays + '日'], ['応援', t.supportDays + '日'], ['要確認', t.problems + '件'],
    ],
    company: month.settings.company,
    fileName: '出勤簿_' + month.ym + '_' + pp.person.key + '.pdf',
    problems: t.problems,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PUNCH_TYPES: PUNCH_TYPES, LEAVE_TYPES: LEAVE_TYPES, COLUMNS: COLUMNS, SUMMARY_HEADER: SUMMARY_HEADER, STORE_HEADER: STORE_HEADER, TIMESHEET_HEADER: TIMESHEET_HEADER,
    toHalfWidth: toHalfWidth, nameKey: nameKey, leaveTypeOf: leaveTypeOf, parseDateTime: parseDateTime, toDateKey: toDateKey, dayStart: dayStart, parseClock: parseClock,
    formatClock: formatClock, formatDuration: formatDuration, formatDateTime: formatDateTime, formatTime: formatTime, minutesFrom: minutesFrom,
    weekdayOf: weekdayOf, daysInMonth: daysInMonth, formatMonth: formatMonth, readTable: readTable,
    parseStaff: parseStaff, storesOf: storesOf, checkPunch: checkPunch, parsePunches: parsePunches, parseLeaves: parseLeaves,
    parseShifts: parseShifts, parseCorrections: parseCorrections, validateCorrection: validateCorrection,
    parseSettings: parseSettings, resolveSettings: resolveSettings, isManager: isManager,
    applyCorrections: applyCorrections, buildWorkdays: buildWorkdays, evaluateDay: evaluateDay, buildMonth: buildMonth, sumDays: sumDays,
    summaryRows: summaryRows, storeSummaryRows: storeSummaryRows, buildTimesheet: buildTimesheet,
  };
}
