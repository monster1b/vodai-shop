window.__vodai = '7';
/* Vodai Shop frontend */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- toast + clipboard + download ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}
async function copy(text, msg = 'Copied!') {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast(msg);
}
function download(name, text, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const csvCell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const linkFor = (i) => i.type === 'Bundle' ? `https://www.roblox.com/bundles/${i.id}` : `https://www.roblox.com/catalog/${i.id}`;
function toCsv(items) {
  const rows = [['id', 'type', 'name', 'creator', 'price', 'link']];
  items.forEach((i) => rows.push([i.id, i.type, i.name, i.creator, i.price ?? '', linkFor(i)]));
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

/* ---------- item card ---------- */
function priceText(i) {
  if (i.priceStatus && i.priceStatus !== 'Free' && i.price == null) return i.priceStatus;
  if (i.price === 0 || i.priceStatus === 'Free') return 'Free';
  if (i.price == null) return i.priceStatus || '';
  return `R$ ${Number(i.price).toLocaleString()}`;
}
function card(i, extra = '') {
  const el = document.createElement('article');
  el.className = 'item';
  el.innerHTML = `
    <div class="thumb">
      ${i.thumb ? `<img loading="lazy" src="${esc(i.thumb)}" alt="${esc(i.name)}">` : '<span class="noimg">No preview</span>'}
      <span class="tag">${esc(i.type)}</span>
    </div>
    <div class="meta">
      <div class="name" title="${esc(i.name)}">${esc(i.name)}</div>
      <div class="by">${i.creator ? 'by ' + esc(i.creator) : ''}</div>
      <div class="price">${esc(priceText(i))} ${extra}</div>
      <div class="idrow">
        <button class="idbtn" title="Click to copy ID">${esc(i.id)}</button>
        <a class="open" href="${linkFor(i)}" target="_blank" rel="noopener" title="Open on Roblox">↗</a>
      </div>
    </div>`;
  $('.idbtn', el).onclick = () => copy(String(i.id), `Copied ID ${i.id}`);
  const sb = document.createElement('button');
  sb.type = 'button';
  sb.className = 'savebtn';
  sb.dataset.key = keyOf(i);
  sb.onclick = () => toggleSave(i);
  $('.meta', el).appendChild(sb);
  paintSaveBtn(sb);
  return el;
}

/* ---------- tabs ---------- */
$$('.tab').forEach((b) => b.addEventListener('click', () => {
  $$('.tab').forEach((x) => x.classList.toggle('active', x === b));
  document.body.dataset.tab = b.dataset.tab;
  window.scrollTo({ top: 0 });
  b.scrollIntoView({ inline: 'center', block: 'nearest' });
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
}));

/* ---------- API ---------- */
async function api(path) {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(j.error || 'Something went wrong.'); err.status = r.status; throw err; }
  return j;
}
function searchUrl(q, creator, extra = {}) {
  return '/api/search?' + new URLSearchParams({ q, creator, ...extra }).toString();
}
async function searchBy(q, creator, limit = '10') {
  for (let t = 0; t < 3; t++) {
    try { return (await api(searchUrl(q, creator, { limit }))).items; }
    catch (e) {
      if (e.status !== 429 || t === 2) return [];
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  return [];
}

/* ---------- ITEM FINDER ---------- */
let results = [];
let cursor = null;
let busy = false;

/* recent searches (kept on this device, can be cleared) */
const RECENT_KEY = 'vs_recent';
function getRecent() { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } }
function setRecent(v) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(v)); } catch {} }
function addRecent(q, creator) {
  let list = getRecent().filter((r) => !(r.q === q && r.creator === creator));
  list.unshift({ q, creator });
  setRecent(list.slice(0, 8));
  renderRecent();
}
function renderRecent() {
  const list = getRecent();
  $('#recent').classList.toggle('hidden', !list.length);
  const box = $('#recentChips');
  box.innerHTML = '';
  list.forEach((r) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = [r.q, r.creator && 'by ' + r.creator].filter(Boolean).join(' ');
    b.onclick = () => { $('#q').value = r.q; $('#creator').value = r.creator; runSearch(false); };
    box.appendChild(b);
  });
}
$('#recentClear').onclick = () => { setRecent([]); renderRecent(); toast('Recent searches cleared'); };

