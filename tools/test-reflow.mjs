// Runs the PDF reflow on a file and prints the blocks, for checking quality.
// Usage: node tools/test-reflow.mjs <file.pdf> [firstPage] [lastPage] [--full]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PDFJS = process.env.PDFJS_DIR; // a pdfjs-dist package folder (legacy build is used in Node)
if (!PDFJS) { console.error('Set PDFJS_DIR to an unpacked pdfjs-dist package'); process.exit(1); }
const pdfjs = await import(path.join(PDFJS, 'legacy/build/pdf.mjs'));
pdfjs.GlobalWorkerOptions.workerSrc = path.join(PDFJS, 'legacy/build/pdf.worker.mjs');
createRequire(import.meta.url)(path.join(here, '../extension/reader/pdf-reflow.js'));
const R = globalThis.BionicReflow;

const [file, a = '1', b = '3'] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const full = process.argv.includes('--full');
const doc = await pdfjs.getDocument({
  data: new Uint8Array(readFileSync(file)),
  cMapUrl: path.join(PDFJS, 'cmaps/'), cMapPacked: true,
  standardFontDataUrl: path.join(PDFJS, 'standard_fonts/'),
  verbosity: 0,
}).promise;

const pages = [];
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  pages.push({ segs: R.pageSegments(tc, vp), height: vp.height, width: vp.width });
}
const stats = R.learn(pages.slice(0, 15));
console.log(`pages=${doc.numPages} body=${stats.body} repeated=${JSON.stringify([...stats.repeated])}`);
let prev = null;
for (let n = 1; n <= doc.numPages; n++) {
  const p = pages[n - 1];
  const res = R.layoutPage(p.segs.map((s) => ({ ...s })), { stats, pageNum: n, height: p.height, width: p.width, prev });
  const show = n >= Number(a) && n <= Number(b);
  if (show) console.log(`\n=========== page ${n} (columns=${res.columns}) ===========`);
  if (res.cont && show) console.log(`  [CONT] ${trim(res.cont.text)}`);
  if (res.cont && prev) prev.lastFull = res.cont.lastFull;
  for (const blk of res.blocks) {
    if (show) console.log(`  [${blk.type}${blk.level ? blk.level : ''}${blk.small ? ' small' : ''}] ${trim(blk.text)}`);
  }
  const body = res.blocks.filter((x) => x.type !== 'note' && x.type !== 'noise');
  if (body.length) prev = body[body.length - 1];
}
function trim(s) { return full || s.length < 220 ? s : s.slice(0, 150) + ' … ' + s.slice(-60); }
