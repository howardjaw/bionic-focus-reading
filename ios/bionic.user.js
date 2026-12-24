// ==UserScript==
// @name         Bionic reading
// @description  Bionic reading on every page: bolds the start of each word so long text is easier to follow.
// @version      1.0.0
// @match        *://*/*
// @exclude      *://*.claude.ai/*
// @run-at       document-end
// @grant        none
// @noframes
// ==/UserScript==
(function () {
globalThis.__BIONIC_STANDALONE = true; // never act as the Chrome extension, even where chrome.* exists
var style = document.createElement('style');
style.textContent = "/* Bionic text */\n.bnc-w { all: unset; display: inline; }\n.bnc-b { font-weight: var(--bnc-weight, 700) !important; }\n.bnc-r { opacity: var(--bnc-fade, 1); }\nh1 .bnc-b, h2 .bnc-b, h3 .bnc-b, strong .bnc-b, b .bnc-b { font-weight: 900 !important; }\n\n/* Paragraph spotlight */\nhtml.bnc-spot [data-bnc-blk] { opacity: .28; transition: opacity .18s ease; }\nhtml.bnc-spot [data-bnc-blk].bnc-on,\nhtml.bnc-spot [data-bnc-blk].bnc-on-anc,\nhtml.bnc-spot .bnc-on [data-bnc-blk] { opacity: 1; }\n\n/* Time-left pill + progress bar */\n#bnc-pill {\n  position: fixed; right: 16px; bottom: 16px; z-index: 2147483646;\n  font: 600 12px/1 -apple-system, BlinkMacSystemFont, \"Segoe UI\", system-ui, sans-serif;\n  letter-spacing: .01em; color: #ffffff; background: rgba(21, 23, 28, .86);\n  padding: 7px 11px; border-radius: 999px; pointer-events: none;\n  box-shadow: 0 2px 10px rgba(0, 0, 0, .18); backdrop-filter: blur(6px);\n}\n#bnc-bar { position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 2147483646; pointer-events: none; }\n#bnc-bar > div { height: 100%; width: 0; background: #2f45ff; transition: width .3s ease; }\n";
(document.head || document.documentElement).appendChild(style);
/*
 * Bionic core: turns plain text into "bionic" text, where the first part of
 * each word is bold so the eye can anchor on it and the brain fills in the rest.
 *
 * Shared by the Chrome extension (page script, popup, reader), the iPhone/iPad
 * userscript and the bookmarklet. No dependencies; classic script that sets
 * globalThis.BionicCore.
 */
(function (root) {
  'use strict';

  // A "word" is a run of letters, optionally with inner apostrophes (don't, l'été).
  // Digits are left alone: bolding half of "2024" reads oddly.
  const WORD_RE = /\p{L}[\p{L}\p{M}]*(?:['\u2019]\p{L}[\p{L}\p{M}]*)*/gu;

  // Scripts with no letters-within-words structure; bionic reading does not apply.
  const NO_BIONIC_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;

  const HAS_LETTER_RE = /\p{L}/u;

  // Strength 1..5 -> share of each word to bold.
  const RATIOS = [0, 0.25, 0.35, 0.45, 0.55, 0.65];

  const DEFAULT_OPTS = { strength: 3, saccade: 1 };

  /** How many leading characters of a word of length n to bold. */
  function headLength(n, strength) {
    if (n <= 1) return n;
    if (n === 2) return 1;
    if (n === 3) return strength >= 4 ? 2 : 1;
    const r = RATIOS[Math.min(5, Math.max(1, strength | 0))] || RATIOS[3];
    return Math.min(n - 1, Math.max(1, Math.round(n * r)));
  }

  /**
   * Split text into segments: {k:'b'|'r'|'n', s}
   *   b = bold head of a word, r = rest of the word, n = everything else.
   * `state` carries the word counter across calls so "every 2nd word" stays
   * consistent across element boundaries.
   */
  function segments(text, opts, state) {
    opts = opts || DEFAULT_OPTS;
    state = state || { count: 0 };
    const strength = opts.strength || 3;
    const saccade = Math.max(1, opts.saccade || 1);
    const out = [];
    let last = 0;
    WORD_RE.lastIndex = 0;
    let m;
    while ((m = WORD_RE.exec(text)) !== null) {
      const word = m[0];
      if (NO_BIONIC_RE.test(word)) continue; // leave CJK etc. untouched (stays in the 'n' run)
      if (m.index > last) out.push({ k: 'n', s: text.slice(last, m.index) });
      const apply = state.count % saccade === 0;
      state.count++;
      if (!apply) {
        out.push({ k: 'n', s: word });
      } else {
        // Work in code points so emoji/surrogates never get split.
        const chars = Array.from(word);
        const h = headLength(chars.length, strength);
        out.push({ k: 'b', s: chars.slice(0, h).join('') });
        if (h < chars.length) out.push({ k: 'r', s: chars.slice(h).join('') });
      }
      last = m.index + word.length;
    }
    if (last < text.length) out.push({ k: 'n', s: text.slice(last) });
    return out;
  }

  /** Build a DocumentFragment with <b class="bnc-b"> heads and <span class="bnc-r"> rests. */
  function toFragment(text, opts, doc, state) {
    doc = doc || root.document;
    const frag = doc.createDocumentFragment();
    const segs = segments(text, opts, state);
    let pending = '';
    for (const seg of segs) {
      if (seg.k === 'n') { pending += seg.s; continue; }
      if (pending) { frag.appendChild(doc.createTextNode(pending)); pending = ''; }
      const el = doc.createElement(seg.k === 'b' ? 'b' : 'span');
      el.className = seg.k === 'b' ? 'bnc-b' : 'bnc-r';
      el.textContent = seg.s;
      frag.appendChild(el);
    }
    if (pending) frag.appendChild(doc.createTextNode(pending));
    return frag;
  }

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function escapeHTML(s) { return s.replace(/[&<>"']/g, (c) => ESC[c]); }

  /** Same as toFragment but returns an HTML string (fast path for big documents). */
  function toHTML(text, opts, state) {
    let html = '';
    for (const seg of segments(text, opts, state)) {
      const s = escapeHTML(seg.s);
      if (seg.k === 'b') html += '<b class="bnc-b">' + s + '</b>';
      else if (seg.k === 'r') html += '<span class="bnc-r">' + s + '</span>';
      else html += s;
    }
    return html;
  }

  function hasLetters(text) { return HAS_LETTER_RE.test(text); }

  function countWords(text) {
    const m = text.match(/\S+/g);
    return m ? m.length : 0;
  }

  /** CSS shared by every surface. Variables let settings change live without re-rendering. */
  const BASE_CSS = [
    '.bnc-b{font-weight:var(--bnc-weight,700)!important;font-style:inherit;color:inherit;}',
    '.bnc-r{opacity:var(--bnc-fade,1);font-weight:inherit;}',
  ].join('\n');

  root.BionicCore = {
    segments, toFragment, toHTML, headLength, hasLetters, countWords, escapeHTML,
    BASE_CSS, RATIOS, NO_BIONIC_RE,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

/*
 * Settings shared by every part of the extension. Uses chrome.storage.sync when
 * running as an extension, and falls back to localStorage elsewhere (the
 * standalone web reader for iPhone/iPad, the userscript).
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    // Bionic text
    enabled: true,          // master switch
    strength: 3,            // 1..5: how much of each word is bold
    saccade: 1,             // bold every Nth word
    weight: 700,            // weight of the bold part
    fade: 1,                // opacity of the rest of each word (1 = no fade)
    disabledSites: [],      // hostnames where page bionic is off
    // Focus aids
    ruler: false,           // reading ruler that follows the pointer
    rulerSize: 44,          // px height of the clear band
    rulerDim: 0.45,         // how dark the area outside the band gets
    spotlight: false,       // dim every paragraph except the current one
    timeLeft: true,         // "x min left" pill on long reads
    wpm: 230,               // reading speed used for time estimates
    // PDFs
    pdfButton: true,        // show "Read bionic" button on PDF tabs
    pdfAuto: false,         // open PDFs in the Bionic Reader automatically
    // Reader typography
    readerBionic: true,     // bionic on in the reader (separate from page switch)
    theme: 'auto',          // auto | light | sepia | dark
    font: 'sans',           // sans | serif | readable
    fontSize: 20,
    lineHeight: 1.75,
    measure: 66,            // line length in characters
    spacing: 0,             // extra letter spacing (em/100)
  };

  const KEY = 'bionicSettings';
  const hasChrome = !root.__BIONIC_STANDALONE && typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.sync);

  function withDefaults(obj) {
    return Object.assign({}, DEFAULTS, obj || {});
  }

  async function get() {
    if (hasChrome) {
      const res = await chrome.storage.sync.get(KEY);
      return withDefaults(res[KEY]);
    }
    try { return withDefaults(JSON.parse(root.localStorage.getItem(KEY) || '{}')); }
    catch (e) { return withDefaults({}); }
  }

  // Writes are queued so quick successive changes (a slider drag, two toggles)
  // never read a stale copy and overwrite each other.
  let queue = Promise.resolve();
  function set(patch) {
    const run = queue.then(() => write(patch));
    queue = run.catch(() => {});
    return run;
  }

  async function write(patch) {
    const cur = await get();
    const next = Object.assign(cur, patch);
    if (hasChrome) {
      await chrome.storage.sync.set({ [KEY]: next });
    } else {
      try { root.localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { /* private mode */ }
      localListeners.forEach((cb) => cb(next));
    }
    return next;
  }

  const localListeners = new Set();
  function onChange(cb) {
    if (hasChrome) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes[KEY]) cb(withDefaults(changes[KEY].newValue));
      });
    } else {
      localListeners.add(cb);
      root.addEventListener && root.addEventListener('storage', (e) => {
        if (e.key === KEY) cb(withDefaults(JSON.parse(e.newValue || '{}')));
      });
    }
  }

  function siteEnabled(s, hostname) {
    return s.enabled && !(s.disabledSites || []).includes(hostname);
  }

  root.BionicSettings = { DEFAULTS, get, set, onChange, siteEnabled };
})(typeof globalThis !== 'undefined' ? globalThis : this);

/*
 * Page script: makes the text on any web page bionic, and adds optional focus
 * aids (reading ruler, paragraph spotlight, time-left pill).
 *
 * How text is changed without breaking sites like X/Twitter (React):
 * the original text node T is kept in place (emptied) and a sibling
 * <span class="bnc-w"> with the bionic version is inserted right after it.
 * The framework keeps its reference to T, so its own updates still land;
 * a MutationObserver re-renders our span when T changes or disappears.
 */
(function () {
  'use strict';
  if (window.__bionicPage) return;
  window.__bionicPage = true;

  const Core = globalThis.BionicCore;
  const Settings = globalThis.BionicSettings;
  const IS_EXT = !globalThis.__BIONIC_STANDALONE && !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
  const IS_TOP = window === window.top;
  const HOST = location.hostname;

  // ---------------------------------------------------------------- PDF tabs
  if (document.contentType === 'application/pdf') {
    if (IS_TOP && IS_EXT) setupPdfTab();
    return;
  }
  if (document.contentType && !/html|xml/.test(document.contentType)) return;

  // ---------------------------------------------------------------- state
  let S = Object.assign({}, Settings.DEFAULTS);
  let active = false;        // bionic currently applied on this page
  let pageOverride = null;   // true/false when toggled with the shortcut (not saved)
  const state = { count: 0 };

  const wrapOf = new WeakMap();   // text node -> our span
  const textOf = new WeakMap();   // our span -> text node
  const origOf = new WeakMap();   // text node -> original text
  const blockCache = new WeakMap();
  const blockWordCache = new WeakMap();
  const blockWords = new Map();   // marked block -> words we bionic-ified in it
  const observedRoots = new WeakSet();

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'BUTTON',
    'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'TT', 'MATH', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE',
    'HEAD', 'TITLE', 'NAV', 'MJX-CONTAINER', 'MJX-MATH', 'VIDEO', 'AUDIO', 'MAP', 'svg', 'math']);
  const SKIP_ROLES = new Set(['button', 'textbox', 'searchbox', 'combobox', 'menu', 'menubar', 'menuitem', 'tab',
    'tablist', 'navigation', 'toolbar', 'slider', 'switch', 'code', 'math', 'img']);
  const SKIP_CLASS = /\b(katex|MathJax|mjx-|MathJax_|CodeMirror|monaco|ace_|cm-|hljs|highlight-source|prism|token|bnc-ui)\b/;
  const BLOCK_TAGS = new Set(['P', 'LI', 'DD', 'DT', 'TD', 'TH', 'BLOCKQUOTE', 'FIGCAPTION', 'H1', 'H2', 'H3', 'H4',
    'H5', 'H6', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'BODY', 'CAPTION', 'SUMMARY', 'ASIDE', 'HEADER', 'FOOTER',
    'LABEL', 'FIGURE', 'DETAILS', 'FORM']);
  const PROSE_TAGS = new Set(['P', 'BLOCKQUOTE', 'FIGCAPTION', 'DD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'CAPTION', 'TD', 'TH']);
  const FEED_SITES = /(^|\.)(x\.com|twitter\.com|facebook\.com|instagram\.com|linkedin\.com|threads\.net|bsky\.app|youtube\.com|reddit\.com|tiktok\.com|mail\.google\.com)$/;

  function rejectEl(el) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    const role = el.getAttribute('role');
    if (role && SKIP_ROLES.has(role)) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    const cls = el.getAttribute('class');
    if (cls && SKIP_CLASS.test(cls)) return true;
    return el.id ? el.id.startsWith('bnc-') : false;
  }

  function insideRejected(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      if (rejectEl(el) || (el.classList && el.classList.contains('bnc-w'))) return true;
      el = el.parentElement || (el.parentNode && el.parentNode.host) || null;
    }
    return false;
  }

  function blockOf(el) {
    if (!el) return null;
    if (blockCache.has(el)) return blockCache.get(el);
    let b = el;
    while (b && !BLOCK_TAGS.has(b.tagName)) b = b.parentElement;
    b = b || el;
    blockCache.set(el, b);
    return b;
  }

  function wordsIn(block) {
    let n = blockWordCache.get(block);
    if (n === undefined) {
      // textContent of a huge container is expensive; cap the sample.
      const t = block === document.body ? '' : (block.textContent || '').slice(0, 2000);
      n = Core.countWords(t);
      blockWordCache.set(block, n);
    }
    return n;
  }

  function eligible(t) {
    const d = t.data;
    if (!d || d.length < 2 || wrapOf.has(t) || !Core.hasLetters(d)) return false;
    const parent = t.parentElement;
    if (!parent || parent.classList.contains('bnc-w')) return false;
    const block = blockOf(parent);
    const need = PROSE_TAGS.has(block.tagName) ? 1 : 5;
    return wordsIn(block) >= need;
  }

  function opts() { return { strength: S.strength, saccade: S.saccade }; }

  function wrap(t) {
    const text = t.data;
    const w = document.createElement('span');
    w.className = 'bnc-w';
    w.appendChild(Core.toFragment(text, opts(), document, state));
    t.parentNode.insertBefore(w, t.nextSibling);
    origOf.set(t, text);
    wrapOf.set(t, w);
    textOf.set(w, t);
    t.data = '';
    const block = blockOf(t.parentElement);
    if (block && block !== document.body) {
      if (!block.hasAttribute('data-bnc-blk')) block.setAttribute('data-bnc-blk', '');
      blockWords.set(block, (blockWords.get(block) || 0) + Core.countWords(text));
    }
  }

  function rewrap(t) {
    const w = wrapOf.get(t);
    if (!w || !w.isConnected) { wrapOf.delete(t); return; }
    const text = t.data;
    origOf.set(t, text);
    w.textContent = '';
    w.appendChild(Core.toFragment(text, opts(), document, state));
    t.data = '';
  }

  // ---------------------------------------------------------------- scanning
  const queue = new Set();
  let scheduled = false;

  function queueNode(n) { if (active) { queue.add(n); schedule(); } }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    const run = (deadline) => { scheduled = false; processQueue(deadline); };
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 250 });
    else setTimeout(run, 30);
  }

  function collectText(root, out) {
    if (root.nodeType === 3) { if (!insideRejected(root)) out.push(root); return; }
    if (root.nodeType === 1 && (root.classList.contains('bnc-w') || insideRejected(root))) return;
    if (root.nodeType === 1 && rejectEl(root)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        if (n.classList.contains('bnc-w') || rejectEl(n)) return NodeFilter.FILTER_REJECT;
        if (n.shadowRoot && !observedRoots.has(n.shadowRoot)) adoptShadow(n.shadowRoot);
        return NodeFilter.FILTER_SKIP;
      },
    });
    let n;
    while ((n = walker.nextNode())) out.push(n);
  }

  function processQueue(deadline) {
    if (!active) { queue.clear(); return; }
    handleRecords(observer.takeRecords());
    const roots = Array.from(queue);
    queue.clear();
    const nodes = [];
    for (const r of roots) if (r.isConnected) collectText(r, nodes);
    let i = 0;
    const budget = () => (deadline && deadline.timeRemaining ? deadline.timeRemaining() > 2 : true);
    const started = performance.now();
    while (i < nodes.length && (budget() || performance.now() - started < 12)) {
      const t = nodes[i++];
      if (t.isConnected && eligible(t)) wrap(t);
      if (performance.now() - started > 40) break;
    }
    observer.takeRecords(); // discard records caused by our own changes
    if (i < nodes.length) {
      // Re-queue the rest by their (still unprocessed) text nodes.
      for (; i < nodes.length; i++) queue.add(nodes[i]);
      schedule();
    }
    updateTimeLeftSoon();
  }

  // ---------------------------------------------------------------- observer
  const observer = new MutationObserver((records) => { handleRecords(records); schedule(); });
  const OBS = { childList: true, subtree: true, characterData: true };

  function handleRecords(records) {
    for (const r of records) {
      if (r.type === 'characterData') {
        const t = r.target;
        if (wrapOf.has(t)) { if (t.data !== '') rewrap(t); }
        else if (t.nodeType === 3) queue.add(t);
        continue;
      }
      r.removedNodes.forEach((n) => {
        if (n.nodeType !== 3 || !wrapOf.has(n)) return;
        const w = wrapOf.get(n);
        if (n.isConnected) n.parentNode.insertBefore(w, n.nextSibling); // moved: follow it
        else { w.remove(); wrapOf.delete(n); }
      });
      r.addedNodes.forEach((n) => {
        if (n.nodeType === 3 || (n.nodeType === 1 && !n.classList.contains('bnc-w') && !(n.id || '').startsWith('bnc-'))) queue.add(n);
      });
    }
    // DOM changes we just made (moving/removing spans) are harmless to re-observe.
  }

  function adoptShadow(sr) {
    observedRoots.add(sr);
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(Core.BASE_CSS);
      sr.adoptedStyleSheets = [...sr.adoptedStyleSheets, sheet];
    } catch (e) { /* <b> is bold by default anyway */ }
    if (active) observer.observe(sr, OBS);
    queue.add(sr);
  }

  // ---------------------------------------------------------------- on / off
  function shouldBeActive() {
    if (pageOverride !== null) return pageOverride;
    return Settings.siteEnabled(S, HOST);
  }

  function start() {
    if (active || !document.body) return;
    active = true;
    state.count = 0;
    observer.observe(document.body, OBS);
    queueNode(document.body);
  }

  function stop() {
    if (!active) return;
    active = false;
    observer.disconnect();
    queue.clear();
    document.querySelectorAll('span.bnc-w').forEach((w) => {
      const t = textOf.get(w);
      if (t && t.parentNode === w.parentNode && t.data === '') {
        t.data = origOf.get(t) != null ? origOf.get(t) : w.textContent;
        wrapOf.delete(t);
      } else if (w.parentNode) {
        w.parentNode.insertBefore(document.createTextNode(w.textContent), w);
      }
      w.remove();
    });
    document.querySelectorAll('[data-bnc-blk]').forEach((b) => b.removeAttribute('data-bnc-blk'));
    blockWords.clear();
    observer.takeRecords();
    updateTimeLeftSoon();
  }

  function restart() { stop(); if (shouldBeActive()) start(); }

  function applyVars() {
    const st = document.documentElement.style;
    st.setProperty('--bnc-weight', String(S.weight));
    st.setProperty('--bnc-fade', String(S.fade));
  }

  // ---------------------------------------------------------------- focus aids
  let rulerTop = null, rulerBot = null, rulerY = null, rulerRaf = 0;

  function uiEl(id, css) {
    const el = document.createElement('div');
    el.id = id;
    el.className = 'bnc-ui';
    el.style.cssText = css;
    document.documentElement.appendChild(el);
    return el;
  }

  function setRuler(on) {
    if (!IS_TOP) return;
    if (on && !rulerTop) {
      const base = 'position:fixed;left:0;right:0;pointer-events:none;z-index:2147483646;transition:background .2s;';
      rulerTop = uiEl('bnc-ruler-top', base + 'top:0;');
      rulerBot = uiEl('bnc-ruler-bot', base + 'bottom:0;');
      if (rulerY == null) rulerY = Math.round(innerHeight * 0.4);
      window.addEventListener('mousemove', onRulerMove, { passive: true });
      drawRuler();
    } else if (!on && rulerTop) {
      rulerTop.remove(); rulerBot.remove(); rulerTop = rulerBot = null;
      window.removeEventListener('mousemove', onRulerMove);
    }
  }
  function onRulerMove(e) {
    rulerY = e.clientY;
    if (!rulerRaf) rulerRaf = requestAnimationFrame(() => { rulerRaf = 0; drawRuler(); });
  }
  function drawRuler() {
    if (!rulerTop) return;
    const half = S.rulerSize / 2;
    const bg = 'rgba(15,17,22,' + S.rulerDim + ')';
    rulerTop.style.height = Math.max(0, rulerY - half) + 'px';
    rulerTop.style.background = bg;
    rulerTop.style.boxShadow = '0 1px 0 rgba(47,69,255,.75)';
    rulerBot.style.top = (rulerY + half) + 'px';
    rulerBot.style.background = bg;
    rulerBot.style.boxShadow = '0 -1px 0 rgba(47,69,255,.75)';
  }

  let spotOn = false, spotCur = null;
  function setSpotlight(on) {
    if (!IS_TOP) return;
    spotOn = on;
    document.documentElement.classList.toggle('bnc-spot', on);
    if (on) {
      document.addEventListener('mouseover', onSpotOver, { passive: true });
      document.addEventListener('keydown', onSpotKey, true);
      if (!spotCur) {
        const first = visibleBlocks().find((b) => b.getBoundingClientRect().top > 60);
        if (first) setSpot(first);
      }
    } else {
      document.removeEventListener('mouseover', onSpotOver);
      document.removeEventListener('keydown', onSpotKey, true);
      setSpot(null);
    }
  }
  function setSpot(b) {
    document.querySelectorAll('.bnc-on, .bnc-on-anc').forEach((e) => e.classList.remove('bnc-on', 'bnc-on-anc'));
    spotCur = b;
    if (!b) return;
    b.classList.add('bnc-on');
    let p = b.parentElement;
    while (p) { if (p.hasAttribute && p.hasAttribute('data-bnc-blk')) p.classList.add('bnc-on-anc'); p = p.parentElement; }
  }
  function onSpotOver(e) {
    const b = e.target.closest && e.target.closest('[data-bnc-blk]');
    if (b && b !== spotCur) setSpot(b);
  }
  function visibleBlocks() {
    return Array.from(document.querySelectorAll('[data-bnc-blk]')).filter((b) => {
      if (b.querySelector('[data-bnc-blk]')) return false; // innermost blocks only
      const r = b.getBoundingClientRect();
      return r.height > 0 && r.width > 0;
    });
  }
  function onSpotKey(e) {
    if (!e.altKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const a = document.activeElement;
    if (a && (a.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(a.tagName))) return;
    e.preventDefault();
    const list = visibleBlocks();
    let i = list.indexOf(spotCur);
    if (i < 0) i = list.findIndex((b) => b.getBoundingClientRect().top > 0) - (e.key === 'ArrowDown' ? 1 : 0);
    const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) { setSpot(next); next.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }

  // Time-left pill + thin progress bar, for long reads only.
  let pill = null, bar = null, tlTimer = 0;
  function updateTimeLeftSoon() {
    if (!IS_TOP) return;
    clearTimeout(tlTimer);
    tlTimer = setTimeout(updateTimeLeft, 300);
  }
  function updateTimeLeft() {
    let total = 0;
    blockWords.forEach((n, b) => { if (b.isConnected) total += n; else blockWords.delete(b); });
    const show = S.timeLeft && active && total >= 700 && !FEED_SITES.test(HOST);
    if (!show) { if (pill) { pill.remove(); bar.remove(); pill = bar = null; } return; }
    if (!pill) {
      pill = uiEl('bnc-pill', '');
      bar = uiEl('bnc-bar', '');
      bar.appendChild(document.createElement('div'));
    }
    const line = innerHeight * 0.35;
    let read = 0;
    blockWords.forEach((n, b) => {
      const r = b.getBoundingClientRect();
      if (r.bottom <= line) read += n;
      else if (r.top < line && r.height > 0) read += n * ((line - r.top) / r.height);
    });
    const left = Math.max(0, total - read);
    const mins = Math.ceil(left / Math.max(60, S.wpm));
    pill.textContent = left < 30 ? 'Done \u2713' : (mins <= 1 ? '< 1 min left' : mins + ' min left');
    bar.firstChild.style.width = Math.min(100, (read / total) * 100).toFixed(1) + '%';
  }
  window.addEventListener('scroll', () => { if (pill || (S.timeLeft && active)) updateTimeLeftSoon(); }, { passive: true });

  // ---------------------------------------------------------------- reader view
  function openReaderView() {
    if (!IS_EXT || !globalThis.BionicExtract) return;
    const sel = String(window.getSelection() || '').trim();
    const art = sel.length > 200
      ? { title: document.title, byline: HOST, text: sel }
      : globalThis.BionicExtract.extract(document, location.href);
    chrome.runtime.sendMessage({ type: 'openArticle', article: Object.assign(art, { url: location.href }) });
  }

  // ---------------------------------------------------------------- settings & messages
  function apply(next) {
    const prev = S;
    S = next;
    applyVars();
    const textKeys = ['enabled', 'strength', 'saccade', 'disabledSites'];
    const changed = textKeys.some((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]));
    if (changed) { if (prev.enabled !== next.enabled || JSON.stringify(prev.disabledSites) !== JSON.stringify(next.disabledSites)) pageOverride = null; restart(); }
    setRuler(next.ruler);
    if (rulerTop) drawRuler();
    if (next.spotlight !== spotOn) setSpotlight(next.spotlight);
    updateTimeLeftSoon();
  }

  if (IS_EXT) {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (!msg || !IS_TOP && msg.type !== 'cmd') return;
      if (msg.type === 'cmd') {
        if (msg.name === 'toggle-bionic') { pageOverride = !active; restart(); }
        else if (msg.name === 'toggle-ruler' && IS_TOP) Settings.set({ ruler: !S.ruler });
        else if (msg.name === 'toggle-spotlight' && IS_TOP) Settings.set({ spotlight: !S.spotlight });
        else if (msg.name === 'reader-view' && IS_TOP) openReaderView();
        reply && reply({ ok: true });
      } else if (msg.type === 'status' && IS_TOP) {
        let words = 0;
        blockWords.forEach((n) => { words += n; });
        reply({ active, words, host: HOST, isPdf: false });
      }
    });
  }

  Settings.onChange(apply);
  Settings.get().then((s) => {
    S = s;
    applyVars();
    const go = () => {
      if (shouldBeActive()) start();
      setRuler(S.ruler);
      if (S.spotlight) setSpotlight(true);
    };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
  });

  // Exposed for the userscript/bookmarklet wrappers and for testing.
  window.__bionicPageApi = {
    toggle() { pageOverride = !active; restart(); return active; },
    isActive: () => active,
    stats() { let w = 0; blockWords.forEach((n) => { w += n; }); return { active, words: w, spans: document.querySelectorAll('span.bnc-w').length }; },
  };

  // ---------------------------------------------------------------- PDF tab button
  function setupPdfTab() {
    Settings.get().then((s) => {
      if (location.hash.includes('bnc-original')) return;
      if (s.pdfAuto) { chrome.runtime.sendMessage({ type: 'openPdf', url: location.href, replace: true }); return; }
      if (!s.pdfButton) return;
      const go = () => {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:20px;bottom:20px;z-index:2147483647;';
        const root = host.attachShadow({ mode: 'closed' });
        root.innerHTML = '<style>button{font:600 14px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
          'background:#15171c;color:#fff;border:0;border-radius:999px;padding:12px 18px 12px 14px;cursor:pointer;' +
          'box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;gap:8px;align-items:center}button:hover{background:#262a35}' +
          'b{background:#1d2bd8;color:#fff;border-radius:6px;padding:3px 6px;font-weight:800}' +
          'span.x{opacity:.6;margin-left:6px;font-weight:400}</style>' +
          '<button title="Open this PDF as clean bionic text"><b>Bi</b>Read as bionic text<span class="x" title="Hide">\u2715</span></button>';
        root.querySelector('.x').addEventListener('click', (e) => { e.stopPropagation(); host.remove(); });
        root.querySelector('button').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openPdf', url: location.href }));
        (document.body || document.documentElement).appendChild(host);
      };
      if (document.body) go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
    });
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg && msg.type === 'status') reply({ active: false, words: 0, host: HOST, isPdf: true });
      if (msg && msg.type === 'cmd') chrome.runtime.sendMessage({ type: 'openPdf', url: location.href });
    });
  }
})();


