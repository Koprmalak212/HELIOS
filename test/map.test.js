import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, formSectors, formSectorsSoon, orbitLayout, ringsAround, SUN } from '../src/client/js/galaxy/map-layout.js';
import { pathBetween, starsByTag, suggestionsFor } from '../src/client/js/galaxy/map-links.js';
import { crewed } from './helpers.js';

test('the map has every link once, the tags in order, and only for the crew', async (t) => {
  const { db, owner, viewer, outsider, at, tree, galaxy } = await crewed(t);
  const id = (title) => db.prepare('SELECT id FROM stars WHERE title = ?').pluck().get(title);
  tree.addAll(galaxy, 1, [
    { path: [], title: 'Io', body: '[[Jupiter]], [[Jupiter]] again, [[Io]] itself and [[Nowhere]]. #moon #hot' },
    { path: ['Planets'], title: 'Jupiter', body: '[[Io]] is a moon. #planet' },
    { path: [], title: 'Alone', body: 'No links, no tags.' },
  ]);
  const { body: { changed, ...body } } = await viewer.get(`${at}/map`);
  assert.deepEqual(body, { stars: [{ id: id('Io'), tags: ['moon', 'hot'] }, { id: id('Jupiter'), tags: ['planet'] }], links: [[id('Io'), id('Jupiter')]] });
  // Every star, with when it last changed.
  const lastChange = db.prepare('SELECT updated_at FROM stars WHERE id = ?').pluck();
  assert.deepEqual(changed, ['Io', 'Jupiter', 'Alone'].map(id).sort((a, b) => a - b).map((star) => [star, Date.parse(lastChange.get(star))]));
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

/**
 * A galaxy as large as a whole wiki: most stars without a sector, hundreds of small sectors, and a few stars that
 * most links go to. The same every time.
 */
function wikiOf(count) {
  let seed = 7;
  const next = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const nodes = Array.from({ length: count }, (_, id) => ({ id, group: id < count * 0.83 ? null : 1 + (id % Math.round(count / 22)), links: 0 }));
  const links = [];
  for (let i = 0; i < count * 6; i += 1) {
    const [source, target] = [nodes[Math.floor(next() * count)], nodes[Math.floor(next() ** 2 * count)]];
    if (source === target) continue;
    links.push({ source, target });
    source.links += 1;
    target.links += 1;
  }
  return { nodes, links };
}

test('a galaxy as large as a whole wiki has every star in an orbit, and is laid out quickly', () => {
  const { nodes, links } = wikiOf(14_400);
  const bodies = new Map();
  formSectors(nodes, links, bodies);
  const start = performance.now();
  const orbits = arrange(nodes, links, bodies);
  const took = performance.now() - start;
  assert.equal(orbits.flatMap((orbit) => orbit.bodies).flatMap((body) => body.nodes).length, nodes.length);
  for (const [x, y] of nodes.map(placeOf)) assert.ok(Number.isFinite(x) && Number.isFinite(y) && Math.hypot(x, y) > SUN + 20);
  // About a quarter of a second on an ordinary laptop. The map lays a galaxy out again after every change, so a
  // layout that grows with the square of the stars would hold the page up for seconds.
  assert.ok(took < 1500, `${Math.round(took)} ms`);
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

test('the orbit view goes one, two or three steps out', () => {
  const nodes = ['sun', 'a', 'b', 'c', 'far', 'farther'].map((id) => ({ id, group: null }));
  const [sun, a, b, c, far, farther] = nodes;
  const neighbours = new Map(nodes.map((node) => [node, new Set()]));
  for (const [one, other] of [[sun, a], [sun, b], [a, c], [c, far], [far, farther]]) {
    neighbours.get(one).add(other);
    neighbours.get(other).add(one);
  }
  assert.deepEqual(ringsAround(sun, neighbours, 3), [[a, b], [c], [far]]);
  const one = orbitLayout(sun, neighbours, 1);
  assert.deepEqual(new Set(one.nodes), new Set([sun, a, b]));
  assert.equal(one.rings.length, 1);
  const three = orbitLayout(sun, neighbours, 3);
  assert.deepEqual(new Set(three.nodes), new Set([sun, a, b, c, far]));
  assert.equal(three.rings.length, 3);
  assert.deepEqual([c, far].map((node) => node.orbit.ring), [2, 3]);
  assert.ok(three.rings[2] > three.rings[1] && three.rings[1] > three.rings[0]);
  // Far is only reached through c, so it is on the same side.
  assert.ok(Math.cos(far.orbit.angle - c.orbit.angle) > 0.9);
  // Two steps stays what it was.
  assert.equal(orbitLayout(sun, neighbours).rings.length, 2);
});

test('the timelapse has when each star was made, for the crew only', async (t) => {
  const clock = { at: Date.parse('2026-01-01T10:00:00Z') };
  const { owner, viewer, outsider, at, tree, galaxy, db } = await crewed(t, { now: () => new Date(clock.at) });
  tree.addAll(galaxy, 1, [{ path: [], title: 'First', body: '' }]);
  clock.at += 86_400_000;
  tree.addAll(galaxy, 1, [
    { path: ['Later'], title: 'Second', body: '[[First]]' },
    // Brought in from another app, which kept when the note was written.
    { path: [], title: 'Old', body: '---\ncreated: 2025-06-01T08:00:00Z\n---\nWritten long ago.' },
    { path: [], title: 'Dated', body: '---\nCreated: soon\ndate: 2025-12-24\n---\n' },
    // Not a date, or a date after it came here: then it was made when it came.
    { path: [], title: 'Vague', body: '---\ncreated: 12\n---\n' },
    { path: [], title: 'Ahead', body: '---\ncreated: 2030-01-01\n---\n' },
  ]);
  const id = (title) => db.prepare('SELECT id FROM stars WHERE title = ?').pluck().get(title);
  const { status, body } = await viewer.get(`${at}/map/timeline`);
  assert.equal(status, 200);
  const arrived = Date.parse('2026-01-02T10:00:00Z');
  assert.deepEqual(body.stars, [
    [id('Old'), Date.parse('2025-06-01T08:00:00Z')],
    [id('Dated'), Date.parse('2025-12-24')],
    [id('First'), Date.parse('2026-01-01T10:00:00Z')],
    ...[[id('Second'), arrived], [id('Vague'), arrived], [id('Ahead'), arrived]].sort((a, b) => a[0] - b[0]),
  ]);
  assert.equal((await outsider.get(`${at}/map/timeline`)).status, 404);
  assert.equal((await owner.get(`${at}/map/timeline`)).status, 200);
});

test('everybody saves views of the map for themselves, by name', async (t) => {
  const { owner, viewer, outsider, at } = await crewed(t);
  const views = `${at}/map-views`;
  const state = { mode: 'orbit', center: null, depth: 3, tag: 'moon', sector: null, isLinked: true, colorBy: 'tag', x: 12.5, y: -40, zoom: 1.8 };
  const saved = await viewer.post(views, { name: 'Moons close up', state });
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.view.state, state);
  // The same name replaces it.
  const again = await viewer.post(views, { name: 'moons CLOSE up', state: { ...state, depth: 1 } });
  assert.equal(again.status, 200);
  assert.equal(again.body.view.id, saved.body.view.id);
  assert.deepEqual((await viewer.get(views)).body.views.map((view) => [view.name, view.state.depth]), [['moons CLOSE up', 1]]);
  assert.deepEqual((await owner.get(views)).body.views, [], 'views are your own');

  for (const wrong of [
    { name: '', state },
    { name: 'x'.repeat(61), state },
    { name: 'Bad', state: { ...state, mode: 'flat' } },
    { name: 'Bad', state: { ...state, depth: 4 } },
    { name: 'Bad', state: { ...state, zoom: 'big' } },
    { name: 'Bad', state: { ...state, extra: 1 } },
    { name: 'Bad', state: { ...state, x: 1e12 } },
  ]) assert.equal((await viewer.post(views, wrong)).status, 400, JSON.stringify(wrong));

  assert.equal((await owner.del(`${views}/${saved.body.view.id}`)).status, 404, 'not somebody else’s');
  assert.equal((await viewer.del(`${views}/${saved.body.view.id}`)).status, 204);
  assert.equal((await outsider.get(views)).status, 404);

  for (let n = 0; n < 30; n += 1) assert.equal((await owner.post(views, { name: `View ${n}`, state })).status, 201);
  assert.equal((await owner.post(views, { name: 'One too many', state })).status, 400);
});

test('editors name constellations of stars, which the whole crew sees', async (t) => {
  const { db, owner, editor, viewer, outsider, at, tree, galaxy, elsewhere } = await crewed(t);
  const [io, europa, ganymede] = tree.addAll(galaxy, 1, ['Io', 'Europa', 'Ganymede'].map((title) => ({ path: [], title, body: '' })));
  const [theirs] = tree.addAll(elsewhere, 1, [{ path: [], title: 'Theirs', body: '' }]);
  const list = `${at}/constellations`;
  const made = await editor.post(list, { name: 'Galilean moons', stars: [io, europa, ganymede] });
  assert.equal(made.status, 201);
  assert.deepEqual((await viewer.get(list)).body.constellations.map(({ name, stars }) => ({ name, stars })), [{ name: 'Galilean moons', stars: [io, europa, ganymede] }]);
  assert.equal((await viewer.post(list, { name: 'Mine', stars: [io, europa] })).status, 403);
  assert.equal((await editor.post(list, { name: 'galilean MOONS', stars: [io, europa] })).status, 409);
  for (const wrong of [
    { name: 'One', stars: [io] },
    { name: 'Twice', stars: [io, io] },
    { name: 'Outside', stars: [io, theirs] },
    { name: '', stars: [io, europa] },
    { name: 'Many', stars: Array.from({ length: 31 }, (_, n) => n + 1) },
  ]) assert.ok([400, 404].includes((await editor.post(list, wrong)).status), JSON.stringify(wrong));

  const id = made.body.constellation.id;
  const changed = await owner.put(`${list}/${id}`, { name: 'Moons of Jupiter', stars: [ganymede, io] });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.body.constellation.stars, [ganymede, io]);
  // A star in Wreckage is left out until it comes back.
  assert.equal((await editor.del(`${at}/stars/${io}`)).status, 204);
  assert.deepEqual((await viewer.get(list)).body.constellations[0].stars, [ganymede]);
  assert.equal((await viewer.del(`${list}/${id}`)).status, 403);
  assert.equal((await outsider.get(list)).status, 404);
  assert.equal((await editor.del(`${list}/${id}`)).status, 204);
  assert.deepEqual((await viewer.get(list)).body.constellations, []);
  assert.ok(db.prepare('SELECT count(*) FROM constellations').pluck().get() === 0);
});

test('a large galaxy takes form a little at a time, with every star in a place from the start', async () => {
  const { nodes, links } = galaxyOf(3000);
  const bodies = new Map();
  let isDone = false;
  const finished = new Promise((resolve) => { formSectorsSoon(nodes, links, bodies, { time: 300, done: () => { isDone = true; resolve(); } }); });
  assert.ok(nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)), 'a first place at once');
  assert.equal(isDone, false, 'the rest comes later');
  await finished;
  // Nothing changed, so the next time there is nothing to do.
  const before = nodes.map((node) => [node.x, node.y]);
  await new Promise((resolve) => { formSectorsSoon(nodes, links, bodies, { done: resolve }); });
  assert.deepEqual(nodes.map((node) => [node.x, node.y]), before);
  // Stopped half way, the sectors that did not settle are formed the next time.
  const other = galaxyOf(3000);
  const later = new Map();
  const stop = formSectorsSoon(other.nodes, other.links, later, { time: 300, done: () => assert.fail('it was stopped') });
  stop();
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.ok([...later.values()].some((body) => body.isSector && !body.signature));
});

