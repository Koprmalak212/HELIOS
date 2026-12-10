import assert from 'node:assert/strict';
import { test } from 'node:test';
import { galaxyLayout, orbitLayout, ringsAround } from '../client/js/galaxy/map-layout.js';
import { crewed } from './helpers.js';

test('the map has every link once, the tags in order, and only for the crew', async (t) => {
  const { db, owner, viewer, outsider, at, tree, galaxy } = await crewed(t);
  const id = (title) => db.prepare('SELECT id FROM stars WHERE title = ?').pluck().get(title);
  tree.addAll(galaxy, 1, [
    { path: [], title: 'Io', body: '[[Jupiter]], [[Jupiter]] again, [[Io]] itself and [[Nowhere]]. #moon #hot' },
    { path: ['Planets'], title: 'Jupiter', body: '[[Io]] is a moon. #planet' },
    { path: [], title: 'Alone', body: 'No links, no tags.' },
  ]);
  const { body } = await viewer.get(`${at}/map`);
  assert.deepEqual(body, { stars: [{ id: id('Io'), tags: ['moon', 'hot'] }, { id: id('Jupiter'), tags: ['planet'] }], links: [[id('Io'), id('Jupiter')]] });
  assert.equal((await outsider.get(`${at}/map`)).status, 404);
  assert.equal((await owner.get(`${at}/map`)).status, 200);
});

/** A galaxy with so many stars, of which every fourth has no sector. */
function galaxyOf(count) {
  const nodes = Array.from({ length: count }, (_, id) => ({ id, group: id % 4 ? id % 4 : null, links: 0 }));
  const links = [];
  for (let i = 1; i < count; i += 1) {
    const link = { source: nodes[i], target: nodes[Math.floor(i / 3)] };
    links.push(link);
    link.source.links += 1;
    link.target.links += 1;
  }
  return { nodes, links };
}

test('the galaxy view comes to rest, with no star on top of another', () => {
  for (const count of [1, 2, 40, 600]) {
    const { nodes, links } = galaxyOf(count);
    const simulation = galaxyLayout(nodes, links);
    for (let ticks = 0; simulation.alpha() > simulation.alphaMin(); ticks += 1) {
      assert.ok(ticks < 600);
      simulation.tick();
    }
    assert.ok(nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)));
    for (const a of nodes) for (const b of nodes) if (a.id < b.id) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 5, `${a.id} and ${b.id} of ${count}`);
  }
});

test('the orbit view has linked stars on the first ring and theirs on the second', () => {
  const nodes = ['sun', 'a', 'b', 'c', 'far', 'alone'].map((id) => ({ id, group: null }));
  const [sun, a, b, c, far, alone] = nodes;
  const neighbours = new Map(nodes.map((node) => [node, new Set()]));
  for (const [one, other] of [[sun, a], [sun, b], [a, b], [a, c], [c, far]]) {
    neighbours.get(one).add(other);
    neighbours.get(other).add(one);
  }
  assert.deepEqual(ringsAround(sun, neighbours), [[a, b], [c]]);
  const { rings, nodes: shown } = orbitLayout(sun, neighbours);
  assert.deepEqual(new Set(shown), new Set([sun, a, b, c]));
  assert.deepEqual([sun, a, b, c].map((node) => node.orbit.distance), [0, rings[0], rings[0], rings[1]]);
  assert.ok(rings[1] > rings[0]);
  // c is only linked to a, so it is on the same side.
  assert.ok(Math.cos(c.orbit.angle - a.orbit.angle) > 0.9);
  assert.deepEqual(orbitLayout(alone, neighbours).nodes, [alone]);
});
