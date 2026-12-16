import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_HEALTH } from '../src/server/routes/link-health.js';
import { client, crewed } from './helpers.js';

const ownerOf = (crew) => crew.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();

test('link health lists broken links, orphans and shared titles, for the whole crew', async (t) => {
  const crew = await crewed(t);
  const { editor, viewer, outsider, at } = crew;
  const [sun, io, moonA, moonB, alone, selfish, broken] = crew.tree.addAll(crew.galaxy, ownerOf(crew), [
    { path: [], title: 'Sun', body: 'See [[Io]], [[Moons/Titn|the orange one]] and [[TITN]].' },
    { path: ['Moons'], title: 'Io', body: 'Also [[titn#Lakes]] and [the old way](Gone.md). `[[Code]]` is no link.' },
    { path: ['Moons'], title: 'Notes', body: 'Around [[Sun]].' },
    { path: ['Planets'], title: 'notes', body: 'Around [[Sun]].' },
    { path: [], title: 'Alone', body: 'No links.' },
    { path: [], title: 'Selfish', body: 'Only [[Selfish]].' },
    { path: [], title: 'Broken', body: 'Only [[Nowhere?]].' },
  ]);
  const { status, body } = await viewer.get(`${at}/link-health`);
  assert.equal(status, 200);
  // The target is shown as it was written, the one that most stars ask for first.
  assert.equal(body.broken.total, 4);
  assert.deepEqual(body.broken.links[0], { target: 'TITN', stars: [io, sun], count: 2 });
  assert.deepEqual(body.broken.links.slice(1).map((link) => [link.target, link.stars, link.count]), [['Gone.md', [io], 1], ['Moons/Titn', [sun], 1], ['Nowhere?', [broken], 1]]);
  // A link to a star that is not there, or to itself, does not tie a star to the galaxy. This is what the Star Map hides.
  assert.deepEqual(body.orphans, { total: 3, stars: [alone, broken, selfish] });
  assert.deepEqual(body.duplicates, { total: 1, titles: [{ title: 'Notes', stars: [moonA, moonB] }] });
  assert.equal((await outsider.get(`${at}/link-health`)).status, 404);

  // Lighting the star mends its links.
  assert.equal((await editor.post(`${at}/follow`, { target: 'TITN', from: sun })).status, 201);
  const after = (await viewer.get(`${at}/link-health`)).body;
  assert.ok(!after.broken.links.some((link) => link.target === 'TITN'));
});

test('a healthy galaxy has nothing to list, and a script that reads can ask too', async (t) => {
  const crew = await crewed(t);
  const { editor, at } = crew;
  crew.tree.addAll(crew.galaxy, ownerOf(crew), [{ path: [], title: 'A', body: '[[B]]' }, { path: [], title: 'B', body: '' }]);
  const { body: made } = await editor.post('/api/tokens', { name: 'Reader', galaxyId: crew.galaxy, access: 'read', expiresInDays: 30, password: 'correct horse' });
  const found = await client(crew.base).get(`${at}/link-health`, { authorization: `Bearer ${made.secret}` });
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, { broken: { total: 0, links: [] }, orphans: { total: 0, stars: [] }, duplicates: { total: 0, titles: [] } });
});

test('a large galaxy gives the totals and the first of each', async (t) => {
  const crew = await crewed(t);
  const many = Array.from({ length: MAX_HEALTH + 20 }, (_, i) => ({ path: [], title: `Star ${i}`, body: `[[Missing ${i}]] and [[Everywhere]]` }));
  const ids = crew.tree.addAll(crew.galaxy, ownerOf(crew), many);
  const { body } = await crew.viewer.get(`${crew.at}/link-health`);
  assert.equal(body.broken.total, MAX_HEALTH + 21);
  assert.equal(body.broken.links.length, MAX_HEALTH);
  assert.equal(body.broken.links[0].target, 'Everywhere');
  assert.equal(body.broken.links[0].count, ids.length);
  assert.ok(body.broken.links[0].stars.length < 20, 'a few examples are enough');
  assert.equal(body.orphans.total, ids.length);
  assert.equal(body.orphans.stars.length, MAX_HEALTH);
});
