// 社内マニュアル AI チャット（お試しモード）の中身を、ブラウザで動くように移したもの。
// もとの Python（manual_qa/ の tokenizer.py・synonyms.py・documents.py・index.py・masking.py・
// schema.py・backends/mock.py・answerer.py）と同じ手順・同じ数字で動かす。AI は呼ばない。

// ---------------------------------------------------------------- tokenizer.py
const ASCII_RUN = /^[a-z0-9]+$/;
const JA_RUN = /[぀-ゟ゠-ヿ㐀-䶿一-鿿々ー]+/g;
const HIRAGANA_ONLY = /^[぀-ゟー]+$/;
const TOKEN_SPLIT = /([a-z0-9]+)/;

export function normalize(text) {
  return (text || '').normalize('NFKC').toLowerCase();
}

function jaNgrams(run, sizes) {
  if (run.length === 1) return HIRAGANA_ONLY.test(run) ? [] : [run];
  const out = [];
  for (const n of sizes) {
    for (let i = 0; i < run.length - n + 1; i++) {
      const gram = run.slice(i, i + n);
      if (!HIRAGANA_ONLY.test(gram)) out.push(gram);
    }
  }
  return out;
}

export function tokenize(text, sizes = [2, 3]) {
  const s = normalize(text);
  const tokens = [];
  for (const piece of s.split(TOKEN_SPLIT)) {
    if (!piece) continue;
    if (ASCII_RUN.test(piece)) { tokens.push(piece); continue; }
    for (const run of piece.match(JA_RUN) || []) tokens.push(...jaNgrams(run, sizes));
  }
  return tokens;
}

// ---------------------------------------------------------------- synonyms.py
export const DEFAULT_GROUPS = [
  ['有給', '有休', '年休', '年次有給休暇', '有給休暇'],
  ['経費', '立替', '立て替え', '経費精算', '精算'],
  ['交通費', '旅費', '電車代', '運賃'],
  ['領収書', 'レシート', '領収証'],
  ['パソコン', 'pc', '端末', 'ノートpc'],
  ['パスワード', 'pw', '暗証'],
  ['在宅勤務', 'リモートワーク', 'テレワーク', '在宅'],
  ['残業', '時間外労働', '時間外勤務'],
  ['遅刻', '遅れる', '遅れて'],
  ['休む', '欠勤', '休み'],
  ['社員証', '入館証', 'idカード'],
  ['出張', '出張旅費'],
  ['日当', '出張手当'],
  ['usb', 'usbメモリ', '外部記憶媒体'],
  ['給料', '給与', '賃金'],
  ['いつまで', '期限', '締め切り', '締切'],
];

export function synonymVariants(question, groups = null, limit = 12) {
  const q = normalize(question);
  const out = [q];
  for (const group of groups ?? DEFAULT_GROUPS) {
    const words = [...new Set(group.map(normalize))].sort((a, b) => b.length - a.length);
    const hit = words.find((w) => q.includes(w));
    if (hit === undefined) continue;
    for (const alt of words) {
      if (alt !== hit && out.length < limit) out.push(q.split(hit).join(alt));
    }
  }
  return out;
}

export function expand(question, groups = null) {
  const q = normalize(question);
  const extra = [];
  for (const group of groups ?? DEFAULT_GROUPS) {
    const words = group.map(normalize);
    const present = words.filter((w) => q.includes(w));
    if (present.length) {
      for (const w of words) {
        if (!q.includes(w) && !extra.includes(w) && !present.some((p) => w.includes(p))) extra.push(w);
      }
    }
  }
  return extra;
}

