import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

const names = (list) => list.map((item) => item.title ?? item.name).toSorted();

test('an editor builds a tree of sectors and stars', async (t) => {
  const { editor, viewer, at } = await crewed(t);
  const planets = (await editor.post(`${at}/sectors`, { name: 'Planets', parentId: null })).body.id;
  const moons = (await editor.post(`${at}/sectors`, { name: 'Moons', parentId: planets })).body.id;
  const titan = (await editor.post(`${at}/stars`, { title: 'Titan', sectorId: moons })).body.id;
  assert.equal((await editor.post(`${at}/stars`, { title: 'Sun', sectorId: null })).status, 201);

  const { body } = await viewer.get(at);
  assert.equal(body.galaxy.role, 'viewer');
  assert.deepEqual(names(body.sectors), ['Moons', 'Planets']);
  assert.deepEqual(body.stars.find((star) => star.id === titan), { id: titan, sectorId: moons, title: 'Titan' });

  await editor.put(`${at}/stars/${titan}`, { title: 'Titan, moon of Saturn', sectorId: null });
  await editor.put(`${at}/sectors/${moons}`, { name: 'Satellites', parentId: null });
  const after = (await viewer.get(at)).body;
  assert.deepEqual(after.stars.find((star) => star.id === titan), { id: titan, sectorId: null, title: 'Titan, moon of Saturn' });
  assert.deepEqual(after.sectors.find((sector) => sector.id === moons), { id: moons, parentId: null, name: 'Satellites' });

  assert.equal((await editor.del(`${at}/stars/${titan}`)).status, 204);
  assert.equal((await editor.get(`${at}/stars/${titan}`)).status, 404);
});

test('deleting a sector deletes everything in it and nothing else', async (t) => {
  const { editor, at } = await crewed(t);
  const outer = (await editor.post(`${at}/sectors`, { name: 'Outer', parentId: null })).body.id;
  const inner = (await editor.post(`${at}/sectors`, { name: 'Inner', parentId: outer })).body.id;
  await editor.post(`${at}/stars`, { title: 'Deep', sectorId: inner });
  await editor.post(`${at}/stars`, { title: 'Safe', sectorId: null });
  assert.equal((await editor.del(`${at}/sectors/${outer}`)).status, 204);
  const { sectors, stars } = (await editor.get(at)).body;
  assert.deepEqual(sectors, []);
  assert.deepEqual(names(stars), ['Safe']);
});

test('names are checked, and unique within their sector', async (t) => {
  const { editor, at } = await crewed(t);
  const star = (title, sectorId = null) => editor.post(`${at}/stars`, { title, sectorId });
  assert.equal((await star('Europa')).status, 201);
  assert.equal((await star('  EUROPA ')).status, 409);
  const moons = (await editor.post(`${at}/sectors`, { name: 'Moons', parentId: null })).body.id;
  assert.equal((await star('Europa', moons)).status, 201);
  for (const title of ['', '   ', 'a/b', 'a[b]', 'a#b', 'a|b', '.hidden', 'CON', 'x'.repeat(121), 5, null]) {
    assert.equal((await star(title)).status, 400, `title ${title}`);
  }
  assert.equal((await star('Io', 999)).status, 404);
});

test('a sector cannot be moved into itself or nested without end', async (t) => {
  const { editor, at } = await crewed(t);
  const ids = [null];
  for (let i = 0; i < 12; i += 1) ids.push((await editor.post(`${at}/sectors`, { name: `Level ${i}`, parentId: ids.at(-1) })).body.id);
  assert.equal((await editor.post(`${at}/sectors`, { name: 'Too deep', parentId: ids.at(-1) })).status, 400);
  assert.equal((await editor.put(`${at}/sectors/${ids[1]}`, { name: 'Level 0', parentId: ids[1] })).status, 400);
  assert.equal((await editor.put(`${at}/sectors/${ids[1]}`, { name: 'Level 0', parentId: ids[3] })).status, 400);
  const other = (await editor.post(`${at}/sectors`, { name: 'Other', parentId: null })).body.id;
  assert.equal((await editor.put(`${at}/sectors/${ids[1]}`, { name: 'Level 0', parentId: other })).status, 400);
});

