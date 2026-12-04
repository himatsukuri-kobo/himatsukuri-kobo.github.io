// 在庫・発注の管理ツール（静的デモ）の「にせのバックエンド」。
// 本物のアプリ（demos/inventory-manager, ASP.NET Core + SQLite）のサービスを JavaScript に移したもの。
// データはメモリの中だけ。読み直すと最初の状態（今日を基準にした直近30日のサンプル）に戻る。

export const SHOP = { name: 'カフェ こもれび', address: '〒000-0000 東京都架空区こもれび町1-2-3', phone: '03-0000-0000' };
export const NOTIFY = {
  emailTo: 'owner@example.com',
  baseUrl: 'https://himatsukuri-kobo.github.io/demos/inventory-manager/#',
};
export const USERS = {
  'admin@example.com': { email: 'admin@example.com', name: '森（店長）', isAdmin: true },
  'staff@example.com': { email: 'staff@example.com', name: '佐藤（スタッフ）', isAdmin: false },
};
export const DEMO_PASSWORD = 'Demo-2026!';
export const MAX_QTY = 100000;
export const TREND_DAYS = 14;
const SEED_DAYS = 30;

// ---------- 日付 ----------
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());
export const atTime = (day, h, m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
export const addMinutes = (d, n) => new Date(d.getTime() + n * 60000);
export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const parseDayKey = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const ymd = (d) => dayKey(d).replaceAll('-', '');
const ordinal = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- 在庫の計算・決まり（StockMath / AlertRule / OrderPlanner） ----------
export function signedDelta(type, qty) {
  if (type === 'Receive') return qty;
  if (type === 'Use' || type === 'Sale' || type === 'Waste') return -qty;
  throw new Error('棚卸調整は数えた数との差で記録します。');
}

export function suggestQuantity(stock, onOrder, target, lot) {
  if (lot <= 0) lot = 1;
  const need = target - stock - onOrder;
  if (need <= 0) return 0;
  return Math.ceil(need / lot) * lot;
}

export function roundUpToLot(q, lot) {
  if (q <= 0) return 0;
  if (lot <= 0) lot = 1;
  return Math.ceil(q / lot) * lot;
}

function decideAlert(isActive, stock, rp, hasOpen) {
  const below = isActive && stock < rp;
  if (below && !hasOpen) return 'Create';
  if (!below && hasOpen) return 'Resolve';
  return 'None';
}

export function dailyClosingStock(current, moves, today, days) {
  const byDay = new Map();
  for (const m of moves) { const k = dayKey(m.at); byDay.set(k, (byDay.get(k) || 0) + m.delta); }
  const result = new Array(days);
  let stock = current;
  const todayKey = dayKey(today);
  for (const [k, v] of byDay) if (k > todayKey) stock -= v;
  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today, i - (days - 1));
    result[i] = stock;
    stock -= byDay.get(dayKey(day)) || 0;
  }
  return result;
}

// ---------- サンプルデータ（SeedData.cs を移植） ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SUPPLIERS = [
  { name: 'まめのき珈琲ロースター', contactName: '営業部 木村', phone: '03-0000-1101', fax: '', email: 'order@mamenoki.example.com', webUrl: 'https://mamenoki.example.com/order', orderMethod: 'Web', leadTimeDays: 3, note: '焙煎日に合わせて発送。15時までの注文は翌々日に焙煎' },
  { name: 'みどり乳業 販売店', contactName: '配送係 中村', phone: '03-0000-2202', fax: '03-0000-2203', email: '', webUrl: '', orderMethod: 'Fax', leadTimeDays: 1, note: 'FAX は前日17時まで。日曜は配送なし' },
  { name: 'さくら食品卸', contactName: '担当 山本', phone: '03-0000-3303', fax: '', email: 'juchu@sakura-foods.example.com', webUrl: '', orderMethod: 'Email', leadTimeDays: 2, note: '' },
  { name: 'ひかり包材', contactName: 'カスタマー窓口', phone: '03-0000-4404', fax: '', email: '', webUrl: 'https://hikari-hozai.example.com', orderMethod: 'Web', leadTimeDays: 4, note: '5,000円以上で送料無料' },
];