function clearResults() {
  results = []; cursor = null;
  $('#grid').innerHTML = '';
  $('#status').textContent = '';
  $('#status').className = 'status';
  $('#resultsBar').classList.add('hidden');
  $('#loadMore').classList.add('hidden');
  $('#q').value = '';
  $('#creator').value = '';
}
$('#clearResults').onclick = clearResults;

let retryTimer = null;
function retryLater(append, tries) {
  clearTimeout(retryTimer);
  let left = 8;
  const status = $('#status');
  status.className = 'status';
  const tick = () => {
    if (left <= 0) { runSearch(append, tries); return; }
    status.textContent = `Roblox is busy right now. Trying again in ${left} second${left === 1 ? '' : 's'}...`;
    left--;
    retryTimer = setTimeout(tick, 1000);
  };
  tick();
}

async function runSearch(append = false, tries = 0) {
  if (tries === 0) clearTimeout(retryTimer);
  if (busy) return;
  const q = $('#q').value.trim();
  const creator = $('#creator').value.trim();
  const status = $('#status');
  if (!q && !creator) { status.className = 'status err'; status.textContent = 'Type an item name or a creator name.'; return; }
  busy = true;
  if (!append) {
    results = []; cursor = null; $('#grid').innerHTML = '';
    $('#grid').append(...Array.from({ length: 8 }, () => Object.assign(document.createElement('div'), { className: 'skeleton' })));
  }
  status.className = 'status'; status.textContent = '';
  $('#loadMore').classList.add('hidden');
  try {
    const params = { category: $('#category').value, sort: $('#sort').value };
    if (append && cursor) params.cursor = cursor;
    const j = await api(searchUrl(q, creator, params));
    if (!append) { $('#grid').innerHTML = ''; addRecent(q, creator); }
    j.items.forEach((i) => { results.push(i); $('#grid').appendChild(card(i)); });
    cursor = j.nextCursor;
    $('#resultsBar').classList.toggle('hidden', !results.length);
    $('#resultsInfo').textContent = `${results.length} item${results.length === 1 ? '' : 's'} found`;
    if (!results.length) status.textContent = 'No items found. Try a different spelling or fewer words.';
    $('#loadMore').classList.toggle('hidden', !cursor);
  } catch (e) {
    if (!append) $('#grid').innerHTML = '';
    if (e.status === 429 && tries < 3) {
      retryLater(append, tries + 1);
    } else {
      status.className = 'status err';
      status.textContent = e.status === 429 ? 'Roblox is still busy. Wait a little and press Search again.' : e.message;
    }
  } finally { busy = false; }
}
$('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch(false); });
$('#loadMore').addEventListener('click', () => runSearch(true));
$('#copyAllIds').onclick = () => results.length && copy(results.map((i) => i.id).join('\n'), `Copied ${results.length} IDs`);
$('#exportCsv').onclick = () => results.length && download('vodai-shop-results.csv', toCsv(results));
renderRecent();

/* ---------- SCAN IMAGES ---------- */
let workerPromise = null;
let currentLogger = null;
function getWorker() {
  if (!workerPromise) {
    workerPromise = Tesseract.createWorker('eng', 1, { logger: (m) => currentLogger && currentLogger(m) })
      .then(async (w) => { await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' }); return w; });
  }
  return workerPromise;
}

function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

/* Make the screenshot easier to read: enlarge it, grayscale, stretch contrast.
   Returns the same picture in both polarities (dark text on light and light text on dark),
   because Roblox dark mode and light mode need different treatment. */
function preprocess(img) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const scale = Math.min(2600 / Math.max(w, h), Math.max(1, 1400 / Math.min(w, h)));
  const cw = Math.round(w * scale), ch = Math.round(h * scale);
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, cw, ch);
  const data = ctx.getImageData(0, 0, cw, ch);
  const d = data.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
    d[i] = g; hist[g]++;
  }
  const total = cw * ch;
  let acc = 0, lo = 0, hi = 255, sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.02) { hi = v; break; } }
  const range = Math.max(40, hi - lo);
  const dark = sum / total < 120;
  const make = (invert) => {
    const out = document.createElement('canvas');
    out.width = cw; out.height = ch;
    const octx = out.getContext('2d');
    const od = octx.createImageData(cw, ch);
    for (let i = 0; i < d.length; i += 4) {
      let v = Math.max(0, Math.min(255, ((d[i] - lo) / range) * 255));
      if (invert) v = 255 - v;
      od.data[i] = od.data[i + 1] = od.data[i + 2] = v;
      od.data[i + 3] = 255;
    }
    octx.putImageData(od, 0, 0);
    return out;
  };
  // Tesseract reads dark text on light best, so flip dark screenshots first
  return dark ? [make(true), make(false)] : [make(false), make(true)];
}

