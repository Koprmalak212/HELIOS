import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { routeFor, shellFiles } from '../src/server/offline.js';
import { client, startApp } from './helpers.js';

/** A built front end in a folder of its own. */
function builtFront(t) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-dist-'));
  t.after(() => fs.rmSync(dist, { recursive: true, force: true }));
  for (const [name, text] of [
    ['index.html', '<!doctype html><title>HELIOS</title><script type="module" src="/assets/index-abc.js" nonce="%NONCE%"></script>'],
    ['assets/index-abc.js', 'console.log(1)'],
    ['assets/index-abc.css', 'body{}'],
    ['favicon.svg', '<svg/>'],
    ['data/zones.json', '{}'],
    ['icons/icon-192.png', 'png'],
    ['extra/math-abc.js', 'console.log(2)'],
    ['extra/LICENSE.txt', 'free'],
  ]) {
    fs.mkdirSync(path.dirname(path.join(dist, name)), { recursive: true });
    fs.writeFileSync(path.join(dist, name), text);
  }
  return dist;
}

test('the service worker keeps only the shell and its files, never what comes from the API', () => {
  const here = (pathname, more = {}) => routeFor({ pathname, method: 'GET', isNavigation: false, isSameOrigin: true, ...more });
  assert.equal(here('/g/1/star/2', { isNavigation: true }), 'shell');
  assert.equal(here('/', { isNavigation: true }), 'shell');
  assert.equal(here('/assets/index-abc.js'), 'asset');
  assert.equal(here('/favicon.svg'), 'asset');
  assert.equal(here('/data/zones.json'), 'asset');
  assert.equal(here('/icons/icon-192.png'), 'asset');
  assert.equal(here('/img/sun-small.webp'), 'fresh');
  for (const pathname of ['/api/me', '/api/galaxies/1/stars/2', '/api/galaxies/1/export']) {
    assert.equal(here(pathname), null, pathname);
    assert.equal(here(pathname, { isNavigation: true }), null, pathname);
  }
  // Read-only links are for people without the app, and their pages can change at any time.
  assert.equal(here('/p/token', { isNavigation: true }), null);
  assert.equal(here('/sw.js'), null);
  assert.equal(here('/assets/index-abc.js', { method: 'POST' }), null);
  assert.equal(here('/assets/index-abc.js', { isSameOrigin: false }), null);
});

test('the files of the shell, with a version that changes with them', (t) => {
  const dist = builtFront(t);
  const first = shellFiles(dist);
  assert.deepEqual(first.files, ['/', '/assets/index-abc.css', '/assets/index-abc.js', '/data/zones.json', '/favicon.svg', '/icons/icon-192.png', '/manifest.webmanifest']);
  // Parts that only some notes need are not kept before they are used.
  assert.deepEqual(first.extras, ['/extra/math-abc.js']);
  assert.match(first.version, /^[0-9a-f]{12}$/);
  assert.equal(shellFiles(dist).version, first.version);
  fs.renameSync(path.join(dist, 'assets/index-abc.js'), path.join(dist, 'assets/index-def.js'));
  assert.notEqual(shellFiles(dist).version, first.version);
});

test('the app can be installed: a manifest and a service worker, both from this site', async (t) => {
  const dist = builtFront(t);
  const { base } = await startApp(t, { dist });
  const visitor = client(base);

  const worker = await visitor.get('/sw.js');
  assert.equal(worker.status, 200);
  assert.match(worker.headers.get('content-type'), /javascript/);
  assert.equal(worker.headers.get('cache-control'), 'no-cache');
  assert.match(worker.body, /"\/assets\/index-abc\.js"/);
  assert.match(worker.body, /skip-waiting/);
  // It is a script the browser can run, with the rules above in it.
  assert.doesNotThrow(() => new Function(worker.body));
  const rules = new Function(`${/const routeFor = [\s\S]*?\n};\n/.exec(worker.body)[0]} return routeFor;`)();
  assert.equal(rules({ pathname: '/api/me', method: 'GET', isNavigation: true, isSameOrigin: true }), null);
  assert.equal(rules({ pathname: '/g/1', method: 'GET', isNavigation: true, isSameOrigin: true }), 'shell');

  const manifest = await visitor.get('/manifest.webmanifest');
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get('content-type'), /application\/manifest\+json/);
  const app = manifest.body;
  assert.equal(app.name, 'HELIOS');
  assert.equal(app.start_url, '/');
  assert.equal(app.display, 'standalone');
  assert.ok(app.icons.some((one) => one.sizes === '192x192'));
  assert.ok(app.icons.some((one) => one.sizes === '512x512' && one.purpose === 'maskable'));
});

