import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeResetLink, setAccountType } from '../src/server/accounts.js';
import { SUPER_ADMIN, seed } from '../scripts/seed.js';
import { client, signUp, startApp } from './helpers.js';
import { connect } from './live-client.js';

const PASSWORD = 'correct horse';

/** A super admin, an admin and two users, each signed in. */
async function people(t) {
  const app = await startApp(t);
  const { base, db } = app;
  const [boss, admin, alice, bob] = await Promise.all(['boss', 'admin', 'alice', 'bob'].map((name) => signUp(base, name)));
  setAccountType({ db, email: 'boss@example.com', type: 'superadmin' });
  setAccountType({ db, email: 'admin@example.com', type: 'admin' });
  const idOf = (name) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);
  return { ...app, boss, admin, alice, bob, idOf };
}

const signIn = (base, name) => client(base).post('/api/login', { email: `${name}@example.com`, password: PASSWORD });

test('the account type comes with the user, and only admins open the admin page', async (t) => {
  const { boss, admin, alice } = await people(t);
  assert.equal((await boss.get('/api/me')).body.user.accountType, 'superadmin');
  assert.equal((await admin.get('/api/me')).body.user.accountType, 'admin');
  assert.equal((await alice.get('/api/me')).body.user.accountType, 'user');

  assert.equal((await alice.get('/api/admin/accounts')).status, 403);
  const { accounts } = (await admin.get('/api/admin/accounts')).body;
  // Super admins first, then admins, then everybody else.
  assert.deepEqual(accounts.map((one) => [one.name, one.accountType]), [['boss', 'superadmin'], ['admin', 'admin'], ['alice', 'user'], ['bob', 'user']]);
  assert.ok(accounts.every((one) => !('password_hash' in one) && !('passwordHash' in one)));
  // An admin governs users only, and never themselves.
  assert.deepEqual(accounts.map((one) => one.mayGovern), [false, false, true, true]);
  assert.ok(accounts.every((one) => !one.mayChooseType));
  assert.ok(accounts.find((one) => one.name === 'admin').isYou);

  const asBoss = (await boss.get('/api/admin/accounts')).body.accounts;
  assert.deepEqual(asBoss.map((one) => one.mayGovern), [false, true, true, true]);
  assert.deepEqual(asBoss.map((one) => one.mayChooseType), [false, true, true, true]);
});

test('a super admin chooses who is admin, and nobody else can', async (t) => {
  const { base, boss, admin, alice, idOf } = await people(t);
  const at = (name) => `/api/admin/accounts/${idOf(name)}/type`;

  assert.equal((await admin.put(at('alice'), { accountType: 'admin' })).status, 403);
  assert.equal((await alice.put(at('alice'), { accountType: 'admin' })).status, 403);
  assert.equal((await boss.put(at('alice'), { accountType: 'superadmin' })).status, 400);

  const made = await boss.put(at('alice'), { accountType: 'admin' });
  assert.equal(made.status, 200);
  assert.equal(made.body.account.accountType, 'admin');
  assert.equal((await alice.get('/api/admin/accounts')).status, 200);
  // The new admin cannot do anything to the admin who was there before, nor to the super admin.
  assert.equal((await alice.post(`/api/admin/accounts/${idOf('admin')}/sign-out`)).status, 403);
  assert.equal((await alice.put(`/api/admin/accounts/${idOf('boss')}/lock`, { isLocked: true })).status, 403);

  assert.equal((await boss.put(at('admin'), { accountType: 'user' })).body.account.accountType, 'user');
  assert.equal((await admin.get('/api/admin/accounts')).status, 403);
  // Nobody changes a super admin here, not even the super admin themselves.
  assert.equal((await boss.put(at('boss'), { accountType: 'user' })).status, 403);
  assert.equal((await boss.put('/api/admin/accounts/9999/type', { accountType: 'admin' })).status, 404);
  assert.equal((await signIn(base, 'boss')).body.user.accountType, 'superadmin');
});

