// 在庫・発注の管理ツール（静的デモ）の画面。本物のアプリの Razor コンポーネントを、そのまま HTML に写したもの。
import { api, onChange, resetDb, SHOP, NOTIFY, USERS, DEMO_PASSWORD, TREND_DAYS, startOfDay, addDays, dayKey, parseDayKey, roundUpToLot } from './store.js';

// ---------- 書き方（Fmt） ----------
const W = '日月火水木金土';
const num = (n) => Number(n).toLocaleString('en-US');
const yen = (n) => num(n) + '円';
const D = (v) => (v instanceof Date ? v : new Date(v));
const fdate = (v) => { const d = D(v); return `${d.getMonth() + 1}/${d.getDate()}（${W[d.getDay()]}）`; };
const fdateLong = (v) => { const d = D(v); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${W[d.getDay()]}）`; };
const ftime = (v) => { const d = D(v); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fdt = (v) => fdate(v) + ftime(v);
const signed = (n) => (n > 0 ? '+' + num(n) : n < 0 ? '−' + num(-n) : '±0');
const mvClass = (t) => ({ Receive: 'mv-in', Use: 'mv-out', Sale: 'mv-out', Waste: 'mv-waste' }[t] || 'mv-adjust');
const TYPE = { Receive: '入荷', Use: '使用', Sale: '販売', Waste: '廃棄', Adjust: '棚卸調整' };
const typeLong = (t) => ({ Use: '出庫（使用）', Sale: '出庫（販売）' }[t] || TYPE[t]);
const METHOD = { Email: 'メール', Fax: 'FAX', Web: 'Web' };
const STATUS = { Ordered: '発注中', Received: '入荷済み', Cancelled: '取り消し' };
const statusBadge = (s) => ({ Ordered: 'badge-info', Received: 'badge-ok' }[s] || 'badge-muted');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const alertBox = (msg, ok) => (msg ? `<div class="alert ${ok ? 'alert-success' : 'alert-error'}" role="status">${esc(msg).replaceAll('\n', '<br>')}</div>` : '');
const today = () => startOfDay(new Date());

// ---------- ログイン（デモなので sessionStorage に誰かだけ持つ） ----------
let user = null;
try { user = USERS[sessionStorage.getItem('im-user')] || null; } catch { /* 使えない環境 */ }
const setUser = (u) => { user = u; try { u ? sessionStorage.setItem('im-user', u.email) : sessionStorage.removeItem('im-user'); } catch { /* */ } };

// ---------- 小さな折れ線（Sparkline.cs） ----------
const SW = 168, SH = 40, PX = 5, PY = 5;
function sparkline(values, rp, firstDay, unit, label) {
  const max = Math.max(1, Math.max(values.length ? Math.max(...values) : 0, rp));
  const plotW = SW - PX * 2, plotH = SH - PY * 2;
  const Y = (v) => PY + plotH - (Math.max(0, v) / max) * plotH;
  const F = (d) => String(Math.round(d * 10) / 10);
  const step = values.length > 1 ? plotW / (values.length - 1) : 0;
  const pts = values.map((v, i) => [PX + i * step, Y(v)]);
  const ry = Y(rp);
  let s = `<svg class="spark" viewBox="0 0 ${SW} ${SH}" width="${SW}" height="${SH}" role="img" aria-label="${esc(label)}">`;
  s += `<line class="spark-ref" x1="${PX}" x2="${SW - PX}" y1="${F(ry)}" y2="${F(ry)}"><title>発注点 ${rp} ${esc(unit)}</title></line>`;
  if (pts.length) {
    s += `<polyline class="spark-line" points="${pts.map(([x, y]) => `${F(x)},${F(y)}`).join(' ')}"/>`;
    const [lx, ly] = pts[pts.length - 1];
    s += `<circle class="spark-end" cx="${F(lx)}" cy="${F(ly)}" r="3.5"/>`;
    pts.forEach(([x, y], i) => {
      const d = addDays(D(firstDay), i);
      s += `<circle class="spark-hit" cx="${F(x)}" cy="${F(y)}" r="6"><title>${d.getMonth() + 1}/${d.getDate()}: ${values[i]} ${esc(unit)}</title></circle>`;
    });
  }
  return s + '</svg>';
}

// ---------- 画面のひな形 ----------
const ICON = '<img src="favicon.svg" alt="" width="30" height="30" />';
const NAV_ADMIN = [
  ['/', 'ダッシュボード', true], ['/stock', '在庫一覧'], ['/movements', '入出庫'], ['/orders/plan', '発注リスト', true],
  ['/orders', '発注書・入荷', true], ['/stocktake', '棚卸'], ['/history', '履歴'], ['/notifications', '通知'], ['/suppliers', '仕入先'],
];
function navHtml(path) {
  const items = user.isAdmin ? NAV_ADMIN : [['/movements', '入出庫']];
  return items.map(([href, label, exact]) => {
    const active = exact ? path === href : path === href || path.startsWith(href + '/');
    return `<a href="#${href}" class="${active ? 'active' : ''}">${label}</a>`;
  }).join('');
}
function layoutHtml(path) {
  const bell = user.isAdmin
    ? `<a class="bell" id="bell" href="#/notifications" title="お知らせ" aria-label="お知らせ"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z" fill="currentColor" /></svg></a>`
    : '';
  return `
<header class="app-header">
  <div class="container header-inner">
    <a class="app-brand" href="#/${user.isAdmin ? '' : 'movements'}">${ICON}<span>在庫・発注<small>${SHOP.name}</small></span></a>
    <div class="header-right">
      ${bell}
      <span class="who">${esc(user.name)} <span class="badge ${user.isAdmin ? 'badge-brand' : 'badge-muted'}">${user.isAdmin ? '管理者' : 'スタッフ'}</span></span>
      <button type="button" class="link-button" id="logout">ログアウト</button>
    </div>
  </div>
  <nav class="app-nav" aria-label="メニュー"><div class="container">${navHtml(path)}</div></nav>
</header>
<main class="container" role="main" id="main"></main>
<footer class="app-footer"><div class="container"><p class="credit">在庫・発注の管理ツール デモ（店名・仕入先・商品・数字はすべて架空です）／ 制作: ひまつくり工房</p></div></footer>`;
}

let bellSeq = 0;
async function updateBell() {
  const bell = document.getElementById('bell');
  if (!bell) return;
  const seq = ++bellSeq;
  const n = await api.unreadCount();
  if (seq !== bellSeq) return;
  const b = document.getElementById('bell');
  if (!b) return;
  b.classList.toggle('has-unread', n > 0);
  b.setAttribute('aria-label', `お知らせ（未読 ${n} 件）`);
  b.querySelector('.bell-count')?.remove();
  if (n > 0) b.insertAdjacentHTML('beforeend', `<span class="bell-count">${n}</span>`);
}
onChange(() => updateBell());

const loading = '<p class="muted loading">読み込み中…</p>';
const pageHead = (title, desc, right = '') => `<div class="page-head"><div><h1>${title}</h1>${desc ? `<p class="muted">${desc}</p>` : ''}</div>${right}</div>`;

