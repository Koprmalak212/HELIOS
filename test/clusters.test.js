import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOT_IN_CREW } from '../src/shared/frames.js';
import { join, signUp, startApp } from './helpers.js';
import { connect } from './live-client.js';

const PASSWORD = 'correct horse';

async function into(owner, clusterId, guest, rank) {
  const { body } = await owner.post(`/api/clusters/${clusterId}/invites`, { email: 'guest@example.com', rank });
  return guest.post(`/api/cluster-invites/${body.invite.token}/accept`);
}

/** A cluster with an owner, a manager and a member, galaxies open to each of them, and an outsider. */
async function clustered(t) {
  const { base, db, tree } = await startApp(t);
  const [boss, manager, member, outsider] = await Promise.all(['boss', 'manager', 'member', 'outsider'].map((name) => signUp(base, name)));
  const made = await boss.post('/api/clusters', { name: 'Telescope team', about: 'Everything we look at.' });
  assert.equal(made.status, 201);
  const cluster = made.body.cluster.id;
  assert.equal(made.body.cluster.rank, 'owner');
  assert.equal((await into(boss, cluster, manager, 'manager')).status, 200);
  assert.equal((await into(boss, cluster, member, 'member')).status, 200);
  const galaxy = async (name, openTo, clusterRole = 'editor') => {
    const response = await boss.post('/api/galaxies', { name, cluster, openTo, clusterRole });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body.galaxy.id;
  };
  return {
    base, db, tree, boss, manager, member, outsider, cluster,
    everybody: await galaxy('For everybody', 'member'),
    managers: await galaxy('Managers only', 'manager'),
    owners: await galaxy('Owners only', 'owner'),
    readers: await galaxy('Only to read', 'member', 'viewer'),
  };
}

const names = async (person, path = '/api/galaxies') => (await person.get(path)).body.galaxies.map((one) => one.name).sort();

test('a galaxy in a cluster opens for the ranks it is open to, as the role it gives', async (t) => {
  const { boss, manager, member, outsider, cluster, everybody, managers, owners, readers } = await clustered(t);
  assert.deepEqual(await names(member), ['For everybody', 'Only to read']);
  assert.deepEqual(await names(manager), ['For everybody', 'Managers only', 'Only to read']);
  assert.deepEqual(await names(boss), ['For everybody', 'Managers only', 'Only to read', 'Owners only']);
  assert.deepEqual(await names(member, `/api/clusters/${cluster}`), ['For everybody', 'Only to read']);
  assert.deepEqual(await names(outsider), []);

  // Somebody it is not open to gets the same answer as for a galaxy that does not exist.
  const missing = await member.get('/api/galaxies/999/crew');
  for (const [person, galaxy] of [[member, managers], [member, owners], [manager, owners], [outsider, everybody]]) {
    const refused = await person.get(`/api/galaxies/${galaxy}/crew`);
    assert.equal(refused.status, 404);
    assert.deepEqual(refused.body, missing.body);
  }
  const listed = (await member.get('/api/galaxies')).body.galaxies.find((one) => one.id === everybody);
  assert.deepEqual([listed.role, listed.cluster.name, listed.crew], ['editor', 'Telescope team', 3]);
  assert.equal((await member.post(`/api/galaxies/${everybody}/stars`, { title: 'Moon', sectorId: null })).status, 201);
  assert.equal((await member.post(`/api/galaxies/${readers}/stars`, { title: 'Mars', sectorId: null })).status, 403);
  // Owners of the cluster own its galaxies, also ones somebody else made.
  assert.equal((await boss.put(`/api/galaxies/${managers}`, { name: 'Managers' })).status, 200);
  assert.equal((await manager.put(`/api/galaxies/${managers}`, { name: 'Mine' })).status, 403);

  const crew = (await boss.get(`/api/galaxies/${managers}/crew`)).body.crew;
  assert.deepEqual(crew.map(({ name, role, crewRole, clusterRank }) => [name, role, crewRole, clusterRank]),
    [['boss', 'owner', 'owner', 'owner'], ['manager', 'editor', null, 'manager']]);
  assert.equal((await outsider.get(`/api/clusters/${cluster}`)).status, 404);
});

test('a new rank or leaving the cluster changes what someone can open at once, also for their tokens', async (t) => {
  const { db, boss, manager, member, cluster, everybody, managers } = await clustered(t);
  const token = (await member.post('/api/tokens', { name: 'Backup', galaxyId: everybody, access: 'write', expiresInDays: 30, password: PASSWORD })).body.secret;
  const bearer = { authorization: `Bearer ${token}` };
  assert.equal((await member.get(`/api/galaxies/${everybody}/`, bearer)).status, 200);

  const memberId = db.prepare("SELECT id FROM users WHERE email = 'member@example.com'").pluck().get();
  assert.equal((await boss.put(`/api/clusters/${cluster}/members/${memberId}`, { rank: 'manager' })).status, 200);
  assert.equal((await member.get(`/api/galaxies/${managers}/crew`)).status, 200);

  // Managers can remove members, not other managers.
  assert.equal((await manager.del(`/api/clusters/${cluster}/members/${memberId}`)).status, 403);
  assert.equal((await boss.del(`/api/clusters/${cluster}/members/${memberId}`)).status, 204);
  assert.equal((await member.get(`/api/galaxies/${everybody}/crew`)).status, 404);
  assert.equal((await member.get(`/api/clusters/${cluster}`)).status, 404);
  assert.equal(db.prepare('SELECT count(*) FROM api_tokens WHERE user_id = ?').pluck().get(memberId), 0);
});

