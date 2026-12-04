// LINE風のお試し画面（デモ）。
// 元のアプリではサーバー（/api/try/*）が本物の Webhook と同じ処理で返信を作る。
// このデモでは同じ処理（engine.js）をブラウザの中で動かし、LINE には何も送らない。
import * as E from "./engine.js";
import { PRESETS, RICH_MENU, RESERVATIONS_CSV, RESERVATIONS_JSON } from "./data.js";

const PRESET_IDS = ["salon", "seitai"];
const SAMPLE_BASE_DAY = "2026-12-10"; // サンプル予約の「明日」にあたる日
const DAY_MS = 24 * 60 * 60 * 1000;

const TRY_WORDS = {
  salon: ["ｸﾚｼﾞｯﾄｶｰﾄﾞ使えますか", "ちゅうしゃじょうってある？", "電車で行きます", "少し遅れそうです", "子どもを連れて行ってもいいですか"],
  seitai: ["保険は使えますか", "うけつけじかんは？", "クルマで行けますか", "ＰａｙＰａｙ使える？", "子どもを連れて行ってもいいですか"],
};

// ================================================================ 偽のバックエンド（メモリの中だけ）

const contexts = {};
for (const id of PRESET_IDS) {
  const p = PRESETS[id];
  contexts[id] = { shop: p.shop, faq: E.parseFaq(p.faq, `config/${id}/faq.yaml`) };
}

/** お試しの会話の日: 今日（日本時間）から見て、14:00 に営業している最初の日 */
function talkDayFor(shop) {
  let ymd = E.jst(new Date()).ymd;
  for (let i = 0; i < 21; i++) {
    if (E.isOpenAt(shop, new Date(`${ymd}T14:00:00+09:00`))) return ymd;
    ymd = E.nextDay(ymd);
  }
  return ymd;
}
/** 会話の日のあとで、最初の定休日 */
function closedDayAfter(shop, ymd) {
  for (let i = 1; i < 21; i++) {
    const d = E.nextDay(ymd, i);
    const at = new Date(`${d}T12:00:00+09:00`);
    if (!shop.hours[E.jst(at).dow]) return d;
  }
  return E.nextDay(ymd);
}

function richMenuFor(shop) {
  const text = JSON.stringify(RICH_MENU).replaceAll("{{bookingUrl}}", shop.bookingUrl).replaceAll("{{tel}}", E.telUri(shop.phone));
  return JSON.parse(text);
}

function seedReservations(id, talkDay) {
  const list =
    id === "salon"
      ? E.parseReservationList(RESERVATIONS_JSON, "data/reservations.sample.json")
      : E.reservationsFromCsv(RESERVATIONS_CSV, "data/reservations.sample.csv");
  // サンプルの日付を「会話の日の翌日」に合わせてずらす（いつ開いても明日の予約に見えるように）
  const offset = Math.round((Date.parse(`${E.nextDay(talkDay)}T00:00:00Z`) - Date.parse(`${SAMPLE_BASE_DAY}T00:00:00Z`)) / DAY_MS);
  return list.map((r) => ({ ...r, startAt: E.jstIso(new Date(new Date(r.startAt).getTime() + offset * DAY_MS)) }));
}

let db;
function resetDb() {
  db = { presets: {}, outbox: [], eventSeq: 0 };
  for (const id of PRESET_IDS) {
    const shop = contexts[id].shop;
    const talkDay = talkDayFor(shop);
    const holiday = closedDayAfter(shop, talkDay);
    db.presets[id] = {
      talkDay,
      times: {
        open: `${talkDay}T14:00:00+09:00`,
        closed: `${talkDay}T21:30:00+09:00`,
        holiday: `${holiday}T12:00:00+09:00`,
      },
      reservations: seedReservations(id, talkDay),
      sent: new Map(), // 送信済みの記録（reminderKey → SentRecord）
    };
  }
}
resetDb();

const wait = () => new Promise((r) => setTimeout(r, 150 + Math.random() * 250));

function recordOutbox(entry) {
  db.outbox.unshift({ no: db.outbox.length + 1, ...entry });
  renderLog();
}

/** Webhook と同じ処理に通す（元のアプリの simulate と同じ） */
function simulate(preset, event, at) {
  const ctx = contexts[preset];
  const webhookEvent = {
    ...event,
    timestamp: at.getTime(),
    replyToken: `try-reply-token-${++db.eventSeq}`,
    source: { type: "user", userId: "Utry" },
    mode: "active",
    webhookEventId: `01TRY${String(db.eventSeq).padStart(8, "0")}`,
  };
  const reply = E.buildReply(webhookEvent, ctx, at);
  recordOutbox({ kind: "reply", at: at.toISOString(), replyToken: webhookEvent.replyToken, messages: reply.messages, preset });
  return { webhookEvent, reply };
}

