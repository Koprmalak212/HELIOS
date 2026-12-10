import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2023' },
  // The server replaces this on every request.
  html: { cspNonce: '%NONCE%' },
});
