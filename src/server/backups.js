import zlib from 'node:zlib';
import { weekOf } from '../shared/periods.js';
import { CONTENTS_VERSION, galaxyContents, hashOf, SHELF, shelfOf } from './backup-contents.js';
import { HttpError } from './validate.js';

// Backups of a whole galaxy, in the database. What they hold is in pieces, each kept once under its hash: the texts, the
// shelves of stars and the contents that list those. So a backup of a galaxy where one star changed is three small
// pieces, and comparing two is comparing hashes.

const DAY = 86_400_000;
/** Automatic backups stay this long, and after that the last one of each week stays until it is a year old. */
export const DAILY_DAYS = 30;
export const WEEKLY_DAYS = 365;
/** Those that were made before something was put back. */
export const BEFORE_DAYS = 30;
export const MAX_MANUAL = 50;
export const BACKUP_GONE = 'This backup is not there any more.';
const GALAXY_GONE = 'This galaxy could not be found. It may be deleted, or you are not in its crew.';

/**
 * Remembers the shelves that were read, until something on them changes. SQLite itself says when: a trigger on each
 * table a shelf is made of, only for this connection. So a galaxy of 14,000 stars is read once, not for every backup.
 * (Not INSERT OR IGNORE: a delete that SQLite does for a foreign key has its own idea of what to do with a conflict.)
 */
