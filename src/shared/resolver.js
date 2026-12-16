import { nameKey, targetKey } from './syntax.js';

/**
 * Finds what a [[target]] points to within one galaxy. A title alone prefers a star in the sector of
 * the note it is written in, then the one highest in the tree. A path has to match the end of the
 * star's own path.
 */
export function resolver(sectors, stars) {
  const sectorById = new Map(sectors.map((sector) => [sector.id, sector]));
  const paths = new Map();
  const pathOf = (sectorId) => {
    if (sectorId === null) return [];
    if (!paths.has(sectorId)) {
      const sector = sectorById.get(sectorId);
      paths.set(sectorId, [...pathOf(sector.parentId), sector.name]);
    }
    return paths.get(sectorId);
  };
  const byTitle = new Map();
  const starById = new Map();
  for (const star of stars) {
    const entry = { ...star, path: pathOf(star.sectorId) };
    entry.key = [...entry.path, star.title].map(nameKey).join('/');
    starById.set(star.id, entry);
    const key = nameKey(star.title);
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push(entry);
  }
  for (const list of byTitle.values()) list.sort((a, b) => a.path.length - b.path.length || a.id - b.id);

  function resolve(target, sectorId = null) {
    const key = targetKey(target);
    const same = byTitle.get(key.split('/').at(-1)) ?? [];
    if (key.includes('/')) return (same.find((star) => star.key === key) ?? same.find((star) => star.key.endsWith(`/${key}`)))?.id ?? null;
    return (same.find((star) => star.sectorId === sectorId) ?? same[0])?.id ?? null;
  }

  /** The shortest target that leads to a star from a note in that sector. */
  function targetFor(starId, sectorId) {
    const { title, path } = starById.get(starId);
    return resolve(title, sectorId) === starId ? title : [...path, title].join('/');
  }

  return { resolve, targetFor, pathOf, star: (id) => starById.get(id), sector: (id) => sectorById.get(id) };
}
