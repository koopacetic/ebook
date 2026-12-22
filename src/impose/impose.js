// Book-order PDF → print-ready output: blank pages, signatures (folded sections), 2-up sheets.
import { PDFDocument, degrees, rgb } from 'pdf-lib';

const MM = 72 / 25.4;

/**
 * Lay out the page sequence (null = blank page) and split it into signatures.
 * @returns {{sequence: (number|null)[], signatures: {start: number, size: number}[], padded: number}}
 */
export function planSignatures(pageCount, { blankFront = 0, blankBack = 0, sigPages = 16, shortLast = true, output = 'signatures' }) {
  const seq = [...Array(blankFront).fill(null), ...Array.from({ length: pageCount }, (_, i) => i), ...Array(blankBack).fill(null)];
  if (output !== 'signatures') return { sequence: seq, signatures: [], padded: 0 };
  sigPages = Math.max(4, Math.round(sigPages / 4) * 4);
  const signatures = [];
  let start = 0, padded = 0;
  while (start < seq.length) {
    const remaining = seq.length - start;
    let size = sigPages;
    if (remaining < sigPages) size = shortLast ? Math.ceil(remaining / 4) * 4 : sigPages;
    signatures.push({ start, size });
    start += size;
  }
  padded = start - seq.length;
  while (seq.length < start) seq.push(null);
  return { sequence: seq, signatures, padded };
}

/** For a signature of n pages, sheet i: [frontLeft, frontRight, backLeft, backRight] (0-based within signature). */
export function sheetOrder(n, i) {
  return [n - 1 - 2 * i, 2 * i, 2 * i + 1, n - 2 - 2 * i];
}

/**
 * @param {Uint8Array} srcBytes  book-order PDF
 * @param {object} o  settings: blankFront, blankBack, output ('book'|'signatures'), sigPages, shortLast,
 *                    sheetW/sheetH (mm, landscape), creep (mm per sheet), rotateBacks, foldMarks, collation,
 *                    split ('combined'|'perSignature'), scaleToFit
 * @returns {Promise<{files: {name: string, bytes: Uint8Array}[], plan: object, warnings: string[]}>}
 */
export async function impose(srcBytes, o) {
  const src = await PDFDocument.load(srcBytes);
  const srcPages = src.getPages();
  const { width: pw, height: ph } = srcPages[0].getSize();
  const plan = planSignatures(srcPages.length, o);
  const warnings = [];
  const title = src.getTitle() || 'book';

  if (o.output !== 'signatures') {
    const out = await PDFDocument.create();
    out.setTitle(title);
    const copied = await out.copyPages(src, srcPages.map((_, i) => i));
    for (const idx of plan.sequence) {
      if (idx === null) out.addPage([pw, ph]);
      else out.addPage(copied[idx]);
    }
    return { files: [{ name: 'book.pdf', bytes: await out.save() }], plan, warnings };
  }

  const sw = Math.max(o.sheetW, o.sheetH) * MM, sh = Math.min(o.sheetW, o.sheetH) * MM;
  let scale = 1;
  if (pw * 2 > sw + 0.5 || ph > sh + 0.5) {
    scale = Math.min(sw / (pw * 2), sh / ph);
    warnings.push(`Two ${fmt(pw)}×${fmt(ph)} mm pages don’t fit on a ${fmt(sw)}×${fmt(sh)} mm sheet — scaled to ${(scale * 100).toFixed(1)}%.`);
  } else if (o.scaleToFit) {
    scale = Math.min(sw / (pw * 2), sh / ph);
  }
  const w = pw * scale, h = ph * scale;
  const y = (sh - h) / 2;

  const makeDoc = async () => {
    const d = await PDFDocument.create();
    d.setTitle(title);
    return d;
  };
  const embedCache = new WeakMap();
  const embedAll = async doc => {
    if (!embedCache.has(doc)) embedCache.set(doc, await doc.embedPdf(src, srcPages.map((_, i) => i)));
    return embedCache.get(doc);
  };

  const files = [];
  let doc = await makeDoc();
  const nSig = plan.signatures.length;

  for (let s = 0; s < nSig; s++) {
    const { start, size } = plan.signatures[s];
    if (o.split === 'perSignature' && s > 0) doc = await makeDoc();
    const emb = await embedAll(doc);
    const sheets = size / 4;
    for (let i = 0; i < sheets; i++) {
      const order = sheetOrder(size, i);
      // creep: inner sheets get their pages nudged toward the fold
      const shift = Math.min((o.creep || 0) * MM * i, w * 0.2);
      for (const side of [0, 1]) {
        const page = doc.addPage([sw, sh]);
        const [l, r] = side === 0 ? [order[0], order[1]] : [order[2], order[3]];
        const place = (k, x) => {
          const idx = plan.sequence[start + k];
          if (idx === null || idx === undefined) return;
          page.drawPage(emb[idx], { x, y, width: w, height: h });
        };
        place(l, sw / 2 - w + shift);
        place(r, sw / 2 - shift);
        if (o.foldMarks) {
          const len = Math.min(6 * MM, y * 0.8);
          if (len > 1) {
            page.drawLine({ start: { x: sw / 2, y: 0 }, end: { x: sw / 2, y: len }, thickness: 0.3, color: rgb(0.4, 0.4, 0.4) });
            page.drawLine({ start: { x: sw / 2, y: sh - len }, end: { x: sw / 2, y: sh }, thickness: 0.3, color: rgb(0.4, 0.4, 0.4) });
          }
        }
        // Collation mark: on the spine of each signature's outermost sheet, stepping down per signature,
        // so a correctly gathered book block shows a neat diagonal along the spines.
        if (o.collation && i === 0 && side === 0) {
          const markH = 5 * MM;
          const usable = h - markH - 20 * MM;
          const step = nSig > 1 ? usable / (nSig - 1) : 0;
          const top = y + h - 10 * MM - s * step;
          page.drawRectangle({ x: sw / 2 - 1.5 * MM, y: top - markH, width: 3 * MM, height: markH, color: rgb(0, 0, 0) });
        }
        if (side === 1 && o.rotateBacks) page.setRotation(degrees(180));
      }
    }
    if (o.split === 'perSignature') {
      files.push({ name: `signature-${String(s + 1).padStart(2, '0')}.pdf`, bytes: await doc.save() });
    }
  }
  if (o.split !== 'perSignature') files.push({ name: 'signatures.pdf', bytes: await doc.save() });
  return { files, plan, warnings };
}

const fmt = pt => (pt / MM).toFixed(0);
