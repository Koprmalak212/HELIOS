import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeResetLink } from '../src/server/accounts.js';
import { client, crewed, signUp, startApp } from './helpers.js';
import { connect } from './live-client.js';

const PASSWORD = 'correct horse';

async function signInAgain(base, name) {
  const other = client(base);
  assert.equal((await other.post('/api/login', { email: `${name}@example.com`, password: PASSWORD })).status, 200);
  return other;
}

test('changing the password needs the current one and signs out everywhere else', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const elsewhere = await signInAgain(base, 'alice');

  const wrong = await alice.put('/api/account/password', { current: 'not it', password: 'battery staple' });
  assert.equal(wrong.status, 400);
  assert.ok(wrong.body.fields.current);

  assert.equal((await alice.put('/api/account/password', { current: PASSWORD, password: 'battery staple' })).status, 204);
  assert.equal((await alice.get('/api/galaxies')).status, 200);
  assert.equal((await elsewhere.get('/api/galaxies')).status, 401);
  assert.equal((await client(base).post('/api/login', { email: 'alice@example.com', password: PASSWORD })).status, 401);
  assert.equal((await client(base).post('/api/login', { email: 'alice@example.com', password: 'battery staple' })).status, 200);
});

test('a new password follows the same rules as when signing up', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const short = await alice.put('/api/account/password', { current: PASSWORD, password: 'short' });
  assert.equal(short.status, 400);
  assert.ok(short.body.fields.password);
});

test('changing the email needs the password, and a taken email is refused', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  await signUp(base, 'bob');

  assert.equal((await alice.put('/api/account/email', { email: 'new@example.com', password: 'not it' })).status, 400);
  const taken = await alice.put('/api/account/email', { email: 'BOB@example.com', password: PASSWORD });
  assert.equal(taken.status, 409);
  assert.ok(taken.body.fields.email);
  assert.equal((await alice.put('/api/account/email', { email: 'not an address', password: PASSWORD })).status, 400);

  const changed = await alice.put('/api/account/email', { email: 'New@Example.com', password: PASSWORD });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.user.email, 'new@example.com');
  assert.equal((await client(base).post('/api/login', { email: 'new@example.com', password: PASSWORD })).status, 200);
});

test('deleting an account needs the password and takes the person out of every crew', async (t) => {
  const { base, owner, editor, galaxy, at } = await crewed(t);
  const tab = await connect(base, editor, galaxy);

  assert.equal((await editor.post('/api/account/delete', { password: 'not it' })).status, 400);
  assert.equal((await editor.post('/api/account/delete', { password: PASSWORD })).status, 204);

  assert.equal((await editor.get('/api/galaxies')).status, 401);
  assert.equal((await client(base).post('/api/login', { email: 'editor@example.com', password: PASSWORD })).status, 401);
  const crew = (await owner.get(`${at}/crew`)).body.crew.map((member) => member.name);
  assert.deepEqual(crew.sort(), ['owner', 'viewer']);
  await tab.closed();
});

test('the only owner of a galaxy with crew cannot delete the account', async (t) => {
  const { owner, at } = await crewed(t);
  const refused = await owner.post('/api/account/delete', { password: PASSWORD });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Secret galaxy/);
  assert.equal((await owner.get(at)).status, 200);
});

test('a galaxy with nobody else in it goes with the account', async (t) => {
  const { db, outsider, elsewhere } = await crewed(t);
  assert.equal((await outsider.post('/api/account/delete', { password: PASSWORD })).status, 204);
  assert.equal(db.prepare('SELECT count(*) FROM galaxies WHERE id = ?').pluck().get(elsewhere), 0);
});

test('the history still names somebody whose account is gone', async (t) => {
  const { db, owner, editor, at, tree, galaxy } = await crewed(t);
  const editorId = db.prepare("SELECT id FROM users WHERE email = 'editor@example.com'").pluck().get();
  const [star] = tree.addAll(galaxy, editorId, [{ path: [], title: 'Titan', body: 'Haze.' }]);
  db.prepare(`INSERT INTO star_versions (star_id, title, body, reason, edited_by, saved_at)
    VALUES (?, 'Titan', 'Haze.', 'manual', ?, ?)`).run(star, JSON.stringify([editorId]), new Date().toISOString());

  assert.equal((await editor.post('/api/account/delete', { password: PASSWORD })).status, 204);
  const { versions } = (await owner.get(`${at}/stars/${star}/versions`)).body;
  assert.deepEqual(versions[0].people, ['Former member']);
});

