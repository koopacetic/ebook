import { defineConfig } from 'vite';

export default defineConfig({
  base: './',               // works from any sub-path on a static host
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@myriaddreamin/typst-ts-web-compiler'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 40000 },
});
