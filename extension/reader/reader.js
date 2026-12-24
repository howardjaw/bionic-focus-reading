/*
 * Bionic Reader: PDFs (papers, textbooks), web articles and pasted text as one
 * calm column of bionic text, with focus aids, contents and resume-reading.
 * Runs as an extension page and as a standalone web page (iPhone/iPad).
 */
const Core = globalThis.BionicCore;
const Settings = globalThis.BionicSettings;
const Reflow = globalThis.BionicReflow;
const Extract = globalThis.BionicExtract;
const IS_EXT = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
const $ = (id) => document.getElementById(id);
const content = $('content');
const statusEl = $('status');
if (!IS_EXT) document.body.classList.add('web');

let S = await Settings.get();

// ------------------------------------------------------------------ storage
const store = {
  async get(k) {
    if (IS_EXT) return (await chrome.storage.local.get(k))[k];
    try { return JSON.parse(localStorage.getItem('bnc:' + k)); } catch (e) { return null; }
  },
  async set(k, v) {
    if (IS_EXT) return chrome.storage.local.set({ [k]: v });
    try { localStorage.setItem('bnc:' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ }
  },
};
const idb = {
  db: null,
  open() {
    if (this.db) return this.db;
    this.db = new Promise((res, rej) => {
      try {
        const r = indexedDB.open('bionic-reader', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
    return this.db;
  },
  async tx(mode, fn) {
    try {
      const db = await this.open();
      return await new Promise((res, rej) => {
        const t = db.transaction('files', mode);
        const req = fn(t.objectStore('files'));
        t.oncomplete = () => res(req && req.result);
        t.onerror = () => rej(t.error);
      });
    } catch (e) { return null; }
  },
  get(k) { return this.tx('readonly', (s) => s.get(k)); },
  put(k, v) { return this.tx('readwrite', (s) => s.put(v, k)); },
  del(k) { return this.tx('readwrite', (s) => s.delete(k)); },
};

function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < Math.min(str.length, 20000); i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + str.length.toString(36);
}

// ------------------------------------------------------------------ settings → UI
function themeName() {
  if (S.theme !== 'auto') return S.theme;
  const forced = document.documentElement.getAttribute('data-theme');
  if (forced === 'dark' || forced === 'light') return forced;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function applyLook() {
  document.body.dataset.t = themeName();
  document.body.dataset.f = S.font;
  const st = content.style;
  st.setProperty('--fs', S.fontSize + 'px');
  st.setProperty('--lh', S.lineHeight);
  st.setProperty('--measure', S.measure);
  st.setProperty('--ls', (S.spacing / 100) + 'em');
  st.setProperty('--bnc-weight', S.weight);
  st.setProperty('--bnc-fade', S.fade);
  document.documentElement.style.setProperty('--rd', S.rulerDim);
  $('bionicBtn').classList.toggle('on', !!S.readerBionic);
  $('bionicBtn').setAttribute('aria-pressed', String(!!S.readerBionic));
  // Panel controls
  $('strength').value = S.strength;
  $('fade').value = S.fade;
  $('lineHeight').value = S.lineHeight;
  $('measure').value = S.measure;
  $('spacing').value = S.spacing;
  $('sizeVal').textContent = S.fontSize + 'px';
  $('wpm').value = S.wpm;
  $('wpmVal').textContent = S.wpm + ' wpm';
  $('ruler').checked = S.ruler;
  $('spotlight').checked = S.spotlight;
  $('timeLeft').checked = S.timeLeft;
  for (const id of ['saccade', 'font', 'theme']) {
    document.querySelectorAll('#' + id + ' button').forEach((b) => b.classList.toggle('on', String(S[id]) === b.dataset.v));
  }
  $('focusBtn').classList.toggle('on', S.ruler || S.spotlight);
  content.classList.toggle('spot', !!S.spotlight);
  setRuler(S.ruler);
  layoutDirty = true;
  onScroll();
}
let saveTimer = 0;
let pendingPatch = {};
function save(patch) {
  const before = S;
  S = Object.assign({}, S, patch);
  applyLook();
  if (['strength', 'saccade', 'readerBionic'].some((k) => k in patch && patch[k] !== before[k])) rerenderAll();
  Object.assign(pendingPatch, patch);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { Settings.set(pendingPatch); pendingPatch = {}; }, 250);
}
Settings.onChange((next) => {
  const changedText = next.strength !== S.strength || next.saccade !== S.saccade || next.readerBionic !== S.readerBionic;
  S = next;
  applyLook();
  if (changedText) rerenderAll();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyLook);
new MutationObserver(applyLook).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// ------------------------------------------------------------------ bionic text units
// Every piece of bionic text is a "unit": an element plus its plain text.
let units = [];         // [{el, text}]
let blocks = [];        // reading blocks in order: {el, words, page}
let layoutDirty = true;
let tops = [];
let prefix = [];
let totalWords = 0;

function bionicHTML(text, state) {
  return S.readerBionic ? Core.toHTML(text, { strength: S.strength, saccade: S.saccade }, state) : Core.escapeHTML(text);
}
function setUnit(el, text, state) {
  el.innerHTML = bionicHTML(text, state);
  units.push({ el, text });
}
let rerenderRaf = 0;
function rerenderAll() {
  cancelAnimationFrame(rerenderRaf);
  rerenderRaf = requestAnimationFrame(() => {
    const state = { count: 0 };
    for (const u of units) if (u.el.isConnected) u.el.innerHTML = bionicHTML(u.text, state);
  });
}
function addBlock(el, words, page) {
  el.classList.add('blk');
  blocks.push({ el, words, page: page || 0 });
  totalWords += words;
  layoutDirty = true;
}

// ------------------------------------------------------------------ document lifecycle
let current = null;     // {key, kind, title, sub, src, page count…}
let token = 0;
let pdfDoc = null;

function resetDoc() {
  token++;
  units = []; blocks = []; tops = []; prefix = []; totalWords = 0; layoutDirty = true;
  content.textContent = '';
  $('tocList').textContent = '';
  setStatus(null);
  if (pdfDoc) { try { pdfDoc.destroy(); } catch (e) { /* ignore */ } pdfDoc = null; }
  current = null;
  spotIndex = -1;
  restoreTo = null;
  return token;
}

function setHeader(title, sub) {
  $('docTitle').textContent = title || 'Bionic reader';
  $('docSub').textContent = sub || '';
  document.title = title ? title + ' · Bionic' : 'Bionic reader';
  const h = document.createElement('header');
  const h1 = document.createElement('h1');
  h1.textContent = title || 'Untitled';
  h.appendChild(h1);
  if (sub) { const p = document.createElement('p'); p.textContent = sub; h.appendChild(p); }
  content.appendChild(h);
}

function setStatus(html, opts) {
  if (!html) { statusEl.hidden = true; statusEl.className = ''; return; }
  statusEl.hidden = false;
  statusEl.className = opts && opts.error ? 'err' : '';
  statusEl.innerHTML = html;
}
function setProgressStatus(label, frac) {
  setStatus('<b></b><div class="bar"><div></div></div>');
  statusEl.querySelector('b').textContent = label;
  statusEl.querySelector('.bar div').style.width = Math.round(Math.min(1, frac) * 100) + '%';
}

// ------------------------------------------------------------------ plain text
function textToBlocks(raw) {
  const text = raw.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();
  let paras = text.split(/\n\s*\n/);
  const lines = text.split('\n');
  // One big block of hard-wrapped lines (copied from a PDF)? Re-flow it.
  if (paras.length <= 2 && lines.length > 6) {
    const avg = lines.reduce((n, l) => n + l.length, 0) / lines.length;
    if (avg > 45) {
      paras = [];
      let cur = '';
      for (const l of lines) {
        const t = l.trim();
        if (!t) { if (cur) paras.push(cur); cur = ''; continue; }
        cur = cur ? Reflow.joinText(cur, t) : t;
        if (/[.!?:"”]$/.test(t) && t.length < avg * 0.8) { paras.push(cur); cur = ''; }
      }
      if (cur) paras.push(cur);
    } else {
      paras = lines;
    }
  }
  const out = [];
  for (let p of paras) {
    p = p.trim();
    if (!p) continue;
    const m = p.match(/^(#{1,4})\s+(.+)$/);
    if (m) { out.push({ type: 'h', level: Math.min(3, m[1].length), text: m[2] }); continue; }
    if (/^([-*•]|\d{1,3}[.)])\s+/.test(p) && p.split('\n').length > 1) {
      p.split('\n').forEach((l) => l.trim() && out.push({ type: 'li', text: l.trim() }));
      continue;
    }
    out.push({ type: /^([-*•]|\d{1,3}[.)])\s+/.test(p) ? 'li' : 'p', text: p.replace(/\s*\n\s*/g, ' ') });
  }
  return out;
}

function renderBlocks(list, page, state) {
  for (const b of list) {
    let el;
    if (b.type === 'h') el = document.createElement('h' + (b.level || 2));
    else { el = document.createElement('p'); if (b.type === 'li') el.className = 'li'; }
    if (b.type === 'h') el.textContent = b.text; else setUnit(el, b.text, state);
    content.appendChild(el);
    addBlock(el, Core.countWords(b.text), page);
  }
}

function openText(text, meta) {
  const t = resetDoc();
  meta = meta || {};
  const list = textToBlocks(text);
  const words = list.reduce((n, b) => n + Core.countWords(b.text), 0);
  const title = meta.title || firstWords(list) || 'Pasted text';
  current = { key: meta.key || 'txt:' + hash(text), kind: meta.kind || 'text', title, sub: meta.sub || minutes(words) };
  setHeader(title, current.sub);
  renderBlocks(list, 0, { count: 0 });
  buildHeadingToc();
  finishOpen(t, meta.noRecent ? null : { content: { text, meta } });
}
function firstWords(list) {
  const p = list.find((b) => b.type === 'h') || list[0];
  if (!p) return '';
  const w = p.text.split(/\s+/).slice(0, 8).join(' ');
  return w.length < p.text.length ? w + '…' : w;
}
function minutes(words) { const m = Math.max(1, Math.round(words / S.wpm)); return words.toLocaleString() + ' words · about ' + m + ' min'; }

// ------------------------------------------------------------------ articles
const SKIP = new Set(['PRE', 'CODE', 'KBD', 'SAMP', 'SCRIPT', 'STYLE', 'MATH', 'SVG']);
const BLOCK_SEL = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, dd, dt, pre, td, th';

function bionicifyTree(root) {
  const state = { count: 0 };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(n) {
      if (n.nodeType === 1) return SKIP.has(n.tagName.toUpperCase()) || /^h[1-6]$/i.test(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      return Core.hasLetters(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const t of nodes) {
    const span = document.createElement('span');
    span.className = 'bw';
    t.parentNode.replaceChild(span, t);
    setUnit(span, t.data, state);
  }
}

function openArticle(art, meta) {
  const t = resetDoc();
  meta = meta || {};
  if (art.text && !art.html) {
    return openText(art.text, { title: art.title, sub: art.byline, key: 'sel:' + hash(art.text), kind: 'article' });
  }
  const host = art.url ? safeHost(art.url) : '';
  current = { key: 'url:' + (art.url || hash(art.html)).replace(/#.*$/, ''), kind: 'article', title: art.title, src: art.url };
  const clean = Extract.clean(art.html, art.url || location.href, document);
  const words = Core.countWords(clean.textContent);
  current.sub = [art.byline, host, minutes(words)].filter(Boolean).join(' · ');
  setHeader(art.title, current.sub);
  const body = document.createElement('div');
  body.className = 'article';
  while (clean.firstChild) body.appendChild(clean.firstChild);
  content.appendChild(body);
  bionicifyTree(body);
  body.querySelectorAll(BLOCK_SEL).forEach((el) => {
    if (el.querySelector(BLOCK_SEL)) return; // innermost only
    const w = Core.countWords(el.textContent);
    if (w) addBlock(el, w, 0);
  });
  buildHeadingToc();
  finishOpen(t, meta.noRecent ? null : { content: { article: art } });
}
function safeHost(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }

async function openUrl(url) {
  const t = resetDoc();
  setProgressStatus('Fetching ' + safeHost(url) + '…', 0.05);
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error('The site answered ' + res.status + '.');
    const type = res.headers.get('content-type') || '';
    if (/pdf/i.test(type) || /\.pdf($|\?)/i.test(url)) {
      const data = await readWithProgress(res, t, 'Downloading PDF');
      if (t !== token) return;
      return openPdfData(data, { name: fileNameFromUrl(url), url, kind: 'pdf-url' });
    }
    const html = await res.text();
    if (t !== token) return;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const art = Extract.extract(doc, url);
    art.url = url;
    openArticle(art);
  } catch (e) {
    showError('Couldn\u2019t open that link. ' + esc(e.message || String(e)) + ' Try opening the page in a tab and pressing <kbd>⌥⇧D</kbd>.');
  }
}
function esc(s) { return Core.escapeHTML(String(s)); }
function fileNameFromUrl(u) {
  try { return decodeURIComponent(new URL(u).pathname.split('/').pop() || '').replace(/\.pdf$/i, '') || safeHost(u); } catch (e) { return 'PDF'; }
}

async function readWithProgress(res, t, label) {
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (t !== token) { reader.cancel(); throw new Error('cancelled'); }
    chunks.push(value);
    got += value.length;
    setProgressStatus(label + '… ' + (got / 1048576).toFixed(1) + ' MB' + (total ? ' of ' + (total / 1048576).toFixed(1) + ' MB' : ''), total ? got / total : 0.3);
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

// ------------------------------------------------------------------ PDFs
let pdfjsLib = null;
// The extension bundles pdf.js; the web copy loads the same pinned version from a CDN.
const PDF_CDN = globalThis.BIONIC_PDFJS_CDN || null;
const PDF_BASE = new URL('../lib/pdfjs/', import.meta.url).href;
const PDF_MODULE = PDF_CDN ? PDF_CDN + 'build/pdf.min.mjs' : PDF_BASE + 'pdf.min.mjs';
const PDF_WORKER = PDF_CDN ? PDF_CDN + 'build/pdf.worker.min.mjs' : PDF_BASE + 'pdf.worker.min.mjs';
async function loadPdfjs() {
  if (pdfjsLib) return pdfjsLib;
  pdfjsLib = await import(PDF_MODULE);
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
  return pdfjsLib;
}

async function openPdfUrl(url) {
  const t = resetDoc();
  setProgressStatus('Opening PDF…', 0.02);
  try {
    if (url.startsWith('file:') && IS_EXT && chrome.extension && chrome.extension.isAllowedFileSchemeAccess) {
      const ok = await chrome.extension.isAllowedFileSchemeAccess();
      if (!ok) return showFileAccessHelp(url);
    }
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error('The server answered ' + res.status + '.');
    const data = await readWithProgress(res, t, 'Downloading PDF');
    if (t !== token) return;
    await openPdfData(data, { name: fileNameFromUrl(url), url, kind: 'pdf-url' });
  } catch (e) {
    if (e.message === 'cancelled') return;
    if (url.startsWith('file:')) return showFileAccessHelp(url);
    showError('Couldn\u2019t download this PDF (' + esc(e.message) + '). If it needs a login, download it and drop the file here instead.' +
      ' <a href="' + esc(url) + '#bnc-original">Open the original PDF</a>');
  }
}

function showFileAccessHelp() {
  showError('<b>Chrome needs your OK to read files on your Mac.</b> Open the extension\u2019s details, turn on <b>Allow access to file URLs</b>, then come back and reload. ' +
    '<br><a href="#" id="fileAccessLink">Open the setting</a> · or just drop the PDF onto this page.');
  const a = $('fileAccessLink');
  if (a) a.addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id }); });
}
function showError(html) { setStatus(html, { error: true }); $('docTitle').textContent = 'Bionic reader'; }

async function openPdfData(data, meta) {
  const label = statusEl.hidden ? '' : statusEl.textContent;
  const t = resetDoc();
  if (label) setProgressStatus(label, 0.03);
  const lib = await loadPdfjs();
  setProgressStatus('Reading PDF…', 0.05);
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const keep = bytes.length < 80 * 1048576 ? bytes.slice() : null; // pdf.js takes ownership of its copy
  let doc;
  try {
    const opts = PDF_CDN ? { data: bytes, useWasm: false } : {
      data: bytes,
      cMapUrl: PDF_BASE + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: PDF_BASE + 'standard_fonts/',
      wasmUrl: PDF_BASE + 'wasm/', iccUrl: PDF_BASE + 'iccs/',
    };
    doc = await lib.getDocument(opts).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') return showError('This PDF is password-protected. Open it in Preview, export an unlocked copy, and drop that here.');
    return showError('This file couldn\u2019t be read as a PDF (' + esc(e.message || e) + ').');
  }
  if (t !== token) { doc.destroy(); return; }
  pdfDoc = doc;
  const n = doc.numPages;
  let info = {};
  try { info = (await doc.getMetadata()).info || {}; } catch (e) { /* no metadata */ }
  const title = cleanTitle(info.Title) || meta.name || 'PDF';
  const key = 'pdf:' + ((doc.fingerprints && doc.fingerprints[0]) || hash(meta.name || '') + n);
  current = { key, kind: meta.kind || 'pdf-file', title, src: meta.url, pages: n };
  const sub = [info.Author && info.Author.length < 80 ? info.Author : '', n + (n === 1 ? ' page' : ' pages')].filter(Boolean).join(' · ');
  current.sub = sub;
  setHeader(title, sub);
  if (meta.url && /^(https?|file):/.test(meta.url)) {
    const a = document.createElement('a');
    a.href = meta.url + '#bnc-original';
    a.textContent = 'Original PDF \u2197';
    a.target = '_blank';
    a.rel = 'noopener';
    const p = content.querySelector('header p');
    if (p) { p.append(' · '); p.appendChild(a); }
  }
  await prepareRestore(key);
  if (keep) remember(key, { pdf: keep, name: meta.name, url: meta.url });
  else remember(key, null);

  // arXiv papers usually have an HTML version with real equations and figures.
  const arx = meta.url && meta.url.match(/arxiv\.org\/(?:pdf|abs)\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)/);
  if (arx && IS_EXT) {
    const tip = document.createElement('p');
    tip.className = 'cap';
    tip.innerHTML = 'Tip: this arXiv paper may have an HTML version that keeps equations and figures. <a href="https://arxiv.org/html/' + esc(arx[1]) + '" target="_blank" rel="noopener">Open it</a> (bionic works there too).';
    content.appendChild(tip);
  }

  // Pass 1: learn fonts and repeated headers/footers from a sample of pages.
  const cache = new Map();
  const segsOf = async (p) => {
    if (cache.has(p)) return cache.get(p);
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const val = { segs: Reflow.pageSegments(tc, vp), width: vp.width, height: vp.height };
    page.cleanup();
    cache.set(p, val);
    return val;
  };
  const sample = new Set();
  for (let p = 1; p <= Math.min(n, 8); p++) sample.add(p);
  for (let i = 1; i <= 8 && n > 8; i++) sample.add(Math.round((n * i) / 9));
  const samplePages = [];
  for (const p of sample) {
    if (t !== token) return;
    samplePages.push(await segsOf(p));
    setProgressStatus('Reading PDF… learning its layout', 0.05 + 0.1 * (samplePages.length / sample.size));
  }
  const stats = Reflow.learn(samplePages);
  buildPdfToc(doc, t);

  // Pass 2: lay out and render page by page; the top is readable right away.
  const state = { count: 0 };
  let prev = null;       // last body block (data) for cross-page paragraphs
  let prevEl = null;
  let emptyPages = 0;
  let lastYield = performance.now();
  for (let p = 1; p <= n; p++) {
    if (t !== token) return;
    const pg = await segsOf(p);
    cache.delete(p);
    const res = Reflow.layoutPage(pg.segs, { stats, pageNum: p, height: pg.height, width: pg.width, prev });
    if (res.cont && prev && prevEl) {
      prev.text = Reflow.joinText(prev.text, res.cont.text, stats.vocab);
      prev.lastFull = res.cont.lastFull; prev.lastRoom = res.cont.lastRoom; prev.lastCharW = res.cont.lastCharW;
      const u = units.find((x) => x.el === prevEl);
      if (u) { u.text = prev.text; prevEl.innerHTML = bionicHTML(prev.text, { count: 0 }); }
      const b = blocks.find((x) => x.el === prevEl);
      if (b) { const w = Core.countWords(res.cont.text); b.words += w; totalWords += w; }
    }
    addPageMarker(p);
    if (res.empty || (!res.blocks.length && !res.cont)) {
      emptyPages++;
      const s = document.createElement('div');
      s.className = 'scan';
      s.textContent = 'No text on this page (it may be an image or a scan). Use “View page” to see it.';
      content.appendChild(s);
    }
    let group = null;
    for (const b of res.blocks) {
      if (b.type === 'noise' || b.type === 'frag') {
        group = appendAux(group, b);
        continue;
      }
      group = null;
      let el;
      if (b.type === 'h') { el = document.createElement('h' + Math.min(3, b.level + 1)); el.textContent = b.text; }
      else {
        el = document.createElement('p');
        if (b.type === 'li') el.className = 'li';
        if (b.type === 'caption') el.className = 'cap';
        if (b.type === 'note') el.className = 'note';
        if (b.small) el.classList.add('small');
        setUnit(el, b.text, state);
      }
      el.dataset.page = p;
      content.appendChild(el);
      addBlock(el, b.words, p);
      if (b.type === 'p' || b.type === 'li') { prev = b; prevEl = el; }
      if (b.type === 'h') el.id = 'h-' + blocks.length;
    }
    if (performance.now() - lastYield > 30) {
      setProgressStatus('Reading page ' + p + ' of ' + n + ' — you can start reading', p / n);
      tryRestore();
      await new Promise((r) => setTimeout(r, 0));
      lastYield = performance.now();
    }
  }
  if (t !== token) return;
  if (emptyPages > n * 0.6) {
    setStatus('<b>This PDF looks scanned</b>: its pages are pictures, with no text for bionic reading to work on. On a Mac, Preview\u2019s Live Text or an OCR tool can add a text layer first.', { error: true });
  } else setStatus(null);
  if (!$('tocList').children.length) buildHeadingToc();
  finishOpen(t, null);
}
function cleanTitle(t) {
  if (!t) return '';
  t = String(t).trim();
  if (t.length < 4 || /^(untitled|microsoft word|document\d*|slide \d+)/i.test(t) || /\.(docx?|tex|dvi|pdf|pptx?)$/i.test(t)) return '';
  return t;
}

function addPageMarker(p) {
  const d = document.createElement('div');
  d.className = 'pg';
  d.id = 'pg-' + p;
  d.dataset.page = p;
  const s = document.createElement('span');
  s.textContent = 'Page ' + p;
  const b = document.createElement('button');
  b.textContent = 'View page';
  b.title = 'Show the original page (figures, equations)';
  b.addEventListener('click', () => togglePageImage(p, d, b));
  d.append(s, b);
  content.appendChild(d);
}

async function togglePageImage(p, marker, btn) {
  const next = marker.nextElementSibling;
  if (next && next.classList.contains('pg-img')) { next.remove(); btn.textContent = 'View page'; layoutDirty = true; return; }
  if (!pdfDoc) return;
  btn.textContent = 'Loading…';
  const page = await pdfDoc.getPage(p);
  const vp1 = page.getViewport({ scale: 1 });
  const cssW = content.clientWidth;
  const scale = (cssW / vp1.width) * Math.min(2, window.devicePixelRatio || 1);
  const vp = page.getViewport({ scale });
  const wrap = document.createElement('div');
  wrap.className = 'pg-img';
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  wrap.appendChild(canvas);
  marker.after(wrap);
  try { await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise; }
  catch (e) { wrap.textContent = 'Couldn\u2019t draw this page.'; }
  btn.textContent = 'Hide page';
  layoutDirty = true;
}

function appendAux(group, b) {
  const kind = b.type === 'frag' ? 'frags' : 'noise';
  if (!group || group.kind !== kind) {
    const el = document.createElement('div');
    el.className = kind;
    if (kind === 'noise') {
      const nt = document.createElement('div');
      nt.className = 'nt';
      el.appendChild(nt);
    }
    content.appendChild(el);
    group = { kind, el, text: '' };
  }
  group.text = group.text ? group.text + (kind === 'frags' ? '  ·  ' : '\n') + b.text : b.text;
  if (kind === 'frags') group.el.textContent = group.text;
  else {
    group.el.querySelector('.nt').textContent = group.text;
    if (group.text.length > 180 && !group.el.querySelector('button')) {
      group.el.classList.add('long');
      const btn = document.createElement('button');
      btn.textContent = 'Show all (table / equations)';
      btn.addEventListener('click', () => {
        const open = group.el.classList.toggle('open');
        btn.textContent = open ? 'Show less' : 'Show all (table / equations)';
        layoutDirty = true;
      });
      group.el.appendChild(btn);
    }
  }
  return group;
}

async function buildPdfToc(doc, t) {
  let outline = null;
  try { outline = await doc.getOutline(); } catch (e) { outline = null; }
  if (!outline || !outline.length || t !== token) return;
  const list = $('tocList');
  const items = [];
  const walk = async (nodes, level) => {
    for (const o of nodes) {
      if (items.length > 400) return;
      let page = null;
      try {
        let dest = o.dest;
        if (typeof dest === 'string') dest = await doc.getDestination(dest);
        if (Array.isArray(dest)) {
          const ref = dest[0];
          page = typeof ref === 'number' ? ref + 1 : (await doc.getPageIndex(ref)) + 1;
        }
      } catch (e) { page = null; }
      items.push({ title: o.title, level, page });
      if (o.items && o.items.length && level < 3) await walk(o.items, level + 1);
    }
  };
  await walk(outline, 1);
  if (t !== token) return;
  list.textContent = '';
  for (const it of items) {
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'l' + it.level;
    a.textContent = it.title;
    if (it.page) { const s = document.createElement('span'); s.className = 'pgn'; s.textContent = it.page; a.prepend(s); a.dataset.page = it.page; }
    a.addEventListener('click', (e) => { e.preventDefault(); if (it.page) jumpToPage(it.page); closeAll(); });
    list.appendChild(a);
  }
}

function buildHeadingToc() {
  const list = $('tocList');
  list.textContent = '';
  const hs = content.querySelectorAll('h1, h2, h3');
  hs.forEach((h) => {
    if (h.closest('header')) return;
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'l' + Math.max(1, Number(h.tagName[1]) - 1);
    a.textContent = h.textContent.slice(0, 120);
    a.addEventListener('click', (e) => { e.preventDefault(); scrollToEl(h); closeAll(); });
    list.appendChild(a);
  });
  if (!list.children.length) {
    const d = document.createElement('div');
    d.className = 'empty';
    d.textContent = 'No headings found in this document.';
    list.appendChild(d);
  }
}

let pendingPage = null;
function jumpToPage(p) {
  const el = $('pg-' + p);
  if (el) scrollToEl(el, 0.12);
  else { pendingPage = p; setStatus('Jumping to page ' + p + ' as soon as it\u2019s loaded…'); }
}
function scrollToEl(el, frac) {
  const y = el.getBoundingClientRect().top + scrollY - innerHeight * (frac == null ? readingLineFrac() : frac) + 4;
  scrollTo({ top: Math.max(0, y), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// ------------------------------------------------------------------ recents + resume
let restoreTo = null;
async function prepareRestore(key) {
  if (current) current.restorePrepared = true;
  const pos = await store.get('pos:' + key);
  restoreTo = pos && pos.i > 2 ? pos : null;
}
function tryRestore() {
  if (pendingPage && $('pg-' + pendingPage)) { const p = pendingPage; pendingPage = null; setStatus(null); jumpToPage(p); }
  if (!restoreTo) return;
  if (blocks.length > restoreTo.i) {
    const b = blocks[restoreTo.i];
    restoreTo = null;
    layoutDirty = true;
    requestAnimationFrame(() => scrollToEl(b.el));
  }
}
async function finishOpen(t, payload) {
  if (t !== token) return;
  if (current && current.kind !== 'welcome') {
    if (!current.restorePrepared && blocks.length) await prepareRestore(current.key);
    if (payload) remember(current.key, payload.content);
  }
  layoutDirty = true;
  tryRestore();
  onScroll();
  if (current) closeAll();
}

async function remember(key, payload) {
  if (!current || current.kind === 'welcome') return;
  const list = (await store.get('recent')) || [];
  const entry = { key, title: current.title, kind: current.kind, src: current.src || null, t: Date.now(), p: 0 };
  const old = list.find((x) => x.key === key);
  if (old) entry.p = old.p;
  const next = [entry, ...list.filter((x) => x.key !== key)].slice(0, 15);
  await store.set('recent', next);
  if (payload) await idb.put(key, payload);
  // Forget stored content for documents that fell off the list.
  for (const gone of list.filter((x) => !next.some((y) => y.key === x.key))) idb.del(gone.key);
}

let posTimer = 0;
function savePosition(i, frac) {
  if (!current || current.kind === 'welcome' || restoreTo || !current.restorePrepared) return;
  clearTimeout(posTimer);
  const key = current.key;
  posTimer = setTimeout(async () => {
    await store.set('pos:' + key, { i, p: frac, t: Date.now() });
    const list = (await store.get('recent')) || [];
    const e = list.find((x) => x.key === key);
    if (e) { e.p = frac; e.t = Date.now(); await store.set('recent', list); }
  }, 1200);
}

async function renderRecent() {
  const list = ((await store.get('recent')) || []).filter((x) => x.key !== (current && current.key));
  const ul = $('recent');
  ul.textContent = '';
  $('recentWrap').hidden = !list.length;
  for (const r of list.slice(0, 8)) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    const tt = document.createElement('span'); tt.className = 'rt'; tt.textContent = r.title || 'Untitled';
    const pp = document.createElement('span'); pp.className = 'rp'; pp.textContent = Math.round((r.p || 0) * 100) + '%';
    const bar = document.createElement('span'); bar.className = 'rb';
    const fill = document.createElement('div'); fill.style.width = Math.round((r.p || 0) * 100) + '%';
    bar.appendChild(fill);
    b.append(tt, pp, bar);
    b.addEventListener('click', () => reopen(r));
    li.appendChild(b);
    ul.appendChild(li);
  }
}
async function reopen(r) {
  closeAll();
  const saved = await idb.get(r.key);
  if (saved && saved.pdf) return openPdfData(saved.pdf, { name: saved.name || r.title, url: saved.url, kind: r.kind });
  if (saved && saved.article) return openArticle(saved.article);
  if (saved && saved.text != null) return openText(saved.text, Object.assign({}, saved.meta || {}, { title: r.title }));
  if (r.src && /pdf/.test(r.kind)) return openPdfUrl(r.src);
  if (r.src && IS_EXT) return openUrl(r.src);
  showError('That document is no longer stored here. Open it again to continue.');
}

// ------------------------------------------------------------------ scrolling: progress, spotlight, time left
function readingLineFrac() { return 0.36; }
function measure() {
  if (!layoutDirty) return;
  layoutDirty = false;
  tops = new Array(blocks.length);
  prefix = new Array(blocks.length + 1);
  prefix[0] = 0;
  for (let i = 0; i < blocks.length; i++) {
    const r = blocks[i].el.getBoundingClientRect();
    tops[i] = { top: r.top + scrollY, h: r.height };
    prefix[i + 1] = prefix[i] + blocks[i].words;
  }
}
function indexAt(y) {
  // Last block whose top is above y.
  let lo = 0, hi = tops.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid].top <= y) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
let spotIndex = -1;
let lastY = 0;
let scrollRaf = 0;
function onScroll() {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const bar = $('bar');
    const y = scrollY;
    if (!anyOpen()) {
      if (y > lastY + 6 && y > 90) bar.classList.add('hide');
      else if (y < lastY - 6 || y < 90) bar.classList.remove('hide');
    }
    lastY = y;
    if (!blocks.length) { $('pill').hidden = true; $('progress').firstChild.style.width = '0'; return; }
    measure();
    const line = y + innerHeight * readingLineFrac();
    const i = indexAt(line);
    const b = tops[i];
    const within = b.h > 0 ? Math.min(1, Math.max(0, (line - b.top) / b.h)) : 0;
    const atEnd = y + innerHeight >= document.documentElement.scrollHeight - 4;
    const read = atEnd ? prefix[blocks.length] : prefix[i] + blocks[i].words * within;
    const frac = totalWords ? read / totalWords : 0;
    $('progress').firstChild.style.width = (frac * 100).toFixed(1) + '%';
    if (S.spotlight && !spotLock) setSpot(i);
    // Pill
    const pill = $('pill');
    if (S.timeLeft && totalWords > 150) {
      const left = Math.max(0, totalWords - read);
      const mins = Math.ceil(left / Math.max(60, S.wpm));
      const pg = current && current.pages ? blocks[i].page : 0;
      pill.hidden = false;
      pill.innerHTML = (left < 20 ? 'Done \u2713' : (mins <= 1 ? '< 1 min left' : mins + ' min left')) +
        (pg ? ' <span>· p. ' + pg + '/' + current.pages + '</span>' : '');
    } else pill.hidden = true;
    savePosition(i, frac);
    highlightToc(i);
  });
}
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', () => { layoutDirty = true; onScroll(); drawRuler(); });

let tocCur = null;
function highlightToc(i) {
  const list = $('tocList');
  if ($('toc').hidden || !list.children.length) return;
  let best = null;
  const page = blocks[i] && blocks[i].page;
  list.querySelectorAll('a').forEach((a) => {
    if (a.dataset.page && page && Number(a.dataset.page) <= page) best = a;
  });
  if (tocCur) tocCur.classList.remove('cur');
  tocCur = best;
  if (best) best.classList.add('cur');
}

// Spotlight + j/k stepping
let spotLock = false;
function setSpot(i) {
  if (i === spotIndex && blocks[i] && blocks[i].el.classList.contains('on')) return;
  if (blocks[spotIndex]) blocks[spotIndex].el.classList.remove('on');
  spotIndex = i;
  if (blocks[i]) blocks[i].el.classList.add('on');
}
function step(dir) {
  if (!blocks.length) return;
  measure();
  let i = spotIndex >= 0 && S.spotlight ? spotIndex : indexAt(scrollY + innerHeight * readingLineFrac());
  i = Math.max(0, Math.min(blocks.length - 1, i + dir));
  // Skip page markers/aux: blocks only contains text blocks already.
  setSpot(i);
  spotLock = true;
  scrollToEl(blocks[i].el);
  clearTimeout(step.t);
  step.t = setTimeout(() => { spotLock = false; }, 700);
}
content.addEventListener('click', (e) => {
  if (!S.spotlight) return;
  const el = e.target.closest('.blk');
  const i = blocks.findIndex((b) => b.el === el);
  if (i >= 0) setSpot(i);
});

// Ruler
let rulerY = null;
const touchOnly = matchMedia('(hover: none)').matches;
function setRuler(on) {
  $('rulerTop').hidden = $('rulerBot').hidden = !on;
  if (on) drawRuler();
}
function drawRuler() {
  if (!S.ruler) return;
  const y = rulerY == null || touchOnly ? innerHeight * readingLineFrac() + S.fontSize * 0.6 : rulerY;
  const half = (S.fontSize * S.lineHeight) / 2 + 6;
  $('rulerTop').style.height = Math.max(0, y - half) + 'px';
  $('rulerBot').style.top = (y + half) + 'px';
}
addEventListener('mousemove', (e) => {
  if (!S.ruler || touchOnly) return;
  rulerY = e.clientY;
  if (!drawRuler.raf) drawRuler.raf = requestAnimationFrame(() => { drawRuler.raf = 0; drawRuler(); });
}, { passive: true });

// ------------------------------------------------------------------ panels & sheet
const PANELS = ['aaPanel', 'focusPanel', 'openSheet', 'toc'];
function anyOpen() { return PANELS.some((id) => !$(id).hidden); }
function closeAll(except) { PANELS.forEach((id) => { if (id !== except) $(id).hidden = true; }); }
function toggle(id) {
  const open = $(id).hidden;
  closeAll(id);
  $(id).hidden = !open;
  if (open) $('bar').classList.remove('hide');
  if (id === 'openSheet' && open) { renderRecent(); setTimeout(() => $('pasteBox').focus(), 50); }
  if (id === 'toc' && open) onScroll();
}
$('aaBtn').addEventListener('click', (e) => { e.stopPropagation(); toggle('aaPanel'); });
$('focusBtn').addEventListener('click', (e) => { e.stopPropagation(); toggle('focusPanel'); });
$('openBtn').addEventListener('click', (e) => { e.stopPropagation(); toggle('openSheet'); });
$('tocBtn').addEventListener('click', (e) => { e.stopPropagation(); toggle('toc'); });
$('bionicBtn').addEventListener('click', () => save({ readerBionic: !S.readerBionic }));
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { $(b.dataset.close).hidden = true; }));
document.addEventListener('click', (e) => {
  if (e.target.closest('.panel, #toc, .sheet-card, #bar')) return;
  if (e.target.closest('.sheet')) { $('openSheet').hidden = true; return; }
  ['aaPanel', 'focusPanel', 'toc'].forEach((id) => { $(id).hidden = true; });
});

const num = (id, key) => $(id).addEventListener('input', (e) => save({ [key]: Number(e.target.value) }));
num('strength', 'strength'); num('fade', 'fade'); num('lineHeight', 'lineHeight'); num('measure', 'measure');
num('spacing', 'spacing'); num('wpm', 'wpm');
$('sizeDown').addEventListener('click', () => save({ fontSize: Math.max(14, S.fontSize - 1) }));
$('sizeUp').addEventListener('click', () => save({ fontSize: Math.min(32, S.fontSize + 1) }));
['saccade', 'font', 'theme'].forEach((id) => document.querySelectorAll('#' + id + ' button').forEach((b) => b.addEventListener('click', () => {
  save({ [id]: id === 'saccade' ? Number(b.dataset.v) : b.dataset.v });
})));
['ruler', 'spotlight', 'timeLeft'].forEach((id) => $(id).addEventListener('change', (e) => save({ [id]: e.target.checked })));

// Open: file, drop, paste
$('fileInput').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ''; });
$('pasteGo').addEventListener('click', () => {
  const v = $('pasteBox').value.trim();
  if (!v) return;
  if (IS_EXT && /^https?:\/\/\S+$/.test(v)) openUrl(v);
  else openText(v);
  $('pasteBox').value = '';
});
async function openFile(f) {
  closeAll();
  const name = f.name.replace(/\.[^.]+$/, '');
  if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
    resetDoc();
    setProgressStatus('Opening ' + f.name + '…', 0.02);
    return openPdfData(new Uint8Array(await f.arrayBuffer()), { name, kind: 'pdf-file' });
  }
  const text = await f.text();
  if (/html?$/i.test(f.name)) {
    const d = new DOMParser().parseFromString(text, 'text/html');
    const art = Extract.extract(d, location.href);
    return openArticle(art);
  }
  openText(text, { title: name });
}
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) { dragDepth++; $('dropOverlay').hidden = false; } });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('dropOverlay').hidden = true; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropOverlay').hidden = true;
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) openFile(f);
});
addEventListener('paste', (e) => {
  if (e.target.closest && e.target.closest('textarea, input')) return;
  const text = e.clipboardData && e.clipboardData.getData('text/plain');
  if (!text || text.trim().length < 2) return;
  e.preventDefault();
  if (IS_EXT && /^https?:\/\/\S+$/.test(text.trim())) openUrl(text.trim()); else openText(text);
});