const api = {
  async config(preset) {
    await wait();
    const ctx = contexts[preset];
    const p = db.presets[preset];
    const rm = richMenuFor(ctx.shop);
    return {
      preset,
      presets: PRESET_IDS.map((id) => ({ id, name: contexts[id].shop.name, kind: contexts[id].shop.kind })),
      shop: ctx.shop,
      richMenu: { chatBarText: rm.chatBarText, areas: rm.areas.map((a) => a.action) },
      times: p.times,
      talkDay: p.talkDay,
    };
  },
  async message(preset, text, time) {
    await wait();
    text = String(text ?? "").slice(0, 500);
    if (!text.trim()) throw new Error("text が空です");
    const at = new Date(db.presets[preset].times[time]);
    return { at, ...simulate(preset, { type: "message", message: { type: "text", id: "try", text } }, at) };
  },
  async follow(preset, time) {
    await wait();
    const at = new Date(db.presets[preset].times[time]);
    return { at, ...simulate(preset, { type: "follow" }, at) };
  },
  async sticker(preset, time) {
    await wait();
    const at = new Date(db.presets[preset].times[time]);
    const message = { type: "sticker", id: "try", packageId: "demo", stickerId: "1" };
    return { at, ...simulate(preset, { type: "message", message }, at) };
  },
  /** 前日リマインド（元のアプリの npm run remind と同じ: 選ぶ → カードを作る → push → 送信済みに記録） */
  async remind(preset) {
    await wait();
    const p = db.presets[preset];
    const ctx = contexts[preset];
    const date = E.nextDay(p.talkDay);
    const at = new Date(`${p.talkDay}T18:00:00+09:00`); // 前日の 18:00 に動く想定
    const { targets, skipped } = E.selectReminders(p.reservations, date, (k) => p.sent.has(k));
    const sent = [];
    for (const r of targets) {
      const key = E.reminderKey(r);
      const message = E.buildReminderMessage(r, ctx.shop);
      const retryKey = await E.retryKeyFor(key);
      recordOutbox({ kind: "push", at: at.toISOString(), to: r.lineUserId, retryKey, messages: [message], preset, reservationId: r.id });
      p.sent.set(key, { sentAt: at.toISOString(), to: r.lineUserId, reservationId: r.id });
      sent.push({ reservation: r, key, retryKey, message });
    }
    const sameDay = p.reservations.filter((r) => E.jst(new Date(r.startAt)).ymd === date).length;
    return { date, at, sent, skipped, sameDay, total: p.reservations.length };
  },
  /** 予約の日時を変える（予約システム側で変更があった、という想定） */
  async moveReservation(preset, id, minutes) {
    await wait();
    const p = db.presets[preset];
    let moved = null;
    p.reservations = p.reservations.map((r) => {
      if (r.id !== id) return r;
      moved = { ...r, startAt: E.jstIso(new Date(new Date(r.startAt).getTime() + minutes * 60000)) };
      return moved;
    });
    if (!moved) throw new Error(`予約 ${id} が見つかりません`);
    return moved;
  },
};

// ================================================================ 画面

const state = { preset: "salon", time: "open", config: null, busy: false, traces: [], current: -1 };
const $ = (id) => document.getElementById(id);
const chat = $("chat");
const quick = $("quick");
const input = $("input");
const toastEl = $("toast");

const ICONS = {
  leaf: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" fill="currentColor" opacity=".95"/><path d="M5 19l8-8" stroke="#079355" stroke-width="1.6" stroke-linecap="round"/></svg>',
  link: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  tel: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M6.6 3.5l2.6 3.2-1.6 2.4a12 12 0 0 0 7.3 7.3l2.4-1.6 3.2 2.6-1.4 3A3 3 0 0 1 16 21.6 16 16 0 0 1 2.4 8a3 3 0 0 1 1.2-3.1z" fill="currentColor"/></svg>',
  list: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M8 6h12M8 12h12M8 18h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="4" cy="6" r="1.4" fill="currentColor"/><circle cx="4" cy="12" r="1.4" fill="currentColor"/><circle cx="4" cy="18" r="1.4" fill="currentColor"/></svg>',
  faqBig: '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M10 9.2a2 2 0 1 1 2.8 1.8c-.5.3-.8.6-.8 1.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="14" r=".9" fill="currentColor"/></svg>',
  calBig: '<svg viewBox="0 0 24 24" width="24" height="24"><rect x="4" y="5.5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M9 14.5l2 2 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  telBig: '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M6.6 3.5l2.6 3.2-1.6 2.4a12 12 0 0 0 7.3 7.3l2.4-1.6 3.2 2.6-1.4 3A3 3 0 0 1 16 21.6 16 16 0 0 1 2.4 8a3 3 0 0 1 1.2-3.1z" fill="currentColor"/></svg>',
  sticker:
    '<svg viewBox="0 0 120 120" width="112" height="112" aria-label="スタンプ"><circle cx="60" cy="62" r="46" fill="#ffd66b" stroke="#e0a823" stroke-width="4"/><circle cx="44" cy="54" r="6" fill="#4a3a12"/><circle cx="76" cy="54" r="6" fill="#4a3a12"/><path d="M40 74q20 18 40 0" fill="none" stroke="#4a3a12" stroke-width="5" stroke-linecap="round"/><circle cx="33" cy="70" r="6" fill="#f59a8c" opacity=".7"/><circle cx="87" cy="70" r="6" fill="#f59a8c" opacity=".7"/><path d="M92 18l4 9 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1z" fill="#06b25f"/></svg>',
};

