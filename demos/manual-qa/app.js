// 画面の動き（もとの templates/index.html のスクリプトと同じ）。
// fetch('/api/...') の代わりに、下の「にせのサーバー」を呼ぶ。少し待ち時間を入れて、本物のように見せる。
import { BM25Index, ask as answerQuestion } from './engine.js';
import { SOURCE_FILES } from './docs-data.js';

const SAMPLE_QUESTIONS = [
  '有給は何日前までに申請すればいいですか？',
  '立て替えた交通費の精算期限はいつまで？',
  '出張の日当はいくらですか？',
  '私物のUSBメモリを使ってもいいですか？',
  '社員証をなくしました。どうすればいいですか？',
  '社員旅行の行き先はどこですか？',
];

// ---- にせのサーバー（/api/docs・/api/reindex・/api/ask） ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const latency = (min = 150, max = 400) => sleep(min + Math.random() * (max - min));
let index = null;

function docsPayload() {
  return { documents: index.documents, chunks: index.chunks.length, built_at: index.builtAt, docs_dir: 'samples/docs' };
}
const api = {
  async docs() { await latency(); if (!index) index = BM25Index.fromFiles(SOURCE_FILES); return docsPayload(); },
  async reindex() { await latency(500, 800); index = BM25Index.fromFiles(SOURCE_FILES); return docsPayload(); },
  async ask(question, mask) {
    await latency(250, 600);
    if (!index) index = BM25Index.fromFiles(SOURCE_FILES);
    return answerQuestion(index, question, { maskPii: mask });
  },
};

// ---- 画面 ----
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let seq = 0;

$('examples').innerHTML = SAMPLE_QUESTIONS.map((q) => `<button type="button" data-q="${esc(q)}">${esc(q)}</button>`).join('');

function renderDocs(d) {
  $('docs').innerHTML = d.documents.map((x) => `
    <li><span class="kind ${esc(x.kind)}">${esc(x.kind.toUpperCase())}</span>
      <div><div class="doc-title">${esc(x.title)}</div>
      <div class="doc-meta">${esc(x.file)} · ${x.chunks} か所${x.pages ? ` · ${x.pages}ページ` : ''}</div></div></li>`).join('')
    || '<li><span class="doc-meta">資料がありません</span></li>';
  const t = new Date(d.built_at * 1000);
  $('built').textContent = `${d.documents.length} 件 · ${d.chunks} か所 · 読み込み ${t.toLocaleString('ja-JP', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'})}`;
}
async function loadDocs() {
  try { renderDocs(await api.docs()); } catch (e) { $('docs').innerHTML = `<li class="error">${esc(e.message)}</li>`; }
}
$('reindex').onclick = async () => {
  const b = $('reindex'); b.disabled = true; b.textContent = '読み込み中…';
  try { renderDocs(await api.reindex()); b.textContent = '✓ 入れ直しました'; }
  catch (e) { b.textContent = '失敗しました'; alert(e.message); }
  finally { setTimeout(() => { b.disabled = false; b.textContent = '↻ 資料を入れ直す'; }, 1400); }
};

