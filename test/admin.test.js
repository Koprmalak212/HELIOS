import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeResetLink, setAccountType } from '../src/server/accounts.js';
import { SUPER_ADMIN, seed } from '../scripts/seed.js';
import { client, join, signUp, startApp } from './helpers.js';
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
  assert.match(refused.body.error, /only admiral/);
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

test('a super admin adds accounts, with an email address or a username, and asks for their own password to do it', async (t) => {
  const { base, boss, admin, alice } = await people(t);
  const sam = { displayName: 'Sam', email: '  Sam ', newPassword: 'sam password', accountType: 'user', password: PASSWORD };

  assert.equal((await admin.post('/api/admin/accounts', sam)).status, 403);
  assert.equal((await alice.post('/api/admin/accounts', sam)).status, 403);
  const wrong = await boss.post('/api/admin/accounts', { ...sam, password: 'not mine' });
  assert.equal(wrong.status, 400);
  assert.ok(wrong.body.fields.password);
  assert.equal((await boss.post('/api/admin/accounts', { ...sam, accountType: 'superadmin' })).status, 400);
  assert.equal((await boss.post('/api/admin/accounts', { ...sam, email: 'two words' })).status, 400);
  assert.equal((await boss.post('/api/admin/accounts', { ...sam, newPassword: 'short' })).status, 400);

  const made = await boss.post('/api/admin/accounts', sam);
  assert.equal(made.status, 201);
  assert.deepEqual([made.body.account.name, made.body.account.email, made.body.account.accountType], ['Sam', 'sam', 'user']);
  assert.ok(made.body.account.mayEdit);
  // Upper case does not matter when signing in.
  const signedIn = await client(base).post('/api/login', { email: 'SAM', password: 'sam password' });
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.body.user.timezone, (await boss.get('/api/me')).body.user.timezone);

  const again = await boss.post('/api/admin/accounts', { ...sam, displayName: 'Another Sam' });
  assert.equal(again.status, 409);
  assert.ok(again.body.fields.email);
  assert.equal((await boss.post('/api/admin/accounts', { ...sam, email: 'alice@example.com' })).status, 409);

  const helper = await boss.post('/api/admin/accounts', { ...sam, displayName: 'Helper', email: 'helper@example.com', accountType: 'admin' });
  assert.equal(helper.body.account.accountType, 'admin');
  const asHelper = client(base);
  await asHelper.post('/api/login', { email: 'helper@example.com', password: 'sam password' });
  assert.equal((await asHelper.get('/api/admin/accounts')).status, 200);
});

test('a super admin changes the name, the sign-in name and the password of users and admins', async (t) => {
  const { base, db, boss, admin, alice, idOf } = await people(t);
  const at = (name) => `/api/admin/accounts/${name === 'alice' ? aliceId : idOf(name)}`;
  const galaxy = (await alice.post('/api/galaxies', { name: 'Mine' })).body.galaxy.id;
  const tab = await connect(base, alice, galaxy);
  const token = (await alice.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'read', expiresInDays: 30, password: PASSWORD })).body.secret;
  const link = makeResetLink({ db, email: 'alice@example.com' });
  // Found by id: her email address changes on the way.
  const aliceId = idOf('alice');

  // Only super admins, and never for a super admin or themselves.
  assert.equal((await admin.put(at('alice'), { displayName: 'Al', email: 'alice@example.com' })).status, 403);
  assert.equal((await boss.put(at('boss'), { displayName: 'Boss', email: 'boss@example.com' })).status, 403);
  assert.equal((await boss.put('/api/admin/accounts/9999', { displayName: 'Nobody', email: 'nobody' })).status, 404);

  // A new name needs no password.
  const renamed = await boss.put(at('alice'), { displayName: 'Alice Liddell', email: 'alice@example.com' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.account.name, 'Alice Liddell');
  assert.equal((await alice.get('/api/me')).body.user.displayName, 'Alice Liddell');

  // A new sign-in name does, and must be free.
  assert.equal((await boss.put(at('alice'), { displayName: 'Alice Liddell', email: 'alice' })).status, 400);
  assert.equal((await boss.put(at('alice'), { displayName: 'Alice Liddell', email: 'bob@example.com', password: PASSWORD })).status, 409);
  const moved = await boss.put(at('alice'), { displayName: 'Alice Liddell', email: 'Alice', password: PASSWORD });
  assert.equal(moved.body.account.email, 'alice');
  assert.equal((await client(base).post(`/api/reset/${link.token}`, { password: 'battery staple' })).status, 404);
  // Still signed in: a new sign-in name is not a new password.
  assert.equal((await alice.get('/api/galaxies')).status, 200);

  // A new password signs them out everywhere and ends their tokens.
  assert.equal((await boss.put(at('alice'), { displayName: 'Alice Liddell', email: 'alice', newPassword: 'new secret' })).status, 400);
  const reset = await boss.put(at('alice'), { displayName: 'Alice Liddell', email: 'alice', newPassword: 'new secret', password: PASSWORD });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.account.sessions, 0);
  await tab.closed();
  assert.equal((await alice.get('/api/galaxies')).status, 401);
  const withToken = await fetch(`${base}/api/galaxies/${galaxy}/`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(withToken.status, 401);
  assert.equal((await client(base).post('/api/login', { email: 'alice', password: PASSWORD })).status, 401);
  assert.equal((await client(base).post('/api/login', { email: 'alice', password: 'new secret' })).status, 200);
  assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').pluck().get('alice'), aliceId);

  // An admin's details too.
  assert.equal((await boss.put(at('admin'), { displayName: 'Ada', email: 'admin@example.com' })).body.account.name, 'Ada');
});

