import { forceCollide, forceLink, forceSimulation, forceX, forceY } from 'd3-force';

/* Where the galaxies are on the Cluster Map. Nothing here draws, so a test can look at it. */

/** Connections that are drawn for each galaxy: the strongest. More would be a net instead of a map. */
export const DRAWN_EACH = 3;
/** Room under a galaxy for its name and the number of its stars. */
export const NAME_HEIGHT = 46;
const NAME_WIDTH = 150;
const STEPS = 260;
const MOST_ROOM = 1.7;

/** How large a galaxy is, in its own units. Every ten times as many stars, it is as much larger again. */
export const radiusOf = (stars) => 34 + 17 * Math.log10(stars + 1);

/** The connections to draw: those that are among the strongest of one of their two galaxies. */
export function drawnPairs(pairs) {
  const counts = new Map();
  const left = (id) => DRAWN_EACH - (counts.get(id) ?? 0);
  return [...pairs].sort((x, y) => y.total - x.total).filter(({ a, b }) => {
    const isDrawn = left(a) > 0 || left(b) > 0;
    for (const id of [a, b]) counts.set(id, (counts.get(id) ?? 0) + 1);
    return isDrawn;
  });
}

/**
 * Places the galaxies in a box of this size: the largest near the middle, and galaxies with much in common close to
 * each other. The same galaxies give the same map. Returns a Map of id → { x, y, r }.
 */
export function clusterLayout(galaxies, pairs, { width, height }) {
  const isWide = width >= height;
  const nodes = [...galaxies].sort((x, y) => y.stars - x.stars || x.id - y.id).map((galaxy, i) => {
    const out = 95 * Math.sqrt(i);
    return { id: galaxy.id, r: radiusOf(galaxy.stars), x: Math.cos(i * 2.4 + 0.5) * out * (isWide ? 1.6 : 1), y: Math.sin(i * 2.4 + 0.5) * out * (isWide ? 1 : 1.6) };
  });
  const most = Math.max(1, ...pairs.map((pair) => pair.total));
  const links = pairs.map((pair) => ({ source: pair.a, target: pair.b, share: Math.log1p(pair.total) / Math.log1p(most) }));
  const ratio = Math.min(2.4, Math.max(0.4, width / height));
  const simulation = forceSimulation(nodes).stop()
    .force('link', forceLink(links).id((node) => node.id)
      .distance((link) => link.source.r + link.target.r + 130 - 70 * link.share).strength((link) => 0.1 + 0.25 * link.share))
    .force('collide', forceCollide((node) => Math.max(node.r + 34, NAME_WIDTH / 2)).strength(0.9).iterations(3))
    .force('x', forceX(0).strength(isWide ? 0.035 / ratio : 0.05))
    .force('y', forceY(0).strength(isWide ? 0.05 : 0.035 * ratio));
  for (let i = 0; i < STEPS; i += 1) simulation.tick();

  // The whole cluster fits, with its names. A small one is not blown up beyond what looks right.
  const left = Math.min(...nodes.map((node) => node.x - Math.max(node.r, NAME_WIDTH / 2)));
  const right = Math.max(...nodes.map((node) => node.x + Math.max(node.r, NAME_WIDTH / 2)));
  const top = Math.min(...nodes.map((node) => node.y - node.r * 0.8));
  const bottom = Math.max(...nodes.map((node) => node.y + node.r * 0.8 + NAME_HEIGHT));
  const scale = Math.min(1.5, width / (right - left), height / (bottom - top));
  const r = (node) => node.r * scale;
  const spots = nodes.map((node) => [node, (node.x - (left + right) / 2) * scale, (node.y - (top + bottom) / 2) * scale]);
  // Room that is left over goes between them. That only brings them further apart.
  const roomX = Math.min(...spots.map(([node, x]) => (width / 2 - Math.max(r(node), (NAME_WIDTH / 2) * scale)) / Math.max(1, Math.abs(x))));
  const roomY = Math.min(...spots.map(([node, , y]) => (height / 2 - r(node) * 0.8 - (y > 0 ? NAME_HEIGHT * scale : 0)) / Math.max(1, Math.abs(y))));
  const [wider, higher] = [roomX, roomY].map((room) => Math.min(MOST_ROOM, Math.max(1, room)));
  return new Map(spots.map(([node, x, y]) => [node.id, { x: width / 2 + x * wider, y: height / 2 + y * higher, r: r(node) }]));
}