test('viewers can read everything and change nothing', async (t) => {
  const { editor, viewer, at } = await crewed(t);
  const sector = (await editor.post(`${at}/sectors`, { name: 'Moons', parentId: null })).body.id;
  const star = (await editor.post(`${at}/stars`, { title: 'Io', sectorId: sector })).body.id;
  assert.equal((await viewer.get(`${at}/stars/${star}`)).status, 200);
  const before = (await editor.get(at)).body;
  for (const attempt of [
    viewer.post(`${at}/sectors`, { name: 'Mine', parentId: null }),
    viewer.put(`${at}/sectors/${sector}`, { name: 'Mine', parentId: null }),
    viewer.del(`${at}/sectors/${sector}`),
    viewer.post(`${at}/stars`, { title: 'Mine', sectorId: null }),
    viewer.post(`${at}/follow`, { target: 'Mine', from: star }),
    viewer.put(`${at}/stars/${star}`, { title: 'Mine', sectorId: null }),
    viewer.del(`${at}/stars/${star}`),
  ]) assert.equal((await attempt).status, 403);
  assert.deepEqual((await editor.get(at)).body, before);
});

test('an outsider reaches nothing, also not through a galaxy of their own', async (t) => {
  const { editor, outsider, at, elsewhere } = await crewed(t);
  const sector = (await editor.post(`${at}/sectors`, { name: 'Moons', parentId: null })).body.id;
  const star = (await editor.post(`${at}/stars`, { title: 'Io', sectorId: sector })).body.id;
  const own = `/api/galaxies/${elsewhere}`;
  const theirs = (await outsider.post(`${own}/stars`, { title: 'Theirs', sectorId: null })).body.id;
  for (const base of [at, own]) {
    for (const attempt of [
      outsider.get(`${base}/stars/${star}`),
      outsider.put(`${base}/stars/${star}`, { title: 'Stolen', sectorId: null }),
      outsider.del(`${base}/stars/${star}`),
      outsider.put(`${base}/sectors/${sector}`, { name: 'Stolen', parentId: null }),
      outsider.del(`${base}/sectors/${sector}`),
      outsider.post(`${base}/stars`, { title: 'Inside', sectorId: sector }),
      outsider.post(`${base}/sectors`, { name: 'Inside', parentId: sector }),
      outsider.post(`${base}/follow`, { target: 'New', from: star }),
      outsider.put(`${base}/stars/${theirs}`, { title: 'Theirs', sectorId: sector }),
    ]) assert.equal((await attempt).status, 404);
  }
  assert.equal((await outsider.get(at)).status, 404);
  assert.deepEqual(names((await editor.get(at)).body.stars), ['Io']);
});

test('what is typed is saved, and survives everybody leaving', async (t) => {
  const { base, editor, viewer, galaxy, at } = await crewed(t);
  const star = (await editor.post(`${at}/stars`, { title: 'Io', sectorId: null })).body.id;
  const tab = await connect(base, editor, galaxy);
  const { text } = await tab.open(star);
  text.insert(0, 'Volcanoes 🌋 everywhere');
  await tab.until(() => tab.last('saved'), 'the save');
  const saved = (await viewer.get(`${at}/stars/${star}`)).body.star;
  assert.equal(saved.body, 'Volcanoes 🌋 everywhere');
  assert.equal(saved.updatedBy, 'editor');
  text.insert(0, 'Many: ');
  tab.close();
  await tab.closed();
  const later = await connect(base, viewer, galaxy);
  await (await later.open(star)).says('Many: Volcanoes 🌋 everywhere');
});
