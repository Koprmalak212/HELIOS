// Installing HELIOS and opening it without a connection. The service worker keeps the page shell and its files,
// never a note: everything from /api goes to the server. Notes only stay on a device when somebody asks for that, and
// then the page itself keeps them: see src/client/js/device.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sayIn } from './speech.js';

/**
 * How the service worker answers a request: 'shell' tries the server and falls back to the kept page, 'asset' takes
 * the kept file, 'fresh' tries the server and falls back to the kept file, null leaves it to the browser.
 * This function also runs in the service worker, so it may use nothing from outside it.
 */
export function routeFor({ pathname, method, isNavigation, isSameOrigin }) {
  if (method !== 'GET' || !isSameOrigin) return null;
  if (/^\/(api|p|diagram)(\/|$)/.test(pathname) || pathname === '/sw.js') return null;
  if (isNavigation) return 'shell';
  if (pathname.startsWith('/img/')) return 'fresh';
  if (/^\/(assets|extra|data|icons)\//.test(pathname) || pathname === '/favicon.svg' || pathname === '/manifest.webmanifest') return 'asset';
  return null;
}

const FOLDERS = ['assets', 'data', 'icons'];
/** How long the server may take to send the page before the kept one opens, in milliseconds. */
const SHELL_PATIENCE = 5000;

/**
 * The files the shell needs, and a version that changes when any of them does. `extras` are the parts that only some
 * notes need. They are kept when they are used, or all at once on a device that keeps a galaxy.
 */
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
  const extra = path.join(dist, 'extra');
  const extras = fs.existsSync(extra) ? fs.readdirSync(extra).filter((name) => !name.endsWith('.txt')).sort().map((name) => `/extra/${name}`) : [];
  return { files: ['/', ...found.sort(), '/manifest.webmanifest'], extras, version: hash.digest('hex').slice(0, 12) };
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
  if (event.data && event.data.type === 'keep-extras') event.waitUntil(caches.open(CACHE).then(async (cache) => {
    const had = new Set((await cache.keys()).map((request) => new URL(request.url).pathname));
    await cache.addAll(EXTRAS.filter((file) => !had.has(file)));
  }).catch(() => {}));
});
const kept = (request) => caches.open(CACHE).then((cache) => cache.match(request)).then((hit) => hit || Response.error());
const page = () => caches.open(CACHE).then((cache) => cache.match('/'));
// Without an answer, or with one from a proxy that cannot reach HELIOS, the kept page opens. It says itself that it is offline.
const shell = (request) => {
  const asked = fetch(request).then(
    async (response) => ([502, 503, 504].includes(response.status) && await page()) || response,
    async () => await page() || Response.error());
  const late = new Promise((done) => { setTimeout(() => page().then((hit) => hit && done(hit)), SHELL_PATIENCE); });
  return Promise.race([asked, late]);
};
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
  if (route === 'shell') event.respondWith(shell(request));
  else if (route === 'asset') event.respondWith(caches.open(CACHE).then((cache) => cache.match(request)).then((hit) => hit || fetch(request).then((response) => keep(request, response))));
  else if (route === 'fresh') event.respondWith(fetch(request).then((response) => keep(request, response)).catch(() => kept(request)));
});
// Notifications. The message itself is empty: what it is about comes from HELIOS, with the cookie of this browser.
const ICON = '/icons/icon-192.png';
const show = (one, more) => self.registration.showNotification(one.title, { body: one.body, tag: one.tag, data: { url: one.url }, icon: ICON, ...more });
const news = async () => {
  try {
    const subscription = await self.registration.pushManager.getSubscription();
    const response = await fetch('/api/push/news', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription ? subscription.endpoint : '' }),
    });
    return response.ok ? (await response.json()).news : [];
  } catch (error) {
    return [];
  }
};
self.addEventListener('push', (event) => {
  event.waitUntil(news().then(async (found) => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Somebody who is looking at HELIOS sees the inbox light up already. A test shows all the same.
    const isWatching = windows.some((one) => one.focused && one.visibilityState === 'visible');
    const told = found.filter((one) => !isWatching || one.tag === 'helios-test').reverse();
    if (told.length) {
      await Promise.all(told.map((one) => show(one)));
      return;
    }
    if (isWatching) return;
    // A browser has to show something for each message. When it was shown already, that again, without a sound.
    const shown = await self.registration.getNotifications();
    const last = shown[shown.length - 1];
    if (last) await self.registration.showNotification(last.title, { body: last.body, tag: last.tag, data: last.data, icon: ICON, silent: true });
    else await show({ tag: 'helios-inbox', title: 'HELIOS', body: SOMETHING_NEW[(self.navigator.language || 'en').slice(0, 2)] || SOMETHING_NEW.en, url: '/inbox' });
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const open = windows.find((one) => new URL(one.url).origin === self.location.origin);
    if (!open) return self.clients.openWindow(url.href);
    // The page goes there itself, so that nothing unsaved is lost on the way.
    open.postMessage({ type: 'open', path: url.pathname + url.search });
    return open.focus();
  }));
});
`;

/** The service worker for these files. */
/** What a notification says when there is nothing more to tell, in the language of the browser. */
const SOMETHING_NEW = Object.fromEntries(['en', 'nl'].map((language) => [language, sayIn(language)('There is something new in your inbox.')]));

export const workerSource = ({ version, files, extras = [] }) => `// HELIOS ${version}: the page shell, kept for when there is no connection. Notes are never kept here.
'use strict';
const CACHE = ${JSON.stringify(`helios-${version}`)};
const FILES = ${JSON.stringify(files)};
const EXTRAS = ${JSON.stringify(extras)};
const SHELL_PATIENCE = ${SHELL_PATIENCE};
const routeFor = ${routeFor.toString()};
const SOMETHING_NEW = ${JSON.stringify(SOMETHING_NEW)};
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
  // On a phone, the installed app is in the share menu: a page that is shared opens the web clipper.
  share_target: { action: '/clip', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