function downloadCsv(filename, rows) {
  const escCell = (v) => {
    v = String(v);
    if (v.length > 0 && '=+-@\t\r'.includes(v[0]) && !/^-\d+$/.test(v)) v = "'" + v;
    return /[,"\r\n]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v;
  };
  const text = rows.map((r) => r.map(escCell).join(',')).join('\r\n') + '\r\n';
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// =====================================================================
// 画面
// =====================================================================
const views = {};

// ---------- ログイン ----------
views.login = {
  title: 'ログイン', plain: true, public: true,
  mount(root, ctx) {
    let error = null;
    const render = (busy = false) => {
      root.innerHTML = `
<div class="login-page">
  <div class="login-card">
    <div class="login-brand"><img src="favicon.svg" alt="" width="44" height="44" /><div><strong>在庫・発注の管理</strong><div class="muted small">${SHOP.name}（架空のお店）</div></div></div>
    ${error ? `<div class="alert alert-error" role="alert">${esc(error)}</div>` : ''}
    <form id="login-form" novalidate>
      <label class="field"><span>メールアドレス</span><input id="email" autocomplete="username" inputmode="email" value="admin@example.com" /></label>
      <label class="field"><span>パスワード</span><input id="password" type="password" autocomplete="current-password" value="${DEMO_PASSWORD}" /></label>
      <button type="submit" class="btn btn-primary btn-block" ${busy ? 'disabled' : ''}>${busy ? 'ログインしています…' : 'ログイン'}</button>
      <button type="button" class="btn btn-ghost btn-block login-staff" id="login-staff" ${busy ? 'disabled' : ''}>スタッフでログイン（入出庫だけ）</button>
    </form>
    <div class="demo-accounts">
      <p class="small"><strong>デモ用のアカウント</strong>（パスワードはどちらも <code>${DEMO_PASSWORD}</code>）</p>
      <table class="table small"><tbody>
        <tr><th>管理者</th><td><code>admin@example.com</code></td><td>すべての画面</td></tr>
        <tr><th>スタッフ</th><td><code>staff@example.com</code></td><td>入出庫の記録だけ</td></tr>
      </tbody></table>
    </div>
  </div>
  <p class="credit">在庫・発注の管理ツール デモ ／ 制作: ひまつくり工房</p>
</div>`;
      const go = async (email, password) => {
        render(true);
        const r = await api.login(email, password);
        if (!r.ok) { error = r.error; render(); root.querySelector('#email').value = email; return; }
        setUser(r.user);
        const ret = ctx.query.return;
        let target = r.user.isAdmin ? '/' : '/movements';
        if (ret && ret.startsWith('/') && !ret.startsWith('/login')) target = r.user.isAdmin || ret.startsWith('/movements') ? ret : '/movements';
        navigate(target);
      };
      root.querySelector('#login-form').addEventListener('submit', (e) => {
        e.preventDefault();
        go(root.querySelector('#email').value, root.querySelector('#password').value);
      });
      root.querySelector('#login-staff').addEventListener('click', () => go('staff@example.com', DEMO_PASSWORD));
    };
    render();
  },
};

// ---------- 管理者だけの画面 ----------
views.denied = {
  title: '管理者だけの画面です', staff: true,
  mount(root) {
    root.innerHTML = `<div class="empty"><h1>この画面は管理者だけが使えます</h1><p>スタッフのアカウントでは、入出庫（入荷・使用・販売・廃棄）の記録ができます。</p><a class="btn btn-primary" href="#/movements">入出庫の記録へ</a></div>`;
  },
};

// ---------- ダッシュボード ----------
views.dashboard = {
  title: 'ダッシュボード',
  async mount(root, ctx) {
    const head = pageHead('ダッシュボード', `${fdateLong(today())} の在庫。ほかの端末で入出庫を記録すると、この画面もすぐ変わります。`, '<span class="live-dot" title="自動で更新中">自動で更新</span>');
    root.innerHTML = head + loading;
    const d = await api.dashboard();
    if (!ctx.alive()) return;
    const s = d.summary;
    const trends = d.trends;
    const trendRows = trends.map((t) => `
<tr>
  <td><a href="#/products/${t.product.id}">${esc(t.product.name)}</a><div class="small muted">${esc(t.product.supplier?.name)}</div></td>
  <td class="num"><strong class="warn-text">${t.product.stock}</strong> / ${t.product.reorderPoint} <span class="small muted">${esc(t.product.unit)}</span>
    ${t.onOrder > 0 ? `<div><span class="badge badge-info">発注中 ${t.onOrder}</span></div>` : ''}</td>
  <td>${sparkline(t.daily, t.product.reorderPoint, t.firstDay, t.product.unit, `${t.product.name} の直近14日の在庫`)}</td>
  <td class="num nowrap">${t.daily[0]} → <strong>${t.daily[t.daily.length - 1]}</strong></td>
</tr>`).join('');
    const altTable = trends.length ? `
<details class="table-alt"><summary>同じ数字を表で見る</summary><div class="scroll-x"><table class="table small">
  <thead><tr><th>商品</th>${Array.from({ length: TREND_DAYS }, (_, i) => { const x = addDays(D(trends[0].firstDay), i); return `<th class="num">${x.getMonth() + 1}/${x.getDate()}</th>`; }).join('')}</tr></thead>
  <tbody>${trends.map((t) => `<tr><th>${esc(t.product.name)}</th>${t.daily.map((v) => `<td class="num ${v < t.product.reorderPoint ? 'warn-text' : ''}">${v}</td>`).join('')}</tr>`).join('')}</tbody>
</table></div></details>` : '';
    root.innerHTML = head + `
<section class="stats" aria-label="今日のまとめ">
  <a class="stat stat-warn" href="#/orders/plan"><span class="stat-label">要発注</span><span class="stat-value">${s.needsOrder}<small>品目</small></span>
    <span class="stat-note">${s.notOrdered > 0 ? `うち未発注 ${s.notOrdered} 品目 → 発注リストへ` : 'すべて発注済み'}</span></a>
  <a class="stat" href="#/history"><span class="stat-label">今日の入出庫</span><span class="stat-value">${s.todayReceive + s.todayOut + s.todayWaste}<small>件</small></span>
    <span class="stat-note">入荷 ${s.todayReceive} ・ 出庫 ${s.todayOut} ・ 廃棄 ${s.todayWaste}</span></a>
  <a class="stat" href="#/stock"><span class="stat-label">在庫金額（仕入れ値）</span><span class="stat-value">${num(s.stockValue)}<small>円</small></span>
    <span class="stat-note">${s.productCount} 品目の合計</span></a>
  <a class="stat" href="#/orders"><span class="stat-label">発注中（未入荷）</span><span class="stat-value">${s.openOrders}<small>件</small></span>
    <span class="stat-note">${yen(s.openAmount)} 分が届く予定</span></a>
</section>
<div class="grid-2">
  <section class="card">
    <div class="card-head"><h2>要発注の品目と、直近14日の在庫</h2><a class="text-link" href="#/orders/plan">発注リストへ →</a></div>
    ${trends.length === 0 ? '<div class="empty">発注点を下回っている品目はありません。</div>' : `
    <p class="small muted legend-line"><span class="key-line"></span>在庫（その日の終わり） <span class="key-ref"></span>発注点 ・ 点にカーソルを置くと日ごとの数が出ます</p>
    <div class="scroll-x"><table class="table trend-table">
      <thead><tr><th>商品</th><th class="num">在庫 / 発注点</th><th>直近14日</th><th class="num">14日前 → 今日</th></tr></thead>
      <tbody>${trendRows}</tbody>
    </table></div>${altTable}`}
  </section>
  <div class="stack">
    <section class="card">
      <div class="card-head"><h2>今日の入出庫</h2><a class="text-link" href="#/movements">記録する →</a></div>
      ${d.today.length === 0 ? '<div class="empty">今日はまだ記録がありません。</div>' : `<ul class="feed">${d.today.map((m) => `
        <li><span class="mv ${mvClass(m.type)}">${TYPE[m.type]}</span>
          <span class="grow">${esc(m.product?.name)} <span class="muted small">${esc(m.actor)}</span></span>
          <span class="num"><strong>${signed(m.delta)}</strong> <span class="small muted">→ ${m.stockAfter}</span></span>
          <span class="small muted">${ftime(m.at)}</span></li>`).join('')}</ul>`}
    </section>
    <section class="card">
      <div class="card-head"><h2>続いている発注点アラート</h2><a class="text-link" href="#/notifications">通知 →</a></div>
      ${d.alerts.length === 0 ? '<div class="empty">ありません。</div>' : `<ul class="feed">${d.alerts.slice(0, 8).map((a) => `
        <li><span class="badge badge-warn">▲ 要発注</span><span class="grow">${esc(a.product?.name)}</span><span class="small muted">${fdt(a.createdAt)} から</span></li>`).join('')}</ul>
      <p class="small muted">同じ商品のお知らせは、入荷して発注点以上に戻るまで1回だけです。</p>`}
    </section>
  </div>
</div>`;
  },
};

// ---------- 在庫一覧 ----------
views.stock = {
  title: '在庫一覧',
  async mount(root, ctx) {
    const st = { q: '', category: '', onlyNeeds: ctx.query.needs === '1', includeInactive: false };
    let data;
    const head = pageHead('在庫一覧', '発注点を下回った品目は色と「▲ 要発注」で目立たせています。すでに発注してある品目は「発注済み」です。', '<a class="btn btn-ghost" href="#/products/new">＋ 商品を登録</a>');
    root.innerHTML = head + loading;
    data = await api.stockList(false);
    if (!ctx.alive()) return;
    root.innerHTML = head + `
<div class="filters">
  <input type="search" id="s-q" placeholder="商品名で探す" aria-label="商品名で探す" />
  <select id="s-cat" aria-label="カテゴリ"><option value="">すべてのカテゴリ</option>${data.categories.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
  <label class="check"><input type="checkbox" id="s-needs" ${st.onlyNeeds ? 'checked' : ''} /> 要発注だけ</label>
  <label class="check"><input type="checkbox" id="s-inactive" /> 使っていない商品も</label>
  <span class="grow"></span>
  <span class="muted small" id="s-count"></span>
</div>
<div class="scroll-x card flush"><table class="table stock-table">
  <thead><tr><th>状態</th><th>商品</th><th>カテゴリ</th><th>仕入先</th><th class="num">現在庫</th><th class="num">発注点</th><th class="num">適正在庫</th><th class="num">発注中</th><th class="num">単価</th><th class="num">在庫金額</th></tr></thead>
  <tbody id="s-body"></tbody>
</table></div>`;
    const renderRows = () => {
      const q = st.q.trim().toLowerCase();
      const rows = data.rows.filter((r) => (!q || r.product.name.toLowerCase().includes(q)) && (!st.category || r.product.category === st.category) && (!st.onlyNeeds || r.needsOrder));
      root.querySelector('#s-count').textContent = `${rows.length} 品目 ・ 在庫金額 ${yen(rows.reduce((s, r) => s + r.stockValue, 0))}`;
      root.querySelector('#s-body').innerHTML = rows.length === 0 ? '<tr><td colspan="10" class="muted center">当てはまる商品がありません。</td></tr>' : rows.map((r) => {
        const p = r.product;
        const badge = !p.isActive ? '<span class="badge badge-muted">無効</span>' : r.needsOrder && !r.covered ? '<span class="badge badge-warn">▲ 要発注</span>' : r.needsOrder ? '<span class="badge badge-info">発注済み</span>' : '<span class="badge badge-ok">十分</span>';
        return `<tr class="${r.needsOrder ? (r.covered ? 'row-covered' : 'row-warn') : ''} ${p.isActive ? '' : 'row-inactive'}">
  <td>${badge}</td><td><a href="#/products/${p.id}">${esc(p.name)}</a></td><td class="small">${esc(p.category)}</td><td class="small">${esc(p.supplier?.name)}</td>
  <td class="num"><strong class="qty">${p.stock}</strong> <span class="small muted">${esc(p.unit)}</span></td><td class="num">${p.reorderPoint}</td><td class="num">${p.targetStock}</td>
  <td class="num">${r.onOrder > 0 ? r.onOrder : '—'}</td><td class="num">${num(p.unitPrice)}</td><td class="num">${num(r.stockValue)}</td></tr>`;
      }).join('');
    };
    renderRows();
    root.querySelector('#s-q').addEventListener('input', (e) => { st.q = e.target.value; renderRows(); });
    root.querySelector('#s-cat').addEventListener('change', (e) => { st.category = e.target.value; renderRows(); });
    root.querySelector('#s-needs').addEventListener('change', (e) => { st.onlyNeeds = e.target.checked; renderRows(); });
    root.querySelector('#s-inactive').addEventListener('change', async (e) => {
      st.includeInactive = e.target.checked;
      data = await api.stockList(st.includeInactive);
      if (ctx.alive()) renderRows();
    });
  },
};

// ---------- 入出庫の記録 ----------
const MV_TYPES = ['Receive', 'Use', 'Sale', 'Waste'];
const HINT = { Receive: '届いた', Use: 'お店で使った', Sale: '物販で売れた', Waste: '期限切れ・破損' };
views.movements = {
  title: '入出庫の記録', staff: true,
  async mount(root, ctx) {
    const typeParam = MV_TYPES.find((t) => t.toLowerCase() === String(ctx.query.type || '').toLowerCase());
    const st = { type: typeParam || 'Use', category: '', q: '', selectedId: Number(ctx.query.product) || null, qty: 1, note: '', message: null, ok: false, alertNote: null, busy: false };
    const head = pageHead('入出庫の記録', '種類 → 商品 → 数 の順にタップして「記録する」。タブレットでも押しやすい大きさにしています。');
    root.innerHTML = head + loading;
    let data = await api.movementsPage();
    if (!ctx.alive()) return;
    root.innerHTML = head + `
<div class="type-switch" role="radiogroup" aria-label="種類" id="mv-types"></div>
<div class="record-layout">
  <section class="picker" aria-label="商品を選ぶ">
    <div class="chips" id="mv-cats"></div>
    <input type="search" class="search-lg" id="mv-q" placeholder="商品名で探す" aria-label="商品名で探す" />
    <div class="tiles" id="mv-tiles"></div>
  </section>
  <aside class="record-panel" aria-label="記録する" id="mv-panel"></aside>
</div>
<section class="card" id="mv-today"></section>`;
    const $ = (s) => root.querySelector(s);
    const selected = () => data.rows.find((r) => r.product.id === st.selectedId);
    const after = (stock) => (st.type === 'Receive' ? stock + st.qty : stock - st.qty);

    const renderTypes = () => {
      $('#mv-types').innerHTML = MV_TYPES.map((t) => `<button type="button" role="radio" aria-checked="${st.type === t}" class="type-btn ${mvClass(t)} ${st.type === t ? 'selected' : ''}" data-type="${t}"><span class="type-name">${typeLong(t)}</span><span class="type-hint">${HINT[t]}</span></button>`).join('');
    };
    const renderCats = () => {
      $('#mv-cats').innerHTML = [['', 'すべて'], ...data.categories.map((c) => [c, c])].map(([v, l]) => `<button type="button" class="chip ${st.category === v ? 'selected' : ''}" data-cat="${esc(v)}">${esc(l)}</button>`).join('');
    };
    const renderTiles = () => {
      const q = st.q.trim().toLowerCase();
      const rows = data.rows.filter((r) => (!st.category || r.product.category === st.category) && (!q || r.product.name.toLowerCase().includes(q)));
      $('#mv-tiles').innerHTML = rows.length === 0 ? '<div class="empty" style="grid-column:1/-1">当てはまる商品がありません。</div>' : rows.map((r) => {
        const p = r.product;
        return `<button type="button" class="tile ${p.id === st.selectedId ? 'selected' : ''} ${r.needsOrder ? 'tile-warn' : ''}" data-pid="${p.id}">
  <span class="tile-name">${esc(p.name)}</span>
  <span class="tile-stock">${r.needsOrder ? '<span class="badge badge-warn">▲</span>' : ''}<strong>${p.stock}</strong> <small>${esc(p.unit)}</small></span></button>`;
      }).join('');
    };
    const renderPanel = () => {
      const sel = selected();
      let h = '';
      if (sel) {
        const p = sel.product;
        h = `<div class="panel-product"><span class="mv ${mvClass(st.type)}">${typeLong(st.type)}</span><h2>${esc(p.name)}</h2>
  <p class="muted">いまの在庫 <strong class="qty">${p.stock}</strong> ${esc(p.unit)} ・ 発注点 ${p.reorderPoint}</p></div>
<div class="stepper" aria-label="数量">
  <button type="button" class="step" data-step="-1" aria-label="1つ減らす">−</button>
  <input type="number" inputmode="numeric" min="1" id="mv-qty" value="${st.qty}" aria-label="数量" />
  <button type="button" class="step" data-step="1" aria-label="1つ増やす">＋</button>
  <span class="unit">${esc(p.unit)}</span>
</div>
<div class="quick">${[1, 2, 3, 5, 10].map((n) => `<button type="button" class="chip ${st.qty === n ? 'selected' : ''}" data-qty="${n}">${n}</button>`).join('')}</div>
<p class="after" id="mv-after">記録すると在庫は <strong>${after(p.stock)}</strong> ${esc(p.unit)} になります</p>
<input type="text" class="memo" id="mv-note" placeholder="メモ（任意）例: 割れていた・店頭で販売" maxlength="200" aria-label="メモ" value="${esc(st.note)}" />
<button type="button" class="btn btn-primary btn-lg btn-block" id="mv-record" ${st.busy ? 'disabled' : ''}>${st.busy ? '記録しています…' : '記録する'}</button>`;
      } else {
        h = '<div class="empty">左の一覧から商品を選んでください。</div>';
      }
      if (st.message) h += `<div class="alert ${st.ok ? 'alert-success' : 'alert-error'}" role="status">${esc(st.message)}</div>`;
      if (st.alertNote) h += `<div class="alert alert-warn" role="status">${esc(st.alertNote)}</div>`;
      $('#mv-panel').innerHTML = h;
    };
    const renderToday = () => {
      $('#mv-today').innerHTML = `<div class="card-head"><h2>今日の記録</h2><span class="small muted">ほかの端末で記録した分も、ここに出ます</span></div>` +
        (data.today.length === 0 ? '<div class="empty">今日はまだ記録がありません。</div>' : `<ul class="feed">${data.today.map((m) => `
<li><span class="small muted">${ftime(m.at)}</span><span class="mv ${mvClass(m.type)}">${TYPE[m.type]}</span>
  <span class="grow">${esc(m.product?.name)} ${m.note ? `<span class="small muted">（${esc(m.note)}）</span>` : ''}</span>
  <span class="num"><strong>${signed(m.delta)}</strong> <span class="small muted">→ ${m.stockAfter}</span></span>
  <span class="small muted">${esc(m.actor)}</span></li>`).join('')}</ul>`);
    };
    const updateAfter = () => {
      const sel = selected();
      const el = $('#mv-after');
      if (sel && el) el.innerHTML = `記録すると在庫は <strong>${after(sel.product.stock)}</strong> ${esc(sel.product.unit)} になります`;
      root.querySelectorAll('[data-qty]').forEach((b) => b.classList.toggle('selected', Number(b.dataset.qty) === st.qty));
    };
    const renderAll = () => { renderTypes(); renderCats(); renderTiles(); renderPanel(); renderToday(); };
    renderAll();

    const record = async () => {
      const sel = selected();
      if (!sel || st.busy) return;
      st.busy = true; renderPanel();
      const r = await api.record({ productId: sel.product.id, type: st.type, quantity: st.qty, note: st.note }, user);
      if (!ctx.alive()) return;
      st.busy = false; st.ok = r.ok; st.alertNote = null;
      if (r.ok) {
        st.message = `記録しました: ${sel.product.name} ${TYPE[st.type]} ${signed(r.movement.delta)} → 在庫 ${r.stockAfter} ${sel.product.unit}`;
        if (r.alertCreated) st.alertNote = `在庫が発注点（${sel.product.reorderPoint}）を下回りました。管理者にお知らせを出しました。`;
        st.qty = 1; st.note = '';
      } else {
        st.message = r.error;
      }
      data = await api.movementsPage();
      if (!ctx.alive()) return;
      renderTiles(); renderPanel(); renderToday();
    };

    root.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t || !root.contains(t)) return;
      if (t.dataset.type) { st.type = t.dataset.type; renderTypes(); renderPanel(); }
      else if (t.dataset.cat !== undefined) { st.category = t.dataset.cat; renderCats(); renderTiles(); }
      else if (t.dataset.pid) {
        st.selectedId = Number(t.dataset.pid); st.qty = 1; st.message = null; st.alertNote = null;
        renderTiles(); renderPanel();
        if (window.matchMedia('(max-width: 1100px)').matches) $('#mv-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      else if (t.dataset.step) { st.qty = Math.max(1, st.qty + Number(t.dataset.step)); $('#mv-qty').value = st.qty; updateAfter(); }
      else if (t.dataset.qty) { st.qty = Number(t.dataset.qty); $('#mv-qty').value = st.qty; updateAfter(); }
      else if (t.id === 'mv-record') record();
    });
    root.addEventListener('input', (e) => {
      if (e.target.id === 'mv-q') { st.q = e.target.value; renderTiles(); }
      else if (e.target.id === 'mv-note') st.note = e.target.value;
      else if (e.target.id === 'mv-qty') { const n = parseInt(e.target.value, 10); st.qty = Number.isNaN(n) ? 0 : n; updateAfter(); }
    });
  },
};

// ---------- 発注リスト ----------
views.plan = {
  title: '発注リスト',
  async mount(root, ctx) {
    const qty = new Map();
    const excluded = new Set();
    let message = null, ok = false, busy = false;
    const desc = '「現在庫 ＋ 発注中」が発注点を下回った品目です。発注数の目安 ＝ 適正在庫 − 現在庫 − 発注中 を、1回の発注単位（ロット）の倍数に切り上げています。 数は直せます（ロットの倍数にそろえます）。';
    root.innerHTML = pageHead('発注リスト', desc) + loading;
    const { groups } = await api.plan();
    if (!ctx.alive()) return;
    const Q = (l) => (qty.has(l.item.id) ? qty.get(l.item.id) : l.quantity);
    const total = (g) => g.lines.filter((l) => !excluded.has(l.item.id)).reduce((s, l) => s + Q(l) * l.item.unitPrice, 0);
    const csvRows = (gs) => [['仕入先', 'カテゴリ', '商品', '単位', '現在庫', '発注点', '適正在庫', '発注中', '発注単位', '発注数', '単価', '金額'],
      ...gs.flatMap((g) => g.lines.filter((l) => !excluded.has(l.item.id)).map((l) => { const i = l.item; return [g.supplier.name, i.category, i.name, i.unit, i.stock, i.reorderPoint, i.targetStock, i.onOrder, i.orderLot, Q(l), i.unitPrice, Q(l) * i.unitPrice]; }))];
    const render = () => {
      const tday = today();
      root.innerHTML = pageHead('発注リスト', desc, groups.length ? '<button type="button" class="btn btn-ghost" data-csv="all">すべて CSV で出す</button>' : '') +
        alertBox(message, ok) +
        (groups.length === 0 ? '<div class="empty">いま発注が必要な品目はありません。</div>' : '') +
        groups.map((g) => {
          const s = g.supplier;
          return `<section class="card supplier-card">
  <div class="card-head">
    <div><h2>${esc(s.name)}</h2><div class="small muted"><span class="badge badge-brand">${METHOD[s.orderMethod]} で発注</span> 届くまで約 ${s.leadTimeDays} 日（${fdate(addDays(tday, s.leadTimeDays))} ごろ）${s.note ? `<span> ・ ${esc(s.note)}</span>` : ''}</div></div>
    <div class="total"><span class="small muted">合計（税抜）</span><strong>${yen(total(g))}</strong></div>
  </div>
  <div class="scroll-x"><table class="table plan-table">
    <thead><tr><th class="center">発注</th><th>商品</th><th class="num">現在庫</th><th class="num">発注点</th><th class="num">適正在庫</th><th class="num">発注中</th><th class="num">発注単位</th><th class="num">発注数</th><th class="num">単価</th><th class="num">金額</th></tr></thead>
    <tbody>${g.lines.map((l) => {
      const i = l.item; const inc = !excluded.has(i.id);
      return `<tr class="${inc ? '' : 'row-inactive'}">
  <td class="center"><input type="checkbox" data-toggle="${i.id}" ${inc ? 'checked' : ''} aria-label="${esc(i.name)} を発注する" /></td>
  <td>${esc(i.name)} <div class="small muted">${esc(i.category)}</div></td>
  <td class="num"><strong class="warn-text">${i.stock}</strong> <span class="small muted">${esc(i.unit)}</span></td>
  <td class="num">${i.reorderPoint}</td><td class="num">${i.targetStock}</td><td class="num">${i.onOrder > 0 ? i.onOrder : '—'}</td><td class="num">${i.orderLot}</td>
  <td class="num"><input class="qty-input" type="number" inputmode="numeric" min="0" step="${i.orderLot}" value="${Q(l)}" data-qty="${i.id}" data-lot="${i.orderLot}" aria-label="${esc(i.name)} の発注数" /> <span class="small muted">${esc(i.unit)}</span></td>
  <td class="num">${num(i.unitPrice)}</td><td class="num">${num(inc ? Q(l) * i.unitPrice : 0)}</td></tr>`;
    }).join('')}</tbody>
  </table></div>
  <div class="card-actions">
    <button type="button" class="btn btn-ghost" data-csv="${s.id}">CSV</button>
    <button type="button" class="btn btn-primary" data-place="${s.id}" ${busy ? 'disabled' : ''}>発注済みにして発注書を作る</button>
  </div>
</section>`;
        }).join('');
    };
    render();
    root.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.toggle) { const id = Number(t.dataset.toggle); t.checked ? excluded.delete(id) : excluded.add(id); render(); }
      else if (t.dataset.qty) { const n = parseInt(t.value, 10); if (!Number.isNaN(n)) qty.set(Number(t.dataset.qty), roundUpToLot(n, Number(t.dataset.lot))); render(); }
    });
    root.addEventListener('click', async (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.csv) {
        const stamp = dayKey(today()).replaceAll('-', '');
        if (t.dataset.csv === 'all') downloadCsv(`発注リスト_${stamp}.csv`, csvRows(groups));
        else { const g = groups.find((x) => x.supplier.id === Number(t.dataset.csv)); downloadCsv(`発注リスト_${stamp}_${g.supplier.name}.csv`, csvRows([g])); }
      } else if (t.dataset.place) {
        const g = groups.find((x) => x.supplier.id === Number(t.dataset.place));
        busy = true; render();
        const lines = g.lines.filter((l) => !excluded.has(l.item.id)).map((l) => ({ productId: l.item.id, quantity: Q(l) }));
        const r = await api.placeOrder(g.supplier.id, lines, user);
        if (!ctx.alive()) return;
        busy = false; ok = r.ok;
        if (r.ok) { navigate(`/orders/${r.order.id}?placed=1`); return; }
        message = r.error; render();
      }
    });
  },
};