// Keys
addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('textarea, input, select')) { if (e.key === 'Escape') closeAll(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === 'Escape') closeAll();
  else if (k === 'j') step(1);
  else if (k === 'k') step(-1);
  else if (k === 'b') save({ readerBionic: !S.readerBionic });
  else if (k === 'r') save({ ruler: !S.ruler });
  else if (k === 'f') save({ spotlight: !S.spotlight });
  else if (k === '[') save({ strength: Math.max(1, S.strength - 1) });
  else if (k === ']') save({ strength: Math.min(5, S.strength + 1) });
  else if (k === '+' || k === '=') save({ fontSize: Math.min(32, S.fontSize + 1) });
  else if (k === '-' || k === '_') save({ fontSize: Math.max(14, S.fontSize - 1) });
  else if (k === 't') toggle('toc');
  else if (k === 'o') toggle('openSheet');
  else return;
  e.preventDefault();
});

// ------------------------------------------------------------------ welcome document
function welcome() {
  const paras = [
    { type: 'p', text: 'This is your bionic reader. The first letters of every word are bold, so your eyes can hop from anchor to anchor while your brain fills in the rest of each word.' },
    { type: 'p', text: 'Open a PDF, such as a paper, a textbook chapter or lecture notes, and it turns into one calm column of text like this one. Two-column papers are put back in reading order, running headers and page numbers disappear, and words split across lines are joined again. Figures and equations stay one tap away under “View page”.' },
    { type: 'h', level: 2, text: 'Try the focus aids' },
    { type: 'li', text: '• Reading ruler (r): dims everything except the line you are on.' },
    { type: 'li', text: '• Paragraph spotlight (f): fades every paragraph but the current one. Press j and k to step through.' },
    { type: 'li', text: '• Minutes left: the pill in the corner shows how much is left at your reading speed.' },
    { type: 'p', text: 'Change how much of each word is bold with the [ and ] keys, or open Aa. Research on bionic reading is mixed: it helps some people a lot and others not at all. So experiment, and keep the settings that make reading feel lighter for you.' },
  ];
  if (IS_EXT) {
    paras.push({ type: 'h', level: 2, text: 'Everywhere else in Chrome' });
    paras.push({ type: 'li', text: '• Web pages, X/Twitter, blogs and docs turn bionic on their own. Option+Shift+B turns it off for a page; the toolbar button turns it off for a site.' });
    paras.push({ type: 'li', text: '• Long article full of clutter? Option+Shift+D opens it here, clean.' });
    paras.push({ type: 'li', text: '• PDF in a tab? Click “Read as bionic text” in its corner.' });
  } else {
    paras.push({ type: 'h', level: 2, text: 'On iPhone and iPad' });
    paras.push({ type: 'li', text: '• Tap Open to pick a PDF from Files, or paste any text.' });
    paras.push({ type: 'li', text: '• Your place in each document is remembered on this device.' });
  }
  const t = resetDoc();
  current = { key: 'welcome', kind: 'welcome', title: 'Read anything, bionically' };
  setHeader(current.title, 'Start here · a 1-minute read');
  renderBlocks(paras, 0, { count: 0 });
  buildHeadingToc();
  finishOpen(t, null);
}

// ------------------------------------------------------------------ boot
applyLook();
const params = new URLSearchParams(location.search);
if (params.get('file')) openPdfUrl(params.get('file'));
else if (params.get('url')) openUrl(params.get('url'));
else if (params.get('article')) {
  const id = 'article:' + params.get('article');
  const art = await store.get(id);
  if (art) openArticle(art); else showError('This article has expired. Go back to the page and open the reader again.');
} else welcome();

// Keep an unsent paste across page reloads (web version).
const hot = globalThis.claude && globalThis.claude.hot;
if (hot) {
  hot.snapshot(() => ({ paste: $('pasteBox').value }));
  hot.ready((d) => { if (d && d.paste) $('pasteBox').value = d.paste; });
}
