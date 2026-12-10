import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';

// Where the stars are on the Star Map. No drawing here, so the tests can run it too.
//
// In the galaxy view everything circles the sun, which has the name of the galaxy. What circles it is called a
// body: a sector with its stars, or one star that is in no sector. Bodies and stars have the place where they should
// be (slot, distance, x, y) and the one where they are now (nowSlot, nowDistance, nowX, nowY), so that the map can
// let them glide there.

const CIRCLE = 2 * Math.PI;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const SUN = 46; // radius
const SUN_ROOM = 84; // for the sun and its name
const LONE = 30; // the room for a star without a sector
const EDGE = 46; // the room around the stars of a sector, for their names
export const TURN = 240; // seconds for one orbit, at the edge of the map
const SHORTEST_TURN = 75;

/** The size of a star grows with its links, so that its area does. */
export const radiusFor = (links) => 2.6 + 1.5 * Math.sqrt(links);

/** Star number i of a sector, from the middle outwards and evenly spread. */
const spiral = (i, step) => [Math.cos(i * GOLDEN) * step * Math.sqrt(i + 0.5), Math.sin(i * GOLDEN) * step * Math.sqrt(i + 0.5)];
/** The same angle, between minus and plus half a circle. */
const wrap = (angle) => angle - CIRCLE * Math.round(angle / CIRCLE);
const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);

/** Places the stars of one sector around its middle. Stars that have a place stay close to it. */
function form(nodes, links, latest) {
  let placed = 0;
  // The most linked stars start in the middle.
  nodes.toSorted((a, b) => b.links - a.links || a.id - b.id).forEach((node, i) => {
    if (Number.isFinite(node.x)) placed += 1;
    else [node.x, node.y] = spiral(i, 26);
  });
  const simulation = forceSimulation(nodes)
    .alpha(placed > nodes.length / 2 ? 0.25 : 1)
    .alphaDecay(0.035)
    .velocityDecay(0.45)
    .force('x', forceX(0).strength(0.09))
    .force('y', forceY(0).strength(0.09))
    .force('links', forceLink(links).distance(70).strength((link) => 0.35 / Math.max(1, Math.min(link.source.links, link.target.links) / 2)))
    .force('apart', forceManyBody().strength((node) => -90 - 26 * Math.sqrt(node.links)).distanceMax(420).theta(1))
    .force('collide', forceCollide((node) => radiusFor(node.links) + 14))
    .stop();
  // The places at the start are good enough to stop at any moment.
  while (simulation.alpha() > simulation.alphaMin() && performance.now() < latest) simulation.tick();
}

/**
 * Gives every star its place in its sector. Nodes need { id, group, links }. `bodies` is a Map that this fills, and
 * with the same one the next time, sectors in which nothing changed stay as they are.
 */
export function formSectors(nodes, links, bodies, time = 1500) {
  const start = performance.now();
  let done = 0;
  const inside = Map.groupBy(links.filter(({ source, target }) => source.group === target.group), ({ source }) => source.group);
  const groups = Map.groupBy(nodes, (node) => node.group ?? `star ${node.id}`);
  for (const key of bodies.keys()) if (!groups.has(key)) bodies.delete(key);
  for (const [key, members] of groups) {
    if (!bodies.has(key)) bodies.set(key, { key, isSector: members[0].group !== null, nowDistance: 0 });
    const body = bodies.get(key);
    for (const node of members) {
      if (node.home === key) continue;
      Object.assign(node, { home: key, x: undefined, y: undefined, vx: 0, vy: 0, nowX: 0, nowY: 0 });
    }
    if (!body.isSector) {
      Object.assign(members[0], { x: 0, y: 0 });
      continue;
    }
    const ties = inside.get(members[0].group) ?? [];
    const signature = JSON.stringify([members.map((node) => node.id), ties.map(({ source, target }) => [source.id, target.id])]);
    // In a very large galaxy, each sector gets its share of the time.
    if (signature !== body.signature) form(members, ties, start + (time * (done + members.length)) / nodes.length);
    body.signature = signature;
    done += members.length;
  }
}

/** One orbit with these bodies, as near to the sun as they fit next to each other. */
function orbitOf(bodies, inner) {
  const widest = Math.max(...bodies.map((body) => body.r));
  const isRoom = (distance) => sum(bodies, (body) => Math.asin(body.r / distance)) <= Math.PI;
  let distance = inner + widest;
  if (!isRoom(distance)) {
    let [near, far] = [distance, distance + sum(bodies, (body) => body.r)];
    for (let i = 0; i < 24; i += 1) {
      const middle = (near + far) / 2;
      if (isRoom(middle)) far = middle;
      else near = middle;
    }
    distance = far;
  }
  return { bodies, distance, edge: distance + widest };
}

/** Divides bodies, the smallest first, over orbits. One wide orbit with nothing in it is only for when it saves room. */
function orbitsFor(bodies, inner) {
  if (!bodies.length) return [];
  const together = orbitOf(bodies, inner);
  let count = 1;
  while (count < bodies.length && orbitOf(bodies.slice(0, count + 1), inner).distance <= inner + bodies[count].r) count += 1;
  if (count === bodies.length) return [together];
  const near = orbitOf(bodies.slice(0, count), inner);
  const rest = orbitsFor(bodies.slice(count), near.edge);
  return rest.at(-1).edge < together.edge * 1.12 ? [near, ...rest] : [together];
}

