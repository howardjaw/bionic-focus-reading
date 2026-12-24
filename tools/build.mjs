// Builds the iPhone/iPad pieces from the extension's source (no dependencies):
//   ios/bionic.user.js   userscript for the free "Userscripts" Safari extension
//   ios/bookmarklet.txt  one-tap bookmarklet for any browser
//   dist/web/            the Bionic Reader as a standalone web page
// Usage: node tools/build.mjs
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ext = path.join(root, 'extension');
const read = (p) => readFileSync(path.join(ext, p), 'utf8');
const version = JSON.parse(read('manifest.json')).version;

// ---------- userscript
const css = read('content/content.css');
const toggleUi = `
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
})();`;
const userscript = `// ==UserScript==
// @name         Bionic reading
// @description  Bionic reading on every page: bolds the start of each word so long text is easier to follow.
// @version      ${version}
// @match        *://*/*
// @exclude      *://*.claude.ai/*
// @run-at       document-end
// @grant        none
// @noframes
// ==/UserScript==
(function () {
globalThis.__BIONIC_STANDALONE = true; // never act as the Chrome extension, even where chrome.* exists
var style = document.createElement('style');
style.textContent = ${JSON.stringify(css)};
(document.head || document.documentElement).appendChild(style);
${read('core/bionic-core.js')}
${read('core/settings.js')}
${read('content/content.js')}
${toggleUi}
})();
`;
mkdirSync(path.join(root, 'ios'), { recursive: true });
writeFileSync(path.join(root, 'ios/bionic.user.js'), userscript);

// ---------- bookmarklet (strip comments and indentation; the source has no // inside strings)
const bm = readFileSync(path.join(root, 'tools/bookmarklet-src.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
writeFileSync(path.join(root, 'ios/bookmarklet.txt'), 'javascript:' + encodeURIComponent(bm).replace(/%20/g, ' ') + '\n');

// ---------- standalone web reader
const out = path.join(root, 'dist/web');
rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, 'reader'), { recursive: true });
mkdirSync(path.join(out, 'core'), { recursive: true });
for (const f of ['bionic-core.js', 'settings.js', 'extract.js']) cpSync(path.join(ext, 'core', f), path.join(out, 'core', f));
for (const f of ['reader.js', 'reader.css', 'pdf-reflow.js']) cpSync(path.join(ext, 'reader', f), path.join(out, 'reader', f));
// pdf.js comes from jsDelivr, pinned to the same version the extension bundles.
const pdfjsVersion = readFileSync(path.join(ext, 'lib/pdfjs/VERSION'), 'utf8').trim();
const cdn = `<script>window.BIONIC_PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsVersion}/';</script>\n`;
const html = read('reader/reader.html')
  .replace('<script src="../core/bionic-core.js">', cdn + '<script src="../core/bionic-core.js">')
  .replace('href="reader.css"', 'href="reader/reader.css"')
  .replaceAll('src="../core/', 'src="core/')
  .replace('src="pdf-reflow.js"', 'src="reader/pdf-reflow.js"')
  .replace('src="reader.js"', 'src="reader/reader.js"');
writeFileSync(path.join(out, 'index.html'), html);
console.log('built ios/bionic.user.js, ios/bookmarklet.txt, dist/web/ (v' + version + ')');