// [名前, カテゴリ, 単位, 仕入先, 発注点, 適正在庫, ロット, 単価, 1日の使用量, {sold, perishable, hold}]
const ITEMS = [
  ['ブレンド豆「こもれび」', 'コーヒー豆・茶葉', '袋(1kg)', 1, 4, 10, 2, 3200, 0.9, { hold: true }],
  ['深煎りマンデリン', 'コーヒー豆・茶葉', '袋(500g)', 1, 3, 8, 2, 2600, 0.5],
  ['エチオピア イルガチェフェ', 'コーヒー豆・茶葉', '袋(500g)', 1, 2, 6, 1, 2900, 0.3],
  ['デカフェ コロンビア', 'コーヒー豆・茶葉', '袋(500g)', 1, 2, 4, 1, 2800, 0.15, { hold: true }],
  ['水出しコーヒーパック', 'コーヒー豆・茶葉', '箱(20袋)', 1, 3, 8, 2, 1800, 0.35],
  ['アールグレイ茶葉', 'コーヒー豆・茶葉', '袋(250g)', 1, 2, 5, 1, 1500, 0.2],
  ['ほうじ茶', 'コーヒー豆・茶葉', '袋(200g)', 1, 2, 5, 1, 900, 0.2],
  ['ルイボスティー', 'コーヒー豆・茶葉', '箱(50袋)', 1, 1, 3, 1, 1400, 0.1],
  ['牛乳 1L', '乳製品・卵', '本', 2, 12, 30, 6, 230, 6, { perishable: true }],
  ['生クリーム 35%', '乳製品・卵', '本(200ml)', 2, 6, 16, 4, 420, 2, { perishable: true }],
  ['オーツミルク', '乳製品・卵', '本(1L)', 2, 4, 12, 6, 380, 1.2, { hold: true }],
  ['無塩バター', '乳製品・卵', '個(450g)', 2, 3, 8, 2, 1150, 0.6],
  ['クリームチーズ', '乳製品・卵', '個(1kg)', 2, 2, 5, 1, 1980, 0.3],
  ['卵 Mサイズ', '乳製品・卵', 'パック(10個)', 2, 6, 15, 5, 320, 2, { perishable: true }],
  ['強力粉', '製菓・食材', '袋(2.5kg)', 3, 2, 6, 2, 1100, 0.35],
  ['薄力粉', '製菓・食材', '袋(1kg)', 3, 3, 8, 2, 420, 0.6, { hold: true }],
  ['グラニュー糖', '製菓・食材', '袋(1kg)', 3, 3, 8, 2, 380, 0.5],
  ['きび砂糖', '製菓・食材', '袋(1kg)', 3, 2, 5, 1, 450, 0.25],
  ['製菓用チョコレート', '製菓・食材', '袋(1kg)', 3, 2, 5, 1, 2400, 0.3, { hold: true }],
  ['バニラビーンズ', '製菓・食材', '本', 3, 4, 10, 5, 350, 0.4],
  ['ガムシロップ', '製菓・食材', '本(1L)', 3, 2, 6, 2, 600, 0.35],
  ['メープルシロップ', '製菓・食材', '本(500g)', 3, 2, 5, 1, 1600, 0.2],
  ['冷凍ブルーベリー', '製菓・食材', '袋(500g)', 3, 3, 8, 2, 780, 0.5],
  ['天然酵母の食パン', '製菓・食材', '斤', 3, 4, 10, 2, 380, 2.5, { perishable: true }],
  ['オーツ麦（グラノーラ用）', '製菓・食材', '袋(1kg)', 3, 2, 5, 1, 680, 0.3],
  ['テイクアウトカップ 12oz', '消耗品', '束(50個)', 4, 4, 10, 2, 1250, 0.7, { hold: true }],
  ['カップ用フタ 12oz', '消耗品', '束(50個)', 4, 4, 10, 2, 800, 0.7],
  ['紙ストロー', '消耗品', '箱(250本)', 4, 2, 5, 1, 1300, 0.2],
  ['紙ナプキン', '消耗品', '束(100枚)', 4, 6, 16, 4, 180, 1.5],
  ['テイクアウト用紙袋', '消耗品', '束(50枚)', 4, 3, 8, 2, 950, 0.3],
  ['コーヒーフィルター', '消耗品', '箱(100枚)', 4, 2, 6, 2, 520, 0.3],
  ['ドリップバッグ 5個入り', '物販', '個', 1, 6, 15, 5, 600, 0.8, { sold: true }],
  ['オリジナルマグカップ', '物販', '個', 4, 2, 6, 2, 1200, 0.15, { sold: true }],
];

const ACTORS = ['森（店長）', '佐藤（スタッフ）', '高橋（スタッフ）'];

let db;

function nextId(kind) { db.seq[kind] = (db.seq[kind] || 0) + 1; return db.seq[kind]; }

