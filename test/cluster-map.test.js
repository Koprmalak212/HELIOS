import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clusterLayout, DRAWN_EACH, drawnPairs, NAME_HEIGHT, radiusOf } from '../src/client/js/cluster-layout.js';

const galaxies = (...stars) => stars.map((count, i) => ({ id: i + 1, stars: count }));
const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

test('every galaxy fits on the Cluster Map, and none covers another', () => {
  for (const [width, height] of [[1100, 560], [360, 520]]) {
    for (const list of [galaxies(5), galaxies(0, 0), galaxies(14_402, 231, 47, 49, 0, 12), galaxies(...Array.from({ length: 30 }, (_, i) => i * 40))]) {
      const pairs = list.slice(1).map((galaxy) => ({ a: 1, b: galaxy.id, total: galaxy.id, topics: [] }));
      const places = [...clusterLayout(list, pairs, { width, height }).values()];
      assert.equal(places.length, list.length);
      for (const place of places) {
        assert.ok(Number.isFinite(place.x) && place.x - place.r >= -1 && place.x + place.r <= width + 1, `x ${place.x} of ${width}`);
        assert.ok(place.y - place.r * 0.8 >= -1 && place.y + place.r * 0.8 + (list.length < 10 ? NAME_HEIGHT * 0.5 : 0) <= height + 1, `y ${place.y} of ${height}`);
      }
      for (let i = 0; i < places.length; i += 1) {
        for (let j = i + 1; j < places.length; j += 1) assert.ok(gap(places[i], places[j]) > (places[i].r + places[j].r) * 0.98, `${i} and ${j} of ${list.length}`);
      }
    }
  }
});

test('galaxies with much in common are closer, and the map is the same every time', () => {
  const list = galaxies(50, 50, 50, 50);
  const pairs = [{ a: 1, b: 2, total: 40, topics: [] }, { a: 3, b: 4, total: 40, topics: [] }];
  const places = clusterLayout(list, pairs, { width: 1000, height: 600 });
  assert.ok(gap(places.get(1), places.get(2)) < gap(places.get(1), places.get(3)));
  assert.deepEqual([...places], [...clusterLayout(list, pairs, { width: 1000, height: 600 })]);
  assert.ok(radiusOf(14_000) > radiusOf(200) && radiusOf(0) > 20);
});

test('only the strongest connections are drawn, and every galaxy keeps its own', () => {
  const pairs = [];
  for (let a = 1; a <= 10; a += 1) for (let b = a + 1; b <= 10; b += 1) pairs.push({ a, b, total: 100 - a * b, topics: [] });
  const drawn = drawnPairs(pairs);
  assert.ok(drawn.length < pairs.length && drawn.length <= 10 * DRAWN_EACH);
  for (let id = 1; id <= 10; id += 1) assert.ok(drawn.some(({ a, b }) => a === id || b === id), `${id} is connected`);
});
