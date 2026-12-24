/* Bionic bookmarklet: tap once to make the page bionic, tap again to undo.
   Self-contained and small on purpose (works in any browser, incl. iOS Safari). */
(function () {
  var d = document;
  var spans = d.querySelectorAll('span.bnc-bm');
  if (spans.length) {
    spans.forEach(function (s) { s.replaceWith(d.createTextNode(s.textContent)); });
    d.body.normalize();
    return;
  }
  var R = /\p{L}[\p{L}\p{M}]*(?:['\u2019]\p{L}[\p{L}\p{M}]*)*/gu;
  var CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT|SELECT|OPTION|BUTTON|CODE|PRE|KBD|SAMP|MATH|SVG|CANVAS|IFRAME|TEMPLATE|NAV)$/i;
  function head(n) { return n < 4 ? 1 : Math.min(n - 1, Math.round(n * 0.45)); }
  function esc(s) { return s.replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
  var w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT, {
    acceptNode: function (t) {
      for (var e = t.parentElement; e && e !== d.body; e = e.parentElement) {
        if (SKIP.test(e.tagName) || e.isContentEditable) return NodeFilter.FILTER_REJECT;
      }
      return /\p{L}{2}/u.test(t.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  var list = [], t;
  while ((t = w.nextNode())) list.push(t);
  list.forEach(function (t) {
    var s = d.createElement('span');
    s.className = 'bnc-bm';
    var html = '', last = 0, m;
    R.lastIndex = 0;
    while ((m = R.exec(t.data))) {
      html += esc(t.data.slice(last, m.index));
      last = m.index + m[0].length;
      if (CJK.test(m[0])) { html += esc(m[0]); continue; }
      var c = Array.from(m[0]), h = head(c.length);
      html += '<b style="font-weight:700">' + esc(c.slice(0, h).join('')) + '</b>' + esc(c.slice(h).join(''));
    }
    s.innerHTML = html + esc(t.data.slice(last));
    t.replaceWith(s);
  });
})();