export function resetDb(now = new Date()) {
  db = { suppliers: [], products: [], movements: [], alerts: [], orders: [], notifications: [], seq: {} };
  const rng = mulberry32(20261203);
  const next = (a, b) => (b === undefined ? Math.floor(rng() * a) : a + Math.floor(rng() * (b - a)));
  const today = startOfDay(now);
  const start = addDays(today, -SEED_DAYS);

  SUPPLIERS.forEach((s, i) => db.suppliers.push({ id: nextId('supplier'), sortOrder: i + 1, ...s }));
  const items = ITEMS.map(([name, category, unit, sup, rp, target, lot, price, daily, f = {}]) => ({ name, category, unit, sup, rp, target, lot, price, daily, sold: !!f.sold, perishable: !!f.perishable, hold: !!f.hold }));
  items.forEach((it, i) => db.products.push({
    id: nextId('product'), name: it.name, category: it.category, unit: it.unit, supplierId: db.suppliers[it.sup - 1].id,
    reorderPoint: it.rp, targetStock: it.target, orderLot: it.lot, unitPrice: it.price, isActive: true, stock: 0, sortOrder: i + 1,
  }));
  const products = db.products;
  const openAlert = new Map();
  const pending = []; // { arrive: dayKey, line, order }

  const add = (p, type, delta, at, actor, note) => {
    p.stock += delta;
    const m = { id: nextId('movement'), productId: p.id, type, delta, stockAfter: p.stock, at: new Date(at), actor, note: note || null, purchaseOrderId: null };
    db.movements.push(m);
    const open = openAlert.get(p.id);
    const act = decideAlert(true, p.stock, p.reorderPoint, !!open);
    if (act === 'Create') {
      const a = { id: nextId('alert'), productId: p.id, createdAt: new Date(at), stockAtAlert: p.stock, reorderPoint: p.reorderPoint, resolvedAt: null };
      db.alerts.push(a); openAlert.set(p.id, a);
    } else if (act === 'Resolve') {
      open.resolvedAt = new Date(at); openAlert.delete(p.id);
    }
    return m;
  };

  // 30日前: 開始時の棚卸
  const openingAt = atTime(start, 8, 30);
  for (const p of products) {
    const opening = Math.max(p.reorderPoint + 1, Math.round(p.targetStock * (0.6 + rng() * 0.3)));
    add(p, 'Adjust', opening, openingAt, ACTORS[0], '開始時の棚卸');
  }

  const orderSeq = new Map();
  const remaining = (l) => Math.max(0, l.quantity - l.receivedQuantity);
  for (let day = addDays(start, 1); day <= today; day = addDays(day, 1)) {
    const isToday = dayKey(day) === dayKey(today);
    const events = [];

    // 午前: 届く予定の入荷
    for (const arrival of pending.filter((x) => x.arrive === dayKey(day))) {
      const at = addMinutes(atTime(day, 10, 0), next(0, 40));
      const actor = ACTORS[next(ACTORS.length)];
      events.push({ at, apply: () => {
        pending.splice(pending.indexOf(arrival), 1);
        const p = products.find((x) => x.id === arrival.line.productId);
        const m = add(p, 'Receive', arrival.line.quantity, at, actor, `${arrival.order.number} の入荷`);
        m.purchaseOrderId = arrival.order.id;
        arrival.line.receivedQuantity = arrival.line.quantity;
        if (arrival.order.lines.every((l) => l.receivedQuantity >= l.quantity)) {
          arrival.order.status = 'Received';
          arrival.order.receivedAt = at;
        }
      } });
    }

    // 営業中: 使用・販売
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    products.forEach((p, idx) => {
      const item = items[idx];
      const rate = item.daily * (weekend ? 1.4 : 1.0);
      let qty = Math.floor(rate) + (rng() < rate - Math.floor(rate) ? 1 : 0);
      while (qty > 0) {
        const chunk = Math.min(qty, 1 + next(0, Math.max(1, Math.ceil(rate / 2))));
        qty -= chunk;
        const at = addMinutes(atTime(day, 9, 0), next(0, 9 * 60));
        const actor = ACTORS[1 + next(2)];
        const type = item.sold ? 'Sale' : 'Use';
        events.push({ at, apply: () => { if (p.stock - chunk >= 0) add(p, type, -chunk, at, actor); } });
      }
      if (item.perishable && rng() < 0.12) {
        const at = atTime(day, 19, 30);
        events.push({ at, apply: () => { if (p.stock > 1) add(p, 'Waste', -1, at, ACTORS[0], '賞味期限切れ'); } });
      }
    });

    // 15日前: 月なかの棚卸
    if (dayKey(day) === dayKey(addDays(today, -15))) {
      const at = atTime(day, 20, 0);
      products.forEach((p, i) => {
        if (i % 7 === 3) events.push({ at, apply: () => add(p, 'Adjust', p.stock > 1 ? -1 : 1, at, ACTORS[0], '棚卸（数え直し）') });
      });
    }

    events.filter((e) => !isToday || e.at <= now).sort((a, b) => a.at - b.at).forEach((e) => e.apply());
    if (isToday) break;

    // 閉店後: 発注（仕入先ごとに1枚）
    const daysLeft = Math.round((today - startOfDay(day)) / 86400000);
    const onOrderOf = (pid) => pending.filter((pe) => pe.line.productId === pid).reduce((s, pe) => s + remaining(pe.line), 0);
    const bySupplier = new Map();
    products.forEach((p, idx) => {
      if (!(p.stock + onOrderOf(p.id) < p.reorderPoint)) return;
      if (items[idx].hold && daysLeft <= 6) return;
      if (!bySupplier.has(p.supplierId)) bySupplier.set(p.supplierId, []);
      bySupplier.get(p.supplierId).push(p);
    });
    for (const [supplierId, ps] of bySupplier) {
      const sup = db.suppliers.find((s) => s.id === supplierId);
      const seq = (orderSeq.get(dayKey(day)) || 0) + 1;
      orderSeq.set(dayKey(day), seq);
      const at = addMinutes(atTime(day, 18, 30), next(0, 30));
      const order = {
        id: 0, number: `PO-${ymd(day)}-${String(seq).padStart(2, '0')}`, supplierId, status: 'Ordered', orderedAt: at,
        expectedOn: startOfDay(addDays(day, Math.max(1, sup.leadTimeDays))), receivedAt: null, orderedBy: ACTORS[0], note: null, lines: [],
      };
      for (const p of ps) {
        const q = suggestQuantity(p.stock, onOrderOf(p.id), p.targetStock, p.orderLot);
        if (q <= 0) continue;
        const line = { id: nextId('line'), productId: p.id, quantity: q, receivedQuantity: 0, unitPrice: p.unitPrice };
        order.lines.push(line);
        pending.push({ arrive: dayKey(order.expectedOn), line, order });
      }
      if (order.lines.length > 0) { order.id = nextId('order'); db.orders.push(order); }
    }
  }

  // 「発注し忘れ」の品目は、今朝の仕込みでまとめて使った想定で発注点を下回らせる
  const morning = atTime(today, 8, 45);
  const prepAt = now > morning ? morning : addMinutes(now, -5);
  products.forEach((p, idx) => {
    const item = items[idx];
    if (item.hold && p.stock >= p.reorderPoint) {
      add(p, item.sold ? 'Sale' : 'Use', -(p.stock - (p.reorderPoint - 1)), prepAt, ACTORS[1], '仕込みでまとめて使用');
    }
  });

  // 直近7日に出たアラートだけ、通知の記録を作る
  const recent = addDays(today, -7);
  db.alerts.filter((a) => a.createdAt >= recent).sort((a, b) => a.createdAt - b.createdAt).forEach(notifyAlert);
  // 前の日までのお知らせは既読に
  for (const n of db.notifications) if (n.createdAt < today) n.isRead = true;
}