function add(html, cls) {
  const div = document.createElement('div'); div.className = `msg ${cls}`; div.innerHTML = html;
  $('thread').appendChild(div); $('thread').scrollTop = $('thread').scrollHeight; return div;
}
function logHtml(d) {
  if (d.meta.skipped_ai) return '';
  return `<details class="log"><summary>AI に送る内容と、返ってきた JSON（お試しモードでは送信していません）</summary>
      <pre>${esc(d.sent_prompt)}</pre>
      <pre>${esc(JSON.stringify(JSON.parse(d.raw_output), null, 2))}</pre>
      <div><span class="ok">✓ 形の検証に合格</span>（answer・citations・confidence がそろい、出典の番号 [n] は渡した抜粋 1〜${d.retrieved.length} の範囲）</div>
    </details>`;
}
function answerHtml(d, id) {
  const text = esc(d.answer).replace(/\[(\d{1,2})\]/g, (_, n) => `<button class="cite" data-n="${n}" data-id="${id}">${n}</button>`);
  const masked = Object.entries(d.meta.masked).map(([k, v]) => `${k}×${v}`).join('、');
  const sources = d.citations.map((c) => `
    <div class="src" id="${id}-src-${c.n}">
      <button type="button" data-toggle="${id}-src-${c.n}"><span class="num">${c.n}</span>
        <span class="lbl">${esc(c.label)}<small>${esc(c.file)}${c.department ? ' · 担当: ' + esc(c.department) : ''}</small></span>
        <span class="chev">›</span></button>
      <div class="excerpt">${esc(c.text.replace(/\n{2,}/g, '\n'))}</div>
    </div>`).join('');
  const meta = d.meta.skipped_ai
    ? '資料の中に近い箇所が見つからなかったため、AI には送っていません'
    : `AI に送った抜粋: ${d.retrieved.length} か所${masked ? ' · 伏せた項目: ' + esc(masked) : ''} · 試行 ${d.meta.attempts} 回`;
  return `<div class="card ${d.found ? '' : 'notfound'}">
      <div class="who"><b>アシスタント</b>${d.found ? `<span class="conf c-${esc(d.confidence)}">確からしさ: ${esc(d.confidence)}</span>` : ''}</div>
      <div class="answer">${text}</div>
      ${d.citations.length ? `<div class="sources"><h3>出典（押すと資料の該当部分が開きます）</h3>${sources}</div>` : ''}
      <div class="meta">${meta}</div>${logHtml(d)}</div>`;
}
function toggle(srcId, force) {
  const el = $(srcId); if (!el) return;
  const open = force ?? !el.classList.contains('open');
  el.classList.toggle('open', open);
  if (open) { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 900); }
}
$('thread').addEventListener('click', (e) => {
  const c = e.target.closest('.cite[data-n]');
  if (c) { const id = `${c.dataset.id}-src-${c.dataset.n}`; toggle(id, true); $(id)?.scrollIntoView({behavior:'smooth', block:'nearest'}); return; }
  const t = e.target.closest('[data-toggle]'); if (t) toggle(t.dataset.toggle);
});

async function ask(question) {
  question = question.trim(); if (!question) return;
  $('send').disabled = true; $('q').value = ''; autosize();
  add(`<div class="bubble">${esc(question)}</div>`, 'user');
  const wait = add('<div class="card"><div class="typing">資料を探しています…</div></div>', 'bot');
  try {
    const d = await api.ask(question, $('mask').checked);
    const id = `m${++seq}`; wait.innerHTML = answerHtml(d, id); wait.dataset.id = id;
  } catch (e) {
    wait.innerHTML = `<div class="card"><div class="error">${esc(e.message)}</div></div>`;
  } finally { $('send').disabled = false; $('thread').scrollTop = $('thread').scrollHeight; }
}
$('form').addEventListener('submit', (e) => { e.preventDefault(); ask($('q').value); });
$('q').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($('q').value); } });
function autosize() { const t = $('q'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 140) + 'px'; }
$('q').addEventListener('input', autosize);
$('examples').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-q]'); if (!b) return;
  document.body.classList.remove('drawer'); ask(b.dataset.q);
});
$('menu').onclick = () => document.body.classList.toggle('drawer');
$('scrim').onclick = () => document.body.classList.remove('drawer');

// スマートフォンの引き出し（資料の一覧）を、デモの帯とヘッダーの下から出す
function placeDrawer() {
  document.body.style.setProperty('--top', `${document.querySelector('header').getBoundingClientRect().bottom}px`);
}
addEventListener('resize', placeDrawer);
placeDrawer();

// ---- 最初の状態に戻す ----
function resetThread() {
  $('thread').innerHTML = ''; $('thread').appendChild($('welcome').content.cloneNode(true)); seq = 0;
}
$('resetDemo').onclick = async () => {
  resetThread(); $('mask').checked = true; $('q').value = ''; autosize();
  document.body.classList.remove('drawer');
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  index = null; await loadDocs();
};

// 深いリンク: #/ask?q=質問（いくつでも）&open=1 で、質問を順に送り、最後の答えの出典1を開く。
// 撮影用に、もとの画面と同じ ?q=…&open=1&drawer=1&top=1 も使える。
async function runLink(p) {
  for (const q of p.getAll('q')) await ask(q);
  if (p.get('open')) toggle(`m${seq}-src-1`, true);
  if (p.get('drawer')) document.body.classList.add('drawer');
  if (p.get('top')) $('thread').scrollTop = 0;
}
const hashParams = () => (location.hash.startsWith('#/ask?') ? new URLSearchParams(location.hash.slice(6)) : null);
addEventListener('hashchange', () => { const p = hashParams(); if (p) runLink(p); });

resetThread();
(async () => {
  await loadDocs();
  await runLink(new URLSearchParams(location.search));
  const p = hashParams(); if (p) await runLink(p);
})();