// ---------- 発注書・入荷 ----------
views.orders = {
  title: '発注書・入荷',
  async mount(root, ctx) {
    const head = pageHead('発注書・入荷', '発注中の発注書は、届いたら「入荷を記録」。入出庫の画面で入荷を記録しても、古い発注書から順に「届いた」になります。', '<a class="btn btn-primary" href="#/orders/plan">発注リストへ</a>');
    root.innerHTML = head + loading;
    const orders = await api.orders();
    if (!ctx.alive()) return;
    const tday = today();
    root.innerHTML = head + `<div class="card flush scroll-x"><table class="table">
  <thead><tr><th>状態</th><th>発注番号</th><th>仕入先</th><th>発注日</th><th>届く予定</th><th class="num">品目</th><th class="num">金額（税抜）</th><th></th></tr></thead>
  <tbody>${orders.map((o) => {
    const late = o.status === 'Ordered' && D(o.expectedOn) < tday;
    return `<tr class="${o.status === 'Ordered' ? '' : 'row-done'}">
  <td><span class="badge ${statusBadge(o.status)}">${STATUS[o.status]}</span> ${late ? '<span class="badge badge-warn">遅れ</span>' : ''}</td>
  <td class="mono"><a href="#/orders/${o.id}">${o.number}</a></td><td>${esc(o.supplier?.name)}</td><td class="small">${fdt(o.orderedAt)}</td>
  <td class="small">${o.status === 'Received' && o.receivedAt ? `${fdt(o.receivedAt)} 入荷` : fdate(o.expectedOn)}</td>
  <td class="num">${o.lines.length}</td><td class="num">${num(o.total)}</td>
  <td class="nowrap"><a class="text-link" href="#/orders/${o.id}">開く</a> ・ <a class="text-link" href="#/orders/${o.id}/print">発注書</a></td></tr>`;
  }).join('')}</tbody></table></div>`;
  },
};