// ---------- 入出庫（InventoryService） ----------
const product = (id) => db.products.find((p) => p.id === id);
const supplier = (id) => db.suppliers.find((s) => s.id === id);
const lineRemaining = (l) => Math.max(0, l.quantity - l.receivedQuantity);

export function onOrderByProduct() {
  const map = new Map();
  for (const o of db.orders) {
    if (o.status !== 'Ordered') continue;
    for (const l of o.lines) if (l.receivedQuantity < l.quantity) map.set(l.productId, (map.get(l.productId) || 0) + lineRemaining(l));
  }
  return map;
}

function evaluateAlert(p, now) {
  const open = db.alerts.find((a) => a.productId === p.id && !a.resolvedAt);
  const act = decideAlert(p.isActive, p.stock, p.reorderPoint, !!open);
  if (act === 'Create') {
    const a = { id: nextId('alert'), productId: p.id, createdAt: now, stockAtAlert: p.stock, reorderPoint: p.reorderPoint, resolvedAt: null };
    db.alerts.push(a);
    return a;
  }
  if (act === 'Resolve') open.resolvedAt = now;
  return null;
}

function allocateReceipt(productId, qty, preferredOrderId, now) {
  const lines = [];
  for (const o of db.orders) {
    if (o.status !== 'Ordered') continue;
    for (const l of o.lines) if (l.productId === productId && l.receivedQuantity < l.quantity) lines.push({ l, o });
  }
  lines.sort((a, b) => ((a.o.id === preferredOrderId ? 0 : 1) - (b.o.id === preferredOrderId ? 0 : 1)) || (a.o.orderedAt - b.o.orderedAt) || (a.l.id - b.l.id));
  let first = null;
  let rest = qty;
  for (const { l, o } of lines) {
    if (rest <= 0) break;
    const take = Math.min(rest, lineRemaining(l));
    l.receivedQuantity += take;
    rest -= take;
    first ??= o.id;
    if (o.lines.every((x) => x.receivedQuantity >= x.quantity)) { o.status = 'Received'; o.receivedAt = now; }
  }
  return first ?? preferredOrderId ?? null;
}

function execute(productId, type, qty, counted, actor, note, poId) {
  const now = new Date();
  const p = product(productId);
  if (!p) return { ok: false, error: '商品が見つかりません。' };
  if (!p.isActive) return { ok: false, error: `「${p.name}」は使っていない（無効の）商品です。` };
  let delta;
  if (type === 'Adjust') {
    delta = counted - p.stock;
    if (delta === 0) return { ok: true, movement: null, stockAfter: p.stock };
    p.stock = counted;
  } else {
    delta = signedDelta(type, qty);
    // 「在庫が足りるときだけ」減らす
    if (p.stock + delta < 0) {
      return { ok: false, error: `在庫が足りません。「${p.name}」のいまの在庫は ${p.stock} ${p.unit} です。数え直したときは「棚卸」で合わせてください。` };
    }
    p.stock += delta;
  }
  const m = { id: nextId('movement'), productId, type, delta, stockAfter: p.stock, at: now, actor: actor.name, note: note && note.trim() ? note.trim() : null, purchaseOrderId: poId ?? null };
  db.movements.push(m);
  if (type === 'Receive') m.purchaseOrderId = allocateReceipt(productId, qty, poId ?? null, now);
  const created = evaluateAlert(p, now);
  if (created) notifyAlert(created);
  return { ok: true, movement: m, stockAfter: p.stock, alertCreated: created };
}