// ---------- 小さな道具 ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

function hhmm(at) {
  const p = E.jst(new Date(at));
  return `${p.hour}:${String(p.minute).padStart(2, "0")}`;
}
function dayLabel(at) {
  const p = E.jst(new Date(at));
  return `${p.month}/${p.day}(${p.dowLabel})`;
}

function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.hidden = true), 2800);
}

function scrollDown() {
  requestAnimationFrame(() => (chat.scrollTop = chat.scrollHeight));
}

// ---------- 文字のメッセージ ----------
/** URL をリンクに、営業時間外の一言を色付きにする */
function richText(text) {
  const notice = state.config?.shop.messages.afterHours;
  let main = text;
  let tail = "";
  if (notice && text.includes(notice)) {
    const i = text.indexOf(notice);
    main = text.slice(0, i).replace(/\n+$/, "");
    tail = text.slice(i);
  }
  const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" data-uri="${u}">${u}</a>`);
  return linkify(main) + (tail ? `<span class="note">${linkify(tail)}</span>` : "");
}

let lastDay = "";
function ensureDay(at) {
  const label = dayLabel(at);
  if (label !== lastDay) {
    lastDay = label;
    chat.append(el("div", "day", `<span>${label}</span>`));
  }
}

function linkTrace(node, traceIndex) {
  node.classList.add("has-trace");
  node.dataset.trace = String(traceIndex);
  node.title = "押すと、このときの裏側のしくみを表示します";
}

function addMine(content, at, { sticker = false } = {}) {
  ensureDay(at);
  const row = el("div", "row me");
  const line = el("div", "line");
  line.append(el("div", "meta", `既読<br>${hhmm(at)}`), sticker ? el("div", "sticker", ICONS.sticker) : el("div", "bubble", esc(content)));
  row.append(line);
  chat.append(row);
  scrollDown();
  return row;
}

function botRow(label) {
  const row = el("div", "row bot");
  row.append(el("div", "avatar", ICONS.leaf));
  const col = el("div", "bot-col");
  col.append(el("div", "bot-name", esc(state.config?.shop.name ?? "")));
  if (label) col.append(el("div", "push-label", esc(label)));
  row.append(col);
  return { row, col };
}

function addBot(messages, at, label) {
  ensureDay(at);
  const { row, col } = botRow(label);
  messages.forEach((m, i) => {
    const line = el("div", "line");
    const node = m.type === "flex" ? renderFlex(m.contents) : el("div", "bubble", richText(m.text));
    line.append(node);
    if (i === messages.length - 1) line.append(el("div", "meta", hhmm(at)));
    col.append(line);
  });
  chat.append(row);
  const last = messages[messages.length - 1];
  setQuick(last && last.quickReply ? last.quickReply.items : []);
  scrollDown();
  return row;
}

function showTyping() {
  const { row, col } = botRow();
  row.classList.add("typing");
  const line = el("div", "line");
  line.append(el("div", "bubble", "<i></i><i></i><i></i>"));
  col.append(line);
  chat.append(row);
  scrollDown();
  return () => row.remove();
}

// ---------- Flex Message を HTML にする ----------
const SIZE = { xxs: 11, xs: 12, sm: 13, md: 14.5, lg: 16, xl: 18, xxl: 21, "3xl": 24 };
const SPACE = { none: 0, xs: 2, sm: 4, md: 8, lg: 12, xl: 16, xxl: 20 };
const px = (v) => (v === undefined ? undefined : SPACE[v] !== undefined ? SPACE[v] + "px" : v);

function renderFlex(bubble) {
  const root = el("div", "flex");
  for (const part of ["header", "hero", "body", "footer"]) {
    if (bubble[part]) root.append(renderComp(bubble[part], "vertical"));
  }
  return root;
}

