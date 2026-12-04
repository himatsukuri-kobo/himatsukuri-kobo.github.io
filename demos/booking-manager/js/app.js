// 予約管理ツール（静的デモ）の画面。ハッシュでページを切り替える（#/book, #/admin など）。
import * as C from './core.js';
const { Fmt, dkey, parseKey, iso, parseIso, addDays, addMin, today, now } = C;

const REPO = 'https://github.com/himatsukuri-kobo/booking-manager';
const PORTFOLIO = 'https://himatsukuri-kobo.github.io/#works';

// ---------------------------------------------------------------------------
// 小さな道具
// ---------------------------------------------------------------------------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const qs = (o) => {
  const p = Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '');
  return p.length ? '?' + p.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&') : '';
};
const link = (path, params = {}) => `#${path}${qs(params)}`;
const go = (path, params = {}) => { location.hash = link(path, params); };
const avatar = (s, cls = '') => s ? `<span class="avatar ${cls}" style="--avatar:${esc(s.color)}" aria-hidden="true">${esc(C.initial(s.name))}</span>` : '';
const srcTag = (src) => `<span class="src src-${src.toLowerCase()}">${esc(C.shortName(src))}</span>`;
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const intOrNull = (v) => (v === undefined || v === null || v === '' || isNaN(+v) ? null : +v);

let flash = null; // 次の画面の上に出すお知らせ
const setFlash = (m, kind = 'success') => { flash = { m, kind }; };

// 架空の API（少し待たせて、本物のサーバーと同じような手ざわりにする）
const wait = () => new Promise((r) => setTimeout(r, 150 + Math.random() * 250));
let busy = 0;
function setBusy(on) {
  busy += on ? 1 : -1;
  document.body.classList.toggle('is-loading', busy > 0);
}
async function api(fn) {
  setBusy(true);
  try { await wait(); return fn(); } finally { setBusy(false); }
}
// ボタンを押したときの「処理中」表示
async function withButton(btn, fn) {
  const label = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner" aria-hidden="true"></span>処理中…'; }
  try { return await api(fn); } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}

// ---------------------------------------------------------------------------
// 状態の用意（業種の切り替え・最初の状態に戻す）
// ---------------------------------------------------------------------------
const ss = (() => { try { return window.sessionStorage; } catch { return null; } })();
const session = { loggedIn: false, manageCode: null, created: new Set() };
function initState(key) {
  C.createState(key);
  try { ss?.setItem('bm-preset', C.S.presetKey); } catch { /* 保存できなくても動く */ }
  session.manageCode = null;
  session.created = new Set();
  formDraft = null;
}
function startPreset() {
  const q = new URLSearchParams(location.search).get('industry');
  return C.PRESETS[q] ? q : (ss?.getItem('bm-preset') && C.PRESETS[ss.getItem('bm-preset')] ? ss.getItem('bm-preset') : 'yoga');
}

// ---------------------------------------------------------------------------
// デモの帯
// ---------------------------------------------------------------------------
function renderBanner(isAdmin) {
  const b = $('#demo-banner');
  b.innerHTML = `
    <div class="demo-banner-inner">
      <span class="demo-note"><strong>デモ</strong>：データは保存されません（読み直すと元に戻ります）</span>
      <span class="demo-switch" role="group" aria-label="業種を切り替える">
        ${Object.values(C.PRESETS).map((p) => `<button type="button" data-preset="${p.key}" class="${C.S.presetKey === p.key ? 'on' : ''}" aria-pressed="${C.S.presetKey === p.key}">${esc(p.label)}</button>`).join('')}
      </span>
      <span class="demo-views">
        <a href="#/" class="${isAdmin ? '' : 'on'}">お客さん画面</a>
        <a href="#/admin" class="${isAdmin ? 'on' : ''}">管理画面</a>
      </span>
      <button type="button" class="demo-reset" data-reset>最初の状態に戻す</button>
      <span class="demo-links">
        <a href="${PORTFOLIO}">← ポートフォリオ</a>
        <a href="${REPO}" target="_blank" rel="noopener">ソースコード（GitHub）</a>
      </span>
    </div>`;
  $$('[data-preset]', b).forEach((btn) => btn.addEventListener('click', async () => {
    if (btn.dataset.preset === C.S.presetKey) return;
    await api(() => initState(btn.dataset.preset));
    setFlash(`業種を「${C.S.label}」に切り替えました（${C.S.shop.shopName}）。`);
    const r = parseRoute();
    const target = r.path.startsWith('/admin') ? r.path.split('/').slice(0, 3).join('/') : '/';
    if (location.hash === '#' + target) render(); else go(target);
  }));
  $('[data-reset]', b).addEventListener('click', async () => {
    if (!confirm('予約・メール・設定を、最初のサンプルデータに戻しますか？')) return;
    await api(() => initState(C.S.presetKey));
    setFlash('最初の状態に戻しました。');
    render();
  });
}

// ---------------------------------------------------------------------------
// 共通の枠（_Layout.cshtml）
// ---------------------------------------------------------------------------
function layout({ admin, home, title, body, active }) {
  const s = C.S.shop, theme = s.theme;
  document.title = `${title} | ${s.shopName}`;
  document.body.className = `${admin ? 'admin' : 'public'} theme-${theme} ${home ? 'is-home' : ''}`;
  $('link[rel=icon]').href = `images/${theme}/logo.svg`;
  const msg = flash ? `<div class="alert alert-${flash.kind === 'error' ? 'error' : 'success'}" role="status">${esc(flash.m)}</div>` : '';
  flash = null;
  if (admin) {
    const nav = [['/admin', 'ホーム'], ['/admin/calendar', 'カレンダー'], ['/admin/reservations', '予約一覧'], ['/admin/new', '＋ 予約を入れる'],
      ['/admin/mails', 'メール'], ['/admin/channels', '外部サイト連携'], ['/admin/report', '集計'], ['/admin/staff', s.staffLabel],
      ['/admin/menus', 'メニュー'], ['/admin/settings', '営業時間・設定']];
    return `
      <header class="admin-header">
        <div class="container header-inner">
          <a class="admin-brand" href="#/admin"><img src="images/${theme}/logo.svg" alt="" width="28" height="28" /><span>予約管理<small>${esc(s.shopName)}</small></span></a>
          <div class="admin-header-right">
            <a class="small" href="#/" target="_blank">お客さん向けの画面 ↗</a>
            <button type="button" class="link-button" data-logout>ログアウト</button>
          </div>
        </div>
        <nav class="admin-nav" aria-label="管理メニュー"><div class="container">
          ${nav.map(([p, l]) => `<a class="${active === p ? 'active' : ''}" href="#${p}">${esc(l)}</a>`).join('')}
        </div></nav>
      </header>
      <main class="container" role="main">${msg}${body}</main>
      <footer class="admin-footer"><div class="container"><p class="credit">予約管理ツール デモ ／ 制作: ひまつくり工房</p></div></footer>`;
  }
  return `
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" href="#/"><img src="images/${theme}/logo.svg" alt="" width="36" height="36" /><span>${esc(s.shopName)}</span></a>
        <nav class="site-nav" aria-label="サイト内">
          <a href="#/?s=menu">メニュー</a><a href="#/?s=staff">${esc(s.staffLabel)}</a><a href="#/?s=access">アクセス</a><a href="#/manage">予約の確認・変更</a>
        </nav>
        <a class="header-cta" href="#/book">予約する</a>
      </div>
    </header>
    <main class="${home ? '' : 'container'}" role="main">${msg ? `<div class="${home ? 'container' : ''}">${msg}</div>` : ''}${body}</main>
    <footer class="site-footer">
      <div class="container footer-inner">
        <div class="footer-shop">
          <img src="images/${theme}/logo.svg" alt="" width="32" height="32" />
          <div><strong>${esc(s.shopName)}</strong><div class="small">${esc(s.address)}</div>${s.phone ? `<div class="small">TEL ${esc(s.phone)}</div>` : ''}</div>
        </div>
        <nav class="footer-links small"><a href="#/book">ご予約</a><a href="#/manage">予約の確認・変更</a><a href="#/credits">写真の出典</a><a href="#/admin">お店の方はこちら</a></nav>
      </div>
      <p class="credit">このサイトは予約管理ツールのデモです（お店・住所・電話番号は架空です）。制作: ひまつくり工房</p>
    </footer>
    ${home ? '<div class="mobile-cta"><a class="btn btn-primary btn-lg" href="#/book">空き時間を見て予約する</a></div>' : ''}`;
}

const menuCard = (m) => {
  const img = C.imagePath(m);
  return `<a class="menu-card" href="${link('/book', { menu: m.id })}">
    ${img ? `<span class="menu-card-photo" style="background-image:url('${img}')" role="img" aria-label="${esc(m.name)} のイメージ写真"></span>` : ''}
    <span class="menu-card-body">
      <span class="menu-card-head"><strong class="menu-card-name">${esc(m.name)}</strong><span class="price">${Fmt.yen(m.price)}</span></span>
      ${m.description ? `<span class="menu-card-desc">${esc(m.description)}</span>` : ''}
      <span class="menu-card-foot">
        <span class="tags"><span class="tag">${m.duration}分</span>${C.isGroup(m) ? `<span class="tag tag-accent">定員${m.capacity}名</span>` : '<span class="tag">マンツーマン</span>'}</span>
        <span class="go">空きを見る →</span>
      </span>
    </span></a>`;
};

const weekDots = (st, withDayClass = false) => `<p class="week-dots" aria-label="出勤する曜日">${WEEK.map((d) =>
  `<span class="${st.offDays.includes(d) ? 'off' : 'on'} ${withDayClass ? Fmt.dayClass(d) : ''}">${Fmt.day(d)}</span>`).join('')}</p>`;

// ---------------------------------------------------------------------------
// お客さん向け: トップ
// ---------------------------------------------------------------------------
function viewHome(q) {
  const s = C.S.shop, theme = s.theme;
  const menus = C.activeMenus();
  const staff = C.sortedStaff().filter((x) => x.isActive);
  const nominatable = menus.some((m) => m.allowNomination);
  const upcoming = C.S.holidays.filter((h) => h.date >= dkey(today())).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10);
  const body = `
  <section class="hero" style="--hero:url('${new URL(`images/${theme}/hero.jpg`, location.href).href}')">
    <div class="container hero-inner">
      <p class="hero-eyebrow">WEB予約 24時間受付</p>
      <h1>${esc(s.shopName)}</h1>
      ${s.tagline ? `<p class="lead">${esc(s.tagline)}</p>` : ''}
      <div class="hero-actions"><a class="btn btn-primary btn-lg" href="#/book">空き時間を見て予約する</a><a class="btn btn-light" href="#/manage">予約の確認・変更</a></div>
      <ul class="hero-points"><li>空いている時間がすぐわかる</li><li>確認メール・前日のお知らせ</li><li>変更・キャンセルもWebで</li></ul>
    </div>
  </section>
  ${s.description ? `<section class="section about"><div class="container about-inner"><div>
    <p class="section-eyebrow">ABOUT</p><h2 class="section-title">はじめての方へ</h2>
    <p class="about-text">${esc(s.description)}</p>${s.access ? `<p class="about-access">📍 ${esc(s.access)}</p>` : ''}
  </div></div></section>` : ''}
  <section class="section" id="menu"><div class="container">
    <p class="section-eyebrow">MENU</p><h2 class="section-title">メニュー・料金</h2>
    <div class="menu-list">${menus.map(menuCard).join('')}</div>
    <p class="muted small">料金は税込・当日お支払いです。</p>
  </div></section>
  ${staff.length ? `<section class="section section-tint" id="staff"><div class="container">
    <p class="section-eyebrow">STAFF</p><h2 class="section-title">${esc(s.staffLabel)}の紹介</h2>
    ${nominatable ? `<p class="muted">ご予約のときに${esc(s.staffLabel)}を選べます（ご指名は無料です）。</p>` : ''}
    <div class="staff-list">${staff.map((st) => {
      const bm = menus.filter((m) => m.allowNomination && st.menuIds.includes(m.id))[0];
      return `<article class="staff-profile">${avatar(st, 'avatar-xl')}<div>
        <p class="staff-role">${esc(st.role)}</p><h3>${esc(st.name)}</h3><p class="staff-bio">${esc(st.bio)}</p>${weekDots(st)}
        ${bm ? `<a class="text-link small" href="${link('/book', { menu: bm.id, staff: st.id })}">${esc(st.name.split(' ')[0])} を指名して予約 →</a>` : ''}
      </div></article>`;
    }).join('')}</div>
  </div></section>` : ''}
  <section class="section" id="access"><div class="container info-grid">
    <div class="info-card"><h2>営業時間</h2>
      <table class="hours">${[0, 1, 2, 3, 4, 5, 6].map((d) => {
        const h = C.S.hours[d];
        return `<tr><th class="${Fmt.dayClass(d)}">${Fmt.dayName(d)}</th><td>${h.closed ? '定休日' : `${Fmt.hm(h.open)}〜${Fmt.hm(h.close)}`}</td></tr>`;
      }).join('')}</table>
      ${upcoming.length ? `<p class="muted small">臨時休業: ${upcoming.map((h) => Fmt.date(parseKey(h.date))).join('、')}</p>` : ''}
    </div>
    <div class="info-card"><h2>アクセス・お問い合わせ</h2>
      <div class="map-placeholder" role="img" aria-label="地図（デモのため省略）"><span>MAP</span><small>地図（デモのため省略）</small></div>
      <p>${esc(s.address)}</p>${s.access ? `<p class="muted small">${esc(s.access)}</p>` : ''}
      ${s.phone ? `<p><a class="btn btn-ghost" href="tel:${esc(s.phone)}">📞 ${esc(s.phone)}</a></p>` : ''}
      <p class="muted small">ご予約の変更・キャンセルは「<a href="#/manage">予約の確認・変更</a>」からもできます（${C.deadlineText(s)}）。</p>
    </div>
  </div></section>
  <section class="section cta-band"><div class="container center"><h2>空いている時間を見て、そのまま予約できます</h2><a class="btn btn-primary btn-lg" href="#/book">予約する</a></div></section>`;
  return {
    html: layout({ home: true, title: 'ご予約', body }),
    after() { if (q.s) document.getElementById(q.s)?.scrollIntoView(); },
  };
}

