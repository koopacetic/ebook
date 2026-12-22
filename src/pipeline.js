// Pure pipeline steps shared by the UI and the Node test script.
import { computeRemoval } from './clean.js';
import { detectChapters } from './chapters.js';

/** Removal + chapter detection. Two passes so the "before first chapter" preset can see chapter 1. */
export function derive(book, edits) {
  let removed = computeRemoval(book, edits);
  let ch = detectChapters(book, removed, edits);
  if (edits.presets?.prelims && ch.chapters.length) {
    removed = computeRemoval(book, edits, ch.chapters[0].id);
    ch = detectChapters(book, removed, edits);
  }
  return { removed, ...ch };
}

/** Typst virtual-filesystem path for an image source. */
export const typstImagePath = (src, ext) => '/img/' + src.replace(/[^\w.-]+/g, '_').replace(/\.\w+$/, '') + '.' + ext;
