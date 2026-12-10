import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

/** A galaxy with stars written in it: write({ 'Moons/Titan': 'text' }) returns their ids by title. */
async function written(t, options) {
  const crew = await crewed(t, options);
  const { base, editor, galaxy, at } = crew;
  const tab = await connect(base, editor, galaxy);
  const ids = {};
  const sectors = {};
  async function write(notes) {
    for (const [path, body] of Object.entries(notes)) {
      const [title, sector] = path.split('/').toReversed();
      if (sector) sectors[sector] ??= (await editor.post(`${at}/sectors`, { name: sector, parentId: null })).body.id;
      ids[path] = (await editor.post(`${at}/stars`, { title, sectorId: sectors[sector] ?? null })).body.id;
      const { text } = await tab.open(ids[path]);
      const saves = tab.messages.filter((message) => message.type === 'saved').length;
      if (!body) continue;
      text.insert(0, body);
      await tab.until(() => tab.messages.filter((message) => message.type === 'saved').length > saves, 'the save');
    }
  }
  const star = async (path) => (await editor.get(`${at}/stars/${ids[path]}`)).body;
  return { ...crew, tab, ids, sectors, write, star, rename: (path, title, sectorId = null) => editor.put(`${at}/stars/${ids[path]}`, { title, sectorId }) };
}

test('backlinks show which stars point here, and why', async (t) => {
  const { write, star, ids } = await written(t);
  await write({ Titan: 'Itself: [[Titan]]', Saturn: 'Intro\n\n- **Largest** moon: [[titan|Titan]], [[Titan]] again', Huygens: 'Landed on [[Titan#Surface]].', Io: 'Nothing here, `[[Titan]]`' });
  assert.deepEqual((await star('Titan')).backlinks, [
    { id: ids.Huygens, title: 'Huygens', context: 'Landed on Titan › Surface.' },
    { id: ids.Saturn, title: 'Saturn', context: 'Largest moon: Titan, Titan again' },
  ]);
  assert.deepEqual((await star('Huygens')).links, [{ target: 'titan', star: ids.Titan }]);
});

test('a link to nothing leads to the star once somebody lights it', async (t) => {
  const { write, star, ids, editor, at } = await written(t);
  await write({ Saturn: 'See [[Rings]] and [[Deep/Er/Place]]' });
  assert.deepEqual((await star('Saturn')).links.map((link) => link.star), [null, null]);
  const followed = await editor.post(`${at}/follow`, { target: 'Rings', from: ids.Saturn });
  assert.equal(followed.status, 201);
  assert.deepEqual((await editor.post(`${at}/follow`, { target: 'rings', from: ids.Saturn })).body, { id: followed.body.id, isNew: false });
  const place = (await editor.post(`${at}/follow`, { target: 'Deep/Er/Place', from: ids.Saturn })).body.id;
  assert.deepEqual((await star('Saturn')).links.map((link) => link.star), [place, followed.body.id]);
  assert.deepEqual((await editor.get(at)).body.sectors.map((sector) => sector.name), ['Deep', 'Er']);
  assert.equal((await editor.post(`${at}/follow`, { target: 'a:b', from: ids.Saturn })).status, 400);
  // Deleting it makes the link lead nowhere again.
  await editor.del(`${at}/stars/${place}`);
  assert.equal((await star('Saturn')).links[0].star, null);
});

test('renaming a star rewrites the links to it, also in a note that is open', async (t) => {
  const { write, star, rename, tab, ids } = await written(t);
  await write({ Titan: '', Saturn: 'Moon: [[Titan]], [[titan#Lakes|lakes]] and `[[Titan]]`' });
  const open = await tab.open(ids.Saturn);
  assert.equal((await rename('Titan', 'Titan VI')).status, 204);
  await open.says('Moon: [[Titan VI]], [[Titan VI#Lakes|lakes]] and `[[Titan]]`');
  assert.equal((await star('Saturn')).star.body, 'Moon: [[Titan VI]], [[Titan VI#Lakes|lakes]] and `[[Titan]]`');
  assert.equal((await star('Titan')).backlinks.length, 1);
});

