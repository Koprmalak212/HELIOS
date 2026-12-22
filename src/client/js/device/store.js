import { tr } from '../../../shared/i18n.js';
// The database on this device (IndexedDB). Everything in it belongs to one person, whose id comes first in every key.
const NAME = 'helios';
const VERSION = 1;

let opened = null;
function open() {
  opened ??= new Promise((done, failed) => {
    const asked = indexedDB.open(NAME, VERSION);
    asked.onupgradeneeded = () => {
      const db = asked.result;
      // What the server answered last: { user, galaxy, path, data }, with galaxy 0 for what is about no galaxy.
      db.createObjectStore('answers', { keyPath: ['user', 'galaxy', 'path'] });
      // { user, galaxy, versions: { star: when it last changed, as this device has it }, bytes, syncedAt, listedAt }
      db.createObjectStore('galaxies', { keyPath: ['user', 'galaxy'] });
      // { user, galaxy, id, state: the Yjs document, rev, createdAt, updatedAt, updatedBy }, and for some:
      // ahead: the user again, when it has something that was not sent yet; stuck: why it cannot be sent;
      // key, title and sectorId of a star that was lit here; moved: the id the server gave that star.
      db.createObjectStore('stars', { keyPath: ['user', 'galaxy', 'id'] }).createIndex('ahead', 'ahead');
    };
    asked.onerror = () => failed(asked.error);
    asked.onsuccess = () => {
      const db = asked.result;
      db.onversionchange = () => { db.close(); opened = null; };
      db.onclose = () => { opened = null; };
      done(db);
    };
  });
  opened.catch(() => { opened = null; });
  return opened;
}

/** The answer to one request. Inside a transaction, wait for nothing else, or it ends. */
export const got = (request) => new Promise((done, failed) => {
  request.onsuccess = () => done(request.result);
  request.onerror = () => failed(request.error);
});

/**
 * Runs `work({ answers, galaxies, stars })` in one transaction and gives its result once everything is on the disk.
 * Other tabs wait for it, so reading something and writing it back is safe.
 */
async function run(mode, work) {
  const db = await open();
  const transaction = db.transaction(['answers', 'galaxies', 'stars'], mode, { durability: 'strict' });
  const finished = new Promise((done, failed) => {
    transaction.oncomplete = done;
    transaction.onabort = () => failed(transaction.error ?? new Error(tr`The device did not keep it.`));
  });
  finished.catch(() => {});
  let result;
  try {
    result = await work(Object.fromEntries(['answers', 'galaxies', 'stars'].map((name) => [name, transaction.objectStore(name)])));
  } catch (error) {
    try { transaction.abort(); } catch { /* It ended by itself. */ }
    throw error;
  }
  await finished;
  return result;
}
export const read = (work) => run('readonly', work);
export const write = (work) => run('readwrite', work);

/** Everything of one person, or of one galaxy of theirs. An array sorts after every number. */
export const allOf = (...first) => IDBKeyRange.bound(first, [...first, []]);

/** Removes the database itself. Tabs that have it open let go of it. */
export async function forgetAll() {
  const db = await opened;
  db?.close();
  opened = null;
  await got(indexedDB.deleteDatabase(NAME));
}