function renderComp(c, parentLayout) {
  let node;
  if (c.type === "box") {
    node = el("div", `fx-box fx-${c.layout}`);
    if (c.backgroundColor) node.style.background = c.backgroundColor;
    if (c.paddingAll) node.style.padding = px(c.paddingAll);
    if (c.cornerRadius) node.style.borderRadius = px(c.cornerRadius);
    const gap = px(c.spacing);
    c.contents.forEach((child, i) => {
      const n = renderComp(child, c.layout);
      if (i > 0 && gap && !child.margin) n.style[c.layout === "vertical" ? "marginTop" : "marginLeft"] = gap;
      node.append(n);
    });
  } else if (c.type === "text") {
    node = el("div", "fx-text" + (c.wrap ? " wrap" : ""), esc(c.text));
    node.style.fontSize = (SIZE[c.size] ?? 14.5) + "px";
    if (c.color) node.style.color = c.color;
    if (c.weight === "bold") node.style.fontWeight = "700";
    if (c.align) node.style.textAlign = { start: "left", end: "right", center: "center" }[c.align];
  } else if (c.type === "separator") {
    node = el("hr", "fx-sep");
  } else if (c.type === "button") {
    node = el("button", `fx-button ${c.style || "link"}`, esc(c.action.label));
    node.type = "button";
    node.style.height = c.height === "sm" ? "40px" : "48px";
    if (c.style === "primary") node.style.background = c.color || "#06b25f";
    else if (c.color) node.style.color = c.color;
    node.addEventListener("click", () => doAction(c.action));
  } else {
    node = el("div");
  }
  if (c.flex !== undefined && parentLayout !== "vertical") node.style.flex = `${c.flex} 1 0`;
  if (c.margin) node.style[parentLayout === "vertical" ? "marginTop" : "marginLeft"] = px(c.margin);
  return node;
}

// ---------- ボタン ----------
function doAction(a) {
  if (a.type === "message") send(a.text);
  else if (a.type === "uri") {
    if (a.uri.startsWith("tel:")) toast(`（デモ）電話をかけます: ${a.uri.slice(4)}`);
    else toast(`（デモ）ページを開きます\n${a.uri}`);
  }
}

function setQuick(items) {
  quick.innerHTML = "";
  quick.hidden = !items.length;
  for (const { action } of items) {
    const icon = action.type === "uri" ? (action.uri.startsWith("tel:") ? ICONS.tel : ICONS.link) : action.text === E.FAQ_LIST_TEXT ? ICONS.list : "";
    const b = el("button", "chip", icon + `<span>${esc(action.label)}</span>`);
    b.type = "button";
    b.addEventListener("click", () => doAction(action));
    quick.append(b);
  }
}

// ================================================================ 裏側のしくみ（右の欄）

const KIND_LABEL = {
  faq: "よくある質問に自動で回答",
  "faq-list": "よくある質問の一覧を表示",
  fallback: "自動で答えられない（スタッフ対応へ）",
  greeting: "友だち追加のあいさつ",
  unsupported: "文字以外のメッセージへの案内",
};

function openHtml(shop, at) {
  const d = E.openDetail(shop, at);
  return `<div class="tr-open ${d.open ? "is-open" : "is-closed"}">
    <span class="pill">${d.open ? "営業時間内" : "営業時間外"}</span>
    <span>${esc(E.formatJpDateTime(at))}（日本時間）— ${esc(d.reason)}${d.holiday ? "" : ""}</span>
  </div>`;
}

function chips(words, cls) {
  return words.map((w) => `<span class="w ${cls}">${esc(w)}</span>`).join("");
}

function noticeHtml(reply, shop) {
  if (reply.open) return `<p class="tr-why">営業時間内なので、「営業時間外」の一言は付けません。</p>`;
  if (reply.kind === "faq") {
    return `<p class="tr-why">営業時間外ですが、自動で答えられたので一言は付けません（設定 <code>afterHoursNoticeOn: "${esc(shop.afterHoursNoticeOn ?? "fallback")}"</code>。<code>"always"</code> にすると答えにも付きます）。</p>`;
  }
  if (reply.kind === "greeting") return `<p class="tr-why">あいさつには営業時間の一言を付けません。</p>`;
  return `<p class="tr-why warn">営業時間外なので「${esc(shop.messages.afterHours)}」と営業時間を付けました。</p>`;
}

