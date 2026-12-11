import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';

async function started(t) {
  const crew = await crewed(t);
  const ownerId = crew.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const add = (stars) => crew.tree.addAll(crew.galaxy, ownerId, stars);
  return { ...crew, add };
}

test('everybody pins their own stars, in the order they pinned them', async (t) => {
  const { owner, viewer, at, add } = await started(t);
  const [titan, rhea] = add([{ path: [], title: 'Titan', body: '' }, { path: ['Moons'], title: 'Rhea', body: '' }]);

  assert.equal((await viewer.put(`${at}/pins/${rhea}`)).status, 204);
  assert.equal((await viewer.put(`${at}/pins/${titan}`)).status, 204);
  assert.equal((await viewer.put(`${at}/pins/${rhea}`)).status, 204, 'pinning twice changes nothing');
  assert.deepEqual((await viewer.get(`${at}/pins`)).body.pins, [rhea, titan]);
  assert.deepEqual((await owner.get(`${at}/pins`)).body.pins, [], 'pins are personal');

  assert.equal((await viewer.del(`${at}/pins/${rhea}`)).status, 204);
  assert.deepEqual((await viewer.get(`${at}/pins`)).body.pins, [titan]);
});

test('only stars of the galaxy can be pinned, and at most 50', async (t) => {
  const { owner, outsider, at, add, elsewhere, galaxy } = await started(t);
  const stars = add(Array.from({ length: 51 }, (_, i) => ({ path: [], title: `Star ${i}`, body: '' })));

  assert.equal((await owner.put(`${at}/pins/999999`)).status, 404);
  assert.equal((await outsider.put(`/api/galaxies/${galaxy}/pins/${stars[0]}`)).status, 404);
  assert.equal((await outsider.put(`/api/galaxies/${elsewhere}/pins/${stars[0]}`)).status, 404);
  for (const star of stars.slice(0, 50)) assert.equal((await owner.put(`${at}/pins/${star}`)).status, 204);
  const full = await owner.put(`${at}/pins/${stars[50]}`);
  assert.equal(full.status, 400);
  assert.match(full.body.error, /50/);
});

test('a pinned star in Wreckage is not shown, and is pinned again after a restore', async (t) => {
  const { owner, at, add } = await started(t);
  const [titan, rhea] = add([{ path: [], title: 'Titan', body: '' }, { path: [], title: 'Rhea', body: '' }]);
  await owner.put(`${at}/pins/${titan}`);
  await owner.put(`${at}/pins/${rhea}`);

  await owner.del(`${at}/stars/${titan}`);
  assert.deepEqual((await owner.get(`${at}/pins`)).body.pins, [rhea]);

  const [wreck] = (await owner.get(`${at}/wreckage`)).body.wrecks;
  await owner.post(`${at}/wreckage/${wreck.id}/restore`);
  assert.deepEqual((await owner.get(`${at}/pins`)).body.pins, [titan, rhea]);
});

test('deleting a pinned star for good removes the pin', async (t) => {
  const { owner, db, at, add } = await started(t);
  const [titan] = add([{ path: [], title: 'Titan', body: '' }]);
  await owner.put(`${at}/pins/${titan}`);
  await owner.del(`${at}/stars/${titan}`);
  const [wreck] = (await owner.get(`${at}/wreckage`)).body.wrecks;
  await owner.del(`${at}/wreckage/${wreck.id}`);
  assert.equal(db.prepare('SELECT count(*) FROM pins').pluck().get(), 0);
});

test('pins of stars in Wreckage do not count toward the 50', async (t) => {
  const { owner, at, add } = await started(t);
  const stars = add(Array.from({ length: 51 }, (_, i) => ({ path: [], title: `Star ${i}`, body: '' })));
  for (const star of stars.slice(0, 50)) await owner.put(`${at}/pins/${star}`);
  await owner.del(`${at}/stars/${stars[0]}`);
  assert.equal((await owner.put(`${at}/pins/${stars[50]}`)).status, 204);
});
