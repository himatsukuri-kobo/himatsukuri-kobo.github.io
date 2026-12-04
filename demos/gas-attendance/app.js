// 複数店舗の勤怠管理（GAS）の静的デモ。
// 集計・打刻の確認・修正の当て方・出勤簿の表は、本物の src/Attendance.js（lib/Attendance.js に同じものを置いている）の関数をそのまま呼ぶ。
// サンプルデータも本物の scripts/sample.js（lib/Sample.js）で作る。
// GAS の API（フォーム送信トリガー・シートの保護・PDF の書き出し）の部分だけを、この画面の中のまねに置きかえている。
import { createApp, h, esc, latency, a4Viewer, printPage } from './sheetkit.js';

/* global generateSample, buildMonth, summaryRows, storeSummaryRows, buildTimesheet, checkPunch, parseStaff, storesOf, PUNCH_TYPES, LEAVE_TYPES,
   formatDateTime, parseDateTime, parseClock, formatClock, validateCorrection, nameKey, applyCorrections, parsePunches, parseCorrections,
   parseSettings, resolveSettings, isManager, formatMonth, toDateKey, weekdayOf, daysInMonth, toHalfWidth */

const TODAY = '2026-11-28'; // デモの「今日」（サンプルは 2026年11月。打刻は 11/27 まで入っている）
const SHEET = { SUMMARY: '月次集計', TIMESHEET: '出勤簿', STORE: '店舗別', PUNCH: '打刻', CORRECTION: '修正記録', LEAVE: '休暇', SHIFT: 'シフト', STAFF: 'スタッフ', SETTINGS: '設定' };
const USERS = { manager: 'tencho@example.com', staff: 'kenta.takahashi@example.com' };
const PROTECT_MSG = '保護されているシートです。\n「修正記録」「打刻」「スタッフ」「設定」は、設定シートの「管理者のメール」に入っている人だけが直せます（本物ではシートの保護で、ほかの人は編集できません）。\n\nツールバーの「操作する人」を「店長（管理者）」にすると試せます。';

const pad2 = (n) => (n < 10 ? '0' : '') + n;
const clockNow = () => { const d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); };
const nowStamp = () => TODAY.replace(/-/g, '/') + ' ' + clockNow();
const md = (key) => (+key.slice(5, 7)) + '/' + (+key.slice(8, 10));

// ---------------------------------------------------------------------------
// シートの中身（GAS の getValues() と同じ2次元配列で持つ）
// ---------------------------------------------------------------------------
const sample = generateSample();
const S = {
  staff: sample.staff, punches: sample.punches, leaves: sample.leaves, shifts: sample.shifts, corrections: sample.corrections, settings: sample.settings,
  role: 'manager', storeFilter: '', selected: '佐藤 美咲', pdfs: [], newPunches: 0,
};
const FIRST_NEW = S.punches.length; // これより後ろの行が、デモで打刻した行
const user = () => USERS[S.role];
const settingsNow = () => resolveSettings(parseSettings(S.settings));
const canEdit = () => isManager(user(), settingsNow());
const month = () => buildMonth({
  staffValues: S.staff, punchValues: S.punches, leaveValues: S.leaves, shiftValues: S.shifts, correctionValues: S.corrections, settingsValues: S.settings,
}, sample.ym, { today: TODAY });
const staffList = () => parseStaff(S.staff);

// ---------------------------------------------------------------------------
// 左: 打刻フォーム（本物は Google フォーム。送るとフォーム送信トリガーが onPunchSubmit を動かす）
// ---------------------------------------------------------------------------
const clockEl = h('div', { class: 'at-clock' });
setInterval(() => { clockEl.innerHTML = esc(clockNow().slice(0, 5)) + '<small>' + md(TODAY) + '（' + weekdayOf(TODAY) + '）デモの日付</small>'; }, 1000);
clockEl.innerHTML = esc(clockNow().slice(0, 5)) + '<small>' + md(TODAY) + '（' + weekdayOf(TODAY) + '）デモの日付</small>';

const storeSel = h('select', { 'aria-label': '店舗' });
const nameSel = h('select', { 'aria-label': '名前' });
let punchType = '';
const typeBtns = PUNCH_TYPES.map((t) => h('button', { type: 'button', class: 'at-type', onclick: () => { punchType = t; syncTypes(); } }, t));
const syncTypes = () => typeBtns.forEach((b) => b.classList.toggle('on', b.textContent === punchType));
const typeErr = h('div', { class: 'at-hint', style: { color: '#d93025' }, hidden: true }, '打刻の種類を選んでください');
const submitBtn = h('button', { type: 'button', class: 'at-submit', onclick: () => submitPunch() }, '送信');
const resultEl = h('div', { class: 'at-card at-result', hidden: true });

