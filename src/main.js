import './style.css';
import { loadEpub } from './epub/parse.js';
import { buildCleanEpub } from './epub/write.js';
import { defaultEdits } from './clean.js';
import { derive, typstImagePath } from './pipeline.js';
import { defaultSettings, resolveSettings, ALL_FONT_FILES, SHEETS } from './settings.js';
import { generateTypst, pageGeometry } from './typeset/generate.js';
import { impose } from './impose/impose.js';
import { processImage } from './images/process.js';
import { imageSize } from './images/size.js';
import { views, setImageKeyFn } from './ui/views.js';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';

// ---------------------------------------------------------------------------
// State

export const app = {
  book: null, fileName: '', key: '',
  edits: defaultEdits(), settings: defaultSettings(), derived: null,
  tab: 'content',
  ui: { expanded: new Set(), find: '', lastClicked: null, findOnly: false },
  images: new Map(),          // cacheKey → processed {data, ext, w, h, origW, notes, url}
  pdf: null, pdfUrl: null, pdfPages: 0, typesetMs: 0, diagnostics: [], busy: null, pdfStale: true,
  print: null,                // {files: [{name, url, size}], plan, warnings}
};

const $ = s => document.querySelector(s);

export function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), ms);
}

// ---------------------------------------------------------------------------
// Persistence (per book, in this browser only)

const storeKey = () => 'ebook-binder:' + app.key;
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(storeKey(), JSON.stringify({ edits: app.edits, settings: app.settings })); } catch { /* storage unavailable */ }
  }, 300);
}
function restore() {
  try {
    const raw = localStorage.getItem(storeKey());
    if (!raw) return false;
    const { edits, settings } = JSON.parse(raw);
    app.edits = { ...defaultEdits(), ...edits };
    app.settings = { ...defaultSettings(), ...settings };
    return true;
  } catch { return false; }
}

// ---------------------------------------------------------------------------
// Actions used by views

export const actions = {
  /** Mutate edits, recompute derived state, re-render. */
  edit(fn) {
    fn(app.edits);
    app.derived = derive(app.book, app.edits);
    app.pdfStale = true;
    save();
    render();
  },
  setting(key, value, { rerender = true } = {}) {
    app.settings[key] = value;
    app.pdfStale = true;
    save();
    if (rerender) render();
  },
  setTab(tab) { app.tab = tab; render(); },
  render: () => render(),
  typeset, buildPrint, ensureImages, downloadEpub, downloadTypst,
  open: f => openFile(f),
  async openUrl(url) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      await openFile(new File([await r.blob()], url.split('/').pop()));
    } catch (e) { toast('Could not load sample: ' + e.message); }
  },
};

// ---------------------------------------------------------------------------
// Loading

async function openFile(file) {
  app.busy = 'Reading EPUB…';
  render();
  try {
    const buf = await file.arrayBuffer();
    const book = await loadEpub(buf);
    app.book = book;
    app.fileName = file.name;
    app.key = (book.meta.identifier || file.name) + ':' + book.blocks.length;
    app.edits = defaultEdits();
    app.settings = defaultSettings();
    const restored = restore();
    app.derived = derive(book, app.edits);
    app.images.clear();
    resetPdf();
    app.print = null;
    app.tab = 'content';
    app.ui = { expanded: new Set(), find: '', lastClicked: null, findOnly: false };
    toast(restored ? 'Restored your previous edits for this book.' : `Loaded ${book.blocks.length} blocks, ${app.derived.chapters.length} chapters detected.`);
  } catch (e) {
    console.error(e);
    toast('Could not read that file: ' + e.message, 6000);
  } finally {
    app.busy = null;
    render();
  }
}

function resetPdf() {
  if (app.pdfUrl) URL.revokeObjectURL(app.pdfUrl);
  app.pdf = null; app.pdfUrl = null; app.pdfStale = true; app.diagnostics = [];
}

// ---------------------------------------------------------------------------
// Images

const imgOpts = () => {
  const s = resolveSettings(app.settings);
  return { trim: s.imgTrim, enhance: s.imgEnhance, gray: s.imgGray, upscale: s.imgUpscale, targetPx: pageGeometry(s).textW / 25.4 * s.targetDpi };
};
export const imageCacheKey = (src, ov = {}) => {
  const o = imgOpts();
  return ov.raw ? src + '|raw' : `${src}|${o.trim}|${o.enhance}|${o.gray}|${o.upscale}|${Math.round(o.targetPx)}`;
};

