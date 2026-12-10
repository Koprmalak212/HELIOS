import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, formSectors, orbitLayout, ringsAround, SUN } from '../client/js/galaxy/map-layout.js';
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
  const nodes = Array.from({ length: count }, (_, id) => ({ id, group: id % 4 ? (id % 4) * (id % 3 ? 1 : 5) : null, links: 0 }));
  const links = [];
  for (let i = 1; i < count; i += 1) {
    const link = { source: nodes[i], target: nodes[Math.floor(i / 3)] };
    links.push(link);
    link.source.links += 1;
    link.target.links += 1;
  }
  return { nodes, links };
}
const placeOf = ({ body, x, y }) => {
  const angle = body.orbit.phase + body.slot;
  return [Math.cos(angle) * body.distance + x, Math.sin(angle) * body.distance + y];
};

test('in the galaxy view everything circles the sun, and nothing touches on the way', () => {
  for (const count of [1, 2, 3, 40, 600]) {
    const { nodes, links } = galaxyOf(count);
    const bodies = new Map();
    formSectors(nodes, links, bodies);
    const orbits = arrange(nodes, links, bodies);
    assert.equal(orbits.flatMap((orbit) => orbit.bodies).flatMap((body) => body.nodes).length, count);
    for (let time = 0; time < 400; time += 80) {
      for (const orbit of orbits) orbit.phase += (80 / orbit.period) * 2 * Math.PI;
      const places = nodes.map(placeOf);
      for (const [x, y] of places) assert.ok(Math.hypot(x, y) > SUN + 20, `a star of ${count} is in the sun`);
      places.forEach(([ax, ay], a) => places.slice(a + 1).forEach(([bx, by], b) => assert.ok(Math.hypot(ax - bx, ay - by) > 5, `${a} and ${a + 1 + b} of ${count}`)));
    }
  }
});

test('the galaxy view stays as it is, apart from what changed', () => {
  const { nodes, links } = galaxyOf(60);
  const bodies = new Map();
  const draw = (shown = nodes) => {
    formSectors(nodes, links, bodies);
    return arrange(shown, links.filter(({ source, target }) => shown.includes(source) && shown.includes(target)), bodies);
  };
  for (const orbit of draw()) orbit.phase += 1.3 * orbit.distance;
  const before = nodes.map(placeOf);
  const isSame = (node, i) => placeOf(node).every((value, axis) => Math.abs(value - before[i][axis]) < 0.01);
  draw();
  assert.ok(nodes.every(isSame));

  // A filter shows some of the stars, and they come closer to the sun.
  const some = nodes.filter((node) => node.group === 1);
  const [only, ...others] = draw(some);
  assert.equal(others.length, 0);
  assert.deepEqual(only.bodies.map((body) => body.key), [1]);

  // A star that goes to another sector only changes those two from within.
  draw();
  const inside = new Map(nodes.map((node) => [node, [node.x, node.y]]));
  const moved = nodes.find((node) => node.group === 1);
  moved.group = 2;
  draw();
  assert.equal(moved.body, bodies.get(2));
  for (const node of nodes) if (node.group !== 1 && node.group !== 2) assert.deepEqual([node.x, node.y], inside.get(node));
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
