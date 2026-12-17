import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { createHelios } from '../src/server/app.js';
import { crewed } from './helpers.js';

/** A galaxy with something of everything in it, and a backup of it. */
async function started(t, options = {}) {
  const crew = await crewed(t, options);
  const { base, db, owner, editor, at, galaxy } = crew;
  const idOf = (name) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);
  const picture = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#f80' } }).png().toBuffer();
  const sent = await fetch(`${base}${at}/pictures?name=a.png`, { method: 'POST', headers: { 'Content-Type': 'image/png', cookie: editor.cookie }, body: picture });
  const { name: pictureName } = await sent.json();
  const [saturn, titan] = crew.tree.addAll(galaxy, idOf('editor'), [
    { path: [], title: 'Saturn', body: `See [[Moons/Titan]] #ringed\n\n![a](pictures/${pictureName})` },
    { path: ['Moons'], title: 'Titan', body: 'Orange haze' },
  ]);
  await editor.post(`${at}/stars/${titan}/versions`);
  await owner.put(`${at}/stars/${titan}/text`, 'Orange haze, and lakes', { 'Content-Type': 'text/markdown' });
  await owner.post(`${at}/stars/${titan}/versions`);
  const thread = (await editor.post(`${at}/stars/${titan}/comments`, { body: 'Why orange?' })).body.comment;
  await owner.post(`${at}/stars/${titan}/comments`, { body: 'Tholins', parentId: thread.id });
  await editor.post(`${at}/templates`, { name: 'Meeting', body: '# Meeting' });
  await editor.put(`${at}/daily/settings`, { template: '# Day', carryOver: true });
  await editor.post(`${at}/constellations`, { name: 'Pair', stars: [saturn, titan] });
  await owner.post(`${at}/styles?kind=snippet&name=Wide`, 'p { color: red }', { 'Content-Type': 'text/css' });
  const plugin = { manifest: JSON.stringify({ id: 'counter', name: 'Counter', version: '1.0.0', author: 'Ada', description: 'Counts.' }), code: 'one()', permissions: ['read'] };
  const { plugins } = (await owner.post(`${at}/plugins`, JSON.stringify(plugin), { 'Content-Type': 'application/vnd.helios.plugin' })).body;
  await owner.put(`${at}/plugins/${plugins[0].id}/settings`, { settings: { key: 'secret' } });
  const backup = (await owner.post(`${at}/backups`, { name: 'A' })).body.backup.id;
  const open = (user = owner, name = 'Second') => user.post(`${at}/backups/${backup}/galaxy`, { name });
  return { ...crew, idOf, saturn, titan, pictureName, backup, open };
}
const count = (db, table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();

test('a backup opens as a new galaxy, with everything in it and new numbers', async (t) => {
  const { db, base, owner, editor, at, galaxy, saturn, titan, pictureName, open, picturesDir, idOf } = await started(t);
  const before = (await owner.get(at)).body;
  const { status, body } = await open();
  assert.equal(status, 201, JSON.stringify(body));
  const { id, name, role, crew } = body.galaxy;
  assert.notEqual(id, galaxy);
  assert.deepEqual([name, role, crew ?? 1], ['Second', 'owner', 1]);
  const there = `/api/galaxies/${id}`;
  const { stars, sectors } = (await owner.get(there)).body;
  assert.deepEqual(stars.map((star) => star.title).sort(), ['Saturn', 'Titan']);
  assert.deepEqual(sectors.map((sector) => sector.name), ['Moons']);
  assert.ok(stars.every((star) => ![saturn, titan].includes(star.id)));
  const [newSaturn, newTitan] = ['Saturn', 'Titan'].map((title) => stars.find((star) => star.title === title).id);

  const row = (star) => db.prepare('SELECT body, created_at, created_by, updated_at, updated_by FROM stars WHERE id = ?').get(star);
  const [old, its] = [row(titan), row(newTitan)];
  assert.deepEqual([its.body, its.created_at, its.updated_at], [old.body, old.created_at, old.updated_at]);
  assert.deepEqual([its.created_by, its.updated_by], [null, idOf('owner')], 'only who opens it is there as a person');
  assert.deepEqual(db.prepare('SELECT to_id FROM star_links WHERE from_id = ?').pluck().all(newSaturn), [newTitan]);
  assert.deepEqual(db.prepare('SELECT tag FROM star_tags WHERE star_id = ?').pluck().all(newSaturn), ['ringed']);

  const { versions } = (await owner.get(`${there}/stars/${newTitan}/versions`)).body;
  const { versions: oldVersions } = (await owner.get(`${at}/stars/${titan}/versions`)).body;
  assert.equal(versions.length, oldVersions.length);
  assert.ok(versions.length >= 2);
  assert.deepEqual(versions.map((version) => version.savedAt), oldVersions.map((version) => version.savedAt));
  assert.deepEqual([...new Set(versions.flatMap((version) => version.people))].sort(), ['editor (from a backup)', 'owner']);

  const { threads } = (await owner.get(`${there}/stars/${newTitan}/comments`)).body;
  assert.equal(threads.length, 1);
  assert.deepEqual([threads[0].body, threads[0].author, threads[0].isYours], ['Why orange?', { id: null, name: 'editor', color: null, picture: null, isFromBackup: true }, false]);
  assert.deepEqual([threads[0].replies[0].body, threads[0].replies[0].author.name, threads[0].replies[0].isYours], ['Tholins', 'owner', true]);

  assert.deepEqual((await owner.get(`${there}/templates`)).body.templates.map((one) => one.body), ['# Meeting']);
  assert.deepEqual((await owner.get(`${there}/constellations`)).body.constellations.map((one) => [one.name, one.stars]), [['Pair', [newSaturn, newTitan]]]);
  assert.deepEqual((await owner.get(`${there}/styles`)).body.styles.map((one) => [one.name, one.isOn]), [['Wide', true]]);
  assert.deepEqual(db.prepare('SELECT template, carry_over FROM daily_settings WHERE galaxy_id = ?').raw().all(id), [['# Day', 1]]);
  assert.deepEqual(db.prepare('SELECT key, code, is_on, settings FROM plugins WHERE galaxy_id = ?').raw().all(id), [['counter', 'one()', 0, 'null']]);

  const shown = await fetch(`${base}${there}/pictures/${pictureName}`, { headers: { cookie: owner.cookie } });
  assert.equal(shown.status, 200);
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), fs.readFileSync(path.join(picturesDir, String(galaxy), pictureName)));

  // Nobody else of the old crew can open it, and the old one is what it was.
  assert.equal((await editor.get(there)).status, 404);
  assert.deepEqual((await owner.get(at)).body, before);
  // The picture of one does not go with the other.
  await owner.del(there);
  await owner.del(`/api/galaxies/deleted/${id}`);
  assert.ok(fs.existsSync(path.join(picturesDir, String(galaxy), pictureName)));
});

