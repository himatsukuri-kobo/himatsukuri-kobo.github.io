/**
 * サンプルデータを作る（架空のパン屋チェーン「ベーカリー こむぎ」4店舗・スタッフ13人、2026年11月）。
 *
 * - 乱数の種を固定しているので、何度作っても同じ中身になる
 * - Node（scripts/generate-sample-data.js）と、ブラウザのデモ（site/demos/gas-attendance/lib/Sample.js）の両方で使う
 * - 戻り値は、どれもシートの getValues() と同じ2次元配列（1行目が見出し）
 *
 * わざと入れてある「それらしい出来事」:
 *   退勤の押し忘れ（1件は修正済み・1件はそのまま）、休憩終了の押し忘れ、打刻の時刻の間違い（修正済み）、
 *   他店への応援、遅刻、有給（全日・午前半休）、欠勤、シフトがあるのに打刻がない日、退職したスタッフ
 */

var SAMPLE_YM = '2026-11';
var SAMPLE_LAST_DAY = 27; // 打刻はこの日まで（デモの「今日」は 11/28）

var SAMPLE_STAFF = [
  // 名前, 所属店舗, 雇用区分, 状態, 始業, 終業, メール, 勤務する曜日（0=日）, 休憩（分）
  ['佐藤 美咲', '駅前店', '社員', '在籍', '9:00', '18:00', 'misaki.sato@example.com', [1, 2, 3, 5, 6], 60],
  ['高橋 健太', '駅前店', 'パート', '在籍', '10:00', '15:00', '', [1, 2, 4, 5], 0],
  ['小林 陽菜', '駅前店', 'アルバイト', '在籍', '17:00', '21:00', '', [0, 3, 5, 6], 0],
  ['田中 直樹', 'さくら通り店', '社員', '在籍', '8:30', '17:30', 'naoki.tanaka@example.com', [0, 1, 2, 4, 5], 60],
  ['伊藤 さくら', 'さくら通り店', 'パート', '在籍', '9:00', '14:00', '', [1, 3, 4, 6], 0],
  ['渡辺 翔', 'さくら通り店', 'アルバイト', '在籍', '16:00', '21:00', '', [2, 5, 6, 0], 0],
  ['山本 由紀', '港町店', '社員', '在籍', '9:00', '18:00', 'yuki.yamamoto@example.com', [1, 3, 4, 5, 6], 60],
  ['中村 大輔', '港町店', 'パート', '在籍', '11:00', '16:00', '', [0, 2, 3, 5], 0],
  ['加藤 結衣', '港町店', 'アルバイト', '在籍', '10:00', '19:00', '', [0, 6], 60],
  ['吉田 恵', '北口店', '社員', '在籍', '7:00', '16:00', 'megumi.yoshida@example.com', [0, 2, 3, 4, 6], 60],
  ['山田 拓海', '北口店', 'パート', '在籍', '6:00', '11:00', '', [1, 2, 4, 6], 0],
  ['松本 杏', '北口店', 'アルバイト', '在籍', '17:00', '22:00', '', [1, 3, 5], 0],
  ['井上 誠', '港町店', 'アルバイト', '退職', '', '', '', [], 0],
];

