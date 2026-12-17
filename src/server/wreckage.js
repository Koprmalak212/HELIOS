// Wreckage: what was deleted from a galaxy, kept for WRECKAGE_DAYS so that it can come back. A delete copies
// the rows here and then deletes them as before, so nothing else in HELIOS has to know about Wreckage.

export const WRECKAGE_DAYS = 30;
/** Tables with a star_id that waits while its star is in Wreckage, and goes when the star is gone for good. */
const WAITING = ['pins', 'comments', 'public_links', 'reminders'];
export const WRECK_GONE = 'This is not in Wreckage any more. Somebody restored it or deleted it for good.';
const DAY = 86_400_000;

/** Keeping, listing and removing wrecks. Bringing them back is in tree.js, where every change to the tree is. */
export function galaxyWreckage({ db, now }) {
  const sectorOf = db.prepare('SELECT id, parent_id AS parentId, name FROM sectors WHERE id = ? AND galaxy_id = ?');
  const starOf = db.prepare('SELECT id, sector_id AS sectorId, title FROM stars WHERE id = ? AND galaxy_id = ?');
  const within = db.prepare(`WITH RECURSIVE inside(id) AS (SELECT ? UNION ALL SELECT s.id FROM sectors s JOIN inside i ON s.parent_id = i.id)
    SELECT id FROM inside`).pluck();
  const addWreck = db.prepare(`INSERT INTO wrecks (galaxy_id, kind, name, place_id, path, stars, deleted_at, deleted_by)
    VALUES (@galaxyId, @kind, @name, @placeId, @path, @stars, @at, @userId)`);
  const copySector = db.prepare(`INSERT INTO wreck_sectors (wreck_id, id, parent_id, name, name_key)
    SELECT ?, id, parent_id, name, name_key FROM sectors WHERE id = ?`);
  const copyStar = db.prepare(`INSERT INTO wreck_stars (wreck_id, id, sector_id, title, title_key, doc, body, created_at, created_by, updated_at, updated_by, origin)
    SELECT ?, id, sector_id, title, title_key, doc, body, created_at, created_by, updated_at, updated_by, origin FROM stars WHERE id = ?`);
  const copyVersions = db.prepare(`INSERT INTO wreck_versions (wreck_id, id, star_id, title, body, reason, edited_by, saved_at)
    SELECT ?, id, star_id, title, body, reason, edited_by, saved_at FROM star_versions WHERE star_id = ?`);
  const starsIn = db.prepare('SELECT id FROM stars WHERE galaxy_id = ? AND sector_id = ?').pluck();
  const copyLinksFrom = db.prepare(`INSERT INTO wreck_links (wreck_id, kind, from_id, target, to_id)
    SELECT ?, 'out', from_id, target, to_id FROM star_links WHERE from_id = ?`);
  const linksTo = db.prepare('SELECT from_id, target FROM star_links WHERE to_id = ?');
  const addLinkTo = db.prepare(`INSERT INTO wreck_links (wreck_id, kind, from_id, target, to_id) VALUES (?, 'in', ?, ?, ?)`);
  const gone = WAITING.map((table) => db.prepare(`DELETE FROM ${table}
    WHERE star_id NOT IN (SELECT id FROM stars) AND star_id NOT IN (SELECT id FROM wreck_stars)`));
  // A read-only link to a sector waits the same way.
  gone.push(db.prepare(`DELETE FROM public_links WHERE sector_id IS NOT NULL
    AND sector_id NOT IN (SELECT id FROM sectors) AND sector_id NOT IN (SELECT id FROM wreck_sectors)`));
  const forgetGone = () => gone.forEach((statement) => statement.run());
  // After the delete: where each link to the wreck leads now.
  const markAfter = db.prepare(`UPDATE wreck_links SET after_id = (SELECT l.to_id FROM star_links l WHERE l.from_id = wreck_links.from_id
    AND l.target = wreck_links.target) WHERE wreck_id = ? AND kind = 'in'`);

  const putSector = db.prepare('INSERT INTO sectors (id, galaxy_id, parent_id, name, name_key) VALUES (@id, @galaxyId, @parentId, @name, @nameKey)');
  // Somebody who wrote the star can have left HELIOS since.
  const putStar = db.prepare(`INSERT INTO stars (id, galaxy_id, sector_id, title, title_key, doc, body, created_at, created_by, updated_at, updated_by, origin)
    VALUES (@id, @galaxyId, @sectorId, @title, @titleKey, @doc, @body, @createdAt, (SELECT id FROM users WHERE id = @createdBy),
    @updatedAt, (SELECT id FROM users WHERE id = @updatedBy), @origin)`);
  const putVersions = db.prepare(`INSERT INTO star_versions (id, star_id, title, body, reason, edited_by, saved_at)
    SELECT id, star_id, title, body, reason, edited_by, saved_at FROM wreck_versions WHERE wreck_id = ? ORDER BY id`);
  // The links of the stars that come back. A star they led to that is gone now makes them missing links.
  const putLinksFrom = db.prepare(`INSERT INTO star_links (from_id, target, to_id)
    SELECT w.from_id, w.target, (SELECT id FROM stars WHERE id = w.to_id) FROM wreck_links w WHERE w.wreck_id = ? AND w.kind = 'out'`);
  // A link to a star that comes back leads to it again, unless it was changed after the delete.
  const putLinksTo = db.prepare(`UPDATE star_links SET to_id = w.to_id FROM wreck_links w
    WHERE w.wreck_id = ? AND w.kind = 'in' AND star_links.from_id = w.from_id AND star_links.target = w.target
    AND star_links.to_id IS w.after_id`);

  const list = db.prepare(`SELECT w.id, w.kind, w.name, w.path, w.stars, w.deleted_at AS deletedAt, u.display_name AS deletedBy
    FROM wrecks w LEFT JOIN users u ON u.id = w.deleted_by WHERE w.galaxy_id = ? ORDER BY w.id DESC`);
  const find = db.prepare('SELECT id, kind, name, place_id AS placeId FROM wrecks WHERE id = ? AND galaxy_id = ?');
  const sectorsOf = db.prepare('SELECT id, parent_id AS parentId, name, name_key AS nameKey FROM wreck_sectors WHERE wreck_id = ?');
  const starsOf = db.prepare(`SELECT id, sector_id AS sectorId, title, title_key AS titleKey, doc, body, created_at AS createdAt,
    created_by AS createdBy, updated_at AS updatedAt, updated_by AS updatedBy, origin FROM wreck_stars WHERE wreck_id = ? ORDER BY id`);
  const versionsOf = db.prepare(`SELECT id, star_id AS starId, title, body, reason, edited_by AS editedBy, saved_at AS savedAt
    FROM wreck_versions WHERE wreck_id = ? ORDER BY id`);
  const drop = db.prepare('DELETE FROM wrecks WHERE id = ? AND galaxy_id = ?');
  // For one star out of a wreck.
  const wreckOfStar = db.prepare('SELECT s.wreck_id FROM wreck_stars s JOIN wrecks w ON w.id = s.wreck_id WHERE s.id = ? AND w.galaxy_id = ?').pluck();
  const wreckOfSector = db.prepare('SELECT s.wreck_id FROM wrecks w JOIN wreck_sectors s ON s.wreck_id = w.id WHERE s.id = ? AND w.galaxy_id = ?').pluck();
  const starIdsOf = db.prepare('SELECT id FROM wreck_stars WHERE wreck_id = ?').pluck();
  const starInWreck = db.prepare(`SELECT id, doc, body, created_at AS createdAt, created_by AS createdBy, updated_at AS updatedAt, updated_by AS updatedBy, origin
    FROM wreck_stars WHERE wreck_id = ? AND id = ?`);
  const putVersionsOf = db.prepare(`INSERT INTO star_versions (id, star_id, title, body, reason, edited_by, saved_at)
    SELECT id, star_id, title, body, reason, edited_by, saved_at FROM wreck_versions WHERE wreck_id = ? AND star_id = ? ORDER BY id`);
  const putLinksToStar = db.prepare(`UPDATE star_links SET to_id = w.to_id FROM wreck_links w
    WHERE w.wreck_id = ? AND w.kind = 'in' AND w.to_id = ? AND star_links.from_id = w.from_id AND star_links.target = w.target
    AND star_links.to_id IS w.after_id`);
  const takeOut = [
    "DELETE FROM wreck_links WHERE wreck_id = @wreck AND (from_id = @star AND kind = 'out' OR to_id = @star AND kind = 'in')",
    'DELETE FROM wreck_versions WHERE wreck_id = @wreck AND star_id = @star',
    'DELETE FROM wreck_stars WHERE wreck_id = @wreck AND id = @star',
    'UPDATE wrecks SET stars = (SELECT count(*) FROM wreck_stars WHERE wreck_id = @wreck AND id <> @star) WHERE id = @wreck',
  ].map((sql) => db.prepare(sql));
  const dropOld = db.prepare('DELETE FROM wrecks WHERE deleted_at < ?');

  /** The names of the sectors from the top down to this one. */
  function pathTo(galaxyId, sectorId) {
    const names = [];
    for (let at = sectorId; at !== null;) {
      const sector = sectorOf.get(at, galaxyId);
      if (!sector) break;
      names.unshift(sector.name);
      at = sector.parentId;
    }
    return names;
  }

  function addFor(galaxyId, userId, { kind, name, placeId, stars }) {
    return Number(addWreck.run({
      galaxyId, kind, name, placeId, path: JSON.stringify(pathTo(galaxyId, placeId)), stars, at: now().toISOString(), userId,
    }).lastInsertRowid);
  }
  function keepStars(wreckId, starIds) {
    const inWreck = new Set(starIds);
    for (const starId of starIds) {
      copyStar.run(wreckId, starId);
      copyVersions.run(wreckId, starId);
      copyLinksFrom.run(wreckId, starId);
      for (const link of linksTo.all(starId)) if (!inWreck.has(link.from_id)) addLinkTo.run(wreckId, link.from_id, link.target, starId);
    }
  }

  const expiresAt = (deletedAt) => new Date(Date.parse(deletedAt) + WRECKAGE_DAYS * DAY).toISOString();

  return {
    /** Copies a star before it is deleted. Runs in the transaction of that delete. */
    keepStar(galaxyId, userId, starId) {
      const star = starOf.get(starId, galaxyId);
      const wreckId = addFor(galaxyId, userId, { kind: 'star', name: star.title, placeId: star.sectorId, stars: 1 });
      keepStars(wreckId, [starId]);
      return wreckId;
    },
    /** Copies a sector with its sectors and stars before it is deleted. */
    keepSector(galaxyId, userId, sectorId) {
      const sector = sectorOf.get(sectorId, galaxyId);
      const sectorIds = within.all(sectorId);
      const starIds = sectorIds.flatMap((id) => starsIn.all(galaxyId, id));
      const wreckId = addFor(galaxyId, userId, { kind: 'sector', name: sector.name, placeId: sector.parentId, stars: starIds.length });
      for (const id of sectorIds) copySector.run(wreckId, id);
      keepStars(wreckId, starIds);
      return wreckId;
    },
    /** After the delete itself: notes where the links to the wreck lead now. */
    markAfter: (wreckId) => markAfter.run(wreckId),
    list: (galaxyId) => list.all(galaxyId).map((wreck) => ({ ...wreck, path: JSON.parse(wreck.path), expiresAt: expiresAt(wreck.deletedAt) })),
    find: (galaxyId, wreckId) => find.get(wreckId, galaxyId),
    /** Everything in a wreck, as it was. Sectors come parents first. */
    contents(wreckId) {
      const sectors = sectorsOf.all(wreckId);
      const ids = new Set(sectors.map((sector) => sector.id));
      const ordered = [];
      const add = (parentId) => sectors.filter((sector) => (parentId === null ? !ids.has(sector.parentId) : sector.parentId === parentId))
        .forEach((sector) => { ordered.push(sector); add(sector.id); });
      add(null);
      return { sectors: ordered, stars: starsOf.all(wreckId), versions: versionsOf.all(wreckId) };
    },
    /**
     * Puts the rows of a wreck back, with their ids. The top sector or the star goes to `placeId` as `name`;
     * what is inside a sector keeps its place in it. Then the wreck is gone.
     */
    putBack(galaxyId, wreckId, { placeId, name }, { sectors, stars }) {
      const [top] = sectors;
      for (const sector of sectors) {
        const isTop = sector === top;
        putSector.run({ ...sector, galaxyId, parentId: isTop ? placeId : sector.parentId, name: isTop ? name.text : sector.name, nameKey: isTop ? name.key : sector.nameKey });
      }
      for (const star of stars) {
        const isTop = !top;
        putStar.run({ ...star, galaxyId, sectorId: isTop ? placeId : star.sectorId, title: isTop ? name.text : star.title, titleKey: isTop ? name.key : star.titleKey });
      }
      putVersions.run(wreckId);
      putLinksFrom.run(wreckId);
      putLinksTo.run(wreckId);
      drop.run(wreckId, galaxyId);
    },
    /**
     * Which of these stars and sectors are here: Map(id → wreck). `whole` are the wrecks that hold nothing else, so
     * they go when all of these come back.
     */
    look(galaxyId, starIds, sectorIds) {
      const here = (ids, wreckOf) => new Map(ids.map((id) => [id, wreckOf.get(id, galaxyId)]).filter(([, wreckId]) => wreckId !== undefined));
      const stars = here(starIds, wreckOfStar);
      const sectors = here(sectorIds, wreckOfSector);
      const whole = [...new Set([...stars.values(), ...sectors.values()])]
        .filter((wreckId) => starIdsOf.all(wreckId).every((id) => stars.has(id)) && sectorsOf.all(wreckId).every(({ id }) => sectors.has(id)));
      return { galaxyId, stars, sectors, whole: new Set(whole) };
    },
    /** One star comes out of its wreck, to another place and name, with its number, document, history and links. */
    takeStar(galaxyId, wreckId, starId, { sectorId, title, key }) {
      putStar.run({ ...starInWreck.get(wreckId, starId), galaxyId, sectorId, title, titleKey: key });
      putVersionsOf.run(wreckId, starId);
      putLinksToStar.run(wreckId, starId);
      for (const statement of takeOut) statement.run({ wreck: wreckId, star: starId });
    },
    /** After that: the wrecks that are empty now. `held` is what look() gave. */
    tidyUp: ({ galaxyId, whole }) => whole.forEach((wreckId) => drop.run(wreckId, galaxyId)),
    drop: (galaxyId, wreckId) => db.transaction(() => {
      const isDropped = drop.run(wreckId, galaxyId).changes > 0;
      forgetGone();
      return isDropped;
    })(),
    /** Removes for good what has been here longer than WRECKAGE_DAYS. Returns how many wrecks went. */
    purge: () => db.transaction(() => {
      const count = dropOld.run(new Date(now().getTime() - WRECKAGE_DAYS * DAY).toISOString()).changes;
      forgetGone();
      return count;
    })(),
  };
}