function rememberedShelves(db) {
  const tables = [['stars', 'id'], ['star_versions', 'star_id'], ['comments', 'star_id']];
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS touched_shelves (shelf INTEGER PRIMARY KEY);
    ${tables.map(([table, star]) => [['INSERT', 'new'], ['UPDATE', 'new'], ['DELETE', 'old']].map(([event, row]) => `
      CREATE TEMP TRIGGER IF NOT EXISTS ${table}_${event}_touches AFTER ${event} ON ${table} BEGIN
        INSERT INTO touched_shelves SELECT ${row}.${star} / ${SHELF}
          WHERE NOT EXISTS (SELECT 1 FROM touched_shelves WHERE shelf = ${row}.${star} / ${SHELF}); END;`).join('')).join('')}`);
  const touched = db.prepare('DELETE FROM touched_shelves RETURNING shelf').pluck();
  const galaxies = new Map(); // galaxy id → Map(shelf → { hash, count, pictures })
  let version = null;
  return (galaxyId) => {
    // Another program wrote in the database, such as a script. Its changes do not set off the triggers here.
    const other = db.pragma('data_version', { simple: true });
    if (other !== version) galaxies.clear();
    version = other;
    for (const shelf of touched.all()) for (const shelves of galaxies.values()) shelves.delete(shelf);
    if (!galaxies.has(galaxyId)) galaxies.set(galaxyId, new Map());
    return galaxies.get(galaxyId);
  };
}

export function galaxyBackups({ db, docs, now }) {
  const contents = galaxyContents({ db });
  const findPiece = db.prepare('SELECT data FROM backup_pieces WHERE galaxy_id = ? AND hash = ?').pluck();
  const hasPiece = db.prepare('SELECT 1 FROM backup_pieces WHERE galaxy_id = ? AND hash = ?').pluck();
  const addPiece = db.prepare('INSERT INTO backup_pieces (galaxy_id, hash, data) VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
  const allPieces = db.prepare('SELECT id, hash FROM backup_pieces WHERE galaxy_id = ?');
  const dropPiece = db.prepare('DELETE FROM backup_pieces WHERE id = ?');
  const bytes = db.prepare('SELECT coalesce(sum(length(data)), 0) FROM backup_pieces WHERE galaxy_id = ?').pluck();
  const COLUMNS = `b.id, b.kind, b.name, b.reason, b.stars, b.made_at AS madeAt, b.seen_at AS seenAt, u.display_name AS madeBy`;
  const list = db.prepare(`SELECT ${COLUMNS} FROM backups b LEFT JOIN users u ON u.id = b.made_by WHERE b.galaxy_id = ? ORDER BY b.seen_at DESC, b.id DESC`);
  const find = db.prepare(`SELECT ${COLUMNS}, b.contents FROM backups b LEFT JOIN users u ON u.id = b.made_by WHERE b.id = ? AND b.galaxy_id = ?`);
  const newest = db.prepare('SELECT contents FROM backups WHERE galaxy_id = ? ORDER BY id DESC LIMIT 1').pluck();
  const lastDaily = db.prepare("SELECT id, contents, seen_at AS seenAt FROM backups WHERE galaxy_id = ? AND kind = 'auto' ORDER BY id DESC LIMIT 1");
  const distinct = db.prepare('SELECT DISTINCT contents FROM backups WHERE galaxy_id = ?').pluck();
  const add = db.prepare(`INSERT INTO backups (galaxy_id, kind, name, reason, contents, stars, made_at, made_by, seen_at)
    VALUES (@galaxyId, @kind, @name, @reason, @contents, @stars, @at, @userId, @at)`);
  const needPicture = db.prepare('INSERT INTO backup_pictures (galaxy_id, name, backup_id) VALUES (?, ?, ?)');
  const seen = db.prepare('UPDATE backups SET seen_at = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM backups WHERE id = ? AND galaxy_id = ?');
  const countManual = db.prepare("SELECT count(*) FROM backups WHERE galaxy_id = ? AND kind = 'manual'").pluck();
  const dated = db.prepare("SELECT id, kind, made_at AS madeAt, seen_at AS seenAt FROM backups WHERE galaxy_id = ? AND kind <> 'manual' ORDER BY seen_at DESC, id DESC");
  const galaxies = db.prepare('SELECT g.id FROM galaxies g WHERE g.deleted_at IS NULL AND EXISTS (SELECT 1 FROM stars s WHERE s.galaxy_id = g.id) ORDER BY g.id').pluck();

  const queues = new Map(); // galaxy id → the promise of the last thing that was asked
  const reading = new Map(); // galaxy id → what something is still reading, each as open() gives it
  const remembered = rememberedShelves(db);

  /** One thing at a time with the backups of a galaxy, so that nothing is tidied away while it is being written. */
  function inTurn(galaxyId, work) {
    const done = (queues.get(galaxyId) ?? Promise.resolve()).then(work);
    const settled = done.catch(() => {});
    queues.set(galaxyId, settled);
    settled.then(() => { if (queues.get(galaxyId) === settled) queues.delete(galaxyId); });
    return done;
  }

  /** Lets others go first. Stops the work when the server stopped meanwhile. */
  async function breathe() {
    await new Promise((resolve) => { setImmediate(resolve); });
    if (!db.open) throw new Error('HELIOS stopped.');
  }

  const read = (galaxyId, hash) => {
    const data = findPiece.get(galaxyId, hash);
    if (!data) throw new Error(`Piece ${hash} of galaxy ${galaxyId} is missing.`);
    return zlib.inflateRawSync(data).toString('utf8');
  };

  /** Where the pieces of a backup go: keep(text) gives its hash, and writes it down when it is new. */
  const onDisk = (galaxyId) => ({
    has: (hash) => Boolean(hasPiece.get(galaxyId, hash)),
    keep(text) {
      const hash = hashOf(text);
      if (!hasPiece.get(galaxyId, hash)) addPiece.run(galaxyId, hash, zlib.deflateRawSync(text));
      return hash;
    },
  });
  /** The same for somebody who only reads: what is not in a backup yet stays in memory. */
  function inMemory(galaxyId) {
    const fresh = new Map();
    const has = (hash) => fresh.has(hash) || Boolean(hasPiece.get(galaxyId, hash));
    return {
      has,
      keep(text) {
        const hash = hashOf(text);
        if (!has(hash)) fresh.set(hash, text);
        return hash;
      },
      read: (hash) => fresh.get(hash) ?? read(galaxyId, hash),
    };
  }

  /** A backup to read from: its contents, its stars and the texts they name. */
  function open(galaxyId, hash, readPiece = (piece) => read(galaxyId, piece)) {
    const top = JSON.parse(readPiece(hash));
    const shelves = new Map(top.shelves);
    return {
      hash,
      top,
      text: readPiece,
      * stars() { for (const shelf of shelves.values()) yield* JSON.parse(readPiece(shelf)); },
      star(starId) {
        const shelf = shelves.get(shelfOf(starId));
        return shelf ? JSON.parse(readPiece(shelf)).find((star) => star.id === starId) : undefined;
      },
    };
  }

  /** The same, for as long as it takes: what it reads is not tidied away before release(). */
  function held(galaxyId, opened) {
    if (!reading.has(galaxyId)) reading.set(galaxyId, new Set());
    reading.get(galaxyId).add(opened);
    return { ...opened, release: () => { reading.get(galaxyId).delete(opened); } };
  }

  /** The hashes of old versions on a shelf, from the last backup. They are most of the text, and they never change. */
  function knownVersions(galaxyId) {
    const last = newest.get(galaxyId);
    const before = new Map(last ? open(galaxyId, last).top.shelves : []);
    const known = new Map();
    return (shelf) => {
      if (before.has(shelf)) {
        for (const star of JSON.parse(read(galaxyId, before.get(shelf)))) for (const { id, text, pictures } of star.versions) known.set(id, [text, pictures]);
        before.delete(shelf);
      }
      return known;
    };
  }

  /** Reads the shelves that changed since they were read last, and stops after each. */
  function* readShelves(galaxyId, known, pieces) {
    const shelves = remembered(galaxyId);
    for (const key of contents.shelves(galaxyId)) {
      if (shelves.has(key) && pieces.has(shelves.get(key).hash)) continue;
      const stars = contents.shelf(galaxyId, key, known(key), pieces.keep);
      const pictures = new Set([...stars, ...stars.flatMap((star) => star.versions)].flatMap((one) => one.pictures));
      shelves.set(key, { hash: pieces.keep(JSON.stringify(stars)), count: stars.length, pictures: [...pictures] });
      yield;
    }
  }

  /** The contents of the galaxy at this moment, in words that only change with them. */
  function contentsNow(galaxyId, known, pieces) {
    Array.from(readShelves(galaxyId, known, pieces));
    const there = new Set(contents.pictures(galaxyId));
    const shelves = remembered(galaxyId);
    const keys = contents.shelves(galaxyId);
    const on = keys.map((key) => shelves.get(key));
    return {
      version: CONTENTS_VERSION,
      ...contents.rest(galaxyId, pieces.keep),
      stars: on.reduce((sum, { count }) => sum + count, 0),
      shelves: keys.map((key, i) => [key, on[i].hash]),
      pictures: [...new Set(on.flatMap(({ pictures }) => pictures))].filter((name) => there.has(name)).sort(),
    };
  }

  /**
   * Goes through the galaxy twice. First with others in between, which reads nearly everything. Then at once, as a
   * backup is one moment: that round only reads what changed meanwhile. `finish` runs in the same moment.
   */
  async function capture(galaxyId, pieces, finish) {
    if (!contents.exists(galaxyId)) throw new HttpError(404, GALAXY_GONE);
    const known = knownVersions(galaxyId);
    const shelves = readShelves(galaxyId, known, pieces);
    while (!shelves.next().done) await breathe();
    docs.settle(galaxyId);
    return db.transaction(() => {
      if (!contents.exists(galaxyId)) throw new HttpError(404, GALAXY_GONE);
      const top = contentsNow(galaxyId, known, pieces);
      return finish(top, pieces.keep(JSON.stringify(top)));
    })();
  }

  function record(galaxyId, { kind, name = null, reason = null, userId = null }, top, hash) {
    const at = now().toISOString();
    const last = kind === 'auto' && lastDaily.get(galaxyId);
    if (last && last.contents === hash) {
      seen.run(at, last.id);
      return { id: last.id, isNew: false, contents: hash };
    }
    const id = Number(add.run({ galaxyId, kind, name, reason, contents: hash, stars: top.stars, at, userId }).lastInsertRowid);
    for (const picture of top.pictures) needPicture.run(galaxyId, picture, id);
    return { id, isNew: true, contents: hash };
  }

  const makeNow = (galaxyId, options) => capture(galaxyId, onDisk(galaxyId), (top, hash) => record(galaxyId, options, top, hash));

  /** Removes the pieces that no backup needs any more. */
  async function sweep(galaxyId) {
    const used = new Set();
    for (const { hash, top, text: readPiece } of [...distinct.all(galaxyId).map((hash) => open(galaxyId, hash)), ...reading.get(galaxyId) ?? []]) {
      used.add(hash);
      for (const text of [top.daily?.template, ...top.periods.map((one) => one.template), ...top.templates.map((one) => one.text), ...top.styles.map((one) => one.css), ...top.plugins.map((one) => one.code)]) used.add(text);
      for (const [, shelf] of top.shelves) {
        if (used.has(shelf)) continue;
        used.add(shelf);
        for (const star of JSON.parse(readPiece(shelf))) for (const { text } of [star, ...star.versions]) used.add(text);
        await breathe();
      }
    }
    db.transaction(() => {
      for (const { id, hash } of allPieces.all(galaxyId)) if (!used.has(hash)) dropPiece.run(id);
    })();
  }

  /** The automatic backups that have had their time. The newest always stays, however old it is. */
  function outdated(galaxyId) {
    const daysAgo = (at) => (now().getTime() - Date.parse(at)) / DAY;
    const weeks = new Set();
    let isNewest = true;
    return dated.all(galaxyId).filter(({ kind, madeAt, seenAt }) => {
      if (kind === 'before') return daysAgo(madeAt) > BEFORE_DAYS;
      const isFirst = isNewest;
      isNewest = false;
      if (isFirst || daysAgo(seenAt) <= DAILY_DAYS) return false;
      const week = weekOf(seenAt.slice(0, 10));
      if (daysAgo(seenAt) > WEEKLY_DAYS || weeks.has(week)) return true;
      weeks.add(week);
      return false;
    }).map(({ id }) => id);
  }

  /** The backup of today, when there is none yet, and what goes because of its age. True when one was made. */
  async function daily(galaxyId) {
    const today = now().toISOString().slice(0, 10);
    const last = lastDaily.get(galaxyId);
    const isNew = last?.seenAt.slice(0, 10) === today ? false : (await makeNow(galaxyId, { kind: 'auto' })).isNew;
    const old = outdated(galaxyId);
    if (old.length) {
      db.transaction(() => old.forEach((id) => remove.run(id, galaxyId)))();
      await sweep(galaxyId);
    }
    return isNew;
  }

  let round = null;
  async function everyGalaxy() {
    let made = 0;
    for (const galaxyId of db.open ? galaxies.all() : []) {
      try {
        if (await inTurn(galaxyId, () => daily(galaxyId))) made += 1;
      } catch (error) {
        if (!db.open) break; // The server stopped. The next start goes on.
        // The other galaxies still get theirs.
        console.warn(`Galaxy ${galaxyId} was not backed up: ${error.message}. It is tried again in an hour.`);
      }
      if (!db.open) break;
    }
    return made;
  }

  return {
    list: (galaxyId) => list.all(galaxyId),
    size: (galaxyId) => bytes.get(galaxyId),
    find: (galaxyId, id) => find.get(id, galaxyId) ?? (() => { throw new HttpError(404, BACKUP_GONE); })(),
    open,

    /** A backup to read from over a longer time. Call release() when done: until then its pieces stay. */
    hold: (galaxyId, hash) => held(galaxyId, open(galaxyId, hash)),

    /**
     * Makes a backup: kind 'manual' or 'before'. Whoever waits for it goes on in the same moment, before anybody can
     * change anything: between the backup and what follows there are only promises.
     */
    make: (galaxyId, options) => inTurn(galaxyId, () => {
      if (options.kind === 'manual' && countManual.get(galaxyId) >= MAX_MANUAL) {
        throw new HttpError(400, `A galaxy can have at most ${MAX_MANUAL} backups made by hand. An owner can delete one first.`);
      }
      return makeNow(galaxyId, options);
    }),

    /**
     * The galaxy as it is, to read from like a backup, without keeping it. Call release() when done: until then the
     * pieces it reads stay.
     */
    present: (galaxyId) => inTurn(galaxyId, async () => {
      await daily(galaxyId);
      const pieces = inMemory(galaxyId);
      return held(galaxyId, open(galaxyId, await capture(galaxyId, pieces, (top, hash) => hash), pieces.read));
    }),

    /** One that was made for nothing. Its pieces are those of now, so the next backup has them. */
    forget: (galaxyId, id) => remove.run(id, galaxyId),

    remove: (galaxyId, id) => inTurn(galaxyId, async () => {
      if (!remove.run(id, galaxyId).changes) throw new HttpError(404, BACKUP_GONE);
      await sweep(galaxyId);
    }),

    /** One automatic backup a day for each galaxy with stars in it. Resolves to how many were made. */
    daily() {
      round ??= everyGalaxy().finally(() => { round = null; });
      return round;
    },
  };
}