/** Stars from 'a: b c #tag' lines: a links to b and c, and has that tag. */
function skyOf(text) {
  const nodes = new Map();
  const node = (title) => nodes.get(title) ?? nodes.set(title, { id: nodes.size + 1, title, tags: [] }).get(title);
  const neighbours = new Map();
  const around = (one) => neighbours.get(one) ?? neighbours.set(one, new Set()).get(one);
  for (const line of text.trim().split('\n')) {
    const [title, rest] = line.trim().split(/: ?/);
    around(node(title));
    for (const word of rest.split(' ').filter(Boolean)) {
      if (word.startsWith('#')) node(title).tags.push(word.slice(1));
      else {
        around(node(title)).add(node(word));
        around(node(word)).add(node(title));
      }
    }
  }
  return { node, neighbours, byTag: starsByTag([...nodes.values()]) };
}

test('a suggested link is to a star with the same links or tags, with the reason', () => {
  const { node, neighbours, byTag } = skyOf(`Io: Jupiter Hub #moon
    Europa: Jupiter Hub #moon
    Mars: Hub
    2026-01-01: Jupiter
    Titan: #moon
    Rock: Hub
    Jupiter: Hub
    Far:`);
  const found = suggestionsFor(node('Io'), neighbours, byTag);
  assert.deepEqual(found.map((one) => one.node.title).sort(), ['Europa', 'Mars', 'Rock', 'Titan']);
  assert.equal(found[0].node.title, 'Europa', 'two shared stars and a tag');
  assert.deepEqual(found[0].through.map((one) => one.title), ['Jupiter', 'Hub'], 'the star with fewer links first');
  assert.deepEqual(found[0].tags, ['moon']);
  assert.ok(!found.some((one) => ['Io', 'Jupiter', 'Hub', '2026-01-01', 'Far'].includes(one.node.title)), 'not itself, not what is linked, no day');
  assert.equal(suggestionsFor(node('Io'), neighbours, byTag, { most: 1 }).length, 1);
  assert.deepEqual(suggestionsFor(node('Far'), neighbours, byTag), []);
});

