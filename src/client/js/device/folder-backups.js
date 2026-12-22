import { emitter } from '../emitter.js';
import { setFolders } from './mark.js';
import { got } from './store.js';
import { tr } from '../../../shared/i18n.js';

/** Files of one galaxy that stay: those of the last days on which it changed. */
const KEPT = 5;
const ROUND = 30 * 60_000;
/** A large galaxy takes the server and the connection some time, so above 30 MB its files are further apart: a minute for each MB. */
const pauseAfter = (bytes) => (bytes < 30e6 ? 0 : (bytes / 1e6) * 60_000);
const MODE = { mode: 'readwrite' };

/** What is remembered until it is over. Anything else goes over by itself, like a connection that breaks. */
const LASTING = ['permission', 'folder', 'full', 'closed'];
const PROBLEMS = { NotAllowedError: 'permission', SecurityError: 'permission', NotFoundError: 'folder', QuotaExceededError: 'full' };
class Incomplete extends Error {}
function problemOf(error) {
  if (PROBLEMS[error.name]) return PROBLEMS[error.name];
  // What fetch throws when there is no connection, or when it ends halfway.
  if (error instanceof TypeError || error instanceof Incomplete) return 'connection';
  console.warn(error);
  return 'other';
}

/** The name that the server gives the file: the galaxy and the day. */
function nameIn(response) {
  const name = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
  // A name of only plain letters comes without the second spelling.
  const plain = /filename="((?:\\.|[^"])*)"/i.exec(response.headers.get('Content-Disposition') ?? '')?.[1].replace(/\\(.)/g, '$1');
  return (name ? decodeURIComponent(name) : plain ?? 'HELIOS backup.zip').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-');
}

const END = 22;
/** Whether these are the last bytes of a zip. A download that was cut off ends somewhere else. */
const isEnd = (bytes) => bytes.length === END && [0x50, 0x4b, 5, 6].every((byte, i) => bytes[i] === byte);

/** Writes a download into a file. What was in it stays until the download is complete. Gives the number of bytes. */
async function pour(body, handle) {
  const reader = body.getReader();
  let out;
  let bytes = 0;
  let last = new Uint8Array();
  try {
    out = await handle.createWritable();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      await out.write(part.value);
      bytes += part.value.length;
      last = Uint8Array.from([...last, ...part.value.slice(-END)]).slice(-END);
    }
    if (!isEnd(last)) throw new Incomplete(tr`The download ended too early.`);
    await out.close();
  } catch (error) {
    await Promise.allSettled([reader.cancel(), out?.abort()]);
    throw error;
  }
  return bytes;
}

/**
 * Backups of galaxies as files in a folder that somebody chose on this device. Each person in a browser has their own.
 * What it needs from the browser is given, so that a test can give something else: `pick()` asks for a folder, and
 * `person()` is the number of who is signed in.
 *
 * A row: { user, galaxy, chosenAt, handle: the folder, etag: what the last file holds, files: [{ name, base: the name
 * the server gave it, bytes }] from old to new, savedAt, checkedAt, problem, begun: the name of a new file while it is made }.
 */
