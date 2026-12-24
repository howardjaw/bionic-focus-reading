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
