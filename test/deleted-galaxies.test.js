import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { openDb } from '../src/server/db.js';
import { NOT_IN_CREW } from '../src/shared/frames.js';
import { crewed, join, signUp, startApp } from './helpers.js';
import { connect } from './live-client.js';

const DAY = 86_400_000;
const PASSWORD = 'correct horse';

async function started(t) {
  const clock = { at: Date.parse('2026-12-17T12:00:00Z') };
  const crew = await crewed(t, { now: () => new Date(clock.at) });
  const idOf = (name) => crew.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);
  const [star] = crew.tree.addAll(crew.galaxy, idOf('editor'), [{ path: ['Moons'], title: 'Titan', body: 'About #moon\n\n- [ ] Look at it 📅 2026-12-17' }]);
  return { ...crew, clock, idOf, star };
}
const deletedOf = async (user) => (await user.get('/api/galaxies/deleted')).body.galaxies;
const galaxiesOf = async (user) => (await user.get('/api/galaxies')).body.galaxies.map((one) => one.name);

test('a deleted galaxy is nowhere, and only its owners can bring it back', async (t) => {
  const { base, at, galaxy, star, owner, editor, viewer, outsider, clock } = await started(t);
  const tab = await connect(base, editor, galaxy);
  assert.equal((await editor.post(`${at}/stars/${star}/comments`, { body: 'Look, @owner' })).status, 201);
  assert.equal((await owner.get('/api/inbox')).body.notifications.length, 1);
  assert.equal((await editor.put(`${at}/tasks/reminders`, { all: true })).status, 204);
  assert.equal((await editor.get('/api/inbox')).body.reminders.length, 1);

  assert.equal((await owner.del(at)).status, 204);

  assert.equal(await tab.closed(), NOT_IN_CREW);
  for (const person of [owner, editor, viewer, outsider]) {
    assert.equal((await galaxiesOf(person)).includes('Secret galaxy'), false);
    for (const address of [at, `${at}/stars/${star}`, `${at}/search?q=About`, `${at}/export`, `${at}/crew`, `${at}/backups`]) {
      assert.equal((await person.get(address)).status, 404, address);
    }
    assert.equal((await person.get('/api/inbox')).body.notifications.length, 0);
    assert.equal((await person.get('/api/inbox')).body.reminders.length, 0);
  }
  await assert.rejects(connect(base, owner, galaxy), /404/);
  assert.equal((await owner.del(at)).status, 404);

  const [found, ...more] = await deletedOf(owner);
  assert.equal(more.length, 0);
  assert.deepEqual(found, {
    id: galaxy, name: 'Secret galaxy', stars: 1, cluster: null, deletedBy: 'owner',
    deletedAt: new Date(clock.at).toISOString(), expiresAt: new Date(clock.at + 30 * DAY).toISOString(),
  });
  for (const person of [editor, viewer, outsider]) {
    assert.deepEqual(await deletedOf(person), []);
    assert.equal((await person.post(`/api/galaxies/deleted/${galaxy}/restore`)).status, 404);
    assert.equal((await person.del(`/api/galaxies/deleted/${galaxy}`)).status, 404);
  }
});