function traceForText(ctx, text, at, result) {
  const { reply, webhookEvent } = result;
  const book = ctx.faq;
  const normalized = E.normalize(text);
  const scores = E.scoreAll(text, book);
  const best = scores[0];
  const max = Math.max(best?.score ?? 0, book.minScore, 1);
  const rows = scores
    .map((s, i) => {
      const pass = s.score >= book.minScore && i === 0;
      const w = Math.round((s.score / max) * 100);
      const words = chips(s.strongHits, "strong") + chips(s.weakHits, "weak") + chips(s.ignored, "ignored");
      return `<li class="${pass ? "win" : ""}">
        <div class="sc-head"><span class="sc-label">${esc(s.entry.label)}</span><code>${esc(s.entry.id)}</code><b class="sc-num">${s.score}点</b></div>
        <div class="bar"><i style="width:${w}%"></i><em style="left:${Math.round((book.minScore / max) * 100)}%"></em></div>
        ${words ? `<div class="sc-words">${words}</div>` : ""}
      </li>`;
    })
    .join("");

  let verdict;
  if (reply.kind === "faq") {
    verdict = `いちばん点が高い「${esc(best.entry.label)}」が <b>${best.score}点</b>。合格ラインの ${book.minScore}点以上なので、その答えを返します。`;
  } else if (reply.kind === "faq-list") {
    verdict = `どの質問も ${book.minScore}点に届きません（最高 ${best?.score ?? 0}点）。ただし「一覧」「よくある質問」などを求める言葉なので、質問の一覧をボタン付きで返します。`;
  } else {
    verdict = `どの質問も合格ラインの ${book.minScore}点に届きません（最高 ${best?.score ?? 0}点）。一覧を求める言葉でもないので、まちがった案内をしないよう<b>答えを推測せず</b>、「スタッフがお返事します」とボタン3つ（一覧・予約・電話）を返します。`;
  }

  return `
    <section class="tr-card">
      <h3><span class="step">1</span>受け取ったメッセージ</h3>
      <div class="tr-in">「${esc(text)}」</div>
      <details class="raw"><summary>Webhook で届くイベント（JSON）</summary><pre>${json(webhookEvent)}</pre></details>
    </section>
    <section class="tr-card">
      <h3><span class="step">2</span>文字のゆれをそろえる</h3>
      <div class="tr-norm"><span>${esc(text)}</span><span class="arrow">→</span><code>${esc(normalized) || "（空）"}</code></div>
      <p class="tr-why">全角・半角（NFKC）、カタカナ→ひらがな、小文字、空白・記号の除去。</p>
    </section>
    <section class="tr-card">
      <h3><span class="step">3</span>質問ごとの点数 <small>決め手の言葉 3点・ヒント 1点・合格 ${book.minScore}点〜</small></h3>
      <ol class="scores">${rows}</ol>
      <div class="legend"><span class="w strong">決め手 +3</span><span class="w weak">ヒント +1</span><span class="w ignored">除外した言葉</span><span class="line-key">合格ライン</span></div>
    </section>
    <section class="tr-card">
      <h3><span class="step">4</span>判定</h3>
      <div class="kind kind-${reply.kind}">${esc(KIND_LABEL[reply.kind])}</div>
      <p class="tr-why">${verdict}</p>
    </section>
    <section class="tr-card">
      <h3><span class="step">5</span>営業時間の確認</h3>
      ${openHtml(ctx.shop, at)}
      ${noticeHtml(reply, ctx.shop)}
    </section>
    <section class="tr-card">
      <h3><span class="step">6</span>返信 API で返す</h3>
      <p class="tr-why">返信（reply）1回にメッセージ ${reply.messages.length}件、クイックリプライのボタン ${reply.messages[0].quickReply?.items.length ?? 0}個。中身は「送信ログ」にあります。</p>
    </section>`;
}

function traceForEvent(ctx, at, result, title, why) {
  const { reply, webhookEvent } = result;
  return `
    <section class="tr-card">
      <h3><span class="step">1</span>${esc(title)}</h3>
      <details class="raw"><summary>Webhook で届くイベント（JSON）</summary><pre>${json(webhookEvent)}</pre></details>
    </section>
    <section class="tr-card">
      <h3><span class="step">2</span>判定</h3>
      <div class="kind kind-${reply.kind}">${esc(KIND_LABEL[reply.kind])}</div>
      <p class="tr-why">${why}</p>
    </section>
    <section class="tr-card">
      <h3><span class="step">3</span>営業時間の確認</h3>
      ${openHtml(ctx.shop, at)}
      ${noticeHtml(reply, ctx.shop)}
    </section>`;
}