views.order = {
  title: '発注書',
  async mount(root, ctx) {
    const id = Number(ctx.params[0]);
    const received = new Map();
    let message = null, ok = false, busy = false, placed = ctx.query.placed === '1';
    root.innerHTML = loading;
    let o = await api.order(id);
    if (!ctx.alive()) return;
    const R = (l) => (received.has(l.id) ? received.get(l.id) : l.remaining);
    const render = () => {
      if (!o) { root.innerHTML = '<div class="empty">発注書が見つかりません。</div>'; return; }
      document.title = `${o.number} | 在庫・発注`;
      const open = o.status === 'Ordered';
      const s = o.supplier;
      const how = s ? ({ Fax: '発注書を印刷して FAX してください。', Email: `発注書を PDF に保存して ${s.email} に送ってください。` }[s.orderMethod] || '仕入先の Web サイトから、同じ内容で注文してください。') : '';
      root.innerHTML = `
<div class="page-head">
  <div><p class="eyebrow"><a href="#/orders">発注書・入荷</a> ／ ${o.number}</p>
    <h1>${esc(s?.name)} への発注 <span class="badge ${statusBadge(o.status)}">${STATUS[o.status]}</span></h1>
    <p class="muted">発注 ${fdt(o.orderedAt)}（${esc(o.orderedBy)}）・ 届く予定 ${fdate(o.expectedOn)} ${o.receivedAt ? `・ 入荷 ${fdt(o.receivedAt)}` : ''}</p></div>
  <a class="btn btn-ghost" href="#/orders/${o.id}/print">発注書を開く（印刷用）</a>
</div>
${placed && open ? `<div class="alert alert-success" role="status">発注済みにしました。この数は「発注中」になり、発注リストの計算から引かれます。 <span>${esc(how)}</span></div>` : ''}
${alertBox(message, ok)}
<section class="card">
  <div class="scroll-x"><table class="table">
    <thead><tr><th>商品</th><th class="num">発注数</th><th class="num">入荷済み</th><th class="num">残り</th><th class="num">単価</th><th class="num">金額</th>${open ? '<th class="num">今回届いた数</th>' : ''}</tr></thead>
    <tbody>${o.lines.map((l) => `<tr>
      <td>${esc(l.product?.name)}</td><td class="num">${l.quantity} <span class="small muted">${esc(l.product?.unit)}</span></td><td class="num">${l.receivedQuantity}</td>
      <td class="num">${l.remaining > 0 ? l.remaining : '—'}</td><td class="num">${num(l.unitPrice)}</td><td class="num">${num(l.quantity * l.unitPrice)}</td>
      ${open ? `<td class="num">${l.remaining > 0 ? `<input class="qty-input" type="number" inputmode="numeric" min="0" max="${l.remaining}" value="${R(l)}" data-line="${l.id}" data-max="${l.remaining}" aria-label="${esc(l.product?.name)} の届いた数" />` : ''}</td>` : ''}
    </tr>`).join('')}</tbody>
    <tfoot><tr><th colspan="5">合計（税抜）</th><th class="num">${yen(o.total)}</th>${open ? '<th></th>' : ''}</tr></tfoot>
  </table></div>
  ${open ? `<div class="card-actions"><button type="button" class="btn btn-danger-ghost" id="o-cancel" ${busy ? 'disabled' : ''}>発注を取り消す</button><span class="grow"></span><button type="button" class="btn btn-primary" id="o-receive" ${busy ? 'disabled' : ''}>${busy ? '記録しています…' : '入荷を記録する'}</button></div>` : ''}
</section>`;
    };
    render();
    root.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.dataset.line) return;
      const n = parseInt(t.value, 10);
      if (!Number.isNaN(n)) received.set(Number(t.dataset.line), Math.min(Math.max(n, 0), Number(t.dataset.max)));
      t.value = R({ id: Number(t.dataset.line), remaining: Number(t.dataset.max) });
    });
    root.addEventListener('click', async (e) => {
      const t = e.target.closest('button');
      if (!t || !o) return;
      if (t.id === 'o-receive') {
        busy = true; render();
        const map = {};
        o.lines.filter((l) => l.remaining > 0).forEach((l) => { map[l.id] = R(l); });
        const r = await api.receive(o.id, map, user);
        if (!ctx.alive()) return;
        busy = false; ok = r.ok; placed = false;
        message = r.ok ? (r.order?.status === 'Received' ? '入荷を記録しました。全部届いたので、この発注書は「入荷済み」になりました。' : '入荷を記録しました。まだ届いていない分は「発注中」のまま残ります。') : r.error;
        received.clear();
        o = await api.order(id);
        if (ctx.alive()) render();
      } else if (t.id === 'o-cancel') {
        busy = true; render();
        const r = await api.cancelOrder(o.id, user);
        if (!ctx.alive()) return;
        busy = false; ok = r.ok; placed = false;
        message = r.ok ? '発注を取り消しました。発注リストに戻ります。' : r.error;
        o = await api.order(id);
        if (ctx.alive()) render();
      }
    });
  },
};