function fillFormChoices() {
  const staff = staffList().filter((s) => s.active);
  const stores = storesOf(staff);
  const keepStore = storeSel.value;
  const keepName = nameSel.value;
  storeSel.innerHTML = '';
  stores.forEach((s) => storeSel.append(h('option', {}, s)));
  storeSel.value = stores.includes(keepStore) ? keepStore : stores[0];
  nameSel.innerHTML = '';
  // 自分の店舗の人を先に、ほかの店舗の人（応援）をあとに
  const here = staff.filter((s) => s.store === storeSel.value);
  const other = staff.filter((s) => s.store !== storeSel.value);
  nameSel.append(h('optgroup', { label: storeSel.value + 'の人' }, ...here.map((s) => h('option', {}, s.name))));
  nameSel.append(h('optgroup', { label: 'ほかの店舗の人（応援）' }, ...other.map((s) => h('option', {}, s.name))));
  nameSel.value = staff.some((s) => s.name === keepName) ? keepName : here[0].name;
}
storeSel.addEventListener('change', fillFormChoices);

const leftEl = h('div', { class: 'at-left' },
  resultEl,
  h('div', { class: 'at-card at-head' },
    h('div', { class: 'at-title' }, 'ベーカリー こむぎ 打刻フォーム'),
    h('div', { class: 'at-desc' }, 'お店の共用パソコン・タブレットから、出勤・退勤・休憩のたびに送ります。送った時刻が打刻の時刻になります。'),
    clockEl),
  h('div', { class: 'at-card' }, h('div', { class: 'at-q' }, h('div', { class: 'at-label' }, '店舗 ', h('span', { class: 'at-req' }, '*')), storeSel)),
  h('div', { class: 'at-card' }, h('div', { class: 'at-q' }, h('div', { class: 'at-label' }, '名前 ', h('span', { class: 'at-req' }, '*')), nameSel,
    h('div', { class: 'at-hint' }, 'ほかの店舗の人を選ぶと「応援」として数えます。退職した人は選べません（スタッフシートから選択肢を作る）。'))),
  h('div', { class: 'at-card' }, h('div', { class: 'at-q' }, h('div', { class: 'at-label' }, '打刻の種類 ', h('span', { class: 'at-req' }, '*')), h('div', { class: 'at-types' }, ...typeBtns), typeErr)),
  h('div', { class: 'at-actions' }, submitBtn),
  h('div', { class: 'at-foot' }, 'フォーム風の画面（デモ）。本物は Google フォームの回答がシートに入り、フォーム送信トリガーが確かめて「打刻」シートに1行足します。'),
);

let submitting = false;
async function submitPunch() {
  if (submitting || app.isBusy()) return;
  if (!punchType) { typeErr.hidden = false; return; }
  typeErr.hidden = true;
  submitting = true;
  submitBtn.disabled = true;
  submitBtn.textContent = '送信しています…';
  try {
    await latency(200, 350); // フォームの送信
    const values = { at: nowStamp(), store: storeSel.value, name: nameSel.value, type: punchType };
    await app.run(async () => {
      await latency(150, 300); // フォーム送信トリガー（onPunchSubmit）
      const r = checkPunch(values, staffList());
      S.punches.push([formatDateTime(r.punch.at), values.store, values.name, values.type, r.message]);
      S.newPunches++;
      app.setTabBadge(SHEET.PUNCH, S.newPunches);
      showResult(r, values);
      app.refresh();
      return true;
    });
    punchType = '';
    syncTypes();
  } finally {
    submitting = false;
    submitBtn.disabled = false;
    submitBtn.textContent = '送信';
  }
}