test('a super admin deletes users and admins, but never the last owner of what others are in', async (t) => {
  const { base, db, boss, admin, alice, bob, idOf } = await people(t);
  const aliceAt = `/api/admin/accounts/${idOf('alice')}/delete`;
  const shared = (await alice.post('/api/galaxies', { name: 'Shared secret' })).body.galaxy.id;
  await join(alice, shared, bob, 'editor');
  const solo = (await alice.post('/api/galaxies', { name: 'Solo' })).body.galaxy.id;
  const bobs = (await bob.post('/api/galaxies', { name: 'Bob galaxy' })).body.galaxy.id;
  await join(bob, bobs, alice, 'editor');

  assert.equal((await admin.post(aliceAt, { password: PASSWORD })).status, 403);
  assert.equal((await boss.post(`/api/admin/accounts/${idOf('boss')}/delete`, { password: PASSWORD })).status, 403);
  assert.equal((await boss.post(aliceAt, {})).status, 400);
  assert.equal((await boss.post(aliceAt, { password: 'not mine' })).status, 400);

  // How many galaxies go with her is shown; which ones never.
  const shown = (await boss.get('/api/admin/accounts')).body.accounts.find((one) => one.name === 'alice');
  assert.deepEqual([shown.galaxies, shown.galaxiesAlone], [3, 1]);

  // She is the only owner of a galaxy that Bob is in: she stays, and its name is not told.
  const refused = await boss.post(aliceAt, { password: PASSWORD });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /only owner of one galaxy that other people are in/);
  assert.doesNotMatch(refused.body.error, /Shared secret/);

  await alice.put(`/api/galaxies/${shared}/crew/${idOf('bob')}`, { role: 'owner' });
  const tab = await connect(base, alice, bobs);
  assert.equal((await boss.post(aliceAt, { password: PASSWORD })).status, 204);
  await tab.closed();
  assert.equal(idOf('alice'), undefined);
  assert.equal((await alice.get('/api/galaxies')).status, 401);
  assert.equal((await signIn(base, 'alice')).status, 401);
  // Her own galaxy went with her; the others stay with their crews.
  assert.equal(db.prepare('SELECT count(*) FROM galaxies WHERE id = ?').pluck().get(solo), 0);
  assert.equal((await bob.get(`/api/galaxies/${shared}`)).status, 200);
  assert.deepEqual((await bob.get(`/api/galaxies/${bobs}/crew`)).body.crew.map((one) => one.name), ['bob']);

  assert.equal((await boss.post(`/api/admin/accounts/${idOf('admin')}/delete`, { password: PASSWORD })).status, 204);
  assert.deepEqual((await boss.get('/api/admin/accounts')).body.accounts.map((one) => one.name), ['boss', 'bob']);
});

test('the Bridge keeps a log of what captains and admirals did, with the names as they were', async (t) => {
  const { boss, admin, alice, bob, idOf } = await people(t);
  const at = (name) => `/api/admin/accounts/${idOf(name)}`;
  await boss.put(`${at('bob')}/type`, { accountType: 'admin' });
  await boss.put(`${at('bob')}/type`, { accountType: 'admin' }); // no change, so no entry
  await admin.put(`${at('alice')}/lock`, { isLocked: true });
  await admin.put(`${at('alice')}/lock`, { isLocked: false });
  await boss.put(at('alice'), { displayName: 'Alice B', email: 'alice@example.com', newPassword: 'a new secret', password: PASSWORD });
  const made = (await boss.post('/api/admin/accounts', { displayName: 'Carol', email: 'carol', newPassword: 'carol secret', accountType: 'user', password: PASSWORD })).body.account;
  assert.equal((await boss.post(`/api/admin/accounts/${made.id}/delete`, { password: PASSWORD })).status, 204);

  assert.equal((await alice.get('/api/admin/log')).status, 401); // signed out by the new password
  assert.equal((await bob.get('/api/admin/log')).status, 200); // a captain now
  const { entries, hasMore } = (await admin.get('/api/admin/log')).body;
  assert.equal(hasMore, false);
  assert.deepEqual(entries.map(({ actor, action, target, detail }) => [actor.name, action, target.name, detail]), [
    ['boss', 'delete', 'Carol', null],
    ['boss', 'create', 'Carol', 'user'],
    ['boss', 'edit', 'alice', 'name,password'],
    ['admin', 'unlock', 'alice', null],
    ['admin', 'lock', 'alice', null],
    ['boss', 'type', 'bob', 'admin'],
  ]);
  // A deleted account is named, but no longer points anywhere; nothing in the log is a secret.
  assert.equal(entries[0].target.id, null);
  assert.doesNotMatch(JSON.stringify(entries), /secret|correct horse/);

  // Fifty at a time, older ones on request.
  for (let n = 0; n < 50; n += 1) await admin.put(`${at('alice')}/lock`, { isLocked: n % 2 === 0 });
  const first = (await admin.get('/api/admin/log')).body;
  assert.deepEqual([first.entries.length, first.hasMore], [50, true]);
  const older = (await admin.get(`/api/admin/log?before=${first.entries.at(-1).id}`)).body;
  assert.deepEqual([older.entries.length, older.hasMore], [6, false]);
});