test('a cluster always has an owner, and only owners invite managers', async (t) => {
  const { db, boss, manager, member, cluster } = await clustered(t);
  const bossId = db.prepare("SELECT id FROM users WHERE email = 'boss@example.com'").pluck().get();
  assert.equal((await boss.put(`/api/clusters/${cluster}/members/${bossId}`, { rank: 'member' })).status, 400);
  assert.equal((await boss.del(`/api/clusters/${cluster}/members/${bossId}`)).status, 400);
  assert.equal((await manager.post(`/api/clusters/${cluster}/invites`, { email: 'a@example.com', rank: 'manager' })).status, 403);
  assert.equal((await manager.post(`/api/clusters/${cluster}/invites`, { email: 'a@example.com', rank: 'member' })).status, 201);
  assert.equal((await member.post(`/api/clusters/${cluster}/invites`, { email: 'a@example.com', rank: 'member' })).status, 403);
  const { members, invites } = (await member.get(`/api/clusters/${cluster}/members`)).body;
  assert.deepEqual(members.map(({ name, rank }) => [name, rank]), [['boss', 'owner'], ['manager', 'manager'], ['member', 'member']]);
  assert.deepEqual([members[0].email, members[2].email, invites], [undefined, 'member@example.com', []]);
  // Not while it has galaxies.
  assert.equal((await boss.del(`/api/clusters/${cluster}`)).status, 409);
  assert.equal((await member.put(`/api/clusters/${cluster}`, { name: 'Ours' })).status, 403);
  assert.equal((await boss.put(`/api/clusters/${cluster}`, { name: 'Observatory' })).body.cluster.name, 'Observatory');
});

test('managers see and withdraw only the invites they could make themselves', async (t) => {
  const { boss, manager, cluster } = await clustered(t);
  const forManager = (await boss.post(`/api/clusters/${cluster}/invites`, { email: 'next@example.com', rank: 'manager' })).body.invite;
  const forMember = (await manager.post(`/api/clusters/${cluster}/invites`, { email: 'new@example.com', rank: 'member' })).body.invite;
  // With the link of an owner's invite for a manager, a manager could make managers after all.
  const seen = (await manager.get(`/api/clusters/${cluster}/members`)).body.invites;
  assert.deepEqual(seen.map(({ email }) => email), ['new@example.com']);
  assert.equal((await manager.del(`/api/clusters/${cluster}/invites/${forManager.id}`)).status, 404);
  assert.equal((await manager.del(`/api/clusters/${cluster}/invites/${forMember.id}`)).status, 204);
  assert.deepEqual((await boss.get(`/api/clusters/${cluster}/members`)).body.invites.map(({ email }) => email), ['next@example.com']);
});

test('a galaxy taken out of a cluster counts for the 100 its new owner may have', async (t) => {
  const { db, boss, cluster } = await clustered(t);
  const plans = (await boss.post('/api/galaxies', { name: 'Plans', cluster })).body.galaxy.id;
  const bossId = db.prepare("SELECT id FROM users WHERE email = 'boss@example.com'").pluck().get();
  const add = db.prepare("INSERT INTO galaxies (name, created_at) VALUES ('Filler', '2026-01-01')");
  const own = db.prepare("INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, 'owner', '2026-01-01')");
  db.transaction(() => { for (let i = 0; i < 100; i += 1) own.run(add.run().lastInsertRowid, bossId); })();
  const out = await boss.put(`/api/galaxies/${plans}/cluster`, { cluster: null, openTo: 'member', clusterRole: 'editor' });
  assert.equal(out.status, 400);
  assert.match(out.body.error, /100 galaxies/);
});

test('a galaxy says whether you are in its cluster, and its settings name the cluster', async (t) => {
  const { boss, member, outsider, cluster, everybody } = await clustered(t);
  // Somebody of its crew who is not in the cluster sees its name, but has no cluster page to go to.
  assert.equal((await join(boss, everybody, outsider, 'viewer')).status, 200);
  const as = async (person) => (await person.get(`/api/galaxies/${everybody}`)).body.galaxy.cluster;
  assert.deepEqual(await as(member), { id: cluster, name: 'Telescope team', theme: null, isMember: true });
  assert.deepEqual(await as(outsider), { id: cluster, name: 'Telescope team', theme: null, isMember: false });
  const listed = (await outsider.get('/api/galaxies')).body.galaxies.find((one) => one.id === everybody).cluster;
  assert.equal(listed.isMember, false);
  assert.equal((await member.get('/api/galaxies')).body.galaxies.find((one) => one.id === everybody).cluster.isMember, true);
  const settings = (await boss.get(`/api/galaxies/${everybody}/cluster`)).body;
  assert.deepEqual([settings.clusterId, settings.name, settings.rank], [cluster, 'Telescope team', 'owner']);
});

