// HTML body → flat list of blocks with a tiny inline-run tree.
//
// Inline run node:  string | {t:'i'|'b'|'sc'|'sup'|'sub', c:[...]} | {t:'br'}
// Block kinds:      p, h, img, hr, li, verse, table, pre
import { resolvePath } from './path.js';

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'blockquote',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'pre', 'hr',
  'figure', 'figcaption', 'center', 'address', 'body', 'img', 'svg', 'hgroup', 'thead', 'tbody', 'tr',
]);
const SKIP_TAGS = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'noscript']);
const PAGENUM_RE = /\b(pagenum|pageno|x-ebookmaker-pageno|page-?number|pb)\b/i;

const tag = el => (el.localName || el.tagName || '').toLowerCase().replace(/^.*:/, '');
const cls = el => (el.getAttribute?.('class') || '');
const isEl = n => n.nodeType === 1;
const isText = n => n.nodeType === 3;
const isEmptyText = s => s.replace(/[\s ​]/g, '') === '';

export function plainText(runs) {
  let s = '';
  const walk = ns => { for (const n of ns) { if (typeof n === 'string') s += n; else if (n.t === 'br') s += ' '; else if (n.c) walk(n.c); } };
  walk(runs || []);
  return s.replace(/\s+/g, ' ').trim();
}

/** Collapse HTML whitespace across run boundaries and trim block ends / around line breaks. */
export function normalizeRuns(nodes) {
  let lastSpace = true; // treat block start as whitespace
  const walk = ns => {
    const out = [];
    for (const n of ns) {
      if (typeof n === 'string') {
        let s = n.replace(/[ \t\n\r\f]+/g, ' ');
        if (lastSpace) s = s.replace(/^[ \u00a0]+/, '');
        if (!s) continue;
        lastSpace = s.endsWith(' ');
        out.push(s);
      } else if (n.t === 'br') {
        out.push(n);
        lastSpace = true;
      } else {
        const c = walk(n.c);
        if (c.length) out.push({ t: n.t, c });
      }
    }
    return out;
  };
  const res = walk(nodes);
  trimEdges(res);
  return res;
}

function trimEdges(nodes) {
  // trailing space at end, and before each <br>
  const trimTail = ns => {
    for (let i = ns.length - 1; i >= 0; i--) {
      const n = ns[i];
      if (typeof n === 'string') {
        ns[i] = n.replace(/[ \u00a0]+$/, '');
        if (!ns[i]) { ns.splice(i, 1); continue; }
        return true;
      }
      if (n.t === 'br') return true;
      if (trimTail(n.c)) return true;
      if (!n.c.length) ns.splice(i, 1);
    }
    return false;
  };
  trimTail(nodes);
  // remove leading/trailing <br>s
  while (nodes.length && nodes[0].t === 'br') nodes.shift();
  while (nodes.length && nodes[nodes.length - 1].t === 'br') nodes.pop();
}