function showResult(r, v) {
  const m = month();
  const pp = m.people.find((p) => p.person.name === r.punch.name);
  const today = pp ? pp.days.find((d) => d.date === TODAY) : null;
  const e = today && today.entries[today.entries.length - 1];
  const lines = [];
  if (r.ok) {
    if (e && e.support) lines.push('所属は ' + pp.person.store + ' なので、' + v.store + ' への「応援」として数えます。');
    if (e && e.lateMin && v.type === '出勤') lines.push('予定（' + formatClock(e.plan.start) + '）より ' + e.lateMin + '分遅れたので「遅刻」に数えます。');
    if (e && e.outAt != null) lines.push('今日の実働 ' + Math.floor(e.workMin / 60) + '時間' + (e.workMin % 60) + '分' + (e.overtimeMin ? '（残業 ' + e.overtimeMin + '分）' : '') + '。');
    if (today && today.issues.length) lines.push('要確認: ' + today.issues.join(' / '));
  }
  resultEl.hidden = false;
  resultEl.className = 'at-card at-result' + (r.ok ? '' : ' bad');
  resultEl.innerHTML = '';
  resultEl.append(
    h('b', {}, r.ok ? '打刻しました: ' + v.name + ' ' + v.type + ' ' + v.at.slice(11, 16) : '打刻を受け付けましたが、集計には入りません'),
    h('p', {}, r.ok ? '「打刻」シートの最後の行に入りました。' : '理由: ' + r.message + '（「打刻」シートの確認欄に残ります）'),
    ...lines.map((t) => h('p', {}, t)),
  );
}

// ---------------------------------------------------------------------------
// 修正・休暇のダイアログ（本物は HtmlService のダイアログ。管理者だけが開ける）
// ---------------------------------------------------------------------------
function field(label, el, opts) {
  return h('label', { class: opts && opts.full ? 'full' : '' }, label, el, opts && opts.hint ? h('span', { class: 'at-hint' }, opts.hint) : null);
}
const dateOptions = () => daysInMonth(sample.ym).filter((d) => d <= TODAY).map((d) => h('option', { value: d }, md(d) + '（' + weekdayOf(d) + '）'));

async function openCorrection(pre) {
  if (!canEdit()) { await app.alert('打刻を修正する', '打刻を直せるのは、設定シートの「管理者のメール」に入っている人だけです。店長に頼んでください。\n\n（デモ: ツールバーの「操作する人」を「店長（管理者）」にすると試せます）'); return; }
  pre = pre || {};
  const staff = staffList().filter((s) => s.active);
  const nameIn = h('select', {}, ...staff.map((s) => h('option', {}, s.name)));
  const dateIn = h('select', {}, ...dateOptions());
  const typeIn = h('select', {}, ...PUNCH_TYPES.map((t) => h('option', {}, t)));
  const beforeIn = h('select', {});
  const afterIn = h('input', { type: 'text', placeholder: '例: 21:05' });
  const reasonIn = h('textarea', { placeholder: '例: 退勤の押し忘れ。本人と 21:05 に上がったことを確認' });
  const err = h('div', { class: 'at-form-err' });
  nameIn.value = pre.name || S.selected;
  dateIn.value = pre.date || TODAY;
  typeIn.value = pre.type || '退勤';
  const fillBefore = () => {
    const key = nameKey(nameIn.value);
    const list = parsePunches(S.punches).punches.filter((p) => p.key === key && p.type === typeIn.value && toDateKey(p.at) === dateIn.value);
    beforeIn.innerHTML = '';
    beforeIn.append(h('option', { value: '' }, '打刻なし（押し忘れを足す）'));
    list.forEach((p) => beforeIn.append(h('option', { value: formatDateTime(p.at).slice(11, 16).replace(/^0/, '') }, formatDateTime(p.at).slice(11, 19) + ' の打刻')));
    if (list.length === 1 && pre.useExisting !== false) beforeIn.value = beforeIn.options[1].value;
  };
  [nameIn, dateIn, typeIn].forEach((el) => el.addEventListener('change', fillBefore));
  fillBefore();
  const saveBtn = h('button', { type: 'button', class: 'sk-btn primary' }, '修正記録に残す');
  const body = h('div', { class: 'at-form' },
    field('名前', nameIn), field('日付', dateIn), field('打刻の種類', typeIn, { full: true }),
    field('修正前', beforeIn, { hint: '直す打刻。押し忘れなら「打刻なし」' }),
    field('修正後の時刻', afterIn, { hint: '空にすると、その打刻を消す。夜をまたぐときは 25:30' }),
    field('理由（必須）', reasonIn, { full: true, hint: '修正記録にそのまま残ります。だれが・いつ直したかも自動で残ります' }),
    err,
    h('div', { class: 'at-form-foot' }, h('button', { type: 'button', class: 'sk-btn', onclick: (e) => e.target.closest('.sk-modal')._close(null) }, 'キャンセル'), saveBtn),
  );
  saveBtn.addEventListener('click', async () => {
    const c = { name: nameIn.value, date: dateIn.value, type: typeIn.value, before: parseClock(beforeIn.value), after: parseClock(afterIn.value), reason: toHalfWidth(reasonIn.value) };
    if (afterIn.value.trim() && c.after == null) { err.textContent = '修正後の時刻が読めません（例: 21:05）'; return; }
    let msg = validateCorrection(c);
    if (!msg) {
      // Main.js の saveCorrection と同じ: 当てられるか先に確かめる
      const trial = applyCorrections(parsePunches(S.punches).punches,
        parseCorrections(S.corrections).corrections.concat([Object.assign({ key: nameKey(c.name), at: Date.now(), row: 0 }, c)]), staffList());
      const mine = trial.errors.filter((x) => x.row === 0);
      if (mine.length) msg = mine[0].message;
    }
    if (msg) { err.textContent = msg; return; }
    body.closest('.sk-modal')._close(c);
  });
  const c = await app.modal({ title: '打刻を修正する（管理者）', body });
  if (!c) return;
  await app.run(async () => {
    await latency();
    S.corrections.push([nowStamp(), user(), c.name, c.date.replace(/-/g, '/'), c.type, beforeIn.value, afterIn.value.trim(), c.reason]);
    S.selected = c.name;
    app.refresh();
    return true;
  });
  app.setSheet(SHEET.TIMESHEET);
  app.toast(c.name + ' さんの ' + md(c.date) + ' の' + c.type + 'を直しました。修正記録に理由つきで残り、打刻シートそのものは書きかえていません。', '打刻の修正');
}

