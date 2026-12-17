import { MAX_NAME, nameKey } from '../shared/syntax.js';
import { hashOf } from './backup-contents.js';
import { commentFinder, matching, parentsFirst } from './backup-compare.js';
import { galaxyParts } from './galaxy-parts.js';
import { MAX_DEPTH, MAX_STARS } from './tree.js';
import { HttpError } from './validate.js';

const NOT_IN_IT = { star: 'This star is not in this backup.', sector: 'This sector is not in this backup.' };
const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);

/**
 * Puts a backup back: one star, a sector with what was in it, or the whole galaxy. First there is a backup of how it is
 * now, so that this can be undone too. The steps are those of tree.restore(), by hand: settle, change, links, tell.
 *
 * A star that is alive keeps its number, and its text goes into its history. One that is in Wreckage comes out of it with
 * its number and its document. One that is gone for good gets a new number: with its old one and a new document, a device
 * that still has the old document would merge the two, and the text would be there twice.
 */
export function galaxyPutBack({ db, index, docs, live, wreckage, backups, now, maxStars = MAX_STARS, changed, removed, noted = () => {} }) {
  const sectorByKey = db.prepare('SELECT id FROM sectors WHERE galaxy_id = ? AND parent_id IS ? AND name_key = ?').pluck();
  const starByKey = db.prepare('SELECT id FROM stars WHERE galaxy_id = ? AND sector_id IS ? AND title_key = ?').pluck();
  const addSector = db.prepare('INSERT INTO sectors (id, galaxy_id, parent_id, name, name_key) VALUES (@id, @galaxyId, @parent, @name, @key)');
  const setSector = db.prepare('UPDATE sectors SET name = @name, name_key = @key, parent_id = @parent WHERE id = @id AND galaxy_id = @galaxyId');
  const dropSector = db.prepare('DELETE FROM sectors WHERE id = ? AND galaxy_id = ?');
  const setStar = db.prepare('UPDATE stars SET title = @title, title_key = @key, sector_id = @sector WHERE id = @id AND galaxy_id = @galaxyId');
  const dropStar = db.prepare('DELETE FROM stars WHERE id = ? AND galaxy_id = ?');
  // Somebody who wrote the star can have left HELIOS since.
  const addStar = db.prepare(`INSERT INTO stars (galaxy_id, sector_id, title, title_key, doc, body, created_at, created_by, updated_at, updated_by, origin)
    VALUES (@galaxyId, @sector, @title, @key, @doc, @body, @createdAt, (SELECT id FROM users WHERE id = @createdBy), @updatedAt, (SELECT id FROM users WHERE id = @updatedBy), @origin)`);
  const addVersion = db.prepare('INSERT INTO star_versions (star_id, title, body, reason, edited_by, saved_at) VALUES (@star, @title, @body, @reason, @editedBy, @savedAt)');
  const bodyOf = db.prepare('SELECT body FROM stars WHERE id = ?').pluck();
  const hasComment = db.prepare('SELECT 1 FROM comments WHERE id = ?').pluck();
  const commentsOn = db.prepare('SELECT id, body, created_at AS createdAt FROM comments WHERE star_id = ?');
  const addComment = db.prepare(`INSERT INTO comments (id, galaxy_id, star_id, parent_id, body, quote, heading, author_id, author_name, created_at, edited_at, resolved_at, resolved_by)
    VALUES (@id, @galaxyId, @star, @parent, @body, @quote, @heading, (SELECT id FROM users WHERE id = @author), @authorName, @createdAt, @editedAt, @resolvedAt,
    (SELECT id FROM users WHERE id = @resolvedBy))`);
  const within = db.prepare(`WITH RECURSIVE inside(id) AS (SELECT ? UNION ALL SELECT s.id FROM sectors s JOIN inside i ON s.parent_id = i.id)
    SELECT id FROM inside`).pluck();
  const deepest = db.prepare(`WITH RECURSIVE down(id, depth) AS (SELECT id, 1 FROM sectors WHERE galaxy_id = @galaxyId AND parent_id IS NULL
    UNION ALL SELECT s.id, d.depth + 1 FROM sectors s JOIN down d ON s.parent_id = d.id) SELECT coalesce(max(depth), 0) FROM down`).pluck();
  const constellations = db.prepare('SELECT id, stars FROM constellations WHERE galaxy_id = ?');
  const setConstellation = db.prepare('UPDATE constellations SET stars = ? WHERE id = ?');
  const setTheme = db.prepare('UPDATE galaxies SET theme = ? WHERE id = ?');
  const clear = Object.fromEntries(['daily_settings', 'period_templates', 'templates', 'constellations', 'styles'].map((table) => [table, db.prepare(`DELETE FROM ${table} WHERE galaxy_id = ?`)]));
  const addParts = galaxyParts({ db, now });

  /** The stars and sectors that are asked for, and whether what is newer goes to Wreckage. */
  function chosen(then, { star, sector }) {
    const { sectors } = then.top;
    if (star) {
      const one = then.star(star);
      if (!one) throw new HttpError(404, NOT_IN_IT.star);
      return { stars: [one], sectors: [], isAll: false };
    }
    if (!sector) return { stars: [...then.stars()], sectors: parentsFirst(sectors), isAll: true };
    const top = sectors.find(({ id }) => id === sector);
    if (!top) throw new HttpError(404, NOT_IN_IT.sector);
    const inside = new Set([sector]);
    const list = parentsFirst(sectors).filter(({ id, parent }) => id === sector || (inside.has(parent) && inside.add(id)));
    return { stars: [...then.stars()].filter((one) => inside.has(one.sector)), sectors: list, isAll: false };
  }

  /** Both `then` and `present` are backups; `present` was made in this same moment. */
  function apply(galaxyId, userId, then, present, what) {
    const wanted = chosen(then, what);
    const here = { sectors: present.top.sectors, stars: [...present.stars()] };
    const found = matching({ sectors: then.top.sectors, stars: wanted.isAll ? wanted.stars : [...then.stars()] }, here);
    const sectorNow = new Map(here.sectors.map((sector) => [sector.id, sector]));
    const starNow = new Map(here.stars.map((star) => [star.id, star]));
    const thenSector = new Map(then.top.sectors.map((sector) => [sector.id, sector]));

    // What is there now and was not then. Only for the whole galaxy.
    const [known, knownSectors] = [new Set(found.stars.values()), new Set(found.sectors.values())];
    const newStars = wanted.isAll ? here.stars.filter((star) => !known.has(star.id)) : [];
    const newSectors = wanted.isAll ? here.sectors.filter((sector) => !knownSectors.has(sector.id)) : [];
    const lost = wanted.stars.filter((star) => !found.stars.has(star.id));
    if (here.stars.length - newStars.length + lost.length > maxStars) throw new HttpError(400, `A galaxy holds at most ${maxStars.toLocaleString('en')} stars.`);

    const touched = new Set(); // the stars that are not as they were a moment ago
    const told = { changed: [], restored: [], comments: new Set(), types: new Set() };
    let sectorCount = 0;
    let renamedTo = null;
    docs.forget(newStars.map((star) => star.id));

    db.transaction(() => {
      const differs = wanted.stars.filter((star) => found.stars.has(star.id) && starNow.get(found.stars.get(star.id)).text !== star.text);
      // Before it gets its old name, which the version would take along.
      for (const star of differs) docs.keepVersion(found.stars.get(star.id), userId, 'restore');

      const wrecks = clearAway(galaxyId, userId, { newStars, newSectors, here, knownSectors });

      const held = wreckage.look(galaxyId, lost.map(({ id }) => id), [...thenSector.keys()].filter((id) => !found.sectors.has(id)));
      const placeOf = new Map(found.sectors); // sector then → sector now
      const placeNow = (sector) => (sector === null ? null : ensure(sector));
      const make = ({ id, name }, parent) => {
        // Its old number, unless something in Wreckage still needs that to come back.
        const isFree = !held.sectors.has(id) || held.whole.has(held.sectors.get(id));
        const named = freeName(sectorByKey, galaxyId, parent, name, null);
        const made = Number(addSector.run({ id: isFree ? id : null, galaxyId, parent, name: named, key: nameKey(named) }).lastInsertRowid);
        placeOf.set(id, made);
        sectorCount += 1;
        return { made, named };
      };
      /** The sector something was in. It is made again when it is gone, and left where it is when it is not. */
      function ensure(id) {
        if (placeOf.has(id)) return placeOf.get(id);
        const sector = thenSector.get(id);
        const parent = placeNow(sector.parent);
        const there = sectorByKey.get(galaxyId, parent, nameKey(sector.name));
        if (!there) return make(sector, parent).made;
        placeOf.set(id, there);
        return there;
      }

      // Everything that gets another name or place first lets go of the one it has, so that two can swap.
      const movedSectors = wanted.sectors.filter((sector) => {
        const its = sectorNow.get(found.sectors.get(sector.id));
        return its && (its.name !== sector.name || its.parent !== (sector.parent === null ? null : found.sectors.get(sector.parent)));
      });
      const movedStars = wanted.stars.filter((star) => {
        const its = starNow.get(found.stars.get(star.id));
        return its && (its.title !== star.title || its.sector !== (star.sector === null ? null : found.sectors.get(star.sector)));
      });
      for (const { id } of movedStars) letGoStar(galaxyId, starNow.get(found.stars.get(id)));
      for (const { id } of movedSectors) letGoSector(galaxyId, sectorNow.get(found.sectors.get(id)));

      const moving = new Set(movedSectors);
      for (const sector of wanted.sectors) {
        const id = found.sectors.get(sector.id);
        let parent = placeNow(sector.parent);
        if (id === undefined) {
          if (placeOf.has(sector.id)) continue;
          const { named } = make(sector, parent);
          if (named !== sector.name && sector.id === what.sector) renamedTo = named;
        } else if (moving.has(sector)) {
          // The place it was in can be inside it now.
          if (parent !== null && within.all(id).includes(parent)) parent = null;
          const name = freeName(sectorByKey, galaxyId, parent, sector.name, id);
          setSector.run({ id, galaxyId, parent, name, key: nameKey(name) });
          if (name !== sector.name && sector.id === what.sector) renamedTo = name;
          sectorCount += 1;
        }
      }

      for (const star of movedStars) {
        const id = found.stars.get(star.id);
        const sector = placeNow(star.sector);
        const title = freeName(starByKey, galaxyId, sector, star.title, id);
        setStar.run({ id, galaxyId, title, key: nameKey(title), sector });
        if (star.id === what.star && title !== star.title) renamedTo = title;
        told.changed.push({ id, title });
        touched.add(id);
      }

      const numbers = new Map(found.stars); // star then → star now
      const added = [];
      for (const star of lost) {
        const sector = placeNow(star.sector);
        const title = freeName(starByKey, galaxyId, sector, star.title, null);
        let id = star.id;
        if (held.stars.has(star.id)) wreckage.takeStar(galaxyId, held.stars.get(star.id), star.id, { sectorId: sector, title, key: nameKey(title) });
        else {
          id = Number(addStar.run({ ...star, origin: star.origin ?? star.id, ...docs.newDoc(then.text(star.text)), galaxyId, sector, title, key: nameKey(title) }).lastInsertRowid);
          for (const version of star.versions) addVersion.run({ ...version, star: id, body: then.text(version.text), editedBy: JSON.stringify(version.editedBy) });
          if (putComments(galaxyId, star, id)) told.comments.add(id);
        }
        if (star.id === what.star && title !== star.title) renamedTo = title;
        numbers.set(star.id, id);
        added.push(id);
        told.restored.push({ id, title });
        touched.add(id);
      }
      wreckage.tidyUp(held);
      if (deepest.get({ galaxyId }) > MAX_DEPTH) throw new HttpError(400, `Sectors can be at most ${MAX_DEPTH} deep. Move some of them up first.`);

      // From here on nothing can be refused any more: an open document does not follow a transaction back.
      index.sameNames(galaxyId, () => {
        for (const star of differs) {
          const id = found.stars.get(star.id);
          docs.replaceText(id, userId, then.text(star.text));
          touched.add(id);
        }
        for (const star of lost) {
          const id = numbers.get(star.id);
          if (!held.stars.has(star.id) || hashOf(bodyOf.get(id)) === star.text) continue;
          docs.keepVersion(id, userId, 'restore');
          docs.replaceText(id, userId, then.text(star.text));
        }
        for (const id of added) index.read(id);
      });

      if (wanted.isAll) {
        putParts(galaxyId, userId, then, present, numbers, told);
        for (const star of wanted.stars) if (putComments(galaxyId, star, numbers.get(star.id))) told.comments.add(numbers.get(star.id));
        // Every text is what it was, and so is every name. So each link leads where its text says.
        index.pointAll(galaxyId);
      } else {
        for (const row of constellations.all(galaxyId)) {
          const ids = JSON.parse(row.stars);
          const renumbered = ids.map((id) => numbers.get(id) ?? id);
          if (same(ids, renumbered)) continue;
          setConstellation.run(JSON.stringify(renumbered), row.id);
          told.types.add('constellations');
        }
        const kept = index.keepLinks(galaxyId, () => null);
        docs.rewriteLinks(galaxyId, kept.rewrites, userId);
      }
      for (const wreck of wrecks) wreckage.markAfter(wreck);
    })();

    const count = touched.size + newStars.length + newSectors.length + sectorCount + told.types.size + told.comments.size;
    if (count) {
      removed(galaxyId, newStars.map((star) => star.id));
      changed(galaxyId);
      for (const type of told.types) live.tell(galaxyId, { type });
      for (const star of told.comments) live.tell(galaxyId, { type: 'comments', star });
      noted(galaxyId, 'star.deleted', newStars.map(({ id, title }) => ({ id, title })), userId);
      noted(galaxyId, 'star.restored', told.restored, userId);
      noted(galaxyId, 'star.changed', told.changed, userId);
    }
    return { isChanged: count > 0, stars: touched.size, sectors: sectorCount, wrecked: newStars.length, renamedTo, star: what.star ? found.stars.get(what.star) ?? told.restored[0].id : null };
  }

  const letGoStar = (galaxyId, { id, title }) => setStar.run({ id, galaxyId, title, key: `\u0000${id}`, sector: null });
  const letGoSector = (galaxyId, { id, name }) => setSector.run({ id, galaxyId, name, key: `\u0000${id}`, parent: null });

  /** The name, with a number after it when something else has it there. */
  function freeName(byKey, galaxyId, place, name, self) {
    let free = name;
    for (let n = 2; ![undefined, self].includes(byKey.get(galaxyId, place, nameKey(free))); n += 1) free = `${name.slice(0, MAX_NAME - 6)} ${n}`;
    return free;
  }

  /** Moves what is newer than the backup to Wreckage. Returns the wrecks. */
  function clearAway(galaxyId, userId, { newStars, newSectors, here, knownSectors }) {
    const isNew = new Set(newSectors.map((sector) => sector.id));
    const goes = new Set(newStars.map((star) => star.id));
    // First out of there: what is older, and was put in a sector that goes.
    for (const star of here.stars) if (isNew.has(star.sector) && !goes.has(star.id)) letGoStar(galaxyId, star);
    for (const sector of here.sectors) if (isNew.has(sector.parent) && knownSectors.has(sector.id)) letGoSector(galaxyId, sector);
    const wrecks = [];
    for (const sector of newSectors) {
      if (isNew.has(sector.parent)) continue;
      wrecks.push(wreckage.keepSector(galaxyId, userId, sector.id));
      dropSector.run(sector.id, galaxyId);
    }
    for (const star of newStars) {
      if (isNew.has(star.sector)) continue;
      wrecks.push(wreckage.keepStar(galaxyId, userId, star.id));
      dropStar.run(star.id, galaxyId);
    }
    return wrecks;
  }

  /**
   * The comments of a star that are not on it any more. True when there were any. When the star was made again, the ones it
   * had can wait in Wreckage with the old star. They stay there, and it gets its own, with other numbers.
   */
  function putComments(galaxyId, star, starId) {
    if (!star.comments.length) return false;
    const find = commentFinder(commentsOn.all(starId));
    const numbers = new Map([[null, null]]); // comment then → comment now
    let isAny = false;
    // A thread comes before its replies: it is older.
    for (const comment of star.comments) {
      const its = find(comment);
      if (its) {
        numbers.set(comment.id, its.id);
        continue;
      }
      const parent = numbers.get(comment.parent);
      // A reply to a thread with a new number gets one too: everywhere comments are read by number, the thread first.
      const id = hasComment.get(comment.id) || parent !== comment.parent ? null : comment.id;
      numbers.set(comment.id, Number(addComment.run({ ...comment, id, parent, galaxyId, star: starId }).lastInsertRowid));
      isAny = true;
    }
    return isAny;
  }

  /** Templates, constellations and looks as they were, and plugins that were removed. */
  function putParts(galaxyId, userId, then, present, numbers, told) {
    const [was, is] = [then.top, present.top];
    const lines = was.constellations.map(({ name, stars }) => ({ name, stars: stars.map((id) => numbers.get(id) ?? id) }));
    const put = (type, tables, part) => {
      for (const table of tables) clear[table]?.run(galaxyId);
      addParts(galaxyId, userId, part, then.text);
      told.types.add(type);
    };
    if (!same([was.daily, was.periods, was.templates], [is.daily, is.periods, is.templates])) {
      put('templates', ['daily_settings', 'period_templates', 'templates'], { daily: was.daily, periods: was.periods, templates: was.templates });
    }
    if (!same(lines, is.constellations)) put('constellations', ['constellations'], { constellations: lines });
    if (was.theme !== is.theme || !same(was.styles, is.styles)) {
      setTheme.run(was.theme, galaxyId);
      put('styles', ['styles'], { styles: was.styles });
    }
    const keys = new Set(is.plugins.map(({ key }) => key));
    const plugins = was.plugins.filter(({ key }) => !keys.has(key));
    if (plugins.length) put('plugins', [], { plugins });
  }

  /** Makes a backup of now, and puts this one back. `what` is { star }, { sector } or {} for everything. */
  return async function putBack(galaxyId, userId, backupId, what = {}) {
    const open = () => backups.open(galaxyId, backups.find(galaxyId, backupId).contents);
    const asked = chosen(open(), what);
    const name = what.star ? asked.stars[0].title : asked.sectors.find(({ id }) => id === what.sector)?.name;
    const before = await backups.make(galaxyId, { kind: 'before', name: name ?? null, userId });
    // From here to the end nothing else runs, so `before` is how the galaxy is.
    let done;
    try {
      done = apply(galaxyId, userId, open(), backups.open(galaxyId, before.contents), what);
    } finally {
      if (!done?.isChanged) backups.forget(galaxyId, before.id);
    }
    return { ...done, before: done.isChanged ? before.id : null };
  };
}