test('links stay with their star when another one gets the same title', async (t) => {
  const { write, star, rename, ids, sectors, editor, at } = await written(t);
  await write({ 'Planets/Mercury': '', Notes: 'The planet [[Mercury]]' });
  // Higher in the tree, so the bare title would lead to this one from now on.
  await write({ Mercury: 'The metal' });
  assert.equal((await star('Notes')).star.body, 'The planet [[Planets/Mercury]]');
  assert.deepEqual((await star('Notes')).links, [{ target: 'planets/mercury', star: ids['Planets/Mercury'] }]);
  // Renaming the sector changes the path in the link.
  await editor.put(`${at}/sectors/${sectors.Planets}`, { name: 'Worlds', parentId: null });
  assert.equal((await star('Notes')).star.body, 'The planet [[Worlds/Mercury]]');
  assert.equal((await rename('Planets/Mercury', 'Mercury I')).status, 204);
  assert.deepEqual((await star('Notes')).links.map((link) => link.star), [ids['Planets/Mercury']]);
});

test('tags are listed with their stars, nested ones included', async (t) => {
  const { write, ids, editor, outsider, elsewhere, at } = await written(t);
  await write({ Titan: '#moon/ice', Io: '#Moon #fire', Sun: '#fire #moonlight' });
  assert.deepEqual((await editor.get(`${at}/tags`)).body.tags, [{ tag: 'fire', stars: 2 }, { tag: 'moon', stars: 1 }, { tag: 'moon/ice', stars: 1 }, { tag: 'moonlight', stars: 1 }]);
  const tagged = async (tag) => (await editor.get(`${at}/tagged?tag=${encodeURIComponent(tag)}`)).body.stars.toSorted();
  assert.deepEqual(await tagged('moon'), [ids.Titan, ids.Io]);
  assert.deepEqual(await tagged('moon/ice'), [ids.Titan]);
  assert.deepEqual(await tagged('%'), []);
  assert.deepEqual((await outsider.get(`/api/galaxies/${elsewhere}/tags`)).body.tags, []);
  for (const path of ['tags', 'tagged?tag=moon', 'search?q=fire']) assert.equal((await outsider.get(`${at}/${path}`)).status, 404);
});

test('search looks in titles and text, and only in this galaxy', async (t) => {
  const { write, ids, editor, outsider, elsewhere, at } = await written(t);
  await write({ Titan: 'A moon with lakes of methane', Methane: 'CH4', Café: 'Crème brûlée "quoted" AND (more' });
  const search = async (q) => (await editor.get(`${at}/search?q=${encodeURIComponent(q)}`)).body.results;
  // A title counts for more than a mention.
  assert.deepEqual((await search('methane')).map((result) => result.id), [ids.Methane, ids.Titan]);
  assert.deepEqual((await search('lake meth'))[0].snippet, [{ text: 'A moon with ' }, { text: 'lakes', isFound: true }, { text: ' of ' }, { text: 'methane', isFound: true }]);
  assert.deepEqual((await search('creme cafe')).map((result) => result.id), [ids.Café]);
  for (const odd of ['"', '" OR 1', 'NEAR(', '*', 'title:titan^', "'; DROP TABLE stars; --", '', '   ']) assert.ok(Array.isArray(await search(odd)), odd);
  assert.deepEqual((await search('moon OR methane')).map((result) => result.id), []);
  assert.deepEqual((await outsider.get(`/api/galaxies/${elsewhere}/search?q=methane`)).body.results, []);
});

test('the daily star is one per date of the user, and lit once', async (t) => {
  // 23:30 UTC on the 9th is already the 10th in Amsterdam.
  const { editor, owner, viewer, at } = await written(t, { now: () => new Date('2026-12-09T23:30:00Z') });
  assert.equal((await viewer.post(`${at}/today`)).status, 403);
  const first = await editor.post(`${at}/today`);
  assert.equal(first.status, 201);
  assert.deepEqual((await owner.post(`${at}/today`)).body, { id: first.body.id, isNew: false });
  assert.equal((await viewer.post(`${at}/today`)).body.id, first.body.id);
  const { stars, sectors } = (await editor.get(at)).body;
  assert.deepEqual(stars, [{ id: first.body.id, sectorId: sectors[0].id, title: '2026-12-10' }]);
  assert.equal(sectors[0].name, 'Daily');
});