async function openLeave(pre) {
  pre = pre || {};
  const staff = staffList().filter((s) => s.active);
  const nameIn = h('select', {}, ...staff.map((s) => h('option', {}, s.name)));
  const dateIn = h('select', {}, ...daysInMonth(sample.ym).map((d) => h('option', { value: d }, md(d) + '（' + weekdayOf(d) + '）')));
  const typeIn = h('select', {}, ...Object.keys(LEAVE_TYPES).map((t) => h('option', {}, t)));
  const memoIn = h('input', { type: 'text', placeholder: '例: 通院' });
  nameIn.value = pre.name || S.selected;
  dateIn.value = pre.date || '2026-11-30';
  if (pre.type) typeIn.value = pre.type;
  const body = h('div', { class: 'at-form' }, field('名前', nameIn), field('日付', dateIn), field('区分', typeIn), field('メモ', memoIn),
    h('div', { class: 'at-form-foot' },
      h('button', { type: 'button', class: 'sk-btn', onclick: (e) => e.target.closest('.sk-modal')._close(null) }, 'キャンセル'),
      h('button', { type: 'button', class: 'sk-btn primary', onclick: (e) => e.target.closest('.sk-modal')._close(true) }, '休暇シートに足す')));
  if (!(await app.modal({ title: '休暇を登録する', body }))) return;
  S.leaves.push([dateIn.value.replace(/-/g, '/'), nameIn.value, typeIn.value, memoIn.value]);
  S.selected = nameIn.value;
  app.refresh();
  app.setSheet(SHEET.TIMESHEET);
  app.toast(nameIn.value + ' さんの ' + md(dateIn.value) + ' を「' + typeIn.value + '」にしました。出勤簿と月次集計に反映されます。', '休暇');
}

