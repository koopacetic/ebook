// Rebuild a clean EPUB 3 from the edited book: one XHTML file per chapter, generated nav.
import JSZip from 'jszip';
import { typoRuns } from '../clean.js';

const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function runsHtml(runs) {
  return runs.map(n => {
    if (typeof n === 'string') return x(n);
    if (n.t === 'br') return '<br/>';
    const tag = { i: 'em', b: 'strong', sup: 'sup', sub: 'sub' }[n.t];
    return tag ? `<${tag}>${runsHtml(n.c)}</${tag}>` : `<span class="sc">${runsHtml(n.c)}</span>`;
  }).join('');
}

const CSS = `body{font-family:serif;line-height:1.45;margin:0 5%}
p{margin:0;text-indent:1.3em;text-align:justify}
h1+p,h2+p,h3+p,.first,hr+p,figure+p{text-indent:0}
.chapter{text-align:center;margin:3em 0 2em;font-weight:normal}
.chapter .num{display:block;font-size:.8em;letter-spacing:.15em;text-transform:uppercase}
.chapter .sub{display:block;font-style:italic;margin-top:.4em}
.center{text-align:center;text-indent:0}.right{text-align:right}
.sc{font-variant:small-caps}blockquote{margin:1em 2em}
.poem{margin:1em 2em}.stanza{margin-bottom:.8em}.line{text-indent:0;text-align:left}
figure{text-align:center;margin:1.5em 0}figure img{max-width:100%}figcaption{font-style:italic;font-size:.9em}
hr{border:0;text-align:center;margin:1em 0}hr::after{content:"⁂"}
pre{white-space:pre-wrap;font-family:serif}`;

/**
 * @param images  src → {data, ext} (processed or original bytes)
 */
export async function buildCleanEpub(book, derived, settings, images) {
  const { removed, chapters, consumed } = derived;
  const chap = new Map(chapters.map(c => [c.id, c]));
  const typo = r => typoRuns(r, { quotes: settings.smartQuotes, dashes: settings.smartDashes });
  const title = settings.title || book.meta.title;
  const author = settings.author || book.meta.author;

  const sections = [{ title: null, html: [] }];
  const usedImages = new Map();
  for (const b of book.blocks) {
    if (removed.has(b.id) || consumed.has(b.id)) continue;
    if (chap.has(b.id)) {
      const c = chap.get(b.id);
      sections.push({ title: c.subtitle ? `${c.title}: ${c.subtitle}` : c.title, html: [
        `<h2 class="chapter">${c.subtitle ? `<span class="num">${x(c.title)}</span><span class="sub">${x(c.subtitle)}</span>` : x(c.title)}</h2>`] });
      continue;
    }
    const out = sections[sections.length - 1].html;
    const wrapQ = h => b.quote ? `<blockquote>${h}</blockquote>` : h;
    switch (b.kind) {
      case 'p': out.push(wrapQ(`<p${b.center ? ' class="center"' : b.align === 'right' ? ' class="right"' : ''}>${runsHtml(typo(b.runs))}</p>`)); break;
      case 'h': out.push(`<h${Math.min(6, b.level + 1)}>${runsHtml(typo(b.runs))}</h${Math.min(6, b.level + 1)}>`); break;
      case 'li': out.push(`<p class="first">${x(b.marker)} ${runsHtml(typo(b.runs))}</p>`); break;
      case 'hr': out.push('<hr/>'); break;
      case 'pre': out.push(`<pre>${x(b.text)}</pre>`); break;
      case 'verse': out.push(`<div class="poem">${b.stanzas.map(s => `<div class="stanza">${s.map(l => `<p class="line">${runsHtml(typo(l.runs))}</p>`).join('')}</div>`).join('')}</div>`); break;
      case 'table': out.push(`<table>${b.rows.map(r => `<tr>${r.map(c => `<td>${runsHtml(typo(c))}</td>`).join('')}</tr>`).join('')}</table>`); break;
      case 'img': {
        const im = images[b.src];
        if (!im) break;
        if (!usedImages.has(b.src)) usedImages.set(b.src, `images/img${usedImages.size + 1}.${im.ext}`);
        const href = usedImages.get(b.src);
        out.push(`<figure><img src="${href}" alt="${x(b.alt)}"/>${b.caption ? `<figcaption>${runsHtml(typo(b.caption))}</figcaption>` : ''}</figure>`);
        break;
      }
    }
  }
  if (!sections[0].html.length) sections.shift();

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  zip.file('OEBPS/style.css', CSS);
  const doc = (t, body) => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${x(book.meta.lang)}"><head><title>${x(t)}</title><link rel="stylesheet" href="style.css"/></head><body>${body}</body></html>`;
  sections.forEach((s, i) => zip.file(`OEBPS/s${String(i).padStart(3, '0')}.xhtml`, doc(s.title || title, s.html.join('\n'))));
  zip.file('OEBPS/nav.xhtml', doc('Contents', `<nav epub:type="toc"><h1>Contents</h1><ol>${sections.map((s, i) => s.title ? `<li><a href="s${String(i).padStart(3, '0')}.xhtml">${x(s.title)}</a></li>` : '').join('')}</ol></nav>`));
  for (const [src, href] of usedImages) zip.file('OEBPS/' + href, images[src].data);

  const mime = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp' };
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
    ...sections.map((_, i) => `<item id="s${i}" href="s${String(i).padStart(3, '0')}.xhtml" media-type="application/xhtml+xml"/>`),
    ...[...usedImages.values()].map((h, i) => `<item id="img${i}" href="${h}" media-type="${mime[h.split('.').pop()] || 'image/jpeg'}"/>`),
  ];
  const id = book.meta.identifier || 'urn:uuid:' + (crypto.randomUUID?.() || Date.now());
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">${x(id)}</dc:identifier><dc:title>${x(title)}</dc:title><dc:creator>${x(author)}</dc:creator><dc:language>${x(book.meta.lang)}</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta></metadata>
<manifest>${manifest.join('')}</manifest>
<spine>${sections.map((_, i) => `<itemref idref="s${i}"/>`).join('')}</spine>
</package>`);
  return zip.generateAsync({ type: 'uint8array', mimeType: 'application/epub+zip' });
}
