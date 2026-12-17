import { nameKey } from '../shared/syntax.js';

/** Sectors with the ones they are in before them. */
export function parentsFirst(sectors) {
  const inside = Map.groupBy(sectors, (sector) => sector.parent);
  const ordered = [];
  const add = (parent) => (inside.get(parent) ?? []).forEach((sector) => { ordered.push(sector); add(sector.id); });
  add(null);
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
 * the one with the same number. Something that came back with a new number is found by its place and its name.
 */
export function matching(then, now) {
  const sectors = new Map();
  const stars = new Map();
  const match = (found, wanted, there, placeOf, nameOf) => {
    const known = new Set(wanted.map(({ id }) => id));
    const alive = new Set(there.map(({ id }) => id));
    const byPlace = new Map(there.filter(({ id }) => !known.has(id)).map((one) => [`${placeOf(one)} ${nameKey(nameOf(one))}`, one.id]));
    for (const one of wanted) {
      const place = placeOf(one);
      if (alive.has(one.id)) found.set(one.id, one.id);
      else if (place === null || sectors.has(place)) {
        const id = byPlace.get(`${place === null ? null : sectors.get(place)} ${nameKey(nameOf(one))}`);
        if (id !== undefined) found.set(one.id, id);
      }
    }
  };
  match(sectors, parentsFirst(then.sectors), now.sectors, (one) => one.parent, (one) => one.name);
  match(stars, then.stars, now.stars, (one) => one.sector, (one) => one.title);
  return { sectors, stars };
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
  const commentsNow = new Set(after.stars.flatMap((star) => star.comments.map(({ id }) => id)));
  const parts = [
    ...['daily', 'periods', 'templates'].some((part) => !same(its.then[part], its.now[part])) ? ['templates'] : [],
    ...same(constellations, its.now.constellations) ? [] : ['constellations'],
    ...its.then.theme === its.now.theme && same(its.then.styles, its.now.styles) ? [] : ['looks'],
    ...its.then.plugins.some(({ key }) => !keys.has(key)) ? ['plugins'] : [],
    ...before.stars.some((star) => found.stars.has(star.id) && star.comments.some(({ id }) => !commentsNow.has(id))) ? ['comments'] : [],
  ];
  return { stars, sectors, parts };
}
