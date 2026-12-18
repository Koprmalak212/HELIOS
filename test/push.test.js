import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { openDb } from '../src/server/db.js';
import { workerSource } from '../src/server/offline.js';
import { checkEndpoint, DEFAULT_SUBJECT, pushKeys, vapidHeader } from '../src/server/push.js';
import { client, crewed } from './helpers.js';

/** A push service on this computer: it keeps what it gets, and answers what it is told to. */
async function pushService(t) {
  const got = [];
  let status = 201;
  let waiting = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      got.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(status).end();
      waiting.forEach((done) => done());
      waiting = [];
    });
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    got,
    endpoint: (name) => `${base}/push/${name}`,
    answer: (code) => { status = code; },
    /** Resolves once `count` messages came in. */
    until: (count) => (got.length >= count ? Promise.resolve() : new Promise((done) => {
      const check = () => (got.length >= count ? done() : waiting.push(check));
      waiting.push(check);
    })),
  };
}

const quiet = () => new Promise((done) => { setTimeout(done, 150); });

async function started(t) {
  const service = await pushService(t);
  const crew = await crewed(t, { push: { allowLocal: true } });
  const ownerId = crew.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const [titan] = crew.tree.addAll(crew.galaxy, ownerId, [{ path: [], title: 'Titan', body: 'Methane lakes.' }]);
  return { ...crew, service, on: `${crew.at}/stars/${titan}/comments`, titan };
}

test('the token for a push service is signed with the key that browsers subscribe with', () => {
  const db = openDb(':memory:');
  const keys = pushKeys(db);
  assert.equal(pushKeys(db).publicKey, keys.publicKey, 'made once, and kept');
  const raw = Buffer.from(keys.publicKey, 'base64url');
  assert.equal(raw.length, 65);
  assert.equal(raw[0], 4);

  const at = Date.now();
  const header = vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, DEFAULT_SUBJECT, at);
  const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(key, keys.publicKey);
  const [head, claims, signature] = token.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const said = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.equal(said.aud, 'https://fcm.googleapis.com');
  assert.ok(said.exp > at / 1000 && said.exp <= at / 1000 + 24 * 60 * 60, 'push services take at most a day');
  assert.match(said.sub, /^https:\/\//);
  assert.ok(!said.sub.includes('@'), 'no email address goes to the push services');
  const publicKey = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: base64(raw.subarray(1, 33)), y: base64(raw.subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  db.close();
});

const base64 = (bytes) => Buffer.from(bytes).toString('base64url');

test('only an address of a push service on the internet is taken', () => {
  assert.equal(checkEndpoint('https://fcm.googleapis.com/fcm/send/abc'), 'https://fcm.googleapis.com/fcm/send/abc');
  for (const wrong of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://10.0.0.8/x', 'https://[::1]/x',
    'https://router/x', 'https://user:pw@push.example.com/x', 'ftp://push.example.com/x', `https://push.example.com/${'a'.repeat(1000)}`, '', 42]) {
    assert.throws(() => checkEndpoint(wrong), { status: 400 }, String(wrong));
  }
  assert.equal(checkEndpoint('http://127.0.0.1:9000/x', { allowLocal: true }), 'http://127.0.0.1:9000/x');
});

