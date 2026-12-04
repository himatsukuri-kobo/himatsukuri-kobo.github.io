// 問い合わせアシスタント（お試しモード）の中身を、ブラウザで動くように移したもの。
// もとの Python（inquiry_assistant/ の masking.py・schema.py・prompt.py・samples.py・backends/mock.py・
// classifier.py）と同じ手順で動かす。AI は呼ばない。
import { SAMPLES, MOCK_RESULTS } from './samples-data.js';

export { SAMPLES };

// ---------------------------------------------------------------- masking.py
const D = '\\p{Nd}'; // Python の \d と同じく、全角数字なども数字として扱う
const RULES = [
  ['[メール]', new RegExp('[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}', 'gu')],
  ['[URL]', new RegExp('https?://[^\\s\\u3000]+', 'gu')],
  ['[カード番号]', new RegExp(`(?<!${D})(?:${D}{4}[- ]?){3}${D}{4}(?!${D})`, 'gu')],
  ['[郵便番号]', new RegExp(`(?:〒\\s?)?(?<![${D}-])${D}{3}-${D}{4}(?![${D}-])`, 'gu')],
  ['[電話]', new RegExp(`(?<!${D})(?:0${D}{1,4}-${D}{1,4}-${D}{3,4}|0${D}{9,10})(?!${D})`, 'gu')],
];

export function mask(text, extraWords = []) {
  const counts = {};
  for (let word of extraWords || []) {
    word = word.trim();
    if (word && text.includes(word)) {
      counts['[伏せ字]'] = (counts['[伏せ字]'] || 0) + text.split(word).length - 1;
      text = text.split(word).join('[伏せ字]');
    }
  }
  for (const [label, re] of RULES) {
    let n = 0;
    text = text.replace(re, () => { n++; return label; });
    if (n) counts[label] = (counts[label] || 0) + n;
  }
  return [text, counts];
}

// ---------------------------------------------------------------- schema.py
export const CATEGORIES = ['予約', '料金', 'クレーム', '採用', '営業', 'その他'];
export const URGENCIES = ['高', '中', '低'];
export const FIELDS = ['category', 'urgency', 'summary', 'reply_draft', 'reason'];
export const JSON_SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: CATEGORIES },
    urgency: { type: 'string', enum: URGENCIES },
    summary: { type: 'string' },
    reply_draft: { type: 'string' },
    reason: { type: 'string' },
  },
  required: FIELDS,
  additionalProperties: false,
};

export class ValidationError extends Error {}

