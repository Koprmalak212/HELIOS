// What the links of a galaxy tell: which stars could be linked, and how two stars hang together.

/** Stars or tags with more than this many stars say little about any two of them, and are slow to go through. */
const CROWD = 400;
/** A daily, weekly or monthly star links to whatever happened then. */
const DAILY = /^\d{4}-(?:W\d{2}|\d{2}(?:-\d{2})?)$/;

/** tag → its stars. */
export function starsByTag(nodes) {
  const byTag = new Map();
  for (const node of nodes) {
    for (const tag of new Set(node.tags)) {
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag).push(node);
    }
  }
  return byTag;
}

/**
 * Stars that share links or tags with `node` without being linked to it, the likeliest first:
 * [{ node, through: stars that both link with, tags: tags that both have }], the rarest first in both.
 * A shared star says more when few stars link with it, and a star that links with everything is a weak suggestion.
 */
export function suggestionsFor(node, neighbours, byTag, { most = 8 } = {}) {
  const own = neighbours.get(node) ?? new Set();
  const found = new Map();
  const add = (other, kind, what, weight) => {
    if (other === node || own.has(other) || DAILY.test(other.title)) return;
    if (!found.has(other)) found.set(other, { node: other, through: [], tags: [], weight: 0 });
    const one = found.get(other);
    one[kind].push(what);
    one.weight += weight;
  };
  for (const between of own) {
    const around = neighbours.get(between);
    if (around.size > CROWD || DAILY.test(between.title)) continue;
    for (const other of around) add(other, 'through', between, 1 / Math.log(1 + around.size));
  }
  for (const tag of new Set(node.tags)) {
    const stars = byTag.get(tag) ?? [];
    if (stars.length > CROWD) continue;
    for (const other of stars) add(other, 'tags', tag, 0.7 / Math.log(1 + stars.length));
  }
  const score = (one) => one.weight / Math.log(3 + (neighbours.get(one.node)?.size ?? 0));
  return [...found.values()]
    .sort((a, b) => score(b) - score(a) || a.node.title.localeCompare(b.node.title))
    .slice(0, most)
    .map(({ node: other, through, tags }) => ({
      node: other,
      through: through.sort((a, b) => neighbours.get(a).size - neighbours.get(b).size || a.title.localeCompare(b.title)),
      tags: tags.sort((a, b) => byTag.get(a).length - byTag.get(b).length),
    }));
}

/**
 * The stars on the shortest way from one star to another over links, both ends included, or null when there is none.
 * Of ways that are as short, the one through stars with fewer links: those say more about how the two belong together.
 */
export function pathBetween(from, to, neighbours) {
  if (from === to) return [from];
  const reached = new Map([[from, { steps: 0, cost: 0, before: null }]]);
  const queue = [from];
  // Every star is taken after all stars that are a step closer, so what it cost to get there is final by then.
  for (let i = 0; i < queue.length; i += 1) {
    const node = queue[i];
    const { steps, cost } = reached.get(node);
    if (node === to) break;
    const next = cost + (node === from ? 0 : Math.log(1 + neighbours.get(node).size));
    for (const other of neighbours.get(node) ?? []) {
      const known = reached.get(other);
      if (!known) {
        reached.set(other, { steps: steps + 1, cost: next, before: node });
        queue.push(other);
      } else if (known.steps === steps + 1 && next < known.cost) Object.assign(known, { cost: next, before: node });
    }
  }
  if (!reached.has(to)) return null;
  const path = [];
  for (let node = to; node; node = reached.get(node).before) path.unshift(node);
  return path;
}
