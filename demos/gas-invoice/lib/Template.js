/**
 * 帳票（見積書・請求書）のレイアウトと、テンプレートへの差し込み（GAS の API を使わない）
 *
 * - TEMPLATE_LAYOUT は「どのセルに何を書き、どこを結合し、どんな見た目にするか」の表
 * - GAS（Sheets.js）はこの表から「帳票テンプレート」シートを作る
 * - 手元の scripts/render-html.js は、同じ表から HTML を作る（PDF と同じ並びの見本になる）
 * - 1枚の型で見積書・請求書の両方を作る（{{書類名}} などで切りかえる）
 */

/** 列の幅（px）。A4 縦・余白 0.6 インチで、合計がちょうど1ページの幅になる */
var TEMPLATE_COLUMNS = [34, 232, 56, 46, 96, 64, 150];

/** 明細を差し込む場所（このセルから下に MAX_LINES 行） */
var TABLE_ANCHORS = ['明細表'];

/**
 * 帳票の型。rows は A 列からの値（'{{名前}}' に値が入る）、styles は範囲ごとの見た目。
 * styles の項目: merge（結合）, bold, size（pt）, align, valign, bg, color, wrap,
 *               border: 'all'（格子）| 'box'（外枠）| 'bottom'（下線）| 'top'（上線）
 */
var TEMPLATE_LAYOUT = (function () {
  var E = ['', '', '', '', '', '', ''];
  var rows = [];
  var row = function (cells) {
    var r = E.slice();
    Object.keys(cells).forEach(function (k) { r['ABCDEFG'.indexOf(k)] = cells[k]; });
    rows.push(r);
  };
  row({ A: '{{書類名}}' });                                                         // 1
  row({ E: '{{番号ラベル}}', G: '{{番号}}' });                                      // 2
  row({ E: '発行日', G: '{{発行日}}' });                                            // 3
  row({});                                                                         // 4
  row({ A: '{{宛名}}', E: '{{発行者名}}' });                                        // 5
  row({ A: '{{担当者}}', E: '{{発行者住所}}' });                                     // 6
  row({ E: '{{発行者連絡先}}' });                                                   // 7
  row({ A: '件名：{{件名}}', E: '{{登録番号}}' });                                   // 8
  row({ A: '{{前文}}' });                                                           // 9
  row({ A: '{{金額ラベル}}', C: '{{合計表示}}' });                                   // 10
  row({ A: '{{期限}}', E: '{{取引年月日}}' });                                       // 11
  row({});                                                                         // 12
  row({ A: 'No', B: '品目', C: '数量', D: '単位', E: '単価', F: '税率', G: '金額（税抜）' }); // 13
  row({ A: '{{明細表}}' });                                                         // 14〜25（12行）
  for (var i = 0; i < 11; i++) row({});
  row({ A: '※印は軽減税率（8%）の対象です。', E: '小計（税抜）', G: '{{小計}}' });        // 26
  row({ E: '消費税', G: '{{消費税合計}}' });                                         // 27
  row({ E: '合計（税込）', G: '{{合計}}' });                                         // 28
  row({ A: '税率別内訳' });                                                         // 29
  row({ B: '区分', C: '対象金額（税抜）', E: '消費税額', F: '税込金額' });  // 30
  row({ B: '10%対象', C: '{{10%税抜}}', E: '{{10%税額}}', F: '{{10%税込}}' });        // 31
  row({ B: '8%対象（軽減税率）', C: '{{8%税抜}}', E: '{{8%税額}}', F: '{{8%税込}}' });  // 32
  row({ B: '{{端数処理}}' });                                                       // 33
  row({});                                                                         // 34
  row({ A: '{{振込先見出し}}' });                                                   // 35
  row({ A: '{{振込先}}' });                                                         // 36
  row({ A: '{{振込の注意}}' });                                                     // 37
  row({});                                                                         // 38
  row({ A: '備考' });                                                              // 39
  row({ A: '{{備考}}' });                                                          // 40

  var NAVY = '#1f3a5f';
  var LIGHT = '#eef2f7';
  var LINE = '#9aa5b1';
  var styles = [
    { range: 'A1:G1', merge: true, size: 22, bold: true, align: 'center', height: 54 },
    { range: 'E2:F3', align: 'right', color: '#444444' },
    { range: 'G2:G3', align: 'right' },
    { range: 'A5:D5', merge: true, size: 15, bold: true, border: 'bottom', borderColor: '#222222', height: 30 },
    { range: 'A6:D6', merge: true, size: 11 },
    { range: 'E5:G5', merge: true, size: 13, bold: true },
    { range: 'E6:G6', merge: true, size: 9, color: '#333333' },
    { range: 'E7:G7', merge: true, size: 9, color: '#333333' },
    { range: 'A8:D8', merge: true },
    { range: 'E8:G8', merge: true, size: 9, color: '#333333' },
    { range: 'A9:D9', merge: true, size: 9, color: '#333333' },
    { range: 'A10:B10', merge: true, bold: true, bg: NAVY, color: '#ffffff', align: 'center', height: 40, size: 12 },
    { range: 'C10:E10', merge: true, bold: true, size: 20, align: 'right', border: 'box', borderColor: NAVY },
    { range: 'A11:D11', merge: true, bold: true, height: 26 },
    { range: 'E11:G11', merge: true, size: 9, align: 'right', color: '#333333' },
    { range: 'A13:G13', bold: true, bg: NAVY, color: '#ffffff', align: 'center', size: 9 },
    { range: 'A13:G25', border: 'all', borderColor: LINE },
    { range: 'A14:A25', align: 'center', size: 9 },
    { range: 'B14:B25', size: 9 },
    { range: 'C14:C25', align: 'right', size: 9 },
    { range: 'D14:D25', align: 'center', size: 9 },
    { range: 'E14:E25', align: 'right', size: 9 },
    { range: 'F14:F25', align: 'center', size: 9 },
    { range: 'G14:G25', align: 'right', size: 9 },
    { range: 'A26:D26', merge: true, size: 8, color: '#555555' },
    { range: 'E26:F26', merge: true },
    { range: 'E27:F27', merge: true },
    { range: 'E28:F28', merge: true },
    { range: 'E26:F28', bg: LIGHT, align: 'center', size: 9 },
    { range: 'G26:G28', align: 'right' },
    { range: 'E26:G28', border: 'all', borderColor: LINE },
    { range: 'E28:G28', bold: true, size: 11 },
    { range: 'A29:D29', merge: true, bold: true, size: 9 },
    { range: 'C30:D30', merge: true },
    { range: 'F30:G30', merge: true },
    { range: 'C31:D31', merge: true },
    { range: 'F31:G31', merge: true },
    { range: 'C32:D32', merge: true },
    { range: 'F32:G32', merge: true },
    { range: 'B30:G30', bg: LIGHT, align: 'center', size: 9 },
    { range: 'B31:B32', size: 9 },
    { range: 'C31:G32', align: 'right', size: 9 },
    { range: 'B30:G32', border: 'all', borderColor: LINE },
    { range: 'B33:G33', merge: true, size: 8, color: '#555555' },
    { range: 'A35:G35', merge: true, bold: true, border: 'bottom', borderColor: NAVY },
    { range: 'A36:G36', merge: true, wrap: true, height: 36, valign: 'top' },
    { range: 'A37:G37', merge: true, size: 8, color: '#555555' },
    { range: 'A39:G39', merge: true, bold: true, border: 'bottom', borderColor: NAVY },
    { range: 'A40:G40', merge: true, wrap: true, height: 44, valign: 'top', size: 9 },
  ];
  return { columns: TEMPLATE_COLUMNS, rows: rows, styles: styles, font: 'Noto Sans JP', baseSize: 10 };
})();

