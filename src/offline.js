// Installing HELIOS and opening it without a connection. The service worker keeps the page shell and its files,
// never a note: everything from /api goes to the server, so nothing anybody wrote stays on the device.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * How the service worker answers a request: 'shell' tries the server and falls back to the kept page, 'asset' takes
 * the kept file, 'fresh' tries the server and falls back to the kept file, null leaves it to the browser.
 * This function also runs in the service worker, so it may use nothing from outside it.
 */
export function routeFor({ pathname, method, isNavigation, isSameOrigin }) {
  if (method !== 'GET' || !isSameOrigin) return null;
  if (/^\/(api|p)(\/|$)/.test(pathname) || pathname === '/sw.js') return null;
  if (isNavigation) return 'shell';
  if (pathname.startsWith('/img/')) return 'fresh';
  if (/^\/(assets|data|icons)\//.test(pathname) || pathname === '/favicon.svg' || pathname === '/manifest.webmanifest') return 'asset';
  return null;
}

const FOLDERS = ['assets', 'data', 'icons'];

/** The files the shell needs, and a version that changes when any of them does. */
export function shellFiles(dist) {
  const found = [];
  const hash = crypto.createHash('sha256');
  const add = (address, file) => {
    const { size, mtimeMs } = fs.statSync(file);
    found.push(address);
    hash.update(`${address} ${size} ${mtimeMs}\n`);
  };
  for (const folder of FOLDERS) {
    const dir = path.join(dist, folder);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (fs.statSync(file).isFile() && !name.endsWith('.txt')) add(`/${folder}/${name}`, file);
    }
  }
  if (fs.existsSync(path.join(dist, 'favicon.svg'))) add('/favicon.svg', path.join(dist, 'favicon.svg'));
  const page = path.join(dist, 'index.html');
  if (fs.existsSync(page)) hash.update(fs.readFileSync(page));
  return { files: ['/', ...found.sort(), '/manifest.webmanifest'], version: hash.digest('hex').slice(0, 12) };
}

const WORKER = `
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});
// A new version waits until no page uses the old one, or until a page asks it to go ahead.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith('helios-') && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});
const kept = (request) => caches.open(CACHE).then((cache) => cache.match(request)).then((hit) => hit || Response.error());
const keep = (request, response) => {
  if (response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
};
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const route = routeFor({ pathname: url.pathname, method: request.method, isNavigation: request.mode === 'navigate', isSameOrigin: url.origin === self.location.origin });
  if (route === 'shell') event.respondWith(fetch(request).catch(() => kept('/')));
  else if (route === 'asset') event.respondWith(caches.open(CACHE).then((cache) => cache.match(request)).then((hit) => hit || fetch(request).then((response) => keep(request, response))));
  else if (route === 'fresh') event.respondWith(fetch(request).then((response) => keep(request, response)).catch(() => kept(request)));
});
`;

/** The service worker for these files. */
export const workerSource = ({ version, files }) => `// HELIOS ${version}: the page shell, kept for when there is no connection. Notes are never kept here.
'use strict';
const CACHE = ${JSON.stringify(`helios-${version}`)};
const FILES = ${JSON.stringify(files)};
const routeFor = ${routeFor.toString()};
${WORKER}`;

/** What a browser needs to install HELIOS as an app. */
export const manifest = {
  name: 'HELIOS',
  short_name: 'HELIOS',
  description: 'Markdown notes as stars, written together and linked into constellations.',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#03050c',
  theme_color: '#03050c',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