// ---------------------------------------------------------------- documents.py
const MAX_CHARS = 450;
const OVERLAP_CHARS = 120;
const MD_HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const DEPARTMENT = /(?:担当部署|担当|問い合わせ先|お問い合わせ)\s*[:：]\s*([^\s（(、。]+)/;
const PDF_HEADING = /^(第[0-9０-９一二三四五六七八九十百]+[条章節]|■|◆|【|[0-9０-９]+[.．]\s)/;
const SENTENCE_END = /(?<=[。！？!?])/;
const PDF_WRAP_CHARS = 36;

export function chunkLabel(c) {
  const s = c.title + (c.heading && c.heading !== c.title ? ` › ${c.heading}` : '');
  return s + (c.page ? ` p.${c.page}` : '');
}

function splitParagraphs(text) {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}

function splitLong(paragraph, maxChars) {
  if (paragraph.length <= maxChars) return [paragraph];
  const pieces = [];
  let buf = '';
  for (const sentence of paragraph.split(SENTENCE_END).filter(Boolean)) {
    if (buf && buf.length + sentence.length > maxChars) { pieces.push(buf); buf = ''; }
    buf += sentence;
    while (buf.length > maxChars) { pieces.push(buf.slice(0, maxChars)); buf = buf.slice(maxChars); }
  }
  if (buf) pieces.push(buf);
  return pieces;
}

function overlapTail(text, limit) {
  const i = text.lastIndexOf('\n\n');
  const lastPara = i === -1 ? text : text.slice(i + 2);
  if (lastPara.length <= limit) return lastPara;
  const sentences = lastPara.split(SENTENCE_END).filter((s) => s.trim());
  const tail = sentences.length ? sentences[sentences.length - 1].trim() : '';
  return tail.length <= limit ? tail : tail.slice(-limit);
}

function pack(paragraphs, maxChars = MAX_CHARS, overlap = OVERLAP_CHARS) {
  const pieces = [];
  for (const p of paragraphs) pieces.push(...splitLong(p, maxChars));
  const chunks = [];
  let buf = [];
  let size = 0;
  for (const p of pieces) {
    if (buf.length && size + p.length > maxChars) {
      chunks.push(buf.join('\n\n'));
      const tail = overlap ? overlapTail(chunks[chunks.length - 1], overlap) : '';
      buf = tail && tail !== p ? [tail] : [];
      size = tail.length;
    }
    buf.push(p);
    size += p.length;
  }
  if (buf.length) chunks.push(buf.join('\n\n'));
  return chunks;
}

function findDepartment(text) {
  const m = DEPARTMENT.exec(text);
  return m ? m[1] : '';
}

function stem(file) { return file.replace(/\.[^.]+$/, ''); }

function addChunk(doc, heading, text, page = null) {
  const n = doc.chunks.length + 1;
  doc.chunks.push({ id: `${doc.file}#${n}`, file: doc.file, title: doc.title, heading, text: text.trim(), page,
                    department: doc.department });
}

function splitLines(text) {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function parseMarkdown(text, file) {
  let title = '';
  const stack = [];
  const sections = [];
  const lines = [];
  const flush = () => {
    const body = lines.join('\n').trim();
    if (body) {
      const heading = stack.slice(1).filter(Boolean).join(' › ') || (stack.length ? stack[0] : '');
      sections.push([heading, splitParagraphs(body)]);
    }
    lines.length = 0;
  };
  let inCode = false;
  for (const line of splitLines(text)) {
    if (line.trim().startsWith('```')) inCode = !inCode;
    const m = inCode ? null : MD_HEADING.exec(line);
    if (m) {
      flush();
      const level = m[1].length, name = m[2].trim();
      if (level === 1 && !title) title = name;
      stack.length = Math.min(stack.length, level - 1);
      while (stack.length < level - 1) stack.push('');
      stack.push(name);
    } else {
      lines.push(line);
    }
  }
  flush();
  title = title || stem(file);
  const doc = { file, title, kind: 'md', department: findDepartment(text), chunks: [] };
  for (const [heading, paragraphs] of sections) {
    for (let body of pack(paragraphs)) {
      body = body.replace(/\*\*(.+?)\*\*/g, '$1');
      addChunk(doc, heading !== title ? heading : '', body);
    }
  }
  return doc;
}

export function parsePdfPages(pages, file) {
  const firstLines = splitLines(pages[0] || '').map((l) => l.trim()).filter(Boolean);
  const title = firstLines.length && firstLines[0].length <= 40 ? firstLines[0] : stem(file);
  const doc = { file, title, kind: 'pdf', department: findDepartment(pages.join('\n')), chunks: [] };
  let heading = '';
  pages.forEach((pageText, idx) => {
    const pageNo = idx + 1;
    const sections = [];
    let current = [];
    for (const raw of splitLines(pageText)) {
      const line = raw.trim();
      if (!line || (pageNo === 1 && line === title)) continue;
      if (PDF_HEADING.test(line) && line.length <= 40) {
        if (current.length) sections.push([heading, current]);
        heading = line; current = [];
      } else {
        current.push(line);
      }
    }
    if (current.length) sections.push([heading, current]);
    for (const [secHeading, secLines] of sections) {
      let joined = '';
      for (const ln of secLines) {
        const wraps = ln.length >= PDF_WRAP_CHARS && !/[。：:]$/.test(ln);
        joined += ln + (wraps ? '' : '\n');
      }
      const paragraphs = joined.split('\n').map((p) => p.trim()).filter(Boolean);
      for (const body of pack(paragraphs)) addChunk(doc, secHeading, body.split('\n\n').join('\n'), pageNo);
    }
  });
  return doc;
}

export function loadDocuments(files) {
  const docs = [];
  for (const f of [...files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))) {
    const doc = f.kind === 'pdf' ? parsePdfPages(f.pages, f.file) : parseMarkdown(f.text, f.file);
    if (doc.chunks.length) docs.push(doc);
  }
  return docs;
}

function docSummary(d) {
  const pages = Math.max(0, ...d.chunks.map((c) => c.page || 0));
  return { file: d.file, title: d.title, kind: d.kind, department: d.department, chunks: d.chunks.length,
           pages: pages || null };
}

// ---------------------------------------------------------------- index.py
const SYNONYM_WEIGHT = 0.5;
const KANA_MIXED_WEIGHT = 0.3;
const HAS_HIRAGANA = /[぀-ゟ]/;
const QUESTION_WORDS = ['教えてください', '教えて', '知りたい', 'どうすれば', 'どうしたら', 'どうやって', 'いくら', 'いつまで', 'いつ',
  'どこ', 'ですか', 'ますか', 'でしょうか', 'いいですか', 'について', '場合', '必要'];
const isAscii = (s) => /^[\x00-\x7F]*$/.test(s);

export function stripQuestionWords(question) {
  for (const w of QUESTION_WORDS) question = question.split(w).join(' ');
  return question;
}

function counter(tokens) {
  const m = new Map();
  for (const t of tokens) m.set(t, (m.get(t) || 0) + 1);
  return m;
}

export class BM25Index {
  constructor(chunks, documents = [], { synonymGroups = null, k1 = 1.5, b = 0.75, builtAt = null } = {}) {
    this.chunks = chunks;
    this.documents = documents;
    this.synonymGroups = synonymGroups;
    this.k1 = k1; this.b = b;
    this.builtAt = builtAt ?? Date.now() / 1000;
    this.tf = chunks.map((c) => counter(tokenize(BM25Index.searchable(c))));
    this.len = this.tf.map((tf) => [...tf.values()].reduce((a, v) => a + v, 0));
    this.avg = this.len.length ? this.len.reduce((a, v) => a + v, 0) / this.len.length : 0;
    const df = new Map();
    for (const tf of this.tf) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    const n = chunks.length;
    this.idf = new Map();
    for (const [t, d] of df) this.idf.set(t, Math.log(1 + (n - d + 0.5) / (d + 0.5)));
  }

  static searchable(c) { return `${c.title}\n${c.heading}\n${c.heading}\n${c.text}`; }

  static fromFiles(files) {
    const docs = loadDocuments(files);
    const groups = DEFAULT_GROUPS.map((g) => [...g]);
    return new BM25Index(docs.flatMap((d) => d.chunks), docs.map(docSummary), { synonymGroups: groups });
  }

  queryWeights(question) {
    const weights = new Map();
    for (const t of tokenize(stripQuestionWords(question))) weights.set(t, HAS_HIRAGANA.test(t) ? KANA_MIXED_WEIGHT : 1.0);
    for (const word of expand(question, this.synonymGroups)) {
      for (const t of tokenize(word)) if (!weights.has(t)) weights.set(t, SYNONYM_WEIGHT);
    }
    return weights;
  }

  coverageBase(weights) {
    let content = new Set([...weights.keys()].filter((t) => !HAS_HIRAGANA.test(t) && (t.length <= 2 || isAscii(t))));
    if (!content.size) content = new Set(weights.keys());
    let base = new Set([...content].filter((t) => weights.get(t) === 1.0));
    if (!base.size) base = content;
    const unseen = Math.log(1 + (this.chunks.length + 0.5) / 0.5);
    let sum = 0;
    for (const t of base) sum += this.idf.has(t) ? this.idf.get(t) : unseen;
    return [content, sum || 1.0];
  }

  search(question, k = 4) {
    const weights = this.queryWeights(question);
    if (!weights.size || !this.chunks.length) return [];
    const [content, baseIdf] = this.coverageBase(weights);
    const hits = [];
    this.tf.forEach((tf, i) => {
      let score = 0, matchedIdf = 0;
      const norm = this.k1 * (1 - this.b + this.b * this.len[i] / (this.avg || 1));
      for (const [t, w] of weights) {
        const f = tf.get(t);
        if (!f) continue;
        const idf = this.idf.get(t);
        score += w * idf * f * (this.k1 + 1) / (f + norm);
        if (content.has(t)) matchedIdf += idf * w;
      }
      if (score > 0) hits.push({ chunk: this.chunks[i], score, coverage: Math.min(1.0, matchedIdf / baseIdf) });
    });
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, k);
  }

  unionCoverage(question, hits) {
    if (!hits.length) return 0.0;
    const seen = new Set();
    for (const h of hits) for (const t of tokenize(BM25Index.searchable(h.chunk))) seen.add(t);
    let best = 0.0;
    for (const variant of synonymVariants(question, this.synonymGroups)) {
      const weights = this.queryWeights(variant);
      const [content, baseIdf] = this.coverageBase(weights);
      let matched = 0;
      for (const t of content) if (seen.has(t)) matched += (this.idf.get(t) || 0) * weights.get(t);
      best = Math.max(best, Math.min(1.0, matched / baseIdf));
    }
    return best;
  }
}