/** Linked bodies next to each other, as far as that goes. Those that were there already keep their order. */
function inOrder(bodies, ties) {
  const order = bodies.filter((body) => body.orbit).sort((a, b) => wrap(angleOf(a)) - wrap(angleOf(b)));
  const strength = (body) => sum([...ties.get(body) ?? []], ([, count]) => count);
  for (const body of bodies.filter((one) => !one.orbit).sort((a, b) => strength(b) - strength(a))) {
    const linked = order.flatMap((other, i) => (ties.get(body)?.has(other) ? [[i, ties.get(body).get(other)]] : []));
    let [best, least] = [order.length, Infinity];
    for (let at = 0; at <= order.length; at += 1) {
      const cost = sum(linked, ([i, count]) => {
        const steps = Math.abs((i >= at ? i + 1 : i) - at);
        return count * Math.min(steps, order.length + 1 - steps);
      });
      if (cost < least) [best, least] = [at, cost];
    }
    order.splice(best, 0, body);
  }
  return order;
}

/** Where a body is now on its way around the sun. */
export const angleOf = (body) => body.orbit.phase + body.nowSlot;

/**
 * Puts the bodies of these stars in orbits around the sun, stars without a sector nearest to it. Bodies never
 * touch, also not when the orbits turn. Returns the orbits: { bodies, distance, edge, phase, period }.
 */
export function arrange(nodes, links, bodies) {
  const shown = [...Map.groupBy(nodes, (node) => bodies.get(node.home))].map(([body, members]) => {
    body.nodes = members;
    body.r = body.isSector ? Math.max(...members.map((node) => Math.hypot(node.x, node.y) + radiusFor(node.links))) + EDGE : LONE;
    for (const node of members) node.body = body;
    return body;
  });
  const ties = new Map();
  for (const { source, target } of links) {
    if (source.body === target.body) continue;
    for (const [one, other] of [[source.body, target.body], [target.body, source.body]]) {
      if (!ties.has(one)) ties.set(one, new Map());
      ties.get(one).set(other, (ties.get(one).get(other) ?? 0) + 1);
    }
  }
  const inner = orbitsFor(shown.filter((body) => !body.isSector), SUN_ROOM);
  const orbits = [...inner, ...orbitsFor(shown.filter((body) => body.isSector).sort((a, b) => a.r - b.r), inner.at(-1)?.edge ?? SUN_ROOM)];
  for (const orbit of orbits) {
    const order = inOrder(orbit.bodies, ties);
    const width = (body) => Math.asin(body.r / orbit.distance);
    const gap = (CIRCLE - 2 * sum(order, width)) / order.length;
    let angle = 0;
    for (const body of order) {
      body.slot = angle + width(body);
      angle += 2 * width(body) + gap;
    }
    // Turned so that those that were there already move as little as possible.
    const before = order.filter((body) => body.orbit).map((body) => [body, angleOf(body)]);
    orbit.phase = before.length
      ? Math.atan2(sum(before, ([body, was]) => Math.sin(was - body.slot)), sum(before, ([body, was]) => Math.cos(was - body.slot)))
      : -Math.PI / 2 - order[0].slot;
    for (const body of order) body.nowSlot = body.slot;
    for (const [body, was] of before) body.nowSlot += wrap(was - orbit.phase - body.slot);
    for (const body of order) Object.assign(body, { orbit, distance: orbit.distance });
    // As around the real Sun, what is nearer goes faster.
    orbit.period = Math.max(SHORTEST_TURN, TURN * (orbit.distance / orbits.at(-1).distance) ** 1.5);
  }
  return orbits;
}

/** The stars around one star: [those it is linked with, those one link further]. */
export function ringsAround(center, neighbours) {
  const first = neighbours.get(center) ?? new Set();
  const second = new Set();
  for (const node of first) {
    for (const next of neighbours.get(node) ?? []) if (next !== center && !first.has(next)) second.add(next);
  }
  return [[...first], [...second]];
}

const spread = (count, start) => Array.from({ length: count }, (_, i) => start + (i / count) * 2 * Math.PI);

/** The orbit view: gives each star on the rings an angle and a distance. Returns the distances of the rings. */
export function orbitLayout(center, neighbours) {
  const [first, second] = ringsAround(center, neighbours);
  const inner = Math.max(150, first.length * 8.5);
  const outer = Math.max(inner + 120, second.length * 8);
  first.sort((a, b) => String(a.group).localeCompare(String(b.group)) || a.id - b.id);
  spread(first.length, -Math.PI / 2).forEach((angle, i) => { first[i].orbit = { angle, distance: inner, ring: 1 }; });
  // Each star of the second ring goes near the ones that lead to it.
  for (const node of second) {
    let [x, y] = [0, 0];
    for (const next of neighbours.get(node)) {
      if (next.orbit?.ring !== 1 || !first.includes(next)) continue;
      x += Math.cos(next.orbit.angle);
      y += Math.sin(next.orbit.angle);
    }
    node.wanted = Math.atan2(y, x);
  }
  second.sort((a, b) => a.wanted - b.wanted || a.id - b.id);
  // Evenly spread, and turned so that they are as near to their wanted place as they can be.
  const angles = spread(second.length, 0);
  const [x, y] = second.reduce(([sx, sy], node, i) => [sx + Math.cos(node.wanted - angles[i]), sy + Math.sin(node.wanted - angles[i])], [0, 0]);
  const shift = Math.atan2(y, x);
  second.forEach((node, i) => { node.orbit = { angle: angles[i] + shift, distance: outer, ring: 2 }; });
  center.orbit = { angle: 0, distance: 0, ring: 0 };
  return { rings: [inner, outer].slice(0, second.length ? 2 : 1), nodes: [center, ...first, ...second] };
}
