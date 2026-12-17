import { MAX_NAME, nameKey, nameProblem, targetKey } from '../shared/syntax.js';
import { HttpError } from './validate.js';
import { WRECK_GONE } from './wreckage.js';

export const MAX_DEPTH = 12;
// Room for a large reference, such as a whole wiki.
export const MAX_STARS = 20_000;

/** How many levels deep a list of sectors goes, parents first, as in a wreck. */
function depthWithin(sectors) {
  const depth = new Map();
  for (const one of sectors) depth.set(one.id, (depth.get(one.parentId) ?? 0) + 1);
  return Math.max(0, ...depth.values());
}

/**
 * Creating, renaming, moving and deleting sectors and stars, and bringing them back from Wreckage.
 * `changed(galaxyId)` runs after each change. `noted(galaxyId, type, stars, userId)` hears which stars were created,
 * changed (renamed or moved), deleted or restored, as [{ id, title }]; renaming or moving a sector is not noted.
 */
export function starTree({ db, index, docs, wreckage, now, maxStars = MAX_STARS, changed, removed, noted = () => {} }) {
  const sector = db.prepare('SELECT id, parent_id, name FROM sectors WHERE id = ? AND galaxy_id = ?');
  const star = db.prepare('SELECT id, sector_id, title FROM stars WHERE id = ? AND galaxy_id = ?');
  const sectors = db.prepare('SELECT id, parent_id AS parentId, name FROM sectors WHERE galaxy_id = ?');
  const stars = db.prepare('SELECT id, sector_id AS sectorId, title FROM stars WHERE galaxy_id = ?');
  const countStars = db.prepare('SELECT count(*) FROM stars WHERE galaxy_id = ?').pluck();
  const sectorByKey = db.prepare('SELECT id FROM sectors WHERE galaxy_id = ? AND parent_id IS ? AND name_key = ?').pluck();
  const starByKey = db.prepare('SELECT id FROM stars WHERE galaxy_id = ? AND sector_id IS ? AND title_key = ?').pluck();
  const addSector = db.prepare('INSERT INTO sectors (galaxy_id, parent_id, name, name_key) VALUES (?, ?, ?, ?)');
  const setSector = db.prepare('UPDATE sectors SET name = ?, name_key = ?, parent_id = ? WHERE id = ? AND galaxy_id = ?');
  const dropSector = db.prepare('DELETE FROM sectors WHERE id = ? AND galaxy_id = ?');
  const addStar = db.prepare(`INSERT INTO stars (galaxy_id, sector_id, title, title_key, doc, body, created_at, created_by, updated_at, updated_by)
    VALUES (@galaxyId, @sectorId, @title, @key, @doc, @body, @at, @userId, @at, @userId)`);
  const setStar = db.prepare('UPDATE stars SET title = ?, title_key = ?, sector_id = ? WHERE id = ? AND galaxy_id = ?');
  const dropStar = db.prepare('DELETE FROM stars WHERE id = ? AND galaxy_id = ?');
  const within = db.prepare(`WITH RECURSIVE inside(id) AS (SELECT ? UNION ALL SELECT s.id FROM sectors s JOIN inside i ON s.parent_id = i.id)
    SELECT id FROM inside`).pluck();
  const depthOf = db.prepare(`WITH RECURSIVE up(id, parent_id) AS (SELECT id, parent_id FROM sectors WHERE id = ?
    UNION ALL SELECT s.id, s.parent_id FROM sectors s JOIN up ON s.id = up.parent_id) SELECT count(*) FROM up`).pluck();

  const notFound = (what) => new HttpError(404, `This ${what} could not be found. Somebody may have deleted it.`);
  const full = () => new HttpError(400, `A galaxy holds at most ${maxStars.toLocaleString('en')} stars.`);
  const taken = (what, name) => new HttpError(409, `There is already a ${what} called “${name}” here.`, { name: 'Choose another name.' });

  function getSector(galaxyId, id) {
    if (id === null) return null;
    return sector.get(id, galaxyId) ?? (() => { throw notFound('sector'); })();
  }
  function getStar(galaxyId, id) {
    return star.get(id, galaxyId) ?? (() => { throw notFound('star'); })();
  }

  /** Every change to the tree goes through here, so that no link ends up at another star. */
  function change(galaxyId, userId, work) {
    docs.settle(galaxyId);
    const result = db.transaction(() => {
      const kept = index.keepLinks(galaxyId, work);
      docs.rewriteLinks(galaxyId, kept.rewrites, userId);
      return kept.result;
    })();
    changed(galaxyId);
    return result;
  }

  function insertSector(galaxyId, parentId, name) {
    getSector(galaxyId, parentId);
    if (parentId !== null && depthOf.get(parentId) >= MAX_DEPTH) throw new HttpError(400, `Sectors can be at most ${MAX_DEPTH} deep.`);
    if (sectorByKey.get(galaxyId, parentId, nameKey(name))) throw taken('sector', name);
    return Number(addSector.run(galaxyId, parentId, name, nameKey(name)).lastInsertRowid);
  }

  /** Follows names down from the top, and creates the sectors that are missing. */
  function sectorAt(galaxyId, names) {
    let parentId = null;
    for (const name of names) parentId = sectorByKey.get(galaxyId, parentId, nameKey(name)) ?? insertSector(galaxyId, parentId, name);
    return parentId;
  }

  function insertStar(galaxyId, userId, { sectorId, title, body = '' }) {
    getSector(galaxyId, sectorId);
    if (starByKey.get(galaxyId, sectorId, nameKey(title))) throw taken('star', title);
    if (countStars.get(galaxyId) >= maxStars) throw full();
    const id = Number(addStar.run({
      galaxyId, sectorId, title, key: nameKey(title), userId, at: now().toISOString(), ...docs.newDoc(body),
    }).lastInsertRowid);
    return id;
  }

  return {
    getStar,
    hasSector: (galaxyId, id) => Boolean(sector.get(id, galaxyId)),
    starByKey: (galaxyId, sectorId, title) => starByKey.get(galaxyId, sectorId, nameKey(title)) ?? null,
    list: (galaxyId) => ({ sectors: sectors.all(galaxyId), stars: stars.all(galaxyId) }),

    /** For several additions at once, as an import does. Each star is { path, title, body }. */
    addAll(galaxyId, userId, additions) {
      const ids = change(galaxyId, userId, () => {
        const added = additions.map(({ path, title, body }) => insertStar(galaxyId, userId, { sectorId: sectorAt(galaxyId, path), title, body }));
        const known = index.resolverFor(galaxyId);
        added.forEach((id) => index.read(id, known));
        return added;
      });
      noted(galaxyId, 'star.created', ids.map((id, i) => ({ id, title: additions[i].title })), userId);
      return ids;
    },

    createSector: (galaxyId, userId, { name, parentId }) => change(galaxyId, userId, () => insertSector(galaxyId, parentId, name)),

    updateSector(galaxyId, userId, id, { name, parentId }) {
      getSector(galaxyId, id);
      const inside = within.all(id);
      if (inside.includes(parentId)) throw new HttpError(400, 'A sector cannot be moved into itself.');
      getSector(galaxyId, parentId);
      const same = sectorByKey.get(galaxyId, parentId, nameKey(name));
      if (same && same !== id) throw taken('sector', name);
      const below = Math.max(...inside.map((inner) => depthOf.get(inner))) - depthOf.get(id) + 1;
      if ((parentId === null ? 0 : depthOf.get(parentId)) + below > MAX_DEPTH) throw new HttpError(400, `Sectors can be at most ${MAX_DEPTH} deep.`);
      change(galaxyId, userId, () => setSector.run(name, nameKey(name), parentId, id, galaxyId));
    },

    /** Moves the sector to Wreckage, with the stars and sectors in it. */
    deleteSector(galaxyId, userId, id) {
      getSector(galaxyId, id);
      const inside = new Set(within.all(id));
      const goneStars = stars.all(galaxyId).filter((one) => inside.has(one.sectorId));
      const gone = goneStars.map((one) => one.id);
      // What was typed in the last moment goes along. After forget() it could not be saved any more.
      docs.settle(galaxyId);
      docs.forget(gone);
      db.transaction(() => {
        let wreckId;
        change(galaxyId, userId, () => {
          wreckId = wreckage.keepSector(galaxyId, userId, id);
          dropSector.run(id, galaxyId);
        });
        wreckage.markAfter(wreckId);
      })();
      removed(galaxyId, gone);
      noted(galaxyId, 'star.deleted', goneStars.map(({ id: starId, title }) => ({ id: starId, title })), userId);
    },

    createStar(galaxyId, userId, input) {
      const id = change(galaxyId, userId, () => {
        const created = insertStar(galaxyId, userId, input);
        index.read(created);
        return created;
      });
      noted(galaxyId, 'star.created', [{ id, title: input.title }], userId);
      return id;
    },

    /** The star a [[target]] leads to from a note in that sector. It is created when there is none. */
    followLink(galaxyId, userId, target, sectorId) {
      const found = index.resolverFor(galaxyId).resolve(target, sectorId);
      if (found) return { id: found, isNew: false };
      const names = target.replace(/\.md$/i, '').split('/').map((name) => name.trim().replace(/\s+/g, ' ')).filter((name) => name && name !== '.');
      for (const name of names) {
        const problem = name.length > MAX_NAME ? `Keep names under ${MAX_NAME} characters.` : nameProblem(name);
        if (problem) throw new HttpError(400, `“${name}” cannot be the name of a star. ${problem}`);
      }
      if (!targetKey(target)) throw new HttpError(400, 'This link has no title.');
      const id = change(galaxyId, userId, () => {
        const home = names.length > 1 ? sectorAt(galaxyId, names.slice(0, -1)) : sectorId;
        const created = insertStar(galaxyId, userId, { sectorId: home, title: names.at(-1) });
        index.read(created);
        return created;
      });
      noted(galaxyId, 'star.created', [{ id, title: names.at(-1) }], userId);
      return { id, isNew: true };
    },

    updateStar(galaxyId, userId, id, { title, sectorId }) {
      getStar(galaxyId, id);
      getSector(galaxyId, sectorId);
      const same = starByKey.get(galaxyId, sectorId, nameKey(title));
      if (same && same !== id) throw taken('star', title);
      change(galaxyId, userId, () => setStar.run(title, nameKey(title), sectorId, id, galaxyId));
      noted(galaxyId, 'star.changed', [{ id, title }], userId);
    },

    /** Moves the star to Wreckage. */
    deleteStar(galaxyId, userId, id) {
      const { title } = getStar(galaxyId, id);
      docs.settle(galaxyId);
      docs.forget([id]);
      db.transaction(() => {
        let wreckId;
        change(galaxyId, userId, () => {
          wreckId = wreckage.keepStar(galaxyId, userId, id);
          dropStar.run(id, galaxyId);
        });
        wreckage.markAfter(wreckId);
      })();
      removed(galaxyId, [id]);
      noted(galaxyId, 'star.deleted', [{ id, title }], userId);
    },

    /**
     * Brings a wreck back with its ids, text, history and links. It goes where it was, or to the top when that
     * sector is gone, and gets a number when its name is taken there. Links that would now lead elsewhere
     * get another text, as with every change to the tree.
     */
    // Not through change(): its "before" would miss the links that putBack sets again, and keepLinks would undo
    // them. The steps are the same, by hand: settle, put back, keepLinks, rewriteLinks, changed.
    restore(galaxyId, userId, wreckId) {
      if (!wreckage.find(galaxyId, wreckId)) throw new HttpError(404, WRECK_GONE);
      docs.settle(galaxyId);
      const result = db.transaction(() => {
        const wreck = wreckage.find(galaxyId, wreckId);
        const contents = wreckage.contents(wreckId);
        if (countStars.get(galaxyId) + contents.stars.length > maxStars) throw full();
        let placeId = wreck.placeId !== null && sector.get(wreck.placeId, galaxyId) ? wreck.placeId : null;
        if (placeId !== null && wreck.kind === 'sector' && depthOf.get(placeId) + depthWithin(contents.sectors) > MAX_DEPTH) placeId = null;
        const isTaken = (key) => (wreck.kind === 'star' ? starByKey : sectorByKey).get(galaxyId, placeId, key);
        let text = wreck.name;
        for (let n = 2; isTaken(nameKey(text)); n += 1) text = `${wreck.name.slice(0, MAX_NAME - 6)} ${n}`;
        wreckage.putBack(galaxyId, wreckId, { placeId, name: { text, key: nameKey(text) } }, contents);
        // Links elsewhere that now lead to what came back, and texts that have to change to keep their star.
        const kept = index.keepLinks(galaxyId, () => null);
        docs.rewriteLinks(galaxyId, kept.rewrites, userId);
        const known = index.resolverFor(galaxyId);
        for (const star of contents.stars) index.read(star.id, known);
        return {
          stars: contents.stars.map((star) => star.id),
          sectorId: wreck.kind === 'sector' ? contents.sectors[0].id : placeId,
          renamedTo: text === wreck.name ? null : text,
          isAtTop: wreck.placeId !== null && placeId === null,
        };
      })();
      changed(galaxyId);
      noted(galaxyId, 'star.restored', result.stars.map((starId) => ({ id: starId })), userId);
      return result;
    },
  };
}
