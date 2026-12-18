import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './validate.js';

/**
 * Copies of all of HELIOS, which admirals make on the Bridge: the database and the pictures, in a folder of their own
 * next to the database. They stay on the server and are never sent to a browser, since the database holds every
 * password hash and session. HELIOS keeps the last few; README.md says how to put one back.
 *
 * A backup is made in a folder whose name ends in ".partial", and only gets its own name when it is whole, with a file
 * about.json that says what is in it. So a backup that broke off, or that a stop of the server cut short, is never
 * listed, and is cleared away when HELIOS starts.
 */
export const KEEP_SERVER_BACKUPS = 3;
export const BACKUP_RUNNING = 'A backup is being made. Wait until it is ready.';
export const SERVER_BACKUP_GONE = 'This backup is not there any more.';
const NAME = /^helios-\d{4}-\d{2}-\d{2}-\d{6}(?:-\d+)?$/;
const PARTIAL = '.partial';

/** The size of a file, or of everything in a folder. */
async function sizeOf(file) {
  const stat = await fs.stat(file);
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of await fs.readdir(file)) total += await sizeOf(path.join(file, entry));
  return total;
}

export function serverBackups({ db, dir, picturesDir, now = () => new Date() }) {
  const counts = db.prepare(`SELECT (SELECT count(*) FROM users) AS accounts,
    (SELECT count(*) FROM galaxies WHERE deleted_at IS NULL) AS galaxies`);
  let running = null;

  // What an earlier start of HELIOS left half made.
  const cleared = fs.readdir(dir).then(
    (names) => Promise.all(names.filter((name) => name.endsWith(PARTIAL)).map((name) => fs.rm(path.join(dir, name), { recursive: true, force: true }))),
    () => {});

  /** The backups that are whole, newest first. */
  async function list() {
    await cleared;
    const names = await fs.readdir(dir).catch(() => []);
    const found = await Promise.all(names.filter((name) => NAME.test(name)).map(async (name) => {
      try {
        return { name, ...JSON.parse(await fs.readFile(path.join(dir, name, 'about.json'), 'utf8')) };
      } catch {
        return null;
      }
    }));
    return found.filter(Boolean).sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
  }

  /** Deletes a backup, and says what it was. */
  async function remove(name) {
    const backup = NAME.test(name) && (await list()).find((one) => one.name === name);
    if (!backup) throw new HttpError(404, SERVER_BACKUP_GONE);
    await fs.rm(path.join(dir, name), { recursive: true, force: true });
    return backup;
  }

  /** A name from the time in UTC, as "helios-2026-12-18-154403", that no other backup has. */
  async function freeName(at) {
    const base = `helios-${at.toISOString().slice(0, 19).replace('T', '-').replace(/:/g, '')}`;
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? base : `${base}-${n}`;
      const taken = await Promise.all([name, name + PARTIAL].map((one) => fs.access(path.join(dir, one)).then(() => true, () => false)));
      if (!taken.includes(true)) return name;
    }
  }

  async function makeOne() {
    await cleared;
    const at = now();
    const name = await freeName(at);
    const partial = path.join(dir, name + PARTIAL);
    await fs.mkdir(partial, { recursive: true });
    try {
      // The database first: a picture added meanwhile is then in the copy without being used, never used without being there.
      const { accounts, galaxies } = counts.get();
      await db.backup(path.join(partial, 'helios.db'));
      await fs.cp(picturesDir, path.join(partial, 'pictures'), { recursive: true }).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      const about = { at: at.toISOString(), size: await sizeOf(partial), accounts, galaxies };
      await fs.writeFile(path.join(partial, 'about.json'), `${JSON.stringify(about, null, 2)}\n`);
      await fs.rename(partial, path.join(dir, name));
      for (const old of (await list()).slice(KEEP_SERVER_BACKUPS)) await fs.rm(path.join(dir, old.name), { recursive: true, force: true });
      return { name, ...about };
    } catch (error) {
      await fs.rm(partial, { recursive: true, force: true });
      throw new HttpError(500, `The backup could not be made: ${error.code ?? error.message}. Nothing was kept of it.`);
    }
  }

  return {
    list,
    remove,
    get isRunning() { return running !== null; },
    /** One at a time: a second one while the first is being made is refused. */
    async make() {
      if (running) throw new HttpError(409, BACKUP_RUNNING);
      running = makeOne();
      try {
        return await running;
      } finally {
        running = null;
      }
    },
  };
}
