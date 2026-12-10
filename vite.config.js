import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  // The editor is one large part of its own, loaded when a star is opened.
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2023', chunkSizeWarningLimit: 700 },
  // The server replaces this on every request.
  html: { cspNonce: '%NONCE%' },
});