const UI_WORDS = new Set(['buy', 'get', 'free', 'robux', 'add to cart', 'favorite', 'favorites', 'sales', 'creator', 'description', 'details', 'share', 'report', 'owned', 'try on', 'wear', 'catalog', 'avatar shop', 'limited', 'new', 'sale', 'off sale', 'price', 'by', 'verified', 'follow', 'chat', 'home', 'search', 'recommendations', 'comments', 'updated', 'created', 'type', 'genres', 'item', 'avatar', 'marketplace', 'inventory']);

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function bigrams(s) {
  const a = s.replace(/ /g, ''); const m = new Map();
  for (let i = 0; i < a.length - 1; i++) { const g = a.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}
function dice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0, ta = 0, tb = 0;
  A.forEach((v, k) => { ta += v; if (B.has(k)) inter += Math.min(v, B.get(k)); });
  B.forEach((v) => (tb += v));
  return ta + tb ? (2 * inter) / (ta + tb) : 0;
}

function extractIds(text) {
  const ids = new Set();
  for (const m of text.matchAll(/(?:catalog|bundles|library|asset|assetid=|id[=:#\s])\D{0,3}(\d{6,14})/gi)) ids.add(m[1]);
  for (const m of text.matchAll(/\b\d{7,12}\b/g)) ids.add(m[0]);
  return [...ids].slice(0, 8);
}

const NOT_NAMES = new Set(['the', 'and', 'you', 'for', 'with', 'this', 'that', 'robux', 'free', 'sale', 'item', 'items', 'more', 'see', 'all', 'not', 'are', 'new', 'buy', 'get']);
function extractCreators(lines, fullText) {
  const found = new Map();
  const add = (n, w) => {
    n = n.replace(/^_+|_+$/g, '');
    if (n.length < 3 || n.length > 20 || NOT_NAMES.has(n.toLowerCase())) return;
    found.set(n, Math.max(found.get(n) || 0, w));
  };
  const pats = [
    [/\bby[\s:@]+@?([A-Za-z][A-Za-z0-9_]{2,19})\b/gi, 3],
    [/\bcreator[\s:@]+@?([A-Za-z][A-Za-z0-9_]{2,19})\b/gi, 3],
    [/@([A-Za-z][A-Za-z0-9_]{2,19})\b/g, 2],
  ];
  for (const [re, w] of pats) for (const m of fullText.matchAll(re)) add(m[1], w);
  // a line that is only a name right after a "By" line also counts
  lines.forEach((l, idx) => {
    if (/^\s*by\s*$/i.test(l.t) && lines[idx + 1]) {
      const m = lines[idx + 1].t.match(/^@?([A-Za-z][A-Za-z0-9_]{2,19})$/);
      if (m) add(m[1], 3);
    }
  });
  return [...found.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, 3);
}

function extractPhrases(lines, creators) {
  const cl = creators.map((c) => c.toLowerCase());
  const cleaned = lines
    .map((l) => ({ t: l.t.replace(/[^\p{L}\p{N}\s'&.-]/gu, ' ').replace(/\s+/g, ' ').trim(), c: l.c }))
    .filter((l) => l.t.length >= 3 && l.t.length <= 60 && l.c > 45)
    .filter((l) => (l.t.match(/\p{L}/gu) || []).length / l.t.length > 0.6)
    .filter((l) => !UI_WORDS.has(l.t.toLowerCase()))
    .filter((l) => !/^by\b/i.test(l.t) && !/robux|r\$/i.test(l.t))
    .filter((l) => !/^(updated|created|favorites?|sales|price|genres?|type|description|creator|recommended|comments?)\b/i.test(l.t) && !/\bago$/i.test(l.t))
    .filter((l) => !cl.includes(l.t.toLowerCase()))
    .filter((l) => l.t.split(' ').length <= 8);
  const seen = new Set();
  return cleaned
    .sort((a, b) => b.c * Math.min(b.t.length, 30) - a.c * Math.min(a.t.length, 30))
    .map((l) => l.t)
    .filter((t) => (seen.has(t.toLowerCase()) ? false : seen.add(t.toLowerCase())))
    .slice(0, 5);
}

function scoreItem(item, phrases, creators, fullText) {
  const n = norm(item.name);
  let best = 0;
  phrases.forEach((p) => { best = Math.max(best, dice(n, norm(p))); });
  const toks = n.split(' ').filter((t) => t.length > 2);
  const text = ' ' + norm(fullText) + ' ';
  const cov = toks.length ? toks.filter((t) => text.includes(t)).length / toks.length : 0;
  let s = 0.6 * best + 0.4 * cov;
  const cr = norm(item.creator || '');
  if (cr && creators.some((c) => { const nc = norm(c); return nc === cr || dice(nc, cr) > 0.85; })) s = Math.min(1, s + 0.25);
  return Math.round(s * 100);
}

/* tiny perceptual hash for the "describe it" fallback */
function dHash(img) {
  const c = document.createElement('canvas');
  c.width = 9; c.height = 8;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 9, 8);
  const d = ctx.getImageData(0, 0, 9, 8).data;
  const g = (x, y) => { const i = (y * 9 + x) * 4; return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114; };
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += g(x, y) > g(x + 1, y) ? '1' : '0';
  return bits;
}
const hamming = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
async function rankByVisual(userImg, items) {
  const mine = dHash(userImg);
  const scored = await Promise.all(items.slice(0, 24).map(async (it) => {
    try {
      const im = await loadImg(`/api/img/${it.id}?type=${it.type}`);
      return { it, sim: Math.round((1 - hamming(mine, dHash(im)) / 64) * 100) };
    } catch { return { it, sim: 0 }; }
  }));
  return scored.sort((a, b) => b.sim - a.sim);
}

function renderMatches(box, entries, label) {
  box.innerHTML = '';
  if (!entries.length) { box.innerHTML = '<div class="state">No catalog matches found.</div>'; return; }
  const wrap = document.createElement('div');
  wrap.className = 'mini';
  entries.forEach((x) => {
    const it = x.it || x;
    wrap.appendChild(card(it, label && x.sim != null ? `<span class="sim">${x.sim}% ${label}</span>` : ''));
  });
  box.appendChild(wrap);
}

function updateScanBar() {
  const n = $$('#scanList .scan').length;
  $('#scanBar').classList.toggle('hidden', n === 0);
  $('#scanInfo').textContent = `${n} image${n === 1 ? '' : 's'}`;
}
$('#scanClear').onclick = () => { $('#scanList').innerHTML = ''; updateScanBar(); toast('Scans cleared'); };

// scans run one at a time so the reader isn't overloaded
let queue = Promise.resolve();
function addFiles(files) {
  [...files].filter((f) => f.type.startsWith('image/')).forEach((f) => {
    const url = URL.createObjectURL(f);
    const el = document.createElement('div');
    el.className = 'card scan';
    el.innerHTML = `
      <img class="scan-img" src="${url}" alt="">
      <div>
        <div class="scan-head"><h4>${esc(f.name || 'Pasted image')}</h4><button class="x" title="Remove" aria-label="Remove this scan">✕</button></div>
        <div class="state">Waiting in queue...</div>
        <div class="progress"><i></i></div>
        <div class="chips"></div>
        <div class="out"></div>
      </div>`;
    $('.x', el).onclick = () => { el.dataset.removed = '1'; el.remove(); updateScanBar(); };
    $('#scanList').prepend(el);
    updateScanBar();
    queue = queue.then(() => (el.dataset.removed ? null : scanOne(f, url, el))).catch(() => {});
  });
}

async function scanOne(file, url, el) {
  const state = $('.state', el), bar = $('.progress i', el), chips = $('.chips', el), out = $('.out', el);
  try {
    state.textContent = 'Loading reader (first time only)...';
    const worker = await getWorker();
    const img = await loadImg(url);
    const passes = preprocess(img);

    const lines = [];
    let fullText = '';
    for (let p = 0; p < passes.length; p++) {
      currentLogger = (m) => {
        if (m.status === 'recognizing text') {
          state.textContent = `Reading text (pass ${p + 1} of ${passes.length})...`;
          bar.style.width = Math.round(((p + m.progress) / passes.length) * 100) + '%';
        }
      };
      const { data } = await worker.recognize(passes[p]);
      fullText += '\n' + data.text;
      (data.lines || []).forEach((l) => {
        const t = l.text.replace(/\s+/g, ' ').trim();
        if (!t) return;
        const key = norm(t);
        const prev = lines.find((x) => norm(x.t) === key);
        if (prev) prev.c = Math.max(prev.c, l.confidence);
        else lines.push({ t, c: l.confidence });
      });
    }
    bar.style.width = '100%';

    const ids = extractIds(fullText);
    const creators = extractCreators(lines, fullText);
    const phrases = extractPhrases(lines, creators);

    chips.innerHTML = '';
    ids.forEach((id) => chips.insertAdjacentHTML('beforeend', `<span class="chip id" data-copy="${id}" title="Copy">#${id}</span>`));
    creators.forEach((c) => chips.insertAdjacentHTML('beforeend', `<span class="chip" data-creator="${esc(c)}" title="Show items by this creator">👤 ${esc(c)}</span>`));
    phrases.forEach((p) => chips.insertAdjacentHTML('beforeend', `<span class="chip" data-q="${esc(p)}" title="Search this name">🔎 ${esc(p)}</span>`));
    chips.onclick = async (e) => {
      const c = e.target.closest('.chip');
      if (!c) return;
      if (c.dataset.copy) return copy(c.dataset.copy, 'Copied ID ' + c.dataset.copy);
      if (c.dataset.creator) {
        state.textContent = `Loading items by ${c.dataset.creator}...`;
        const items = await searchBy('', c.dataset.creator, '30');
        renderMatches(out, items.map((it) => ({ it, sim: scoreItem(it, phrases, creators, fullText) })).sort((a, b) => b.sim - a.sim), 'match');
        state.textContent = `Items by ${c.dataset.creator}`;
      } else if (c.dataset.q) {
        state.textContent = `Searching "${c.dataset.q}"...`;
        const items = await searchBy(c.dataset.q, creators[0] || '');
        const more = creators[0] ? await searchBy(c.dataset.q, '') : [];
        const all = dedupe([...items, ...more]);
        renderMatches(out, all.map((it) => ({ it, sim: scoreItem(it, [c.dataset.q, ...phrases], creators, fullText) })).sort((a, b) => b.sim - a.sim), 'match');
        state.textContent = `Results for "${c.dataset.q}"`;
      }
    };

    /* find candidates: IDs first, then names (alone and with the creator), then the creator's items */
    let found = [];
    const exact = new Set();
    if (ids.length) {
      state.textContent = 'Checking IDs found in the image...';
      try { (await api('/api/resolve?ids=' + ids.join(','))).items.forEach((i) => { found.push({ it: i, sim: 100 }); exact.add(i.type + i.id); }); } catch {}
    }
    if (phrases.length || creators.length) {
      state.textContent = 'Searching the catalog for names found in the image...';
      const jobs = [];
      phrases.slice(0, 3).forEach((p) => jobs.push(searchBy(p, '')));
      if (creators[0]) {
        phrases.slice(0, 3).forEach((p) => jobs.push(searchBy(p, creators[0])));
        jobs.push(searchBy('', creators[0], '30'));
      }
      const pool = dedupe((await Promise.all(jobs)).flat()).filter((i) => !exact.has(i.type + i.id));
      const scored = pool.map((it) => ({ it, sim: scoreItem(it, phrases, creators, fullText) })).sort((a, b) => b.sim - a.sim);
      const good = scored.filter((s) => s.sim >= 30);
      found = found.concat((good.length ? good : scored).slice(0, 12));
    }

    if (found.length) {
      renderMatches(out, found, 'match');
      const top = found[0].sim;
      state.textContent = top >= 70
        ? `Best match found. Check the % under each item and click an ID to copy it.`
        : `Possible matches found (low confidence). Try the name or creator suggestions above.`;
    } else {
      state.textContent = ids.length || phrases.length || creators.length
        ? 'No catalog match. Try the suggestions above, or describe the item.'
        : "Couldn't read any text. Describe the item and we'll rank matches by how similar they look.";
      out.innerHTML = `
        <form class="fallback">
          <input placeholder="Describe it, e.g. red cap or black jacket" aria-label="Describe the item">
          <button class="btn primary sm" type="submit">Find</button>
        </form>
        <div class="res"></div>`;
      $('.fallback', out).onsubmit = async (e) => {
        e.preventDefault();
        const term = $('input', out).value.trim();
        if (!term) return;
        const res = $('.res', out);
        res.innerHTML = '<div class="state">Searching and comparing images...</div>';
        const items = await searchBy(term, '');
        renderMatches(res, await rankByVisual(img, items), 'look-alike');
      };
    }
  } catch (err) {
    state.textContent = typeof Tesseract === 'undefined' ? 'The image reader could not load. Check your internet connection, then press Ctrl+F5 and try again.' : 'Could not read this image. Try a clearer or larger screenshot.';
  }
}
function dedupe(items) {
  const seen = new Set();
  return items.filter((i) => { const k = i.type + i.id; if (seen.has(k)) return false; seen.add(k); return true; });
}

const drop = $('#drop'), fileInput = $('#file');
drop.onclick = (e) => { if (e.target.closest('label, input')) return; fileInput.click(); };
drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } };
fileInput.onchange = () => { addFiles(fileInput.files); fileInput.value = ''; };
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
window.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { $$('.tab')[1].click(); addFiles(files); }
});


/* ---------- GAME LINK: copy button ---------- */
const copyGameBtn = $('#copyGame');
if (copyGameBtn) copyGameBtn.addEventListener('click', () => copy($('#gameLink').href, 'Game link copied'));


/* ---------- SAVED (kept only until the page is reloaded, nothing is stored) ---------- */
const saved = [];
const keyOf = (i) => i.type + ':' + i.id;
function paintSaveBtn(b) {
  const on = saved.some((s) => keyOf(s) === b.dataset.key);
  b.classList.toggle('on', on);
  b.textContent = on ? 'Saved ✓' : 'Save';
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
}
function toggleSave(i) {
  const at = saved.findIndex((s) => keyOf(s) === keyOf(i));
  if (at >= 0) { saved.splice(at, 1); toast('Removed from Saved'); }
  else { saved.push({ id: i.id, type: i.type, name: i.name }); toast('Saved'); }
  refreshSaved();
}
function renderSaved() {
  const list = $('#savedList');
  list.innerHTML = '';
  saved.forEach((s) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="sname" title="${esc(s.name)}">${esc(s.name)}</span><span class="sdash">-</span><code class="sid">${esc(s.id)}</code>
      <button type="button" class="btn ghost sm scopy">Copy code</button>
      <button type="button" class="x" title="Remove" aria-label="Remove from Saved">✕</button>`;
    $('.scopy', li).onclick = () => copy(String(s.id), `Copied code ${s.id}`);
    $('.x', li).onclick = () => toggleSave(s);
    list.appendChild(li);
  });
  $('#savedEmpty').classList.toggle('hidden', saved.length > 0);
  $('#savedCopy').disabled = $('#savedClear').disabled = !saved.length;
  $('#savedInfo').textContent = saved.length ? `${saved.length} item${saved.length === 1 ? '' : 's'} saved` : '';
}
function refreshSaved() {
  $$('.savebtn').forEach(paintSaveBtn);
  $('#savedCount').textContent = saved.length;
  renderSaved();
}
$('#savedCopy').onclick = () => saved.length && copy(saved.map((s) => s.id).join('\n'), `Copied ${saved.length} code${saved.length === 1 ? '' : 's'}`);
$('#savedClear').onclick = () => { saved.length = 0; refreshSaved(); toast('Saved list cleared'); };
refreshSaved();
