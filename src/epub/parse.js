// EPUB → book model. Runs in the browser (native DOMParser) and in Node (linkedom).
import JSZip from 'jszip';
import { htmlToBlocks } from './blocks.js';
import { resolvePath } from './path.js';
export { resolvePath };

const MIME_BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  svg: 'image/svg+xml', webp: 'image/webp',
};


function parseXml(DOMParserImpl, text, type) {
  return new DOMParserImpl().parseFromString(text, type);
}

const VOID_TAGS = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
/** `<pre/>` is legal XHTML but opens an unclosed element in HTML mode — expand before HTML parsing. */
const expandSelfClosing = t => t.replace(/<([a-zA-Z][\w:-]*)(\s[^<>]*?)?\s*\/>/g,
  (m, name, attrs = '') => VOID_TAGS.test(name) ? m : `<${name}${attrs}></${name}>`);

/** Parse an (X)HTML document; XML first (EPUB content is XHTML), HTML fallback for sloppy files. */
function parseHtml(DOMParserImpl, text) {
  const xmlType = typeof window === 'undefined' ? 'text/xml' : 'application/xhtml+xml';
  try {
    const doc = parseXml(DOMParserImpl, text, xmlType);
    if (!doc.querySelector('parsererror') && byLocal(doc, 'body')[0]) return doc;
  } catch { /* fall through */ }
  return parseXml(DOMParserImpl, expandSelfClosing(text), 'text/html');
}

const byLocal = (root, name) => Array.from(root.querySelectorAll('*')).filter(e => (e.localName || e.tagName).toLowerCase().replace(/^.*:/, '') === name);
const textOf = el => (el?.textContent || '').trim();

/**
 * @param {ArrayBuffer|Uint8Array} data  raw .epub bytes
 * @param {{DOMParser?: any}} opts
 */
export async function loadEpub(data, { DOMParser: DP = globalThis.DOMParser } = {}) {
  const zip = await JSZip.loadAsync(data);
  const read = p => zip.file(p)?.async('string');

  const container = await read('META-INF/container.xml');
  if (!container) throw new Error('Not an EPUB: META-INF/container.xml missing');
  const rootfile = byLocal(parseXml(DP, container, 'text/xml'), 'rootfile')[0];
  const opfPath = rootfile.getAttribute('full-path');
  const opf = parseXml(DP, await read(opfPath), 'text/xml');

  // Metadata
  const meta = {
    title: textOf(byLocal(opf, 'title')[0]) || 'Untitled',
    author: byLocal(opf, 'creator').map(textOf).filter(Boolean).join(' & '),
    lang: textOf(byLocal(opf, 'language')[0]) || 'en',
    identifier: textOf(byLocal(opf, 'identifier')[0]),
  };

  // Manifest & spine
  const manifest = {};
  for (const it of byLocal(opf, 'item')) {
    manifest[it.getAttribute('id')] = {
      href: resolvePath(opfPath, it.getAttribute('href')),
      type: it.getAttribute('media-type') || '',
      props: it.getAttribute('properties') || '',
    };
  }
  const spine = byLocal(opf, 'itemref')
    .filter(r => r.getAttribute('linear') !== 'no')
    .map(r => manifest[r.getAttribute('idref')])
    .filter(it => it && /html/.test(it.type));

  // Cover image (EPUB3 property, or EPUB2 <meta name="cover">)
  let coverPath = Object.values(manifest).find(m => /cover-image/.test(m.props))?.href;
  if (!coverPath) {
    const cm = byLocal(opf, 'meta').find(m => m.getAttribute('name') === 'cover');
    if (cm) coverPath = manifest[cm.getAttribute('content')]?.href;
  }

  // Images: load all bytes up front (books rarely carry more than a few MB)
  const images = {};
  for (const m of Object.values(manifest)) {
    if (!m.type.startsWith('image/')) continue;
    const f = zip.file(m.href);
    if (!f) continue;
    const ext = m.href.split('.').pop().toLowerCase();
    images[m.href] = { data: await f.async('uint8array'), mime: m.type || MIME_BY_EXT[ext] || 'application/octet-stream' };
  }

  // Body documents → blocks
  const blocks = [];
  const ctx = { nextId: 0 };
  for (let i = 0; i < spine.length; i++) {
    const html = await read(spine[i].href);
    if (!html) continue;
    const doc = parseHtml(DP, html);
    const body = doc.body || byLocal(doc, 'body')[0];
    if (!body) continue;
    blocks.push(...htmlToBlocks(body, { file: spine[i].href, fileIdx: i, ctx }));
  }

  const toc = await readToc(zip, opf, opfPath, manifest, DP);
  // Map TOC targets to blocks
  const anchorIndex = new Map();
  const fileFirst = new Map();
  for (const b of blocks) {
    if (!fileFirst.has(b.file)) fileFirst.set(b.file, b.id);
    for (const a of b.anchors) anchorIndex.set(b.file + '#' + a, b.id);
  }
  for (const t of toc) t.blockId = (t.frag && anchorIndex.get(t.file + '#' + t.frag)) || fileFirst.get(t.file) || null;

  return { meta, blocks, images, toc, coverPath, opfPath };
}

async function readToc(zip, opf, opfPath, manifest, DP) {
  const out = [];
  const navItem = Object.values(manifest).find(m => /\bnav\b/.test(m.props));
  if (navItem) {
    const html = await zip.file(navItem.href)?.async('string');
    if (html) {
      const doc = parseHtml(DP, html);
      const nav = byLocal(doc, 'nav').find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttribute('type') || n.getAttribute('role') || '')) || byLocal(doc, 'nav')[0];
      const walk = (ol, depth) => {
        for (const li of Array.from(ol.children).filter(c => c.localName === 'li')) {
          const a = Array.from(li.children).find(c => c.localName === 'a' || c.localName === 'span');
          const href = a?.getAttribute('href');
          if (a) {
            const [, frag] = (href || '').split('#');
            out.push({ label: textOf(a).replace(/\s+/g, ' '), depth, file: resolvePath(navItem.href, href || ''), frag });
          }
          const sub = Array.from(li.children).find(c => c.localName === 'ol');
          if (sub) walk(sub, depth + 1);
        }
      };
      const ol = nav && Array.from(nav.children).find(c => c.localName === 'ol');
      if (ol) walk(ol, 0);
      if (out.length) return out;
    }
  }
  const ncxItem = Object.values(manifest).find(m => /ncx/.test(m.type));
  if (ncxItem) {
    const xml = await zip.file(ncxItem.href)?.async('string');
    if (xml) {
      const ncx = parseXml(DP, xml, 'text/xml');
      const walk = (parent, depth) => {
        for (const np of Array.from(parent.children).filter(c => c.localName === 'navPoint')) {
          const label = textOf(byLocal(np, 'text')[0]);
          const src = byLocal(np, 'content')[0]?.getAttribute('src') || '';
          out.push({ label, depth, file: resolvePath(ncxItem.href, src), frag: src.split('#')[1] });
          walk(np, depth + 1);
        }
      };
      const navMap = byLocal(ncx, 'navMap')[0];
      if (navMap) walk(navMap, 0);
    }
  }
  return out;
}
