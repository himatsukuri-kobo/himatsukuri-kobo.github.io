// 画面の動き（もとの templates/index.html のスクリプトと同じ）。
// fetch('/api/classify') の代わりに、下の「にせのサーバー」を呼ぶ。少し待ち時間を入れて、本物のように見せる。
import { SAMPLES, CATEGORIES, URGENCIES, classify } from './engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = {
  async classify({ text, mask, mask_words }) {
    await sleep(250 + Math.random() * 350);
    const words = String(mask_words || '').split(',').filter((w) => w.trim());
    return classify(String(text || ''), { maskPii: Boolean(mask), maskWords: words });
  },
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const EMPTY = '<h2>② 結果</h2><p class="empty">左で問い合わせを選ぶか貼り付けて、ボタンを押してください。</p>';

$('sample').insertAdjacentHTML('beforeend', SAMPLES.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join(''));
$('sample').addEventListener('change', (e) => {
  const s = SAMPLES.find((x) => x.id === e.target.value);
  $('text').value = s ? s.text : '';
});

function checkHtml(d) {
  const pretty = JSON.stringify(JSON.parse(d.raw_output), null, 2);
  return `<details class="check"><summary>出力の検証（JSON Schema）と、AI に送る内容（お試しモードでは送信していません）</summary>
    <ul>
      <li>JSON として読める</li>
      <li>5つの項目（category・urgency・summary・reply_draft・reason）がそろい、どれも空ではない</li>
      <li>category が ${esc(CATEGORIES.join('／'))} のどれか</li>
      <li>urgency が ${esc(URGENCIES.join('／'))} のどれか</li>
    </ul>
    <div>${d.fixed_result ? '同梱サンプルの決まった結果を返しました' : 'サンプル以外の文なので、キーワードで簡単に判定しました'}（形が崩れていたら理由を添えて最大2回やり直します）</div>
    <pre>${esc(pretty)}</pre>
    <div style="margin-top:8px">AI に送る文（伏せ字のあと）</div>
    <pre>${esc(d.sent_prompt)}</pre>
  </details>`;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* 下の方法で */ }
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
}

async function run() {
  const btn = $('run'); btn.disabled = true;
  $('out').innerHTML = '<h2>② 結果</h2><p class="empty">処理しています…</p>';
  try {
    const d = await api.classify({ text: $('text').value, mask: $('mask').checked, mask_words: $('maskWords').value });
    const masked = Object.entries(d.meta.masked).map(([k, v]) => `${k}×${v}`).join('、') || 'なし';
    $('out').innerHTML = `<h2>② 結果</h2>
      <div class="tags"><span class="tag">${esc(d.category)}</span><span class="tag u-${esc(d.urgency)}">緊急度: ${esc(d.urgency)}</span></div>
      <dl>
        <dt>要約</dt><dd>${esc(d.summary)}</dd>
        <dt>判断の理由</dt><dd>${esc(d.reason)}</dd>
        <dt>返信の下書き <button class="copy" id="copy">コピー</button></dt><dd><pre class="draft" id="draft">${esc(d.reply_draft)}</pre></dd>
      </dl>
      <p class="meta">モード: ${esc(d.meta.mode)}（お試し） ／ 試行: ${d.meta.attempts} 回 ／ 伏せた項目: ${esc(masked)}</p>
      ${checkHtml(d)}`;
    const copyBtn = $('copy');
    copyBtn.onclick = async () => {
      await copyText($('draft').textContent);
      copyBtn.textContent = 'コピーしました'; copyBtn.classList.add('done');
      setTimeout(() => { copyBtn.textContent = 'コピー'; copyBtn.classList.remove('done'); }, 1500);
    };
    if (innerWidth <= 800) $('out').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    $('out').innerHTML = `<h2>② 結果</h2><p class="error">${esc(e.message)}</p>`;
  } finally { btn.disabled = false; }
}
$('run').addEventListener('click', run);

function pick(id, auto) {
  if (!SAMPLES.some((s) => s.id === id)) return;
  $('sample').value = id;
  $('sample').dispatchEvent(new Event('change'));
  if (auto) run();
}

$('resetDemo').onclick = () => {
  $('sample').value = ''; $('text').value = ''; $('mask').checked = true; $('maskWords').value = '';
  $('out').innerHTML = EMPTY; $('run').disabled = false;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
};

// 深いリンク: #/sample/<サンプルのID> でそのサンプルを選んで実行する（例: #/sample/03_complaint_service）
// 撮影用に、もとの画面と同じ ?sample=<id>&auto=1 も使える
function fromHash() {
  const m = /^#\/sample\/([\w-]+)$/.exec(location.hash);
  if (m) pick(m[1], true);
}
addEventListener('hashchange', fromHash);
const q = new URLSearchParams(location.search);
if (q.get('sample')) pick(q.get('sample'), Boolean(q.get('auto')));
fromHash();