// ---------------------------------------------------------------------------
// お客さん向け: メニュー → 担当 → 日付 → 時間（Book/Index）
// ---------------------------------------------------------------------------
function changingReservation(q) {
  if (!q.change) return null;
  const r = C.S.reservations.find((x) => x.code === q.change);
  if (!r || session.manageCode !== r.code || r.status === 'Cancelled' || C.isExternal(r) || !C.customerCanChange(r)) return false;
  return r;
}

function viewBook(q) {
  const changing = changingReservation(q);
  if (changing === false) {
    setFlash('日時を変更できる時間を過ぎたか、確認の有効期限が切れました。もう一度、予約番号と電話番号を入れてください。');
    return { redirect: '/manage' };
  }
  const label = C.S.shop.staffLabel;
  const menus = C.activeMenus();
  let menuId = changing ? changing.menuId : intOrNull(q.menu);
  const menu = menuId == null ? null : (menus.find((m) => m.id === menuId) || (changing ? C.menuById(changing.menuId) : null));
  if (menuId != null && !menu) return { redirect: '/book' };
  const steps = (cur) => `<ol class="steps">${['メニュー', '日時', 'お客さま情報', '完了'].map((t, i) =>
    `<li class="${i < cur ? 'done' : i === cur ? 'current' : ''}"><span>${i + 1}</span>${t}</li>`).join('')}</ol>`;
  let body = '<div class="flow">';
  body += changing ? `<div class="notice notice-change"><strong>ご予約の日時を変更します</strong>
      <span>いまのご予約：${Fmt.date(changing.startAt)} ${Fmt.time(changing.startAt)}〜 ${esc(C.menuById(changing.menuId)?.name)}${changing.staffId ? `（${esc(label)}：${esc(C.staffById(changing.staffId).name)}）` : ''}</span>
      <span class="muted small">新しい日時を選んでください。確定するまで、いまのご予約はそのまま残ります。</span></div>` : steps(menu ? 1 : 0);
  if (!menu) {
    body += `<h1 class="flow-title">メニューを選んでください</h1><div class="menu-list">${menus.map(menuCard).join('')}</div></div>`;
    return { html: layout({ title: '空き時間の確認', body }) };
  }
  const staffOptions = C.staffForMenu(menu.id);
  const canNominate = menu.allowNomination && staffOptions.length > 1;
  let staffId = canNominate ? intOrNull(q.staff) : null;
  const selectedStaff = staffId != null ? staffOptions.find((s) => s.id === staffId) : null;
  if (!selectedStaff) staffId = null;
  const days = C.getDays(menu, 21, staffId, changing?.id ?? null);
  const selDay = days.find((d) => dkey(d.date) === q.date) || days.find((d) => d.available > 0) || days[0];
  const slots = selDay ? C.getSlots(menu, selDay.date, staffId, false, changing?.id ?? null) : [];
  const p = (o) => link('/book', { menu: menu.id, staff: staffId, date: selDay ? dkey(selDay.date) : null, change: q.change, ...o });
  const img = C.imagePath(menu);
  body += `<div class="selected-menu">${img ? `<img src="${img}" alt="" loading="lazy" />` : ''}
      <div class="grow"><div class="eyebrow">選んだメニュー</div><strong>${esc(menu.name)}</strong>
      <div class="muted small">${menu.duration}分・${Fmt.yen(menu.price)}${C.isGroup(menu) ? `<span>・定員${menu.capacity}名のクラス</span>` : ''}</div></div>
      ${changing ? '' : '<a class="text-link small" href="#/book">変更</a>'}</div>`;
  if (canNominate) {
    body += `<h2 class="flow-sub">${esc(label)}を選ぶ <span class="muted small">（ご指名は無料です）</span></h2>
    <div class="staff-picker" role="list">
      <a role="listitem" class="staff-chip ${staffId == null ? 'selected' : ''}" href="${p({ staff: null })}"><span class="avatar avatar-any" aria-hidden="true">✳︎</span>
        <span class="staff-chip-text"><strong>指名なし</strong><small>空いている${esc(label)}がご案内</small></span></a>
      ${staffOptions.map((s) => `<a role="listitem" class="staff-chip ${staffId === s.id ? 'selected' : ''}" href="${p({ staff: s.id })}">${avatar(s)}
        <span class="staff-chip-text"><strong>${esc(s.name)}</strong><small>${esc(s.role)}</small></span></a>`).join('')}
    </div>`;
  }
  body += `<h2 class="flow-sub">日付を選んでください</h2><p class="legend muted small">○ 空きあり　△ 残りわずか　× 満席　休 お休み</p>
    <div class="day-strip" role="list">${days.map((d) => {
      const sel = selDay && dkey(d.date) === dkey(selDay.date);
      return `<a role="listitem" class="day-chip ${Fmt.dayClass(d.date.getDay())} ${sel ? 'selected' : ''} ${d.available === 0 ? 'disabled' : ''}" href="${p({ date: dkey(d.date) })}" ${sel ? 'aria-current="date"' : ''}>
        <span class="m">${d.date.getMonth() + 1}/${d.date.getDate()}</span><span class="w">${Fmt.day(d.date.getDay())}</span><span class="mark">${d.mark}</span></a>`;
    }).join('')}</div>`;
  if (selDay) {
    body += `<h2 class="flow-sub">${Fmt.date(selDay.date)} の空き時間${selectedStaff ? `（${esc(selectedStaff.name)}）` : ''}</h2>`;
    if (!selDay.isOpen) body += '<p class="empty">この日はお休みです。別の日を選んでください。</p>';
    else if (!slots.length) {
      body += `<p class="empty">${selectedStaff ? `この日は ${esc(selectedStaff.name)} の出勤がないか、受付が終了しました。別の日か「指名なし」を選んでください。` : 'この日の受付は終了しました。別の日を選んでください。'}</p>`;
    } else {
      body += `<div class="slot-grid">${slots.map((s) => s.available
        ? `<a class="slot ${s.seatsLeft != null && s.seatsLeft > 0 && s.seatsLeft <= 2 ? 'few' : ''}" href="${link('/book/form', { menu: menu.id, start: iso(s.start), staff: staffId, change: q.change })}">
            <span class="slot-time">${Fmt.time(s.start)}</span><small>${s.seatsLeft != null ? `<span>残り${s.seatsLeft}席</span>` : `<span>〜${Fmt.time(s.end)}</span>`}</small></a>`
        : `<span class="slot full" aria-disabled="true"><span class="slot-time">${Fmt.time(s.start)}</span><small>${C.isGroup(menu) ? '満席' : '予約済み'}</small></span>`).join('')}</div>`;
      if (C.isGroup(menu) && menu.fixedStartTimes) body += '<p class="muted small">クラスは決まった時間に始まります。席が埋まりしだい受付を終了します。</p>';
    }
  }
  body += '</div>';
  return { html: layout({ title: changing ? '日時の変更' : '空き時間の確認', body }) };
}

// ---------------------------------------------------------------------------
// お客さん向け: 入力 → 確認 → 登録（Book/Form）
// ---------------------------------------------------------------------------
let formDraft = null;
function viewForm(q) {
  const changing = changingReservation(q);
  if (changing === false) return { redirect: '/manage' };
  const menuId = changing ? changing.menuId : intOrNull(q.menu);
  const menu = C.S.menus.find((m) => m.id === menuId && (m.isActive || changing));
  const start = parseIso(q.start);
  if (!menu || !start) return { redirect: '/book' };
  const staff = q.staff != null ? C.S.staff.find((s) => s.id === +q.staff && s.isActive) : null;
  const staffId = staff ? staff.id : null;
  const key = `${menu.id}|${q.start}|${staffId}|${q.change || ''}`;
  if (!formDraft || formDraft.key !== key) {
    const available = C.getSlots(menu, start, staffId, false, changing?.id ?? null).some((s) => s.available && s.start.getTime() === start.getTime());
    formDraft = { key, step: 'input', input: { name: '', phone: '', email: '', note: '' }, errors: {}, error: available ? null : C.MSG.slotTaken };
  }
  const d = formDraft, inp = d.input;
  const label = C.S.shop.staffLabel;
  const end = addMin(start, menu.duration);
  const title = changing ? '変更内容の確認' : d.step === 'review' ? 'ご予約内容の確認' : 'お客さま情報の入力';
  const back = link('/book', { menu: menu.id, staff: staffId, date: dkey(start), change: q.change });
  const fe = (f) => (d.errors[f] ? `<span class="error">${esc(d.errors[f])}</span>` : '');
  let body = '<div class="flow">';
  if (!changing) body += `<ol class="steps"><li class="done"><span>1</span>メニュー</li><li class="done"><span>2</span>日時</li><li class="current"><span>3</span>お客さま情報</li><li><span>4</span>完了</li></ol>`;
  body += `<h1 class="flow-title">${title}</h1><div class="summary-card"><dl>
    ${changing ? `<dt>いまの日時</dt><dd class="muted"><s>${Fmt.fullDate(changing.startAt)} ${Fmt.range(changing.startAt, changing.endAt)}</s></dd>
      <dt>新しい日時</dt><dd><strong class="big">${Fmt.fullDate(start)} ${Fmt.range(start, end)}</strong></dd>`
    : `<dt>日時</dt><dd><strong class="big">${Fmt.fullDate(start)} ${Fmt.range(start, end)}</strong></dd>`}
    <dt>メニュー</dt><dd>${esc(menu.name)}（${menu.duration}分）</dd>
    ${staff ? `<dt>${esc(label)}</dt><dd>${avatar(staff, 'avatar-sm')} ${esc(staff.name)}（ご指名）</dd>`
    : menu.allowNomination ? `<dt>${esc(label)}</dt><dd class="muted">指名なし（当日、空いている${esc(label)}がご案内します）</dd>` : ''}
    <dt>料金</dt><dd>${Fmt.yen(menu.price)}（当日お支払い）</dd></dl>
    <a class="text-link small" href="${back}">日時を選び直す</a></div>`;
  if (d.error) body += `<div class="alert alert-error" role="alert">${esc(d.error)}<div><a href="${back}">空き時間を選び直す →</a></div></div>`;
  body += '<form class="form-card" novalidate data-form>';
  if (changing) {
    body += `<p>この日時に変更してよろしければ「日時を変更する」を押してください。${changing.email ? '変更の確認メールをお送りします。' : ''}</p>
      <div class="actions"><button type="submit" class="btn btn-primary btn-lg" data-act="change">日時を変更する</button><a class="btn btn-ghost" href="#/manage">やめる</a></div>`;
  } else if (d.step === 'review') {
    body += `<dl class="review"><dt>お名前</dt><dd>${esc(inp.name)} 様</dd><dt>電話番号</dt><dd>${esc(inp.phone)}</dd>
      <dt>メールアドレス</dt><dd>${esc(inp.email || '（なし）')}</dd><dt>ご要望・ご質問</dt><dd class="pre">${esc(inp.note || '（なし）')}</dd></dl>
      <p class="muted small">${inp.email ? '<span>予約が確定すると、確認メールと前日のお知らせメールをお送りします。</span>' : '<span>メールアドレスがないため、確認メールはお送りしません。予約番号を控えておいてください。</span>'}</p>
      <div class="actions"><button type="submit" class="btn btn-primary btn-lg" data-act="submit">予約を確定する</button><button type="button" class="btn btn-ghost" data-act="edit">修正する</button></div>`;
  } else {
    body += `
      <div class="field"><label for="in-name">お名前<span class="req">必須</span></label>
        <input id="in-name" name="name" autocomplete="name" placeholder="例）山田 花子" required maxlength="50" value="${esc(inp.name)}" />${fe('name')}</div>
      <div class="field"><label for="in-phone">電話番号<span class="req">必須</span></label>
        <input id="in-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="例）090-1234-5678" required maxlength="20" value="${esc(inp.phone)}" />
        <span class="hint">予約の確認・変更のときに使います。</span>${fe('phone')}</div>
      <div class="field"><label for="in-email">メールアドレス<span class="opt">任意</span></label>
        <input id="in-email" name="email" type="email" inputmode="email" autocomplete="email" placeholder="例）hanako@example.com" maxlength="100" value="${esc(inp.email)}" />
        <span class="hint">入れると、予約の確認メールと前日のお知らせが届きます（デモでは送らず、管理画面の「送信したメール」に残ります）。</span>${fe('email')}</div>
      <div class="field"><label for="in-note">ご要望・ご質問<span class="opt">任意</span></label>
        <textarea id="in-note" name="note" rows="3" maxlength="500" placeholder="はじめての方、気になることがある方はお知らせください">${esc(inp.note)}</textarea>${fe('note')}</div>
      <div class="actions"><button type="submit" class="btn btn-primary btn-lg" data-act="review">確認画面へ進む</button></div>`;
  }
  body += '</form></div>';
  return {
    html: layout({ title, body }),
    after() {
      const form = $('[data-form]');
      $('[data-act=edit]')?.addEventListener('click', async () => { await api(() => {}); d.step = 'input'; render(); });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = e.submitter || $('button[type=submit]', form);
        const act = btn.dataset.act;
        if (act === 'review') {
          const f = new FormData(form);
          await withButton(btn, () => {
            inp.name = C.normalize(f.get('name'));
            inp.phone = C.normalizePhone(f.get('phone'));
            inp.email = C.normalize(f.get('email'));
            inp.note = String(f.get('note') || '');
            const er = {};
            if (!inp.name) er.name = 'お名前を入力してください';
            else if (inp.name.length > 50) er.name = 'お名前は50文字以内で入力してください';
            if (!inp.phone) er.phone = '電話番号を入力してください';
            else if (!C.isValidPhone(inp.phone)) er.phone = '電話番号は、0から始まる10〜11桁の数字で入力してください（ハイフンはあってもなくても大丈夫です）';
            if (inp.email && !C.isValidEmail(inp.email)) er.email = 'メールアドレスの形が正しくありません';
            if (inp.note.length > 500) er.note = 'ご要望・ご質問は500文字以内で入力してください';
            d.errors = er;
            d.step = Object.keys(er).length ? 'input' : 'review';
          });
          render();
        } else if (act === 'submit') {
          const res = await withButton(btn, () => C.createReservation({ menuId: menu.id, startAt: start, customerName: inp.name, phone: inp.phone, email: inp.email || null, note: inp.note, staffId }));
          if (!res.ok) { d.error = res.error; render(); return; }
          session.created.add(res.reservation.code);
          formDraft = null;
          go('/book/done', { code: res.reservation.code });
        } else if (act === 'change') {
          const res = await withButton(btn, () => C.reschedule(changing.id, start, staffId, false));
          if (!res.ok) { d.error = res.error; render(); return; }
          formDraft = null;
          setFlash('ご予約の日時を変更しました。');
          go('/manage');
        }
      });
    },
  };
}