test('a mention and an answer send an empty message, and HELIOS itself says what it is about', async (t) => {
  const { owner, editor, viewer, base, service, on } = await started(t);
  assert.equal((await viewer.get('/api/push')).body.endpoints.length, 0);
  const key = (await viewer.get('/api/push')).body.key;
  assert.equal(Buffer.from(key, 'base64url').length, 65);
  // An old mention is not news when notifications are turned on.
  await editor.post(on, { body: '@viewer, before.' });
  assert.equal((await viewer.post('/api/push', { endpoint: service.endpoint('viewer') })).status, 201);
  assert.deepEqual((await viewer.get('/api/push')).body.endpoints, [service.endpoint('viewer')]);
  assert.deepEqual((await viewer.post('/api/push/news', { endpoint: service.endpoint('viewer') })).body.news, []);
  await editor.post('/api/push', { endpoint: service.endpoint('editor') });

  const thread = (await editor.post(on, { body: '@viewer, look at the lakes.' })).body.comment.id;
  await service.until(1);
  await quiet();
  assert.equal(service.got.length, 1, 'only who is mentioned, not who wrote');
  const [sent] = service.got;
  assert.equal(sent.path, '/push/viewer');
  assert.equal(sent.body.length, 0, 'nothing about the note passes through the push service');
  assert.equal(sent.headers.ttl, String(24 * 60 * 60));
  assert.match(sent.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
  const claims = JSON.parse(Buffer.from(sent.headers.authorization.split('.')[1], 'base64url'));
  assert.equal(claims.aud, new URL(service.endpoint('viewer')).origin, 'for that push service only');

  const { news } = (await viewer.post('/api/push/news', { endpoint: service.endpoint('viewer') })).body;
  assert.equal(news.length, 1);
  assert.equal(news[0].title, 'editor mentioned you in “Titan”');
  assert.equal(news[0].body, 'Secret galaxy: @viewer, look at the lakes.');
  assert.match(news[0].url, new RegExp(`^/g/\\d+/star/\\d+\\?comment=${thread}$`));
  assert.deepEqual((await viewer.post('/api/push/news', { endpoint: service.endpoint('viewer') })).body.news, [], 'each is shown once');
  assert.deepEqual((await editor.post('/api/push/news', { endpoint: service.endpoint('viewer') })).body.news, [], 'only to its own browser');

  await owner.post(on, { body: 'Seen.', parentId: thread });
  await service.until(2);
  assert.equal(service.got[1].path, '/push/editor', 'an answer tells who started the thread');
  assert.equal((await editor.post('/api/push/news', { endpoint: service.endpoint('editor') })).body.news[0].title, 'owner answered your comment in “Titan”');

  // What was read on another device is not news any more.
  await editor.post(on, { body: '@viewer again' });
  await service.until(3);
  await viewer.post('/api/inbox/read', { all: true });
  assert.deepEqual((await viewer.post('/api/push/news', { endpoint: service.endpoint('viewer') })).body.news, []);

  assert.equal((await client(base).post('/api/push/news', { endpoint: service.endpoint('viewer') })).status, 401);
});

test('a test, turning off, and a push service that says a browser is gone', async (t) => {
  const { editor, viewer, db, service, on } = await started(t);
  assert.equal((await viewer.post('/api/push/test')).status, 409);
  await viewer.post('/api/push', { endpoint: service.endpoint('viewer') });
  assert.equal((await viewer.post('/api/push/test')).status, 202);
  await service.until(1);
  const [test] = (await viewer.post('/api/push/news', { endpoint: service.endpoint('viewer') })).body.news;
  assert.equal(test.tag, 'helios-test');

  service.answer(500);
  await editor.post(on, { body: '@viewer one' });
  await service.until(2);
  await quiet();
  const count = () => db.prepare('SELECT count(*) FROM push_subscriptions').pluck().get();
  assert.equal(count(), 1, 'a push service that fails is tried again next time');
  service.answer(410);
  await editor.post(on, { body: '@viewer two' });
  await service.until(3);
  await quiet();
  assert.equal(count(), 0, 'one that says it is gone is not');

  service.answer(201);
  await viewer.post('/api/push', { endpoint: service.endpoint('viewer') });
  assert.equal((await viewer.del('/api/push')).status, 204);
  assert.deepEqual((await viewer.get('/api/push')).body.endpoints, []);
  await editor.post(on, { body: '@viewer three' });
  await quiet();
  assert.equal(service.got.length, 3);
});

test('signing out, locking the account and deleting it end the notifications', async (t) => {
  const app = await started(t);
  const { editor, viewer, owner, db, service, on, at } = app;
  const mention = async (name) => {
    const before = service.got.length;
    await editor.post(on, { body: `@${name} hello` });
    await quiet();
    return service.got.length - before;
  };
  await viewer.post('/api/push', { endpoint: service.endpoint('viewer') });
  await owner.post('/api/push', { endpoint: service.endpoint('owner') });
  assert.equal(await mention('viewer'), 1);

  db.prepare("UPDATE users SET locked_at = '2026-01-01' WHERE email = 'viewer@example.com'").run();
  assert.equal(await mention('viewer'), 0, 'a locked account hears nothing');
  db.prepare("UPDATE users SET locked_at = NULL WHERE email = 'viewer@example.com'").run();
  assert.equal(await mention('viewer'), 1);

  assert.equal((await viewer.post('/api/logout')).status, 204);
  assert.equal(await mention('viewer'), 0, 'nor a browser that signed out');
  assert.equal(db.prepare("SELECT count(*) FROM push_subscriptions WHERE endpoint LIKE '%/viewer'").pluck().get(), 0);

  // A session that ends some other way, such as a new password elsewhere, stops it too, and the hourly tidying removes it.
  db.prepare("DELETE FROM sessions WHERE json_extract(data, '$.userId') = (SELECT id FROM users WHERE email = 'owner@example.com')").run();
  assert.equal(await mention('Owner'), 0);
  assert.equal(app.push.tidy(), 1);

  // Who left a galaxy is not told what is in it any more.
  const ownerAgain = client(app.base);
  await ownerAgain.post('/api/login', { email: 'owner@example.com', password: 'correct horse' });
  const viewerAgain = client(app.base);
  await viewerAgain.post('/api/login', { email: 'viewer@example.com', password: 'correct horse' });
  await viewerAgain.post('/api/push', { endpoint: service.endpoint('viewer') });
  assert.equal(await mention('viewer'), 1);
  const viewerId = db.prepare("SELECT id FROM users WHERE email = 'viewer@example.com'").pluck().get();
  assert.equal((await ownerAgain.del(`${at}/crew/${viewerId}`)).status, 204);
  assert.deepEqual((await viewerAgain.post('/api/push/news', { endpoint: service.endpoint('viewer') })).body.news, []);

  // A new password keeps this browser signed in, with a new session, and its notifications.
  assert.equal((await viewerAgain.put('/api/account/password', { current: 'correct horse', password: 'battery staple' })).status, 204);
  db.prepare("INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, 'viewer', '2026-01-01')").run(app.galaxy, viewerId);
  assert.equal(await mention('viewer'), 1, 'still on after a new password');

  db.prepare("DELETE FROM users WHERE email = 'viewer@example.com'").run();
  assert.equal(db.prepare('SELECT count(*) FROM push_subscriptions').pluck().get(), 0, 'gone with the account');
});

test('an address on this computer, and a token for scripts, are refused', async (t) => {
  const { viewer, editor, galaxy, base, db } = await crewed(t);
  assert.equal((await viewer.post('/api/push', { endpoint: 'http://127.0.0.1:9/push' })).status, 400);
  assert.equal((await viewer.post('/api/push', { endpoint: 'https://192.168.1.5/push' })).status, 400);
  assert.equal((await viewer.post('/api/push', {})).status, 400);
  const made = await editor.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'read', expiresInDays: 90, password: 'correct horse' });
  assert.equal(made.status, 201);
  const bearer = { authorization: `Bearer ${made.body.secret}` };
  assert.equal((await client(base).get('/api/push', bearer)).status, 403);
  assert.equal((await client(base).post('/api/push', { endpoint: 'https://push.example.com/script' }, bearer)).status, 403);
  assert.equal(db.prepare('SELECT count(*) FROM push_subscriptions').pluck().get(), 0);
  for (let i = 0; i < 12; i += 1) await viewer.post('/api/push', { endpoint: `https://push.example.com/${i}` });
  assert.equal(db.prepare('SELECT count(*) FROM push_subscriptions').pluck().get(), 10, 'at most ten browsers each');
});