/** 'B3' → {row: 2, col: 1}（0 始まり） */
function parseA1_(a1) {
  var m = a1.match(/^([A-Z])(\d+)$/);
  return { row: Number(m[2]) - 1, col: m[1].charCodeAt(0) - 65 };
}

/** 'A1:G1' / 'A30' → {r1, c1, r2, c2}（0 始まり、両端を含む） */
function parseRange(range) {
  var p = range.split(':');
  var a = parseA1_(p[0]);
  var b = parseA1_(p[1] || p[0]);
  return { r1: a.row, c1: a.col, r2: b.row, c2: b.col };
}

/**
 * テンプレートのセルの値から、書きかえるセルを求める。
 * - '{{明細表}}' は表を差し込む場所として返す
 * - それ以外の '{{名前}}' は文字として置きかえる（知らない名前は空にして unknown に入れる）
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

/**
 * テンプレートの値に vars を入れた「できあがりの表」（2次元配列）を返す。
 * HTML の見本づくりと、テストで使う。シートでは Pdf.js が同じことをセルごとに行う。
 */
function renderTemplateValues(layout, vars) {
  var grid = layout.rows.map(function (r) { return r.slice(); });
  var filled = fillTemplate(grid, vars);
  filled.cells.forEach(function (c) { grid[c.row][c.col] = c.value; });
  TABLE_ANCHORS.forEach(function (name) {
    var a = filled.anchors[name];
    var table = vars[name];
    if (!a || !table) return;
    table.forEach(function (line, i) {
      line.forEach(function (v, j) { grid[a.row + i][a.col + j] = v; });
    });
  });
  return { grid: grid, unknown: filled.unknown };
}

// Node（テスト・HTML の見本づくり）用。GAS には module がないので、この行は動かない
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TEMPLATE_COLUMNS: TEMPLATE_COLUMNS,
    TEMPLATE_LAYOUT: TEMPLATE_LAYOUT,
    TABLE_ANCHORS: TABLE_ANCHORS,
    parseRange: parseRange,
    fillTemplate: fillTemplate,
    renderTemplateValues: renderTemplateValues,
  };
}