// ---------------------------------------------------------------------------
// 出勤簿の PDF（本物は一時シートに表を書いて A4 の PDF にし、Google ドライブに置く）
// ---------------------------------------------------------------------------
function pageHtml(t) {
  const row = (r) => {
    const we = r[1] === '土' || r[1] === '日';
    return '<tr' + (we ? ' class="we"' : '') + '>' + r.map((v, i) => '<td class="' + (i >= 4 && i <= 8 ? 'r' : '') + (i === 9 && /要確認/.test(v) ? ' bad' : '') + '" title="' + esc(v) + '">' + esc(v) + '</td>').join('') + '</tr>';
  };
  return '<div class="ts-page">' +
    '<div class="ts-head"><div class="ts-title">' + esc(t.title) + '</div><div class="ts-company">' + esc(t.company) + '</div></div>' +
    '<div class="ts-info">' + t.info.map((kv) => '<span><b>' + esc(kv[0]) + '</b>' + esc(kv[1]) + '</span>').join('') + '</div>' +
    '<table><colgroup><col style="width:44px"><col style="width:26px"><col style="width:74px"><col style="width:76px"><col style="width:42px"><col style="width:42px"><col style="width:40px"><col style="width:40px"><col style="width:40px"><col></colgroup>' +
    '<thead><tr>' + t.header.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' + t.rows.map(row).join('') + '</tbody></table>' +
    '<div class="ts-totals">' + t.totals.map((kv) => '<div><b>' + esc(kv[0]) + '</b><span>' + esc(kv[1]) + '</span></div>').join('') + '</div>' +
    '<div class="ts-sign"><div><span>本人の確認</span><i></i></div><div><span>店長の確認</span><i></i></div></div>' +
    '<div class="ts-note">残業は1日の実働が所定（' + settingsNow().standardMinutes / 60 + '時間）を超えた分。時刻の秒は切り捨て。「修正あり」の日は修正記録に理由が残っています。</div>' +
    '</div>';
}
let pageCss = '';
fetch('app.css').then((r) => r.text()).then((t) => { pageCss = t.slice(t.indexOf('/* ---- 出勤簿（A4） ---- */')); }).catch(() => {});

function openPdf(i) {
  const f = S.pdfs[i];
  if (!f) return;
  const html = pageHtml(f.sheet);
  const page = h('div', { html }).firstChild;
  const viewer = a4Viewer(page, { fileName: f.sheet.fileName, note: 'A4 縦（本物は一時シートを PDF に書き出して Google ドライブに置く）', onPrint: () => printPage(f.sheet.fileName, html, pageCss) });
  app.modal({ title: f.sheet.fileName, body: viewer, wide: true, bare: true });
}

async function makePdfs(names) {
  const r = await app.run(async () => {
    await latency(300, 500);
    const m = month();
    const made = names.map((n) => {
      const sheet = buildTimesheet(m, n);
      S.pdfs.unshift({ sheet, at: nowStamp() });
      return sheet;
    });
    renderFiles();
    return made;
  });
  if (!r) return;
  if (r.length === 1) openPdf(0);
  else { app.openRight('files'); app.toast(formatMonth(sample.ym) + ' の出勤簿を ' + r.length + ' 人ぶん作りました（右のパネル）。', '出勤簿'); }
}
const pdfThisPerson = () => makePdfs([S.selected]);
const pdfAll = () => makePdfs(month().people.filter((p) => p.totals.workDays || p.totals.paidDays).map((p) => p.person.name));

const filesList = h('div', {});
const filesEmpty = h('div', { class: 'sk-empty' }, 'まだ PDF はありません。', h('br'), 'メニューの「勤怠 → 出勤簿の PDF を作る」を試してください。');
const filesEl = h('div', {}, h('div', { class: 'sk-note-sim' }, '本物では Google ドライブ（設定シートの「PDF保存フォルダID」のフォルダ）に PDF ができます。ここでは作った PDF の一覧を出します。'), filesEmpty, filesList);
function renderFiles() {
  filesEmpty.hidden = S.pdfs.length > 0;
  filesList.innerHTML = '';
  S.pdfs.forEach((f, i) => filesList.append(h('div', { class: 'at-file' },
    h('span', { class: 'pdf' }, 'PDF'), h('div', {}, f.sheet.fileName, h('br'), h('small', {}, f.at + (f.sheet.problems ? '・要確認 ' + f.sheet.problems + '件' : ''))),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: () => openPdf(i) }, '開く'))));
  if (app) app.setBadge('files', S.pdfs.length);
}

// ---------------------------------------------------------------------------
// シートの描き方
// ---------------------------------------------------------------------------
const hdr = (cells) => ({ cls: 'sk-hdr', cells });
const num = (v) => ({ text: String(v), cls: 'num' });
const guessType = (msg) => (/退勤/.test(msg) ? '退勤' : /休憩終了/.test(msg) ? '休憩終了' : /休憩開始/.test(msg) ? '休憩開始' : '出勤');
const fixBtn = (p) => h('button', { type: 'button', class: 'sk-tbtn', onclick: () => {
  if (/シフトがあります/.test(p.message)) { openLeave({ name: p.name, date: p.date, type: '欠勤' }); return; }
  openCorrection({ name: p.name, date: p.date, type: guessType(p.message), useExisting: false });
} }, /シフトがあります/.test(p.message) ? '休暇か欠勤を登録する' : '修正する');

