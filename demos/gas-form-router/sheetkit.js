// sheetkit.js — スプレッドシート風の画面の小さな部品（ひまつくり工房のデモ用。3つのデモで同じファイル）
//
// - シートは「描くための表（spec）」を返す関数で持つ。値が変わったら app.refresh() で描き直す
// - メニュー・ダイアログ・トースト・「スクリプトを実行しています」の表示・右のパネル（送信箱など）をまとめて持つ
// - 本物のスプレッドシートや Google の画面ではありません（見た目を似せた練習用の画面です）

export const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 本物の Apps Script を呼んだときのような、少しの待ち時間 */
export const latency = (min = 150, max = 400) => sleep(min + Math.random() * (max - min));

export function colName(i) {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** 小さな DOM づくり: h('div', {class: 'x', onclick}, '文字', node) */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v == null || v === false) return;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  });
  children.flat().forEach((c) => {
    if (c == null || c === false) return;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  });
  return el;
}

const ICONS = {
  undo: '<svg viewBox="0 0 24 24"><path d="M12.5 8c-2.65 0-5.05 1-6.9 2.6L2 7v9h9l-3.62-3.62A7.95 7.95 0 0 1 20.47 16l2.37-.78A10.5 10.5 0 0 0 12.5 8z"/></svg>',
  redo: '<svg viewBox="0 0 24 24"><path d="M18.4 10.6A10.46 10.46 0 0 0 1.16 15.22L3.52 16a7.95 7.95 0 0 1 13.1-3.62L13 16h9V7z"/></svg>',
  print: '<svg viewBox="0 0 24 24"><path d="M19 8H5a3 3 0 0 0-3 3v6h4v4h12v-4h4v-6a3 3 0 0 0-3-3zm-3 11H8v-5h8zm3-7a1 1 0 1 1 0-2 1 1 0 0 1 0 2zM18 3H6v4h12z"/></svg>',
  paint: '<svg viewBox="0 0 24 24"><path d="M18 4V3a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6h1v4H9v11a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-9h8V4z"/></svg>',
  bold: '<svg viewBox="0 0 24 24"><path d="M15.6 10.8A3.9 3.9 0 0 0 14 4H7v16h7.04a4.18 4.18 0 0 0 1.56-8.2zM10 6.5h3a1.5 1.5 0 0 1 0 3h-3zm3.5 11H10v-3h3.5a1.5 1.5 0 0 1 0 3z"/></svg>',
  italic: '<svg viewBox="0 0 24 24"><path d="M10 4v3h2.2l-3.4 10H6v3h8v-3h-2.2l3.4-10H18V4z"/></svg>',
  border: '<svg viewBox="0 0 24 24"><path d="M3 3v18h18V3zm8 16H5v-6h6zm0-8H5V5h6zm8 8h-6v-6h6zm0-8h-6V5h6z"/></svg>',
  filter: '<svg viewBox="0 0 24 24"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>',
};

/**
 * アプリを組み立てる。
 * @param {Object} o
 *   repo, docTitle, menus: [{label, items: [{label, run, disabled} | '-' | {note}]}],
 *   sheets: [{name, render(), onSelect?(sel)}], left?: {label, el}, right?: {tabs: [{id, label, el}], dockMin, toggleLabel},
 *   toolbar?: Node[]（ツールバーの右側に置くもの）, headRight?: Node[]
 */
