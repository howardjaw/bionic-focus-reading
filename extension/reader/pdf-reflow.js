/*
 * PDF reflow: turns pdf.js text items into clean reading blocks.
 *
 *   items -> lines -> segments (split on big gaps) -> columns -> reading order
 *         -> paragraphs (joined, de-hyphenated) -> typed blocks
 *
 * Handles one/two/three-column layouts, margin notes, repeated headers and
 * footers, page numbers, footnotes, captions, headings and display maths.
 * Pure functions, no DOM: also runs in Node for testing.
 */
(function (root) {
  'use strict';

  const BULLET_RE = /^\s*([•◦▪▸►‣⁃∙·●○■□➢✓\-–—*]|\(?[a-z0-9]{1,3}[.)]|\[[0-9]{1,3}\])\s+/i;
  const NUM_HEAD_RE = /^((\d{1,2}(\.\d{1,2}){0,3}\.?)|([IVXLC]{1,5}\.)|([A-H]\.(\d{1,2})?))\s+\p{Lu}/u;
  const KNOWN_HEAD_RE = /^(abstract|introduction|related work|background|preliminaries|method(s|ology)?|approach|experiments?|experimental setup|evaluation|results|discussion|conclusions?|references|bibliography|acknowledg(e)?ments?|appendix|limitations|future work|summary|preface|contents|index|keywords|broader impact)s?\b/i;
  const CHAPTER_RE = /^(chapter|part|section|unit|lesson|appendix)\s+([0-9]+|[IVXLC]+|[A-Z])\b/i;
  const CAPTION_RE = /^(fig(ure)?|table|tab\.|algorithm|listing|scheme|chart|exhibit|plate|box)\s*[\dA-Z]+(\.\d+)*\s*[.:|—–-]/i;
  const TERMINAL_RE = /[.!?:;"”’)\]]\s*$/;
  const PAGE_NUM_RE = /^(page\s*)?[\divxlc]{1,6}(\s*(of|\/)\s*\d+)?$/i;

  function median(arr) {
    if (!arr.length) return 0;
    const a = arr.slice().sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)];
  }
  function percentile(arr, p) {
    if (!arr.length) return 0;
    const a = arr.slice().sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
  }
  function mult(m, n) {
    return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3],
      m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  }
  function letterRatio(s) {
    const non = s.replace(/\s+/g, '');
    if (!non.length) return 0;
    const letters = (non.match(/\p{L}/gu) || []).length;
    return letters / non.length;
  }
  function digitRatio(s) {
    const non = s.replace(/\s+/g, '');
    return non.length ? (non.match(/[0-9%.,±]/g) || []).length / non.length : 0;
  }
  function wordCount(s) { const m = s.match(/\S+/g); return m ? m.length : 0; }

  /**
   * Step 1: text items -> segments (pieces of a line, split on wide gaps).
   * `viewport` needs {width, height, transform}.
   */
  function pageSegments(textContent, viewport) {
    const items = [];
    for (const it of textContent.items) {
      if (!it.str || it.str === '' || !it.transform) continue;
      const m = mult(viewport.transform, it.transform);
      const fs = Math.hypot(m[2], m[3]);
      if (fs < 1) continue;
      // Horizontal text only (skips rotated watermarks such as arXiv's margin stamp).
      if (Math.abs(m[1]) > 0.05 * Math.abs(m[0]) + 0.01 || Math.abs(m[2]) > 0.05 * fs) continue;
      const scale = Math.hypot(viewport.transform[0], viewport.transform[1]) || 1;
      items.push({ str: it.str, x: m[4], y: m[5], w: (it.width || 0) * scale, fs, font: it.fontName });
    }
    if (!items.length) return [];
    items.sort((a, b) => a.y - b.y || a.x - b.x);

    // Group into visual lines by baseline.
    const lines = [];
    for (const it of items) {
      let line = null;
      for (let i = lines.length - 1; i >= 0 && i >= lines.length - 4; i--) {
        const L = lines[i];
        if (Math.abs(L.y - it.y) <= 0.42 * Math.max(L.fs, it.fs)) { line = L; break; }
      }
      if (!line) { line = { y: it.y, fs: it.fs, items: [] }; lines.push(line); }
      line.items.push(it);
      if (it.fs > line.fs * 1.05 && it.str.trim()) { line.fs = it.fs; line.y = it.y; }
    }

    // Split lines into segments on wide horizontal gaps (column gutters, table cells).
    const segs = [];
    for (const line of lines) {
      const its = line.items.sort((a, b) => a.x - b.x);
      let cur = null;
      let lastEnd = -Infinity;
      for (const it of its) {
        const blank = !it.str.trim();
        const gap = it.x - lastEnd;
        if (cur && !blank && gap > Math.max(1.0 * line.fs, 6)) { segs.push(finishSeg(cur)); cur = null; }
        if (!cur) {
          if (blank) continue;
          cur = { parts: [], x0: it.x, x1: it.x + it.w, y: it.y, yfs: 0, fs: line.fs, sizes: [], fonts: {} };
        }
        if (!blank) {
          const needSpace = cur.parts.length && gap > 0.12 * line.fs &&
            !/\s$/.test(cur.parts[cur.parts.length - 1]) && !/^\s/.test(it.str);
          if (needSpace) cur.parts.push(' ');
          cur.sizes.push([it.fs, it.str.length]);
          if (it.fs > cur.yfs * 1.05) { cur.yfs = it.fs; cur.y = it.y; } // baseline of the biggest text
          cur.fonts[it.font] = (cur.fonts[it.font] || 0) + it.str.length;
        }
        cur.parts.push(it.str);
        cur.x1 = Math.max(cur.x1, it.x + it.w);
        lastEnd = Math.max(lastEnd, it.x + it.w);
      }
      if (cur) segs.push(finishSeg(cur));
    }
    return segs.filter((s) => s.text.length);
  }

  function finishSeg(cur) {
    const text = cur.parts.join('').replace(/\s+/g, ' ').trim();
    // Dominant font size by character count.
    const bySize = {};
    let best = cur.fs, bestN = 0;
    for (const [fs, n] of cur.sizes) {
      const k = Math.round(fs * 2) / 2;
      bySize[k] = (bySize[k] || 0) + n;
      if (bySize[k] > bestN) { bestN = bySize[k]; best = k; }
    }
    let font = null, fontN = 0;
    for (const f in cur.fonts) if (cur.fonts[f] > fontN) { fontN = cur.fonts[f]; font = f; }
    return { text, x0: cur.x0, x1: cur.x1, y: cur.y, fs: best || cur.fs, font };
  }

  /** Header/footer key: digits removed so "Page 3" and "Page 4" match. */
  function marginKey(s) { return s.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim(); }

  /**
   * Document-wide stats from a sample of pages: body font size and repeated
   * header/footer lines. `pages` = [{segs, height}].
   */
  function learn(pages) {
    const sizeCount = {};
    const marginSeen = {};
    const vocab = new Set();
    for (const p of pages) {
      const keysThisPage = new Set();
      for (const s of p.segs) {
        const k = Math.round(s.fs * 2) / 2;
        sizeCount[k] = (sizeCount[k] || 0) + s.text.length;
        for (const w of s.text.toLowerCase().match(/\p{L}[\p{L}-]*\p{L}/gu) || []) vocab.add(w);
        if (s.y < p.height * 0.09 || s.y > p.height * 0.91) keysThisPage.add(marginKey(s.text));
      }
      keysThisPage.forEach((k) => { marginSeen[k] = (marginSeen[k] || 0) + 1; });
    }
    let body = 10, bodyN = 0;
    for (const k in sizeCount) if (sizeCount[k] > bodyN) { bodyN = sizeCount[k]; body = Number(k); }
    const need = pages.length >= 4 ? Math.max(2, Math.ceil(pages.length * 0.25)) : 2;
    const repeated = new Set(Object.keys(marginSeen).filter((k) => marginSeen[k] >= need && k.length > 0));
    return { body, repeated, vocab, pages: pages.length };
  }

  /**
   * Find text columns from vertical white-space channels: an x position is a
   * gutter when lines sit on both sides of it but almost none cross it.
   * Works for 2-3 column papers and for textbooks with margin notes.
   */
  function findColumns(segs, width, body) {
    const cand = segs.filter((s) => s.text.length >= 10 && s.fs >= body * 0.65 && s.fs <= body * 1.3);
    if (cand.length < 8) return [{ x0: 0, x1: width, side: false }];
    const L = Math.min(...cand.map((s) => s.x0));
    const R = Math.max(...cand.map((s) => s.x1));
    const gx = [];
    for (let x = L + body * 4; x < R - body * 4; x += 2) {
      let cross = 0, left = 0, right = 0;
      for (const s of cand) {
        if (s.x1 <= x) left++;
        else if (s.x0 >= x) right++;
        else cross++;
      }
      if (left >= 3 && right >= 3 && cross <= 0.45 * Math.min(left, right)) gx.push([x, cross]);
    }
    if (!gx.length) return [{ x0: L, x1: R, side: false }];
    // Group neighbouring gutter positions; cut at the least-crossed spot of each group.
    const cuts = [];
    let group = [gx[0]];
    for (let i = 1; i <= gx.length; i++) {
      if (i < gx.length && gx[i][0] - gx[i - 1][0] <= 4) { group.push(gx[i]); continue; }
      const minCross = Math.min(...group.map((g) => g[1]));
      const best = group.filter((g) => g[1] === minCross);
      cuts.push(best[Math.floor(best.length / 2)][0]);
      if (i < gx.length) group = [gx[i]];
    }
    const bounds = [L, ...cuts, R];
    let cols = [];
    for (let i = 0; i < bounds.length - 1; i++) cols.push({ x0: bounds[i], x1: bounds[i + 1] });
    const inside = (s, c) => s.x0 >= c.x0 - body * 0.5 && s.x1 <= c.x1 + body * 0.5;
    cols = cols.filter((c) => cand.filter((s) => inside(s, c)).length >= 3);
    if (cols.length < 2) return [{ x0: L, x1: R, side: false }];
    const chars = cols.map((c) => cand.filter((s) => inside(s, c)).reduce((n, s) => n + s.text.length, 0));
    const maxChars = Math.max(...chars);
    const W = R - L;
    return cols.map((c, i) => ({ x0: c.x0, x1: c.x1, side: chars[i] < maxChars * 0.3 && (c.x1 - c.x0) < W * 0.35 }));
  }

  function assignColumn(s, cols) {
    if (cols.length === 1) return 0;
    const tol = s.fs * 0.5;
    for (let i = 0; i < cols.length; i++) if (s.x0 >= cols[i].x0 - tol && s.x1 <= cols[i].x1 + tol) return i;
    // Mostly inside one column (e.g. a slightly wide equation)?
    const w = Math.max(1, s.x1 - s.x0);
    for (let i = 0; i < cols.length; i++) {
      const ov = Math.min(s.x1, cols[i].x1) - Math.max(s.x0, cols[i].x0);
      const overshoot = Math.max(0, cols[i].x0 - s.x0, s.x1 - cols[i].x1);
      if (ov >= 0.85 * w && overshoot <= s.fs) return i;
    }
    return -1; // spans several columns
  }

  /**
   * Step 2: one page of segments -> ordered blocks.
   * ctx: {stats, pageNum, height, width, prev} where prev describes the last
   * body block of the previous page (for paragraphs that continue across pages).
   * Returns {blocks, cont} — cont is text to append to the previous page's last block.
   */
  function layoutPage(segs, ctx) {
    const { stats, pageNum, height, width } = ctx;
    const body = stats.body;

    // Drop headers, footers and page numbers.
    segs = segs.filter((s) => {
      const inMargin = s.y < height * 0.09 || s.y > height * 0.91;
      if (!inMargin) return true;
      const key = marginKey(s.text);
      if (stats.repeated.has(key)) return false;
      if (PAGE_NUM_RE.test(s.text.trim()) && s.text.length <= 12) return false;
      return true;
    });
    if (!segs.length) return { blocks: [], cont: null, empty: true };

    const cols = findColumns(segs, width, body);
    segs.forEach((s) => { s.col = assignColumn(s, cols); });

    // Column edges (for "is this line full width?").
    const edges = cols.map((c, i) => {
      const inCol = segs.filter((s) => s.col === i && s.fs >= body * 0.8 && s.fs <= body * 1.25 && s.text.length > 12);
      return {
        left: inCol.length ? percentile(inCol.map((s) => s.x0), 0.15) : c.x0,
        right: inCol.length ? percentile(inCol.map((s) => s.x1), 0.85) : c.x1,
      };
    });
    const spanEdge = {
      left: percentile(segs.map((s) => s.x0), 0.1),
      right: percentile(segs.map((s) => s.x1), 0.9),
    };
    const edgeOf = (s) => (s.col >= 0 ? edges[s.col] : spanEdge);

    // Reading order: spanning segments cut the page into regions; inside a
    // region, main columns left-to-right, then side (margin) columns.
    const colOrder = cols.map((c, i) => i).sort((a, b) => (cols[a].side - cols[b].side) || (cols[a].x0 - cols[b].x0));
    const rank = {};
    colOrder.forEach((c, r) => { rank[c] = r; });
    const sorted = segs.slice().sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const ordered = [];
    let buf = [];
    const flush = () => {
      buf.sort((a, b) => rank[a.col] - rank[b.col] || a.y - b.y || a.x0 - b.x0);
      ordered.push(...buf);
      buf = [];
    };
    for (const s of sorted) {
      if (s.col === -1) { flush(); ordered.push(s); } else buf.push(s);
    }
    flush();

    // Typical line spacing per column.
    const spacing = {};
    for (let i = 1; i < ordered.length; i++) {
      const a = ordered[i - 1], b = ordered[i];
      if (a.col !== b.col) continue;
      const dy = b.y - a.y;
      if (dy > 0.8 * a.fs && dy < 2.5 * a.fs && Math.abs(a.fs - b.fs) < 0.5) (spacing[a.col] = spacing[a.col] || []).push(dy);
    }
    const lineGap = (col, fs) => (spacing[col] && spacing[col].length >= 3 ? median(spacing[col]) : fs * 1.25);

    // Local edges: the widest neighbouring lines of the same size in the same
    // column. Handles indented blocks (abstracts, quotes) that never reach the
    // column edge.
    const localEdge = new Map();
    const edgesNear = (s) => {
      if (localEdge.has(s)) return localEdge.get(s);
      let left = Infinity, right = -Infinity;
      for (const o of segs) {
        if (o.col !== s.col || Math.abs(o.y - s.y) > 7 * s.fs || Math.abs(o.fs - s.fs) > s.fs * 0.12 || o.text.length < 8) continue;
        if (o.x0 < left) left = o.x0;
        if (o.x1 > right) right = o.x1;
      }
      const e = edgeOf(s);
      const res = { left: isFinite(left) ? left : e.left, right: isFinite(right) ? Math.min(right, e.right + 0.6 * s.fs) : e.right };
      localEdge.set(s, res);
      return res;
    };
    const charW = (s) => Math.max(s.fs * 0.35, (s.x1 - s.x0) / Math.max(1, s.text.length));
    const roomLeft = (s) => edgesNear(s).right - s.x1;
    const isFull = (s) => roomLeft(s) <= Math.max(1.6 * s.fs, (edgesNear(s).right - edgesNear(s).left) * 0.05);
    // A line "wraps" into the next when the next line's first word would not
    // have fit in the space left at the end of it (works for ragged-right text).
    const firstWordLen = (t) => ((t.match(/^\S+/) || [''])[0]).length;
    const wraps = (prev, next) => isFull(prev) || roomLeft(prev) < (firstWordLen(next.text) + 1.5) * charW(prev);
    const isIndented = (s) => s.x0 > edgesNear(s).left + 0.6 * s.fs;
    const headingSize = (s) => s.fs >= body * 1.12;

    // Build paragraphs.
    const paras = [];
    let cur = null;
    const startPara = (s) => {
      cur = { lines: [s], fs: s.fs, col: s.col, contX0: null, firstFull: isFull(s) };
      paras.push(cur);
    };
    for (const s of ordered) {
      if (!cur) { startPara(s); continue; }
      const prev = cur.lines[cur.lines.length - 1];
      const sameSize = Math.abs(s.fs - prev.fs) <= Math.max(0.6, body * 0.1);
      const flowJump = s.col !== prev.col || s.y < prev.y - 0.5 * s.fs;
      const startsList = BULLET_RE.test(s.text) && !/^\s*[\-–—]\s*\p{Ll}/u.test(s.text);
      let joins = false;
      if (sameSize && !startsList) {
        if (headingSize(s) && headingSize(prev)) {
          // Multi-line titles/headings.
          joins = !flowJump && s.y - prev.y <= s.fs * 1.75;
        } else if (flowJump) {
          joins = wraps(prev, s) && !isIndented(s) && !TERMINAL_RE.test(prev.text.slice(-2)) || (wraps(prev, s) && /^\p{Ll}/u.test(s.text));
        } else {
          const dy = s.y - prev.y;
          const gapOk = dy <= lineGap(s.col, s.fs) * 1.32 + 0.5;
          if (gapOk && wraps(prev, s)) {
            if (cur.lines.length === 1) joins = true; // 2nd line: any indent
            else joins = Math.abs(s.x0 - cur.contX0) <= 0.7 * s.fs || (s.x0 > cur.contX0 && s.x0 < cur.contX0 + 0.7 * s.fs);
          }
        }
      }
      if (joins) {
        if (cur.lines.length === 1) cur.contX0 = s.x0;
        cur.lines.push(s);
      } else {
        startPara(s);
      }
    }

    // Join line text with de-hyphenation; classify.
    const blocks = paras.map((p) => {
      let text = '';
      for (const l of p.lines) {
        const t = l.text;
        if (!text) { text = t; continue; }
        text = joinText(text, t, stats.vocab);
      }
      text = text.replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim();
      const first = p.lines[0];
      const last = p.lines[p.lines.length - 1];
      const fs = median(p.lines.map((l) => l.fs));
      const words = wordCount(text);
      const block = {
        type: 'p', text, page: pageNum, fs, words, y: first.y,
        lastFull: !TERMINAL_RE.test(text) || isFull(last), lastRoom: roomLeft(last), lastCharW: charW(last),
        lastCol: last.col, lines: p.lines.length,
      };
      const ratio = letterRatio(text);
      const oneLine = p.lines.length <= 2;
      if (CAPTION_RE.test(text)) block.type = 'caption';
      else if (words <= 25 && fs >= body * 1.12 && ratio > 0.5) block.type = 'h';
      else if (oneLine && words <= 14 && ratio > 0.6 && (NUM_HEAD_RE.test(text) || CHAPTER_RE.test(text)) && !TERMINAL_RE.test(text.slice(-1)) && fs >= body * 0.95) block.type = 'h';
      else if (oneLine && words <= 5 && ratio > 0.7 && KNOWN_HEAD_RE.test(text) && !/[.,;]$/.test(text)) block.type = 'h';
      else if (ratio < 0.55 || (words <= 3 && text.length < 18 && ratio < 0.8)) block.type = 'noise';
      else if (words <= 24 && p.lines.length <= 2 && digitRatio(text) > 0.22 && !TERMINAL_RE.test(text)) block.type = 'noise'; // table row
      else if (words <= 3 && text.length < 30 && !TERMINAL_RE.test(text)) block.type = 'frag';
      else if (fs < body * 0.88 && first.y > height * 0.72) block.type = 'note';
      else if (BULLET_RE.test(text)) block.type = 'li';
      else if (fs < body * 0.88) block.small = true;
      if (block.type === 'h') {
        const r = fs / body;
        block.level = r >= 1.6 ? 1 : r >= 1.25 ? 2 : 3;
      }
      return block;
    });

    // Paragraph that continues from the previous page?
    let cont = null;
    const prev = ctx.prev;
    if (prev && prev.type === 'p' && prev.lastFull && blocks.length) {
      const firstBody = blocks.findIndex((b) => b.type !== 'note' && b.type !== 'noise' && b.type !== 'frag');
      const b = blocks[firstBody];
      if (b && firstBody === 0 && b.type === 'p' && Math.abs(b.fs - prev.fs) <= body * 0.1) {
        const firstLine = paras[firstBody].lines[0];
        const fits = prev.lastRoom != null && prev.lastRoom > (firstWordLen(b.text) + 1.5) * prev.lastCharW + b.fs;
        if (!fits && (!isIndented(firstLine) || /^\p{Ll}/u.test(b.text))) {
          cont = b;
          blocks.splice(firstBody, 1);
        }
      }
    }

    // Footnotes go last on the page so the main text flows.
    const notes = blocks.filter((b) => b.type === 'note');
    const main = blocks.filter((b) => b.type !== 'note');
    return { blocks: main.concat(notes), cont, columns: cols.length };
  }

  /** Joins a continuation onto the previous block's text (handles hyphenation). */
  function joinText(a, b, vocab) {
    if (/\u00AD$/.test(a)) return a.slice(0, -1) + b;
    if (/\p{L}[-\u2010]$/u.test(a) && /^\p{Ll}/u.test(b)) {
      const head = (a.match(/(\p{L}[\p{L}-]*)[-\u2010]$/u) || [])[1] || '';
      const tail = (b.match(/^[\p{L}-]+/u) || [''])[0];
      const compound = (head + '-' + tail).toLowerCase();
      const joined = (head + tail).toLowerCase();
      // Keep the hyphen for real compounds ("create-and-edit", "execution-verified").
      const keep = tail.includes('-') || head.includes('-') ||
        (vocab && vocab.has(compound) && !vocab.has(joined));
      return keep ? a.slice(0, -1) + '-' + b : a.slice(0, -1) + b;
    }
    return a + ' ' + b;
  }

  root.BionicReflow = { pageSegments, learn, layoutPage, joinText, marginKey };
})(typeof globalThis !== 'undefined' ? globalThis : this);
