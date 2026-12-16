import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';

// Diagrams in Mermaid. Mermaid needs styles that the content policy of HELIOS refuses, so it runs in a hidden frame: a
// page with a policy of its own, in a sandbox, so it has no cookies, no storage and no way to the page around it. What
// comes back is a picture, and a picture runs nothing.

const FRAME = fileURLToPath(new URL('./diagram/frame.js', import.meta.url));
const MERMAID = path.dirname(fileURLToPath(import.meta.resolve('mermaid')));
/** The files Mermaid is made of: it loads the part for one kind of diagram when it needs it. */
const FILES = /^\/(?:mermaid\.esm\.min\.mjs|chunks\/mermaid\.esm\.min\/[\w.-]+\.mjs)$/;

const FRAME_POLICY = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts";

/** A new version of Mermaid or of the frame has other addresses, so a browser can keep these files. */
function version() {
  const { version: mermaid } = JSON.parse(fs.readFileSync(path.join(MERMAID, '..', 'package.json'), 'utf8'));
  return `${mermaid}-${crypto.createHash('sha256').update(fs.readFileSync(FRAME)).digest('hex').slice(0, 8)}`;
}

export function diagramFrame() {
  const router = Router();
  const folder = version();
  const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Diagram</title></head><body><script type="module" src="/diagram/${folder}/frame.js"></script></body></html>`;
  const keep = { immutable: true, maxAge: '1y' };
  // A page in a sandbox is of no site, so also its own scripts count as from elsewhere. There is nothing private in them.
  const open = (res) => res.set({ 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/javascript; charset=utf-8' });

  router.get('/', (req, res) => res.set({ 'Content-Security-Policy': FRAME_POLICY, 'Cache-Control': 'no-cache' }).type('html').send(page));
  router.get(`/${folder}/frame.js`, (req, res) => res.sendFile(FRAME, { ...keep, dotfiles: 'allow', headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/javascript; charset=utf-8' } }));
  router.use(`/${folder}`, (req, res, next) => (FILES.test(req.path) ? next() : res.status(404).type('text').send('Not found')),
    express.static(MERMAID, { ...keep, index: false, fallthrough: false, setHeaders: open }));
  return router;
}