test('a galaxy that comes back is as it was, and whoever had access without being in the crew has not', async (t) => {
  const { base, db, at, galaxy, star, owner, editor, viewer, outsider } = await started(t);
  const thread = (await editor.post(`${at}/stars/${star}/comments`, { body: 'Is this right?' })).body;
  await viewer.put(`${at}/pins/${star}`);
  await editor.post(`${at}/stars/${star}/versions`);
  const { token } = (await owner.post(`${at}/invites`, { email: 'late@example.com', role: 'editor' })).body.invite;
  const secret = (await owner.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: null, password: PASSWORD })).body.secret;
  await owner.post(`${at}/webhooks`, { url: 'https://example.com/hook' });
  const link = (await owner.post(`${at}/public-links`, { star })).body.link;
  assert.ok(thread && token && secret && link, JSON.stringify(link));
  const of = (table) => db.prepare(`SELECT count(*) FROM ${table} WHERE galaxy_id = ?`).pluck().get(galaxy);
  assert.deepEqual(['invites', 'api_tokens', 'webhooks', 'public_links'].map(of), [1, 1, 1, 1]);
  const before = (await editor.get(`${at}/stars/${star}`)).body;

  await owner.del(at);
  assert.equal((await outsider.get(`/api/invites/${token}`)).status, 404);
  assert.equal((await fetch(`${base}${at}`, { headers: { authorization: `Bearer ${secret}` } })).status, 401);
  assert.equal((await fetch(`${base}/p/${link.token}`)).status, 404);

  const back = await owner.post(`/api/galaxies/deleted/${galaxy}/restore`);
  assert.equal(back.status, 200);
  assert.deepEqual([back.body.galaxy.id, back.body.galaxy.name, back.body.galaxy.role], [galaxy, 'Secret galaxy', 'owner']);
  assert.deepEqual(await deletedOf(owner), []);
  for (const person of [owner, editor, viewer]) assert.ok((await galaxiesOf(person)).includes('Secret galaxy'));
  assert.deepEqual((await editor.get(`${at}/stars/${star}`)).body, before);
  assert.equal((await editor.get(`${at}/stars/${star}/versions`)).body.versions.length, 1);
  assert.equal((await editor.get(`${at}/stars/${star}/comments`)).body.threads.length, 1);
  assert.equal(of('pins'), 1);
  assert.deepEqual(['invites', 'api_tokens', 'webhooks', 'public_links'].map(of), [0, 0, 0, 0]);
  assert.equal((await outsider.get(`/api/invites/${token}`)).status, 404);
  assert.equal((await owner.post(`/api/galaxies/deleted/${galaxy}/restore`)).status, 404);
});

test('what somebody typed just before the delete comes back with the galaxy', async (t) => {
  const { base, at, galaxy, star, owner, editor } = await started(t);
  const tab = await connect(base, editor, galaxy);
  const other = await connect(base, owner, galaxy);
  const there = await other.open(star);
  const { text } = await tab.open(star);
  text.insert(0, 'Last words. ');
  await other.until(() => there.text.toString().startsWith('Last words. '), 'the typing');
  await owner.del(at);
  await owner.post(`/api/galaxies/deleted/${galaxy}/restore`);
  const { body } = (await editor.get(`${at}/stars/${star}/text`)).body;
  assert.match(body, /^Last words\. About/);
  const again = await connect(base, editor, galaxy);
  await (await again.open(star)).says(body);
});

test('after 30 days, or when an owner says so, it is gone for good', async (t) => {
  const { db, galaxy, at, owner, clock, purgeDeleted } = await started(t);
  const second = (await owner.post('/api/galaxies', { name: 'Second' })).body.galaxy.id;
  await owner.del(at);
  clock.at += 20 * DAY;
  await owner.del(`/api/galaxies/${second}`);
  assert.equal(await purgeDeleted(), 0);
  clock.at += 11 * DAY;
  assert.equal(await purgeDeleted(), 1);
  assert.deepEqual((await deletedOf(owner)).map((one) => one.name), ['Second']);
  assert.equal(db.prepare('SELECT count(*) FROM stars WHERE galaxy_id = ?').pluck().get(galaxy), 0);

  assert.equal((await owner.del(`/api/galaxies/deleted/${second}`)).status, 204);
  assert.deepEqual(await deletedOf(owner), []);
  assert.equal((await owner.del(`/api/galaxies/deleted/${second}`)).status, 404);
  assert.equal(db.prepare('SELECT count(*) FROM galaxies WHERE id IN (?, ?)').pluck().get(galaxy, second), 0);
});