test('a path is the shortest, and of two as short the one through quieter stars', () => {
  const { node, neighbours } = skyOf(`A: Hub Quiet
    B: Hub Quiet
    Hub: C D E
    E: F
    Alone:`);
  const path = (from, to) => pathBetween(node(from), node(to), neighbours)?.map((one) => one.title) ?? null;
  assert.deepEqual(path('A', 'B'), ['A', 'Quiet', 'B']);
  assert.deepEqual(path('A', 'F'), ['A', 'Hub', 'E', 'F']);
  assert.deepEqual(path('F', 'A'), ['F', 'E', 'Hub', 'A']);
  assert.deepEqual(path('A', 'Hub'), ['A', 'Hub']);
  assert.deepEqual(path('A', 'A'), ['A']);
  assert.equal(path('A', 'Alone'), null);
});

test('a suggested link goes at the end of the star, once, and only by editors', async (t) => {
  const { owner, editor, viewer, at } = await crewed(t);
  const make = async (title, text, sectorId) => (await editor.post(`${at}/stars`, { title, text, sectorId })).body.id;
  const sector = (await editor.post(`${at}/sectors`, { name: 'Moons' })).body.id;
  const io = await make('Io', 'A moon.\n');
  const [europa, mars, deep] = [await make('Europa', ''), await make('Mars', ''), await make('Mars', '', sector)];
  const textOf = async (id) => (await owner.get(`${at}/stars/${id}`)).body.star.body;
  const link = (who, from, to) => who.post(`${at}/stars/${from}/links`, { to });
  assert.equal((await link(viewer, io, europa)).status, 403);
  assert.equal((await link(editor, io, europa)).status, 204);
  assert.equal(await textOf(io), 'A moon.\n\n[[Europa]]');
  assert.equal((await link(editor, io, europa)).status, 204);
  assert.equal((await link(editor, io, mars)).status, 204);
  assert.equal((await link(editor, io, deep)).status, 204);
  assert.equal(await textOf(io), 'A moon.\n\n[[Europa]], [[Mars]], [[Moons/Mars]]');
  assert.equal((await link(editor, europa, io)).status, 204);
  assert.equal(await textOf(europa), '[[Io]]');
  assert.equal((await link(editor, io, io)).status, 400);
  assert.equal((await link(editor, io, 999_999)).status, 404);
  const code = await make('Code', '```\nnot closed');
  assert.equal((await link(editor, code, io)).status, 409);
  assert.equal(await textOf(code), '```\nnot closed');
});