/** Process every image still in the book. Returns src → processed entry. Calls are serialized. */
let imageJob = Promise.resolve();
export function ensureImages(onProgress) {
  const job = imageJob.then(() => processAll(onProgress));
  imageJob = job.catch(() => {});
  return job;
}
async function processAll(onProgress) {
  const out = {};
  const used = [...new Set(app.book.blocks.filter(b => b.kind === 'img' && !app.derived.removed.has(b.id)).map(b => b.src))];
  let i = 0;
  for (const src of used) {
    const img = app.book.images[src];
    if (!img) continue;
    const ov = app.edits.images[src] || {};
    const key = imageCacheKey(src, ov);
    if (!app.images.has(key)) {
      onProgress?.(++i, used.length);
      let entry;
      try {
        if (ov.raw) throw new Error('raw');
        entry = await processImage(img.data, img.mime, imgOpts());
      } catch (e) {
        const sz = imageSize(img.data) || { w: 800, h: 600, type: 'png' };
        entry = { data: img.data, ext: sz.type === 'jpeg' ? 'jpg' : sz.type, w: sz.w, h: sz.h, origW: sz.w, origH: sz.h, notes: e.message === 'raw' ? ['original'] : ['could not process: ' + e.message] };
      }
      entry.url = URL.createObjectURL(new Blob([entry.data], { type: entry.ext === 'jpg' ? 'image/jpeg' : 'image/' + entry.ext }));
      entry.path = typstImagePath(key.replace(/\|/g, '-'), entry.ext);
      app.images.set(key, entry);
    }
    out[src] = app.images.get(key);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Typesetting (Typst in a worker)

let worker, workerReady, nextId = 1;
const pending = new Map();
const sentImages = new Set();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./typeset/worker.js', import.meta.url), { type: 'module' });
    workerReady = new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') resolve();
        else if (data.type === 'error' && !data.id) reject(new Error(data.message));
        else if (pending.has(data.id)) { pending.get(data.id)(data); pending.delete(data.id); }
      };
    });
    worker.postMessage({ type: 'init', fontBase: new URL('fonts/', document.baseURI).href, fonts: ALL_FONT_FILES });
  }
  return workerReady;
}

async function typeset() {
  if (app.busy) return;
  try {
    app.busy = 'Loading typesetter…';
    render();
    const wr = getWorker();
    app.busy = 'Preparing images…';
    render();
    const imgs = await ensureImages((i, n) => { app.busy = `Processing image ${i}/${n}…`; render(); });
    await wr;
    app.busy = 'Typesetting…';
    render();
    const info = {}, bytes = {};
    for (const [src, e] of Object.entries(imgs)) {
      info[src] = { path: e.path, w: e.w, h: e.h, origW: e.origW };
      if (!sentImages.has(e.path)) { bytes[e.path] = e.data.slice(); sentImages.add(e.path); }
    }
    const { main, settingsJson } = generateTypst(app.book, app.derived, app.settings, info, app.edits.images);
    app.lastTypst = { main, settingsJson };
    const id = nextId++;
    const res = await new Promise(r => { pending.set(id, r); worker.postMessage({ type: 'compile', id, main, settingsJson, images: bytes }); });
    if (res.type === 'error') throw new Error(res.message);
    app.diagnostics = (res.diagnostics || []).filter(d => d.severity !== 'Warning' || !/unknown font family/.test(d.message));
    if (res.pdf) {
      if (app.pdfUrl) URL.revokeObjectURL(app.pdfUrl);
      app.pdf = res.pdf;
      app.pdfUrl = URL.createObjectURL(new Blob([res.pdf], { type: 'application/pdf' }));
      app.pdfPages = (await PDFDocument.load(res.pdf, { updateMetadata: false })).getPageCount();
      app.typesetMs = res.ms;
      app.pdfStale = false;
      app.print = null;
    }
  } catch (e) {
    console.error(e);
    app.diagnostics = [{ severity: 'Error', message: String(e.message || e) }];
  } finally {
    app.busy = null;
    render();
  }
}

// ---------------------------------------------------------------------------
// Print files