function viewDone(q) {
  const r = C.S.reservations.find((x) => x.code === q.code);
  if (!r || !session.created.has(r.code)) return { redirect: '/manage' };
  const s = C.S.shop, m = C.menuById(r.menuId), st = C.staffById(r.staffId);
  const body = `<div class="flow">
    <ol class="steps"><li class="done"><span>1</span>メニュー</li><li class="done"><span>2</span>日時</li><li class="done"><span>3</span>お客さま情報</li><li class="current"><span>4</span>完了</li></ol>
    <div class="done-head"><div class="done-icon" aria-hidden="true">✓</div><h1>ご予約が完了しました</h1><p>ご予約ありがとうございます。当日お待ちしております。</p>
      ${r.email ? `<p class="muted small">確認メールを ${esc(r.email)} にお送りしました。前日にもお知らせをお送りします。<br />（デモでは実際には送らず、<a href="#/admin/mails">管理画面の「送信したメール」</a>に残ります）</p>`
    : '<p class="muted small">予約番号を控えておくか、この画面をスクリーンショットで保存しておくと便利です。</p>'}</div>
    <div class="summary-card"><dl>
      <dt>予約番号</dt><dd class="code">${esc(r.code)}</dd>
      <dt>日時</dt><dd><strong class="big">${Fmt.fullDate(r.startAt)} ${Fmt.range(r.startAt, r.endAt)}</strong></dd>
      <dt>メニュー</dt><dd>${esc(m?.name)}</dd>
      ${st ? `<dt>${esc(s.staffLabel)}</dt><dd>${avatar(st, 'avatar-sm')} ${esc(st.name)}${r.staffRequested ? '（ご指名）' : ''}</dd>` : ''}
      <dt>料金</dt><dd>${Fmt.yen((m?.price ?? 0) * r.partySize)}（当日お支払い）</dd>
      <dt>お名前</dt><dd>${esc(r.customerName)} 様</dd></dl></div>
    <div class="info-card"><h2>変更・キャンセルについて</h2><p>${C.deadlineText(s)}。それより後は、お電話（${esc(s.phone)}）でご連絡ください。</p>
      <a class="btn btn-ghost" href="${link('/manage', { code: r.code })}">予約の確認・変更へ</a></div>
    <p class="center"><a class="text-link" href="#/">トップに戻る</a></p></div>`;
  return { html: layout({ title: 'ご予約が完了しました', body }) };
}

// ---------------------------------------------------------------------------
// お客さん向け: 予約の確認・変更（Book/Manage）
// ---------------------------------------------------------------------------
let manageError = null;
function viewManage(q) {
  const s = C.S.shop, label = s.staffLabel;
  const r = session.manageCode ? C.S.reservations.find((x) => x.code === session.manageCode) : null;
  let body = '<div class="flow"><h1 class="flow-title">予約の確認・変更</h1>';
  if (manageError) { body += `<div class="alert alert-error" role="alert">${esc(manageError)}</div>`; manageError = null; }
  if (!r || q.code) {
    if (q.code) session.manageCode = null;
    // デモ用の例（自分で変更できる予約・期限を過ぎた予約・外部サイトの予約）
    const n = now();
    const ok = C.S.reservations.filter((x) => x.status === 'Confirmed' && x.source === 'Web' && x.phone && C.customerCanChange(x)).sort((a, b) => a.startAt - b.startAt)[0];
    const late = C.S.reservations.filter((x) => x.status === 'Confirmed' && !C.isExternal(x) && x.phone && x.startAt > n && !C.customerCanChange(x)).sort((a, b) => a.startAt - b.startAt)[0];
    const ext = C.S.reservations.filter((x) => x.status === 'Confirmed' && C.isExternal(x) && x.phone && x.startAt > n).sort((a, b) => a.startAt - b.startAt)[0];
    const ex = [[ok, '変更・キャンセルできる予約'], [late, '期限を過ぎた予約'], [ext, '外部サイトの予約']].filter(([x]) => x);
    body += `<form class="form-card" novalidate data-lookup>
      <p>ご予約のときにお知らせした<strong>予約番号</strong>と、<strong>電話番号</strong>を入れてください。</p>
      <div class="field"><label for="Code">予約番号</label><input id="Code" name="code" value="${esc(q.code || '')}" placeholder="例）K7M2-Q9XA" autocomplete="off" autocapitalize="characters" maxlength="12" required class="mono" /></div>
      <div class="field"><label for="Phone">電話番号</label><input id="Phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="例）090-1234-5678" maxlength="20" required /></div>
      <div class="actions"><button type="submit" class="btn btn-primary btn-lg">予約を確認する</button></div>
      <p class="muted small">予約番号がわからないときは、お電話（${esc(s.phone)}）でお問い合わせください。</p></form>
      ${ex.length ? `<div class="demo-hint"><strong>デモ用の予約</strong>（押すと予約番号と電話番号が入ります）
        <div class="demo-hint-list">${ex.map(([x, t]) => `<button type="button" class="btn btn-ghost btn-sm" data-fill="${esc(x.code)}|${esc(x.phone)}">${t}：<span class="mono">${esc(x.code)}</span></button>`).join('')}</div></div>` : ''}`;
  } else {
    const st = C.staffById(r.staffId), m = C.menuById(r.menuId);
    const deadline = C.changeDeadline(r), canChange = C.customerCanChange(r), cancelled = r.status === 'Cancelled';
    body += `<div class="summary-card ${cancelled ? 'is-cancelled' : ''}">${cancelled ? '<p class="badge badge-muted">キャンセル済み</p>' : ''}<dl>
      <dt>予約番号</dt><dd class="code">${esc(r.code)}</dd>
      <dt>日時</dt><dd><strong class="big">${Fmt.fullDate(r.startAt)} ${Fmt.range(r.startAt, r.endAt)}</strong></dd>
      <dt>メニュー</dt><dd>${esc(m?.name)}</dd>
      ${st ? `<dt>${esc(label)}</dt><dd>${avatar(st, 'avatar-sm')} ${esc(st.name)}${r.staffRequested ? '（ご指名）' : ''}</dd>` : ''}
      <dt>お名前</dt><dd>${esc(r.customerName)} 様</dd></dl></div>`;
    if (!cancelled && C.isExternal(r)) {
      body += `<div class="info-card"><h2>変更・キャンセル</h2><p>このご予約は<strong>${C.channelName(r.source)}</strong>から承りました。変更・キャンセルは、ご予約いただいたサイトからお願いします。</p>
        <p class="muted small">お急ぎの場合はお電話（${esc(s.phone)}）でもお受けします。</p></div>`;
    } else if (!cancelled && canChange) {
      body += `<div class="info-card"><h2>変更・キャンセル</h2><p class="muted small">${Fmt.date(deadline)} ${Fmt.time(deadline)} まで、ご自身で変更・キャンセルできます。</p>
        <div class="actions"><a class="btn btn-primary" href="${link('/book', { change: r.code, staff: r.staffRequested ? r.staffId : null })}">日時を変更する</a>
        <button type="button" class="btn btn-danger-ghost" data-cancel>キャンセルする</button></div></div>`;
    } else if (!cancelled) {
      body += `<div class="info-card"><h2>変更・キャンセル</h2><p>ご自身で変更・キャンセルできる時間（${Fmt.date(deadline)} ${Fmt.time(deadline)} まで）を過ぎました。お手数ですが、お電話でご連絡ください。</p>
        <p><a class="btn btn-ghost" href="tel:${esc(s.phone)}">📞 ${esc(s.phone)} に電話する</a></p></div>`;
    }
    body += '<p class="center"><button type="button" class="link-button small" data-other>別の予約を確認する</button>　<a class="text-link" href="#/">トップに戻る</a></p>';
  }
  body += '</div>';
  return {
    html: layout({ title: '予約の確認・変更', body }),
    after() {
      $$('[data-fill]').forEach((b) => b.addEventListener('click', () => {
        const [c, p] = b.dataset.fill.split('|');
        $('#Code').value = c; $('#Phone').value = p;
      }));
      $('[data-lookup]')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const res = await withButton(e.submitter, () => C.lookup(f.get('code'), f.get('phone')));
        if (res.status === 'Ok') { session.manageCode = res.reservation.code; if (q.code) go('/manage'); else render(); return; }
        manageError = res.status === 'Locked'
          ? `確認を続けて間違えたため、この予約番号での確認を15分ほど止めています。お急ぎの場合はお電話（${s.phone}）でご連絡ください。`
          : '予約番号か電話番号が違います。ご予約のときの電話番号を入れてください。';
        render();
      });
      $('[data-cancel]')?.addEventListener('click', async (e) => {
        if (!confirm('このご予約をキャンセルしますか？')) return;
        const ok = await withButton(e.currentTarget, () => (C.customerCanChange(r) && !C.isExternal(r) ? C.cancelReservation(r.id) : false));
        setFlash(ok ? 'ご予約をキャンセルしました。またのご利用をお待ちしております。' : `ご自身でキャンセルできる時間を過ぎました。お手数ですが、お電話（${s.phone}）でご連絡ください。`);
        render();
      });
      $('[data-other]')?.addEventListener('click', () => { session.manageCode = null; render(); });
    },
  };
}

