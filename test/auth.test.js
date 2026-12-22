import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CREW_COLORS } from '../src/shared/colors.js';
import { client, signUp, startApp } from './helpers.js';

const account = { email: 'Ada@Example.com', password: 'correct horse', displayName: 'Ada', timezone: 'Europe/London' };

test('register signs you in, and the password is stored only as a bcrypt hash', async (t) => {
  const { base, db } = await startApp(t);
  const ada = client(base);
  const registered = await ada.post('/api/register', account);
  assert.equal(registered.status, 201);
  const { color, ...user } = registered.body.user;
  assert.deepEqual(user, { id: db.prepare('SELECT id FROM users').pluck().get(), email: 'ada@example.com', displayName: 'Ada', picture: null, theme: 'helios', lat: null, lon: null, timezone: 'Europe/London', accountType: 'user', language: null });
  assert.ok(CREW_COLORS.includes(color));
  assert.equal((await ada.get('/api/me')).body.user.email, 'ada@example.com');

  const row = db.prepare('SELECT * FROM users').get();
  assert.match(row.password_hash, /^\$2b\$/);
  assert.ok(!JSON.stringify(row).includes(account.password));
});

test('the session cookie is httpOnly and SameSite', async (t) => {
  const { base } = await startApp(t);
  const { setCookie } = await client(base).post('/api/register', account);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
});

test('login works with any email casing and gives one message for every mismatch', async (t) => {
  const { base } = await startApp(t);
  await client(base).post('/api/register', account);
  const visitor = client(base);
  const wrongPassword = await visitor.post('/api/login', { email: account.email, password: 'wrong' });
  const unknownEmail = await visitor.post('/api/login', { email: 'nobody@example.com', password: 'wrong' });
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.deepEqual(wrongPassword.body, unknownEmail.body);
  assert.equal((await visitor.post('/api/login', { email: 'ADA@example.com', password: account.password })).status, 200);
});

test('login replaces the session id, and logout ends the old one for good', async (t) => {
  const { base } = await startApp(t);
  const ada = client(base);
  await ada.post('/api/register', account);
  const first = ada.cookie;
  await ada.post('/api/login', account);
  assert.notEqual(ada.cookie, first);

  const beforeLogout = ada.cookie;
  assert.equal((await ada.post('/api/logout')).status, 204);
  const replay = client(base);
  replay.cookie = beforeLogout;
  assert.equal((await replay.get('/api/me')).body.user, null);
  assert.equal((await replay.put('/api/settings', {})).status, 401);
});

test('repeated failed logins are blocked', async (t) => {
  const { base } = await startApp(t, { loginLimit: 3 });
  await client(base).post('/api/register', account);
  const attacker = client(base);
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await attacker.post('/api/login', { email: account.email, password: `guess ${i}` })).status, 401);
  }
  assert.equal((await attacker.post('/api/login', account)).status, 429);
});

test('bad sign-up details are rejected with a message per field', async (t) => {
  const { base } = await startApp(t);
  const visitor = client(base);
  const { status, body } = await visitor.post('/api/register', { email: 'nope', password: 'short', displayName: ' ' });
  assert.equal(status, 400);
  assert.deepEqual(Object.keys(body.fields).sort(), ['displayName', 'email', 'password']);
  assert.equal((await visitor.post('/api/register', { ...account, password: 'x'.repeat(73) })).status, 400);
  assert.equal((await visitor.post('/api/register', { ...account, email: { $ne: '' } })).status, 400);
  assert.equal((await visitor.post('/api/register', '{"email":')).status, 400);

  await visitor.post('/api/register', account);
  assert.equal((await visitor.post('/api/register', account)).status, 409);
});

test('writes from another origin are refused', async (t) => {
  const { base } = await startApp(t);
  const ada = await signUp(base, 'ada');
  const settings = { displayName: 'Changed', color: CREW_COLORS[0], timezone: 'UTC' };
  assert.equal((await ada.put('/api/settings', settings, { origin: 'http://localhost' })).status, 403);
  assert.equal((await ada.put('/api/settings', settings, { origin: 'null' })).status, 403);
  assert.equal((await ada.put('/api/settings', settings, { origin: base })).status, 200);
});

test('settings are validated', async (t) => {
  const { base } = await startApp(t);
  const ada = await signUp(base, 'ada');
  const good = { displayName: 'Ada', color: CREW_COLORS[2], lat: 51.5, lon: -0.1, timezone: 'Europe/London' };
  const { id } = (await ada.get('/api/me')).body.user;
  assert.deepEqual((await ada.put('/api/settings', good)).body.user, { id, email: 'ada@example.com', picture: null, theme: 'helios', accountType: 'user', language: null, ...good });
  for (const bad of [{ lat: 91 }, { lon: 'east' }, { lat: null }, { timezone: 'Mars/Olympus' }, { displayName: '' },
    { color: 'red;background:url(//x)' }]) {
    assert.equal((await ada.put('/api/settings', { ...good, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await ada.put('/api/settings', { ...good, lat: '', lon: '' })).body.user.lat, null);
});
