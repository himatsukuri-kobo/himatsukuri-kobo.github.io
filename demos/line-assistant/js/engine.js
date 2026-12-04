// 返信を作る処理。元のアプリ（TypeScript）の src/faq.ts・bot.ts・time.ts・shop.ts・reminder/*.ts を
// そのままブラウザ用の JavaScript に移したもの。画面（DOM）には触らない。

// ---------------------------------------------------------------- faq.ts

/**
 * 文字のゆれをそろえる。
 * - NFKC: 全角英数→半角、半角カナ→全角カナ（ｶｰﾄﾞ → カード、ＰａｙＰａｙ → PayPay）
 * - 小文字にする
 * - カタカナ → ひらがな（チュウシャジョウ → ちゅうしゃじょう）
 * - 空白・句読点・記号を取る（？ ! 、 。 など）
 */
export function normalize(text) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

export const STRONG_POINTS = 3;
export const WEAK_POINTS = 1;

function normList(list) {
  return [...new Set((list ?? []).map((w) => normalize(String(w))).filter(Boolean))];
}

/** YAML を読んだ形（{ min_score, faqs }）から、判定に使う形にする */
export function parseFaq(raw, source = "faq") {
  if (!raw || !Array.isArray(raw.faqs)) throw new Error(`${source}: faqs の一覧がありません`);
  const ids = new Set();
  const entries = raw.faqs.map((f, i) => {
    for (const key of ["id", "label", "question", "answer"]) {
      if (!f[key]) throw new Error(`${source}: ${i + 1}番目の質問に "${key}" がありません`);
    }
    if (ids.has(f.id)) throw new Error(`${source}: id "${f.id}" が重なっています`);
    ids.add(f.id);
    if ([...f.label].length > 20) throw new Error(`${source}: "${f.label}" はボタンに入りません（20文字まで）`);
    return {
      id: f.id,
      label: f.label,
      question: f.question,
      answer: f.answer.trim(),
      strong: normList(f.strong),
      weak: normList(f.weak),
      ignore: normList(f.ignore),
    };
  });
  return { minScore: raw.min_score ?? STRONG_POINTS, entries };
}

