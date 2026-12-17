import { MAX_NAME, nameKey } from '../shared/syntax.js';
import { parentsFirst } from './backup-compare.js';
import { galaxyParts } from './galaxy-parts.js';
import { MAX_STARS } from './tree.js';
import { HttpError } from './validate.js';

const MAX_OWNED = 100;
/** How long the server works on it before others get a turn, in milliseconds. */
const TURN = 40;

/**
 * Makes a new galaxy from a backup of this server, or from a file. Everything gets new numbers, so nothing in it can
 * meet the galaxy it came from. It belongs to one person: nobody else of the old crew is in it.
 *
 * `source` is what backups.hold() gives, with people(value), which says who a writer is as { id } or { name }, and
 * addPictures(galaxyId). A large one takes a while, so it is written in turns. Until it is whole it is a deleted galaxy
 * without an owner, which nobody can see or bring back.
 */
export function newGalaxies({ db, docs, index, pictures, now, maxStars = MAX_STARS }) {
  const countMine = db.prepare(`SELECT count(*) FROM crew c JOIN galaxies g ON g.id = c.galaxy_id
    WHERE c.user_id = ? AND c.role = 'owner' AND g.cluster_id IS NULL AND g.deleted_at IS NULL`).pluck();
  const addGalaxy = db.prepare('INSERT INTO galaxies (name, theme, created_at, deleted_at) VALUES (@name, @theme, @at, @at)');
  const addSector = db.prepare('INSERT INTO sectors (galaxy_id, parent_id, name, name_key) VALUES (?, ?, ?, ?)');
  const addStar = db.prepare(`INSERT INTO stars (galaxy_id, sector_id, title, title_key, doc, body, created_at, created_by, updated_at, updated_by)
    VALUES (@galaxyId, @sector, @title, @key, @doc, @body, @createdAt, @createdBy, @updatedAt, @updatedBy)`);
  const addVersion = db.prepare('INSERT INTO star_versions (star_id, title, body, reason, edited_by, saved_at) VALUES (@star, @title, @body, @reason, @editedBy, @savedAt)');
  const addComment = db.prepare(`INSERT INTO comments (galaxy_id, star_id, parent_id, body, quote, heading, author_id, author_name, created_at, edited_at, resolved_at, resolved_by)
    VALUES (@galaxyId, @star, @parent, @body, @quote, @heading, @author, @authorName, @createdAt, @editedAt, @resolvedAt, @resolvedBy)`);
  const addOwner = db.prepare("INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)");
  const show = db.prepare('UPDATE galaxies SET deleted_at = NULL WHERE id = ?');
  const drop = db.prepare('DELETE FROM galaxies WHERE id = ?');
  const dropHalf = db.prepare(`DELETE FROM galaxies WHERE deleted_at IS NOT NULL AND cluster_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM crew WHERE galaxy_id = galaxies.id AND role = 'owner')`);
  const addParts = galaxyParts({ db, now });
  const busy = new Set(); // people whose galaxy is being made

  /** Does work(one) for each, in turns: others go in between. */
  async function inTurns(all, work) {
    const each = all[Symbol.iterator]();
    const some = db.transaction(() => {
      for (const until = performance.now() + TURN; performance.now() < until;) {
        const step = each.next();
        if (step.done) return true;
        work(step.value);
      }
      return false;
    });
    while (!some()) {
      await new Promise((resolve) => { setImmediate(resolve); });
      if (!db.open) throw new Error('HELIOS stopped.');
    }
  }

  async function fill(galaxyId, userId, source) {
    await source.addPictures(galaxyId);
    const idOf = (value) => source.people(value)?.id ?? null;
    const sectors = new Map([[null, null]]); // number in the backup → number here
    const stars = new Map();
    await inTurns(parentsFirst(source.top.sectors), ({ id, parent, name }) => {
      sectors.set(id, Number(addSector.run(galaxyId, sectors.get(parent), name, nameKey(name)).lastInsertRowid));
    });
    await inTurns(source.stars(), (star) => {
      const id = Number(addStar.run({
        galaxyId, sector: sectors.get(star.sector), title: star.title, key: nameKey(star.title), ...docs.newDoc(source.text(star.text)),
        createdAt: star.createdAt, createdBy: idOf(star.createdBy), updatedAt: star.updatedAt, updatedBy: idOf(star.updatedBy),
      }).lastInsertRowid);
      stars.set(star.id, id);
      for (const { title, reason, savedAt, editedBy, text } of star.versions) {
        const people = editedBy.map((one) => source.people(one)).map((one) => one?.id ?? one?.name ?? null).filter((one) => one !== null);
        addVersion.run({ star: id, title, reason, savedAt, body: source.text(text), editedBy: JSON.stringify(people) });
      }
      const threads = new Map([[null, null]]);
      for (const { id: old, parent, author, authorName, resolvedBy, ...comment } of star.comments) {
        const person = source.people(author ?? authorName);
        threads.set(old, Number(addComment.run({
          ...comment, galaxyId, star: id, parent: threads.get(parent), author: person?.id ?? null, authorName: person?.name ?? null, resolvedBy: idOf(resolvedBy),
        }).lastInsertRowid));
      }
    });
    // All names are there now, so each link finds its star.
    const known = index.resolverFor(galaxyId);
    await inTurns(stars.values(), (id) => index.read(id, known));
    const { top } = source;
    const constellations = top.constellations.map(({ name, stars: ids }) => ({ name, stars: ids.map((id) => stars.get(id)).filter(Boolean) }));
    db.transaction(() => {
      addParts(galaxyId, userId, { ...top, constellations }, source.text);
      addOwner.run(galaxyId, userId, now().toISOString());
      show.run(galaxyId);
    })();
  }

  return {
    /**
     * Resolves to the number of the new galaxy, when all of it is there. prepare() gives { name, source }. It is only
     * asked when this person may have another galaxy, and source.release() is called at the end.
     */
    async make(userId, prepare) {
      if (busy.has(userId)) throw new HttpError(409, 'Another galaxy of yours is being made from a backup. Wait until it is there.');
      if (countMine.get(userId) >= MAX_OWNED) throw new HttpError(400, `You already own ${MAX_OWNED} galaxies. Delete one first.`);
      busy.add(userId);
      let galaxyId = null;
      let source = null;
      try {
        const prepared = await prepare();
        source = prepared.source;
        if (source.top.stars > maxStars) throw new HttpError(400, `A galaxy holds at most ${maxStars.toLocaleString('en')} stars.`);
        const { name } = prepared;
        galaxyId = Number(addGalaxy.run({ name: name.slice(0, MAX_NAME), theme: source.top.theme, at: now().toISOString() }).lastInsertRowid);
        await fill(galaxyId, userId, source);
        return galaxyId;
      } catch (error) {
        if (galaxyId !== null && db.open) {
          drop.run(galaxyId);
          pictures.dropAll(galaxyId);
        }
        throw error;
      } finally {
        source?.release();
        busy.delete(userId);
      }
    },

    /** Galaxies that were being made when the server stopped. At the start, when nobody is making one. */
    dropHalf: () => dropHalf.run().changes,
  };
}
