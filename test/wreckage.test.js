import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

const DAY = 86_400_000;

/** A crew with a clock the test can move, and a few stars written by the editor. */
async function started(t, options = {}) {
  const clock = { at: Date.parse('2026-12-11T12:00:00Z') };
  const crew = await crewed(t, { now: () => new Date(clock.at), ...options });
  const editorId = crew.db.prepare("SELECT id FROM users WHERE email = 'editor@example.com'").pluck().get();
  const add = (stars) => crew.tree.addAll(crew.galaxy, editorId, stars);
  const wrecks = async (user = crew.editor) => (await user.get(`${crew.at}/wreckage`)).body.wrecks;
  const tree = async () => (await crew.editor.get(crew.at)).body;
  const star = async (id) => (await crew.editor.get(`${crew.at}/stars/${id}`)).body;
  return { ...crew, clock, add, wrecks, tree, star };
}

async function exported(base, user, at) {
  const response = await fetch(`${base}${at}/export`, { headers: { cookie: user.cookie } });
  return Object.keys(unzipSync(new Uint8Array(await response.arrayBuffer())));
}

test('a deleted star is in Wreckage and nowhere else', async (t) => {
  const { base, editor, at, add, wrecks, tree, star, clock } = await started(t);
  const [titan, saturn] = add([{ path: [], title: 'Titan', body: 'About #moon' }, { path: [], title: 'Saturn', body: 'See [[Titan]]' }]);
  assert.equal((await star(saturn)).links[0].star, titan);

  assert.equal((await editor.del(`${at}/stars/${titan}`)).status, 204);

  const [wreck, ...more] = await wrecks();
  assert.equal(more.length, 0);
  assert.equal(wreck.kind, 'star');
  assert.equal(wreck.name, 'Titan');
  assert.equal(wreck.stars, 1);
  assert.deepEqual(wreck.path, []);
  assert.equal(wreck.deletedBy, 'editor');
  assert.equal(wreck.deletedAt, new Date(clock.at).toISOString());
  assert.equal(Date.parse(wreck.expiresAt) - Date.parse(wreck.deletedAt), 30 * DAY);

  assert.equal((await editor.get(`${at}/stars/${titan}`)).status, 404);
  assert.deepEqual((await tree()).stars.map((one) => one.title), ['Saturn']);
  assert.deepEqual((await editor.get(`${at}/search?q=About`)).body.results, []);
  assert.deepEqual((await editor.get(`${at}/tags`)).body.tags, []);
  assert.deepEqual((await editor.get(`${at}/map`)).body.links, []);
  assert.equal((await star(saturn)).links[0].star, null);
  assert.deepEqual(await exported(base, editor, at), ['Saturn.md']);
});

test('a deleted sector is one wreck with everything in it', async (t) => {
  const { editor, at, add, wrecks, tree } = await started(t);
  add([{ path: ['Outer', 'Inner'], title: 'Deep', body: '' }, { path: ['Outer'], title: 'Near', body: '' }, { path: [], title: 'Safe', body: '' }]);
  const outer = (await tree()).sectors.find((sector) => sector.name === 'Outer').id;

  assert.equal((await editor.del(`${at}/sectors/${outer}`)).status, 204);

  const list = await wrecks();
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'sector');
  assert.equal(list[0].name, 'Outer');
  assert.equal(list[0].stars, 2);
  const after = await tree();
  assert.deepEqual(after.sectors, []);
  assert.deepEqual(after.stars.map((one) => one.title), ['Safe']);
});

test('a deleted star says where it was', async (t) => {
  const { editor, at, add, wrecks } = await started(t);
  const [titan] = add([{ path: ['Planets', 'Saturn'], title: 'Titan', body: '' }]);
  await editor.del(`${at}/stars/${titan}`);
  assert.deepEqual((await wrecks())[0].path, ['Planets', 'Saturn']);
});

test('delete forever removes a wreck', async (t) => {
  const { editor, at, add, wrecks } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: '' }]);
  await editor.del(`${at}/stars/${titan}`);
  const [{ id }] = await wrecks();

  assert.equal((await editor.del(`${at}/wreckage/${id}`)).status, 204);
  assert.deepEqual(await wrecks(), []);
  assert.equal((await editor.del(`${at}/wreckage/${id}`)).status, 404);
});

test('the purge removes what is older than 30 days', async (t) => {
  const { editor, at, add, wrecks, clock, purgeWreckage } = await started(t);
  const [old, young] = add([{ path: [], title: 'Old', body: '' }, { path: [], title: 'Young', body: '' }]);
  await editor.del(`${at}/stars/${old}`);
  clock.at += 20 * DAY;
  await editor.del(`${at}/stars/${young}`);
  clock.at += 11 * DAY;

  assert.equal(purgeWreckage(), 1);
  assert.deepEqual((await wrecks()).map((wreck) => wreck.name), ['Young']);
});