test('a large one goes in turns, and from the first on nobody can bring it back', async (t) => {
  const { db, tree, galaxy, at, owner, clock, idOf, purgeDeleted, makeBackups } = await started(t);
  tree.addAll(galaxy, idOf('owner'), Array.from({ length: 3000 }, (_, i) => ({ path: [`Part ${i % 20}`], title: `Star ${i}`, body: `Text ${i} `.repeat(200) })));
  await makeBackups();
  await owner.del(at);
  clock.at += 31 * DAY;
  let turns = 0;
  const others = setInterval(() => { turns += 1; }, 1);
  t.after(() => clearInterval(others));
  const going = purgeDeleted();
  const left = db.prepare('SELECT count(*) FROM stars WHERE galaxy_id = ?').pluck();
  assert.ok(left.get(galaxy) > 0, 'not all of it in one go');
  assert.deepEqual(await deletedOf(owner), []);
  assert.equal((await owner.post(`/api/galaxies/deleted/${galaxy}/restore`)).status, 404);
  assert.equal(await going, 1);
  assert.ok(turns > 2, `others had ${turns} turns`);
  for (const table of ['stars', 'sectors', 'backups', 'backup_pieces', 'crew']) {
    assert.equal(db.prepare(`SELECT count(*) FROM ${table} WHERE galaxy_id = ?`).pluck().get(galaxy), 0, table);
  }
  assert.equal(db.prepare('SELECT count(*) FROM galaxies WHERE id = ?').pluck().get(galaxy), 0);
});

test('a galaxy that was not deleted cannot be reached through the deleted ones', async (t) => {
  const { galaxy, at, owner } = await started(t);
  assert.equal((await owner.post(`/api/galaxies/deleted/${galaxy}/restore`)).status, 404);
  assert.equal((await owner.del(`/api/galaxies/deleted/${galaxy}`)).status, 404);
  assert.equal((await owner.del('/api/galaxies/deleted/x')).status, 400);
  assert.equal((await owner.get(at)).status, 200);
});

test('deleted galaxies do not count towards the 100, and coming back does', async (t) => {
  const { db, galaxy, at, owner, idOf } = await started(t);
  await owner.del(at);
  const add = db.prepare("INSERT INTO galaxies (name, created_at) VALUES (?, '2026-01-01')");
  const own = db.prepare("INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, 'owner', '2026-01-01')");
  for (let i = 0; i < 99; i += 1) own.run(add.run(`Galaxy ${i}`).lastInsertRowid, idOf('owner'));
  assert.equal((await owner.post('/api/galaxies', { name: 'The 100th' })).status, 201);
  const refused = await owner.post(`/api/galaxies/deleted/${galaxy}/restore`);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /100 galaxies/);
  assert.equal((await deletedOf(owner)).length, 1);
});

/** A cluster with a galaxy that everybody in it can open, and that a manager made. */
async function clustered(t) {
  const app = await startApp(t);
  const [boss, manager, member] = await Promise.all(['boss', 'manager', 'member'].map((name) => signUp(app.base, name)));
  const cluster = (await boss.post('/api/clusters', { name: 'Telescope team' })).body.cluster.id;
  for (const [person, rank] of [[manager, 'manager'], [member, 'member']]) {
    const { invite } = (await boss.post(`/api/clusters/${cluster}/invites`, { email: 'guest@example.com', rank })).body;
    await person.post(`/api/cluster-invites/${invite.token}/accept`);
  }
  const galaxy = (await manager.post('/api/galaxies', { name: 'Ours', cluster, openTo: 'member', clusterRole: 'editor' })).body.galaxy.id;
  return { ...app, boss, manager, member, cluster, galaxy, at: `/api/galaxies/${galaxy}` };
}

test('a deleted galaxy of a cluster is closed for everybody in it, also its owners', async (t) => {
  const { boss, manager, member, cluster, galaxy, at } = await clustered(t);
  assert.equal((await manager.del(at)).status, 204);
  for (const person of [boss, manager, member]) {
    assert.equal((await person.get(at)).status, 404);
    assert.deepEqual(await galaxiesOf(person), []);
    const page = (await person.get(`/api/clusters/${cluster}`)).body;
    assert.deepEqual(page.galaxies, []);
    assert.equal((await person.get('/api/clusters')).body.clusters[0].galaxies, 0);
  }
  // Whoever made it, and the owners of the cluster. Not who could only open it.
  assert.deepEqual((await deletedOf(boss)).map((one) => [one.name, one.cluster]), [['Ours', { id: cluster, name: 'Telescope team' }]]);
  assert.equal((await deletedOf(manager)).length, 1);
  assert.equal((await deletedOf(member)).length, 0);
  assert.equal((await member.post(`/api/galaxies/deleted/${galaxy}/restore`)).status, 404);
  assert.equal((await boss.post(`/api/galaxies/deleted/${galaxy}/restore`)).status, 200);
  assert.equal((await member.get(at)).status, 200);
});