// ---------------------------------------------------------------- masking.py
const MASK_RULES = [
  ['[メール]', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu],
  ['[電話]', /(?<![\p{Nd}-])(?:0\p{Nd}{1,4}-\p{Nd}{1,4}-\p{Nd}{3,4}|0\p{Nd}{9,10}|\+81[- ]?\p{Nd}{1,4}-\p{Nd}{1,4}-\p{Nd}{3,4})(?![\p{Nd}-])/gu],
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
  for (const [label, re] of MASK_RULES) {
    let n = 0;
    text = text.replace(re, () => { n++; return label; });
    if (n) counts[label] = (counts[label] || 0) + n;
  }
  return [text, counts];
}

function mergeCounts(...all) {
  const out = {};
  for (const c of all) for (const [k, v] of Object.entries(c)) out[k] = (out[k] || 0) + v;
  return out;
}

// ---------------------------------------------------------------- schema.py
export const CONFIDENCES = ['高', '中', '低'];
export const NOT_FOUND_PHRASE = '資料には書かれていません';
export const JSON_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    citations: { type: 'array', items: { type: 'integer' } },
    confidence: { type: 'string', enum: CONFIDENCES },
  },
  required: ['answer', 'citations', 'confidence'],
  additionalProperties: false,
};

export class ValidationError extends Error {}

