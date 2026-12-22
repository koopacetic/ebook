// Chapter detection: headings → chapter starts, with subtitle merging and user overrides.
import { titleCase } from './clean.js';

export const CHAPTER_WORD_RE = /^(chapter|chap\.|letter|book|part|canto|stave|section|appendix|prologue|epilogue|preface|foreword|introduction|afterword|interlude)\b/i;
const NUMBERED_RE = /^(chapter|letter|book|part|canto|stave|appendix)\s+([ivxlcdm]+|\d+|[a-z]+(-[a-z]+)?)\b[.:]?$/i;
const BARE_NUMBER_RE = /^([IVXLCDM]+|\d+)\.?$/;
const PART_RE = /^(part|book|volume)\s+/i;
const CHAPTER_CLASS_RE = /\b(chapter|chap|chapter-?head\w*|chapter-?title)\b/i;
const SUBTITLE_CLASS_RE = /\b(sidenote|subtitle|subhead|chapter-?sub\w*)\b/i;

/**
 * @param {object} book
 * @param {Map<string,string>} removed
 * @param {object} edits   uses edits.detect and edits.chapters
 * @returns {{chapters: Array, level: number|string, consumed: Set<string>, parts: Set<string>}}
 *   chapter: {id, title, subtitle, auto: bool, subtitleIds: string[]}
 */
export function detectChapters(book, removed, edits) {
  const opt = edits.detect || {};
  const blocks = book.blocks.filter(b => !removed.has(b.id));
  const headings = blocks.filter(b => b.kind === 'h');

  // 1. Pick the chapter level.
  let level = opt.level === 'auto' || !opt.level ? null : +opt.level;
  if (!level) {
    const counts = {};
    const wordy = {};
    for (const h of headings) {
      counts[h.level] = (counts[h.level] || 0) + 1;
      if (CHAPTER_WORD_RE.test(h.text) || BARE_NUMBER_RE.test(h.text)) wordy[h.level] = (wordy[h.level] || 0) + 1;
    }
    const levels = Object.keys(counts).map(Number).sort();
    level = levels.find(l => (wordy[l] || 0) >= 2) ?? levels.find(l => counts[l] >= 3) ?? null;
  }

  // 2. Candidate starts.
  let starts = [];
  if (level) {
    starts = blocks.filter(b => b.kind === 'h' && b.level === level);
    // When most headings at this level say "Chapter …", unlabeled ones *before* the first such
    // heading are title-page material, not chapters.
    const isWordy = b => CHAPTER_WORD_RE.test(b.text) || BARE_NUMBER_RE.test(b.text);
    const firstWordy = starts.findIndex(isWordy);
    if (firstWordy > 0 && starts.filter(isWordy).length / starts.length >= 0.6) starts = starts.slice(firstWordy);
  }
  // Paragraph-styled chapter headings (e.g. <div class="chapter">CHAPTER I</div>)
  const paraHeads = blocks.filter(b => b.kind === 'p' && b.text.length < 60 &&
    (NUMBERED_RE.test(b.text) || CHAPTER_CLASS_RE.test(b.cls || '') && b.text.length < 40));
  if (starts.length < 2 && paraHeads.length >= 2) { starts = paraHeads; level = 'p'; }
  else if (!starts.length && headings.length) {
    const top = Math.min(...headings.map(h => h.level));
    starts = headings.filter(h => h.level === top);
    level = top;
  }

  // Parts: headings above the chapter level that say Part/Book/Volume.
  const parts = new Set();
  if (typeof level === 'number') {
    for (const h of headings) if (h.level < level && PART_RE.test(h.text)) parts.add(h.id);
  }

  // 3. Build chapters with subtitles.
  const index = new Map(blocks.map((b, i) => [b.id, i]));
  const consumed = new Set();
  const make = (b, auto) => {
    const ov = edits.chapters?.[b.id] || {};
    let title = b.text, subtitle = '';
    const subtitleIds = [];
    // "CHAPTER I. BOYHOOD AND YOUTH" in a single heading
    const m = title.match(/^((?:chapter|letter|book|part|appendix|canto|stave)\s+[\w-]+)[.:—–]\s+(.+)$/i);
    if (m) { title = m[1]; subtitle = m[2]; }
    else if (opt.mergeSubtitle !== false) {
      let i = index.get(b.id) + 1;
      const parts = [];
      while (i < blocks.length && parts.length < 2) {
        const n = blocks[i];
        // A numbered division ("Chapter I.", "Section 2") is a sub-heading, never a subtitle.
        const numbered = NUMBERED_RE.test(n.text) || BARE_NUMBER_RE.test(n.text) || /^(chapter|section)\s+[\w-]+\.?$/i.test(n.text);
        const headingSub = n.kind === 'h' && !numbered && (level === 'p' || n.level > (b.kind === 'h' ? b.level : 0));
        const paraSub = n.kind === 'p' && n.text.length < 90 && (SUBTITLE_CLASS_RE.test(n.cls || '') || (b.kind === 'p' && !/[.!?]["”’]?$/.test(n.text)));
        if (!(headingSub || paraSub) || starts.includes(n)) break;
        parts.push(n.text); subtitleIds.push(n.id); i++;
        if (paraSub) break;
      }
      subtitle = parts.join(' — ');
    }
    if (opt.titleCase !== false) { title = titleCase(title); subtitle = titleCase(subtitle); }
    if (ov.title != null) title = ov.title;
    if (ov.subtitle != null) subtitle = ov.subtitle;
    return { id: b.id, title, subtitle, auto, subtitleIds };
  };

  const startIds = new Set(starts.map(b => b.id));
  for (const [id, ov] of Object.entries(edits.chapters || {})) {
    if (ov.on === true) startIds.add(id);
    if (ov.on === false) startIds.delete(id);
  }
  for (const id of parts) startIds.delete(id);
  const chapters = blocks.filter(b => startIds.has(b.id)).map(b => make(b, starts.includes(b)));
  for (const c of chapters) c.subtitleIds.forEach(id => consumed.add(id));
  // A subtitle can't also be a chapter.
  const final = chapters.filter(c => !consumed.has(c.id));
  return { chapters: final, level, consumed, parts };
}
