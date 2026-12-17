// What can be known without opening the database of this device: whose galaxies it keeps, and which. HELIOS keeps
// nothing of a note on a device until somebody asks for it, so without this mark the rest of this folder is never loaded.
const KEY = 'helios.device';
const NOTHING = { user: null, galaxies: [], unsent: [] };

/** { user, galaxies: ids of what is kept for them, unsent: people who wrote something here that has not been sent yet }. */
export function mark() {
  try {
    return { ...NOTHING, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...NOTHING };
  }
}

export function setMark(change) {
  const next = { ...mark(), ...change };
  if (next.user === null && !next.unsent.length) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(next));
}

export const isMarked = () => localStorage.getItem(KEY) !== null;

/** A star that was lit here without a connection has a number of its own until the server gives it one. */
const FIRST_LOCAL = 2 ** 50;
export const isLocal = (star) => star >= FIRST_LOCAL;
let last = 0;
export function newLocalId() {
  // Two tabs can light one in the same millisecond.
  last = Math.max(last + 1, FIRST_LOCAL + Date.now() * 1000 + Math.floor(Math.random() * 1000));
  return last;
}

/** Whether galaxies have a folder for their backups in this browser, of anybody. Signing out leaves it. */
const FOLDERS = 'helios.folders';
export const hasFolders = () => localStorage.getItem(FOLDERS) !== null;
export function setFolders(isAny) {
  if (isAny) localStorage.setItem(FOLDERS, '1');
  else localStorage.removeItem(FOLDERS);
}