/** すべての質問に点を付けて、高い順に並べる（同点なら YAML に書いた順） */
export function scoreAll(text, book) {
  const normalized = normalize(text);
  const scored = book.entries.map((entry, index) => {
    let t = normalized;
    const ignored = [];
    for (const w of entry.ignore) {
      if (t.includes(w)) ignored.push(w);
      t = t.split(w).join("");
    }
    const hits = [];
    const strongHits = [];
    const weakHits = [];
    let score = 0;
    for (const w of entry.strong) {
      if (t.includes(w)) {
        score += STRONG_POINTS;
        hits.push(w);
        strongHits.push(w);
      }
    }
    for (const w of entry.weak) {
      if (t.includes(w)) {
        score += WEAK_POINTS;
        hits.push(w);
        weakHits.push(w);
      }
    }
    return { entry, score, hits, strongHits, weakHits, ignored, index };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map(({ index, ...rest }) => rest);
}

/** いちばん合う質問。min_score 点に届かなければ null */
export function matchFaq(text, book) {
  const [best] = scoreAll(text, book);
  return best && best.score >= book.minScore ? best : null;
}

/** 「よくある質問」「一覧」など、一覧を出してほしいという言葉か */
const LIST_WORDS = ["よくあるしつもん", "よくある質問", "しつもんいちらん", "質問一覧", "いちらん", "一覧", "help", "へるぷ", "faq"].map(normalize);
export function isListRequest(text) {
  const t = normalize(text);
  return LIST_WORDS.some((w) => t === w || (t.includes(w) && t.length <= w.length + 6));
}

// ---------------------------------------------------------------- shop.ts / time.ts

export const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const DAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];

/** 電話番号を tel: の URI にする（ハイフンを取る） */
export function telUri(phone) {
  return "tel:" + phone.replace(/[^\d+]/g, "");
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const pad = (n) => String(n).padStart(2, "0");

/** 日本時間（UTC+9）で日付・曜日・時刻を取り出す（ブラウザのタイムゾーンに関係なく同じ結果） */
export function jst(date) {
  const d = new Date(date.getTime() + JST_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  return {
    ymd: `${year}-${pad(month)}-${pad(day)}`,
    year,
    month,
    day,
    dow: DAY_KEYS[d.getUTCDay()],
    dowLabel: DAY_LABELS[d.getUTCDay()],
    hour,
    minute,
    minutes: hour * 60 + minute,
  };
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** 日本時間で次の日（YYYY-MM-DD） */
export function nextDay(ymd, days = 1) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 今日から見た「明日」（日本時間） */
export function tomorrowJst(now) {
  return nextDay(jst(now).ymd);
}

/** その時刻が営業時間内か（定休日・臨時休業日は時間外） */
export function isOpenAt(shop, at) {
  return openDetail(shop, at).open;
}

/** isOpenAt の判定の中身（「しくみ」の欄に出す） */
export function openDetail(shop, at) {
  const p = jst(at);
  const hours = shop.hours[p.dow];
  const holiday = (shop.holidays ?? []).includes(p.ymd);
  let open = false;
  let reason;
  if (holiday) reason = "臨時休業日・年末年始の休み";
  else if (!hours) reason = `${p.dowLabel}曜は定休日`;
  else {
    open = p.minutes >= toMinutes(hours.open) && p.minutes < toMinutes(hours.close);
    reason = `${p.dowLabel}曜は ${hours.open}〜${hours.close}`;
  }
  return { open, reason, parts: p, hours, holiday };
}

/** 12月10日（木）14:00 の形 */
export function formatJpDateTime(at) {
  const p = jst(at);
  return `${p.month}月${p.day}日（${p.dowLabel}）${p.hour}:${pad(p.minute)}`;
}

/** 日本時間の ISO 8601（2026-12-10T14:00:00+09:00） */
export function jstIso(at) {
  const p = jst(at);
  return `${p.ymd}T${pad(p.hour)}:${pad(p.minute)}:00+09:00`;
}

// ---------------------------------------------------------------- bot.ts

export const FAQ_LIST_TEXT = "よくある質問の一覧";

/** {{hours}} などをお店の設定で置きかえる */
export function fillTemplate(template, shop) {
  const values = { name: shop.name, phone: shop.phone, hours: shop.hoursText, bookingUrl: shop.bookingUrl };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, key) => values[key] ?? all);
}

/** どの返信にも付ける、3つのボタン（よくある質問の一覧 / 予約する / 電話する） */
export function standardQuickReply(shop) {
  return {
    items: [
      { type: "action", action: { type: "message", label: FAQ_LIST_TEXT, text: FAQ_LIST_TEXT } },
      { type: "action", action: { type: "uri", label: "予約する", uri: shop.bookingUrl } },
      { type: "action", action: { type: "uri", label: "電話する", uri: telUri(shop.phone) } },
    ],
  };
}

/** よくある質問の一覧（質問ごとのボタン。クイックリプライは13個まで） */
export function faqListMessage(ctx) {
  const items = ctx.faq.entries.slice(0, 11).map((e) => ({
    type: "action",
    action: { type: "message", label: e.label, text: e.question },
  }));
  items.push({ type: "action", action: { type: "uri", label: "予約する", uri: ctx.shop.bookingUrl } });
  items.push({ type: "action", action: { type: "uri", label: "電話する", uri: telUri(ctx.shop.phone) } });
  const lines = ctx.faq.entries.map((e) => `・${e.label}`).join("\n");
  return { type: "text", text: `${ctx.shop.messages.faqListIntro}\n\n${lines}`, quickReply: { items } };
}

function withAfterHours(text, shop) {
  return `${text}\n\n${shop.messages.afterHours}\n（${shop.hoursText}）`;
}

/** 文字のメッセージへの返信を作る */
export function replyToText(ctx, text, at) {
  const { shop } = ctx;
  const open = isOpenAt(shop, at);
  const noticeAlways = shop.afterHoursNoticeOn === "always";

  const hit = matchFaq(text, ctx.faq);
  if (hit) {
    let answer = fillTemplate(hit.entry.answer, shop);
    if (!open && noticeAlways) answer = withAfterHours(answer, shop);
    return {
      kind: "faq",
      faqId: hit.entry.id,
      score: hit.score,
      open,
      messages: [{ type: "text", text: answer, quickReply: standardQuickReply(shop) }],
    };
  }

  if (isListRequest(text)) {
    return { kind: "faq-list", open, messages: [faqListMessage(ctx)] };
  }

  // 自動で答えられない → スタッフが見て返す。営業時間外ならそのことを伝える
  const fallback = open ? shop.messages.fallback : withAfterHours(shop.messages.fallback, shop);
  return { kind: "fallback", open, messages: [{ type: "text", text: fallback, quickReply: standardQuickReply(shop) }] };
}

/** 友だち追加されたときのあいさつ */
export function replyToFollow(ctx, at) {
  return {
    kind: "greeting",
    open: isOpenAt(ctx.shop, at),
    messages: [{ type: "text", text: ctx.shop.messages.greeting, quickReply: standardQuickReply(ctx.shop) }],
  };
}

/** スタンプ・画像など、文字以外のメッセージ */
export function replyToUnsupported(ctx, at) {
  const open = isOpenAt(ctx.shop, at);
  let text = "メッセージありがとうございます。\n自動の返信は、文字のご質問にだけお答えしています。下のボタンもお使いください。";
  if (!open) text = withAfterHours(text, ctx.shop);
  return { kind: "unsupported", open, messages: [{ type: "text", text, quickReply: standardQuickReply(ctx.shop) }] };
}

/** webhook.ts の buildReply と同じ振り分け */
export function buildReply(event, ctx, at) {
  if (event.type === "follow") return replyToFollow(ctx, at);
  if (event.type === "message" && event.message) {
    if (event.message.type === "text") return replyToText(ctx, event.message.text ?? "", at);
    return replyToUnsupported(ctx, at);
  }
  return null;
}

// ---------------------------------------------------------------- reminder/sources.ts

/** 読み込んだ1件を確かめて、Reservation の形にそろえる */
export function toReservation(raw, where) {
  const str = (k) => {
    const v = raw[k];
    return v === undefined || v === null ? "" : String(v).trim();
  };
  const id = str("id");
  const startAt = str("startAt");
  if (!id) throw new Error(`${where}: id がありません`);
  if (!startAt || Number.isNaN(new Date(startAt).getTime())) {
    throw new Error(`${where}: 予約 ${id} の startAt が日時になっていません（"${startAt}"）`);
  }
  const status = str("status") || "confirmed";
  if (status !== "confirmed" && status !== "cancelled") {
    throw new Error(`${where}: 予約 ${id} の status は confirmed か cancelled にしてください`);
  }
  return {
    id,
    lineUserId: str("lineUserId") || null,
    customerName: str("customerName") || "お客",
    startAt,
    menu: str("menu"),
    staff: str("staff") || null,
    status,
    changeUrl: str("changeUrl") || null,
  };
}

export function parseReservationList(data, where) {
  const list = Array.isArray(data) ? data : data?.reservations;
  if (!Array.isArray(list)) throw new Error(`${where}: 予約の配列がありません`);
  return list.map((r, i) => toReservation(r, `${where} の ${i + 1}件目`));
}

/** ダブルクォートで囲んだ値（中のカンマ・改行・"" ）に対応した、小さな CSV の読み取り */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** CSV（1行目が見出し。BOM 付きにも対応）から予約の一覧を作る */
export function reservationsFromCsv(text, where = "CSV") {
  const [header, ...body] = parseCsv(text.replace(/^﻿/, ""));
  if (!header) return [];
  return body
    .filter((cells) => cells.some((c) => c.trim() !== ""))
    .map((cells, i) => {
      const obj = {};
      header.forEach((h, j) => (obj[h.trim()] = cells[j] ?? ""));
      return toReservation(obj, `${where} の ${i + 2}行目`);
    });
}

// ---------------------------------------------------------------- reminder/select.ts

/** 送信済みかどうかを見分けるキー。日時が変わった予約には、もう一度送る */
export function reminderKey(r) {
  return `${r.id}@${new Date(r.startAt).toISOString()}`;
}

/** LINE のユーザー ID の形（U ＋ 16進32桁） */
export function isLineUserId(id) {
  return !!id && /^U[0-9a-f]{32}$/.test(id);
}

/**
 * date（日本時間 YYYY-MM-DD）に始まる予約のうち、リマインドを送るものを選ぶ。
 * - ほかの日の予約は入れない
 * - キャンセル済み・LINE の ID がない・送信済み・同じ予約の重複は送らない
 * - 時刻の早い順
 */
export function selectReminders(reservations, date, alreadySent) {
  const sameDay = reservations
    .filter((r) => jst(new Date(r.startAt)).ymd === date)
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime() || a.id.localeCompare(b.id));

  const targets = [];
  const skipped = [];
  const picked = new Set();

  for (const r of sameDay) {
    const key = reminderKey(r);
    if (r.status === "cancelled") skipped.push({ reservation: r, reason: "キャンセル済み" });
    else if (!isLineUserId(r.lineUserId)) skipped.push({ reservation: r, reason: "LINE とつながっていない" });
    else if (alreadySent(key)) skipped.push({ reservation: r, reason: "送信済み" });
    else if (picked.has(key)) skipped.push({ reservation: r, reason: "同じ予約が重複" });
    else {
      picked.add(key);
      targets.push(r);
    }
  }
  return { targets, skipped };
}

// ---------------------------------------------------------------- reminder/flex.ts

const ACCENT = "#1F9D55";

function row(label, value) {
  return {
    type: "box",
    layout: "baseline",
    spacing: "md",
    contents: [
      { type: "text", text: label, size: "sm", color: "#8A8F98", flex: 2 },
      { type: "text", text: value, size: "sm", color: "#222222", flex: 5, wrap: true, weight: "bold" },
    ],
  };
}

/** 前日のお知らせ（Flex Message のカード）: 日時・メニュー・担当・変更リンク */
export function buildReminderMessage(r, shop) {
  const when = formatJpDateTime(new Date(r.startAt));
  const changeUrl = r.changeUrl || shop.bookingUrl;
  const rows = [row("日時", when), row("メニュー", r.menu || "—")];
  if (r.staff) rows.push(row("担当", r.staff));

  return {
    type: "flex",
    altText: `【明日のご予約】${when} ${r.menu}（${shop.name}）`,
    contents: {
      type: "bubble",
      size: "kilo",
      header: {
        type: "box",
        layout: "vertical",
        paddingAll: "16px",
        backgroundColor: ACCENT,
        contents: [
          { type: "text", text: "明日のご予約のお知らせ", color: "#FFFFFF", weight: "bold", size: "md" },
          { type: "text", text: shop.name, color: "#E6F4EC", size: "xs", margin: "sm" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "md",
        paddingAll: "16px",
        contents: [
          { type: "text", text: `${r.customerName} 様`, size: "sm", color: "#222222" },
          { type: "text", text: "明日のご来店をお待ちしております。", size: "sm", color: "#555555", wrap: true },
          { type: "separator", margin: "md" },
          { type: "box", layout: "vertical", spacing: "sm", margin: "md", contents: rows },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "12px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: ACCENT,
            height: "sm",
            action: { type: "uri", label: "予約の変更・キャンセル", uri: changeUrl },
          },
          {
            type: "text",
            text: `ご不明な点はお電話で（${shop.phone}）`,
            size: "xxs",
            color: "#8A8F98",
            align: "center",
            wrap: true,
            margin: "sm",
          },
        ],
      },
    },
  };
}

// ---------------------------------------------------------------- reminder/run.ts

/** 同じ予約には同じ値になる UUID（X-Line-Retry-Key 用。やり直しても二重に届かない） */
export async function retryKeyFor(key) {
  let h;
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
    h = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    // subtle が使えない環境（http の別ホストなど）では、簡単なハッシュで代わりにする
    let x = 0x811c9dc5;
    h = "";
    for (let round = 0; round < 8; round++) {
      for (const ch of key + round) x = Math.imul(x ^ ch.charCodeAt(0), 16777619) >>> 0;
      h += x.toString(16).padStart(8, "0");
    }
  }
  return [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), ((parseInt(h[16], 16) & 3) | 8).toString(16) + h.slice(17, 20), h.slice(20, 32)].join("-");
}