function viewCredits() {
  const list = C.IMAGE_CREDITS[C.S.shop.theme] || [];
  const body = `<div class="flow"><h1 class="flow-title">写真の出典</h1>
    <p class="muted">このサイト（予約管理ツールのデモ）では、Wikimedia Commons の、商用でも使えるライセンスの写真を使っています。お店・人物とは関係ありません。</p>
    <div class="table-wrap"><table class="table"><thead><tr><th>写真</th><th>撮影者</th><th>ライセンス</th></tr></thead><tbody>
    ${list.map(([, t, a, l, u]) => `<tr><td><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></td><td>${esc(a)}</td><td>${esc(l)}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="muted small">CC BY: <a href="https://creativecommons.org/licenses/by/4.0/deed.ja" target="_blank" rel="noopener">クリエイティブ・コモンズ 表示</a> ／ CC0: <a href="https://creativecommons.org/publicdomain/zero/1.0/deed.ja" target="_blank" rel="noopener">パブリック・ドメイン提供</a>。写真は幅を縮めています。
    出典の一覧は <a href="${REPO}/blob/main/docs/image-credits.md" target="_blank" rel="noopener">docs/image-credits.md</a> にもあります。</p></div>`;
  return { html: layout({ title: '写真の出典', body }) };
}

// ---------------------------------------------------------------------------
// ログイン
// ---------------------------------------------------------------------------
let loginError = null;
function viewLogin(q) {
  const body = `<div class="narrow"><h1>管理者ログイン</h1>
    <form class="card form" novalidate data-login>
      ${loginError ? `<div class="alert alert-error">${esc(loginError)}</div>` : ''}
      <div class="field"><label for="lg-email">メールアドレス</label><input id="lg-email" name="email" type="email" autocomplete="username" value="admin@example.com" /></div>
      <div class="field"><label for="lg-pass">パスワード</label><input id="lg-pass" name="password" type="password" autocomplete="current-password" value="Demo-2026!" /></div>
      <div class="actions"><button type="submit" class="btn btn-primary btn-lg">ログイン</button></div>
    </form><p class="muted small center">デモ用: admin@example.com ／ Demo-2026!（入力済みです）</p></div>`;
  loginError = null;
  return {
    html: layout({ title: '管理者ログイン', body }),
    after() {
      $('[data-login]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const ok = await withButton(e.submitter, () => String(f.get('email')).trim().toLowerCase() === 'admin@example.com' && f.get('password') === 'Demo-2026!');
        if (!ok) { loginError = 'メールアドレスかパスワードが違います。'; render(); return; }
        session.loggedIn = true;
        location.hash = q.return || '#/admin';
      });
    },
  };
}

// ---------------------------------------------------------------------------
// 管理画面: ホーム
// ---------------------------------------------------------------------------
const confirmed = () => C.S.reservations.filter((r) => r.status === 'Confirmed');
const pendingTasks = () => C.S.syncTasks.filter((t) => t.status === 'Pending' && t.endAt > now());

function timeline(list) {
  if (!list.length) return '<p class="muted">予約はありません。</p>';
  return `<ul class="timeline">${list.map((r) => {
    const st = C.staffById(r.staffId);
    return `<li><span class="time">${Fmt.range(r.startAt, r.endAt)}</span>
      <span class="who"><strong>${esc(r.customerName)}</strong> 様${r.partySize > 1 ? `（${r.partySize}名）` : ''} <span class="muted">${esc(C.menuById(r.menuId)?.name)}</span></span>
      <span class="meta">${st ? `<span class="staff-tag">${avatar(st, 'avatar-xs')}${esc(st.name)}${r.staffRequested ? '（指名）' : ''}</span>` : ''}${r.source !== 'Web' ? srcTag(r.source) : ''}</span>
      ${r.note ? `<span class="note">💬 ${esc(r.note)}</span>` : ''}</li>`;
  }).join('')}</ul>`;
}

function viewAdminHome() {
  const t = today(), tm = addDays(t, 1), monthStart = new Date(t.getFullYear(), t.getMonth(), 1), monthEnd = new Date(t.getFullYear(), t.getMonth() + 1, 1);
  const c = confirmed().sort((a, b) => a.startAt - b.startAt);
  const todayList = c.filter((r) => r.startAt >= t && r.startAt < tm);
  const tomorrowList = c.filter((r) => r.startAt >= tm && r.startAt < addDays(t, 2));
  const next7 = c.filter((r) => r.startAt >= t && r.startAt < addDays(t, 7)).length;
  const month = c.filter((r) => r.startAt >= monthStart && r.startAt < monthEnd);
  const sales = month.reduce((a, r) => a + (C.menuById(r.menuId)?.price ?? 0) * r.partySize, 0);
  const mailsToday = C.S.mails.filter((m) => m.createdAt >= t).length;
  const attention = C.S.importLogs.filter((l) => !l.resolved).length;
  const pending = pendingTasks().length;
  const recent = [...C.S.reservations].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  const body = `
    <div class="page-head"><h1>${Fmt.date(t)} の予約</h1><div class="head-actions">
      <a class="btn btn-ghost" href="#/admin/mails">✉ 送信したメール<span class="count">今日 ${mailsToday}</span></a>
      <a class="btn btn-primary" href="#/admin/new">＋ 電話予約を入れる</a></div></div>
    ${attention || pending ? `<div class="alert alert-warn" role="status">
      ${attention ? `<div>⚠ 外部サイトの予約で<strong>要確認が ${attention}件</strong>あります（自社の予約と重なったなど）。 <a href="#/admin/channels?s=attention">確認する →</a></div>` : ''}
      ${pending ? `<div>外部サイトで<strong>閉じる・開ける枠が ${pending}件</strong>あります。 <a href="#/admin/channels?s=tasks">一覧を見る →</a></div>` : ''}</div>` : ''}
    <div class="stats">
      <div class="stat"><span class="label">今日</span><span class="value">${todayList.length}<small>件</small></span></div>
      <div class="stat"><span class="label">これから7日間</span><span class="value">${next7}<small>件</small></span></div>
      <div class="stat"><span class="label">今月の予約</span><span class="value">${month.length}<small>件</small></span></div>
      <div class="stat"><span class="label">今月の売上見込み</span><span class="value">${Fmt.n0(sales)}<small>円</small></span></div></div>
    <div class="two-col"><section class="card"><h2>今日</h2>${timeline(todayList)}</section><section class="card"><h2>明日</h2>${timeline(tomorrowList)}</section></div>
    <section class="card"><h2>新しく入った予約</h2><ul class="plain-list">${recent.map((r) => {
      const st = C.staffById(r.staffId);
      return `<li><span class="muted small">${Fmt.date(r.createdAt)} ${Fmt.time(r.createdAt)} 受付</span>
        <span>${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 ${esc(r.customerName)} 様（${esc(C.menuById(r.menuId)?.name)}${st ? '・' + esc(st.name) : ''}）</span>
        ${r.source !== 'Web' ? srcTag(r.source) : ''}${r.status === 'Cancelled' ? '<span class="badge badge-muted">キャンセル</span>' : ''}</li>`;
    }).join('')}</ul><p><a href="#/admin/reservations">予約一覧を見る →</a></p></section>`;
  return { html: layout({ admin: true, title: 'ホーム', body, active: '/admin' }) };
}

// ---------------------------------------------------------------------------
// 管理画面: カレンダー
// ---------------------------------------------------------------------------
const parseMonth = (s) => { const m = /^(\d{4})-(\d{2})$/.exec(s || ''); const t = today(); return m ? new Date(+m[1], +m[2] - 1, 1) : new Date(t.getFullYear(), t.getMonth(), 1); };
const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
function monthNav(path, first) {
  return `<div class="month-nav"><a class="btn btn-ghost btn-sm" href="${link(path, { month: ym(new Date(first.getFullYear(), first.getMonth() - 1, 1)) })}">← 前の月</a>
    <a class="btn btn-ghost btn-sm" href="#${path}">今月</a><a class="btn btn-ghost btn-sm" href="${link(path, { month: ym(new Date(first.getFullYear(), first.getMonth() + 1, 1)) })}">次の月 →</a></div>`;
}
function viewCalendar(q) {
  const first = parseMonth(q.month), t = today();
  const gridStart = addDays(first, -first.getDay());
  const c = confirmed().sort((a, b) => a.startAt - b.startAt);
  const cells = [];
  let total = 0;
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i), k = dkey(d);
    const hol = C.S.holidays.find((h) => h.date === k);
    const reason = hol ? (hol.note || '休業日') : C.S.hours[d.getDay()].closed ? '定休日' : null;
    const items = c.filter((r) => dkey(r.startAt) === k);
    const inMonth = d.getMonth() === first.getMonth();
    if (inMonth) total += items.length;
    cells.push(`<a class="cal-cell ${inMonth ? '' : 'out'} ${reason ? 'closed' : ''} ${k === dkey(t) ? 'today' : ''} ${Fmt.dayClass(d.getDay())}" href="${link('/admin/reservations', { from: k, to: k, status: 'all' })}">
      <span class="cal-date">${d.getDate()}</span>${reason ? `<span class="cal-closed">${esc(reason)}</span>` : ''}
      ${items.length ? `<span class="cal-count">${items.length}件</span><ul class="cal-items">${items.slice(0, 4).map((r) => {
        const st = C.staffById(r.staffId);
        return `<li ${st ? `style="--avatar:${esc(st.color)}" class="has-staff"` : ''}>${Fmt.time(r.startAt)} ${esc(r.customerName.split(' ')[0])}</li>`;
      }).join('')}${items.length > 4 ? `<li class="more">ほか ${items.length - 4}件</li>` : ''}</ul>` : ''}</a>`);
  }
  const body = `<div class="page-head"><h1>${first.getFullYear()}年${first.getMonth() + 1}月 <small class="muted">予約 ${total}件</small></h1>${monthNav('/admin/calendar', first)}</div>
    <div class="calendar">${['日', '月', '火', '水', '木', '金', '土'].map((w, i) => `<div class="cal-head ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('')}${cells.join('')}</div>
    <p class="muted small">日付を押すと、その日の予約一覧を開きます。</p>`;
  return { html: layout({ admin: true, title: 'カレンダー', body, active: '/admin/calendar' }) };
}

// ---------------------------------------------------------------------------
// 管理画面: 予約一覧
// ---------------------------------------------------------------------------
function filterReservations(q) {
  const from = q.from === undefined ? dkey(today()) : q.from;
  const status = q.status || 'active';
  let list = C.S.reservations;
  if (q.staff) list = list.filter((r) => r.staffId === +q.staff);
  if (q.source) list = list.filter((r) => r.source === q.source);
  if (from) list = list.filter((r) => r.startAt >= parseKey(from));
  if (q.to) list = list.filter((r) => r.startAt < addDays(parseKey(q.to), 1));
  if (status === 'active') list = list.filter((r) => r.status === 'Confirmed');
  if (status === 'cancelled') list = list.filter((r) => r.status === 'Cancelled');
  if (q.q && q.q.trim()) {
    const s = C.normalize(q.q), code = s.toUpperCase();
    list = list.filter((r) => r.customerName.includes(s) || r.phone.includes(s) || r.code.includes(code));
  }
  return { list: [...list].sort((a, b) => a.startAt - b.startAt), from, status };
}
function viewReservations(q) {
  const { list, from, status } = filterReservations(q);
  const label = C.S.shop.staffLabel;
  const items = list.slice(0, 300);
  const body = `<div class="page-head"><h1>予約一覧</h1><div class="head-actions">
      <button type="button" class="btn btn-ghost" data-csv>CSV で出力</button><a class="btn btn-primary" href="#/admin/new">＋ 電話予約を入れる</a></div></div>
    <form class="panel filters" data-filters>
      <label>開始日<input type="date" name="from" value="${esc(from)}" /></label>
      <label>終了日<input type="date" name="to" value="${esc(q.to || '')}" /></label>
      <label>状態<select name="status">${[['active', '予約中'], ['cancelled', 'キャンセル'], ['all', 'すべて']].map(([v, t]) => `<option value="${v}" ${status === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>${esc(label)}<select name="staff"><option value="">すべて</option>${C.sortedStaff().map((s) => `<option value="${s.id}" ${+q.staff === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label>受け方<select name="source"><option value="">すべて</option>${C.SOURCES.map((s) => `<option value="${s}" ${q.source === s ? 'selected' : ''}>${C.sourceName(s)}</option>`).join('')}</select></label>
      <label class="grow">検索<input type="search" name="q" value="${esc(q.q || '')}" placeholder="お名前・電話番号・予約番号" /></label>
      <button type="submit" class="btn btn-primary">絞り込む</button></form>
    <p class="muted small">${items.length} 件${list.length > 300 ? '（多いため先頭の300件だけ表示しています。期間を絞ってください）' : ''}</p>
    ${!items.length ? '<p class="empty">条件に合う予約はありません。</p>' : `<div class="table-wrap"><table class="table responsive">
      <thead><tr><th>日時</th><th>お名前</th><th>メニュー</th><th>${esc(label)}</th><th>電話番号</th><th>ご要望</th><th>予約番号</th><th></th></tr></thead><tbody>
      ${items.map((r) => {
        const st = C.staffById(r.staffId), x = r.status === 'Cancelled';
        return `<tr class="${x ? 'is-cancelled' : ''}">
          <td data-label="日時"><span><strong>${Fmt.date(r.startAt)}</strong> ${Fmt.range(r.startAt, r.endAt)}</span></td>
          <td data-label="お名前">${esc(r.customerName)} 様${r.partySize > 1 ? `（${r.partySize}名）` : ''} ${r.source !== 'Web' ? srcTag(r.source) : ''}</td>
          <td data-label="メニュー">${esc(C.menuById(r.menuId)?.name)}</td>
          <td data-label="${esc(label)}">${st ? `<span class="staff-tag">${avatar(st, 'avatar-xs')}${esc(st.name)}</span>${r.staffRequested ? ' <span class="badge badge-accent">指名</span>' : ''}` : '<span class="muted">—</span>'}</td>
          <td data-label="電話番号"><a href="tel:${esc(r.phone)}">${esc(r.phone)}</a></td>
          <td data-label="ご要望" class="note-cell">${esc(r.note)}</td>
          <td data-label="予約番号" class="mono">${esc(r.code)}</td>
          <td class="row-actions">${x ? '<span class="badge badge-muted">キャンセル済み</span>'
          : `<a class="btn btn-ghost btn-sm" href="${link('/admin/new', { id: r.id })}">日時を変更</a> <button type="button" class="btn btn-danger btn-sm" data-cancel="${r.id}">キャンセル</button>`}</td></tr>`;
      }).join('')}</tbody></table></div>`}`;
  return {
    html: layout({ admin: true, title: '予約一覧', body, active: '/admin/reservations' }),
    after() {
      $('[data-filters]').addEventListener('submit', (e) => {
        e.preventDefault();
        location.hash = '#/admin/reservations?' + new URLSearchParams(new FormData(e.target)).toString();
      });
      $('[data-csv]').addEventListener('click', async (e) => {
        const csv = await withButton(e.currentTarget, () => C.toCsv(list));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const n = now();
        a.download = `reservations_${dkey(n).replace(/-/g, '')}_${String(n.getHours()).padStart(2, '0')}${String(n.getMinutes()).padStart(2, '0')}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
      });
      $$('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
        const r = C.S.reservations.find((x) => x.id === +b.dataset.cancel);
        if (!confirm(`${r.customerName} 様（${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜）の予約をキャンセルしますか？`)) return;
        const ok = await withButton(b, () => C.cancelReservation(r.id));
        if (ok) setFlash(`${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 ${r.customerName} 様の予約をキャンセルしました。枠は空きに戻りました。` +
          (r.email ? 'お客さんにキャンセルのメールを送りました（デモ: 送信箱に残しました）。' : '（メールアドレスがないので、お電話でお知らせください）'));
        render();
      }));
    },
  };
}

// ---------------------------------------------------------------------------
// 管理画面: 予約を入れる・日時の変更（NewReservation）
// ---------------------------------------------------------------------------
let newResState = null;
function viewNewReservation(q) {
  const label = C.S.shop.staffLabel;
  const menus = C.activeMenus();
  const editing = q.id ? C.S.reservations.find((r) => r.id === +q.id && r.status === 'Confirmed') : null;
  if (q.id && !editing) { setFlash('予約が見つからないか、キャンセル済みです。', 'error'); return { redirect: '/admin/reservations' }; }
  const date = q.date ? parseKey(q.date) : editing ? C.startOfDay(editing.startAt) : today();
  const menu = editing ? C.menuById(editing.menuId) : (menus.find((m) => m.id === +q.menu) || menus[0]);
  const key = location.hash;
  if (!newResState || newResState.key !== key) newResState = { key, error: null, errors: {}, input: { name: '', phone: '', email: '', note: '', party: 1, source: 'Phone' }, start: null };
  const ns = newResState, inp = ns.input;
  let staffId = q.staff !== undefined ? intOrNull(q.staff) : editing && editing.staffRequested ? editing.staffId : null;
  const staffOptions = menu ? C.staffForMenu(menu.id) : [];
  if (staffId != null && !staffOptions.some((s) => s.id === staffId)) staffId = null;
  const sch = C.scheduleFor(date);
  const slots = menu ? C.getSlots(menu, date, staffId, true, editing?.id ?? null) : [];
  const title = editing ? '予約の日時を変更' : '電話予約を入れる';
  const fe = (f) => (ns.errors[f] ? `<span class="error">${esc(ns.errors[f])}</span>` : '');
  const em = editing ? C.menuById(editing.menuId) : null, es = editing ? C.staffById(editing.staffId) : null;
  let body = `<div class="page-head"><h1>${title}</h1><a class="btn btn-ghost" href="#/admin/reservations">一覧に戻る</a></div>
    ${editing ? `<div class="panel notice-change"><strong>${esc(editing.customerName)} 様</strong>
      <span>いまの予約：${Fmt.date(editing.startAt)} ${Fmt.range(editing.startAt, editing.endAt)} ${esc(em?.name)}${es ? `（${esc(label)}：${esc(es.name)}）` : ''}</span>
      <span class="muted small">新しい日時を選んで「変更する」を押すと、お客さんに変更のメールが届きます（メールアドレスがある場合）。</span></div>` : ''}
    ${ns.error ? `<div class="alert alert-error" role="alert">${esc(ns.error)}</div>` : ''}
    <form class="panel filters" data-pick>
      <label>メニュー<select name="menu" ${editing ? 'disabled' : ''}>${menus.map((m) => `<option value="${m.id}" ${m.id === menu?.id ? 'selected' : ''}>${esc(m.name)}（${m.duration}分${C.isGroup(m) ? `・定員${m.capacity}` : ''}）</option>`).join('')}</select></label>
      <label>日付<input type="date" name="date" value="${dkey(date)}" /></label>
      ${staffOptions.length ? `<label>${esc(label)}<select name="staff"><option value="">指名なし（空いている人）</option>${staffOptions.map((s) => `<option value="${s.id}" ${staffId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
    </form>`;
  if (!menu) body += '<p class="empty">受付中のメニューがありません。先にメニューを登録してください。</p>';
  else {
    body += `<form class="form" novalidate data-new><section class="panel"><h2>${Fmt.date(date)} の空き時間</h2>
      ${!sch.open ? '<p class="empty">この日はお休み（定休日・臨時休業日）です。</p>'
      : !slots.length ? `<p class="empty">この日は入れられる時間がありません（過ぎた時間か、${esc(label)}の出勤がない日です）。</p>`
        : `<div class="slot-grid slot-grid-admin" role="radiogroup">${slots.map((s) => {
          const who = s.freeStaff.filter((x) => x != null).map((x) => C.staffById(x)?.name.split(' ')[0] ?? '').join('・');
          return `<label class="slot ${s.available ? '' : 'full'}"><input type="radio" name="start" value="${iso(s.start)}" ${s.available ? '' : 'disabled'} ${ns.start === iso(s.start) ? 'checked' : ''} />
            <span class="slot-time">${Fmt.time(s.start)}</span><small>${!s.available ? `<span>${C.isGroup(menu) ? '満席' : '埋まり'}</span>` : s.seatsLeft != null ? `<span>残り${s.seatsLeft}席</span>` : who ? `<span>${esc(who)}</span>` : '<span>空き</span>'}</small></label>`;
        }).join('')}</div>`}</section>`;
    if (!editing) {
      body += `<section class="panel"><h2>お客さまの情報</h2>
        <div class="field-row"><div class="field grow"><label for="nr-name">お名前<span class="req">必須</span></label><input id="nr-name" name="name" maxlength="50" placeholder="例）山田 花子" value="${esc(inp.name)}" />${fe('name')}</div>
          <div class="field grow"><label for="nr-phone">電話番号<span class="req">必須</span></label><input id="nr-phone" name="phone" type="tel" maxlength="20" placeholder="例）090-1234-5678" value="${esc(inp.phone)}" />${fe('phone')}</div></div>
        <div class="field-row"><div class="field grow"><label for="nr-email">メールアドレス<span class="opt">任意</span></label><input id="nr-email" name="email" type="email" maxlength="100" placeholder="入れると確認メール・前日のお知らせが届きます" value="${esc(inp.email)}" />${fe('email')}</div>
          ${C.isGroup(menu) ? `<div class="field"><label for="nr-party">人数</label><input id="nr-party" name="party" type="number" min="1" max="${menu.capacity}" value="${inp.party}" />${fe('party')}</div>` : ''}
          <div class="field"><label for="nr-src">受け方</label><select id="nr-src" name="source"><option value="Phone" ${inp.source === 'Phone' ? 'selected' : ''}>電話</option><option value="WalkIn" ${inp.source === 'WalkIn' ? 'selected' : ''}>店頭</option></select></div></div>
        <div class="field"><label for="nr-note">メモ・ご要望<span class="opt">任意</span></label><textarea id="nr-note" name="note" rows="2" maxlength="500">${esc(inp.note)}</textarea></div>
        <div class="actions"><button type="submit" class="btn btn-primary btn-lg">予約を入れる</button></div></section>`;
    } else body += '<div class="actions"><button type="submit" class="btn btn-primary btn-lg">この日時に変更する</button></div>';
    body += '</form>';
  }
  return {
    html: layout({ admin: true, title, body, active: '/admin/new' }),
    after() {
      const pick = $('[data-pick]');
      pick.addEventListener('change', () => {
        const f = new URLSearchParams(new FormData(pick));
        if (editing) f.set('id', editing.id);
        location.hash = '#/admin/new?' + f.toString();
      });
      const form = $('[data-new]');
      if (!form) return;
      $$('input[name=start]', form).forEach((r) => r.addEventListener('change', () => { ns.start = r.value; }));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(form);
        const start = parseIso(f.get('start'));
        if (!editing) {
          inp.name = String(f.get('name') || ''); inp.phone = String(f.get('phone') || ''); inp.email = String(f.get('email') || '');
          inp.note = String(f.get('note') || ''); inp.party = +(f.get('party') || 1); inp.source = f.get('source');
        }
        ns.error = null; ns.errors = {};
        if (!start) { ns.error = editing ? '新しい時間を選んでください。' : '時間を選んでください。'; render(); return; }
        if (!editing) {
          if (!inp.name.trim()) ns.errors.name = 'お名前を入力してください';
          if (!inp.phone.trim()) ns.errors.phone = '電話番号を入力してください';
          if (inp.email.trim() && !C.isValidEmail(C.normalize(inp.email))) ns.errors.email = 'メールアドレスの形が正しくありません';
          if (!(inp.party >= 1 && inp.party <= 20)) ns.errors.party = '人数は1〜20名で入力してください';
          if (Object.keys(ns.errors).length) { render(); return; }
        }
        const res = await withButton(e.submitter, () => (editing ? C.reschedule(editing.id, start, staffId, true)
          : C.createReservation({ menuId: menu.id, startAt: start, customerName: inp.name, phone: inp.phone, email: inp.email, note: inp.note, staffId, partySize: inp.party, source: inp.source, byStaff: true })));
        if (!res.ok) { ns.error = res.error; render(); return; }
        const r = res.reservation;
        setFlash(editing ? `${r.customerName} 様の予約を ${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 に変更しました` + (r.email ? '。お客さんに変更のメールを送りました（デモ: 送信箱に残しました）。' : '（メールアドレスがないので、お電話でお知らせください）。')
          : `${C.sourceName(r.source)}予約を入れました：${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 ${r.customerName} 様（予約番号 ${r.code}）` + (r.email ? '。確認メールを送りました（デモ: 送信箱に残しました）。' : ''));
        newResState = null;
        go('/admin/reservations', { from: dkey(r.startAt), to: dkey(r.startAt) });
      });
    },
  };
}

// ---------------------------------------------------------------------------
// 管理画面: 送信したメール
// ---------------------------------------------------------------------------
function viewMails(q) {
  const kind = C.MAIL_KINDS.includes(q.kind) ? q.kind : null;
  const items = C.S.mails.filter((m) => !kind || m.kind === kind).sort((a, b) => b.createdAt - a.createdAt || b.id - a.id).slice(0, 200);
  const sel = q.id ? C.S.mails.find((m) => m.id === +q.id) : items[0];
  const badge = (k) => ({ Reminder: 'badge-accent', Cancelled: 'badge-muted', ShopNotice: 'badge-info' }[k] || 'badge-ok');
  const body = `<div class="page-head"><h1>送信したメール</h1><button type="button" class="btn btn-primary" data-remind>⏰ 明日のリマインドを今すぐ送る</button></div>
    <p class="muted small"><span>デモのため、メールは実際には送らず、ここ（送信箱）に残しています。本番では SMTP に切り替えると、本当に届きます。前日のリマインドは 30 分ごとに自動で送ります。</span></p>
    <nav class="tabs"><a class="${kind ? '' : 'active'}" href="#/admin/mails">すべて</a>${C.MAIL_KINDS.map((k) => `<a class="${kind === k ? 'active' : ''}" href="${link('/admin/mails', { kind: k })}">${C.kindName(k)}</a>`).join('')}</nav>
    ${!items.length ? '<p class="empty">まだメールはありません。</p>' : `<div class="mail-layout"><ul class="mail-list">${items.map((m) => `<li>
      <a class="${sel?.id === m.id ? 'active' : ''}" href="${link('/admin/mails', { id: m.id, kind })}">
        <span class="mail-meta"><span class="badge ${badge(m.kind)}">${C.kindName(m.kind)}</span><span class="muted small">${Fmt.date(m.createdAt)} ${Fmt.time(m.createdAt)}</span></span>
        <span class="mail-subject">${esc(m.subject)}</span><span class="muted small">宛先: ${esc(m.to)}</span></a></li>`).join('')}</ul>
      ${sel ? `<article class="mail-view panel"><header><div class="muted small">${C.kindName(sel.kind)} ／ ${Fmt.fullDate(sel.createdAt)} ${Fmt.time(sel.createdAt)} <span class="badge badge-muted">デモ: 送信していません</span></div>
        <h2>${esc(sel.subject)}</h2><div class="small">宛先: ${esc(sel.to)}</div></header><pre class="mail-body">${esc(sel.body)}</pre></article>` : ''}</div>`}`;
  return {
    html: layout({ admin: true, title: '送信したメール', body, active: '/admin/mails' }),
    after() {
      $('[data-remind]').addEventListener('click', async (e) => {
        const n = await withButton(e.currentTarget, () => C.sendDueReminders());
        setFlash(n === 0 ? '送るリマインドはありませんでした（明日の予約はすべて送信済みか、メールアドレスがありません）。' : `明日の予約 ${n} 件に、前日のリマインドを送りました（デモ: 送信箱に残しました）。`);
        if (location.hash === link('/admin/mails', { kind: 'Reminder' })) render(); else go('/admin/mails', { kind: 'Reminder' });
      });
    },
  };
}

// ---------------------------------------------------------------------------
// 管理画面: 外部サイト連携
// ---------------------------------------------------------------------------
let channelPreview = null;
function viewChannels(q) {
  const chs = C.S.channels, enabled = chs.filter((c) => c.enabled);
  const attention = C.S.importLogs.filter((l) => !l.resolved).sort((a, b) => b.receivedAt - a.receivedAt);
  const pending = pendingTasks().sort((a, b) => a.startAt - b.startAt);
  const auto = C.S.syncTasks.filter((t) => t.status === 'Simulated').sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  const logs = [...C.S.importLogs].sort((a, b) => b.receivedAt - a.receivedAt).slice(0, 30);
  const pv = channelPreview; channelPreview = null;
  const kindLabel = { Cancel: 'キャンセル', Change: '日時の変更', New: '新規の予約' };
  let body = `<div class="page-head"><h1>外部サイト連携</h1><div class="head-actions"><a class="btn btn-ghost" href="#/admin/report">経路ごとの集計</a><a class="btn btn-ghost" href="#/admin/channels/settings">連携の設定</a></div></div>
    <p class="muted small">ホットペッパービューティー・楽天ビューティの予約を、<strong>お店に届く通知メールから取り込んで</strong>、自社サイト・電話の予約と同じ台帳で管理します。
      外部サイトの枠を自動で閉じるには、各サービスとの提携（公式の連携）が必要です。それまでは「閉じる枠」の一覧を見て、外部サイトの管理画面で閉じてください。 デモで使う通知メールは<strong>架空の書式</strong>です。</p>
    <div class="channel-cards">${chs.map((c) => `<a class="panel channel-card ${c.enabled ? '' : 'is-off'}" href="#/admin/channels/settings">
      <div class="channel-card-head">${srcTag(c.source)}<strong>${C.channelName(c.source)}</strong><span class="badge ${c.enabled ? 'badge-ok' : 'badge-muted'}">${c.enabled ? 'つないでいる' : '止めている'}</span></div>
      ${c.enabled ? `<dl class="mini-dl"><dt>取り込み</dt><dd>${c.importMode === 'Imap' ? 'メールボックスから自動（IMAP）' : '通知メールを貼り付け'}</dd>
        <dt>枠を閉じる</dt><dd>${c.closeMode === 'Simulated' ? '自動（デモ）' : '手作業（一覧を見て閉じる）'}</dd>
        <dt>最後の取り込み</dt><dd>${c.lastImportedAt ? `${Fmt.date(c.lastImportedAt)} ${Fmt.time(c.lastImportedAt)}` : 'まだありません'}</dd></dl>
        ${c.lastError ? `<p class="small error-text">⚠ ${c.lastErrorAt ? `${Fmt.date(c.lastErrorAt)} ${Fmt.time(c.lastErrorAt)}` : ''} ${esc(c.lastError)}</p>` : ''}` : ''}</a>`).join('')}</div>`;
  if (!enabled.length) {
    body += `<p class="empty">外部サイトとの連携は止まっています。<a href="#/admin/channels/settings">連携の設定</a>から「つなぐ」にしてください。${C.S.useChannels ? '' : '<br />（このデモでは、美容室・整体院が外部サイトとつないだ状態です。上の帯で業種を切り替えてみてください）'}</p>`;
  } else {
    if (attention.length) {
      body += `<section class="panel attention" id="attention"><h2>⚠ 要確認 <span class="count-pill">${attention.length}</span></h2>
        <p class="muted small">外部サイトで確定した予約が、自社の予約と重なったなどの理由で、台帳に入れられなかったものです。外部サイトでは予約が確定しているので、お客さまへの連絡か、担当・時間の調整をしてください。</p>
        <ul class="plain-list">${attention.map((l) => {
          const p = C.ChannelMailParser.parse(l.rawText, l.receivedAt, l.source);
          return `<li class="attention-row">${srcTag(l.source)}<span class="grow">
            <strong>${p.start ? `${Fmt.date(p.start)} ${Fmt.time(p.start)}〜` : ''} ${esc(p.customerName ?? '')} 様</strong>
            <span class="muted small">${esc(p.menuName ?? '')}${p.staffName ? '・指名 ' + esc(p.staffName) : ''}（予約番号 ${esc(l.externalId ?? '')}）</span>
            <span class="small">${esc(l.message)}</span></span>
            <span class="row-actions"><a class="btn btn-ghost btn-sm" href="${link('/admin/new', { date: p.start ? dkey(p.start) : null })}">空きを見て入れる</a>
            <button type="button" class="btn btn-ghost btn-sm" data-resolve="${l.id}">対応済みにする</button></span></li>`;
        }).join('')}</ul></section>`;
    }
    const groups = ['HotPepper', 'Rakuten'].map((ch) => [ch, pending.filter((t) => t.channel === ch)]).filter(([, l]) => l.length);
    body += `<section class="panel" id="tasks"><h2>外部サイトで閉じる・開ける枠 <span class="count-pill">${pending.length}</span></h2>
      <p class="muted small">ほかの経路（自社サイト・電話・もう一方の外部サイト）で予約が入った・空いた枠です。外部サイトの管理画面で同じ枠を閉じる（開ける）と、二重予約を防げます。済んだら「済み」を押してください。</p>
      ${!pending.length ? '<p class="muted">いまやることはありません。</p>' : groups.map(([ch, list]) => `<div class="task-group">
        <div class="task-group-head">${srcTag(ch)}<strong>${C.channelName(ch)}で</strong><button type="button" class="link-button small" data-alldone="${ch}" style="margin-left:auto">すべて済みにする</button></div>
        <ul class="task-list">${list.map((t) => `<li><span class="badge ${t.action === 'Close' ? 'badge-warn' : 'badge-info'}">${t.action === 'Close' ? '閉じる' : '開ける'}</span>
          <span class="grow"><strong>${Fmt.date(t.startAt)} ${Fmt.range(t.startAt, t.endAt)}</strong> <span class="muted small">${esc(t.menuName ?? '')}${t.staffName ? '・' + esc(t.staffName) : ''}</span></span>
          <button type="button" class="btn btn-ghost btn-sm" data-done="${t.id}">済み</button></li>`).join('')}</ul></div>`).join('')}
      ${auto.length ? `<details class="small"><summary>自動で閉じた枠（デモ）を見る</summary><ul class="task-list">${auto.map((t) => `<li>${srcTag(t.channel)}
        <span class="badge badge-muted">${t.action === 'Close' ? '閉じた' : '開けた'}（デモ）</span><span class="grow">${Fmt.date(t.startAt)} ${Fmt.range(t.startAt, t.endAt)} <span class="muted">${esc(t.menuName ?? '')}</span></span></li>`).join('')}</ul></details>` : ''}
    </section>`;
    body += `<section class="panel" id="import"><h2>通知メールを取り込む</h2>
      <form class="form" novalidate data-import>
        <div class="field-row"><div class="field"><label for="MailSource">予約サイト</label><select id="MailSource" name="source"><option value="">メールから判断する</option>
          ${enabled.map((c) => `<option value="${c.source}" ${pv?.source === c.source ? 'selected' : ''}>${C.channelName(c.source)}</option>`).join('')}</select></div></div>
        <div class="field"><label for="MailText">通知メールの本文（件名も一緒に貼り付けてかまいません）</label>
          <textarea id="MailText" name="text" rows="7" placeholder="例）■予約番号：BE12345678&#10;■お客様名：山田 花子 様&#10;■来店日時：2026年12月5日(土) 14:00&#10;■メニュー：カット&#10;■スタッフ：${esc(C.sortedStaff()[0]?.name ?? '')}">${esc(pv?.text ?? '')}</textarea>
          <span class="hint">「予約番号」「来店日時」「メニュー」「スタッフ」「お客様名」などの項目名で読み取ります。新規・キャンセル・変更のメールに対応しています。</span></div>
        <div class="actions"><button type="submit" class="btn btn-primary" data-act="import">取り込む</button><button type="submit" class="btn btn-ghost" data-act="preview">取り込みテスト（読み取るだけ）</button>
          <button type="button" class="btn btn-ghost btn-sm" data-sample>例文を入れる</button></div>
      </form>
      ${pv?.error ? `<div class="alert alert-error">${esc(pv.error)}</div>` : ''}
      ${pv?.parsed ? (() => {
        const p = pv.parsed;
        return `<div class="preview"><h3>読み取った内容（まだ取り込んでいません）</h3><dl class="mini-dl">
          <dt>種類</dt><dd>${kindLabel[p.kind]}</dd><dt>予約サイト</dt><dd>${p.source ? C.channelName(p.source) : '（分かりません）'}</dd>
          <dt>予約番号</dt><dd>${esc(p.externalId ?? '—')}</dd><dt>来店日時</dt><dd>${p.start ? `${Fmt.fullDate(p.start)} ${Fmt.time(p.start)}` : '—'}</dd>
          <dt>メニュー</dt><dd>${esc(p.menuName ?? '—')}${p.duration ? `（${p.duration}分）` : ''}</dd><dt>スタッフ</dt><dd>${esc(p.staffName ?? '指名なし')}</dd>
          <dt>お客様名</dt><dd>${esc(p.customerName ?? '—')}</dd><dt>電話番号</dt><dd>${esc(p.phone ?? '—')}</dd><dt>金額</dt><dd>${p.price != null ? Fmt.yen(p.price) : '—'}</dd></dl>
          ${p.missing.length ? `<p class="error-text small">読み取れなかった項目: ${p.missing.join('・')}。この書式のままでは取り込めません。</p>` : '<p class="small ok-text">✓ 取り込める形です。</p>'}</div>`;
      })() : ''}
      <div class="demo-box"><strong>お試しの取り込み（デモ）</strong><span class="muted small">空いている枠に、架空の通知メールを作って取り込みます。取り込むと、もう一方のサイトで「閉じる枠」ができます。</span>
        <div class="actions">${enabled.map((c) => `<button type="button" class="btn btn-ghost btn-sm" data-demo="${c.source}">${C.channelName(c.source)}から予約が来たことにする</button>`).join('')}</div></div>
    </section>
    <section class="panel" id="log"><h2>取り込みの記録</h2>${!logs.length ? '<p class="muted">まだありません。</p>' : `<ul class="log-list">${logs.map((l) => `<li><details><summary>
      ${srcTag(l.source)}<span class="badge ${C.RESULT_BADGE[l.result]}">${C.RESULT_NAME[l.result]}</span><span class="muted small">${Fmt.date(l.receivedAt)} ${Fmt.time(l.receivedAt)}</span>
      <span class="log-msg">${esc(l.message)}</span></summary><pre class="mail-body">${esc(l.rawText)}</pre></details></li>`).join('')}</ul>`}</section>`;
  }
  return {
    html: layout({ admin: true, title: '外部サイト連携', body, active: '/admin/channels' }),
    after() {
      if (q.s) document.getElementById(q.s)?.scrollIntoView();
      $$('[data-resolve]').forEach((b) => b.addEventListener('click', async () => {
        await withButton(b, () => { const l = C.S.importLogs.find((x) => x.id === +b.dataset.resolve); if (l) l.resolved = true; });
        setFlash('「要確認」を対応済みにしました。'); render();
      }));
      $$('[data-done]').forEach((b) => b.addEventListener('click', async () => {
        await withButton(b, () => { const t = C.S.syncTasks.find((x) => x.id === +b.dataset.done); if (t && t.status === 'Pending') { t.status = 'Done'; t.doneAt = now(); } });
        setFlash('外部サイトでの操作を「済み」にしました。'); render();
      }));
      $$('[data-alldone]').forEach((b) => b.addEventListener('click', async () => {
        const ch = b.dataset.alldone;
        const list = C.S.syncTasks.filter((t) => t.channel === ch && t.status === 'Pending');
        if (!confirm(`${C.channelName(ch)}の ${list.length} 件をすべて済みにしますか？`)) return;
        await withButton(b, () => list.forEach((t) => { t.status = 'Done'; t.doneAt = now(); }));
        setFlash(`${C.channelName(ch)}の ${list.length} 件を「済み」にしました。`); render();
      }));
      $$('[data-demo]').forEach((b) => b.addEventListener('click', async () => {
        const m = await withButton(b, () => C.demoImport(b.dataset.demo));
        setFlash(m); render(); window.scrollTo(0, 0);
      }));
      $('[data-sample]')?.addEventListener('click', () => {
        // 空いている枠を探して、その枠の通知メールの例を作る（取り込みテスト・取り込みを試せるように）
        const menu = C.activeMenus()[0];
        let slot = null;
        for (let i = 3; i < 14 && !slot; i++) slot = C.getSlots(menu, addDays(today(), i)).filter((x) => x.available)[0] || null;
        if (!slot) return;
        const st = slot.freeStaff[0] != null ? C.staffById(slot.freeStaff[0]) : null;
        $('#MailText').value = C.ChannelMailSamples.build('HotPepper', 'New', `BE${10000000 + Math.floor(Math.random() * 89999999)}`, slot.start, menu.name, menu.price, '山田 花子', st?.name ?? null, C.S.shop.shopName).text;
      });
      $('[data-import]')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const text = String(f.get('text') || ''), source = f.get('source') || null;
        if (e.submitter.dataset.act === 'preview') {
          await withButton(e.submitter, () => {
            channelPreview = text.trim() ? { text, source, parsed: C.ChannelMailParser.parse(text, now(), source) } : { text, source, error: '通知メールの本文を貼り付けてください。' };
          });
          render();
          document.getElementById('import')?.scrollIntoView();
          return;
        }
        if (!text.trim()) { setFlash('通知メールの本文を貼り付けてください。', 'error'); render(); return; }
        const log = await withButton(e.submitter, () => C.importMail(text, now(), source));
        setFlash(`${C.RESULT_NAME[log.result]}: ${log.message}`, log.result === 'Failed' ? 'error' : 'success');
        render(); window.scrollTo(0, 0);
      });
    },
  };
}

function viewChannelSettings() {
  const body = `<div class="page-head"><h1>連携の設定</h1><a class="btn btn-ghost" href="#/admin/channels">外部サイト連携に戻る</a></div>
    <p class="muted small">通知メールの取り込み方・外部サイトの枠の閉じ方・手数料の目安を、予約サイトごとに決めます。デモでは IMAP（メールボックスから自動で取り込む）には接続しません。</p>
    <form class="form" novalidate data-chs>${C.S.channels.map((c, i) => `<section class="panel" id="ch-${c.source}">
      <h2>${srcTag(c.source)} ${C.channelName(c.source)}</h2>
      <label class="check"><input type="checkbox" name="enabled-${i}" ${c.enabled ? 'checked' : ''} /> つなぐ（通知メールを取り込み、閉じる枠を記録する）</label>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>取り込み方</label><select name="import-${i}"><option value="Paste" selected>通知メールを貼り付け</option><option value="Imap" disabled>メールボックスから自動（IMAP・デモでは使えません）</option></select></div>
        <div class="field"><label>外部サイトの枠を閉じる</label><select name="close-${i}"><option value="Manual" ${c.closeMode === 'Manual' ? 'selected' : ''}>手作業（一覧を見て閉じる）</option><option value="Simulated" ${c.closeMode === 'Simulated' ? 'selected' : ''}>自動（デモ）</option></select></div>
        <div class="field"><label>手数料の目安（%）</label><input type="number" name="rate-${i}" min="0" max="100" step="0.1" value="${c.commission}" /></div>
        <div class="field"><label>送り主の絞り込み</label><input type="text" name="sender-${i}" value="${esc(c.senderFilter ?? '')}" maxlength="100" /></div>
      </div></section>`).join('')}
      <div class="actions"><button type="submit" class="btn btn-primary btn-lg">設定を保存する</button></div></form>`;
  return {
    html: layout({ admin: true, title: '連携の設定', body, active: '/admin/channels' }),
    after() {
      $('[data-chs]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        for (let i = 0; i < C.S.channels.length; i++) {
          const r = +f.get(`rate-${i}`);
          if (!(r >= 0 && r <= 100)) { setFlash('手数料の目安は0〜100%で入力してください。', 'error'); render(); return; }
        }
        await withButton(e.submitter, () => C.S.channels.forEach((c, i) => {
          c.enabled = f.get(`enabled-${i}`) === 'on'; c.closeMode = f.get(`close-${i}`); c.commission = +f.get(`rate-${i}`); c.senderFilter = f.get(`sender-${i}`);
        }));
        setFlash('連携の設定を保存しました。');
        go('/admin/channels');
      });
    },
  };
}

// ---------------------------------------------------------------------------
// 管理画面: 集計
// ---------------------------------------------------------------------------
function viewReport(q) {
  const first = parseMonth(q.month);
  const rows = C.monthReport(first.getFullYear(), first.getMonth() + 1);
  const max = Math.max(1, ...rows.map((r) => r.sales));
  const total = rows.reduce((a, r) => a + r.count, 0), sales = rows.reduce((a, r) => a + r.sales, 0), comm = rows.reduce((a, r) => a + r.commission, 0);
  const body = `<div class="page-head"><h1>${first.getFullYear()}年${first.getMonth() + 1}月の予約経路</h1>${monthNav('/admin/report', first)}</div>
    <div class="stats"><div class="stat"><span class="label">予約（キャンセルを除く）</span><span class="value">${total}<small>件</small></span></div>
      <div class="stat"><span class="label">売上見込み</span><span class="value">${Fmt.n0(sales)}<small>円</small></span></div>
      <div class="stat"><span class="label">外部サイトの手数料の目安</span><span class="value">${Fmt.n0(comm)}<small>円</small></span></div>
      <div class="stat"><span class="label">手取りの目安</span><span class="value">${Fmt.n0(sales - comm)}<small>円</small></span></div></div>
    <section class="panel"><h2>経路ごとの売上見込み</h2><div class="bar-chart" role="img" aria-label="予約経路ごとの売上見込みの棒グラフ。数字は下の表にもあります。">
      ${rows.map((r) => `<div class="bar-row" title="${C.channelName(r.source)}: ${r.count}件・${Fmt.n0(r.sales)}円"><span class="bar-label">${srcTag(r.source)} ${C.channelName(r.source)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${(r.sales * 100 / max).toFixed(1)}%"></span></span><span class="bar-value">${Fmt.n0(r.sales)}円</span></div>`).join('')}</div></section>
    <div class="table-wrap"><table class="table responsive"><thead><tr><th>経路</th><th class="num">予約</th><th class="num">キャンセル</th><th class="num">売上見込み</th><th class="num">手数料率</th><th class="num">手数料の目安</th><th class="num">手取りの目安</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td data-label="経路">${C.channelName(r.source)}</td><td data-label="予約" class="num">${r.count}件</td><td data-label="キャンセル" class="num">${r.cancelled}件</td>
        <td data-label="売上見込み" class="num">${Fmt.n0(r.sales)}円</td><td data-label="手数料率" class="num">${r.rate > 0 ? `${+r.rate.toFixed(1)}%` : '—'}</td>
        <td data-label="手数料の目安" class="num">${r.commission > 0 ? Fmt.n0(r.commission) + '円' : '—'}</td><td data-label="手取りの目安" class="num"><strong>${Fmt.n0(r.net)}円</strong></td></tr>`).join('')}</tbody></table></div>
    <p class="muted small">その月に来店予定の予約で数えています（売上はメニューの料金 × 人数）。外部サイトの手数料は「連携の設定」で入れた率からの目安で、実際の請求とは違うことがあります。デモの手数料率は仮の値です。</p>`;
  return { html: layout({ admin: true, title: '経路ごとの集計', body, active: '/admin/report' }) };
}

// ---------------------------------------------------------------------------
// 管理画面: 担当・メニュー・設定
// ---------------------------------------------------------------------------
function viewStaff() {
  const label = C.S.shop.staffLabel, t = today();
  const list = C.sortedStaff();
  const body = `<div class="page-head"><h1>${esc(label)}</h1><a class="btn btn-primary" href="#/admin/staff/edit">＋ ${esc(label)}を追加</a></div>
    ${!list.length ? '<p class="empty">まだ登録されていません。担当を決めないメニューは、お店全体で同じ時間に1件ずつ受け付けます。</p>' : `<div class="staff-grid">${list.map((s) => {
      const upcoming = confirmed().filter((r) => r.staffId === s.id && r.startAt >= t && r.startAt < addDays(t, 7)).length;
      return `<a class="panel staff-card ${s.isActive ? '' : 'is-cancelled'}" href="${link('/admin/staff/edit', { id: s.id })}">
        <div class="staff-card-head">${avatar(s, 'avatar-lg')}<div><strong>${esc(s.name)}</strong><div class="muted small">${esc(s.role)}</div></div>${s.isActive ? '' : '<span class="badge badge-muted">お休み中</span>'}</div>
        <div class="week-dots" aria-label="出勤する曜日">${WEEK.map((d) => `<span class="${s.offDays.includes(d) ? 'off' : 'on'} ${Fmt.dayClass(d)}">${Fmt.day(d)}</span>`).join('')}</div>
        <div class="tags">${C.S.menus.filter((m) => s.menuIds.includes(m.id)).sort((a, b) => a.sortOrder - b.sortOrder).map((m) => `<span class="tag">${esc(m.name)}</span>`).join('')}</div>
        <div class="muted small">これから7日間の担当: ${upcoming}件</div></a>`;
    }).join('')}</div>`}`;
  return { html: layout({ admin: true, title: label, body, active: '/admin/staff' }) };
}

let editErrors = null;
function viewStaffEdit(q) {
  const label = C.S.shop.staffLabel;
  const s = q.id ? C.staffById(+q.id) : null;
  if (q.id && !s) return { redirect: '/admin/staff' };
  const it = s || { name: '', role: '', bio: '', color: '#5b8a72', offDays: [], menuIds: [], sortOrder: C.S.staff.length + 1, isActive: true };
  const er = editErrors || {}; editErrors = null;
  const body = `<div class="narrow"><h1>${esc(label)}の${s ? '編集' : '追加'}</h1><form class="panel form" novalidate data-edit>
    <div class="field-row"><div class="field grow"><label for="st-name">名前<span class="req">必須</span></label><input id="st-name" name="name" maxlength="30" placeholder="例）森川 あおい" value="${esc(it.name)}" />${er.name ? `<span class="error">${esc(er.name)}</span>` : ''}</div>
      <div class="field grow"><label for="st-role">肩書き</label><input id="st-role" name="role" maxlength="30" value="${esc(it.role)}" /></div></div>
    <div class="field"><label for="st-bio">紹介文</label><textarea id="st-bio" name="bio" rows="3" maxlength="300">${esc(it.bio)}</textarea><span class="hint">お客さん向けのトップページに出ます。</span></div>
    <fieldset class="field"><legend>お休みの曜日</legend><div class="check-row">${WEEK.map((d) => `<label class="check"><input type="checkbox" name="off" value="${d}" ${it.offDays.includes(d) ? 'checked' : ''} /> ${Fmt.day(d)}</label>`).join('')}</div>
      <span class="hint">お店の定休日・臨時休業日は、ここで選ばなくてもお休みになります。</span></fieldset>
    <fieldset class="field"><legend>担当できるメニュー</legend><div class="check-col">${C.S.menus.map((m) => `<label class="check"><input type="checkbox" name="menu" value="${m.id}" ${it.menuIds.includes(m.id) ? 'checked' : ''} /> ${esc(m.name)}</label>`).join('')}</div></fieldset>
    <div class="field-row"><div class="field"><label for="st-color">アイコンの色</label><input id="st-color" name="color" type="color" value="${esc(it.color)}" /></div>
      <div class="field"><label for="st-sort">表示順</label><input id="st-sort" name="sort" type="number" value="${it.sortOrder}" /></div></div>
    <label class="check"><input type="checkbox" name="active" ${it.isActive ? 'checked' : ''} /> 在籍中（外すと、新しい予約の担当に入らなくなります）</label>
    <div class="actions"><button type="submit" class="btn btn-primary">保存する</button><a class="btn btn-ghost" href="#/admin/staff">戻る</a></div></form></div>`;
  return {
    html: layout({ admin: true, title: `${label}の編集`, body, active: '/admin/staff' }),
    after() {
      $('[data-edit]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const name = C.normalize(f.get('name'));
        if (!name) { editErrors = { name: '名前を入力してください' }; render(); return; }
        await withButton(e.submitter, () => {
          const t = s || { id: ++C.S.seq.staff };
          Object.assign(t, { name, role: f.get('role'), bio: f.get('bio'), color: f.get('color'), offDays: f.getAll('off').map(Number),
            menuIds: f.getAll('menu').map(Number), sortOrder: +f.get('sort') || 0, isActive: f.get('active') === 'on' });
          if (!s) C.S.staff.push(t);
        });
        setFlash(`${name} を保存しました。`);
        go('/admin/staff');
      });
    },
  };
}

function viewMenus() {
  const list = [...C.S.menus].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const body = `<div class="page-head"><h1>メニュー</h1><a class="btn btn-primary" href="#/admin/menus/edit">＋ メニューを追加</a></div>
    <div class="table-wrap"><table class="table responsive"><thead><tr><th>表示順</th><th>メニュー名</th><th>時間</th><th>料金</th><th>定員</th><th>担当</th><th>状態</th><th></th></tr></thead><tbody>
    ${list.map((m) => {
      const st = C.sortedStaff().filter((s) => s.menuIds.includes(m.id));
      return `<tr class="${m.isActive ? '' : 'is-cancelled'}"><td data-label="表示順">${m.sortOrder}</td><td data-label="メニュー名"><strong>${esc(m.name)}</strong><div class="muted small">${esc(m.description)}</div></td>
        <td data-label="時間">${m.duration}分</td><td data-label="料金">${Fmt.yen(m.price)}</td>
        <td data-label="定員">${C.isGroup(m) ? `${m.capacity}名` : 'マンツーマン'}${m.fixedStartTimes ? `（${esc(m.fixedStartTimes)}）` : ''}</td>
        <td data-label="担当">${st.length ? st.map((x) => esc(x.name.split(' ')[0])).join('・') : '—'}${m.allowNomination && st.length > 1 ? '（指名可）' : ''}</td>
        <td data-label="状態">${m.isActive ? '<span class="badge badge-ok">受付中</span>' : '<span class="badge badge-muted">停止中</span>'}</td>
        <td class="row-actions"><a class="btn btn-ghost btn-sm" href="${link('/admin/menus/edit', { id: m.id })}">編集</a></td></tr>`;
    }).join('')}</tbody></table></div>
    <p class="muted small">「停止中」のメニューは、お客さんの予約画面に出ません。入っている予約はそのまま残ります。</p>`;
  return { html: layout({ admin: true, title: 'メニュー', body, active: '/admin/menus' }) };
}

function viewMenuEdit(q) {
  const m = q.id ? C.menuById(+q.id) : null;
  if (q.id && !m) return { redirect: '/admin/menus' };
  const it = m || { name: '', description: '', duration: 60, price: 0, sortOrder: C.S.menus.length + 1, capacity: 1, fixedStartTimes: '', allowNomination: true, image: null, isActive: true };
  const er = editErrors || {}; editErrors = null;
  const fe = (f) => (er[f] ? `<span class="error">${esc(er[f])}</span>` : '');
  const staff = C.sortedStaff();
  const body = `<div class="narrow"><h1>メニューの${m ? '編集' : '追加'}</h1><form class="panel form" novalidate data-edit>
    <div class="field"><label for="mn-name">メニュー名<span class="req">必須</span></label><input id="mn-name" name="name" maxlength="50" value="${esc(it.name)}" />${fe('name')}</div>
    <div class="field"><label for="mn-desc">説明</label><textarea id="mn-desc" name="description" rows="2" maxlength="200">${esc(it.description)}</textarea></div>
    <div class="field-row"><div class="field"><label for="mn-dur">所要時間（分）</label><input id="mn-dur" name="duration" type="number" min="10" max="480" step="5" value="${it.duration}" />${fe('duration')}</div>
      <div class="field"><label for="mn-price">料金（円）</label><input id="mn-price" name="price" type="number" min="0" step="100" value="${it.price}" />${fe('price')}</div>
      <div class="field"><label for="mn-sort">表示順</label><input id="mn-sort" name="sort" type="number" value="${it.sortOrder}" /></div></div>
    <div class="field-row"><div class="field"><label for="mn-cap">定員（1枠の人数）</label><input id="mn-cap" name="capacity" type="number" min="1" max="100" value="${it.capacity}" />
        <span class="hint">1ならマンツーマン。2以上ならグループ（同じ時間に定員まで入れる）。</span>${fe('capacity')}</div>
      <div class="field grow"><label for="mn-fixed">開始時刻を固定（例: 10:00,19:30）</label><input id="mn-fixed" name="fixed" placeholder="例）10:30,19:00（空なら営業時間の中で自由）" value="${esc(it.fixedStartTimes ?? '')}" />${fe('fixed')}</div></div>
    ${staff.length ? `<fieldset class="field"><legend>担当できる人</legend><div class="check-row">${staff.map((s) => `<label class="check"><input type="checkbox" name="staff" value="${s.id}" ${m && s.menuIds.includes(m.id) ? 'checked' : ''} /> ${esc(s.name)}</label>`).join('')}</div>
      <span class="hint">だれも選ばないと、担当を決めずに、お店全体で同じ時間に1件ずつ受け付けます。</span></fieldset>
      <label class="check"><input type="checkbox" name="nominate" ${it.allowNomination ? 'checked' : ''} /> お客さんが担当を選べる（指名）</label>` : ''}
    <div class="field" style="margin-top:14px"><label for="mn-img">写真</label><select id="mn-img" name="image"><option value="">写真なし</option>
      ${C.IMAGE_CREDITS[C.S.shop.theme].map(([f]) => f).filter((f) => f !== 'hero.jpg').map((f) => `<option value="${f}" ${it.image === f ? 'selected' : ''}>images/${C.S.shop.theme}/${f}</option>`).join('')}</select></div>
    <label class="check"><input type="checkbox" name="active" ${it.isActive ? 'checked' : ''} /> 受付中（お客さんの予約画面に出す）</label>
    <div class="actions"><button type="submit" class="btn btn-primary">保存する</button><a class="btn btn-ghost" href="#/admin/menus">戻る</a></div></form></div>`;
  return {
    html: layout({ admin: true, title: 'メニューの編集', body, active: '/admin/menus' }),
    after() {
      $('[data-edit]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const v = { name: C.normalize(f.get('name')), duration: +f.get('duration'), price: +f.get('price'), capacity: +f.get('capacity'), fixed: String(f.get('fixed') || '').trim() };
        const er2 = {};
        if (!v.name) er2.name = 'メニュー名を入力してください';
        if (!(v.duration >= 10 && v.duration <= 480)) er2.duration = '所要時間（分）は10〜480分で入力してください';
        if (!(v.price >= 0 && v.price <= 1000000)) er2.price = '料金（円）は0〜1000000円で入力してください';
        if (!(v.capacity >= 1 && v.capacity <= 100)) er2.capacity = '定員（1枠の人数）は1〜100人で入力してください';
        if (v.fixed && !/^\s*([0-2]?\d:[0-5]\d)(\s*,\s*[0-2]?\d:[0-5]\d)*\s*$/.test(v.fixed)) er2.fixed = '「10:00,19:30」のように、時刻をカンマで区切って入力してください';
        if (Object.keys(er2).length) { editErrors = er2; render(); return; }
        await withButton(e.submitter, () => {
          const t = m || { id: ++C.S.seq.menu };
          Object.assign(t, { name: v.name, description: f.get('description'), duration: v.duration, price: v.price, capacity: v.capacity, fixedStartTimes: v.fixed || null,
            sortOrder: +f.get('sort') || 0, allowNomination: f.get('nominate') === 'on', image: f.get('image') || null, isActive: f.get('active') === 'on' });
          if (!m) C.S.menus.push(t);
          const ids = f.getAll('staff').map(Number);
          C.S.staff.forEach((s) => { s.menuIds = s.menuIds.filter((x) => x !== t.id); if (ids.includes(s.id)) s.menuIds.push(t.id); });
        });
        setFlash(`「${v.name}」を保存しました。`);
        go('/admin/menus');
      });
    },
  };
}

function viewSettings() {
  const s = C.S.shop;
  const er = editErrors || {}; editErrors = null;
  const hol = C.S.holidays.filter((h) => h.date >= dkey(today())).sort((a, b) => a.date.localeCompare(b.date));
  const errs = Object.values(er);
  const body = `<h1>営業時間・設定</h1>
    <form class="form" novalidate data-settings>
      ${errs.length ? `<div class="alert alert-error"><ul>${errs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <section class="panel"><h2>営業時間・定休日</h2><table class="hours-edit"><thead><tr><th>曜日</th><th>定休日</th><th>開始</th><th>終了</th></tr></thead><tbody>
        ${[0, 1, 2, 3, 4, 5, 6].map((d) => { const h = C.S.hours[d]; return `<tr><th class="${Fmt.dayClass(d)}">${Fmt.dayName(d)}</th>
          <td><label class="check"><input type="checkbox" name="closed-${d}" ${h.closed ? 'checked' : ''} /> 休み</label></td>
          <td><input type="time" name="open-${d}" value="${C.minToHm(h.open)}" step="1800" /></td><td><input type="time" name="close-${d}" value="${C.minToHm(h.close)}" step="1800" /></td></tr>`; }).join('')}
      </tbody></table></section>
      <section class="panel"><h2>予約の受け付け方</h2>
        <div class="field-row"><div class="field"><label>予約枠の間隔（分）</label><select name="interval">${[15, 30, 60].map((v) => `<option value="${v}" ${s.slotInterval === v ? 'selected' : ''}>${v}分ごと</option>`).join('')}</select></div>
          <div class="field"><label>受付の締め切り（開始の何分前まで）</label><input name="lead" type="number" min="0" step="30" value="${s.leadMinutes}" /></div>
          <div class="field"><label>何日先まで予約を受けるか</label><input name="maxDays" type="number" min="1" max="180" value="${s.maxDaysAhead}" /></div></div>
        <div class="field-row"><div class="field grow"><label>お客さんが自分で変更・キャンセルできる期限（開始の何時間前まで）</label><input name="deadline" type="number" min="0" max="336" value="${s.changeDeadlineHours}" />
            <span class="hint">24 なら「前日の同じ時刻まで」。過ぎたら、お客さんには「お電話で」と案内します。</span></div>
          <div class="field grow"><label>新しい予約の通知先メール</label><input name="notify" type="email" maxlength="100" placeholder="例）shop@example.com" value="${esc(s.notifyEmail ?? '')}" />
            <span class="hint">新しい予約・変更・キャンセルをお店に知らせます（デモでは送らず、送信箱に残します）。</span></div></div></section>
      <section class="panel"><h2>お店の情報</h2>
        <div class="field"><label>お店・教室の名前<span class="req">必須</span></label><input name="shopName" maxlength="50" value="${esc(s.shopName)}" /></div>
        <div class="field"><label>ひとこと紹介</label><input name="tagline" maxlength="200" value="${esc(s.tagline)}" /></div>
        <div class="field"><label>お店の紹介文</label><textarea name="description" rows="3" maxlength="600">${esc(s.description)}</textarea></div>
        <div class="field-row"><div class="field grow"><label>アクセス（最寄り駅など）</label><input name="access" maxlength="200" value="${esc(s.access)}" /></div>
          <div class="field"><label>担当の呼び方</label><input name="staffLabel" maxlength="10" placeholder="講師・スタイリストなど" value="${esc(s.staffLabel)}" /></div></div>
        <div class="field-row"><div class="field"><label>電話番号</label><input name="phone" type="tel" maxlength="20" value="${esc(s.phone)}" /></div>
          <div class="field grow"><label>住所</label><input name="address" maxlength="100" value="${esc(s.address)}" /></div></div></section>
      <div class="actions"><button type="submit" class="btn btn-primary btn-lg">設定を保存する</button></div></form>
    <section class="panel"><h2>臨時休業日</h2><p class="muted small">年末年始・研修など、曜日の定休日とは別に休む日です。休業日には予約が入らなくなります。</p>
      <form class="inline-form" data-holiday><input type="date" name="date" required /><input type="text" name="note" placeholder="メモ（例: 研修のため）" maxlength="50" /><button type="submit" class="btn btn-primary">追加</button></form>
      ${!hol.length ? '<p class="muted">これからの臨時休業日はありません。</p>' : `<ul class="plain-list">${hol.map((h) => `<li class="holiday-row"><span><strong>${Fmt.date(parseKey(h.date))}</strong> <span class="muted">${esc(h.note ?? '')}</span></span>
        <button type="button" class="link-button danger" data-delhol="${h.id}">取り消す</button></li>`).join('')}</ul>`}</section>`;
  return {
    html: layout({ admin: true, title: '営業時間・設定', body, active: '/admin/settings' }),
    after() {
      $('[data-settings]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const v = { lead: +f.get('lead'), maxDays: +f.get('maxDays'), deadline: +f.get('deadline'), notify: String(f.get('notify') || '').trim(), shopName: C.normalize(f.get('shopName')) };
        const er2 = {};
        if (!v.shopName) er2.shopName = 'お店・教室の名前を入力してください';
        if (!(v.lead >= 0 && v.lead <= 10080)) er2.lead = '受付の締め切り（開始の何分前まで）は0〜10080分で入力してください';
        if (!(v.maxDays >= 1 && v.maxDays <= 180)) er2.maxDays = '何日先まで予約を受けるかは1〜180日で入力してください';
        if (!(v.deadline >= 0 && v.deadline <= 336)) er2.deadline = 'お客さんが自分で変更・キャンセルできる期限（開始の何時間前まで）は0〜336時間で入力してください';
        if (v.notify && !C.isValidEmail(v.notify)) er2.notify = 'メールアドレスの形が正しくありません';
        for (let d = 0; d < 7; d++) {
          if (f.get(`closed-${d}`) !== 'on' && C.toMinutes(f.get(`open-${d}`) || '00:00') >= C.toMinutes(f.get(`close-${d}`) || '00:00')) er2[`h${d}`] = `${Fmt.dayName(d)}の終了は開始より後にしてください`;
        }
        if (Object.keys(er2).length) { editErrors = er2; render(); window.scrollTo(0, 0); return; }
        await withButton(e.submitter, () => {
          for (let d = 0; d < 7; d++) C.S.hours[d] = { closed: f.get(`closed-${d}`) === 'on', open: C.toMinutes(f.get(`open-${d}`)), close: C.toMinutes(f.get(`close-${d}`)) };
          Object.assign(C.S.shop, { slotInterval: +f.get('interval'), leadMinutes: v.lead, maxDaysAhead: v.maxDays, changeDeadlineHours: v.deadline, notifyEmail: v.notify || null,
            shopName: v.shopName, tagline: f.get('tagline'), description: f.get('description'), access: f.get('access'), staffLabel: f.get('staffLabel') || 'スタッフ', phone: f.get('phone'), address: f.get('address') });
        });
        setFlash('設定を保存しました。お客さん向けの画面にもすぐ反映されます。');
        render(); window.scrollTo(0, 0);
      });
      $('[data-holiday]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const date = f.get('date');
        if (!date) return;
        const msg = await withButton(e.submitter, () => {
          if (C.S.holidays.some((h) => h.date === date)) return 'その日はすでに臨時休業日です。';
          C.S.holidays.push({ id: ++C.S.seq.holiday, date, note: String(f.get('note') || '') || null });
          return `${Fmt.date(parseKey(date))} を臨時休業日にしました。`;
        });
        setFlash(msg); render();
      });
      $$('[data-delhol]').forEach((b) => b.addEventListener('click', async () => {
        await withButton(b, () => { C.S.holidays = C.S.holidays.filter((h) => h.id !== +b.dataset.delhol); });
        setFlash('臨時休業日を取り消しました。'); render();
      }));
    },
  };
}

// ---------------------------------------------------------------------------
// ルーター
// ---------------------------------------------------------------------------
const ROUTES = {
  '/': viewHome, '/book': viewBook, '/book/form': viewForm, '/book/done': viewDone, '/manage': viewManage, '/credits': viewCredits, '/login': viewLogin,
  '/admin': viewAdminHome, '/admin/calendar': viewCalendar, '/admin/reservations': viewReservations, '/admin/new': viewNewReservation,
  '/admin/mails': viewMails, '/admin/channels': viewChannels, '/admin/channels/settings': viewChannelSettings, '/admin/report': viewReport,
  '/admin/staff': viewStaff, '/admin/staff/edit': viewStaffEdit, '/admin/menus': viewMenus, '/admin/menus/edit': viewMenuEdit, '/admin/settings': viewSettings,
};
function parseRoute() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = h.split('?');
  const q = {};
  new URLSearchParams(query).forEach((v, k) => { q[k] = v; });
  return { path: path || '/', q };
}

let lastPath = null;
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const { path, q } = parseRoute();
  const isAdmin = path.startsWith('/admin');
  if (isAdmin && !session.loggedIn) { location.replace(link('/login', { return: location.hash })); return; }
  const view = ROUTES[path];
  if (!view) { location.replace('#/'); return; }
  renderBanner(isAdmin);
  // 画面を開くときも、サーバーから読み込むように少し待つ
  await api(() => {});
  if (seq !== renderSeq) return;
  const out = view(q);
  if (out.redirect) { location.replace('#' + out.redirect); return; }
  $('#app').innerHTML = out.html;
  $('[data-logout]')?.addEventListener('click', () => { session.loggedIn = false; setFlash('ログアウトしました。'); go('/'); });
  if (path !== lastPath && !q.s) window.scrollTo(0, 0);
  lastPath = path;
  out.after?.();
}

initState(startPreset());
window.addEventListener('hashchange', render);
render();