test('editors can open one too, viewers cannot, and it needs a name', async (t) => {
  const { db, editor, viewer, outsider, at, backup, open } = await started(t);
  assert.equal((await open(viewer)).status, 403);
  assert.equal((await open(outsider)).status, 404);
  assert.equal((await open(editor, '')).status, 400);
  assert.equal((await editor.post(`${at}/backups/${backup + 9}/galaxy`, { name: 'X' })).status, 404);
  const before = count(db, 'galaxies');
  const { status, body } = await open(editor, 'Mine');
  assert.equal(status, 201);
  assert.equal(body.galaxy.role, 'owner');
  assert.equal(count(db, 'galaxies'), before + 1);
  // A backup of the copy, and one of that, keep the names.
  const there = `/api/galaxies/${body.galaxy.id}`;
  const second = (await editor.post(`${there}/backups`, {})).body.backup.id;
  const again = (await editor.post(`${there}/backups/${second}/galaxy`, { name: 'Mine too' })).body.galaxy.id;
  const names = db.prepare('SELECT author_name FROM comments WHERE galaxy_id = ? ORDER BY id').pluck();
  assert.deepEqual(names.all(again), [null, 'owner']);
  assert.deepEqual(names.all(again), names.all(body.galaxy.id));
  assert.deepEqual(
    db.prepare('SELECT v.edited_by FROM star_versions v JOIN stars s ON s.id = v.star_id WHERE s.galaxy_id = ? ORDER BY v.id').pluck().all(again),
    db.prepare('SELECT v.edited_by FROM star_versions v JOIN stars s ON s.id = v.star_id WHERE s.galaxy_id = ? ORDER BY v.id').pluck().all(body.galaxy.id),
  );
});

