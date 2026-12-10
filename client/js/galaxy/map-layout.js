import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';

// Where the stars are on the Star Map. No drawing here, so the tests can run it too.

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** The size of a star grows with its links, so that its area does. */
export const radiusFor = (links) => 2.6 + 1.5 * Math.sqrt(links);

/** Star number i of a group, from the middle outwards and evenly spread. */
const spiral = (i, step) => [Math.cos(i * GOLDEN) * step * Math.sqrt(i + 0.5), Math.sin(i * GOLDEN) * step * Math.sqrt(i + 0.5)];

/** Turns the whole so that its longest side is along the longest side of the screen. */
function turn(circles, isTall) {
  const weight = circles.reduce((sum, { r }) => sum + r * r, 0);
  const mean = (of) => circles.reduce((sum, circle) => sum + of(circle) * circle.r ** 2, 0) / weight;
  const [mx, my] = [mean((one) => one.x), mean((one) => one.y)];
  const [xx, yy, xy] = [mean((one) => (one.x - mx) ** 2), mean((one) => (one.y - my) ** 2), mean((one) => (one.x - mx) * (one.y - my))];
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  for (const circle of circles) {
    const [x, y] = [circle.x - mx, circle.y - my];
    const along = (x * Math.cos(angle) + y * Math.sin(angle)) * 1.12;
    const across = y * Math.cos(angle) - x * Math.sin(angle);
    [circle.x, circle.y] = isTall ? [across, along] : [along, across];
  }
}

/** A place for each group: circles that do not overlap, with linked groups near each other. */
function placeGroups(groups, links, isTall) {
  const circles = groups.map((group, i) => {
    const [x, y] = spiral(i, 160);
    return { key: group.key, r: 38 * Math.sqrt(group.nodes.length) + 30, x: x * 1.8, y };
  });
  const index = new Map(groups.map((group, i) => [group.key, i]));
  const ties = new Map();
  for (const { source, target } of links) {
    if (source.group === target.group) continue;
    const pair = [index.get(source.group), index.get(target.group)].sort((a, b) => a - b).join();
    ties.set(pair, (ties.get(pair) ?? 0) + 1);
  }
  const tied = [...ties].map(([pair, count]) => {
    const [source, target] = pair.split(',').map(Number);
    return { source, target, count };
  });
  forceSimulation(circles)
    .force('apart', forceCollide((one) => one.r).iterations(4))
    .force('x', forceX(0).strength(0.03))
    .force('y', forceY(0).strength(0.08))
    .force('ties', forceLink(tied).distance(({ source, target }) => source.r + target.r).strength(({ count }) => Math.min(0.2, count * 0.02)))
    .stop()
    .tick(220);
  turn(circles, isTall);
  return new Map(circles.map((circle) => [circle.key, circle]));
}

/**
 * The galaxy view. Nodes need { id, group, links } and get x and y. Nodes that have a place already stay
 * close to it. Returns the simulation, which is stopped: call tick() until alpha() is below alphaMin().
 */
export function galaxyLayout(nodes, links, isTall = false) {
  const byGroup = new Map();
  for (const node of nodes) {
    if (!byGroup.has(node.group)) byGroup.set(node.group, []);
    byGroup.get(node.group).push(node);
  }
  const groups = [...byGroup].map(([key, members]) => ({ key, nodes: members }));
  const places = placeGroups(groups, links, isTall);
  let placed = 0;
  for (const group of groups) {
    const { x, y } = places.get(group.key);
    // The most linked stars start in the middle.
    group.nodes.toSorted((a, b) => b.links - a.links || a.id - b.id).forEach((node, i) => {
      if (Number.isFinite(node.x)) {
        placed += 1;
        return;
      }
      const [dx, dy] = spiral(i, 26);
      node.x = x + dx;
      node.y = y + dy;
    });
  }
  // Within a group a link pulls, and between groups it only leans.
  const isInside = (link) => link.source.group === link.target.group;
  return forceSimulation(nodes)
    .alpha(placed > nodes.length / 2 ? 0.25 : 1)
    .alphaDecay(0.02)
    .velocityDecay(0.45)
    .force('group-x', forceX((node) => places.get(node.group).x).strength(0.09))
    .force('group-y', forceY((node) => places.get(node.group).y).strength(0.09))
    .force('links', forceLink(links).distance((link) => (isInside(link) ? 70 : 190))
      .strength((link) => (isInside(link) ? 0.35 : 0.03) / Math.max(1, Math.min(link.source.links, link.target.links) / 2)))
    .force('apart', forceManyBody().strength((node) => -90 - 26 * Math.sqrt(node.links)).distanceMax(420).theta(1))
    .force('collide', forceCollide((node) => radiusFor(node.links) + 14))
    .stop();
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