test('a cluster with only deleted galaxies can go, and its owners keep those', async (t) => {
  const { boss, manager, cluster, galaxy, at } = await clustered(t);
  assert.equal((await boss.del(`/api/clusters/${cluster}`)).status, 409);
  await boss.del(at);
  assert.equal((await boss.del(`/api/clusters/${cluster}`)).status, 204);
  assert.deepEqual((await deletedOf(boss)).map((one) => [one.name, one.cluster]), [['Ours', null]]);
  assert.equal((await boss.post(`/api/galaxies/deleted/${galaxy}/restore`)).status, 200);
  assert.equal((await boss.get(`${at}/crew`)).body.crew.find((one) => one.isYou).role, 'owner');
  assert.equal((await manager.get(at)).status, 200);
});

test('deleting an account takes the deleted galaxies that nobody else owns', async (t) => {
  const { db, galaxy, at, owner, editor, outsider, elsewhere } = await started(t);
  const shared = (await owner.post('/api/galaxies', { name: 'Shared' })).body.galaxy.id;
  await join(owner, shared, outsider, 'editor');
  await owner.put(`/api/galaxies/${shared}/crew/${db.prepare("SELECT id FROM users WHERE email = 'outsider@example.com'").pluck().get()}`, { role: 'owner' });
  await owner.del(at);
  await owner.del(`/api/galaxies/${shared}`);
  // Others are in its crew, but a deleted galaxy does not stand in the way.
  assert.equal((await owner.post('/api/account/delete', { password: PASSWORD })).status, 204);
  assert.equal(db.prepare('SELECT count(*) FROM galaxies WHERE id = ?').pluck().get(galaxy), 0);
  assert.deepEqual((await deletedOf(outsider)).map((one) => [one.name, one.deletedBy]), [['Shared', null]]);
  assert.deepEqual(await deletedOf(editor), []);
  assert.deepEqual(await galaxiesOf(outsider), ['Elsewhere']);
  assert.ok(elsewhere);
});

test('deleting the account of the only one in a cluster takes its deleted galaxies too', async (t) => {
  const { db, base } = await startApp(t);
  const alone = await signUp(base, 'alone');
  const cluster = (await alone.post('/api/clusters', { name: 'Just me' })).body.cluster.id;
  const galaxy = (await alone.post('/api/galaxies', { name: 'Mine', cluster })).body.galaxy.id;
  assert.equal((await alone.post('/api/account/delete', { password: PASSWORD })).status, 409);
  await alone.del(`/api/galaxies/${galaxy}`);
  assert.equal((await alone.post('/api/account/delete', { password: PASSWORD })).status, 204);
  assert.deepEqual(['galaxies', 'clusters'].map((table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()), [0, 0]);
});

test('a database from before this opens, with everything in it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-upgrade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'helios.db');
  openDb(file).close();
  // As it was: without the new columns, and with the view as it was made then.
  const before = new Database(file);
  before.exec('DROP VIEW reach');
  before.exec('ALTER TABLE galaxies DROP COLUMN deleted_by; ALTER TABLE galaxies DROP COLUMN deleted_at; ALTER TABLE comments DROP COLUMN author_name');
  before.exec("CREATE VIEW reach AS SELECT galaxy_id, user_id, 3 AS rank, NULL AS cluster_rank FROM crew; INSERT INTO galaxies (name, created_at) VALUES ('Old', '2026-01-01')");
  before.close();
  const db = openDb(file);
  assert.deepEqual(db.prepare('SELECT name, deleted_at AS at, deleted_by AS by FROM galaxies').all(), [{ name: 'Old', at: null, by: null }]);
  assert.deepEqual(db.prepare('SELECT * FROM reach').all(), []);
  db.close();
  openDb(file).close();
});