export function htmlToBlocks(body, { file, fileIdx, ctx }) {
  const out = [];
  let pendingAnchors = [];

  const emit = (b, st, anchors = []) => {
    b.id = 'b' + ctx.nextId++;
    b.file = file;
    b.fileIdx = fileIdx;
    b.anchors = [...new Set([...pendingAnchors, ...anchors])];
    pendingAnchors = [];
    if (st.pg) b.pg = true;
    if (st.quote) b.quote = st.quote;
    b.text = b.text ?? plainText(b.runs);
    if (st.center && !b.center && !(b.kind === 'p' && b.text.length > 250)) b.center = true;
    out.push(b);
    return b;
  };

  // ---- inline content -------------------------------------------------
  function inline(el, ist) {
    const res = [];
    for (const n of Array.from(el.childNodes)) {
      if (isText(n)) {
        res.push(n.nodeValue);
        if (ist.inLink) ist.linkChars += n.nodeValue.trim().length;
        ist.chars += n.nodeValue.trim().length;
        continue;
      }
      if (!isEl(n)) continue;
      const t = tag(n);
      const id = n.getAttribute('id');
      if (id) ist.anchors.push(id);
      if (SKIP_TAGS.has(t)) continue;
      if (PAGENUM_RE.test(cls(n))) { collectIds(n, ist.anchors); continue; }
      if (t === 'br') { res.push({ t: 'br' }); continue; }
      if (t === 'img' || t === 'svg') { ist.images.push(n); continue; }
      const style = n.getAttribute('style') || '';
      const c = cls(n);
      let wrap = null;
      if (/^(em|i|cite|dfn|var)$/.test(t)) wrap = 'i';
      else if (/^(strong|b)$/.test(t)) wrap = 'b';
      else if (t === 'sup') wrap = 'sup';
      else if (t === 'sub') wrap = 'sub';
      else if (/\b(smcap|smallcaps|small-caps|sc)\b/i.test(c) || /small-caps/.test(style)) wrap = 'sc';
      else if (/\b(italic|ital)\b/i.test(c) || /font-style:\s*italic/.test(style)) wrap = 'i';
      else if (/\bbold\b/i.test(c) || /font-weight:\s*(bold|[6-9]00)/.test(style)) wrap = 'b';
      const wasLink = ist.inLink;
      if (t === 'a' && n.getAttribute('href')) ist.inLink = true;
      const kids = inline(n, ist);
      ist.inLink = wasLink;
      if (wrap) res.push({ t: wrap, c: kids });
      else res.push(...kids);
      // block-level element nested inside inline context (e.g. div inside p) → line break after
      if (BLOCK_TAGS.has(t) && t !== 'img' && t !== 'svg') res.push(' ');
    }
    return res;
  }

  function collectIds(el, arr) {
    const id = el.getAttribute?.('id');
    if (id) arr.push(id);
    for (const c of Array.from(el.children || [])) collectIds(c, arr);
  }

  function imgSrc(el) {
    if (tag(el) === 'img') return el.getAttribute('src');
    const im = Array.from(el.querySelectorAll('*')).find(e => tag(e) === 'image');
    return im && (im.getAttribute('xlink:href') || im.getAttribute('href'));
  }

  function emitImage(imgEl, st, caption = null) {
    const src = imgSrc(imgEl);
    if (!src) return;
    emit({ kind: 'img', src: resolvePath(file, src), alt: imgEl.getAttribute('alt') || '', caption, runs: [] }, st, imgEl.getAttribute('id') ? [imgEl.getAttribute('id')] : []);
  }

  /** Paragraph-like element → p block (plus any images found inside, emitted after). */
  function emitPara(nodesOrEl, st, extra = {}) {
    const ist = { anchors: [], images: [], chars: 0, linkChars: 0, inLink: false };
    const raw = Array.isArray(nodesOrEl)
      ? inline({ childNodes: nodesOrEl }, ist)
      : inline(nodesOrEl, ist);
    const runs = normalizeRuns(raw);
    const text = plainText(runs);
    if (!isEmptyText(text)) {
      emit({ kind: 'p', runs, linkRatio: ist.chars ? ist.linkChars / ist.chars : 0, ...extra }, st, ist.anchors);
    } else {
      pendingAnchors.push(...ist.anchors);
    }
    for (const im of ist.images) emitImage(im, st);
  }

  function deriveState(el, st) {
    const c = cls(el);
    const id = el.getAttribute('id') || '';
    const style = el.getAttribute('style') || '';
    const t = tag(el);
    return {
      ...st,
      pg: st.pg || /pg-boilerplate|pgheader|pgfooter/.test(c) || /^pg-(header|footer)$/.test(id),
      center: /text-align:\s*(left|justify)/.test(style) ? false : st.center || t === 'center' || /\b(center|centered|figcenter|titlepage|title-page)\b/i.test(c) || /text-align:\s*center/.test(style),
      quote: st.quote + (t === 'blockquote' ? 1 : 0),
    };
  }

  function hasBlockChild(el) {
    return Array.from(el.children || []).some(c => BLOCK_TAGS.has(tag(c)) && !(tag(c) === 'img' && el.childNodes.length > 1 && tag(el) === 'p'));
  }

  function isFigure(el) {
    const t = tag(el);
    if (t === 'figure') return true;
    if (!/^(div|p|span|center)$/.test(t)) return false;
    const imgs = Array.from(el.querySelectorAll('*')).filter(e => tag(e) === 'img' || tag(e) === 'svg');
    if (imgs.length !== 1) return false;
    return /\b(fig\w*|illus\w*|image|caption|picture|plate)\b/i.test(cls(el)) || (el.textContent || '').trim().length < 160;
  }

  function figureCaption(el) {
    const ist = { anchors: [], images: [], chars: 0, linkChars: 0, inLink: false };
    const runs = normalizeRuns(inline(el, ist));
    pendingAnchors.push(...ist.anchors);
    return plainText(runs) ? runs : null;
  }

  function verse(el, st) {
    const stanzas = [];
    const stanzaEls = Array.from(el.querySelectorAll('*')).filter(e => /\bstanza\b/i.test(cls(e)));
    for (const s of stanzaEls.length ? stanzaEls : [el]) {
      const lines = [];
      const kids = Array.from(s.children || []);
      if (kids.length && kids.every(k => !/^(br)$/.test(tag(k))) && kids.every(k => (k.textContent || '').trim())) {
        for (const k of kids) {
          const ist = { anchors: [], images: [], chars: 0, linkChars: 0 };
          const r = normalizeRuns(inline(k, ist));
          const indent = (cls(k).match(/\bi(\d+)\b/) || [])[1];
          if (r.length) lines.push({ runs: r, indent: indent ? +indent : 0 });
        }
      } else {
        const ist = { anchors: [], images: [], chars: 0, linkChars: 0 };
        const r = inline(s, ist);
        let cur = [];
        for (const n of r) {
          if (n.t === 'br') { const nr = normalizeRuns(cur); if (nr.length) lines.push({ runs: nr, indent: 0 }); cur = []; }
          else cur.push(n);
        }
        const nr = normalizeRuns(cur); if (nr.length) lines.push({ runs: nr, indent: 0 });
      }
      if (lines.length) stanzas.push(lines);
    }
    if (stanzas.length) emit({ kind: 'verse', stanzas, runs: stanzas.flat().flatMap(l => [...l.runs, ' ']) }, st);
  }

  function ownRows(tbl) {
    const rows = [];
    for (const c of Array.from(tbl.children)) {
      if (tag(c) === 'tr') rows.push(c);
      else if (/^(thead|tbody|tfoot)$/.test(tag(c))) rows.push(...Array.from(c.children).filter(r => tag(r) === 'tr'));
    }
    return rows;
  }

  function table(el, st) {
    const rows = [];
    for (const tr of ownRows(el)) {
      const cells = Array.from(tr.children).filter(c => /^t[dh]$/.test(tag(c))).map(c => {
        const ist = { anchors: [], images: [], chars: 0, linkChars: 0 };
        return normalizeRuns(inline(c, ist));
      });
      if (cells.length) rows.push(cells);
    }
    if (rows.length) emit({ kind: 'table', rows, runs: rows.flat().flatMap(c => [...c, ' ']) }, st);
  }

  function block(el, st) {
    const t = tag(el);
    if (SKIP_TAGS.has(t)) return;
    if (PAGENUM_RE.test(cls(el))) { collectIds(el, pendingAnchors); return; }
    const id = el.getAttribute('id');
    if (id) pendingAnchors.push(id);
    const s = deriveState(el, st);

    if (/^h[1-6]$/.test(t)) {
      const ist = { anchors: [], images: [], chars: 0, linkChars: 0 };
      const runs = normalizeRuns(inline(el, ist));
      if (plainText(runs)) emit({ kind: 'h', level: +t[1], runs, cls: cls(el) || undefined }, s, ist.anchors);
      else pendingAnchors.push(...ist.anchors);
      for (const im of ist.images) emitImage(im, s);
      return;
    }
    if (t === 'hr') { emit({ kind: 'hr', runs: [] }, s); return; }
    if (t === 'img' || t === 'svg') { emitImage(el, s); return; }
    if (t === 'pre') {
      const text = (el.textContent || '').replace(/^\n+|\s+$/g, '');
      if (text.trim()) emit({ kind: 'pre', text, runs: [text] }, s);
      return;
    }
    if (t === 'table') {
      // Tables used for page layout (long prose or images in cells) are unpacked into ordinary blocks.
      const cells = ownRows(el).flatMap(tr => Array.from(tr.children).filter(c => /^t[dh]$/.test(tag(c))));
      const layout = cells.some(c => (c.textContent || '').trim().length > 200 || Array.from(c.querySelectorAll('*')).some(e => /^(img|svg|table)$/.test(tag(e))));
      if (layout) { for (const c of cells) walk(c, s); return; }
      table(el, s);
      return;
    }
    if (/\b(poem|poetry|stanza|verse|lg)\b/i.test(cls(el))) { verse(el, s); return; }
    if (t === 'ul' || t === 'ol') {
      let n = +(el.getAttribute('start') || 1);
      for (const li of Array.from(el.children).filter(c => tag(c) === 'li')) {
        if (hasBlockChild(li)) { walk(li, s); continue; }
        emitPara(li, s, { kind: 'li', marker: t === 'ol' ? `${n++}.` : '•' });
      }
      return;
    }
    if (isFigure(el)) {
      const imgEl = Array.from(el.querySelectorAll('*')).find(e => tag(e) === 'img' || tag(e) === 'svg');
      const src = imgSrc(imgEl);
      if (src) {
        const caption = figureCaption(el);
        emit({ kind: 'img', src: resolvePath(file, src), alt: imgEl.getAttribute('alt') || '', caption, runs: [] }, s);
        return;
      }
    }
    if (t === 'p' || !hasBlockChild(el)) {
      if (t !== 'p' && !(el.textContent || '').trim() && !Array.from(el.querySelectorAll('*')).some(e => /^(img|svg)$/.test(tag(e)))) {
        collectIds(el, pendingAnchors);
        return;
      }
      const style = el.getAttribute('style') || '';
      const extra = {};
      if (/text-align:\s*right/.test(style) || /\bright\b/.test(cls(el))) extra.align = 'right';
      if (/\b(noindent|unindent|no-indent|nind)\b/i.test(cls(el))) extra.noindent = true;
      if (cls(el)) extra.cls = cls(el);
      emitPara(el, s, extra);
      return;
    }
    walk(el, s);
  }

  /** Container: block children handled individually, loose inline runs become anonymous paragraphs. */
  function walk(el, st) {
    let buf = [];
    const flush = () => { if (buf.length) { emitPara(buf, st); buf = []; } };
    for (const n of Array.from(el.childNodes)) {
      if (isEl(n) && BLOCK_TAGS.has(tag(n))) { flush(); block(n, st); }
      else if (isEl(n) || isText(n)) buf.push(n);
    }
    flush();
  }

  walk(body, { quote: 0, pg: false, center: false });
  postProcess(out);
  return out;
}