test('an admiral chooses who can create an account: anybody, only with an invite link, or nobody', async (t) => {
  const { base, boss, admin, alice, idOf } = await people(t);
  const register = (name, invite) => client(base).post('/api/register', { email: `${name}@example.com`, password: PASSWORD, displayName: name, invite });
  assert.equal((await client(base).get('/api/signups')).body.signups, 'open');
  assert.equal((await admin.put('/api/admin/signups', { signups: 'closed' })).status, 403);
  assert.equal((await boss.put('/api/admin/signups', { signups: 'everybody' })).status, 400);

  assert.equal((await boss.put('/api/admin/signups', { signups: 'closed' })).status, 200);
  assert.equal((await client(base).get('/api/signups')).body.signups, 'closed');
  const closed = await register('carol');
  assert.deepEqual([closed.status, closed.body.error], [403, 'HELIOS takes no new accounts. Ask an admiral of HELIOS to add one for you.']);
  // Admirals still add accounts, and everybody who has one still signs in.
  assert.equal((await boss.post('/api/admin/accounts', { displayName: 'Carol', email: 'carol', newPassword: 'carol secret', accountType: 'user', password: PASSWORD })).status, 201);
  assert.equal((await signIn(base, 'alice')).status, 200);

  await boss.put('/api/admin/signups', { signups: 'invited' });
  assert.equal((await register('dave')).status, 403);
  assert.equal((await register('dave', 'not-a-code')).status, 403);
  const galaxy = (await alice.post('/api/galaxies', { name: 'Moons' })).body.galaxy.id;
  const { token } = (await alice.post(`/api/galaxies/${galaxy}/invites`, { email: 'dave@example.com', role: 'editor' })).body.invite;
  assert.equal((await register('dave', token)).status, 201);
  const cluster = (await alice.post('/api/clusters', { name: 'Crew' })).body.cluster.id;
  const clusterInvite = (await alice.post(`/api/clusters/${cluster}/invites`, { email: 'erin@example.com', rank: 'member' })).body.invite.token;
  assert.equal((await register('erin', clusterInvite)).status, 201);

  await boss.put('/api/admin/signups', { signups: 'open' });
  assert.equal((await register('frank')).status, 201);
  const { entries } = (await boss.get('/api/admin/log')).body;
  assert.deepEqual(entries.filter((one) => one.action === 'signups').map((one) => one.detail), ['open', 'invited', 'closed']);
  assert.ok(idOf('frank'));
});

test('an admiral makes a link for somebody to choose a new password, with their own password', async (t) => {
  const { base, boss, admin, idOf } = await people(t);
  const at = `/api/admin/accounts/${idOf('alice')}/reset-link`;
  assert.equal((await admin.post(at, { password: PASSWORD })).status, 403);
  assert.equal((await boss.post(`/api/admin/accounts/${idOf('boss')}/reset-link`, { password: PASSWORD })).status, 403);
  assert.equal((await boss.post(at, { password: 'not mine' })).status, 400);

  const { token } = (await boss.post(at, { password: PASSWORD })).body;
  // A new one ends the one before.
  const newer = (await boss.post(at, { password: PASSWORD })).body.token;
  assert.equal((await client(base).get(`/api/reset/${token}`)).status, 404);
  assert.equal((await client(base).get(`/api/reset/${newer}`)).body.email, 'alice@example.com');
  assert.equal((await client(base).post(`/api/reset/${newer}`, { password: 'chosen herself' })).status, 200);
  assert.equal((await client(base).post('/api/login', { email: 'alice@example.com', password: 'chosen herself' })).status, 200);

  // A locked account would not get in with it, so none is made.
  await boss.put(`/api/admin/accounts/${idOf('alice')}/lock`, { isLocked: true });
  assert.equal((await boss.post(at, { password: PASSWORD })).status, 409);
  const { entries } = (await boss.get('/api/admin/log')).body;
  assert.equal(entries.filter((one) => one.action === 'reset-link').length, 2);
  assert.doesNotMatch(JSON.stringify(entries), new RegExp(newer));
});

test('the account type script names the types it knows', () => {
  assert.throws(() => setAccountType({ db: null, email: 'x', type: 'owner' }), /user, admin, superadmin/);
});