views.print = {
  title: '発注書', plain: true,
  async mount(root, ctx) {
    root.innerHTML = loading;
    const o = await api.order(Number(ctx.params[0]));
    if (!ctx.alive()) return;
    if (!o) { root.innerHTML = '<p class="empty">発注書が見つかりません。</p>'; return; }
    document.title = `発注書 ${o.number}`;
    const s = o.supplier;
    const blanks = Array.from({ length: Math.max(0, 8 - o.lines.length) }, (_, i) => `<tr class="blank"><td class="center">${o.lines.length + i + 1}</td><td></td><td></td><td></td><td></td><td></td></tr>`).join('');
    root.innerHTML = `
<div class="print-toolbar no-print"><a href="#/orders/${o.id}">← 発注書の画面に戻る</a><span class="grow"></span><button type="button" class="btn btn-primary" id="do-print">印刷する（PDF に保存もできます）</button></div>
<article class="po-sheet">
  <header class="po-head"><h1>発 注 書</h1>
    <dl class="po-meta"><div><dt>発注番号</dt><dd class="mono">${o.number}</dd></div><div><dt>発注日</dt><dd>${fdateLong(o.orderedAt)}</dd></div><div><dt>納品希望日</dt><dd>${fdateLong(o.expectedOn)}</dd></div></dl>
  </header>
  <div class="po-parties">
    <div class="po-to"><p class="po-supplier">${esc(s?.name)} 御中</p>
      <p class="small">${s?.contactName ? `${esc(s.contactName)} 様<br />` : ''}${s?.phone ? `TEL ${esc(s.phone)}` : ''}${s?.fax ? `　FAX ${esc(s.fax)}` : ''}${s?.email ? `<br />${esc(s.email)}` : ''}</p>
      <p>下記のとおり発注いたします。</p></div>
    <div class="po-from"><p><strong>${SHOP.name}</strong></p><p class="small">${SHOP.address}<br />TEL ${SHOP.phone}<br />担当: ${esc(o.orderedBy)}</p></div>
  </div>
  <p class="po-total">ご発注金額（税抜） <strong>${yen(o.total)}</strong></p>
  <table class="po-table">
    <thead><tr><th class="center">No.</th><th>品名</th><th class="num">数量</th><th>単位</th><th class="num">単価</th><th class="num">金額</th></tr></thead>
    <tbody>${o.lines.map((l, i) => `<tr><td class="center">${i + 1}</td><td>${esc(l.product?.name)}</td><td class="num">${l.quantity}</td><td>${esc(l.product?.unit)}</td><td class="num">${num(l.unitPrice)}</td><td class="num">${num(l.quantity * l.unitPrice)}</td></tr>`).join('')}${blanks}</tbody>
    <tfoot><tr><th colspan="5" class="num">合計（税抜）</th><th class="num">${num(o.total)}</th></tr></tfoot>
  </table>
  <div class="po-note"><p class="small"><strong>備考</strong></p><p class="small">${esc(o.note || '消費税は別途ご請求ください。納品の際は、この発注番号をお書き添えください。')}</p></div>
  <p class="po-demo small">※ デモ用の発注書です。店名・仕入先・金額はすべて架空です。 制作: ひまつくり工房</p>
</article>`;
    root.querySelector('#do-print').addEventListener('click', () => window.print());
  },
};

