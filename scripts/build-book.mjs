// Node end-to-end test: node scripts/build-book.mjs <book.epub> <outDir>
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { DOMParser } from 'linkedom';
import { loadEpub } from '../src/epub/parse.js';
import { defaultEdits } from '../src/clean.js';
import { derive, typstImagePath } from '../src/pipeline.js';
import { defaultSettings, ALL_FONT_FILES, SHEETS } from '../src/settings.js';
import { generateTypst } from '../src/typeset/generate.js';
import { createBookCompiler } from '../src/typeset/compile.js';
import { impose } from '../src/impose/impose.js';
import { imageSize } from '../src/images/size.js';

const [epubPath, outDir = 'out', ...flags] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const book = await loadEpub(readFileSync(epubPath), { DOMParser });
const edits = defaultEdits();
const settings = { ...defaultSettings(), ...Object.fromEntries(flags.map(f => f.split('=')).map(([k, v]) => [k, isNaN(+v) ? (v === 'true' ? true : v === 'false' ? false : v) : +v])) };
const d = derive(book, edits);
console.log('removed', d.removed.size, 'chapter level', d.level, 'chapters', d.chapters.length);
for (const c of d.chapters) console.log('  ', c.id, JSON.stringify(c.title), '/', JSON.stringify(c.subtitle));

const images = {}, imageBytes = {};
for (const [src, img] of Object.entries(book.images)) {
  const sz = imageSize(img.data);
  if (!sz) continue;
  const p = typstImagePath(src, sz.type === 'jpeg' ? 'jpg' : sz.type);
  images[src] = { path: p, w: sz.w, h: sz.h };
  imageBytes[p] = img.data;
}
const { main, settingsJson } = generateTypst(book, d, settings, images);
writeFileSync(`${outDir}/main.typ`, main);

const sources = { '/book.typ': readFileSync('src/typeset/book.typ', 'utf8') };
for (const f of readdirSync('vendor/droplet/src')) sources['/vendor/droplet/src/' + f] = readFileSync('vendor/droplet/src/' + f, 'utf8');
const wasm = readFileSync('node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm');
const fonts = ALL_FONT_FILES.map(f => new Uint8Array(readFileSync('public/fonts/' + f)));
const compiler = await createBookCompiler(wasm, fonts, sources);
const r = await compiler.compile({ main, settingsJson, images: imageBytes });
for (const dg of r.diagnostics) console.log('DIAG', dg.severity, dg.path, dg.range, dg.message);
if (!r.pdf) process.exit(1);
writeFileSync(`${outDir}/book.pdf`, r.pdf);
console.log('typeset ms', r.ms, 'bytes', r.pdf.length);

const sheet = SHEETS[settings.sheet];
const res = await impose(r.pdf, { ...settings, sheetW: sheet.w, sheetH: sheet.h });
for (const f of res.files) writeFileSync(`${outDir}/${f.name}`, f.bytes);
console.log('signatures', res.plan.signatures.length, 'padded', res.plan.padded, res.warnings);