test('nobody owns more than 100 galaxies this way either, and a second one at the same time waits', async (t) => {
  const { db, owner, open, idOf } = await started(t);
  const both = await Promise.all([open(owner, 'One'), open(owner, 'Two')]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [201, 409]);
  const mine = db.prepare("SELECT count(*) FROM crew WHERE user_id = ? AND role = 'owner'").pluck();
  for (let n = mine.get(idOf('owner')); n < 100; n += 1) assert.equal((await owner.post('/api/galaxies', { name: `Galaxy ${n}` })).status, 201);
  const refused = await open();
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /already own 100/);
});

test('when it fails halfway nothing stays, not in the list and not on the disk', async (t) => {
  const { db, owner, open, docs, picturesDir, galaxy, purgeDeleted } = await started(t);
  const tables = ['galaxies', 'stars', 'sectors', 'comments', 'star_versions', 'pictures', 'crew'];
  const before = tables.map((table) => count(db, table));
  const { newDoc } = docs;
  t.mock.method(console, 'error', () => {});
  docs.newDoc = (text) => { if (text.startsWith('Orange')) throw new Error('The disk is full.'); return newDoc(text); };
  assert.equal((await open()).status, 500);
  docs.newDoc = newDoc;
  await purgeDeleted();
  assert.deepEqual(tables.map((table) => count(db, table)), before);
  assert.deepEqual(fs.readdirSync(picturesDir).filter((name) => /^\d+$/.test(name)), [String(galaxy)]);
  assert.equal((await owner.get('/api/galaxies')).body.galaxies.length, 1);
  assert.equal((await open()).status, 201, 'and it can be tried again');
});

test('a galaxy that was being made when the server stopped is gone after a start', async (t) => {
  const { db, tree, owner, idOf, at, picturesDir } = await started(t);
  const half = Number(db.prepare("INSERT INTO galaxies (name, created_at, deleted_at) VALUES ('Half', '2026-12-17T09:00:00Z', '2026-12-17T09:00:00Z')").run().lastInsertRowid);
  tree.addAll(half, idOf('owner'), Array.from({ length: 2000 }, (_, i) => ({ path: [], title: `Star ${i}`, body: `Text ${i} `.repeat(200) })));
  await owner.del(at); // deleted by its owner: that one stays
  const before = count(db, 'galaxies');
  const { close, purgeDeleted } = createHelios({ db, secret: 'test', picturesDir });
  assert.ok(db.prepare('SELECT count(*) FROM stars WHERE galaxy_id = ?').pluck().get(half) > 0, 'a large one does not keep people waiting for the start');
  await purgeDeleted();
  close();
  assert.equal(count(db, 'galaxies'), before - 1);
  assert.equal((await owner.get('/api/galaxies/deleted')).body.galaxies.length, 1);
});

test('a script with a token makes and compares backups, and puts a star back, but never a galaxy', async (t) => {
  const { db, owner, at, galaxy, titan, backup } = await started(t);
  const { body } = await owner.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: 90, password: 'correct horse' });
  const script = { authorization: `Bearer ${body.secret}` };
  const before = count(db, 'galaxies');
  assert.equal((await owner.post(`${at}/backups`, { name: 'By a script' }, script)).status, 201);
  assert.equal((await owner.get(`${at}/backups/${backup}`, script)).status, 200);
  assert.equal((await owner.post(`${at}/backups/${backup}/restore`, { star: titan }, script)).status, 200);
  assert.equal((await owner.post(`${at}/backups/${backup}/restore`, { everything: true }, script)).status, 403);
  assert.equal((await owner.del(`${at}/backups/${backup}`, script)).status, 403);
  const refused = await owner.post(`${at}/backups/${backup}/galaxy`, { name: 'X' }, script);
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /token/);
  assert.equal(count(db, 'galaxies'), before);
});
