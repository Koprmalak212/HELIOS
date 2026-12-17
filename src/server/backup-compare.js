import { nameKey } from '../shared/syntax.js';

/** Sectors with the ones they are in before them. */
export function parentsFirst(sectors) {
  const inside = Map.groupBy(sectors, (sector) => sector.parent);
  const ordered = [];
  // Not with a function that calls itself: a file can have thousands of sectors in each other.
  const next = (inside.get(null) ?? []).toReversed();
  while (next.length) {
    const sector = next.pop();
    ordered.push(sector);
    next.push(...(inside.get(sector.id) ?? []).toReversed());
  }
  return ordered;
}

/** For each sector, the names from the top down to it. */
export function pathsOf(sectors) {
  const paths = new Map([[null, []]]);
  for (const { id, parent, name } of parentsFirst(sectors)) paths.set(id, [...paths.get(parent), name]);
  return paths;
}

/**
 * What each sector and star of a backup is now: Map(number then → number now), without the ones that are gone. That is
 * the one with the same number, or a star that was put back with a new number and says which one it had first
 * (`origin`). What is left is found by its place and its name.
 */
export function matching(then, now) {
  const sectors = new Map();
  const stars = new Map();
  const match = (found, wanted, there, placeOf, nameOf) => {
    const known = new Set(wanted.map(({ id }) => id));
    const alive = new Set(there.map(({ id }) => id));
    const others = there.filter(({ id }) => !known.has(id));
    const byOrigin = new Map(others.filter(({ origin }) => origin).map(({ id, origin }) => [origin, id]));
    const taken = new Set();
    for (const { id, origin } of wanted) {
      const its = alive.has(id) ? id : byOrigin.get(origin ?? id);
      if (its === undefined || taken.has(its)) continue;
      found.set(id, its);
      taken.add(its);
    }
    const byPlace = new Map(others.filter(({ id }) => !taken.has(id)).map((one) => [`${placeOf(one)} ${nameKey(nameOf(one))}`, one.id]));
    for (const one of wanted) {
      const place = placeOf(one);
      if (!found.has(one.id) && (place === null || sectors.has(place))) {
        const id = byPlace.get(`${place === null ? null : sectors.get(place)} ${nameKey(nameOf(one))}`);
        if (id !== undefined) found.set(one.id, id);
      }
    }
  };
  match(sectors, parentsFirst(then.sectors), now.sectors, (one) => one.parent, (one) => one.name);
  match(stars, then.stars, now.stars, (one) => one.sector, (one) => one.title);
  return { sectors, stars };
}

/**
 * Looks on a star for a comment of a backup: the one with its number, or, when that number was taken when it was put
 * back, the one that was written at the same moment and says the same.
 */
export function commentFinder(comments) {
  const words = ({ createdAt, body }) => `${createdAt} ${body}`;
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const byWords = new Map(comments.map((comment) => [words(comment), comment]));
  return (comment) => byId.get(comment.id) ?? byWords.get(words(comment));
}

const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);
const treeOf = (opened) => ({ sectors: opened.top.sectors, stars: [...opened.stars()] });

/** What differs between a backup and now, both as backups.open() gives them. */
export function compare(then, now) {
  const before = treeOf(then);
  const after = treeOf(now);
  const found = matching(before, after);
  const pathThen = pathsOf(before.sectors);
  const pathNow = pathsOf(after.sectors);
  const thenOf = new Map([...found.sectors].map(([old, id]) => [id, old]));
  const placeNow = (sector) => (sector === null ? null : found.sectors.get(sector));
  const starNow = new Map(after.stars.map((star) => [star.id, star]));
  const sectorNow = new Map(after.sectors.map((sector) => [sector.id, sector]));

  const stars = [];
  for (const star of before.stars) {
    const its = starNow.get(found.stars.get(star.id));
    const kinds = its ? [
      its.text !== star.text && 'changed', its.title !== star.title && 'renamed', its.sector !== placeNow(star.sector) && 'moved',
    ].filter(Boolean) : ['deleted'];
    if (!kinds.length) continue;
    stars.push({ id: star.id, kinds, title: star.title, sector: star.sector, path: pathThen.get(star.sector), now: its ? { id: its.id, title: its.title, path: pathNow.get(its.sector) } : null });
  }
  const isFound = new Set(found.stars.values());
  for (const star of after.stars) {
    if (isFound.has(star.id)) continue;
    const path = pathNow.get(star.sector);
    stars.push({ id: null, kinds: ['added'], title: star.title, sector: thenOf.get(star.sector) ?? null, path, now: { id: star.id, title: star.title, path } });
  }

  const sectors = [];
  for (const sector of before.sectors) {
    const its = sectorNow.get(found.sectors.get(sector.id));
    const kinds = its ? [its.name !== sector.name && 'renamed', its.parent !== placeNow(sector.parent) && 'moved'].filter(Boolean) : ['deleted'];
    if (kinds.length) sectors.push({ id: sector.id, kinds, path: pathThen.get(sector.id), now: its ? { path: pathNow.get(its.id) } : null });
  }
  for (const sector of after.sectors) {
    if (!thenOf.has(sector.id)) sectors.push({ id: null, kinds: ['added'], path: pathNow.get(sector.id), now: { path: pathNow.get(sector.id) } });
  }

  const its = { then: then.top, now: now.top };
  const constellations = its.then.constellations.map(({ name, stars: ids }) => ({ name, stars: ids.map((id) => found.stars.get(id) ?? id) }));
  const keys = new Set(its.now.plugins.map(({ key }) => key));
  const lostComments = (star) => {
    const its = star.comments.length > 0 && starNow.get(found.stars.get(star.id));
    if (!its) return false;
    const find = commentFinder(its.comments);
    return star.comments.some((comment) => !find(comment));
  };
  const parts = [
    ...['daily', 'periods', 'templates'].some((part) => !same(its.then[part], its.now[part])) ? ['templates'] : [],
    ...same(constellations, its.now.constellations) ? [] : ['constellations'],
    ...its.then.theme === its.now.theme && same(its.then.styles, its.now.styles) ? [] : ['looks'],
    ...its.then.plugins.some(({ key }) => !keys.has(key)) ? ['plugins'] : [],
    ...before.stars.some(lostComments) ? ['comments'] : [],
  ];
  return { stars, sectors, parts };
}