export function folderBackups({ store, fetch, locks, now, pick, person }) {
  const { on, emit } = emitter();
  const moment = () => new Date(now()).toISOString();

  /** A file that was made here, when it is still there as it was made. */
  async function own({ handle }, { name, bytes }) {
    try {
      const file = await handle.getFileHandle(name);
      return (await file.getFile()).size === bytes ? file : null;
    } catch (error) {
      // TypeMismatchError: there is a folder with that name now.
      if (['NotFoundError', 'TypeMismatchError'].includes(error.name)) return null;
      throw error;
    }
  }

  const isThere = async (handle, name) => {
    try {
      await handle.getFileHandle(name);
      return true;
    } catch (error) {
      if (error.name === 'NotFoundError') return false;
      if (error.name === 'TypeMismatchError') return true;
      throw error;
    }
  };

  /** Where the file goes: over the one of today, and never over a file that was not made here. */
  async function placeFor(row, base) {
    const today = row.files.findLast((file) => file.base === base);
    const replaced = today && await own(row, today);
    if (replaced) return { name: today.name, file: replaced };
    let name = base;
    for (let n = 2; await isThere(row.handle, name); n += 1) name = base.replace(/(\.zip)?$/, ` (${n})$1`);
    // The file is there before anything is in it. When the browser closes meanwhile, the next time finds it by this.
    const latest = await store.get(row.user, row.galaxy);
    if (latest?.chosenAt === row.chosenAt) await store.put({ ...latest, begun: name });
    return { name, file: await row.handle.getFileHandle(name, { create: true }), isNew: true };
  }

  /** Removes an empty file that was left when the browser closed while it was made. */
  async function clearBegun(row) {
    if (row.begun && await own(row, { name: row.begun, bytes: 0 })) await row.handle.removeEntry(row.begun);
  }

  /** Removes what is older than the last files that were made here. Gives those that stay. */
  async function prune(row, files) {
    // One that somebody changed or took away is not ours any more, and counts for none.
    const mine = [];
    for (const file of files) if (await own(row, file)) mine.push(file);
    const stuck = [];
    for (const file of mine.slice(0, -KEPT)) {
      try {
        await row.handle.removeEntry(file.name);
      } catch (error) {
        // Open in another program. The next time it goes.
        if (error.name !== 'NotFoundError') stuck.push(file);
      }
    }
    return [...stuck, ...mine.slice(-KEPT)];
  }

  /** Asks the server for the galaxy as it is, and writes it when it changed. Gives what there is to remember. */
  async function save(row, isAsked) {
    if (await row.handle.queryPermission(MODE) !== 'granted') return { problem: 'permission' };
    await clearBegun(row);
    const newest = row.files.at(-1);
    const isKept = Boolean(newest && await own(row, newest));
    if (isKept && !isAsked && now() - Date.parse(row.savedAt) < pauseAfter(newest.bytes)) return { problem: null };

    const response = await fetch(`/api/galaxies/${row.galaxy}/backups/now/file`, { headers: isKept ? { 'If-None-Match': row.etag } : {}, cache: 'no-store' });
    if (response.status === 304) return { checkedAt: moment(), problem: null };
    if (response.status === 401) return {};
    if ([403, 404].includes(response.status)) return { problem: 'closed' };
    if (!response.ok) throw new Incomplete(tr`HELIOS answered ${response.status}.`);

    const base = nameIn(response);
    let bytes;
    let place;
    try {
      place = await placeFor(row, base);
      bytes = await pour(response.body, place.file);
    } catch (error) {
      await response.body.cancel().catch(() => {});
      // Asking for a file makes it, with nothing in it.
      if (place?.isNew) await row.handle.removeEntry(place.name).catch(() => {});
      throw error;
    }
    const files = await prune(row, [...row.files.filter((file) => file.name !== place.name), { name: place.name, base, bytes }]);
    return { files, etag: response.headers.get('ETag'), savedAt: moment(), checkedAt: moment(), problem: null, begun: null };
  }

  /**
   * Brings the folder up to date. By itself it does nothing while another tab is at it. Gives { isSaved, problem }, with
   * also what goes over by itself: 'connection' or 'other'.
   */
  async function run(galaxy, { isAsked = false } = {}) {
    const user = person();
    if (!user) return { isSaved: false, problem: null };
    return locks.request(`helios-backup-${user}-${galaxy}`, { ifAvailable: !isAsked }, async (lock) => {
      const row = lock && await store.get(user, galaxy);
      if (!row) return { isSaved: false, problem: null };
      const change = await save(row, isAsked).catch((error) => ({ problem: problemOf(error) }));
      const isSaved = Boolean(change.savedAt);
      const problem = change.problem ?? null;
      // It can have been stopped meanwhile, or moved to another folder.
      const latest = await store.get(user, galaxy);
      if (latest?.chosenAt === row.chosenAt) {
        const lasting = 'problem' in change && (problem === null || LASTING.includes(problem)) ? { problem } : { problem: row.problem };
        await store.put({ ...latest, ...change, ...lasting });
        emit('changed', galaxy);
      }
      return { isSaved, problem };
    });
  }

  async function runAll() {
    const user = person();
    if (!user) return;
    for (const { galaxy } of await store.all(user)) {
      // Somebody else can sign in while it runs.
      if (person() !== user) return;
      await run(galaxy).catch((error) => console.warn(error));
    }
  }

  /** What stands in the way, also when nothing was tried yet since the browser started. */
  const problemNow = async (row) => (await row.handle.queryPermission(MODE) === 'granted'
    ? row.problem === 'permission' ? null : row.problem : 'permission');

  return {
    on,
    run,
    runAll,

    /** The folder of a galaxy: { folder, savedAt, checkedAt, bytes, files, problem }, or null when there is none. */
    async of(galaxy) {
      const user = person();
      const row = user && await store.get(user, galaxy);
      if (!row) return null;
      const { savedAt, checkedAt, files, handle } = row;
      return { folder: handle.name, savedAt, checkedAt, bytes: files.at(-1)?.bytes ?? 0, files: files.length, problem: await problemNow(row) };
    },

    /** Asks for a folder and writes the first file. Null when somebody closed the question of the browser. Only after a press. */
    async choose(galaxy) {
      const user = person();
      let handle;
      try {
        handle = await pick();
      } catch (error) {
        if (error.name === 'AbortError') return null;
        throw error;
      }
      const before = await store.get(user, galaxy);
      const isSame = Boolean(before && await before.handle.isSameEntry?.(handle));
      await store.put({
        ...isSame ? before : { user, galaxy, etag: null, files: [], savedAt: null, checkedAt: null },
        handle, problem: null, chosenAt: now() + Math.random(),
      });
      emit('changed', galaxy);
      return run(galaxy, { isAsked: true });
    },

    /** The galaxies whose folder needs somebody: [{ galaxy, folder, problem }]. */
    async waiting() {
      const user = person();
      const found = [];
      for (const row of user ? await store.all(user) : []) {
        const problem = row.problem === 'closed' ? null : await problemNow(row);
        if (problem) found.push({ galaxy: row.galaxy, folder: row.handle.name, problem });
      }
      return found;
    },

    /** Asks for permission again, for all folders that need it. Only after a press. Whether it has them all now. */
    async allow() {
      const user = person();
      let isAllowed = true;
      for (const { handle } of user ? await store.all(user) : []) {
        // The browser can give the others back together with the first.
        if (!isAllowed || await handle.queryPermission(MODE) === 'granted') continue;
        // It allows one question for each press, and refuses the rest.
        isAllowed = await handle.requestPermission(MODE).then((answer) => answer === 'granted', () => false);
      }
      await runAll();
      return isAllowed;
    },

    /** The files stay. */
    async stop(galaxy) {
      await store.remove(person(), galaxy);
      emit('changed', galaxy);
    },
  };
}