test('locking an account signs it out everywhere, and keeps it out until it is unlocked', async (t) => {
  const { base, db, admin, alice, bob, idOf } = await people(t);
  const galaxy = (await alice.post('/api/galaxies', { name: 'Mine' })).body.galaxy.id;
  const tab = await connect(base, alice, galaxy);
  const token = (await alice.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'read', expiresInDays: 30, password: PASSWORD })).body.secret;
  const withToken = (path) => fetch(`${base}/api/galaxies/${galaxy}${path}`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await withToken('/')).status, 200);
  const link = makeResetLink({ db, email: 'alice@example.com' });

  const locked = await admin.put(`/api/admin/accounts/${idOf('alice')}/lock`, { isLocked: true });
  assert.equal(locked.status, 200);
  assert.ok(locked.body.account.lockedAt);
  assert.equal(locked.body.account.sessions, 0);
  await tab.closed();
  assert.equal((await alice.get('/api/galaxies')).status, 401);
  assert.equal((await alice.get('/api/me')).body.user, null);
  assert.equal((await withToken('/')).status, 403);

  // Only the right password learns that the account is locked.
  assert.equal((await client(base).post('/api/login', { email: 'alice@example.com', password: 'not it' })).status, 401);
  const refused = await signIn(base, 'alice');
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /locked/);
  assert.equal((await client(base).post(`/api/reset/${link.token}`, { password: 'battery staple' })).status, 403);
  assert.equal((await bob.get('/api/galaxies')).status, 200);

  assert.equal((await admin.put(`/api/admin/accounts/${idOf('alice')}/lock`, { isLocked: false })).body.account.lockedAt, null);
  assert.equal((await signIn(base, 'alice')).status, 200);
  assert.equal((await withToken('/')).status, 200);
});

test('signing somebody out ends their sessions, and admin work needs a session, not a token', async (t) => {
  const { base, admin, alice, idOf } = await people(t);
  const galaxy = (await admin.post('/api/galaxies', { name: 'Admin galaxy' })).body.galaxy.id;
  const elsewhere = client(base);
  elsewhere.cookie = (await signIn(base, 'alice')).setCookie.split(';')[0];
  assert.equal((await admin.post(`/api/admin/accounts/${idOf('alice')}/sign-out`)).body.ended, 2);
  assert.equal((await alice.get('/api/galaxies')).status, 401);
  assert.equal((await elsewhere.get('/api/galaxies')).status, 401);
  // Signing out is not locking.
  assert.equal((await signIn(base, 'alice')).status, 200);

  const token = (await admin.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: 30, password: PASSWORD })).body.secret;
  const answer = await fetch(`${base}/api/admin/accounts`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(answer.status, 403);
});

test('admins see how many galaxies somebody is in, never which, and open none of them', async (t) => {
  const { boss, alice } = await people(t);
  const galaxy = (await alice.post('/api/galaxies', { name: 'Private' })).body.galaxy.id;
  const { accounts } = (await boss.get('/api/admin/accounts')).body;
  const shown = accounts.find((one) => one.name === 'alice');
  assert.equal(shown.galaxies, 1);
  assert.doesNotMatch(JSON.stringify(accounts), /Private/);
  assert.equal((await boss.get(`/api/galaxies/${galaxy}`)).status, 404);
});

test('the only super admin cannot delete their account', async (t) => {
  const { db, boss } = await people(t);
  const refused = await boss.post('/api/account/delete', { password: PASSWORD });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /only super admin/);
  setAccountType({ db, email: 'alice@example.com', type: 'superadmin' });
  assert.equal((await boss.post('/api/account/delete', { password: PASSWORD })).status, 204);
});

test('the seed makes a super admin outside the demo galaxies, and gives the demo accounts their types', async (t) => {
  const { base, db } = await startApp(t);
  seed(db, { bcryptRounds: 4 });
  const boss = client(base);
  const { body } = await boss.post('/api/login', { email: SUPER_ADMIN.email, password: SUPER_ADMIN.password });
  assert.equal(body.user.accountType, 'superadmin');
  assert.deepEqual((await boss.get('/api/galaxies')).body.galaxies, []);
  const types = Object.fromEntries((await boss.get('/api/admin/accounts')).body.accounts.map((one) => [one.email, one.accountType]));
  assert.deepEqual(types, { superadmin: 'superadmin', admin: 'admin', sam: 'user' });

  // Changed on the admin page, and back after the next seed.
  db.prepare("UPDATE users SET account_type = 'user' WHERE email = 'admin'").run();
  seed(db, { bcryptRounds: 4 });
  assert.equal(db.prepare("SELECT account_type FROM users WHERE email = 'admin'").pluck().get(), 'admin');
  assert.equal(db.prepare('SELECT count(*) FROM users').pluck().get(), 3);
});

test('the account type script names the types it knows', () => {
  assert.throws(() => setAccountType({ db: null, email: 'x', type: 'owner' }), /user, admin, superadmin/);
});