// Small "Bi" button: tap to turn bionic off/on for this site (remembered).
(function () {
  if (window !== window.top) return;
  var KEY = 'bionic-userscript-off';
  var api = window.__bionicPageApi;
  if (!api) return;
  var off = false;
  try { off = localStorage.getItem(KEY) === '1'; } catch (e) {}
  if (off) setTimeout(function () { if (api.isActive()) api.toggle(); }, 0);
  var b = document.createElement('button');
  b.id = 'bnc-us-btn';
  b.className = 'bnc-ui';
  b.textContent = 'Bi';
  b.setAttribute('aria-label', 'Bionic reading on or off');
  b.style.cssText = 'position:fixed;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483647;width:36px;height:36px;border-radius:50%;border:0;' +
    'font:800 14px -apple-system,system-ui,sans-serif;color:#fff;background:#1d2bd8;opacity:.55;box-shadow:0 2px 8px rgba(0,0,0,.25);padding:0';
  function paint() { b.style.background = api.isActive() ? '#1d2bd8' : '#8e93a4'; }
  b.addEventListener('click', function () {
    var on = api.toggle();
    try { localStorage.setItem(KEY, on ? '0' : '1'); } catch (e) {}
    paint();
  });
  setTimeout(paint, 50);
  (document.body || document.documentElement).appendChild(b);
})();
})();
