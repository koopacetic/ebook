// Book model + edits + settings → Typst source (main.typ) and settings.json.
import { typoRuns } from '../clean.js';
import { resolveSettings } from '../settings.js';

const esc = s => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';

/** Inline runs → Typst markup made only of `#` expressions (no escaping pitfalls). */
export function inl(runs) {
  let out = '';
  for (const n of runs) {
    if (typeof n === 'string') out += '#' + esc(n);
    else if (n.t === 'br') out += '#linebreak()';
    else {
      const fn = { i: 'emph', b: 'strong', sc: 'smallcaps', sup: 'super', sub: 'sub' }[n.t] || 'box';
      out += `#${fn}[${inl(n.c)}]`;
    }
  }
  return out;
}

const content = runs => '[' + inl(runs) + ']';

/** Split the first N words of a paragraph into small caps (classic chapter opening). */
function leadSmallCaps(runs, words) {
  if (!words || typeof runs[0] !== 'string') return runs;
  const first = runs[0];
  // "ALICE was" (from a decorative initial) → "Alice was" so small caps look right
  const fixed = first.replace(/^([“"‘']?)([A-Z])([A-Z]+)\b/, (m, q, a, b) => q + a + b.toLowerCase());
  const m = fixed.match(new RegExp(`^(\\S+(?:\\s+\\S+){0,${words - 1}})(.*)$`, 's'));
  if (!m) return runs;
  return [{ t: 'sc', c: [m[1]] }, m[2], ...runs.slice(1)].filter(x => x !== '');
}

/** Pull a leading quote mark + first letter for the "raised" initial style. */
function splitInitial(runs) {
  const first = runs[0]?.t === 'sc' ? runs[0].c[0] : runs[0];
  if (typeof first !== 'string') return null;
  const m = first.match(/^([“"‘']?\p{L})(.*)$/su);
  if (!m) return null;
  const rest = runs[0]?.t === 'sc' ? [{ t: 'sc', c: [m[2]] }, ...runs.slice(1)] : [m[2], ...runs.slice(1)];
  return { letter: m[1], rest };
}

export function pageGeometry(s) {
  return { textW: s.trimW - s.mInside - s.mOutside, textH: s.trimH - s.mTop - s.mBottom };
}

/** Decide inline width (mm) or full-page plate for an image. */
export function imagePlacement(info, s, ov = {}) {
  const { textW, textH } = pageGeometry(s);
  const ratio = info.h / info.w;
  let width = Math.min(textW, (info.origW || info.w) / s.sourceDpi * 25.4) * (ov.scale || 1);
  width = Math.min(width, textW);
  let mode = ov.mode && ov.mode !== 'auto' ? ov.mode : (width * ratio > s.plateThreshold * textH ? 'plate' : 'inline');
  if (mode === 'inline' && width * ratio > s.maxInlineHeight * textH && !ov.scale) width = s.maxInlineHeight * textH / ratio;
  return { mode, width: Math.round(width * 10) / 10 };
}

/**
 * @param book     parsed book
 * @param derived  {removed: Map, chapters: [], consumed: Set, parts: Set}
 * @param s        settings
 * @param images   src → {path, w, h, origW} for images available to Typst
 * @param imageEdits src → per-image overrides {mode, scale, caption}
 */
export function generateTypst(book, derived, s0, images = {}, imageEdits = {}) {
  const s = resolveSettings(s0);
  const { removed, chapters, consumed, parts } = derived;
  const chap = new Map(chapters.map(c => [c.id, c]));
  const typo = runs => (s.smartQuotes || s.smartDashes) ? typoRuns(runs, { quotes: s.smartQuotes, dashes: s.smartDashes }) : runs;
  const lines = ['#import "/book.typ": *', '#show: book', '#front-matter()', ''];
  const live = book.blocks.filter(b => !removed.has(b.id) && !consumed.has(b.id));

  let mainStarted = false, prelimOpen = false;
  let leadPending = false, afterLead = false, pendingBreak = false;

  if (!chapters.length) {
    lines.push('#chapter(main-start: true, toc: false, show-title: false)');
    mainStarted = true;
  }

  for (let i = 0; i < live.length; i++) {
    const b = live[i];
    if (chap.has(b.id)) {
      const c = chap.get(b.id);
      lines.push(`#chapter(title: ${esc(c.title)}, subtitle: ${esc(c.subtitle || '')}${mainStarted ? '' : ', main-start: true'})`, '');
      mainStarted = true;
      leadPending = true; afterLead = false; pendingBreak = false;
      continue;
    }
    if (parts.has(b.id)) {
      lines.push(`#part-page(${esc(b.text)})`, '');
      mainStarted = true; // part page before chapter 1 counts as main matter start
      continue;
    }
    if (!mainStarted && !prelimOpen) { lines.push('#prelims()', ''); prelimOpen = true; }

    if (b.kind === 'hr') { if (!leadPending) pendingBreak = true; continue; }
    if (pendingBreak) { lines.push('#Break()', ''); pendingBreak = false; }

    const wasAfterLead = afterLead;
    afterLead = false;
    switch (b.kind) {
      case 'p': {
        let runs = typo(b.runs);
        if (b.center) { lines.push(`#Center(${content(runs)})`); break; }
        if (b.align === 'right') { lines.push(`#Right(${content(runs)})`); break; }
        if (b.quote) { lines.push(`#Quote(${content(runs)})`); break; }
        if (leadPending) {
          leadPending = false;
          runs = leadSmallCaps(runs, s.leadSmallCaps);
          // A dropped capital needs a paragraph long enough to wrap around it.
          if (s.dropCap === 'none' || b.text.length < 60 * s.dropLines / 2) { lines.push(`#NoIndent(${content(runs)})`); break; }
          afterLead = true;
          if (s.dropCap === 'raised') {
            const sp = splitInitial(runs);
            lines.push(sp ? `#Raised(${esc(sp.letter)}, ${content(sp.rest)})` : `#NoIndent(${content(runs)})`);
          } else lines.push(`#Lead(${content(runs)})`);
          break;
        }
        if (wasAfterLead && s.dropCap === 'drop') lines.push(`#P2(${content(runs)})`);
        else if (b.noindent) lines.push(`#NoIndent(${content(runs)})`);
        else lines.push(inl(runs));
        break;
      }
      case 'h':
        lines.push(`#Heading(${b.level}, ${content(typo(b.runs))})`);
        break;
      case 'li':
        lines.push(`#Li(${esc(b.marker || '•')}, ${content(typo(b.runs))})`);
        break;
      case 'verse': {
        const st = b.stanzas.map(lines_ => '(' + lines_.map(l => `(${l.indent || 0}, ${content(typo(l.runs))})`).join(', ') + ',)');
        lines.push(`#Verse((${st.join(', ')},))`);
        break;
      }
      case 'pre': {
        const raw = b.text.split('\n');
        const indent = Math.min(...raw.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
        lines.push(`#Pre((${raw.map(l => esc(l.slice(indent).replace(/\s+$/, ''))).join(', ')},))`);
        break;
      }
      case 'table': {
        const cols = Math.max(...b.rows.map(r => r.length));
        const cells = b.rows.flatMap(r => [...r, ...Array(cols - r.length).fill([])]).map(c => content(typo(c)));
        lines.push(`#Tbl(${cols}, (${cells.join(', ')},))`);
        break;
      }
      case 'img': {
        const info = images[b.src];
        const ov = imageEdits[b.src] || {};
        if (!info || ov.mode === 'remove') break;
        const { mode, width } = imagePlacement(info, s, ov);
        const capRuns = ov.caption != null ? (ov.caption ? [ov.caption] : null) : b.caption;
        const cap = capRuns ? `, caption: ${content(typo(capRuns))}` : '';
        lines.push(`#Img(${esc(info.path)}, ${width}${cap}${mode === 'plate' ? ', plate: true' : ''})`);
        break;
      }
    }
    lines.push('');
  }
  lines.push('#end-matter()');

  let title = s.title || book.meta.title, subtitle = s.subtitle || '';
  if (!s.title && !subtitle) {
    const m = title.match(/^(.{3,}?)\s*(?::|\/|;)\s+(\S.*)$/s);
    if (m) [title, subtitle] = [m[1], m[2]];
  }
  const settingsJson = {
    ...s,
    title, subtitle,
    author: s.author || book.meta.author,
    lang: (book.meta.lang || 'en').slice(0, 2),
  };
  return { main: lines.join('\n'), settingsJson };
}