function traceForReminder(ctx, res) {
  const fmt = (r) => E.formatJpDateTime(new Date(r.startAt));
  const sentRows = res.sent
    .map(
      (s) => `<tr class="ok"><td>${esc(s.reservation.id)}</td><td>${esc(s.reservation.customerName)}</td><td>${esc(fmt(s.reservation))}</td><td><span class="pill ok">送る</span></td></tr>`,
    )
    .join("");
  const skipRows = res.skipped
    .map(
      (s) =>
        `<tr><td>${esc(s.reservation.id)}</td><td>${esc(s.reservation.customerName)}</td><td>${esc(fmt(s.reservation))}</td><td><span class="pill skip">${esc(s.reason)}</span></td></tr>`,
    )
    .join("");
  const movable = res.sent[0]?.reservation ?? res.skipped.find((s) => s.reason === "送信済み")?.reservation;
  return `
    <section class="tr-card">
      <h3><span class="step">1</span>明日の予約を読み込む</h3>
      <p class="tr-why">${esc(E.formatJpDateTime(res.at))} に毎日動く想定（cron など）。予約 ${res.total}件のうち、明日 <b>${esc(res.date)}</b> の予約は ${res.sameDay}件。読み込み元は ${state.preset === "salon" ? "JSON ファイル" : "CSV ファイル（Excel の書き出し）"} です。</p>
    </section>
    <section class="tr-card">
      <h3><span class="step">2</span>送る予約を選ぶ</h3>
      <table class="rm-table"><thead><tr><th>予約</th><th>お客さん</th><th>日時</th><th>結果</th></tr></thead><tbody>${sentRows}${skipRows}</tbody></table>
      <p class="tr-why">キャンセル済み・LINE とつながっていない・<b>送信済み</b>・同じ予約の重複は送りません。送信済みかどうかは「予約番号@日時」のキーで見るので、<b>日時が変わった予約にはもう一度送ります</b>。</p>
      ${
        movable
          ? `<button type="button" class="tr-btn" data-move="${esc(movable.id)}">予約 ${esc(movable.id)} の時刻を1時間あとにずらす（予約の変更を再現）</button>`
          : ""
      }
    </section>
    <section class="tr-card">
      <h3><span class="step">3</span>カードを作って送る</h3>
      <p class="tr-why">${
        res.sent.length
          ? `${res.sent.length}件を Flex Message のカードにして push API で送り（このデモでは送っていません）、送信済みとして記録しました。トーク画面には1件目のお客さんに届くカードを表示しています。<br>もう一度「前日リマインド」を押しても、二重には送りません。`
          : `送る予約はありませんでした。`
      }</p>
      ${res.sent
        .map((s) => `<div class="kv"><span>X-Line-Retry-Key</span><code>${esc(s.retryKey)}</code></div><div class="kv"><span>送信済みのキー</span><code>${esc(s.key)}</code></div>`)
        .join("")}
    </section>`;
}

function addTrace(title, html) {
  state.traces.push({ title, html, preset: state.preset });
  showTrace(state.traces.length - 1);
  return state.traces.length - 1;
}

function introHtml() {
  const words = TRY_WORDS[state.preset] ?? [];
  return `
    <details class="intro" ${state.traces.length <= 1 ? "open" : ""}>
      <summary>全体の流れ</summary>
      <ol class="flow">
        <li>お客さんが LINE で送ると、LINE からサーバーに <b>Webhook</b> が届く（署名を確かめてから処理）</li>
        <li>文字のゆれ（全角・半角、カタカナ・ひらがな、記号）をそろえる</li>
        <li>お店が YAML に書いた「決め手の言葉」「ヒントの言葉」で、質問ごとに点を付ける</li>
        <li>合格ライン以上なら答えを、届かなければ一覧かスタッフ対応のご案内を返す（AI は使わず、まちがった案内をしない）</li>
        <li>営業時間外なら、そのことを一言付ける</li>
        <li>毎日夕方、明日の予約の人に Flex Message のカードを送る（二重に送らない）</li>
      </ol>
      <p class="tr-why">このデモでは、元のアプリと同じ処理をブラウザの中で動かしています。</p>
    </details>
    <div class="try-words"><span>試してみる:</span>${words.map((w) => `<button type="button" class="tw" data-say="${esc(w)}">${esc(w)}</button>`).join("")}</div>`;
}

function showTrace(i) {
  state.current = i;
  const t = state.traces[i];
  const body = $("tab-trace");
  const nav =
    state.traces.length > 1
      ? `<div class="tr-nav"><button type="button" data-nav="-1" ${i <= 0 ? "disabled" : ""}>‹ 前</button><span>${i + 1} / ${state.traces.length}</span><button type="button" data-nav="1" ${i >= state.traces.length - 1 ? "disabled" : ""}>次 ›</button></div>`
      : "";
  body.innerHTML = introHtml() + (t ? `<div class="tr-title"><h2>${esc(t.title)}</h2>${nav}</div>${t.html}` : "");
  chat.querySelectorAll(".has-trace.current").forEach((n) => n.classList.remove("current"));
  chat.querySelector(`.has-trace[data-trace="${i}"]`)?.classList.add("current");
  body.scrollTop = 0;
}

// ---------- 送信ログ ----------
function json(v) {
  return esc(JSON.stringify(v, null, 2)).replace(/(&quot;[^&\n]*?&quot;)(\s*:)/g, '<span class="k">$1</span>$2');
}

function renderLog() {
  $("log-count").textContent = String(db.outbox.length);
  $("log-count-m").textContent = String(db.outbox.length);
  const list = $("log-list");
  list.innerHTML = db.outbox
    .map((e, i) => {
      const isPush = e.kind === "push";
      const path = isPush ? "/v2/bot/message/push" : "/v2/bot/message/reply";
      const body = isPush ? { to: e.to, messages: e.messages } : { replyToken: e.replyToken, messages: e.messages };
      const headers = isPush ? `X-Line-Retry-Key: ${e.retryKey}\n` : "";
      const first = e.messages[0];
      const summary = first.type === "flex" ? first.altText : first.text.split("\n")[0];
      return `<details class="log-item ${isPush ? "push" : "reply"}" ${i === 0 ? "open" : ""}>
        <summary><span class="lk">${isPush ? "push" : "reply"}</span><span class="lt">${esc(dayLabel(e.at))} ${esc(hhmm(e.at))}</span><span class="ls">${esc(summary)}</span><span class="sim">送信していません</span></summary>
        <pre><span class="req">POST https://api.line.me${path}</span>\n${esc(headers)}${json(body)}</pre>
      </details>`;
    })
    .join("") || `<p class="empty">まだ何もありません。</p>`;
}