/** 決まった種から同じ並びの乱数を出す（mulberry32） */
function sampleRandom(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateSample() {
  var rnd = sampleRandom(20261128);
  var between = function (min, max) { return min + Math.floor(rnd() * (max - min + 1)); };
  var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  var clock = function (m) { return Math.floor(m / 60) + ':' + p2(m % 60); };
  var toMin = function (s) { var x = s.split(':'); return +x[0] * 60 + +x[1]; };
  var dateStr = function (d) { return '2026/11/' + p2(d); };
  var stamp = function (d, min, sec) { return dateStr(d) + ' ' + p2(Math.floor(min / 60)) + ':' + p2(min % 60) + ':' + p2(sec == null ? between(0, 59) : sec); };

  // ---- 特別な日（わざと入れる出来事） ----
  var SUPPORT = { '伊藤 さくら/12': '駅前店', '田中 直樹/26': '北口店' }; // 26日は北口店の吉田さんが有給なので応援
  var LEAVES = [
    ['2026/11/06', '高橋 健太', '有給（全日）', ''],
    ['2026/11/13', '山本 由紀', '有給（午前半休）', '通院'],
    ['2026/11/18', '松本 杏', '欠勤', '体調不良（当日の朝に連絡あり）'],
    ['2026/11/26', '吉田 恵', '有給（全日）', ''],
  ];
  var leaveOf = {};
  LEAVES.forEach(function (l) { leaveOf[l[1] + '/' + +l[0].slice(8)] = l[2]; });

  var staff = [['名前', '所属店舗', '雇用区分', '状態', '始業', '終業', 'メール']];
  var shifts = [['日付', '名前', '店舗', '開始', '終了']];
  var punches = [];

  SAMPLE_STAFF.forEach(function (s) {
    staff.push(s.slice(0, 7));
    if (s[3] === '退職') return;
    var start = toMin(s[4]);
    var end = toMin(s[5]);
    for (var d = 1; d <= 30; d++) {
      var dow = new Date(Date.UTC(2026, 10, d)).getUTCDay();
      var k = s[0] + '/' + d;
      var store = SUPPORT[k] || s[1];
      var works = s[7].indexOf(dow) >= 0 || SUPPORT[k];
      if (!works) continue;
      shifts.push([dateStr(d), s[0], store, s[4], s[5]]);
      if (d > SAMPLE_LAST_DAY) continue;
      var leave = leaveOf[k];
      if (leave === '有給（全日）' || leave === '欠勤') continue;
      if (s[0] === '小林 陽菜' && d === 22) continue; // シフトがあるのに打刻がない（要確認）

      var inMin = start - between(2, 12);
      if (leave === '有給（午前半休）') inMin = 13 * 60 + 55;
      if (k === '渡辺 翔/8') inMin = start + 12;
      if (k === '加藤 結衣/15') inMin = start + 7;
      if (k === '中村 大輔/10') inMin = start + 58; // 打刻の時刻を間違えた（修正記録で 10:58 に直す）
      var outMin = end + between(0, 14);
      if (s[2] === '社員' && rnd() < 0.3) outMin = end + between(25, 110);
      var add = function (min, type) { punches.push([stamp(d, min), store, s[0], type]); };
      add(inMin, '出勤');
      if (s[8] && leave !== '有給（午前半休）') {
        var bStart = (start < 8 * 60 ? 11 * 60 : 12 * 60) + between(0, 50);
        add(bStart, '休憩開始');
        if (k !== '山本 由紀/18') add(bStart + s[8] + between(-2, 3), '休憩終了'); // 休憩終了の押し忘れ
      }
      if (k === '佐藤 美咲/20') continue; // 退勤の押し忘れ（そのまま。デモで直せる）
      if (k === '渡辺 翔/14') continue; // 退勤の押し忘れ（修正記録で直してある）
      add(outMin, '退勤');
    }
  });

  punches = punches.map(function (p) { return p.concat(['OK']); });
  // フォームで名前を打ちまちがえた回答（集計に入らず、確認欄にエラーが残る）
  punches.push(['2026/11/03 15:52:31', 'さくら通り店', 'わたなべ', '出勤', 'スタッフの一覧にない名前です']);
  punches.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  punches.unshift(['タイムスタンプ', '店舗', '名前', '打刻の種類', '確認']);

  var nakamuraIn = punches.filter(function (p) { return p[2] === '中村 大輔' && p[0].slice(0, 10) === '2026/11/10' && p[3] === '出勤'; })[0];
  var corrections = [
    ['記録日時', '修正した人', '名前', '日付', '打刻の種類', '修正前', '修正後', '理由'],
    ['2026/11/11 10:15:02', 'yuki.yamamoto@example.com', '中村 大輔', '2026/11/10', '出勤', nakamuraIn[0].slice(11, 16).replace(/^0/, ''), '10:58',
      '休憩から戻ったときに出勤を押してしまった。シフト表とレジの記録で 10:58 の出勤を確認'],
    ['2026/11/15 09:02:44', 'naoki.tanaka@example.com', '渡辺 翔', '2026/11/14', '退勤', '', '21:05', '退勤の押し忘れ。本人と店長で 21:05 に上がったことを確認'],
  ];

  var leaves = [['日付', '名前', '区分', 'メモ']].concat(LEAVES);

  var settings = [
    ['項目', '値', '説明'],
    ['会社名', 'ベーカリー こむぎ（架空）', '出勤簿の右上に出す名前'],
    ['管理者のメール', 'tencho@example.com, misaki.sato@example.com', '修正記録・設定・スタッフ・打刻のシートを直せる人（カンマ区切り）'],
    ['1日の所定労働時間', 8, 'これを超えた分を残業として数える（時間）'],
    ['遅刻・早退の猶予（分）', 0, 'この分数までの遅れ・早上がりは数えない'],
    ['PDF保存フォルダID', '', '出勤簿の PDF を置く Google ドライブのフォルダ ID。空ならマイドライブ直下'],
  ];

  return { ym: SAMPLE_YM, staff: staff, punches: punches, leaves: leaves, shifts: shifts, corrections: corrections, settings: settings };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { generateSample: generateSample, SAMPLE_YM: SAMPLE_YM, SAMPLE_LAST_DAY: SAMPLE_LAST_DAY };
}