function recordSync({ productId, type, quantity, note, purchaseOrderId }, actor) {
  if (type === 'Adjust') return { ok: false, error: '棚卸調整は「棚卸」の画面から、数えた数を入れて記録します。' };
  if (!Number.isInteger(quantity) || quantity <= 0) return { ok: false, error: '数量は1以上で入れてください。' };
  if (quantity > MAX_QTY) return { ok: false, error: '数量が大きすぎます。入れ間違いがないか確かめてください。' };
  if (note && note.length > 200) return { ok: false, error: 'メモは200文字以内で入れてください。' };
  return execute(productId, type, quantity, null, actor, note, purchaseOrderId);
}

function adjustToCount(productId, counted, actor, note) {
  if (!actor.isAdmin) return { ok: false, error: '棚卸調整は管理者だけができます。' };
  if (!Number.isInteger(counted) || counted < 0) return { ok: false, error: '数えた数は0以上で入れてください。' };
  if (counted > MAX_QTY) return { ok: false, error: '数えた数が大きすぎます。' };
  return execute(productId, 'Adjust', null, counted, actor, note, null);
}

// ---------- 通知（NotificationDispatcher / Notifiers） ----------
function notifyAlert(alert) {
  const p = product(alert.productId);
  const sup = supplier(p.supplierId);
  const onOrder = onOrderByProduct().get(p.id) || 0;
  const msg = {
    alertId: alert.id, productId: p.id, productName: p.name, unit: p.unit, stock: alert.stockAtAlert, reorderPoint: alert.reorderPoint,
    suggested: suggestQuantity(alert.stockAtAlert, onOrder, p.targetStock, p.orderLot), supplierName: sup?.name ?? '', createdAt: alert.createdAt,
  };
  const title = `【要発注】${msg.productName}（残り ${msg.stock} ${msg.unit}）`;
  const text = (base) => `${msg.productName} の在庫が発注点を下回りました。\n・いまの在庫: ${msg.stock} ${msg.unit}（発注点 ${msg.reorderPoint} ${msg.unit}）\n・発注の目安: ${msg.suggested} ${msg.unit}（仕入先: ${msg.supplierName}）\n発注リスト: ${base.replace(/\/$/, '')}/orders/plan`;
  const planUrl = NOTIFY.baseUrl + '/orders/plan';
  const slack = {
    text: title,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: `:warning: 要発注: ${msg.productName}` } },
      { type: 'section', fields: [
        { type: 'mrkdwn', text: `*いまの在庫*\n${msg.stock} ${msg.unit}` },
        { type: 'mrkdwn', text: `*発注点*\n${msg.reorderPoint} ${msg.unit}` },
        { type: 'mrkdwn', text: `*発注の目安*\n${msg.suggested} ${msg.unit}` },
        { type: 'mrkdwn', text: `*仕入先*\n${msg.supplierName}` },
      ] },
      { type: 'section', text: { type: 'mrkdwn', text: `<${planUrl}|発注リストを開く>` } },
    ],
  };
  const chatworkBody = `[info][title]${title}[/title]${text(NOTIFY.baseUrl).trimEnd()}[/info]`;
  const base = { createdAt: new Date(msg.createdAt), alertId: msg.alertId, productId: msg.productId, error: null, isRead: false };
  const list = [
    { channel: 'InApp', status: 'Shown', title, body: text(NOTIFY.baseUrl), recipient: '画面', payload: null },
    { channel: 'Email', status: 'Outbox', title: `[${SHOP.name}] ${title}`, body: text(NOTIFY.baseUrl) + `\n\n――\n${SHOP.name} 在庫管理（自動送信）`, recipient: NOTIFY.emailTo, payload: null },
    { channel: 'Slack', status: 'Mock', title, body: text(''), recipient: 'Slack（Incoming Webhook）', payload: JSON.stringify(slack, null, 2) },
    { channel: 'Chatwork', status: 'Mock', title, body: text(''), recipient: 'Chatwork（ルーム未設定）', payload: 'body=' + encodeURIComponent(chatworkBody) },
  ];
  for (const n of list) db.notifications.push({ id: nextId('notification'), ...base, ...n });
}

// ---------- 読み取り用のまとめ ----------
const clone = (v) => structuredClone(v);
const withProduct = (m) => ({ ...m, product: product(m.productId) });
const byTimeDesc = (a, b) => (b.at - a.at) || (b.id - a.id);