/* In the browser */

const NAME = 'helios-backups';

/** Which folder belongs to which galaxy, in a database of its own: signing out empties the other one. */
export function folderStore() {
  let opened = null;
  function open() {
    opened ??= new Promise((done, failed) => {
      const asked = indexedDB.open(NAME, 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore('folders', { keyPath: ['user', 'galaxy'] });
      asked.onerror = () => failed(asked.error);
      asked.onsuccess = () => {
        asked.result.onversionchange = () => { asked.result.close(); opened = null; };
        asked.result.onclose = () => { opened = null; };
        done(asked.result);
      };
    });
    opened.catch(() => { opened = null; });
    return opened;
  }
  const use = async (mode, work) => got(work((await open()).transaction('folders', mode).objectStore('folders')));
  const all = () => use('readonly', (folders) => folders.getAll());
  // So that HELIOS only opens this when there is something in it.
  const mark = async () => setFolders((await all()).length > 0);
  return {
    get: (user, galaxy) => use('readonly', (folders) => folders.get([user, galaxy])),
    all: async (user) => (await all()).filter((row) => user === undefined || row.user === user),
    async put(row) {
      await use('readwrite', (folders) => folders.put(row));
      await mark();
    },
    async remove(user, galaxy) {
      await use('readwrite', (folders) => folders.delete([user, galaxy]));
      await mark();
    },
  };
}

/** Whether this browser can write into a folder. Only Chrome, Edge and the like can, on a computer, at a safe address. */
export const canWrite = () => ['showDirectoryPicker', 'indexedDB'].every((name) => name in window) && 'locks' in navigator;

/** Starts looking after the folders, while HELIOS is open. */
export function openFolders(person) {
  const folders = folderBackups({
    store: folderStore(),
    fetch: (...asked) => fetch(...asked),
    locks: navigator.locks,
    now: Date.now,
    pick: () => window.showDirectoryPicker({ ...MODE, id: NAME, startIn: 'documents' }),
    person,
  });
  const round = () => folders.runAll().catch((error) => console.warn(error));
  // Not while the first page still comes in.
  setTimeout(round, 10_000);
  setInterval(round, ROUND);
  return folders;
}