test('a purge that fails leaves the server running and says why', async (t) => {
  const { db, purgeWreckage } = await started(t);
  const warn = t.mock.method(console, 'warn', () => {});
  db.pragma('query_only = ON');

  assert.doesNotThrow(() => purgeWreckage());
  db.pragma('query_only = OFF');
  assert.match(warn.mock.calls[0].arguments.join(' '), /Wreckage/);
});

test('only editors and owners reach Wreckage', async (t) => {
  const { owner, viewer, outsider, at, add, wrecks, elsewhere } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: '' }]);
  await owner.del(`${at}/stars/${titan}`);
  const [{ id }] = await wrecks(owner);

  assert.equal((await viewer.get(`${at}/wreckage`)).status, 403);
  assert.equal((await viewer.post(`${at}/wreckage/${id}/restore`)).status, 403);
  assert.equal((await viewer.del(`${at}/wreckage/${id}`)).status, 403);
  assert.equal((await outsider.get(`${at}/wreckage`)).status, 404);
  // A wreck of this galaxy cannot be reached through another one.
  assert.equal((await outsider.del(`/api/galaxies/${elsewhere}/wreckage/${id}`)).status, 404);
  assert.equal((await outsider.post(`/api/galaxies/${elsewhere}/wreckage/${id}/restore`)).status, 404);
  assert.equal((await wrecks(owner)).length, 1);
});

test('text typed just before the delete is kept', async (t) => {
  const { base, db, editor, owner, galaxy, at, add } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: '' }]);
  const tab = await connect(base, editor, galaxy);
  const note = await tab.open(titan);
  note.text.insert(0, 'Last words');
  // The server has the change, but has not saved it yet.
  await new Promise((done) => { setTimeout(done, 50); });

  await owner.del(`${at}/stars/${titan}`);

  assert.equal(db.prepare('SELECT body FROM wreck_stars WHERE id = ?').pluck().get(titan), 'Last words');
  tab.close();
});

test('deleting the galaxy removes its wreckage', async (t) => {
  const { db, owner, at, add } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: '' }]);
  await owner.del(`${at}/stars/${titan}`);
  assert.equal(db.prepare('SELECT count(*) FROM wrecks').pluck().get(), 1);

  assert.equal((await owner.del(at)).status, 204);
  assert.equal((await owner.del(at.replace('galaxies', 'galaxies/deleted'))).status, 204);
  assert.equal(db.prepare('SELECT count(*) FROM wrecks').pluck().get(), 0);
  assert.equal(db.prepare('SELECT count(*) FROM wreck_stars').pluck().get(), 0);
});

/* Restoring */

const restore = (user, at, id) => user.post(`${at}/wreckage/${id}/restore`);

test('a restored star comes back as it was', async (t) => {
  const { base, editor, galaxy, at, add, wrecks, star, tree } = await started(t);
  const [titan, saturn] = add([{ path: ['Moons'], title: 'Titan', body: 'First' }, { path: [], title: 'Saturn', body: 'See [[Titan]]' }]);
  const tab = await connect(base, editor, galaxy);
  const note = await tab.open(titan);
  note.text.delete(0, note.text.length);
  note.text.insert(0, 'About #moon');
  await tab.until(() => tab.last('saved'), 'the save');
  tab.close();
  await editor.post(`${at}/stars/${titan}/versions`);
  const versions = (await editor.get(`${at}/stars/${titan}/versions`)).body.versions;
  assert.equal(versions.length, 2);
  const moons = (await tree()).sectors[0].id;

  await editor.del(`${at}/stars/${titan}`);
  const [{ id }] = await wrecks();
  const restored = await restore(editor, at, id);

  assert.equal(restored.status, 200);
  assert.deepEqual(restored.body, { stars: [titan], sectorId: moons, renamedTo: null, isAtTop: false });
  const back = await star(titan);
  assert.equal(back.star.title, 'Titan');
  assert.equal(back.star.sectorId, moons);
  assert.equal(back.star.body, 'About #moon');
  assert.deepEqual(back.tags, ['moon']);
  assert.deepEqual((await editor.get(`${at}/stars/${titan}/versions`)).body.versions, versions);
  assert.equal((await star(saturn)).links[0].star, titan);
  assert.deepEqual((await editor.get(`${at}/search?q=About`)).body.results.map((result) => result.id), [titan]);
  assert.deepEqual(await wrecks(), []);
});