test('a galaxy moves into a cluster and out again', async (t) => {
  const { base, boss, manager, member, cluster } = await clustered(t);
  const own = (await member.post('/api/galaxies', { name: 'My notes' })).body.galaxy.id;
  const move = (person, galaxy, input) => person.put(`/api/galaxies/${galaxy}/cluster`, { openTo: 'manager', clusterRole: 'viewer', ...input });
  assert.equal((await move(member, own, { cluster })).status, 403, 'members cannot put galaxies in it');

  const managed = (await manager.post('/api/galaxies', { name: 'Plans' })).body.galaxy.id;
  const moved = await move(manager, managed, { cluster });
  assert.equal(moved.status, 200);
  assert.deepEqual([moved.body.name, moved.body.openTo, moved.body.clusterRole], ['Telescope team', 'manager', 'viewer']);
  assert.equal((await boss.get(`/api/galaxies/${managed}/crew`)).status, 200);
  assert.equal((await member.get(`/api/galaxies/${managed}/crew`)).status, 404);
  // Out again is for owners of the cluster, who become its owners.
  assert.equal((await move(manager, managed, { cluster: null })).status, 403);
  assert.equal((await move(boss, managed, { cluster: null })).status, 200);
  assert.equal((await boss.get(`/api/galaxies/${managed}/crew`)).body.crew.find((one) => one.isYou).crewRole, 'owner');

  const stranger = await signUp(base, 'stranger');
  const theirs = (await stranger.post('/api/galaxies', { name: 'Theirs' })).body.galaxy.id;
  assert.equal((await move(stranger, theirs, { cluster })).status, 404);
});

test('deleting an account keeps the galaxies of its clusters, and needs another owner first', async (t) => {
  const { db, tree, boss, manager, member, cluster } = await clustered(t);
  const plans = (await manager.post('/api/galaxies', { name: 'Plans', cluster })).body.galaxy.id;
  assert.equal((await manager.post('/api/account/delete', { password: PASSWORD })).status, 204);
  assert.equal((await boss.get(`/api/galaxies/${plans}/crew`)).status, 200, 'the cluster keeps it');

  assert.equal((await boss.post('/api/account/delete', { password: PASSWORD })).status, 409);

  // Somebody only in the galaxy through the cluster is told about mentions there.
  const bossId = db.prepare("SELECT id FROM users WHERE email = 'boss@example.com'").pluck().get();
  const [star] = tree.addAll(plans, bossId, [{ path: [], title: 'Lens', body: 'Glass.' }]);
  assert.equal((await boss.post(`/api/galaxies/${plans}/stars/${star}/comments`, { body: '@member look at this' })).status, 201);
  const inbox = (await member.get('/api/inbox')).body;
  assert.deepEqual([inbox.unread, inbox.notifications[0]?.galaxy.name], [1, 'Plans']);
});

test('an open tab loses a galaxy the moment it is kept for owners', async (t) => {
  const { base, boss, member, everybody } = await clustered(t);
  const tab = await connect(base, member, everybody);
  const settings = { cluster: (await boss.get(`/api/galaxies/${everybody}/cluster`)).body.clusterId, clusterRole: 'editor' };
  assert.equal((await boss.put(`/api/galaxies/${everybody}/cluster`, { ...settings, openTo: 'owner' })).status, 200);
  assert.equal(await tab.closed(), NOT_IN_CREW);
  await assert.rejects(connect(base, member, everybody), { status: 404 });
});

test('the Cluster Map connects galaxies by what they share, of the ones you can open only', async (t) => {
  const { db, tree, boss, member, outsider, cluster, everybody, managers, readers } = await clustered(t);
  const bossId = db.prepare("SELECT id FROM users WHERE email = 'boss@example.com'").pluck().get();
  const fill = (galaxy, stars) => tree.addAll(galaxy, bossId, stars.map(([title, body = '']) => ({ path: [], title, body })));
  fill(everybody, [['Moon', '#tides #rock'], ['Mars'], ['2026-12-16'], ['Readme'], ['Orbit', '#rock']]);
  fill(readers, [['moon', '#Tides'], ['Venus'], ['2026-12-16'], ['Readme']]);
  fill(managers, [['Mars', '#rock'], ['Secret', '#budget']]);
  const shared = async (person) => (await person.get(`/api/clusters/${cluster}/shared`)).body.pairs;

  // Days and titles such as Readme connect nothing.
  assert.deepEqual(await shared(member), [{ a: everybody, b: readers, total: 2, topics: ['#tides', 'Moon'] }]);
  const all = await shared(boss);
  assert.deepEqual(all.map((pair) => [pair.a, pair.b, pair.total]).sort(), [[everybody, managers, 2], [everybody, readers, 2]].sort());
  assert.ok(!JSON.stringify(await shared(member)).includes('Mars'), 'nothing of a galaxy that is closed to them');
  assert.equal((await outsider.get(`/api/clusters/${cluster}/shared`)).status, 404);
});