function stockRows(includeInactive) {
  const onOrder = onOrderByProduct();
  return db.products
    .filter((p) => includeInactive || p.isActive)
    .sort((a, b) => ordinal(a.category, b.category) || (a.sortOrder - b.sortOrder) || ordinal(a.name, b.name))
    .map((p) => {
      const oo = onOrder.get(p.id) || 0;
      const needs = p.isActive && p.stock < p.reorderPoint;
      return { product: { ...p, supplier: supplier(p.supplierId) }, onOrder: oo, needsOrder: needs, covered: needs && p.stock + oo >= p.reorderPoint, stockValue: p.stock * p.unitPrice };
    });
}

function trendsFor(products) {
  const today = startOfDay(new Date());
  const first = addDays(today, -(TREND_DAYS - 1));
  const onOrder = onOrderByProduct();
  return products.map((p) => ({
    product: { ...p, supplier: supplier(p.supplierId) },
    onOrder: onOrder.get(p.id) || 0,
    firstDay: first,
    daily: dailyClosingStock(p.stock, db.movements.filter((m) => m.productId === p.id && m.at >= first), today, TREND_DAYS),
  }));
}

function planGroups() {
  const onOrder = onOrderByProduct();
  const sugg = [];
  for (const p of db.products) {
    if (!p.isActive) continue;
    const oo = onOrder.get(p.id) || 0;
    if (!(p.stock + oo < p.reorderPoint)) continue;
    const q = suggestQuantity(p.stock, oo, p.targetStock, p.orderLot);
    if (q > 0) sugg.push({ item: { ...p, onOrder: oo, supplier: supplier(p.supplierId) }, quantity: q });
  }
  const groups = new Map();
  for (const s of sugg) {
    if (!groups.has(s.item.supplierId)) groups.set(s.item.supplierId, []);
    groups.get(s.item.supplierId).push(s);
  }
  return [...groups.entries()]
    .map(([sid, lines]) => ({ supplier: supplier(sid), lines: lines.sort((a, b) => ordinal(a.item.category, b.item.category) || ordinal(a.item.name, b.item.name)) }))
    .sort((a, b) => (a.supplier.sortOrder - b.supplier.sortOrder) || ordinal(a.supplier.name, b.supplier.name));
}

function orderView(o) {
  return {
    ...o, supplier: supplier(o.supplierId),
    lines: o.lines.map((l) => ({ ...l, remaining: lineRemaining(l), product: product(l.productId) })),
    total: o.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0),
  };
}

// ---------- 変更の知らせ（画面の即時更新） ----------
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const publish = (kind) => listeners.forEach((fn) => fn(kind));

// ---------- 非同期 API（サーバーとやりとりしているふり） ----------
const latency = () => new Promise((r) => setTimeout(r, 150 + Math.random() * 250));
async function call(fn, change) {
  await latency();
  const result = clone(fn());
  if (change) publish(change);
  return result;
}
const deny = (msg) => ({ ok: false, error: msg });