test('the service worker shows what HELIOS says, and goes there on a click', async () => {
  const source = workerSource({ version: 'test', files: [] });
  const listeners = {};
  const shown = [];
  let watching = false;
  let news = [{ tag: 'helios-7', title: 'editor mentioned you in “Titan”', body: 'Secret galaxy: hello', url: '/g/1/star/2?comment=7' }];
  const asked = [];
  const posted = [];
  const page = { url: 'https://helios.test/g/1', get focused() { return watching; }, visibilityState: 'visible', postMessage: (message) => posted.push(message), focus: async () => page };
  const self = {
    addEventListener: (type, listener) => { listeners[type] = listener; },
    location: { origin: 'https://helios.test' },
    registration: {
      pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.com/a' }) },
      showNotification: async (title, options) => { shown.push({ title, ...options }); },
      getNotifications: async () => shown.map((one) => ({ ...one })),
    },
    clients: { matchAll: async () => [page], openWindow: async (url) => posted.push({ opened: url }), claim() {} },
  };
  const network = async (url, options) => {
    asked.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ news }) };
  };
  new Function('self', 'caches', 'fetch', 'setTimeout', source)(self, {}, network, setTimeout);
  const push = () => new Promise((done) => { listeners.push({ waitUntil: (work) => work.then(done) }); });

  await push();
  assert.deepEqual(asked[0], { url: '/api/push/news', body: { endpoint: 'https://push.example.com/a' } });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, 'editor mentioned you in “Titan”');
  assert.equal(shown[0].tag, 'helios-7');

  // Nothing new: what was shown is shown again, quietly, as browsers want something for each message.
  news = [];
  await push();
  assert.equal(shown.length, 2);
  assert.equal(shown[1].tag, 'helios-7');
  assert.equal(shown[1].silent, true);

  // Somebody looking at HELIOS sees the inbox already, apart from a test.
  watching = true;
  news = [{ tag: 'helios-8', title: 'x', body: 'y', url: '/inbox' }];
  await push();
  assert.equal(shown.length, 2);
  news = [{ tag: 'helios-test', title: 'Notifications work', body: 'y', url: '/settings' }];
  await push();
  assert.equal(shown.length, 3);

  let closed = false;
  await new Promise((done) => {
    listeners.notificationclick({ notification: { data: { url: '/g/1/star/2?comment=7' }, close: () => { closed = true; } }, waitUntil: (work) => work.then(done) });
  });
  assert.ok(closed);
  assert.deepEqual(posted, [{ type: 'open', path: '/g/1/star/2?comment=7' }]);
});