async function buildPrint() {
  if (!app.pdf || app.pdfStale) await typeset();
  if (!app.pdf) return;
  app.busy = 'Imposing pages…';
  render();
  try {
    const s = app.settings;
    const sheet = SHEETS[s.sheet];
    const res = await impose(app.pdf, { ...s, sheetW: sheet.w, sheetH: sheet.h });
    if (app.print) app.print.files.forEach(f => URL.revokeObjectURL(f.url));
    const base = slug(s.title || app.book.meta.title);
    const files = res.files.map(f => ({ name: `${base}-${f.name}`, size: f.bytes.length, url: URL.createObjectURL(new Blob([f.bytes], { type: 'application/pdf' })), bytes: f.bytes }));
    if (files.length > 1) {
      const zip = new JSZip();
      files.forEach(f => zip.file(f.name, f.bytes));
      const z = await zip.generateAsync({ type: 'uint8array' });
      files.unshift({ name: `${base}-signatures.zip`, size: z.length, url: URL.createObjectURL(new Blob([z], { type: 'application/zip' })), zip: true });
    }
    app.print = { files, plan: res.plan, warnings: res.warnings };
  } catch (e) {
    console.error(e);
    toast('Imposition failed: ' + e.message, 6000);
  } finally {
    app.busy = null;
    render();
  }
}

const slug = s => (s || 'book').toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'book';

function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function downloadEpub() {
  app.busy = 'Building EPUB…'; render();
  try {
    const imgs = await ensureImages();
    const bytes = await buildCleanEpub(app.book, app.derived, app.settings, imgs);
    download(bytes, slug(app.settings.title || app.book.meta.title) + '-clean.epub', 'application/epub+zip');
  } finally { app.busy = null; render(); }
}

async function downloadTypst() {
  const imgs = await ensureImages();
  const info = Object.fromEntries(Object.entries(imgs).map(([src, e]) => [src, { path: e.path, w: e.w, h: e.h, origW: e.origW }]));
  const { main, settingsJson } = generateTypst(app.book, app.derived, app.settings, info, app.edits.images);
  const zip = new JSZip();
  zip.file('main.typ', main);
  zip.file('settings.json', JSON.stringify(settingsJson, null, 2));
  zip.file('book.typ', (await import('./typeset/book.typ?raw')).default);
  const droplet = import.meta.glob('../vendor/droplet/**/*', { query: '?raw', import: 'default', eager: true });
  for (const [p, t] of Object.entries(droplet)) zip.file(p.replace('../', ''), t);
  for (const e of Object.values(imgs)) zip.file(e.path.slice(1), e.data);
  zip.file('README.txt', 'Compile with Typst 0.14:  typst compile --root . main.typ\nFonts: EB Garamond / Libertinus Serif / Crimson Text must be installed or passed with --font-path.\n');
  download(await zip.generateAsync({ type: 'uint8array' }), slug(app.book.meta.title) + '-typst.zip', 'application/zip');
}

// ---------------------------------------------------------------------------
// Rendering

function render() {
  const has = !!app.book;
  $('#bookTitle').textContent = has ? `${app.book.meta.title}${app.book.meta.author ? ' — ' + app.book.meta.author : ''}` : '';
  for (const b of document.querySelectorAll('#steps button')) {
    b.classList.toggle('active', has && b.dataset.tab === app.tab);
    b.disabled = !has;
  }
  const view = $('#view');
  if (!has) { views.welcome(view, app, actions); return; }
  views[app.tab](view, app, actions);
}

// ---------------------------------------------------------------------------
// Wiring

$('#steps').addEventListener('click', e => { const t = e.target.closest('button')?.dataset.tab; if (t) actions.setTab(t); });
$('#fileInput').addEventListener('change', e => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ''; });
document.addEventListener('dragover', e => { e.preventDefault(); document.querySelector('.drop')?.classList.add('over'); });
document.addEventListener('dragleave', () => document.querySelector('.drop')?.classList.remove('over'));
document.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openFile(f); });

$('#exportProject').addEventListener('click', () => {
  if (!app.book) return;
  download(JSON.stringify({ app: 'ebook-binder', key: app.key, edits: app.edits, settings: app.settings }, null, 2), slug(app.book.meta.title) + '.binder.json', 'application/json');
});
$('#importProject').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !app.book) return toast('Open the EPUB first, then load its project file.');
  try {
    const p = JSON.parse(await f.text());
    app.edits = { ...defaultEdits(), ...p.edits };
    app.settings = { ...defaultSettings(), ...p.settings };
    app.derived = derive(app.book, app.edits);
    resetPdf(); save(); render();
    toast('Project loaded.');
  } catch (err) { toast('Not a valid project file: ' + err.message); }
});
$('#resetProject').addEventListener('click', () => {
  if (!app.book || !confirm('Discard all edits and settings for this book?')) return;
  app.edits = defaultEdits(); app.settings = defaultSettings();
  app.derived = derive(app.book, app.edits);
  resetPdf(); save(); render();
});

setImageKeyFn(imageCacheKey);
render();