function setTab(name) {
  document.querySelectorAll(".tab").forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle("on", on);
    t.setAttribute("aria-selected", String(on));
  });
  $("tab-trace").hidden = name !== "trace";
  $("tab-log").hidden = name !== "log";
}

// ================================================================ やり取り

async function send(text) {
  text = text.trim();
  if (!text || state.busy) return;
  state.busy = true;
  setQuick([]);
  const preset = state.preset;
  try {
    const at = new Date(state.config.times[state.time]);
    const mine = addMine(text, at);
    const stop = showTyping();
    const res = await api.message(preset, text, state.time);
    stop();
    if (preset !== state.preset) return;
    const bot = addBot(res.reply.messages, res.at);
    const i = addTrace(`「${text}」への返信`, traceForText(contexts[preset], text, res.at, res));
    linkTrace(mine, i);
    linkTrace(bot, i);
    showTrace(i);
  } catch (e) {
    toast("返信を作れませんでした: " + e.message);
  } finally {
    state.busy = false;
  }
}

async function sendSticker() {
  if (state.busy) return;
  state.busy = true;
  setQuick([]);
  const preset = state.preset;
  try {
    const at = new Date(state.config.times[state.time]);
    const mine = addMine("", at, { sticker: true });
    const stop = showTyping();
    const res = await api.sticker(preset, state.time);
    stop();
    if (preset !== state.preset) return;
    const bot = addBot(res.reply.messages, res.at);
    const i = addTrace(
      "スタンプへの返信",
      traceForEvent(contexts[preset], res.at, res, "スタンプ（文字以外のメッセージ）を受け取った", "スタンプ・画像は質問として読めないので、文字で送ってもらうよう案内し、ボタン3つを付けます。"),
    );
    linkTrace(mine, i);
    linkTrace(bot, i);
    showTrace(i);
  } catch (e) {
    toast("返信を作れませんでした: " + e.message);
  } finally {
    state.busy = false;
  }
}

async function showReminder() {
  if (state.busy) return;
  state.busy = true;
  const btn = $("reminder-btn");
  btn.disabled = true;
  btn.classList.add("loading");
  const preset = state.preset;
  try {
    const res = await api.remind(preset);
    if (preset !== state.preset) return;
    const i = addTrace(`前日リマインド（${res.date} の予約）`, traceForReminder(contexts[preset], res));
    if (!res.sent.length) {
      toast("送る予約はありません（送信済み・キャンセル済みなどは送りません）");
      openPanelOnMobile();
      return;
    }
    const row = addBot([res.sent[0].message], res.at, "前日のお知らせ（自動送信）");
    linkTrace(row, i);
    showTrace(i);
    toast(`${res.sent.length}件のお知らせを作りました（デモなので送っていません）。中身は「送信ログ」に。`);
  } catch (e) {
    toast("リマインドを作れませんでした: " + e.message);
  } finally {
    state.busy = false;
    btn.disabled = false;
    btn.classList.remove("loading");
  }
}

async function moveReservation(id) {
  try {
    const r = await api.moveReservation(state.preset, id, 60);
    toast(`予約 ${id} を ${E.formatJpDateTime(new Date(r.startAt))} に変更しました。「前日リマインド」を押すと、変更後の日時でもう一度送ります。`);
    document.querySelectorAll(`[data-move="${id}"]`).forEach((b) => {
      b.disabled = true;
      b.textContent = `予約 ${id} を ${E.formatJpDateTime(new Date(r.startAt))} に変更しました`;
    });
  } catch (e) {
    toast(e.message);
  }
}

function syncHash() {
  const h = `#/${state.preset}${state.time === "open" ? "" : "/" + state.time}`;
  if (location.hash !== h) history.replaceState(null, "", h);
}