/** The service worker as a browser runs it, with a cache and a network of its own. */
function runWorker(source, network) {
  const listeners = {};
  const held = new Map();
  const address = (request) => (typeof request === 'string' ? request : new URL(request.url).pathname);
  const cache = {
    match: async (request) => held.get(address(request)),
    put: async (request, response) => held.set(address(request), response),
    addAll: async (files) => files.forEach((file) => held.set(file, `kept ${file}`)),
    keys: async () => [...held.keys()].map((file) => ({ url: `https://helios.test${file}` })),
  };
  const self = { addEventListener: (type, listener) => { listeners[type] = listener; }, location: { origin: 'https://helios.test' }, skipWaiting() {}, clients: { claim() {} } };
  new Function('self', 'caches', 'fetch', 'setTimeout', source)(self, { open: async () => cache, keys: async () => [] }, network, (work) => setTimeout(work, 20));
  return {
    held,
    tell: (type, more) => new Promise((done) => { listeners[type]({ ...more, waitUntil: (work) => work.then(done) }); }),
    load: (pathname) => new Promise((done) => { listeners.fetch({ request: { url: `https://helios.test${pathname}`, method: 'GET', mode: 'navigate' }, respondWith: (answer) => answer.then(done) }); }),
  };
}

test('a page opens from what is kept when the server is gone, hangs, or only its proxy answers', async (t) => {
  const { base } = await startApp(t, { dist: builtFront(t) });
  const source = (await client(base).get('/sw.js')).body;
  let network = async () => ({ status: 200, from: 'server' });
  const worker = runWorker(source, (request) => network(request));
  // Before anything is kept, the browser gets what there is.
  network = async () => ({ status: 502 });
  assert.equal((await worker.load('/g/1')).status, 502);
  await worker.tell('install');
  assert.ok(!worker.held.has('/extra/math-abc.js'));
  await worker.tell('message', { data: { type: 'keep-extras' } });
  assert.ok(worker.held.has('/extra/math-abc.js'));

  network = async () => ({ status: 200, from: 'server' });
  assert.equal((await worker.load('/g/1')).from, 'server');
  for (const broken of [async () => { throw new TypeError('Failed to fetch'); }, async () => ({ status: 503 }), () => new Promise(() => {})]) {
    network = broken;
    assert.equal(await worker.load('/g/1/star/2'), 'kept /');
  }
  // A page that says no is still the answer of HELIOS.
  network = async () => ({ status: 404 });
  assert.equal((await worker.load('/nowhere')).status, 404);
});

test('after a new build, the page asks for the new files without a restart', async (t) => {
  const dist = builtFront(t);
  const { base } = await startApp(t, { dist });
  const visitor = client(base);
  assert.match((await visitor.get('/g/1')).body, /index-abc\.js/);
  const file = path.join(dist, 'index.html');
  fs.writeFileSync(file, '<!doctype html><title>HELIOS</title><script type="module" src="/assets/index-def.js" nonce="%NONCE%"></script>');
  // A build that is quicker than the clock of the file system still counts.
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  const page = (await visitor.get('/')).body;
  assert.match(page, /index-def\.js/);
  assert.doesNotMatch(page, /%NONCE%/);
});
