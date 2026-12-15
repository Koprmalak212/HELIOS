import { defineConfig } from 'vite';

/** KaTeX's styles without its fonts, which block-math.js loads itself so that the content policy can stay as it is. */
const withoutKatexFonts = {
  name: 'helios-katex-fonts',
  enforce: 'pre',
  transform: (code, id) => (/katex(\.min)?\.css/.test(id) ? { code: code.replace(/@font-face\s*\{[^}]*\}/g, ''), map: null } : null),
};

/**
 * What only some notes need goes into a folder of its own. The service worker keeps everything in `assets` from the
 * start, and these the first time they are used. Every note is read for sums and graphs, so what reads them is no extra.
 */
const isExtra = (name) => /^(block-|katex|KaTeX_|chart)/.test(name);

export default defineConfig({
  root: 'client',
  plugins: [withoutKatexFonts],
  // The editor is one large part of its own, loaded when a star is opened.
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2023',
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        chunkFileNames: ({ name }) => `${isExtra(name) ? 'extra' : 'assets'}/[name]-[hash].js`,
        assetFileNames: ({ names }) => `${names.some(isExtra) ? 'extra' : 'assets'}/[name]-[hash][extname]`,
      },
    },
  },
  // The server replaces this on every request.
  html: { cspNonce: '%NONCE%' },
});