// ---------- 棚卸 ----------
views.stocktake = {
  title: '棚卸',
  async mount(root, ctx) {
    const head = pageHead('棚卸', '数えた数をまとめて入れると、帳簿（入出庫の合計）との差異がその場で出ます。「差異を反映する」で、差のある品目だけ棚卸調整として記録します。空欄の品目は変えません。');
    root.innerHTML = head + loading;
    let rows = await api.stocktake();
    if (!ctx.alive()) return;
    const counted = new Map();
    let result = null, confirm = false, busy = false;
    const diff = (r) => (counted.has(r.productId) ? counted.get(r.productId) - r.systemStock : null);
    const entered = () => rows.filter((r) => counted.has(r.productId)).length;
    const withDiff = () => rows.filter((r) => { const d = diff(r); return d !== null && d !== 0; }).length;
    const diffAmount = () => rows.reduce((s, r) => s + (diff(r) ?? 0) * r.unitPrice, 0);

    const renderResult = () => {
      if (!result) return '';
      return result.errors.length === 0
        ? `<div class="alert alert-success" role="status">反映しました: 調整 ${result.adjusted} 品目、差なし ${result.unchanged} 品目（差異金額 ${signed(result.amount)} 円）。</div>`
        : `<div class="alert alert-error" role="status">${result.errors.map((e) => `<div>${esc(e)}</div>`).join('')}</div>`;
    };
    const renderBar = () => {
      const e = entered(), w = withDiff();
      root.querySelector('#st-bar').innerHTML = `
<span>入力 <strong>${e}</strong> / ${rows.length} 品目</span>
<span>差異あり <strong class="${w > 0 ? 'warn-text' : ''}">${w}</strong> 品目</span>
<span>差異金額 <strong>${signed(diffAmount())}</strong> 円</span>
<span class="grow"></span>
<button type="button" class="btn btn-ghost" data-act="clear" ${e === 0 ? 'disabled' : ''}>入力を消す</button>
${confirm ? `<span class="small">差のある ${w} 品目を調整します。</span><button type="button" class="btn btn-ghost" data-act="cancel">やめる</button><button type="button" class="btn btn-primary" data-act="apply" ${busy ? 'disabled' : ''}>${busy ? '反映しています…' : '反映する'}</button>`
    : `<button type="button" class="btn btn-primary" data-act="confirm" ${e === 0 ? 'disabled' : ''}>差異を反映する</button>`}`;
    };
    const diffCells = (r) => {
      const d = diff(r);
      const a = d === null ? null : d * r.unitPrice;
      return [d === null ? '' : `<strong class="${d < 0 ? 'warn-text' : d > 0 ? 'info-text' : 'muted'}">${signed(d)}</strong>`, a ? signed(a) : ''];
    };
    const updateRow = (pid) => {
      const r = rows.find((x) => x.productId === pid);
      const tr = root.querySelector(`tr[data-pid="${pid}"]`);
      const [d, a] = diffCells(r);
      tr.querySelector('.st-diff').innerHTML = d;
      tr.querySelector('.st-amt').innerHTML = a;
      const dv = diff(r);
      tr.classList.toggle('row-diff', dv !== null && dv !== 0);
      renderBar();
    };
    const render = () => {
      const cats = [...new Set(rows.map((r) => r.category))];
      root.innerHTML = head + renderResult() + '<div class="stocktake-bar" id="st-bar"></div>' + cats.map((c) => `
<section class="card flush"><h2 class="card-title">${esc(c)}</h2>
<div class="scroll-x"><table class="table stocktake-table">
  <thead><tr><th>商品</th><th class="num">帳簿の在庫</th><th class="num">数えた数</th><th class="num">差異</th><th class="num">差異金額</th></tr></thead>
  <tbody>${rows.filter((r) => r.category === c).map((r) => {
    const [d, a] = diffCells(r);
    const dv = diff(r);
    return `<tr data-pid="${r.productId}" class="${dv !== null && dv !== 0 ? 'row-diff' : ''}">
  <td>${esc(r.name)}</td><td class="num">${r.systemStock} <span class="small muted">${esc(r.unit)}</span></td>
  <td class="num"><div class="count-input"><input type="number" inputmode="numeric" min="0" value="${counted.has(r.productId) ? counted.get(r.productId) : ''}" data-count="${r.productId}" aria-label="${esc(r.name)} の数えた数" /><button type="button" class="chip" title="帳簿と同じ数を入れる" data-same="${r.productId}">同じ</button></div></td>
  <td class="num st-diff">${d}</td><td class="num small st-amt">${a}</td></tr>`;
  }).join('')}</tbody>
</table></div></section>`).join('');
      renderBar();
    };
    render();
    root.addEventListener('input', (e) => {
      const t = e.target;
      if (!t.dataset.count) return;
      const pid = Number(t.dataset.count);
      const n = parseInt(t.value, 10);
      if (t.value === '' || Number.isNaN(n)) counted.delete(pid); else counted.set(pid, n);
      updateRow(pid);
    });
    root.addEventListener('click', async (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.same) {
        const pid = Number(t.dataset.same);
        const r = rows.find((x) => x.productId === pid);
        counted.set(pid, r.systemStock);
        root.querySelector(`input[data-count="${pid}"]`).value = r.systemStock;
        updateRow(pid);
      } else if (t.dataset.act === 'clear') { counted.clear(); confirm = false; render(); }
      else if (t.dataset.act === 'confirm') { confirm = true; renderBar(); }
      else if (t.dataset.act === 'cancel') { confirm = false; renderBar(); }
      else if (t.dataset.act === 'apply') {
        busy = true; renderBar();
        const input = rows.filter((r) => counted.has(r.productId)).map((r) => ({ productId: r.productId, name: r.name, unitPrice: r.unitPrice, counted: counted.get(r.productId) }));
        result = await api.applyStocktake(input, user);
        if (!ctx.alive()) return;
        busy = false; confirm = false;
        rows = await api.stocktake();
        if (!ctx.alive()) return;
        if (result.errors.length === 0) counted.clear();
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  },
};

// ---------- 履歴 ----------
views.history = {
  title: '入出庫の履歴',
  async mount(root, ctx) {
    const head = pageHead('入出庫の履歴', '在庫の数は、ここに並んでいる記録の合計です。記録は消さずに残し、数え直したときは棚卸調整で合わせます。');
    const st = { from: addDays(today(), -6), to: today(), productId: Number(ctx.query.product) || 0, type: '' };
    root.innerHTML = head + loading;
    const products = await api.products();
    let rows = await api.history(st.from, st.to, st.productId);
    if (!ctx.alive()) return;
    root.innerHTML = head + `
<div class="filters">
  <label>期間 <input type="date" id="h-from" value="${dayKey(st.from)}" /></label><span>〜</span>
  <input type="date" id="h-to" value="${dayKey(st.to)}" aria-label="期間の終わり" />
  <select id="h-product" aria-label="商品"><option value="0">すべての商品</option>${products.map((p) => `<option value="${p.id}" ${p.id === st.productId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
  <select id="h-type" aria-label="種類"><option value="">すべての種類</option>${Object.keys(TYPE).map((t) => `<option value="${t}">${typeLong(t)}</option>`).join('')}</select>
  <span class="grow"></span><span class="small muted" id="h-count"></span>
</div>
<div class="card flush scroll-x"><table class="table">
  <thead><tr><th>日時</th><th>種類</th><th>商品</th><th class="num">増減</th><th class="num">記録後の在庫</th><th>担当</th><th>メモ</th></tr></thead>
  <tbody id="h-body"></tbody>
</table></div>`;
    const renderRows = () => {
      const list = rows.filter((m) => !st.type || m.type === st.type);
      root.querySelector('#h-count').textContent = `${list.length} 件${rows.length >= 300 ? '（新しい300件まで）' : ''}`;
      root.querySelector('#h-body').innerHTML = list.length === 0 ? '<tr><td colspan="7" class="muted center">この条件の記録はありません。</td></tr>' : list.map((m) => `<tr>
  <td class="small nowrap">${fdt(m.at)}</td><td><span class="mv ${mvClass(m.type)}">${TYPE[m.type]}</span></td><td>${esc(m.product?.name)}</td>
  <td class="num"><strong>${signed(m.delta)}</strong></td><td class="num">${m.stockAfter} <span class="small muted">${esc(m.product?.unit)}</span></td>
  <td class="small">${esc(m.actor)}</td><td class="small muted">${esc(m.note)}</td></tr>`).join('');
    };
    renderRows();
    const reload = async () => {
      root.querySelector('#h-body').style.opacity = '.5';
      rows = await api.history(st.from, st.to, st.productId);
      if (!ctx.alive()) return;
      root.querySelector('#h-body').style.opacity = '';
      renderRows();
    };
    root.querySelector('#h-from').addEventListener('change', (e) => { if (e.target.value) { st.from = parseDayKey(e.target.value); reload(); } });
    root.querySelector('#h-to').addEventListener('change', (e) => { if (e.target.value) { st.to = parseDayKey(e.target.value); reload(); } });
    root.querySelector('#h-product').addEventListener('change', (e) => { st.productId = Number(e.target.value); reload(); });
    root.querySelector('#h-type').addEventListener('change', (e) => { st.type = e.target.value; renderRows(); });
  },
};

// ---------- 通知 ----------
const CHANNELS = { InApp: '画面のお知らせ', Email: 'メール（送信箱）', Slack: 'Slack', Chatwork: 'Chatwork' };
const NSTATUS = { Shown: ['お知らせ', 'badge-brand'], Outbox: ['送信箱（送っていません）', 'badge-muted'], Mock: ['モック（送っていません）', 'badge-muted'], Sent: ['送信済み', 'badge-ok'], Failed: ['失敗', 'badge-warn'] };
views.notifications = {
  title: '通知',
  async mount(root, ctx) {
    let tab = Object.keys(CHANNELS).find((c) => c.toLowerCase() === String(ctx.query.tab || '').toLowerCase()) || 'InApp';
    let data;
    const render = () => {
      root.innerHTML = pageHead('通知', '在庫が発注点を下回ると、ここにある行き先にお知らせを出します。同じ商品は、入荷して発注点以上に戻るまで1回だけです（出庫のたびには鳴りません）。',
        tab === 'InApp' ? '<button type="button" class="btn btn-ghost" id="n-read">すべて既読にする</button>' : '') + `
<div class="channel-status">
  <div class="ch"><strong>画面のお知らせ</strong><span class="badge badge-ok">いつも出す</span></div>
  <div class="ch"><strong>メール</strong><span class="badge badge-info">送信箱に残す</span> <span class="small muted">宛先 ${NOTIFY.emailTo}</span></div>
  <div class="ch"><strong>Slack</strong><span class="badge badge-info">モック（中身を記録するだけ）</span></div>
  <div class="ch"><strong>Chatwork</strong><span class="badge badge-info">モック（中身を記録するだけ）</span></div>
</div>
<p class="small muted demo-note">このデモは外部に何も送りません。メールは送信箱に、Slack・Chatwork は「送るはずの中身」を記録するだけです。</p>
<div class="tabs" role="tablist">${Object.entries(CHANNELS).map(([c, l]) => `<button type="button" role="tab" aria-selected="${tab === c}" class="tab ${tab === c ? 'selected' : ''}" data-tab="${c}">${l} <span class="count">${data ? data.counts[c] || 0 : ''}</span></button>`).join('')}</div>
<div id="n-list">${data ? '' : loading}</div>`;
      if (!data) return;
      const items = data.items;
      root.querySelector('#n-list').innerHTML = items.length === 0 ? '<div class="empty">まだありません。</div>' : `<div class="notice-list">${items.map((n, i) => {
        const [sn, sc] = NSTATUS[n.status];
        const body = n.channel === 'Slack' || n.channel === 'Chatwork'
          ? `<details ${i === 0 ? 'open' : ''}><summary class="small">送る中身（${n.channel === 'Slack' ? 'JSON' : 'フォーム'}）</summary><pre class="payload">${esc(n.channel === 'Chatwork' ? decodeURIComponent(n.payload || '') : n.payload)}</pre></details>`
          : `<pre class="body">${esc(n.body)}</pre>`;
        return `<article class="notice ${n.channel === 'InApp' && !n.isRead ? 'unread' : ''}">
  <header><span class="small muted">${fdt(n.createdAt)}</span><span class="badge ${sc}">${sn}</span>${n.channel !== 'InApp' && n.recipient ? `<span class="small muted">宛先: ${esc(n.recipient)}</span>` : ''}</header>
  <h3>${esc(n.title)}</h3>${body}${n.error ? `<p class="small warn-text">エラー: ${esc(n.error)}</p>` : ''}</article>`;
      }).join('')}</div>`;
    };
    const load = async () => { data = await api.notifications(tab); if (ctx.alive()) render(); };
    render();
    load();
    root.addEventListener('click', async (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.tab) { tab = t.dataset.tab; data = null; render(); load(); }
      else if (t.id === 'n-read') { t.disabled = true; await api.markAllRead(); if (ctx.alive()) load(); }
    });
  },
};

// ---------- 仕入先 ----------
views.suppliers = {
  title: '仕入先',
  async mount(root, ctx) {
    let suppliers, editing = null, message = null, ok = false, busy = false;
    const head = () => pageHead('仕入先', '発注のしかた（メール・FAX・Web）と、届くまでの日数（リードタイム）を登録します。連絡先はすべて架空です。', '<button type="button" class="btn btn-ghost" id="sp-new">＋ 仕入先を登録</button>');
    root.innerHTML = head() + loading;
    suppliers = await api.suppliers();
    if (!ctx.alive()) return;
    const f = (k, label, cls = '') => `<label class="field ${cls}"><span>${label}</span><input name="${k}" value="${esc(editing[k] ?? '')}" ${k === 'leadTimeDays' ? 'type="number" min="0" max="60"' : ''} /></label>`;
    const render = () => {
      root.innerHTML = head() + alertBox(message, ok) + (editing ? `
<section class="card"><h2>${editing.id ? esc(editing.name) + ' を編集' : '仕入先を登録'}</h2>
<form id="sp-form" novalidate><div class="form-grid">
  ${f('name', '名前', 'span-2')}${f('contactName', '担当者')}${f('phone', '電話')}${f('fax', 'FAX')}${f('email', 'メール')}
  <label class="field"><span>発注のしかた</span><select name="orderMethod">${Object.entries(METHOD).map(([k, l]) => `<option value="${k}" ${editing.orderMethod === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
  ${f('leadTimeDays', 'リードタイム（日）')}${f('webUrl', 'Web の注文ページ', 'span-2')}${f('note', 'メモ', 'span-2')}
</div><div class="card-actions"><button type="button" class="btn btn-ghost" id="sp-cancel">やめる</button><button type="submit" class="btn btn-primary" ${busy ? 'disabled' : ''}>${busy ? '保存しています…' : '保存する'}</button></div></form></section>` : '') + `
<div class="supplier-grid">${suppliers.map((s) => `
<section class="card"><div class="card-head"><h2>${esc(s.name)}</h2><button type="button" class="link-button" data-edit="${s.id}">編集</button></div>
  <p><span class="badge badge-brand">${METHOD[s.orderMethod]}</span> 届くまで ${s.leadTimeDays} 日 ・ ${s.activeCount} 品目</p>
  <dl class="kv small">${[['担当', s.contactName], ['電話', s.phone], ['FAX', s.fax], ['メール', s.email], ['Web', s.webUrl], ['メモ', s.note]].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
</section>`).join('')}</div>`;
      const form = root.querySelector('#sp-form');
      if (form) form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(form));
        editing = { ...editing, ...fd };
        busy = true; render();
        const r = await api.saveSupplier(editing, user);
        if (!ctx.alive()) return;
        busy = false; ok = r.ok; message = r.ok ? '保存しました。' : r.error;
        if (r.ok) { editing = null; suppliers = await api.suppliers(); if (!ctx.alive()) return; }
        render();
      });
    };
    render();
    root.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.id === 'sp-new') { editing = { id: 0, name: '', orderMethod: 'Email', leadTimeDays: 2 }; message = null; render(); }
      else if (t.id === 'sp-cancel') { editing = null; render(); }
      else if (t.dataset.edit) { editing = { ...suppliers.find((s) => s.id === Number(t.dataset.edit)) }; message = null; render(); root.querySelector('#sp-form input')?.focus(); }
    });
  },
};