function readHash() {
  const [preset, time] = location.hash.replace(/^#\/?/, "").split("/");
  if (PRESET_IDS.includes(preset)) state.preset = preset;
  state.time = ["open", "closed", "holiday"].includes(time) ? time : "open";
}

function updateSeg() {
  document.querySelectorAll(".seg button").forEach((b) => {
    const on = b.dataset.time === state.time;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
  });
}

let startSeq = 0;
async function start() {
  const seq = ++startSeq;
  state.busy = true;
  setQuick([]);
  chat.innerHTML = "";
  lastDay = "";
  state.traces = [];
  showTrace(-1);
  const stop0 = (() => {
    const n = el("div", "sys", "読み込み中…");
    chat.append(n);
    return () => n.remove();
  })();
  try {
    const config = await api.config(state.preset);
    if (seq !== startSeq) return;
    stop0();
    state.config = config;
    $("shop-name").textContent = config.shop.name;
    document.title = `LINE風のお試し画面（デモ） | ${config.shop.name} | ひまつくり工房`;
    updateSeg();
    syncHash();

    const sel = $("preset");
    sel.innerHTML = config.presets.map((p) => `<option value="${p.id}">${esc(p.kind)}</option>`).join("");
    sel.value = state.preset;

    // リッチメニュー
    $("richmenu-label").textContent = config.richMenu.chatBarText;
    const grid = $("richmenu-grid");
    grid.innerHTML = "";
    const big = [ICONS.faqBig, ICONS.calBig, ICONS.telBig];
    config.richMenu.areas.forEach((a, i) => {
      const b = el("button", "rm-tile", `<span class="rm-icon">${big[i] || ICONS.faqBig}</span><span>${esc(a.label)}</span>`);
      b.type = "button";
      b.addEventListener("click", () => doAction(a));
      grid.append(b);
    });

    // 友だち追加から始める
    const at = new Date(config.times[state.time]);
    ensureDay(at);
    chat.append(el("div", "sys", "友だち追加しました"));
    const stop = showTyping();
    const res = await api.follow(state.preset, state.time);
    stop();
    if (seq !== startSeq) return;
    const row = addBot(res.reply.messages, res.at);
    const i = addTrace(
      "友だち追加のあいさつ",
      traceForEvent(contexts[state.preset], res.at, res, "友だち追加（follow イベント）を受け取った", "友だち追加されたら、お店のあいさつ（shop.json の greeting）とボタン3つ（よくある質問の一覧・予約する・電話する）を返します。"),
    );
    linkTrace(row, i);
    showTrace(i);
  } catch (e) {
    toast("読み込めませんでした: " + e.message);
  } finally {
    if (seq === startSeq) state.busy = false;
  }
}

// ---------- パネル（スマホでは重ねて開く） ----------
const mobile = () => window.matchMedia("(max-width: 999px)").matches;
function openPanel(open) {
  $("panel").classList.toggle("open", open);
  $("panel-backdrop").hidden = !open;
  $("panel-btn").setAttribute("aria-expanded", String(open));
}
function openPanelOnMobile() {
  if (mobile()) openPanel(true);
}

// ---------- イベント ----------
$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value;
  input.value = "";
  send(text);
});
$("sticker-btn").addEventListener("click", sendSticker);
$("reminder-btn").addEventListener("click", showReminder);
$("preset").addEventListener("change", (e) => {
  state.preset = e.target.value;
  start();
});
document.querySelectorAll(".seg button").forEach((b) =>
  b.addEventListener("click", () => {
    state.time = b.dataset.time;
    updateSeg();
    syncHash();
    const at = new Date(state.config.times[state.time]);
    const label = { open: "営業時間内", closed: "営業時間外（夜）", holiday: "定休日" }[state.time];
    toast(`${label}として試します: ${E.formatJpDateTime(at)}`);
  }),
);
$("richmenu-bar").addEventListener("click", () => {
  const rm = $("richmenu");
  rm.classList.toggle("closed");
  $("richmenu-bar").setAttribute("aria-expanded", String(!rm.classList.contains("closed")));
  scrollDown();
});
chat.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-uri]");
  if (a) {
    e.preventDefault();
    doAction({ type: "uri", uri: a.dataset.uri });
    return;
  }
  if (e.target.closest("button")) return;
  const t = e.target.closest(".has-trace");
  if (t) {
    showTrace(Number(t.dataset.trace));
    setTab("trace");
    openPanelOnMobile();
  }
});
$("panel").addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (tab) return setTab(tab.dataset.tab);
  const nav = e.target.closest("[data-nav]");
  if (nav) return showTrace(state.current + Number(nav.dataset.nav));
  const say = e.target.closest("[data-say]");
  if (say) {
    if (mobile()) openPanel(false);
    return send(say.dataset.say);
  }
  const mv = e.target.closest("[data-move]");
  if (mv) return moveReservation(mv.dataset.move);
});
$("panel-btn").addEventListener("click", () => openPanel(!$("panel").classList.contains("open")));
$("panel-close").addEventListener("click", () => openPanel(false));
$("panel-backdrop").addEventListener("click", () => openPanel(false));
$("reset-btn").addEventListener("click", () => {
  resetDb();
  renderLog();
  setTab("trace");
  $("richmenu").classList.remove("closed");
  toast("最初の状態に戻しました");
  start();
});
window.addEventListener("hashchange", () => {
  const before = state.preset;
  readHash();
  updateSeg();
  if (before !== state.preset) start();
});

readHash();
renderLog();
start();
