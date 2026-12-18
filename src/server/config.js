import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The source files of the front end. */
export const CLIENT = path.join(ROOT, 'src', 'client');
export const DB_FILE = path.resolve(process.env.HELIOS_DB || path.join(ROOT, 'data', 'helios.db'));

/** Where the daily photograph of the sun is kept, and the copy that comes with HELIOS. */
export const SUN_DIR = path.join(path.dirname(DB_FILE), 'sun');
export const BUNDLED_SUN_DIR = path.join(CLIENT, 'public', 'img');

/** Pictures in notes, a folder per galaxy. */
export const PICTURES_DIR = path.join(path.dirname(DB_FILE), 'pictures');

/** Copies of all of HELIOS that admirals make: see server-backups.js. */
export const SERVER_BACKUPS_DIR = path.join(path.dirname(DB_FILE), 'server-backups');

/** The front end, as Vite built it. */
export const DIST = path.join(ROOT, 'dist');

/** SESSION_SECRET if set, otherwise a random one kept next to the database. */
export function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(path.dirname(DB_FILE), 'session-secret');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return fs.readFileSync(file, 'utf8').trim();
}