export const api = {
  login: (email, password) => call(() => {
    const u = USERS[(email || '').trim().toLowerCase()];
    if (!email?.trim()) return deny('メールアドレスを入れてください。');
    if (!password) return deny('パスワードを入れてください。');
    if (!u || password !== DEMO_PASSWORD) return deny('メールアドレスかパスワードが違います。');
    return { ok: true, user: u };
  }),

  dashboard: () => call(() => {
    const today = startOfDay(new Date());
    const products = db.products.filter((p) => p.isActive);
    const onOrder = onOrderByProduct();
    const todays = db.movements.filter((m) => m.at >= today);
    const open = db.orders.filter((o) => o.status === 'Ordered');
    const below = products.filter((p) => p.stock < p.reorderPoint);
    const summary = {
      needsOrder: below.length,
      notOrdered: below.filter((p) => p.stock + (onOrder.get(p.id) || 0) < p.reorderPoint).length,
      todayReceive: todays.filter((m) => m.type === 'Receive').length,
      todayOut: todays.filter((m) => m.type === 'Use' || m.type === 'Sale').length,
      todayWaste: todays.filter((m) => m.type === 'Waste').length,
      stockValue: products.reduce((s, p) => s + p.stock * p.unitPrice, 0),
      openOrders: open.length,
      openAmount: open.reduce((s, o) => s + o.lines.reduce((t, l) => t + lineRemaining(l) * l.unitPrice, 0), 0),
      productCount: products.length,
    };
    const trendProducts = below.slice().sort((a, b) => (a.stock / Math.max(1, a.reorderPoint)) - (b.stock / Math.max(1, b.reorderPoint)) || ordinal(a.name, b.name)).slice(0, 12);
    return {
      summary,
      trends: trendsFor(trendProducts),
      today: todays.slice().sort(byTimeDesc).slice(0, 10).map(withProduct),
      alerts: db.alerts.filter((a) => !a.resolvedAt).sort((a, b) => b.createdAt - a.createdAt).map((a) => ({ ...a, product: product(a.productId) })),
    };
  }),

  stockList: (includeInactive = false) => call(() => ({
    rows: stockRows(includeInactive),
    categories: [...new Set(db.products.map((p) => p.category))].sort(ordinal),
  })),

  movementsPage: () => call(() => {
    const rows = stockRows(false);
    const today = startOfDay(new Date());
    return {
      rows,
      categories: [...new Set(rows.map((r) => r.product.category))],
      today: db.movements.filter((m) => m.at >= today).sort(byTimeDesc).slice(0, 15).map(withProduct),
    };
  }),

  record: (req, actor) => call(() => recordSync(req, actor), 'stock'),

  plan: () => call(() => ({ groups: planGroups() })),

  placeOrder: (supplierId, lines, actor) => call(() => {
    if (!actor.isAdmin) return deny('発注は管理者だけができます。');
    const wanted = lines.filter((l) => l.quantity > 0);
    if (wanted.length === 0) return deny('発注する商品がありません。発注数を1以上にしてください。');
    if (wanted.some((l) => l.quantity > MAX_QTY)) return deny('発注数が大きすぎます。');
    if (new Set(wanted.map((l) => l.productId)).size !== wanted.length) return deny('同じ商品が2行あります。');
    const sup = supplier(supplierId);
    if (!sup) return deny('仕入先が見つかりません。');
    for (const l of wanted) {
      const p = product(l.productId);
      if (!p) return deny('商品が見つかりません。');
      if (p.supplierId !== supplierId) return deny(`「${p.name}」は ${sup.name} の商品ではありません。`);
    }
    const now = new Date();
    const prefix = `PO-${ymd(now)}-`;
    const count = db.orders.filter((o) => o.number.startsWith(prefix)).length;
    const order = {
      id: nextId('order'), number: prefix + String(count + 1).padStart(2, '0'), supplierId, status: 'Ordered', orderedAt: now,
      expectedOn: startOfDay(addDays(now, sup.leadTimeDays)), receivedAt: null, orderedBy: actor.name, note: null,
      lines: wanted.map((l) => ({ id: nextId('line'), productId: l.productId, quantity: l.quantity, receivedQuantity: 0, unitPrice: product(l.productId).unitPrice })),
    };
    db.orders.push(order);
    return { ok: true, order: orderView(order) };
  }, 'order'),

  orders: () => call(() => db.orders.slice()
    .sort((a, b) => ((a.status === 'Ordered' ? 0 : 1) - (b.status === 'Ordered' ? 0 : 1)) || (b.orderedAt - a.orderedAt))
    .map(orderView)),

  order: (id) => call(() => { const o = db.orders.find((x) => x.id === id); return o ? orderView(o) : null; }),

  receive: (orderId, received, actor) => call(() => {
    const o = db.orders.find((x) => x.id === orderId);
    if (!o) return deny('発注書が見つかりません。');
    if (o.status !== 'Ordered') return deny('この発注書は、もう閉じています。');
    const errors = [];
    let any = false;
    for (const l of o.lines.filter((x) => lineRemaining(x) > 0)) {
      const q = received ? (received[l.id] ?? 0) : lineRemaining(l);
      if (q <= 0) continue;
      any = true;
      const r = recordSync({ productId: l.productId, type: 'Receive', quantity: q, note: `${o.number} の入荷`, purchaseOrderId: o.id }, actor);
      if (!r.ok) errors.push(r.error);
    }
    if (!any && errors.length === 0) errors.push('今回届いた数を1以上にしてください。');
    return { ok: errors.length === 0, error: errors.join('\n'), order: orderView(o) };
  }, 'order'),

  cancelOrder: (orderId, actor) => call(() => {
    if (!actor.isAdmin) return deny('取り消しは管理者だけができます。');
    const o = db.orders.find((x) => x.id === orderId);
    if (!o) return deny('発注書が見つかりません。');
    if (o.status !== 'Ordered') return deny('この発注書は、もう閉じています。');
    o.status = 'Cancelled';
    return { ok: true };
  }, 'order'),

  stocktake: () => call(() => db.products.filter((p) => p.isActive)
    .sort((a, b) => ordinal(a.category, b.category) || (a.sortOrder - b.sortOrder) || ordinal(a.name, b.name))
    .map((p) => ({ productId: p.id, name: p.name, category: p.category, unit: p.unit, unitPrice: p.unitPrice, systemStock: p.stock }))),

  applyStocktake: (rows, actor) => call(() => {
    if (!actor.isAdmin) return { adjusted: 0, unchanged: 0, amount: 0, errors: ['棚卸は管理者だけができます。'] };
    let adjusted = 0, unchanged = 0, amount = 0;
    const errors = [];
    for (const row of rows) {
      const r = adjustToCount(row.productId, row.counted, actor, '棚卸');
      if (!r.ok) errors.push(`${row.name}: ${r.error}`);
      else if (!r.movement) unchanged++;
      else { adjusted++; amount += r.movement.delta * row.unitPrice; }
    }
    return { adjusted, unchanged, amount, errors };
  }, 'stock'),

  history: (from, to, productId) => call(() => {
    const f = startOfDay(from);
    const t = addDays(startOfDay(to), 1);
    return db.movements.filter((m) => m.at >= f && m.at < t && (!productId || m.productId === productId))
      .sort(byTimeDesc).slice(0, 300).map(withProduct);
  }),

  products: () => call(() => stockRows(true).map((r) => r.product)),

  unreadCount: () => call(() => db.notifications.filter((n) => n.channel === 'InApp' && !n.isRead).length),

  notifications: (channel) => call(() => {
    const counts = {};
    for (const n of db.notifications) counts[n.channel] = (counts[n.channel] || 0) + 1;
    return { items: db.notifications.filter((n) => n.channel === channel).sort((a, b) => b.id - a.id).slice(0, 50), counts };
  }),

  markAllRead: () => call(() => { for (const n of db.notifications) if (n.channel === 'InApp') n.isRead = true; return true; }, 'notified'),

  suppliers: () => call(() => db.suppliers.slice()
    .sort((a, b) => (a.sortOrder - b.sortOrder) || ordinal(a.name, b.name))
    .map((s) => ({ ...s, activeCount: db.products.filter((p) => p.supplierId === s.id && p.isActive).length }))),

  saveSupplier: (input, actor) => call(() => {
    if (!actor.isAdmin) return deny('仕入先の登録は管理者だけができます。');
    const name = (input.name || '').trim();
    if (!name) return deny('仕入先の名前を入れてください。');
    if (name.length > 60) return deny('仕入先の名前は60文字以内で入れてください。');
    const lead = Number(input.leadTimeDays);
    if (!Number.isInteger(lead) || lead < 0 || lead > 60) return deny('リードタイムは0〜60日で入れてください。');
    let s = input.id ? supplier(input.id) : null;
    if (!s) { s = { id: nextId('supplier'), sortOrder: db.suppliers.length + 1 }; db.suppliers.push(s); }
    Object.assign(s, {
      name, contactName: (input.contactName || '').trim(), phone: (input.phone || '').trim(), fax: (input.fax || '').trim(),
      email: (input.email || '').trim(), webUrl: (input.webUrl || '').trim(), orderMethod: input.orderMethod, leadTimeDays: lead, note: (input.note || '').trim(),
    });
    return { ok: true };
  }, 'master'),

  productPage: (id) => call(() => {
    const categories = [...new Set(db.products.map((p) => p.category))].sort(ordinal);
    const suppliers = db.suppliers.slice().sort((a, b) => a.sortOrder - b.sortOrder);
    if (!id) return { product: null, categories, suppliers };
    const p = product(id);
    if (!p) return { notFound: true, categories, suppliers };
    const from = addDays(startOfDay(new Date()), -30);
    return {
      product: { ...p }, categories, suppliers,
      trend: trendsFor([p])[0],
      recent: db.movements.filter((m) => m.productId === id && m.at >= from).sort(byTimeDesc).slice(0, 8).map(withProduct),
    };
  }),

  saveProduct: (input, actor) => call(() => {
    if (!actor.isAdmin) return deny('商品の登録は管理者だけができます。');
    const name = (input.name || '').trim();
    if (!name) return deny('商品名を入れてください。');
    if (!(input.category || '').trim()) return deny('カテゴリを入れてください。');
    if (!(input.unit || '').trim()) return deny('単位を入れてください。');
    const nums = ['reorderPoint', 'targetStock', 'orderLot', 'unitPrice'].map((k) => Number(input[k]));
    if (nums.some((n) => !Number.isInteger(n))) return deny('数は整数で入れてください。');
    const [rp, target, lot, price] = nums;
    if (rp < 0) return deny('発注点は0以上で入れてください。');
    if (target < 1) return deny('適正在庫は1以上で入れてください。');
    if (lot < 1) return deny('発注単位は1以上で入れてください。');
    if (price < 0) return deny('単価は0以上で入れてください。');
    if (target < rp) return deny('適正在庫は、発注点と同じかそれより多くしてください。');
    if (db.products.some((p) => p.name === name && p.id !== input.id)) return deny('同じ名前の商品があります。');
    if (!supplier(Number(input.supplierId))) return deny('仕入先を選んでください。');
    let p = input.id ? product(input.id) : null;
    if (!p) { p = { id: nextId('product'), stock: 0, sortOrder: db.products.length + 1 }; db.products.push(p); }
    Object.assign(p, { name, category: input.category.trim(), unit: input.unit.trim(), supplierId: Number(input.supplierId), reorderPoint: rp, targetStock: target, orderLot: lot, unitPrice: price, isActive: !!input.isActive });
    const created = evaluateAlert(p, new Date());
    if (created) notifyAlert(created);
    return { ok: true, id: p.id };
  }, 'master'),
};

resetDb();
