# Ebook Binder

A static web app that turns a DRM-free EPUB into print-ready PDFs for hand bookbinding:
clean out unwanted content → confirm chapters → fix images → typeset → impose into folded signatures.

Everything runs in the browser. The EPUB never leaves the machine.

See [FEATURES.md](FEATURES.md) for what is done and what is planned.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/ (upload anywhere; works from a sub-path)
npm run preview    # serve dist/ locally
```

Two public-domain sample books are on the start page (`public/samples/`).

### Command-line pipeline (no browser)

The same engine runs in Node, which is handy for testing changes to parsing or layout:

```sh
node scripts/build-book.mjs book.epub out/ trim=a5 sigPages=8 font="Libertinus Serif"
# → out/main.typ, out/book.pdf, out/signatures.pdf
```

Any setting from `src/settings.js` can be passed as `key=value`. Images are passed through unprocessed in Node, because processing needs a canvas.

## How it works

| Step | Code | Notes |
|---|---|---|
| Unzip + parse EPUB | `src/epub/parse.js`, `src/epub/blocks.js` | JSZip + DOMParser → a flat list of blocks (paragraph, heading, image, verse, table…) with a small inline tree (italic / bold / small caps / sup / sub / line break). |
| Remove content | `src/clean.js` | Presets, regex rules and manual toggles → `Map<blockId, reason>`. Also smart quotes and title case. |
| Chapters | `src/chapters.js` | Picks the chapter heading level, merges subtitles, applies user overrides. |
| Images | `src/images/process.js` | Canvas: trim, levels, grayscale, resample + unsharp mask. |
| Typeset | `src/typeset/generate.js` → `src/typeset/book.typ` | Blocks become Typst calls (`#chapter`, `#Lead`, `#Img`…). Text is always emitted as Typst string literals, so source text can never break the markup. The page design lives in `book.typ`; settings come in through `settings.json`. |
| Compile | `src/typeset/worker.js`, `compile.js` | typst.ts WASM compiler in a Web Worker. Fonts are served from `public/fonts/`. |
| Impose | `src/impose/impose.js` | pdf-lib: blanks, signature planning, 2-up sheets, creep, marks, rotation. |
| Clean EPUB | `src/epub/write.js` | Rebuilds an EPUB 3 from the edited blocks. |
| UI | `src/main.js`, `src/ui/views.js` | Plain DOM, no framework. |

Signature page order for an *n*-page signature, sheet *i* (0-based):
front = `n-1-2i | 2i`, back = `2i+1 | n-2-2i`.

## Licences of bundled assets

- Fonts in `public/fonts/`: SIL Open Font License (texts included). EB Garamond (Octavio Pardo / Georg Duffner), Libertinus Serif, Crimson Text.
- `vendor/droplet/`: the [droplet](https://github.com/EpicEricEE/typst-droplet) Typst package (MIT), used for drop caps.
- `public/samples/`: public-domain texts from Project Gutenberg.
