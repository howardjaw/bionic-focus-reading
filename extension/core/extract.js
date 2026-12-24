/*
 * Small "reader view" extractor: finds the main article on a page and returns
 * clean, safe HTML (no scripts, styles, handlers or tracking widgets).
 * Works on a live document (content script) or a DOMParser document (reader).
 */
(function (root) {
  'use strict';

  const POSITIVE = /article|body|content|entry|main|page|post|text|blog|story|prose|markdown|chapter/i;
  const NEGATIVE = /comment|meta|footer|footnote-back|sidebar|sponsor|advert|promo|related|share|social|newsletter|subscribe|nav|menu|breadcrumb|widget|popup|modal|cookie|banner|signup|recommend|outbrain|taboola/i;

  const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'FORM', 'BUTTON', 'INPUT', 'SELECT',
    'TEXTAREA', 'NAV', 'ASIDE', 'FOOTER', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'OBJECT', 'EMBED', 'TEMPLATE',
    'DIALOG', 'LINK', 'META']);

  const KEEP = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE',
    'CODE', 'EM', 'I', 'STRONG', 'B', 'A', 'IMG', 'FIGURE', 'FIGCAPTION', 'TABLE', 'THEAD', 'TBODY',
    'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'BR', 'HR', 'SUP', 'SUB', 'DL', 'DT', 'DD', 'DIV', 'SECTION',
    'MARK', 'SMALL', 'S', 'U', 'KBD', 'SAMP', 'VAR', 'ABBR', 'Q', 'CITE', 'TIME', 'PICTURE']);

  // MathML survives as-is (minus attributes other than a few safe ones).
  const MATH = new Set(['math', 'mi', 'mo', 'mn', 'ms', 'mtext', 'mrow', 'msup', 'msub', 'msubsup', 'mfrac',
    'msqrt', 'mroot', 'mspace', 'mstyle', 'mtable', 'mtr', 'mtd', 'munder', 'mover', 'munderover',
    'semantics', 'annotation', 'mpadded', 'mphantom', 'menclose', 'mmultiscripts', 'mprescripts', 'none']);

  const SAFE_ATTRS = { A: ['href', 'title'], IMG: ['src', 'alt', 'title', 'width', 'height'], TD: ['colspan', 'rowspan'],
    TH: ['colspan', 'rowspan'], OL: ['start'], math: ['display'], annotation: ['encoding'] };

  function textLen(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim().length; }

  function linkDensity(el) {
    const total = textLen(el) || 1;
    let links = 0;
    el.querySelectorAll('a').forEach((a) => { links += textLen(a); });
    return links / total;
  }

  function classWeight(el) {
    const s = (el.className && typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || '');
    let w = 0;
    if (POSITIVE.test(s)) w += 25;
    if (NEGATIVE.test(s)) w -= 25;
    return w;
  }

  function findMain(doc) {
    // Explicit markers first.
    const explicit = doc.querySelector('[itemprop="articleBody"], .post-content, .entry-content, .article-body, .markdown-body, #mw-content-text, .ltx_page_content');
    if (explicit && textLen(explicit) > 500) return explicit;
    const articles = Array.from(doc.querySelectorAll('article'));
    if (articles.length === 1 && textLen(articles[0]) > 500) return articles[0];

    // Score paragraphs and credit their ancestors (Readability-style, much simplified).
    const scores = new Map();
    const paras = doc.querySelectorAll('p, pre, blockquote, li, td, div > br + br');
    paras.forEach((p) => {
      const len = textLen(p);
      if (len < 25) return;
      const score = 1 + (p.textContent.split(/[,，]/).length - 1) + Math.min(3, Math.floor(len / 100));
      let node = p.parentElement;
      let level = 0;
      while (node && level < 3 && node !== doc.documentElement) {
        if (!scores.has(node)) scores.set(node, classWeight(node));
        scores.set(node, scores.get(node) + score / (level === 0 ? 1 : level * 2));
        node = node.parentElement;
        level++;
      }
    });
    let best = null;
    let bestScore = 0;
    scores.forEach((score, el) => {
      const s = score * (1 - linkDensity(el));
      if (s > bestScore) { bestScore = s; best = el; }
    });
    if (!best) return doc.body;
    // If the winner is a small fragment of a clearly bigger article, climb once.
    const parent = best.parentElement;
    if (parent && parent !== doc.body && scores.get(parent) > bestScore * 0.66) return parent;
    return best;
  }

  function absUrl(u, base) {
    try { return new URL(u, base).href; } catch (e) { return null; }
  }

  function sanitize(src, base, doc) {
    const out = doc.createElement('div');
    (function walk(from, to) {
      for (const node of Array.from(from.childNodes)) {
        if (node.nodeType === 3) { to.appendChild(doc.createTextNode(node.data)); continue; }
        if (node.nodeType !== 1) continue;
        const tag = node.tagName;
        const lower = node.localName;
        if (DROP.has(tag) || DROP.has(tag.toUpperCase())) continue;
        if (node.hidden || node.getAttribute('aria-hidden') === 'true') continue;
        const cls = (typeof node.className === 'string' ? node.className : '') + ' ' + (node.id || '');
        if (NEGATIVE.test(cls) && !POSITIVE.test(cls) && (textLen(node) < 200 || linkDensity(node) > 0.5)) continue;

        if (MATH.has(lower)) {
          const m = doc.createElementNS('http://www.w3.org/1998/Math/MathML', lower);
          (SAFE_ATTRS[lower] || []).forEach((a) => { if (node.hasAttribute(a)) m.setAttribute(a, node.getAttribute(a)); });
          walk(node, m);
          to.appendChild(m);
          continue;
        }
        const up = tag.toUpperCase();
        if (!KEEP.has(up)) { walk(node, to); continue; } // unwrap unknown wrappers (span, font, etc.)
        if (up === 'IMG') {
          const srcUrl = node.getAttribute('data-src') || node.getAttribute('data-lazy-src') || node.currentSrc || node.getAttribute('src');
          const href = srcUrl && absUrl(srcUrl, base);
          if (!href || !/^https?:|^data:image\//.test(href)) continue;
          const img = doc.createElement('img');
          img.src = href;
          img.alt = node.getAttribute('alt') || '';
          img.loading = 'lazy';
          to.appendChild(img);
          continue;
        }
        if (up === 'PICTURE') { const img = node.querySelector('img'); if (img) walk({ childNodes: [img] }, to); continue; }
        const el = doc.createElement(up === 'SECTION' ? 'div' : up.toLowerCase());
        (SAFE_ATTRS[up] || []).forEach((a) => {
          if (!node.hasAttribute(a)) return;
          let v = node.getAttribute(a);
          if (a === 'href') {
            v = absUrl(v, base);
            if (!v || !/^(https?:|mailto:)/.test(v)) return;
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          }
          el.setAttribute(a, v);
        });
        walk(node, el);
        // Drop empty containers left behind.
        if (!['BR', 'HR', 'TD', 'TH'].includes(up) && !el.textContent.trim() && !el.querySelector('img, math')) continue;
        to.appendChild(el);
      }
    })(src, out);
    return out;
  }

  function getTitle(doc) {
    const og = doc.querySelector('meta[property="og:title"]');
    const h1 = doc.querySelector('h1');
    return (og && og.content) || (h1 && h1.textContent.trim()) || doc.title || 'Untitled';
  }

  function getByline(doc) {
    const meta = doc.querySelector('meta[name="author"], meta[property="article:author"]');
    const site = doc.querySelector('meta[property="og:site_name"]');
    return [meta && meta.content, site && site.content].filter(Boolean).join(' · ');
  }

  /** Returns {title, byline, html, words}. */
  function extract(doc, baseUrl) {
    const main = findMain(doc);
    const clean = sanitize(main, baseUrl || doc.baseURI, doc);
    // Remove a leading h1 that just repeats the title.
    const title = getTitle(doc).trim();
    const firstH1 = clean.querySelector('h1');
    if (firstH1 && title.includes(firstH1.textContent.trim().slice(0, 40))) firstH1.remove();
    return {
      title,
      byline: getByline(doc),
      html: clean.innerHTML,
      words: (clean.textContent.match(/\S+/g) || []).length,
    };
  }

  /** Re-sanitize an HTML string (e.g. one handed over from a content script). */
  function clean(html, baseUrl, doc) {
    doc = doc || root.document;
    const parsed = new DOMParser().parseFromString('<!DOCTYPE html><body>' + html, 'text/html');
    return sanitize(parsed.body, baseUrl, doc);
  }

  root.BionicExtract = { extract, clean };
})(typeof globalThis !== 'undefined' ? globalThis : this);
