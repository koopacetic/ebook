// Browser image clean-up for print: flatten, trim borders, auto-levels, grayscale, resample to print DPI.

/**
 * @param {Uint8Array} bytes
 * @param {string} mime
 * @param {{trim:boolean, enhance:boolean, gray:boolean, upscale:boolean, targetPx:number}} o
 * @returns {Promise<{data: Uint8Array, ext: string, w: number, h: number, origW: number, origH: number, notes: string[]}>}
 */
export async function processImage(bytes, mime, o) {
  const img = await decode(bytes, mime);
  const origW = img.naturalWidth || img.width, origH = img.naturalHeight || img.height;
  const notes = [];
  let c = canvas(origW, origH);
  let ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, origW, origH);
  ctx.drawImage(img, 0, 0, origW, origH);

  if (o.trim) {
    const box = findContentBox(ctx.getImageData(0, 0, origW, origH));
    if (box && (box.w < origW * 0.97 || box.h < origH * 0.97)) {
      const t = canvas(box.w, box.h);
      t.getContext('2d').drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      notes.push(`trimmed ${origW}×${origH} → ${box.w}×${box.h}`);
      c = t;
    }
  }
  ctx = c.getContext('2d', { willReadFrequently: true });
  if (o.enhance || o.gray) {
    const d = ctx.getImageData(0, 0, c.width, c.height);
    if (o.enhance && autoLevels(d)) notes.push('levels stretched');
    if (o.gray) grayscale(d);
    ctx.putImageData(d, 0, 0);
  }

  // Resample toward the print target. Upscaling: 2× high-quality steps, then unsharp mask.
  const target = Math.round(o.targetPx);
  if (o.upscale && c.width < target * 0.9) {
    const factor = Math.min(4, target / c.width);
    let w = c.width, h = c.height;
    const fw = Math.round(c.width * factor), fh = Math.round(c.height * factor);
    while (w < fw) {
      const nw = Math.min(fw, w * 2), nh = Math.min(fh, Math.round(h * (nw / w)));
      const n = canvas(nw, nh);
      const nctx = n.getContext('2d');
      nctx.imageSmoothingEnabled = true;
      nctx.imageSmoothingQuality = 'high';
      nctx.drawImage(c, 0, 0, nw, nh);
      c = n; w = nw; h = nh;
    }
    const sctx = c.getContext('2d', { willReadFrequently: true });
    const d = sctx.getImageData(0, 0, c.width, c.height);
    unsharp(d, 0.6);
    sctx.putImageData(d, 0, 0);
    notes.push(`upscaled ×${factor.toFixed(1)}`);
  } else if (c.width > target * 1.3) {
    const nh = Math.round(c.height * target / c.width);
    const n = canvas(target, nh);
    const nctx = n.getContext('2d');
    nctx.imageSmoothingQuality = 'high';
    nctx.drawImage(c, 0, 0, target, nh);
    c = n;
    notes.push('downsampled');
  }

  const png = /png|gif|svg/.test(mime);
  const blob = await toBlob(c, png ? 'image/png' : 'image/jpeg', 0.9);
  return { data: new Uint8Array(await blob.arrayBuffer()), ext: png ? 'png' : 'jpg', w: c.width, h: c.height, origW, origH, notes };
}

function canvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
const toBlob = (c, type, q) => c.convertToBlob ? c.convertToBlob({ type, quality: q }) : new Promise(r => c.toBlob(r, type, q));

async function decode(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth) { img.width = 1200; img.height = 1200; } // SVG without intrinsic size
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** Bounding box of content that differs from the (corner-sampled) background. */
function findContentBox({ data, width: w, height: h }) {
  const px = (x, y) => { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
  const bg = [0, 1, 2].map(k => corners.map(c => c[k]).sort((a, b) => a - b)[1]);
  const diff = (x, y) => { const p = px(x, y); return Math.max(Math.abs(p[0] - bg[0]), Math.abs(p[1] - bg[1]), Math.abs(p[2] - bg[2])) > 40; };
  const rowHas = y => { let n = 0; for (let x = 0; x < w; x += 1) if (diff(x, y) && ++n > Math.max(2, w * 0.004)) return true; return false; };
  const colHas = x => { let n = 0; for (let y = 0; y < h; y += 1) if (diff(x, y) && ++n > Math.max(2, h * 0.004)) return true; return false; };
  let top = 0, bot = h - 1, left = 0, right = w - 1;
  while (top < bot && !rowHas(top)) top++;
  while (bot > top && !rowHas(bot)) bot--;
  while (left < right && !colHas(left)) left++;
  while (right > left && !colHas(right)) right--;
  if (bot - top < h * 0.2 || right - left < w * 0.2) return null; // probably mostly blank — leave alone
  const pad = Math.round(Math.max(w, h) * 0.015);
  const x = Math.max(0, left - pad), y = Math.max(0, top - pad);
  return { x, y, w: Math.min(w, right + pad + 1) - x, h: Math.min(h, bot + pad + 1) - y };
}

/** Stretch luminance 0.5–99.5 percentile to full range. */
function autoLevels(d) {
  const a = d.data, hist = new Uint32Array(256);
  for (let i = 0; i < a.length; i += 4) hist[(a[i] * 77 + a[i + 1] * 150 + a[i + 2] * 29) >> 8]++;
  const total = a.length / 4;
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo++) { acc += hist[lo]; if (acc > total * 0.005) break; }
  acc = 0;
  for (; hi > 0; hi--) { acc += hist[hi]; if (acc > total * 0.005) break; }
  if (hi - lo > 235 || hi <= lo) return false;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = (v - lo) * 255 / (hi - lo);
  for (let i = 0; i < a.length; i += 4) { a[i] = lut[a[i]]; a[i + 1] = lut[a[i + 1]]; a[i + 2] = lut[a[i + 2]]; }
  return true;
}

function grayscale(d) {
  const a = d.data;
  for (let i = 0; i < a.length; i += 4) { const v = (a[i] * 77 + a[i + 1] * 150 + a[i + 2] * 29) >> 8; a[i] = a[i + 1] = a[i + 2] = v; }
}

/** 3×3 box-blur unsharp mask. */
function unsharp(d, amount) {
  const { width: w, height: h, data: a } = d;
  const src = new Uint8ClampedArray(a);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[i + (dy * w + dx) * 4 + k];
        a[i + k] = src[i + k] + amount * (src[i + k] - s / 9);
      }
    }
  }
}