test('a restored title that is taken gets a number', async (t) => {
  const { editor, at, add, wrecks, star } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: 'Old' }]);
  await editor.del(`${at}/stars/${titan}`);
  add([{ path: [], title: 'Titan', body: 'New' }]);
  const [{ id }] = await wrecks();

  const { body } = await restore(editor, at, id);

  assert.equal(body.renamedTo, 'Titan 2');
  assert.equal((await star(titan)).star.title, 'Titan 2');
});

test('a long title that is taken still comes back', async (t) => {
  const { editor, at, add, wrecks, star } = await started(t);
  const long = 'A'.repeat(120);
  const [first] = add([{ path: [], title: long, body: '' }]);
  await editor.del(`${at}/stars/${first}`);
  add([{ path: [], title: long, body: '' }]);
  const [{ id }] = await wrecks();

  const { status, body } = await restore(editor, at, id);

  assert.equal(status, 200);
  assert.ok(body.renamedTo.length <= 120);
  assert.ok(body.renamedTo.endsWith(' 2'));
  assert.equal((await star(first)).star.title, body.renamedTo);
});

test('a star whose sector is gone comes back at the top, and the sector after it', async (t) => {
  const { editor, at, add, wrecks, tree, star } = await started(t);
  const [titan, rhea] = add([{ path: ['Moons'], title: 'Titan', body: '' }, { path: ['Moons'], title: 'Rhea', body: '' }]);
  const moons = (await tree()).sectors[0].id;
  await editor.del(`${at}/stars/${titan}`);
  await editor.del(`${at}/sectors/${moons}`);
  const [sectorWreck, starWreck] = await wrecks();
  assert.equal(sectorWreck.stars, 1);

  const first = (await restore(editor, at, starWreck.id)).body;
  assert.deepEqual(first, { stars: [titan], sectorId: null, renamedTo: null, isAtTop: true });

  const second = (await restore(editor, at, sectorWreck.id)).body;
  // Moons was at the top already, so that is where it was.
  assert.deepEqual(second, { stars: [rhea], sectorId: moons, renamedTo: null, isAtTop: false });
  assert.equal((await star(rhea)).star.sectorId, moons);
  assert.equal((await star(titan)).star.sectorId, null);
});

test('a restored sector brings back everything in it', async (t) => {
  const { editor, at, add, wrecks, tree } = await started(t);
  const [deep, near] = add([{ path: ['Outer', 'Inner'], title: 'Deep', body: 'In [[Near]]' }, { path: ['Outer'], title: 'Near', body: '' }]);
  const before = await tree();
  const outer = before.sectors.find((sector) => sector.name === 'Outer').id;
  await editor.del(`${at}/sectors/${outer}`);
  const [{ id }] = await wrecks();

  const { body } = await restore(editor, at, id);

  assert.deepEqual(body, { stars: [deep, near], sectorId: outer, renamedTo: null, isAtTop: false });
  const after = await tree();
  const byId = (list) => Object.fromEntries(list.map((item) => [item.id, item]));
  assert.deepEqual(byId(after.sectors), byId(before.sectors));
  assert.deepEqual(byId(after.stars), byId(before.stars));
  assert.equal((await editor.get(`${at}/stars/${deep}`)).body.links[0].star, near);
});

test('a wreck can be restored or deleted only once', async (t) => {
  const { editor, owner, at, add, wrecks, tree } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: '' }]);
  await editor.del(`${at}/stars/${titan}`);
  const [{ id }] = await wrecks();

  const results = await Promise.all([restore(editor, at, id), owner.del(`${at}/wreckage/${id}`), restore(owner, at, id)]);

  assert.deepEqual(results.map((result) => result.status).toSorted(), [200, 404, 404]);
  assert.deepEqual((await tree()).stars.map((one) => one.id), [titan]);
  assert.deepEqual(await wrecks(), []);
});

test('a restored star opens again over the live connection', async (t) => {
  const { base, editor, galaxy, at, add, wrecks } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: 'Back again' }]);
  await editor.del(`${at}/stars/${titan}`);
  const tab = await connect(base, editor, galaxy);
  tab.say({ type: 'open', star: titan });
  assert.deepEqual(await tab.until(() => tab.last('gone')), { type: 'gone', star: titan });

  const [{ id }] = await wrecks();
  await restore(editor, at, id);

  const note = await tab.open(titan);
  await note.says('Back again');
  tab.close();
});