function problemList(m, only) {
  const list = m.problems.filter((p) => !only || p.name === only);
  if (!list.length) return h('span', { class: 'at-ok' }, '要確認の打刻はありません');
  return h('div', { class: 'at-problems' }, ...list.map((p) => h('div', { class: 'at-problem' }, h('b', {}, md(p.date)), p.name, '：', p.message, fixBtn(p))));
}

function renderSummary() {
  const m = month();
  const rows = summaryRows(m);
  const out = [hdr(rows[0])];
  rows.slice(1).forEach((r) => {
    if (S.storeFilter && r[2] !== S.storeFilter) return;
    const bad = r[13] > 0;
    out.push({
      cellStyle: bad ? 'background:#fce8e6;' : '',
      cells: r.map((v, c) => {
        if (c === 1) return { text: v, cls: 'link', onClick: () => { S.selected = v; app.setSheet(SHEET.TIMESHEET); } };
        if (c >= 4) return Object.assign(num(v), c === 13 && bad ? { style: 'color:#c5221f;font-weight:700' } : c === 7 && v !== '0:00' ? { style: 'color:#b06000' } : {});
        return { text: v };
      }),
    });
  });
  const chips = ['', ...m.stores].map((s) => h('button', { type: 'button', class: 'at-chip' + (S.storeFilter === s ? ' on' : ''), onclick: () => { S.storeFilter = s; app.refresh(); } }, s || '全店舗'));
  return {
    cols: [84, 92, 96, 76, 64, 64, 58, 136, 44, 44, 78, 44, 96, 56], rows: out, frozen: 1, minRows: 18,
    top: h('div', { class: 'at-top' }, ...chips, h('span', {}, '名前をクリックするとその人の出勤簿。赤い行は「要確認」（打刻漏れなど）があります。'), problemList(m)),
  };
}

function renderTimesheet() {
  const m = month();
  if (!m.people.some((p) => p.person.name === S.selected)) S.selected = m.people[0].person.name;
  const t = buildTimesheet(m, S.selected);
  const sel = h('select', { class: 'at-select', 'aria-label': 'スタッフ' }, ...m.people.map((p) => h('option', {}, p.person.name)));
  sel.value = S.selected;
  sel.addEventListener('change', () => { S.selected = sel.value; app.refresh(); });
  const out = [hdr(t.header)];
  t.rows.forEach((r) => {
    const we = r[1] === '土' || r[1] === '日';
    const bad = /要確認/.test(r[9]);
    out.push({
      cellStyle: bad ? 'background:#fce8e6;' : we ? 'background:#f6f8f8;' : '',
      cells: r.map((v, c) => (c >= 4 && c <= 8 ? num(v) : c === 9 ? { text: v, title: v, style: bad ? 'color:#c5221f' : /修正あり|勤務中/.test(v) ? 'color:#0f766e' : '' } : { text: v, cls: c === 1 ? 'ctr' : '' })),
    });
  });
  out.push({ cells: [] });
  out.push({ cells: [{ text: '合計', style: 'font-weight:700' }, '', ...t.totals.slice(0, 8).map((kv) => ({ text: kv[0] + ' ' + kv[1], style: 'font-weight:700' }))] });
  const pp = m.people.find((p) => p.person.name === S.selected);
  return {
    cols: [56, 40, 96, 100, 56, 56, 56, 56, 56, 330], rows: out, frozen: 1, minRows: 34,
    top: h('div', { class: 'at-top' }, sel, h('span', {}, pp.person.store + '・' + pp.person.type + '　' + formatMonth(m.ym) + '　予定はシフト（なければ始業・終業）'),
      h('button', { type: 'button', class: 'sk-tbtn primary', onclick: pdfThisPerson }, 'この人の出勤簿を PDF にする'),
      h('button', { type: 'button', class: 'sk-tbtn', onclick: () => openCorrection({ name: S.selected }) }, '打刻を修正する'),
      problemList(m, S.selected)),
  };
}

function renderStore() {
  const m = month();
  const rows = storeSummaryRows(m);
  return {
    cols: [84, 110, 96, 96, 90, 90, 104, 64], rows: [hdr(rows[0])].concat(rows.slice(1).map((r) => ({ cells: r.map((v, c) => (c >= 2 ? num(v) : { text: v })) }))), frozen: 1,
    top: h('div', { class: 'at-top' }, '店舗ごとの合計。「応援で来た日数」は、ほかの店舗に所属する人がその店舗で働いた日の数です。'),
  };
}

