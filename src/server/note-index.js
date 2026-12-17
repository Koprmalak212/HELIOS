import { resolver } from '../shared/resolver.js';
import { findLinks, tagsOf, targetKey } from '../shared/syntax.js';

/** Keeps star_links and star_tags in step with the text of the stars. */
export function noteIndex(db) {
  const sectorsOf = db.prepare('SELECT id, parent_id AS parentId, name FROM sectors WHERE galaxy_id = ?');
  const starsOf = db.prepare('SELECT id, sector_id AS sectorId, title FROM stars WHERE galaxy_id = ?');
  const starById = db.prepare('SELECT id, galaxy_id, sector_id, body FROM stars WHERE id = ?');
  const linksOf = db.prepare('SELECT target, to_id FROM star_links WHERE from_id = ?');
  const tagsOfStar = db.prepare('SELECT tag FROM star_tags WHERE star_id = ? ORDER BY position').pluck();
  const clearLinks = db.prepare('DELETE FROM star_links WHERE from_id = ?');
  const addLink = db.prepare('INSERT INTO star_links (from_id, target, to_id) VALUES (?, ?, ?)');
  const clearTags = db.prepare('DELETE FROM star_tags WHERE star_id = ?');
  const addTag = db.prepare('INSERT INTO star_tags (star_id, tag, position) VALUES (?, ?, ?)');
  const galaxyLinks = db.prepare(`SELECT l.from_id, l.target, l.to_id FROM star_links l
    JOIN stars s ON s.id = l.from_id WHERE s.galaxy_id = ?`);
  const point = db.prepare('UPDATE star_links SET to_id = ? WHERE from_id = ? AND target = ?');

  let held = null; // { galaxyId, known }: the names of a galaxy, while only texts change
  const resolverFor = (galaxyId) => (held?.galaxyId === galaxyId ? held.known : resolver(sectorsOf.all(galaxyId), starsOf.all(galaxyId)));
  /**
   * Runs `work` with the names of the galaxy read once. Only for work that changes texts and no names: rewriting the
   * links of many stars would read them again for each star, which takes long in a large galaxy.
   */
  function sameNames(galaxyId, work) {
    if (held) return work();
    held = { galaxyId, known: resolverFor(galaxyId) };
    try {
      return work();
    } finally {
      held = null;
    }
  }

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
      const found = now.resolve(target, source.sectorId);
      if (found === to) continue;
      if (to !== null && now.star(to)) {
        if (!rewrites.has(from)) rewrites.set(from, new Map());
        rewrites.get(from).set(target, now.targetFor(to, source.sectorId));
      } else point.run(found, from, target);
    }
    return { result, rewrites };
  }

  /** Points every link of a galaxy at the star its text leads to now. For when all texts and names were put back. */
  function pointAll(galaxyId) {
    const now = resolverFor(galaxyId);
    for (const { from_id: from, target, to_id: to } of galaxyLinks.all(galaxyId)) {
      const found = now.resolve(target, now.star(from).sectorId);
      if (found !== to) point.run(found, from, target);
    }
  }

  return { read, keepLinks, pointAll, resolverFor, sameNames };
}