// ---------- 商品 ----------
function productView(isNew) {
  return {
    title: isNew ? '商品を登録' : '商品',
    async mount(root, ctx) {
      const id = isNew ? null : Number(ctx.params[0]);
      root.innerHTML = loading;
      let d = await api.productPage(id);
      if (!ctx.alive()) return;
      if (d.notFound) { navigate('/stock'); return; }
      let model = d.product ? { ...d.product } : { id: 0, name: '', category: '', unit: '', supplierId: 0, reorderPoint: 0, targetStock: 1, orderLot: 1, unitPrice: 0, isActive: true };
      let message = null, ok = false, busy = false;
      const render = () => {
        const name = isNew ? '新しい商品' : esc(model.name);
        document.title = `${isNew ? '商品を登録' : model.name} | 在庫・発注`;
        const t = d.trend;
        const inp = (k, label, type = 'text', cls = '', extra = '') => `<label class="field ${cls}"><span>${label}</span><input name="${k}" type="${type}" value="${esc(model[k])}" ${extra} /></label>`;
        root.innerHTML = `
<div class="page-head"><div><p class="eyebrow"><a href="#/stock">在庫一覧</a> ／ ${name}</p><h1>${isNew ? '商品を登録' : esc(model.name)}</h1></div>
  ${!isNew ? `<a class="btn btn-ghost" href="#/movements?product=${model.id}">入出庫を記録</a>` : ''}</div>
${alertBox(message, ok)}
<div class="grid-2">
  <section class="card"><form id="p-form" novalidate><div class="form-grid">
    ${inp('name', '商品名', 'text', 'span-2')}
    ${inp('category', 'カテゴリ', 'text', '', 'list="categories"')}<datalist id="categories">${d.categories.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
    ${inp('unit', '単位', 'text', '', 'placeholder="袋(1kg)・本・個"')}
    <label class="field span-2"><span>仕入先</span><select name="supplierId"><option value="0">選んでください</option>${d.suppliers.map((s) => `<option value="${s.id}" ${s.id === Number(model.supplierId) ? 'selected' : ''}>${esc(s.name)}（${METHOD[s.orderMethod]}・${s.leadTimeDays} 日）</option>`).join('')}</select></label>
    ${inp('reorderPoint', '発注点 <small class="muted">これを下回ったら知らせる</small>', 'number')}
    ${inp('targetStock', '適正在庫 <small class="muted">発注でここまで戻す</small>', 'number')}
    ${inp('orderLot', '1回の発注単位（ロット）', 'number')}
    ${inp('unitPrice', '単価（税抜・円）', 'number')}
    <label class="check span-2"><input type="checkbox" name="isActive" ${model.isActive ? 'checked' : ''} /> 使っている（外すと一覧・発注・アラートから外れます）</label>
  </div>
  <p class="small muted">在庫の数はここでは変えられません。入出庫か棚卸で記録します（あとから理由を追えるように）。</p>
  <div class="card-actions"><a class="btn btn-ghost" href="#/stock">戻る</a><button type="submit" class="btn btn-primary" ${busy ? 'disabled' : ''}>${busy ? '保存しています…' : '保存する'}</button></div></form></section>
  ${t ? `<section class="card"><h2>直近14日の在庫</h2>
    <p class="big">いま <strong class="qty ${t.product.isActive && t.product.stock < t.product.reorderPoint ? 'warn-text' : ''}">${t.product.stock}</strong> ${esc(t.product.unit)}
      <span class="small muted">（発注点 ${t.product.reorderPoint} ・ 適正 ${t.product.targetStock} ${t.onOrder > 0 ? `・ 発注中 ${t.onOrder}` : ''}）</span></p>
    <div class="spark-lg">${sparkline(t.daily, t.product.reorderPoint, t.firstDay, t.product.unit, `${t.product.name} の直近14日の在庫`)}</div>
    <p class="small muted legend-line"><span class="key-line"></span>在庫（その日の終わり） <span class="key-ref"></span>発注点</p>
    <div class="scroll-x"><table class="table small"><thead><tr>${t.daily.map((_, i) => { const x = addDays(D(t.firstDay), i); return `<th class="num">${x.getMonth() + 1}/${x.getDate()}</th>`; }).join('')}</tr></thead>
      <tbody><tr>${t.daily.map((v) => `<td class="num ${v < t.product.reorderPoint ? 'warn-text' : ''}">${v}</td>`).join('')}</tr></tbody></table></div>
    <h3>最近の入出庫</h3>
    <ul class="feed">${d.recent.map((m) => `<li><span class="small muted">${fdt(m.at)}</span><span class="mv ${mvClass(m.type)}">${TYPE[m.type]}</span><span class="grow small muted">${esc(m.actor)} ${esc(m.note)}</span><span class="num"><strong>${signed(m.delta)}</strong> → ${m.stockAfter}</span></li>`).join('')}</ul>
  </section>` : ''}
</div>`;
        root.querySelector('#p-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = Object.fromEntries(new FormData(e.target));
          model = { ...model, ...fd, isActive: !!fd.isActive, supplierId: Number(fd.supplierId) };
          busy = true; render();
          const r = await api.saveProduct(model, user);
          if (!ctx.alive()) return;
          busy = false; ok = r.ok; message = r.ok ? '保存しました。' : r.error;
          if (r.ok && isNew) { navigate(`/products/${r.id}`); return; }
          if (r.ok) { d = await api.productPage(id); if (!ctx.alive()) return; model = { ...d.product }; }
          render();
        });
      };
      render();
    },
  };
}
views.product = productView(false);
views.productNew = productView(true);

