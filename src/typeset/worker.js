// Web Worker: owns the Typst WASM compiler so typesetting never blocks the UI.
import wasmUrl from '@myriaddreamin/typst-ts-web-compiler/wasm?url';
import bookTyp from './book.typ?raw';
import { createBookCompiler } from './compile.js';

const droplet = import.meta.glob('../../vendor/droplet/src/*.typ', { query: '?raw', import: 'default', eager: true });

let ready = null;

async function init({ fontBase, fonts }) {
  const fontBytes = await Promise.all(fonts.map(async f => {
    const r = await fetch(fontBase + f);
    if (!r.ok) throw new Error(`Font ${f}: HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }));
  const sources = { '/book.typ': bookTyp };
  for (const [p, text] of Object.entries(droplet)) sources['/vendor/droplet/src/' + p.split('/').pop()] = text;
  return createBookCompiler(wasmUrl, fontBytes, sources);
}

self.onmessage = async ({ data: msg }) => {
  try {
    if (msg.type === 'init') {
      ready = init(msg);
      await ready;
      self.postMessage({ type: 'ready' });
    } else if (msg.type === 'compile') {
      const c = await ready;
      const r = await c.compile(msg);
      self.postMessage({ type: 'result', id: msg.id, ...r }, r.pdf ? [r.pdf.buffer] : []);
    } else if (msg.type === 'resetImages') {
      (await ready).resetImages();
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: msg.id, message: String(e?.message || e) });
  }
};