test('a restore that would make the galaxy too full is refused', async (t) => {
  const { editor, at, add, wrecks, tree } = await started(t, { maxStars: 2 });
  const [titan] = add([{ path: [], title: 'Titan', body: '' }]);
  await editor.del(`${at}/stars/${titan}`);
  add([{ path: [], title: 'Rhea', body: '' }, { path: [], title: 'Dione', body: '' }]);
  const [{ id }] = await wrecks();

  const { status, body } = await restore(editor, at, id);

  assert.equal(status, 400);
  assert.equal(body.error, 'A galaxy holds at most 2 stars.');
  assert.equal((await tree()).stars.length, 2);
  assert.equal((await wrecks()).length, 1);
});

/* Links stay with their stars across a delete and a restore */

test('a restored star keeps leading to the stars it linked to', async (t) => {
  const { editor, at, add, wrecks, star } = await started(t);
  const [titan, saturn] = add([{ path: [], title: 'Titan', body: 'See [[Saturn]]' }, { path: [], title: 'Saturn', body: '' }]);
  await editor.del(`${at}/stars/${titan}`);
  await editor.put(`${at}/stars/${saturn}`, { title: 'Saturn VI', sectorId: null });
  add([{ path: [], title: 'Saturn', body: 'Another one' }]);
  const [{ id }] = await wrecks();

  await restore(editor, at, id);

  const back = await star(titan);
  assert.equal(back.links[0].star, saturn);
  assert.equal(back.star.body, 'See [[Saturn VI]]');
});

test('links inside a sector that comes back under another name keep their star', async (t) => {
  const { editor, at, add, wrecks, tree, star } = await started(t);
  const [titan, rhea] = add([{ path: ['Moons'], title: 'Titan', body: '' }, { path: ['Moons'], title: 'Rhea', body: 'Near [[Moons/Titan]]' }]);
  const moons = (await tree()).sectors[0].id;
  await editor.del(`${at}/sectors/${moons}`);
  add([{ path: ['Moons'], title: 'Titan', body: 'The new one' }]);
  const [{ id }] = await wrecks();

  const { body } = await restore(editor, at, id);

  assert.equal(body.renamedTo, 'Moons 2');
  assert.equal((await star(rhea)).links[0].star, titan);
});

test('links that pointed at a restored star point at it again', async (t) => {
  const { editor, at, add, wrecks, star } = await started(t);
  const [near, far, saturn] = add([
    { path: ['Near'], title: 'Titan', body: '' }, { path: ['Far'], title: 'Titan', body: '' }, { path: ['Near'], title: 'Saturn', body: 'See [[Titan]]' }]);
  assert.equal((await star(saturn)).links[0].star, near);
  await editor.del(`${at}/stars/${near}`);
  assert.equal((await star(saturn)).links[0].star, far);
  const [{ id }] = await wrecks();

  await restore(editor, at, id);

  const after = await star(saturn);
  assert.equal(after.links[0].star, near);
  assert.equal(after.star.body, 'See [[Titan]]');
});

test('a link that was changed while its star was in Wreckage stays as it is', async (t) => {
  const { editor, at, add, wrecks, star } = await started(t);
  const [titan, saturn] = add([{ path: [], title: 'Titan', body: '' }, { path: [], title: 'Saturn', body: 'See [[Titan]]' }]);
  await editor.del(`${at}/stars/${titan}`);
  const [replacement] = add([{ path: [], title: 'Titan', body: 'The new one' }]);
  assert.equal((await star(saturn)).links[0].star, replacement);
  const [{ id }] = await wrecks();

  const { body } = await restore(editor, at, id);

  assert.equal(body.renamedTo, 'Titan 2');
  const after = await star(saturn);
  assert.equal(after.links[0].star, replacement);
  assert.equal(after.star.body, 'See [[Titan]]');
});

test('a sector that would be too deep where it was comes back at the top', async (t) => {
  const { editor, at, add, wrecks, tree } = await started(t);
  // B holds ten more levels, so it reaches level 12 under A.
  add([{ path: ['A', 'B', ...Array.from({ length: 10 }, (_, i) => `L${i}`)], title: 'Deep', body: '' }]);
  const sectors = (await tree()).sectors;
  const [a, b] = ['A', 'B'].map((name) => sectors.find((sector) => sector.name === name).id);
  await editor.del(`${at}/sectors/${b}`);
  const z = (await editor.post(`${at}/sectors`, { name: 'Z', parentId: null })).body.id;
  await editor.put(`${at}/sectors/${a}`, { name: 'A', parentId: z });
  const [{ id }] = await wrecks();

  const { status, body } = await restore(editor, at, id);

  assert.equal(status, 200);
  assert.equal(body.isAtTop, true);
  assert.equal((await tree()).sectors.find((sector) => sector.id === b).parentId, null);
});
