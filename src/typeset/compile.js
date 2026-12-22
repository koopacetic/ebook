// Thin wrapper around the typst.ts WASM compiler. Works in a Web Worker and in Node.
import { createTypstCompiler } from '@myriaddreamin/typst.ts/compiler';
import { loadFonts, disableDefaultFontAssets } from '@myriaddreamin/typst.ts/options.init';

/**
 * @param wasm   URL string (browser) or bytes (Node) of typst_ts_web_compiler_bg.wasm
 * @param fonts  Uint8Array[] of font files
 * @param sources {path: text} static Typst sources (book.typ, vendored packages)
 */
export async function createBookCompiler(wasm, fonts, sources) {
  const compiler = createTypstCompiler();
  await compiler.init({
    getModule: () => wasm,
    beforeBuild: [disableDefaultFontAssets(), loadFonts(fonts, { assets: false })],
  });
  const staticSources = sources;
  let mappedImages = new Set();

  return {
    /** @returns {Promise<{pdf?: Uint8Array, diagnostics: any[], ms: number}>} */
    async compile({ main, settingsJson, images }) {
      const t0 = Date.now();
      for (const [p, text] of Object.entries(staticSources)) compiler.addSource(p, text);
      compiler.addSource('/main.typ', main);
      compiler.mapShadow('/settings.json', new TextEncoder().encode(JSON.stringify(settingsJson)));
      for (const [p, bytes] of Object.entries(images || {})) {
        if (!mappedImages.has(p)) { compiler.mapShadow(p, bytes); mappedImages.add(p); }
      }
      const r = await compiler.compile({ mainFilePath: '/main.typ', format: 1, diagnostics: 'full' });
      return { pdf: r.result, diagnostics: r.diagnostics || [], ms: Date.now() - t0 };
    },
    /** Drop cached images (e.g. after image settings change). */
    resetImages() {
      for (const p of mappedImages) compiler.unmapShadow(p);
      mappedImages = new Set();
    },
  };
}
