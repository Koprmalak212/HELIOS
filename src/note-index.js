import { findLinks, nameKey, tagsOf, targetKey } from '../shared/syntax.js';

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
      paths.set(sectorId, [...pathOf(sector.parent_id), sector.name]);
    }
    return paths.get(sectorId);
  };
  const byTitle = new Map();
  const starById = new Map();
  for (const star of stars) {
    const entry = { ...star, path: pathOf(star.sector_id) };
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
    return (same.find((star) => star.sector_id === sectorId) ?? same[0])?.id ?? null;
  }

  /** The shortest target that leads to a star from a note in that sector. */
  function targetFor(starId, sectorId) {
    const { title, path } = starById.get(starId);
    return resolve(title, sectorId) === starId ? title : [...path, title].join('/');
  }

  return { resolve, targetFor, pathOf, star: (id) => starById.get(id) };
}

/** Keeps star_links and star_tags in step with the text of the stars. */
export function noteIndex(db) {
  const sectorsOf = db.prepare('SELECT id, parent_id, name FROM sectors WHERE galaxy_id = ?');
  const starsOf = db.prepare('SELECT id, sector_id, title FROM stars WHERE galaxy_id = ?');
  const starById = db.prepare('SELECT id, galaxy_id, sector_id, body FROM stars WHERE id = ?');
  const linksOf = db.prepare('SELECT target, to_id FROM star_links WHERE from_id = ?');
  const tagsOfStar = db.prepare('SELECT tag FROM star_tags WHERE star_id = ? ORDER BY position').pluck();
  const clearLinks = db.prepare('DELETE FROM star_links WHERE from_id = ?');
  const addLink = db.prepare('INSERT INTO star_links (from_id, target, to_id) VALUES (?, ?, ?)');
  const clearTags = db.prepare('DELETE FROM star_tags WHERE star_id = ?');
  const addTag = db.prepare('INSERT INTO star_tags (star_id, tag, position) VALUES (?, ?, ?)');
  const galaxyLinks = db.prepare(`SELECT l.from_id, l.target, l.to_id, s.sector_id FROM star_links l
    JOIN stars s ON s.id = l.from_id WHERE s.galaxy_id = ?`);
  const point = db.prepare('UPDATE star_links SET to_id = ? WHERE from_id = ? AND target = ?');

  const resolverFor = (galaxyId) => resolver(sectorsOf.all(galaxyId), starsOf.all(galaxyId));

  /** Reads a star's text again. Returns whether its links or tags changed. */
  function read(starId, known) {
    const star = starById.get(starId);
    const targets = [...new Set(findLinks(star.body).map((link) => targetKey(link.target)).filter(Boolean))];
    const tags = tagsOf(star.body);
    const before = linksOf.all(starId);
    const { resolve } = targets.length ? known ?? resolverFor(star.galaxy_id) : {};
    const links = targets.map((target) => [target, resolve(target, star.sector_id)]);
    const newLinks = JSON.stringify(links.toSorted()) !== JSON.stringify(before.map((link) => [link.target, link.to_id]).toSorted());
    const newTags = JSON.stringify(tags) !== JSON.stringify(tagsOfStar.all(starId));
    if (newLinks) {
      clearLinks.run(starId);
      for (const [target, to] of links) addLink.run(starId, target, to);
    }
    if (newTags) {
      clearTags.run(starId);
      tags.forEach((tag, position) => addTag.run(starId, tag, position));
    }
    return newLinks || newTags;
  }

  /**
   * Makes a change to the tree of a galaxy while every link stays with its star. Where the change would
   * lead a link elsewhere, the link gets another text. Returns those as Map(star id → Map(target key → new target)).
   */
  function keepLinks(galaxyId, change) {
    const before = galaxyLinks.all(galaxyId);
    const result = change();
    const now = resolverFor(galaxyId);
    const rewrites = new Map();
    for (const { from_id: from, target, to_id: to } of before) {
      const source = now.star(from);
      if (!source) continue;
      const found = now.resolve(target, source.sector_id);
      if (found === to) continue;
      if (to !== null && now.star(to)) {
        if (!rewrites.has(from)) rewrites.set(from, new Map());
        rewrites.get(from).set(target, now.targetFor(to, source.sector_id));
      } else point.run(found, from, target);
    }
    return { result, rewrites };
  }

  return { read, keepLinks, resolverFor };
}
