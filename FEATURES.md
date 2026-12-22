# Ebook Binder: features

Status: ✅ in the prototype · 🟡 partial · ⬜ planned

## 1. Import
- ✅ Open a DRM-free EPUB 2 or 3 entirely in the browser (file picker or drag and drop).
- ✅ Read spine order, metadata, cover, and the nav/NCX table of contents.
- ✅ Parse XHTML strictly, with an HTML fallback for sloppy files (self-closing `<pre/>` and similar).
- ✅ Edits and settings autosave per book in this browser. Projects can be exported and imported as `.binder.json`.
- ⬜ Detect DRM (`META-INF/encryption.xml`) and explain why the file can't be opened.

## 2. Removing content
- ✅ Click a block to remove or restore it. Shift-click toggles a range. Long removed runs collapse into one row.
- ✅ Presets:
  - Project Gutenberg header, footer and licence
  - cover image
  - the book's own contents list or list of illustrations
  - headings that repeat the title or author
  - everything before chapter 1
- ✅ Find (plain text or `/regex/`) that becomes a removal rule. A rule removes matching blocks, or whole sections (a heading through to the next heading of the same level).
- ✅ Strip source page-number markers (`[Pg 12]` spans).
- ✅ Unpack tables used only for layout into normal paragraphs.
- ✅ Typography clean-up: curly quotes, em dashes from `--`, ellipses.
- ⬜ Inline text editing (fix OCR typos).
- ⬜ Footnotes as real page footnotes or endnotes. Today they stay inline as plain text.
- ⬜ Undo / redo.

## 3. Chapters
- ✅ Detect chapter headings: the heading level is chosen automatically, and paragraph-styled `CHAPTER I` lines are also recognised.
- ✅ Merge "CHAPTER I" with the title that follows it, which becomes the subtitle.
- ✅ Convert ALL-CAPS titles to Title Case, keeping Roman numerals and "Appendix A".
- ✅ Edit titles and subtitles. Add or remove chapter starts on any block (¶).
- ✅ Give "Part / Book / Volume" headings above chapter level their own part-title page.
- ⬜ Use the EPUB's own TOC as a detection source. It is parsed but not used yet.
- ⬜ Auto-number chapters ("Chapter 1") for books that only have titles.

## 4. Table of contents and front matter
- ✅ Half-title page.
- ✅ Title page (title / subtitle / author). Long metadata titles are split at `:` or ` / `.
- ✅ Optional note on the title verso.
- ✅ Contents page with dot leaders and real page numbers.
- ✅ Front matter numbered in Roman numerals; the main matter starts at page 1.
- ✅ PDF bookmarks for every chapter.
- ⬜ Dedication / epigraph / copyright page templates.
- ⬜ List of illustrations.

## 5. Typesetting
- ✅ Trim presets (A5, A6, digest, 6×9, pocket) and custom sizes. Mirrored margins with a gutter.
- ✅ Three bundled OFL typefaces: EB Garamond, Libertinus Serif, Crimson Text.
- ✅ Type controls: size, leading, justification, hyphenation, old-style figures, indented or spaced paragraphs.
- ✅ Chapters can start on right-hand pages, with blank versos kept clean.
- ✅ Chapter opening pages: three heading styles, adjustable sink (space above the heading), ornament.
- ✅ **Large first letter of each chapter**: drop cap (2–5 lines, any bundled face) or raised initial. The first N words go in small caps.
- ✅ Decorative image initials in the source ("A" picture + "LICE was…") are turned back into text.
- ✅ Running heads: book title on the left page, chapter title on the right. They are hidden on chapter openers, blank pages and plates.
- ✅ Page numbers at bottom centre, bottom outside or top outside.
- ✅ Scene breaks (⁂ and others), verse/stanzas, block quotes, lists, simple tables, preformatted text.
- 🟡 Widows and orphans: Typst's default costs apply. There is no vertical justification, so a page can end a few lines short.
- ⬜ Upload your own fonts.
- ⬜ Shaped or concrete text (e.g. *Alice*'s "Mouse's Tale"). Today it renders as a narrow column.
- ⬜ Per-chapter overrides (start on any page, keep-together, custom sink).

## 6. Images
- ✅ Clean-up for print:
  - trim empty borders
  - auto-levels for faded scans
  - optional grayscale
  - transparent backgrounds flattened to paper white
- ✅ **Upscaling** to a target print resolution (default 300 dpi): high-quality 2× steps plus an unsharp mask. Oversized images are downsampled.
- ✅ **Centering and sizing**:
  - natural size from an assumed source dpi, capped at the text width and half the text height
  - captions kept and editable
- ✅ Automatic choice between an in-text image and a full-page plate. In-text images float to the top or bottom of a page to avoid gaps. Plates float to the next page with no running head.
- ✅ Per-image settings: placement (auto / in text / full page / leave out), size, caption, skip processing. Click to compare before and after.
- ⬜ AI super-resolution (e.g. Real-ESRGAN via ONNX Runtime Web / WebGPU).
- ⬜ Deskew, despeckle, threshold line art to pure black, manual crop.
- ⬜ Use the cover image as a frontispiece.

## 7. Print output and imposition
- ✅ Add blank pages to the front or back (endpapers).
- ✅ Output as one PDF in reading order, or as **signatures**.
- ✅ Signatures of 4, 8, 12, 16, 20, 24 or 32 pages. Option for a shorter last signature to reduce blank padding.
- ✅ Two pages per sheet side on Letter, A4, Legal, Tabloid or A3. Auto-scales with a warning when the pages don't fit, or scales up to fill the sheet on request.
- ✅ Creep compensation, and back sides rotated 180° for long-edge duplex printers.
- ✅ Fold marks, and stepped collation marks on each signature's spine.
- ✅ One combined PDF, or one PDF per signature plus a zip of them.
- ✅ Signature plan with sheet counts and a sheet-order diagram.
- ⬜ Manual duplex: fronts and backs as separate PDFs, with backs reversed.
- ⬜ Quarto/octavo (4-up / 8-up) imposition, trim/crop marks, perfect binding (stacked single sheets).
- ⬜ Spine width calculator and a printable cover / case wrap.

## 8. Export
- ✅ Clean EPUB 3 with removals, chapters, typography and processed images.
- ✅ Typst source bundle (`main.typ`, `book.typ`, settings, images) for hand-tuning in Typst.

## 9. Platform
- ✅ Purely static site (Vite build, relative paths). Host it anywhere.
- ✅ Typst 0.14 compiled to WebAssembly, run in a Web Worker so the UI stays responsive.
- 🟡 First visit downloads about 11 MB (gzipped) of compiler and about 5 MB of fonts. Both are cacheable. ⬜ Service worker for offline use.
- ⬜ Faster previews: page thumbnails and incremental re-typesetting of one chapter.
- ⬜ Mobile layout polish.
