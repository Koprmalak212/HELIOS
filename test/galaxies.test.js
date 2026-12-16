import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { openDb } from '../src/server/db.js';
import { client, crewed, join, signUp } from './helpers.js';

test('whoever creates a galaxy owns it, and only their own galaxies are listed', async (t) => {
  const { owner, outsider, galaxy } = await crewed(t);
  const { galaxies } = (await owner.get('/api/galaxies')).body;
  assert.deepEqual(galaxies.map(({ id, name, role, crew, stars }) => ({ id, name, role, crew, stars })),
    [{ id: galaxy, name: 'Secret galaxy', role: 'owner', crew: 3, stars: 0 }]);
  assert.deepEqual((await outsider.get('/api/galaxies')).body.galaxies.map((one) => one.name), ['Elsewhere']);
  assert.equal((await owner.post('/api/galaxies', { name: '  ' })).status, 400);
});

test('signed out, every route of a galaxy answers 401', async (t) => {
  const { base, at } = await crewed(t);
  const visitor = client(base);
  for (const path of ['/api/galaxies', `${at}/crew`]) assert.equal((await visitor.get(path)).status, 401, path);
  assert.equal((await visitor.post('/api/galaxies', { name: 'x' })).status, 401);
});

test('an outsider gets the same answer as for a galaxy that does not exist', async (t) => {
  const { outsider, owner, at } = await crewed(t);
  const missing = await outsider.get('/api/galaxies/999/crew');
  assert.equal(missing.status, 404);
  for (const attempt of [
    await outsider.get(`${at}/crew`),
    await outsider.put(at, { name: 'Mine' }),
    await outsider.del(at),
    await outsider.post(`${at}/invites`, { email: 'me@example.com', role: 'editor' }),
    await outsider.put(`${at}/crew/1`, { role: 'viewer' }),
    await outsider.del(`${at}/crew/1`),
  ]) {
    assert.equal(attempt.status, 404);
    assert.deepEqual(attempt.body, missing.body);
  }
  assert.equal((await owner.get('/api/galaxies')).body.galaxies[0].name, 'Secret galaxy');
});

test('only owners rename, delete, invite and change roles', async (t) => {
  const { owner, editor, viewer, at } = await crewed(t);
  const { crew } = (await owner.get(`${at}/crew`)).body;
  const ownerId = crew.find((one) => one.role === 'owner').id;
  const editorId = crew.find((one) => one.role === 'editor').id;
  for (const member of [editor, viewer]) {
    assert.equal((await member.put(at, { name: 'Mine' })).status, 403);
    assert.equal((await member.del(at)).status, 403);
    assert.equal((await member.post(`${at}/invites`, { email: 'me@example.com', role: 'editor' })).status, 403);
    assert.equal((await member.put(`${at}/crew/${editorId}`, { role: 'owner' })).status, 403);
    assert.equal((await member.del(`${at}/crew/${ownerId}`)).status, 403);
    const seen = (await member.get(`${at}/crew`)).body;
    assert.deepEqual(seen.invites, []);
    assert.deepEqual(seen.crew.filter((one) => one.email).map((one) => one.isYou), [true], 'only the own address is visible');
  }
  assert.equal((await owner.put(at, { name: 'Renamed' })).body.galaxy.name, 'Renamed');
});

test('roles can change and members can go, but an owner always remains', async (t) => {
  const { owner, editor, viewer, at } = await crewed(t);
  const { crew } = (await owner.get(`${at}/crew`)).body;
  const [ownerId, editorId, viewerId] = ['owner', 'editor', 'viewer'].map((role) => crew.find((one) => one.role === role).id);
  assert.equal((await owner.put(`${at}/crew/${ownerId}`, { role: 'editor' })).status, 400);
  assert.equal((await owner.del(`${at}/crew/${ownerId}`)).status, 400);
  assert.equal((await owner.put(`${at}/crew/${editorId}`, { role: 'admin' })).status, 400);

  assert.equal((await owner.put(`${at}/crew/${editorId}`, { role: 'owner' })).status, 200);
  assert.equal((await editor.del(`${at}/crew/${ownerId}`)).status, 204);
  assert.equal((await owner.get(`${at}/crew`)).status, 404, 'a removed member is an outsider at once');
  assert.equal((await viewer.del(`${at}/crew/${viewerId}`)).status, 204, 'everybody can leave');
  assert.equal((await viewer.get(`${at}/crew`)).status, 404);
});

test('an invite link works once, until it is withdrawn or a week old', async (t) => {
  let time = new Date('2026-12-10T12:00:00Z');
  const { base, owner, outsider, at } = await crewed(t, { now: () => time });
  const invite = async (role = 'viewer') => (await owner.post(`${at}/invites`, { email: 'new@example.com', role })).body.invite;

  const { token } = await invite('editor');
  assert.equal((await client(base).get(`/api/invites/${token}`)).status, 401, 'only for somebody with an account');
  const seen = (await outsider.get(`/api/invites/${token}`)).body;
  assert.deepEqual(seen, { galaxy: 'Secret galaxy', role: 'editor', invitedBy: 'owner', isMember: false, galaxyId: null });
  assert.equal((await outsider.post(`/api/invites/${token}/accept`)).body.galaxy.role, 'editor');
  assert.equal((await outsider.get(`${at}/crew`)).status, 200);
  const late = await signUp(base, 'late');
  assert.equal((await late.post(`/api/invites/${token}/accept`)).status, 404, 'used');

  const withdrawn = await invite();
  assert.equal((await owner.del(`${at}/invites/${withdrawn.id}`)).status, 204);
  assert.equal((await late.post(`/api/invites/${withdrawn.token}/accept`)).status, 404);

  const old = await invite();
  time = new Date('2026-12-17T12:00:01Z');
  assert.equal((await late.post(`/api/invites/${old.token}/accept`)).status, 404);
  assert.equal((await owner.post(`${at}/invites`, { email: 'x@example.com', role: 'owner' })).status, 400, 'never as an owner');
  assert.equal((await owner.post(`${at}/invites`, { email: 'nobody', role: 'viewer' })).status, 400);
});

test('opening an invite as a member changes nothing', async (t) => {
  const { owner, galaxy } = await crewed(t);
  const again = await join(owner, galaxy, owner, 'viewer');
  assert.equal(again.body.galaxy.role, 'owner');
  assert.equal((await owner.get(`/api/galaxies/${galaxy}/crew`)).body.invites.length, 1, 'the link stays good for the other person');
});

test('a database from the time of the journal keeps its accounts and entries', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-db-'));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const file = path.join(folder, 'helios.db');
  const old = new Database(file);
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL, lat REAL, lon REAL, timezone TEXT NOT NULL DEFAULT 'UTC', created_at TEXT NOT NULL);
    CREATE TABLE entries (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, note TEXT);
    INSERT INTO users (email, password_hash, display_name, created_at) VALUES ('ada@example.com', 'x', 'Ada', '2026-11-01');
    INSERT INTO entries (user_id, note) VALUES (1, 'Kept');`);
  old.close();
  for (let round = 0; round < 2; round += 1) {
    const db = openDb(file);
    assert.match(db.prepare('SELECT color FROM users').pluck().get(), /^#[0-9a-f]{6}$/);
    assert.equal(db.prepare('SELECT note FROM entries').pluck().get(), 'Kept');
    db.close();
  }
});