test('a reset link from the server sets a new password, once', async (t) => {
  const { base, db } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const { token } = makeResetLink({ db, email: 'ALICE@example.com' });

  const shown = await client(base).get(`/api/reset/${token}`);
  assert.equal(shown.status, 200);
  assert.equal(shown.body.email, 'alice@example.com');

  const stranger = client(base);
  assert.equal((await stranger.post(`/api/reset/${token}`, { password: 'short' })).status, 400);
  const reset = await stranger.post(`/api/reset/${token}`, { password: 'battery staple' });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.user.email, 'alice@example.com');
  assert.equal((await stranger.get('/api/galaxies')).status, 200, 'signed in afterwards');

  assert.equal((await alice.get('/api/galaxies')).status, 401, 'the old session is gone');
  assert.equal((await client(base).post(`/api/reset/${token}`, { password: 'another one' })).status, 404);
  assert.equal((await client(base).get(`/api/reset/${token}`)).status, 404);
  assert.equal((await client(base).post('/api/login', { email: 'alice@example.com', password: 'battery staple' })).status, 200);
});

test('a reset link works for an hour', async (t) => {
  const clock = { at: Date.parse('2026-12-11T12:00:00Z') };
  const now = () => new Date(clock.at);
  const { base, db } = await startApp(t, { now });
  await signUp(base, 'alice');
  const { token } = makeResetLink({ db, email: 'alice@example.com', now: now() });
  clock.at += 61 * 60_000;
  assert.equal((await client(base).get(`/api/reset/${token}`)).status, 404);
  assert.equal((await client(base).post(`/api/reset/${token}`, { password: 'battery staple' })).status, 404);
});

test('the reset command refuses an email without an account, and a new link replaces the old one', async (t) => {
  const { base, db } = await startApp(t);
  await signUp(base, 'alice');
  assert.throws(() => makeResetLink({ db, email: 'nobody@example.com' }), /No account/);
  const first = makeResetLink({ db, email: 'alice@example.com' });
  const second = makeResetLink({ db, email: 'alice@example.com' });
  assert.equal((await client(base).get(`/api/reset/${first.token}`)).status, 404);
  assert.equal((await client(base).get(`/api/reset/${second.token}`)).status, 200);
  assert.equal((await client(base).get('/api/reset/garbage!')).status, 404);
});

test('a new password also gives this browser a new session, so a copied cookie stops working', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const copied = client(base);
  copied.cookie = alice.cookie;
  const changed = await alice.put('/api/account/password', { current: PASSWORD, password: 'battery staple' });
  assert.equal(changed.status, 204);
  assert.ok(changed.setCookie, 'a new cookie');
  assert.equal((await alice.get('/api/galaxies')).status, 200);
  assert.equal((await copied.get('/api/galaxies')).status, 401);
});

test('a reset link stops working once the password or email address is changed', async (t) => {
  const { base, db } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const { token } = makeResetLink({ db, email: 'alice@example.com' });
  await alice.put('/api/account/password', { current: PASSWORD, password: 'battery staple' });
  assert.equal((await client(base).get(`/api/reset/${token}`)).status, 404);
  const again = makeResetLink({ db, email: 'alice@example.com' }).token;
  await alice.put('/api/account/email', { email: 'new@example.com', password: 'battery staple' });
  assert.equal((await client(base).get(`/api/reset/${again}`)).status, 404);
});

test('deleting an account while its last typing is still being saved keeps the text and the server', async (t) => {
  const { base, editor, owner, galaxy, at, db } = await crewed(t);
  const star = (await editor.post(`${at}/stars`, { title: 'Shared', sectorId: null })).body.id;
  const watching = await connect(base, owner, galaxy);
  await watching.open(star);
  const tab = await connect(base, editor, galaxy);
  const { text } = await tab.open(star);
  text.insert(0, 'Last words');
  // It has arrived, but the server waits a moment before it saves.
  await new Promise((done) => { setTimeout(done, 30); });
  assert.equal((await editor.post('/api/account/delete', { password: PASSWORD })).status, 204);
  // Longer than the server waits before it saves.
  await new Promise((done) => { setTimeout(done, 1200); });
  assert.equal(db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(star), 'Last words');
  assert.equal((await owner.get(at)).status, 200);
});

test('deleting an account with an open galaxy of its own finishes, and ends the session', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const galaxy = (await alice.post('/api/galaxies', { name: 'Mine' })).body.galaxy.id;
  const star = (await alice.post(`/api/galaxies/${galaxy}/stars`, { title: 'Draft', sectorId: null })).body.id;
  const tab = await connect(base, alice, galaxy);
  const { text } = await tab.open(star);
  text.insert(0, 'Unsaved');
  // It has arrived, but the server waits a moment before it saves.
  await new Promise((done) => { setTimeout(done, 30); });
  const copied = client(base);
  copied.cookie = alice.cookie;
  assert.equal((await alice.post('/api/account/delete', { password: PASSWORD })).status, 204);
  assert.equal((await copied.get('/api/me')).body.user, null);
});