function markersIn(text) {
  const seen = [];
  for (const m of text.matchAll(/\[(\d{1,2})\]/g)) {
    const n = Number(m[1]);
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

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

export function parseAnswer(text, nExcerpts) {
  const data = extractJson(text);
  const missing = ['answer', 'citations', 'confidence'].filter((f) => !(f in data));
  if (missing.length) throw new ValidationError(`項目が足りません: ${missing.join(', ')}`);
  const answer = data.answer;
  if (typeof answer !== 'string' || !answer.trim()) throw new ValidationError('answer が空か、文字列ではありません');
  if (!CONFIDENCES.includes(data.confidence)) {
    throw new ValidationError(`confidence は ${CONFIDENCES.join('/')} のどれかにしてください（受け取った値: ${data.confidence}）`);
  }
  const raw = data.citations;
  if (!Array.isArray(raw) || raw.some((c) => !Number.isInteger(c))) {
    throw new ValidationError('citations は抜粋の番号（整数）の配列にしてください');
  }
  const markers = markersIn(answer);
  const outOfRange = [...new Set([...raw, ...markers].filter((c) => !(c >= 1 && c <= nExcerpts)))].sort((a, b) => a - b);
  if (outOfRange.length) {
    throw new ValidationError(`渡していない抜粋の番号が出典になっています: [${outOfRange.join(', ')}]（使えるのは 1〜${nExcerpts}）`);
  }
  const citations = [...new Set([...raw, ...markers])].sort((a, b) => a - b);
  if (citations.length && !markers.length) throw new ValidationError('answer の中に [1] のような出典の番号を付けてください');
  if (!citations.length && !answer.includes(NOT_FOUND_PHRASE)) {
    throw new ValidationError(`出典がないときは、answer を「${NOT_FOUND_PHRASE}。…に確認してください」にしてください`);
  }
  return { answer: answer.trim(), citations, confidence: data.confidence };
}

// ---------------------------------------------------------------- backends/mock.py
export const MOCK_PREFIX = '【お試しモード】AI は使わず、資料から質問に近い文を抜き出しました。';
const SPLIT = /(?<=[。！？])|\n/;
const MD_MARKS = /^\s*(?:[-*・●]|\d+[.)．])\s*|\*\*|`/g;

function sentences(text) {
  const out = [];
  for (let s of text.split(SPLIT)) {
    s = (s || '').replace(MD_MARKS, '').trim();
    if (s.startsWith('|')) {
      const cells = s.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => [...c].every((ch) => '-: '.includes(ch)))) continue;
      s = cells.filter(Boolean).join('：');
    }
    if (s.length >= 6) out.push(s);
  }
  return out;
}

export function bestSentences(question, text, limit = 2) {
  const weights = new Map();
  for (const t of tokenize(question)) weights.set(t, 1.0);
  for (const w of expand(question)) for (const t of tokenize(w)) if (!weights.has(t)) weights.set(t, 0.5);
  const scored = [];
  sentences(text).forEach((s, i) => {
    const toks = new Set(tokenize(s));
    let score = 0;
    for (const [t, w] of weights) if (toks.has(t)) score += w;
    if (score > 0) scored.push([score, i, s]);
  });
  const top = scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, limit);
  return top.sort((a, b) => a[1] - b[1]).map(([score, , s]) => [score, s]);
}

/** mock の complete()。Python 版はプロンプトから質問と抜粋を読み戻すが、ここでは直接受け取る。 */
export function mockComplete(question, excerpts, contact) {
  const lines = [];
  const cited = [];
  let best = 0.0;
  for (const e of excerpts.slice(0, 2)) {
    const picked = bestSentences(question, e.text.trim(), e.n === 1 ? 2 : 1);
    if (!picked.length) continue;
    if (e.n > 1) {
      const sameDoc = e.label.split(' › ')[0] === excerpts[0].label.split(' › ')[0];
      const top = Math.max(...picked.map(([s]) => s));
      if (!((sameDoc && top >= best * 0.8) || top > best)) continue;
    }
    best = Math.max(best, ...picked.map(([s]) => s));
    for (const [, sentence] of picked) lines.push(`・${sentence} [${e.n}]`);
    cited.push(e.n);
  }
  if (!lines.length) {
    return JSON.stringify({ answer: `${NOT_FOUND_PHRASE}。${contact || '担当部署'}に確認してください。`, citations: [], confidence: '低' });
  }
  const answer = MOCK_PREFIX + '\n' + lines.join('\n') + '\n正しい答えかどうかは、出典を開いて確かめてください。';
  return JSON.stringify({ answer, citations: cited, confidence: best >= 4 ? '中' : '低' });
}

// ---------------------------------------------------------------- prompt.py（送る内容の表示用）
const escAttr = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' }[c]));

export function buildUserPrompt(question, excerpts, contact) {
  const parts = [`<question>\n${question.trim()}\n</question>`, `<contact>${escAttr(contact)}</contact>`, '<excerpts>'];
  for (const e of excerpts) {
    parts.push(`<excerpt id="${e.n}" source="${escAttr(e.label)}" department="${escAttr(e.department)}">\n${e.text.trim()}\n</excerpt>`);
  }
  parts.push('</excerpts>');
  return '次の抜粋だけを根拠に、質問に答えてください。\n\n' + parts.join('\n');
}

// ---------------------------------------------------------------- answerer.py
export const MIN_COVERAGE = 0.3;
export const TOP_K = 4;
export const CONTACT = '総務部';

function citation(hits, n) {
  const c = hits[n - 1].chunk;
  return { n, label: chunkLabel(c), file: c.file, title: c.title, heading: c.heading, page: c.page,
           department: c.department, text: c.text };
}

/** ManualQA.ask() と同じ流れ。戻り値は Web の /api/ask と同じ形（＋表示用の sent_prompt / raw_output）。 */
export function ask(index, question, { maskPii = true, maskWords = [], maxRetries = 2 } = {}) {
  if (!question || !question.trim()) throw new ValidationError('質問が空です');
  question = question.trim();
  if ([...question].length > 500) throw new ValidationError('質問は 500 文字以内にしてください');
  const hits = index.search(question, TOP_K);
  const coverage = index.unionCoverage(question, hits);
  if (coverage < MIN_COVERAGE) {
    return {
      question, answer: `${NOT_FOUND_PHRASE}。${CONTACT}に確認してください。`, citations: [], confidence: '低', found: false,
      retrieved: [], meta: { mode: 'mock', attempts: 0, masked: {}, skipped_ai: true },
      debug: { coverage, top: hits.map((h) => ({ label: chunkLabel(h.chunk), score: h.score })) },
    };
  }
  const excerpts = [];
  let counts = {};
  hits.forEach((h, i) => {
    let text = h.chunk.text;
    if (maskPii) { let c; [text, c] = mask(text, maskWords); counts = mergeCounts(counts, c); }
    excerpts.push({ n: i + 1, label: chunkLabel(h.chunk), department: h.chunk.department, text });
  });
  const sentPrompt = buildUserPrompt(question, excerpts, CONTACT);
  let lastError = '';
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const raw = mockComplete(question, excerpts, CONTACT);
    let answer;
    try { answer = parseAnswer(raw, excerpts.length); } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      lastError = e.message;
      continue;
    }
    return {
      question, answer: answer.answer, citations: answer.citations.map((n) => citation(hits, n)),
      confidence: answer.confidence, found: answer.citations.length > 0,
      retrieved: hits.map((h, i) => ({ ...citation(hits, i + 1), score: Math.round(h.score * 100) / 100,
                                        cited: answer.citations.includes(i + 1) })),
      meta: { mode: 'mock', attempts: attempt, masked: counts, skipped_ai: false },
      sent_prompt: sentPrompt, raw_output: raw, debug: { coverage },
    };
  }
  throw new Error(`${maxRetries + 1} 回試しましたが、決めた形の出力になりませんでした（最後の理由: ${lastError}）`);
}