// =====================================================================
// ルーター（#/path?query）
// =====================================================================
const ROUTES = [
  [/^\/login$/, 'login'], [/^\/$/, 'dashboard'], [/^\/stock$/, 'stock'], [/^\/movements$/, 'movements'],
  [/^\/orders\/plan$/, 'plan'], [/^\/orders$/, 'orders'], [/^\/orders\/(\d+)$/, 'order'], [/^\/orders\/(\d+)\/print$/, 'print'],
  [/^\/stocktake$/, 'stocktake'], [/^\/history$/, 'history'], [/^\/notifications$/, 'notifications'], [/^\/suppliers$/, 'suppliers'],
  [/^\/products\/new$/, 'productNew'], [/^\/products\/(\d+)$/, 'product'],
];

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs)) };
}
export function navigate(to) { location.hash = '#' + to; }

let routeSeq = 0;
function route() {
  const seq = ++routeSeq;
  const { path, query } = parseHash();
  let name = null, params = [];
  for (const [re, n] of ROUTES) { const m = path.match(re); if (m) { name = n; params = m.slice(1); break; } }
  if (!name) { navigate(user ? (user.isAdmin ? '/' : '/movements') : '/login'); return; }
  if (!user && name !== 'login') { navigate('/login?return=' + encodeURIComponent(path + (Object.keys(query).length ? '?' + new URLSearchParams(query) : ''))); return; }
  if (user && name === 'login') { navigate(user.isAdmin ? '/' : '/movements'); return; }
  let view = views[name];
  if (user && !user.isAdmin && !view.staff && !view.public) view = views.denied;

  const shell = document.getElementById('shell');
  document.title = `${view.title} | 在庫・発注`;
  document.body.classList.toggle('plain', !!view.plain);
  const root = document.createElement('div');
  root.className = 'view';
  if (view.plain) {
    shell.replaceChildren(root);
  } else {
    shell.innerHTML = layoutHtml(path);
    shell.querySelector('#main').append(root);
    shell.querySelector('#logout').addEventListener('click', () => { setUser(null); navigate('/login'); });
    updateBell();
  }
  window.scrollTo(0, 0);
  view.mount(root, { params, query, alive: () => seq === routeSeq });
}

window.addEventListener('hashchange', route);
document.getElementById('demo-reset').addEventListener('click', () => {
  resetDb();
  route();
  const b = document.getElementById('demo-reset');
  b.textContent = '最初の状態に戻しました';
  setTimeout(() => { b.textContent = '最初の状態に戻す'; }, 1800);
});
route();