function renderPunch() {
  const v = S.punches;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const bad = v[r][4] !== 'OK';
    rows.push({ cellStyle: bad ? 'background:#fce8e6;' : r >= FIRST_NEW ? 'background:#e6f4ea;' : '', cells: v[r].map((x, c) => ({ text: x, style: c === 4 && bad ? 'color:#c5221f;font-weight:700' : '' })) });
  }
  return {
    cols: [150, 110, 100, 90, 220], rows, frozen: 1,
    top: h('div', { class: 'at-top' }, h('span', { class: 'at-lock' }, '保護: 管理者だけが直せる'),
      'フォームから届いた打刻（いちばん下が新しい）。確認欄がエラーの行は集計に入りません。打刻そのものは直さず、間違いは「修正記録」で直します。',
      h('button', { type: 'button', class: 'sk-tbtn', onclick: () => app.select(rows.length - 1, 0, { scroll: true }) }, 'いちばん下へ')),
  };
}

function renderCorrection() {
  const v = S.corrections;
  const m = month();
  const errs = m.corrections.errors;
  return {
    cols: [150, 200, 90, 90, 80, 64, 64, 460], rows: [hdr(v[0])].concat(v.slice(1).map((r) => ({ cells: r.map((x, c) => ({ text: x, title: c === 7 ? x : null })) }))), frozen: 1, minRows: 16,
    top: h('div', { class: 'at-top' }, h('span', { class: 'at-lock' }, '保護: 管理者だけが直せる'),
      'だれが・いつ・どの打刻を・なぜ直したか。メニューの「打刻を修正する」から足します（理由は必須）。',
      h('button', { type: 'button', class: 'sk-tbtn primary', onclick: () => openCorrection() }, '打刻を修正する…'),
      errs.length ? h('span', { style: { color: '#c5221f' } }, '当てられなかった修正: ' + errs.map((e) => e.row + '行目 ' + e.message).join(' / ')) : null),
  };
}

function simpleSheet(values, cols, top) {
  return { cols, rows: [hdr(values[0])].concat(values.slice(1).map((r) => ({ cells: r.map((x) => ({ text: x })) }))), frozen: 1, minRows: 20, top };
}
const renderLeave = () => simpleSheet(S.leaves, [100, 100, 130, 260], h('div', { class: 'at-top' }, '有給（全日は1日・半休は0.5日）と欠勤。午前半休の日は遅刻、午後半休の日は早退に数えません。',
  h('button', { type: 'button', class: 'sk-tbtn primary', onclick: () => openLeave() }, '休暇を登録する…')));
const renderShift = () => simpleSheet(S.shifts, [100, 100, 110, 64, 64], h('div', { class: 'at-top' }, '予定のシフト（なくても動きます）。あれば遅刻・早退の基準になり、シフトがあるのに打刻がない日を「要確認」にします。'));

function renderStaff() {
  const v = S.staff;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    rows.push({
      cellStyle: v[r][3] === '退職' ? 'color:#9aa0a6;' : '',
      cells: v[r].map((x, c) => (c === 3 ? {
        text: x, edit: { type: 'select', options: ['在籍', '退職'], value: x },
        onEdit: (val) => { if (!canEdit()) return PROTECT_MSG; S.staff[r][3] = val; fillFormChoices(); app.toast(v[r][0] + ' さんを「' + val + '」にしました。打刻フォームの名前の選択肢も更新しました。', 'スタッフ'); return ''; },
      } : { text: x })),
    });
  }
  return {
    cols: [100, 110, 80, 70, 56, 56, 230], rows, frozen: 1, minRows: 20,
    top: h('div', { class: 'at-top' }, h('span', { class: 'at-lock' }, '保護: 管理者だけが直せる'), '状態を「退職」にすると、打刻フォームの選択肢から消えます（D列を選んで変えられます）。'),
  };
}

function renderSettings() {
  const v = S.settings;
  const rows = [hdr(v[0])];
  for (let r = 1; r < v.length; r++) {
    const key = v[r][0];
    const numeric = typeof v[r][1] === 'number';
    rows.push({
      cells: [{ text: key, style: 'font-weight:600' }, {
        text: v[r][1], cls: numeric ? 'num' : '', edit: { type: numeric ? 'number' : 'text', value: v[r][1] },
        onEdit: (val) => { if (!canEdit()) return PROTECT_MSG; S.settings[r][1] = val; const e = settingsNow().errors; return e.length ? e.join('\n') : ''; },
      }, { text: v[r][2], cls: 'muted' }],
    });
  }
  return {
    cols: [180, 320, 470], rows, frozen: 1, minRows: 16,
    top: h('div', { class: 'at-top' }, h('span', { class: 'at-lock' }, '保護: 管理者だけが直せる'), '「1日の所定労働時間」「遅刻・早退の猶予（分）」を変えると、月次集計と出勤簿がすぐ変わります。'),
  };
}