export function createApp(o) {
  const state = { sheet: 0, sel: {}, busy: false, editing: null, spec: null };
  const root = h('div', { class: 'sk-app' });
  document.body.append(root);

  // ---- デモの帯 ----
  const demobar = h('div', { class: 'sk-demobar', role: 'note' },
    h('span', {}, h('strong', {}, 'デモ：'), 'データは保存されません（読み直すと元に戻ります）'),
    h('button', { type: 'button', onclick: () => { location.reload(); } }, '最初の状態に戻す'),
    h('span', { class: 'sk-sp' }),
    h('a', { href: 'https://himatsukuri-kobo.github.io/#works' }, '← ポートフォリオ'),
    h('a', { href: 'https://github.com/himatsukuri-kobo/' + o.repo, target: '_blank', rel: 'noopener' }, 'ソースコード（GitHub）'),
    h('span', { class: 'sk-credit' }, '制作: ひまつくり工房'),
  );

  // ---- 見出し ----
  const menubar = h('nav', { class: 'sk-menubar', 'aria-label': 'メニュー' });
  const STD = ['ファイル', '編集', '表示', '挿入', '表示形式', 'データ', 'ツール', '拡張機能', 'ヘルプ'];
  const customButtons = [];
  STD.forEach((label) => {
    menubar.append(h('button', { type: 'button', class: 'sk-std', onclick: (e) => openStdMenu(e.currentTarget, label) }, label));
  });
  (o.menus || []).forEach((m) => {
    const b = h('button', { type: 'button', class: 'sk-custom', 'aria-haspopup': 'true', onclick: (e) => openMenu(e.currentTarget, m.items) }, m.label);
    customButtons.push(b);
    menubar.append(b);
  });

  const headRight = h('div', { class: 'sk-head-right' }, ...(o.headRight || []));
  const head = h('header', { class: 'sk-head' },
    h('div', { class: 'sk-titlerow' },
      h('span', { class: 'sk-logo', 'aria-hidden': 'true' }),
      h('div', { class: 'sk-titles' },
        h('div', { class: 'sk-doctitle' }, h('span', { class: 'sk-name' }, o.docTitle), h('span', { class: 'sk-label' }, 'スプレッドシート風の画面（デモ）')),
        menubar,
      ),
      headRight,
    ),
  );
  const toolbar = h('div', { class: 'sk-toolbar' });
  ['undo', 'redo', 'print', 'paint'].forEach((k) => toolbar.append(h('span', { class: 'sk-tool sk-deco', html: ICONS[k], 'aria-hidden': 'true' })));
  toolbar.append(h('span', { class: 'sk-zoom sk-deco', 'aria-hidden': 'true' }, '100% ▾'), h('span', { class: 'sk-tsep sk-deco' }));
  ['bold', 'italic', 'border', 'filter'].forEach((k) => toolbar.append(h('span', { class: 'sk-tool sk-deco', html: ICONS[k], 'aria-hidden': 'true' })));
  toolbar.append(h('span', { class: 'sk-tsep sk-deco' }), ...(o.toolbar || []));
  head.append(toolbar);

  const namebox = h('div', { class: 'sk-namebox' }, 'A1');
  const finput = h('input', { class: 'sk-finput', type: 'text', 'aria-label': '選んだセルの値', disabled: true });
  head.append(h('div', { class: 'sk-fbar' }, namebox, h('span', { class: 'sk-fx' }, 'fx'), finput));

  // ---- 本体 ----
  const body = h('main', { class: 'sk-body' });
  let leftEl = null;
  const paneswitch = h('div', { class: 'sk-paneswitch' });
  if (o.left) {
    leftEl = h('aside', { class: 'sk-left', 'aria-label': o.left.label }, o.left.el);
    body.append(leftEl);
    const b1 = h('button', { type: 'button', onclick: () => showLeft(true) }, o.left.label);
    const b2 = h('button', { type: 'button', onclick: () => showLeft(false) }, 'シート');
    paneswitch.append(b1, b2);
  }
  const sheettop = h('div', { class: 'sk-sheettop' });
  const grid = h('table', { class: 'sk-grid' });
  const gridscroll = h('div', { class: 'sk-gridscroll', tabindex: '0' }, grid);
  const tabs = h('footer', { class: 'sk-tabs' }, h('span', { class: 'sk-tabicon', 'aria-hidden': 'true' }, '+'), h('span', { class: 'sk-tabicon', 'aria-hidden': 'true' }, '≡'));
  const tabButtons = o.sheets.map((s, i) => {
    const b = h('button', { type: 'button', onclick: () => setSheet(i) }, s.name, h('span', { class: 'sk-tabbadge', hidden: true }));
    tabs.append(b);
    return b;
  });
  const sheetwrap = h('section', { class: 'sk-sheetwrap' }, sheettop, gridscroll, tabs);
  body.append(sheetwrap);

  // 右のパネル
  let rightEl = null;
  const rightTabs = {};
  const scrim = h('div', { class: 'sk-scrim', onclick: () => toggleRight(false) });
  let rightToggle = null;
  if (o.right) {
    const rtabs = h('div', { class: 'sk-rtabs', role: 'tablist' });
    const rbody = h('div', { class: 'sk-right-body' });
    o.right.tabs.forEach((t) => {
      const badge = h('span', { class: 'sk-badge', 'data-n': '0' });
      const b = h('button', { type: 'button', role: 'tab', onclick: () => openRight(t.id) }, t.label, badge);
      rtabs.append(b);
      const pane = h('div', { role: 'tabpanel' }, t.el);
      rbody.append(pane);
      rightTabs[t.id] = { button: b, pane, badge, count: 0 };
    });
    rightEl = h('aside', { class: 'sk-right', 'aria-label': 'パネル' },
      h('div', { class: 'sk-right-head' }, rtabs, h('button', { type: 'button', class: 'sk-close', 'aria-label': 'パネルを閉じる', onclick: () => toggleRight(false) }, '×')),
      rbody);
    body.append(scrim, rightEl);
    const total = h('span', { class: 'sk-badge', 'data-n': '0' });
    rightToggle = h('button', { type: 'button', class: 'sk-tbtn', onclick: () => toggleRight() }, o.right.toggleLabel || 'パネル', total);
    rightToggle._badge = total;
    headRight.append(rightToggle);
    selectRightTab(o.right.tabs[0].id);
  }

  const running = h('div', { class: 'sk-running', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'sk-spin' }), h('span', {}, 'スクリプトを実行しています…'));
  const toasts = h('div', { class: 'sk-toasts', 'aria-live': 'polite' });
  root.append(demobar, head, paneswitch, body);
  document.body.append(running, toasts);

  // ---- レイアウト（画面の幅で切りかえ） ----
  const mqRight = window.matchMedia('(min-width: ' + ((o.right && o.right.dockMin) || 1180) + 'px)');
  const mqLeft = window.matchMedia('(min-width: ' + ((o.left && o.left.dockMin) || 900) + 'px)');
  function layout() {
    if (o.right) {
      root.classList.toggle('sk-right-drawer', !mqRight.matches);
      if (mqRight.matches) root.classList.remove('sk-right-open');
    }
    if (o.left) {
      root.classList.toggle('sk-left-switch', !mqLeft.matches);
      syncPaneSwitch();
    }
  }
  mqRight.addEventListener('change', layout);
  mqLeft.addEventListener('change', layout);
  if (o.right && o.right.startCollapsed) root.classList.add('sk-right-collapsed');

  function showLeft(on) {
    root.classList.toggle('sk-show-left', on);
    syncPaneSwitch();
  }
  function syncPaneSwitch() {
    const on = root.classList.contains('sk-show-left');
    const [b1, b2] = paneswitch.children;
    if (b1) { b1.classList.toggle('on', on); b2.classList.toggle('on', !on); }
  }
  if (o.left) root.classList.add('sk-show-left');

  function toggleRight(force) {
    if (!o.right) return;
    if (root.classList.contains('sk-right-drawer')) {
      const open = force == null ? !root.classList.contains('sk-right-open') : force;
      root.classList.toggle('sk-right-open', open);
    } else {
      const collapsed = force == null ? !root.classList.contains('sk-right-collapsed') : !force;
      root.classList.toggle('sk-right-collapsed', collapsed);
    }
  }
  function selectRightTab(id) {
    Object.entries(rightTabs).forEach(([k, t]) => {
      t.button.classList.toggle('on', k === id);
      t.button.setAttribute('aria-selected', k === id ? 'true' : 'false');
      t.pane.hidden = k !== id;
    });
  }
  function openRight(id) {
    if (id) selectRightTab(id);
    toggleRight(true);
  }
  function setBadge(id, n) {
    const t = rightTabs[id];
    if (!t) return;
    t.count = n;
    t.badge.textContent = n ? String(n) : '';
    t.badge.dataset.n = String(n);
    const total = Object.values(rightTabs).reduce((s, x) => s + x.count, 0);
    rightToggle._badge.textContent = total ? String(total) : '';
    rightToggle._badge.dataset.n = String(total);
  }

  // ---- メニュー ----
  let openDrop = null;
  function closeMenu() {
    if (openDrop) {
      openDrop.el.remove();
      openDrop.btn.classList.remove('open');
      openDrop = null;
    }
  }
  function placeDrop(drop, btn) {
    const r = btn.getBoundingClientRect();
    document.body.append(drop);
    const w = drop.offsetWidth;
    drop.style.top = r.bottom + 2 + 'px';
    drop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  }
  function openMenu(btn, items) {
    const same = openDrop && openDrop.btn === btn;
    closeMenu();
    if (same) return;
    const drop = h('div', { class: 'sk-dropdown', role: 'menu' });
    items.forEach((it) => {
      if (it === '-') drop.append(h('hr'));
      else if (it.note) drop.append(h('div', { class: 'sk-note' }, it.note));
      else {
        drop.append(h('button', {
          type: 'button', role: 'menuitem', disabled: state.busy || (typeof it.disabled === 'function' ? it.disabled() : it.disabled),
          onclick: () => { closeMenu(); it.run(); },
        }, typeof it.label === 'function' ? it.label() : it.label));
      }
    });
    btn.classList.add('open');
    openDrop = { el: drop, btn };
    placeDrop(drop, btn);
  }
  function openStdMenu(btn, label) {
    const name = (o.menus || []).map((m) => '「' + m.label + '」').join('');
    openMenu(btn, [{ note: '「' + label + '」メニューはデモでは使えません。上の ' + name + ' メニュー（この仕組みで足したメニュー）を試してください。' }]);
    customButtons.forEach((b) => { b.classList.remove('sk-pulse'); void b.offsetWidth; b.classList.add('sk-pulse'); });
  }
  document.addEventListener('click', (e) => {
    if (openDrop && !openDrop.el.contains(e.target) && !openDrop.btn.contains(e.target)) closeMenu();
  });
  window.addEventListener('resize', closeMenu);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  // ---- ダイアログ ----
  function modal({ title, body: content, wide, buttons, onClose, bare }) {
    return new Promise((resolve) => {
      const prevFocus = document.activeElement;
      const back = h('div', { class: 'sk-modal-back' });
      const close = (v) => {
        back.remove();
        document.removeEventListener('keydown', onKey);
        if (onClose) onClose(v);
        if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
        resolve(v);
      };
      const onKey = (e) => { if (e.key === 'Escape') close(null); };
      document.addEventListener('keydown', onKey);
      const box = h('div', { class: 'sk-modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
      box.append(h('div', { class: 'sk-modal-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'sk-x', 'aria-label': '閉じる', onclick: () => close(null) }, '×')));
      const bodyEl = bare ? content : h('div', { class: 'sk-modal-body' }, typeof content === 'string' ? h('div', { class: 'sk-pre' }, content) : content);
      box.append(bodyEl);
      if (buttons && buttons.length) {
        const foot = h('div', { class: 'sk-modal-foot' });
        buttons.forEach((b) => foot.append(h('button', { type: 'button', class: 'sk-btn' + (b.primary ? ' primary' : ''), onclick: () => close(b.getValue ? b.getValue() : b.value) }, b.label)));
        box.append(foot);
      }
      back.append(box);
      back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
      document.body.append(back);
      const focusEl = box.querySelector('input') || box.querySelector('.sk-btn.primary') || box.querySelector('.sk-x');
      if (focusEl) setTimeout(() => focusEl.focus(), 30);
      box._close = close;
    });
  }
  const alert = (title, msg) => modal({ title, body: msg, buttons: [{ label: 'OK', primary: true, value: true }] });
  const confirm = (title, msg) =>
    modal({ title, body: msg, buttons: [{ label: 'キャンセル', value: false }, { label: 'OK', primary: true, value: true }] }).then((v) => v === true);
  const prompt = (title, msg, def) => {
    const input = h('input', { type: 'text', value: def || '' });
    const content = h('div', {}, h('div', { class: 'sk-pre' }, msg), input);
    let resolved = false;
    return new Promise((resolve) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          resolved = true;
          const v = input.value;
          const box = input.closest('.sk-modal');
          if (box && box._close) box._close(v);
          resolve(v);
        }
      });
      modal({ title, body: content, buttons: [{ label: 'キャンセル', value: null }, { label: 'OK', primary: true, getValue: () => input.value }] })
        .then((v) => { if (!resolved) resolve(v); });
    });
  };

  // ---- トースト・実行中 ----
  function toast(msg, title, opts) {
    const t = h('div', { class: 'sk-toast' + (opts && opts.error ? ' err' : '') }, title ? h('b', {}, title) : null, msg);
    toasts.append(t);
    setTimeout(() => t.remove(), (opts && opts.ms) || 5000);
  }
  let runTimer = null;
  async function run(fn) {
    if (state.busy) return undefined;
    state.busy = true;
    clearTimeout(runTimer);
    running.classList.remove('done');
    running.lastChild.textContent = 'スクリプトを実行しています…';
    running.classList.add('on');
    try {
      const r = await fn();
      running.classList.add('done');
      running.lastChild.textContent = 'スクリプトが終了しました';
      return r;
    } catch (e) {
      running.classList.remove('on');
      await alert('エラー', String((e && e.message) || e));
      return undefined;
    } finally {
      state.busy = false;
      runTimer = setTimeout(() => running.classList.remove('on'), 1200);
    }
  }

  // ---- グリッド ----
  function norm(c) {
    if (c == null) return { text: '' };
    if (typeof c !== 'object') return { text: String(c) };
    return c;
  }
  function cellText(c) {
    return c.text != null ? String(c.text) : '';
  }

  function render() {
    const sheet = o.sheets[state.sheet];
    const spec = sheet.render();
    state.spec = spec;
    const cols = spec.cols;
    const nCols = cols.length;
    const minRows = spec.minRows == null ? 40 : spec.minRows;
    grid.classList.toggle('sk-nogrid', !!spec.noGrid);
    grid.style.width = 46 + cols.reduce((a, b) => a + b, 0) + 'px';
    let html = '<colgroup><col style="width:46px">' + cols.map((w) => '<col style="width:' + w + 'px">').join('') + '</colgroup>';
    html += '<thead><tr><th class="sk-corner"></th>' + cols.map((w, i) => '<th data-c="' + i + '">' + colName(i) + '</th>').join('') + '</tr></thead><tbody>';
    const rows = spec.rows;
    const total = Math.max(rows.length, minRows);
    for (let r = 0; r < total; r++) {
      const row = rows[r] || { cells: [] };
      const cls = [row.cls || '', r < (spec.frozen || 0) ? 'sk-frozen' : ''].join(' ').trim();
      const style = (row.style || '') + (row.height ? ';height:' + row.height + 'px' : '');
      html += '<tr data-r="' + r + '"' + (cls ? ' class="' + cls + '"' : '') + (style ? ' style="' + style + '"' : '') + '><th class="sk-rh" data-r="' + r + '">' + (r + 1) + '</th>';
      for (let c = 0; c < nCols; c++) {
        const cell = norm(row.cells[c]);
        if (cell.hidden) continue;
        const k = [cell.cls || ''];
        if (cell.edit) k.push('sk-editable');
        if (cell.edit && cell.edit.type === 'select') k.push('sk-ddcell');
        if (r >= rows.length) k.push('sk-filler');
        const span = cell.colspan > 1 ? ' colspan="' + cell.colspan + '"' : '';
        const st = (row.cellStyle || '') + (cell.style || '');
        const title = cell.title ? ' title="' + esc(cell.title) + '"' : '';
        let inner;
        if (cell.edit && cell.edit.type === 'select') {
          const cur = cell.edit.value != null ? String(cell.edit.value) : cellText(cell);
          const opts = cell.edit.options.slice();
          if (opts.indexOf(cur) < 0) opts.unshift(cur);
          inner = '<select class="sk-dd" data-r="' + r + '" data-c="' + c + '" aria-label="' + esc(colName(c) + (r + 1)) + '"' +
            (cell.edit.chipStyle ? ' style="' + esc(cell.edit.chipStyle) + '"' : '') + '>' +
            opts.map((v) => '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>').join('') + '</select>';
        } else {
          inner = cell.html != null ? cell.html : esc(cellText(cell));
        }
        html += '<td data-r="' + r + '" data-c="' + c + '"' + span + (k.join(' ').trim() ? ' class="' + k.join(' ').trim() + '"' : '') + (st ? ' style="' + st + '"' : '') + title + '>' + inner + '</td>';
      }
      html += '</tr>';
    }
    html += '</tbody>';
    grid.innerHTML = html;
    sheettop.innerHTML = '';
    if (spec.top) sheettop.append(spec.top);
    paintSelection();
  }

  function cellAt(r, c) {
    const spec = state.spec;
    if (!spec || !spec.rows[r]) return { text: '' };
    return norm(spec.rows[r].cells[c]);
  }
  function selOf() {
    return state.sel[state.sheet] || { r: 0, c: 0 };
  }
  function paintSelection() {
    grid.querySelectorAll('.sk-sel, .sk-hsel, .sk-rowsel').forEach((el) => el.classList.remove('sk-sel', 'sk-hsel', 'sk-rowsel'));
    const s = selOf();
    const tr = grid.querySelector('tbody tr[data-r="' + s.r + '"]');
    if (tr) {
      tr.querySelector('th').classList.add('sk-hsel');
      if (s.c < 0) tr.classList.add('sk-rowsel');
    }
    const th = s.c >= 0 && grid.querySelector('thead th[data-c="' + s.c + '"]');
    if (th) th.classList.add('sk-hsel');
    const td = s.c >= 0 && grid.querySelector('td[data-r="' + s.r + '"][data-c="' + s.c + '"]');
    if (td) td.classList.add('sk-sel');
    const c = s.c >= 0 ? cellAt(s.r, s.c) : null;
    namebox.textContent = s.c < 0 ? (s.r + 1) + ':' + (s.r + 1) : colName(s.c) + (s.r + 1);
    finput.value = c ? (c.raw != null ? String(c.raw) : c.edit && c.edit.value != null ? String(c.edit.value) : cellText(c)) : '';
    finput.disabled = !(c && c.edit && c.edit.type !== 'select');
  }
  function select(r, c, opts) {
    state.sel[state.sheet] = { r, c };
    paintSelection();
    const sheet = o.sheets[state.sheet];
    if (sheet.onSelect && !(opts && opts.silent)) sheet.onSelect({ r, c });
    if (opts && opts.scroll) {
      const tr = grid.querySelector('tbody tr[data-r="' + r + '"]');
      if (tr) tr.scrollIntoView({ block: 'nearest' });
    }
  }

  function commit(r, c, value) {
    const cell = cellAt(r, c);
    if (!cell.edit || !cell.onEdit) return;
    let v = value;
    if (cell.edit.type === 'number') {
      const t = String(value).trim();
      v = t === '' ? '' : isFinite(Number(t.replace(/,/g, ''))) ? Number(t.replace(/,/g, '')) : t;
    }
    const err = cell.onEdit(v);
    if (typeof err === 'string' && err) alert('入力できません', err);
    render();
  }
  function startEdit(r, c) {
    const cell = cellAt(r, c);
    if (!cell.edit || cell.edit.type === 'select' || state.busy) return;
    const td = grid.querySelector('td[data-r="' + r + '"][data-c="' + c + '"]');
    if (!td) return;
    const start = cell.edit.value != null ? String(cell.edit.value) : cell.raw != null ? String(cell.raw) : cellText(cell);
    const multi = !!cell.edit.multiline;
    const input = multi
      ? h('textarea', { class: 'sk-edit sk-edit-multi', rows: String(Math.min(8, start.split('\n').length + 1)) })
      : h('input', { class: 'sk-edit', type: 'text', value: start, inputmode: cell.edit.type === 'number' ? 'decimal' : 'text' });
    if (multi) input.value = start;
    td.classList.add('sk-editing');
    td.innerHTML = '';
    td.append(input);
    state.editing = { r, c, input };
    input.focus();
    input.select();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      state.editing = null;
      if (ok && input.value !== start) commit(r, c, input.value);
      else render();
      gridscroll.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !(multi && (e.shiftKey || e.altKey))) { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      e.stopPropagation();
    });
    input.addEventListener('blur', () => finish(true));
  }

  grid.addEventListener('click', (e) => {
    if (e.target.closest('select')) return;
    const th = e.target.closest('tbody th.sk-rh');
    if (th) { select(Number(th.dataset.r), -1); return; }
    const td = e.target.closest('td[data-r]');
    if (!td || td.classList.contains('sk-editing')) return;
    const r = Number(td.dataset.r);
    const c = Number(td.dataset.c);
    select(r, c);
    const cell = cellAt(r, c);
    if (cell.onClick) cell.onClick();
  });
  grid.addEventListener('dblclick', (e) => {
    const td = e.target.closest('td[data-r]');
    if (td) startEdit(Number(td.dataset.r), Number(td.dataset.c));
  });
  grid.addEventListener('change', (e) => {
    const sel = e.target.closest('select.sk-dd');
    if (!sel) return;
    const r = Number(sel.dataset.r);
    const c = Number(sel.dataset.c);
    state.sel[state.sheet] = { r, c };
    commit(r, c, sel.value);
  });
  gridscroll.addEventListener('keydown', (e) => {
    if (state.editing || e.target !== gridscroll) return;
    const s = selOf();
    const spec = state.spec;
    const maxR = Math.max(spec.rows.length, spec.minRows == null ? 40 : spec.minRows) - 1;
    const maxC = spec.cols.length - 1;
    let { r, c } = s;
    if (c < 0) c = 0;
    if (e.key === 'ArrowDown') r = Math.min(maxR, r + 1);
    else if (e.key === 'ArrowUp') r = Math.max(0, r - 1);
    else if (e.key === 'ArrowRight' || e.key === 'Tab') c = Math.min(maxC, c + 1);
    else if (e.key === 'ArrowLeft') c = Math.max(0, c - 1);
    else if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startEdit(s.r, s.c); return; }
    else return;
    e.preventDefault();
    select(r, c, { scroll: true });
    const td = grid.querySelector('td[data-r="' + r + '"][data-c="' + c + '"]');
    if (td) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  finput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const s = selOf();
    if (s.c >= 0) commit(s.r, s.c, finput.value);
  });

  // ---- シートの切りかえ（#/シート名 で直接開ける） ----
  function setSheet(i, opts) {
    if (typeof i === 'string') i = o.sheets.findIndex((s) => s.name === i);
    if (i < 0 || i >= o.sheets.length) i = 0;
    state.sheet = i;
    tabButtons.forEach((b, k) => b.classList.toggle('on', k === i));
    tabButtons[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    render();
    gridscroll.scrollTop = 0;
    gridscroll.scrollLeft = 0;
    const hash = '#/' + encodeURIComponent(o.sheets[i].name);
    if (location.hash !== hash) history.replaceState(null, '', hash);
    if (o.left && root.classList.contains('sk-left-switch') && !(opts && opts.keepPane)) showLeft(false);
    if (o.onSheetChange) o.onSheetChange(o.sheets[i].name);
  }
  function sheetFromHash() {
    const m = location.hash.match(/^#\/(.+)$/);
    if (!m) return null;
    let name;
    try { name = decodeURIComponent(m[1]); } catch (e) { return null; }
    const i = o.sheets.findIndex((s) => s.name === name);
    return i >= 0 ? i : null;
  }
  window.addEventListener('hashchange', () => {
    const i = sheetFromHash();
    if (i != null && i !== state.sheet) setSheet(i);
  });

  function setTabBadge(name, n) {
    const i = o.sheets.findIndex((s) => s.name === name);
    if (i < 0) return;
    const b = tabButtons[i].querySelector('.sk-tabbadge');
    b.hidden = !n;
    b.textContent = n ? '+' + n : '';
  }
  function flashRow(r) {
    const tr = grid.querySelector('tbody tr[data-r="' + r + '"]');
    if (tr) {
      tr.classList.remove('sk-flash');
      void tr.offsetWidth;
      tr.classList.add('sk-flash');
      tr.scrollIntoView({ block: 'nearest' });
    }
  }

  layout();
  const start = sheetFromHash();
  if (start != null && o.left) showLeft(false);
  setSheet(start != null ? start : 0, { keepPane: true });

  return {
    root, refresh: render, setSheet, select, getSheetName: () => o.sheets[state.sheet].name,
    getSelection: () => Object.assign({ sheet: o.sheets[state.sheet].name }, selOf()),
    alert, confirm, prompt, modal, toast, run, openRight, setBadge, toggleRight, setTabBadge, flashRow, showLeft,
    isBusy: () => state.busy,
  };
}

/** 送信箱のメール1通のカード */
export function mailCard({ subject, from, to, cc, date, body, tag, tagCls, attachments, onAttach }) {
  const meta = h('div', { class: 'sk-mail-meta' },
    from ? h('div', {}, h('b', {}, '差出人: '), from) : null,
    h('div', {}, h('b', {}, '宛先: '), to || '（なし）'),
    cc ? h('div', {}, h('b', {}, 'CC: '), cc) : null,
    date ? h('div', {}, h('b', {}, '日時: '), date) : null,
  );
  const foot = h('div', { class: 'sk-mail-foot' });
  (attachments || []).forEach((a, i) => {
    foot.append(h('button', { type: 'button', class: 'sk-attach', onclick: () => onAttach && onAttach(i) }, h('span', { class: 'pdf' }, 'PDF'), h('span', {}, a)));
  });
  return h('article', { class: 'sk-mail' },
    h('div', { class: 'sk-mail-head' }, h('div', { class: 'sk-mail-subj' }, tag ? h('span', { class: 'sk-tag ' + (tagCls || '') }, tag) : null, subject), meta),
    h('div', { class: 'sk-mail-body' }, body),
    attachments && attachments.length ? foot : null,
  );
}

/** A4 の見本を、画面の幅に合わせて縮めて見せる（PDF のプレビュー） */
export function a4Viewer(pageEl, { fileName, note, onPrint } = {}) {
  const wrap = h('div', { class: 'sk-a4wrap' }, pageEl);
  const view = h('div', { class: 'sk-pdfview' }, wrap);
  const bar = h('div', { class: 'sk-pdfbar' },
    h('span', {}, fileName || ''), h('span', { class: 'sk-sp' }), note ? h('span', { style: { color: '#bdc1c6', fontSize: '12px' } }, note) : null,
    onPrint ? h('button', { type: 'button', onclick: onPrint }, '印刷用に開く') : null);
  const fit = () => {
    const avail = view.clientWidth - 2 * parseFloat(getComputedStyle(view).paddingLeft || '0');
    const scale = Math.min(1, avail / 794);
    wrap.style.transform = 'scale(' + scale + ')';
    wrap.style.width = '794px';
    wrap.style.height = pageEl.offsetHeight * scale + 'px';
    wrap.style.marginLeft = Math.max(0, (avail - 794 * scale) / 2) + 'px';
  };
  const ro = new ResizeObserver(fit);
  ro.observe(view);
  return h('div', {}, bar, view);
}

/** A4 の見本を新しいウィンドウで開いて印刷する（PDF に保存もできる） */
export function printPage(title, pageHtml, css) {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write('<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>@page{size:A4 portrait;margin:0}html,body{margin:0;background:#fff}' +
    (css || '') + '</style></head><body>' + pageHtml + '</body></html>');
  w.document.close();
  setTimeout(() => w.print(), 300);
}