/** Fix-ups that need neighbouring blocks. */
function postProcess(blocks) {
  for (let i = 0; i < blocks.length - 1; i++) {
    const b = blocks[i], next = blocks[i + 1];
    // Illustrated initial: <img alt="A"> (or a_quote.png) followed by "LICE was beginning…" → merge
    if (b.kind === 'img' && !b.caption && next.kind === 'p' && typeof next.runs[0] === 'string') {
      const file = b.src.split('/').pop();
      const fromFile = file.match(/(?:^|[_-])([a-z])(-?quote)?\.(png|jpe?g|gif)$/i);
      const altLetter = (b.alt.match(/\p{L}/u) || [])[0];
      const letter = (/^\W*\p{L}\W*$/u.test(b.alt) && altLetter) || (fromFile && fromFile[1].toUpperCase());
      const capsCont = /^[A-Z]{2,}|^[A-Z]\b/.test(next.runs[0]);
      if (letter && capsCont) {
        const quote = /^["“]/.test(b.alt) || (fromFile && fromFile[2]) ? '“' : '';
        next.runs[0] = quote + letter + next.runs[0];
        next.text = plainText(next.runs);
        next.imageInitial = b.src;
        next.anchors.unshift(...b.anchors);
        b.mergedInitial = true;
      }
    }
  }
  for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].mergedInitial) blocks.splice(i, 1);
}