// ---------------------------------------------------------------------------
// ツールバー（操作する人）
// ---------------------------------------------------------------------------
const roleInput = h('input', { type: 'checkbox', 'aria-label': '店長（管理者）として操作', checked: true });
const roleLabel = h('span', {}, '');
const roleSwitch = h('label', { class: 'sk-switch', title: '本物では、Google アカウントで「だれが操作しているか」が決まります' }, roleInput, h('span', { class: 'sk-knob' }), roleLabel);
const syncRole = () => { roleInput.checked = S.role === 'manager'; roleLabel.textContent = '操作する人: ' + (S.role === 'manager' ? '店長（管理者）' : 'スタッフ（高橋さん）'); };
roleInput.addEventListener('change', () => {
  S.role = roleInput.checked ? 'manager' : 'staff';
  syncRole();
  app.toast(S.role === 'manager' ? '店長（' + USERS.manager + '）として操作します。修正記録・設定・スタッフを直せます。' : 'スタッフ（' + USERS.staff + '）として操作します。修正記録・設定・スタッフ・打刻は直せません（保護）。', '操作する人');
});

// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
let app = null;
app = createApp({
  repo: 'gas-attendance',
  docTitle: '勤怠（4店舗・デモ）',
  menus: [{
    label: '勤怠',
    items: [
      { label: '今月の集計を更新する', run: async () => { await app.run(() => latency()); app.setSheet(SHEET.SUMMARY); app.toast(formatMonth(sample.ym) + ' の集計を更新しました。要確認 ' + month().problems.length + ' 件。', '勤怠'); } },
      '-',
      { label: '出勤簿の PDF を作る（選んでいる人）', run: pdfThisPerson },
      { label: '11月の出勤簿を全員ぶん PDF にする', run: pdfAll },
      '-',
      { label: '打刻を修正する…（管理者）', run: () => openCorrection() },
      { label: '休暇を登録する…', run: () => openLeave() },
      '-',
      { label: '打刻フォームを作る', run: () => app.alert('打刻フォームを作る', '本物では、スタッフシートから「店舗」「名前」の選択肢を作った Google フォームができ、このスプレッドシートにつながります。\n\nデモでは、左の「打刻フォーム」がそのかわりです。') },
      { label: 'フォーム送信時の取り込みをオンにする', run: () => app.alert('フォーム送信時の取り込み', 'オンになっています。フォームから打刻が届くと、名前・店舗・種類を確かめて「打刻」シートに1行足します（一覧にない名前・退職した人はエラーとして残します）。') },
    ],
  }],
  sheets: [
    { name: SHEET.SUMMARY, render: renderSummary },
    { name: SHEET.TIMESHEET, render: renderTimesheet },
    { name: SHEET.STORE, render: renderStore },
    { name: SHEET.PUNCH, render: renderPunch },
    { name: SHEET.CORRECTION, render: renderCorrection },
    { name: SHEET.LEAVE, render: renderLeave },
    { name: SHEET.SHIFT, render: renderShift },
    { name: SHEET.STAFF, render: renderStaff },
    { name: SHEET.SETTINGS, render: renderSettings },
  ],
  onSheetChange: (name) => { if (name === SHEET.PUNCH && app) { S.newPunches = 0; app.setTabBadge(SHEET.PUNCH, 0); } },
  toolbar: [
    roleSwitch,
    h('span', { class: 'sk-sp' }),
    h('button', { type: 'button', class: 'sk-tbtn', onclick: () => openCorrection() }, '打刻を修正する'),
    h('button', { type: 'button', class: 'sk-tbtn primary', onclick: pdfAll }, '全員の出勤簿を PDF にする'),
  ],
  left: { label: '打刻フォーム', el: leftEl, dockMin: 900 },
  right: { toggleLabel: '作った出勤簿', tabs: [{ id: 'files', label: '作った出勤簿（Google ドライブ）', el: filesEl }], dockMin: 1500 },
});
fillFormChoices();
syncRole();
renderFiles();