function extractJson(text) {
  if (typeof text !== 'string' || !text.trim()) throw new ValidationError('出力が空です');
  let s = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(s);
  if (m) s = m[1];
  let data;
  try { data = JSON.parse(s); } catch {
    const start = s.indexOf('{'), end = s.lastIndexOf('}');
    if (start === -1 || end <= start) throw new ValidationError('JSON が見つかりません');
    try { data = JSON.parse(s.slice(start, end + 1)); } catch (e) { throw new ValidationError(`JSON として読めません: ${e.message}`); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ValidationError('JSON がオブジェクトではありません');
  return data;
}

/** validate() と同じ確かめ方。合格した項目の一覧（画面に出す用）も返す。 */
export function parse(text) {
  const data = extractJson(text);
  const missing = FIELDS.filter((f) => !(f in data));
  if (missing.length) throw new ValidationError(`項目が足りません: ${missing.join(', ')}`);
  for (const f of FIELDS) {
    if (typeof data[f] !== 'string' || !data[f].trim()) throw new ValidationError(`${f} が空か、文字列ではありません`);
  }
  if (!CATEGORIES.includes(data.category)) {
    throw new ValidationError(`category は ${CATEGORIES.join('/')} のどれかにしてください（受け取った値: ${data.category}）`);
  }
  if (!URGENCIES.includes(data.urgency)) {
    throw new ValidationError(`urgency は ${URGENCIES.join('/')} のどれかにしてください（受け取った値: ${data.urgency}）`);
  }
  return Object.fromEntries(FIELDS.map((f) => [f, data[f].trim()]));
}

// ---------------------------------------------------------------- prompt.py
export function buildUserPrompt(inquiry) {
  return `次の問い合わせを分類し、返信の下書きを作ってください。\n\n<inquiry>\n${inquiry.trim()}\n</inquiry>`;
}

// ---------------------------------------------------------------- samples.py / backends/mock.py
export function normalize(text) {
  return text.replace(/\r\n/g, '\n').trim().split(/\r\n|\r|\n/).map((ln) => ln.trimEnd()).join('\n');
}

const KEYWORDS = [
  ['クレーム', ['苦情', '不満', 'ひどい', '返金', '壊れ', '納得', '残念', '改善']],
  ['採用', ['応募', '求人', 'アルバイト', '採用', '面接', '履歴書']],
  ['営業', ['ご提案', 'ご紹介', 'サービスのご案内', '導入', '広告', '提携']],
  ['予約', ['予約', 'キャンセル', '空き', '日程', '変更']],
  ['料金', ['料金', '価格', '見積', '支払', '請求', 'いくら', '費用']],
];
const URGENT = ['至急', '急ぎ', '今日', '本日', '明日', 'すぐ', '返金'];

const TABLE = new Map();
for (const s of SAMPLES) {
  if (s.id in MOCK_RESULTS) {
    // 伏せ字にしたあとの文でも同じ結果を返せるよう、両方を登録しておく
    TABLE.set(normalize(s.text), MOCK_RESULTS[s.id]);
    TABLE.set(normalize(mask(s.text)[0]), MOCK_RESULTS[s.id]);
  }
}

function ruleBased(text) {
  const found = KEYWORDS.find(([, words]) => words.some((w) => text.includes(w)));
  const category = found ? found[0] : 'その他';
  let urgency;
  if (category === '営業') urgency = '低';
  else if (URGENT.some((w) => text.includes(w)) || category === 'クレーム') urgency = '高';
  else urgency = '中';
  const firstLine = text.split(/\r\n|\r|\n/).map((l) => l.trim()).find(Boolean) || '（本文なし）';
  return {
    category,
    urgency,
    summary: `（お試しモードの簡易判定）${[...firstLine].slice(0, 60).join('')}`,
    reply_draft: 'お問い合わせいただき、ありがとうございます。\n内容を確認のうえ、【返信の目安：◯日】までにご連絡いたします。\n今しばらくお待ちください。\n\nひまつくり工房 担当',
    reason: 'お試しモードのため、キーワードで簡単に判定しました。実際の判定は api / cli モードで行います。',
  };
}

/** MockBackend.complete()：プロンプトから問い合わせを取り出し、決まった結果かキーワード判定の JSON 文字列を返す。 */
export function mockComplete(user) {
  const m = /<inquiry>\n?([\s\S]*?)\n?<\/inquiry>/.exec(user);
  const inquiry = m ? m[1] : user;
  const hit = TABLE.get(normalize(inquiry));
  return { raw: JSON.stringify(hit ?? ruleBased(inquiry)), fixed: Boolean(hit) };
}

// ---------------------------------------------------------------- classifier.py
export function classify(inquiry, { maskPii = false, maskWords = [], maxRetries = 2 } = {}) {
  if (!inquiry || !inquiry.trim()) throw new ValidationError('問い合わせの本文が空です');
  let counts = {};
  if (maskPii) [inquiry, counts] = mask(inquiry, maskWords);
  const user = buildUserPrompt(inquiry);
  let lastError = '';
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const { raw, fixed } = mockComplete(user);
    let c;
    try { c = parse(raw); } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      lastError = e.message;
      continue;
    }
    return { ...c, meta: { mode: 'mock', attempts: attempt, masked: counts }, sent_text: inquiry,
             sent_prompt: user, raw_output: raw, fixed_result: fixed };
  }
  throw new Error(`${maxRetries + 1} 回試しましたが、決めた形の出力になりませんでした（最後の理由: ${lastError}）`);
}
