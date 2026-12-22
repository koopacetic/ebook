// Block removal (presets, regex rules, manual clicks) and typographic clean-up.

export const PRESETS = [
  { key: 'gutenberg', label: 'Project Gutenberg header, footer & licence', def: true },
  { key: 'cover', label: 'Cover image', def: true },
  { key: 'origToc', label: 'Book’s own contents / list of illustrations', def: true },
  { key: 'titleRepeats', label: 'Headings that repeat the title or author', def: true },
  { key: 'prelims', label: 'Everything before the first chapter', def: false },
];

export function defaultEdits() {
  return {
    presets: Object.fromEntries(PRESETS.map(p => [p.key, p.def])),
    rules: [],      // {id, pattern, flags, scope: 'block'|'section', enabled}
    manual: {},     // blockId → true (remove) | false (force keep)
    chapters: {},   // blockId → {on?: bool, title?, subtitle?}
    images: {},     // src → per-image overrides
    detect: { level: 'auto', mergeSubtitle: true, titleCase: true },
  };
}

const TOC_HEAD_RE = /^(table of )?contents\.?$|^list of (the )?(illustrations|plates|figures)\.?$/i;
const PG_START_RE = /\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG/i;
const PG_END_RE = /\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG/i;

export function safeRegex(pattern, flags = 'i') {
  try { return new RegExp(pattern, flags); } catch { return null; }
}

/**
 * @returns {Map<string,string>} blockId → reason it is removed
 */
export function computeRemoval(book, edits, firstChapterId = null) {
  const removed = new Map();
  const { blocks } = book;
  const P = edits.presets || {};

  if (P.gutenberg) {
    const start = blocks.findIndex(b => PG_START_RE.test(b.text));
    const end = blocks.findIndex(b => PG_END_RE.test(b.text));
    blocks.forEach((b, i) => {
      if (b.pg || (start >= 0 && i <= start) || (end >= 0 && i >= end) || /Project Gutenberg/i.test(b.text) && b.text.length < 600)
        removed.set(b.id, 'Gutenberg');
    });
  }
  if (P.cover && book.coverPath) {
    for (const b of blocks) if (b.kind === 'img' && b.src === book.coverPath) removed.set(b.id, 'cover');
  }
  if (P.origToc) {
    for (let i = 0; i < blocks.length; i++) {
      if (!(blocks[i].kind === 'h' || blocks[i].kind === 'p') || !TOC_HEAD_RE.test(blocks[i].text)) continue;
      removed.set(blocks[i].id, 'original contents');
      for (let j = i + 1; j < blocks.length; j++) {
        const b = blocks[j];
        const listy = b.kind === 'table' || b.linkRatio > 0.5 || b.text.length < 8 && b.kind !== 'h' ||
          (b.kind === 'img' && !b.caption) || (b.kind === 'li');
        if (!listy) break;
        removed.set(b.id, 'original contents');
      }
    }
  }
  if (P.titleRepeats) {
    const norm = x => (x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const t = norm(book.meta.title), t1 = norm(book.meta.title.split(':')[0]), a = norm(book.meta.author);
    for (const b of blocks) {
      if (b.kind !== 'h' || b.text.length > 140) continue;
      const n = norm(b.text);
      if (n === t || n === t1 || (a && n.includes(a)) || (t.length > 8 && n.includes(t))) removed.set(b.id, 'repeats title/author');
    }
  }
  if (P.prelims && firstChapterId) {
    for (const b of blocks) { if (b.id === firstChapterId) break; removed.set(b.id, 'before first chapter'); }
  }
  for (const r of edits.rules || []) {
    if (!r.enabled || !r.pattern) continue;
    const re = safeRegex(r.pattern, r.flags ?? 'i');
    if (!re) continue;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!re.test(b.text)) continue;
      removed.set(b.id, `rule “${r.pattern}”`);
      if (r.scope === 'section') {
        const lvl = b.kind === 'h' ? b.level : 7;
        for (let j = i + 1; j < blocks.length; j++) {
          if (blocks[j].kind === 'h' && blocks[j].level <= lvl) break;
          removed.set(blocks[j].id, `rule “${r.pattern}”`);
        }
      }
    }
  }
  for (const [id, v] of Object.entries(edits.manual || {})) {
    if (v === true) removed.set(id, 'manual');
    else if (v === false) removed.delete(id);
  }
  return removed;
}

// ---------------------------------------------------------------------------
// Typography

const ELISIONS = /^(tis|twas|twere|twill|em|cause|til|till|n|s|neath|gainst|bout|round|ere|er|e)\b/i;

/** Smart quotes, dashes and ellipses over a run tree. Carries the previous char across nodes. */
export function typoRuns(runs, opts = { quotes: true, dashes: true }) {
  let prev = '';
  const fix = s => {
    if (opts.dashes) s = s.replace(/\s?---?\s?/g, m => m.trim().length >= 2 ? '—' : m).replace(/\.\s?\.\s?\./g, '…');
    if (!opts.quotes) { prev = s.slice(-1) || prev; return s; }
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      const p = i ? s[i - 1] : prev;
      const n = i + 1 < s.length ? s[i + 1] : '';
      const openCtx = !p || /[\s([{\u2014\u2013\u201c\u2018-]/.test(p);
      // before a space / punctuation / end of text it can only be a closing quote
      const closeNext = !n || /[\s.,;:!?)\]\u2014\u2013-]/.test(n);
      if (c === '"') out += openCtx && !closeNext ? '“' : '”';
      else if (c === "'") {
        if (!openCtx || closeNext) out += '’';
        else if (ELISIONS.test(s.slice(i + 1)) || /^\d\d/.test(s.slice(i + 1))) out += '’';
        else out += '‘';
      } else out += c;
    }
    prev = s.slice(-1) || prev;
    return out;
  };
  const walk = ns => ns.map(n => {
    if (typeof n === 'string') return fix(n);
    if (n.t === 'br') { prev = ' '; return n; }
    return { ...n, c: walk(n.c) };
  });
  return walk(runs);
}

const SMALL_WORDS = /^(a|an|and|as|at|but|by|for|from|in|into|nor|of|on|or|the|to|with|upon|over)$/i;
const ROMAN = /^[IVXLCDM]+[.:]?$/;

/** "THE VIGOR OF LIFE" → "The Vigor of Life"; leaves mixed-case strings alone. */
export function titleCase(s) {
  if (!s || /[a-z]/.test(s)) return s;
  return s.toLowerCase().split(/(\s+|-)/).map((w, i, arr) => {
    if (/^\s+$|^-$/.test(w) || !w) return w;
    const orig = w.toUpperCase();
    if (ROMAN.test(orig) && orig.length <= 6 && !/^(I|MIX|DID|MID|LID|CIVIL|VIVID|DIM)$/.test(orig.replace(/[.:]$/, '')) || orig === 'I') return orig;
    if (orig.length === 1 && /(appendix|part|book|chapter|section|plate|figure)\s*$/i.test(arr.slice(0, i).join(''))) return orig;
    const first = i === 0 || /[:—.]\s*$/.test(arr.slice(0, i).join(''));
    if (!first && SMALL_WORDS.test(w)) return w;
    return w.replace(/^(\W*)(\w)/, (m, a, b) => a + b.toUpperCase());
  }).join('');
}
