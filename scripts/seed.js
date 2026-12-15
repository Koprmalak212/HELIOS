// Creates two demo users who share a galaxy about the Solar System. Running it again changes nothing,
// and `npm run seed -- --reset` makes that one galaxy new. Everything else in the database is left alone.

import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { CREW_COLORS } from '../shared/colors.js';
import { createHelios } from '../src/app.js';
import { DB_FILE } from '../src/config.js';
import { openDb } from '../src/db.js';
import { NOTES } from './seed-notes.js';

// Easy to type and easy to guess, so only for a copy that nobody else can reach. Nobody can
// register these names, because registering needs a real email address.
export const DEMO = [
  { email: 'admin', password: 'admin', name: 'Admin', color: CREW_COLORS[1], role: 'owner' },
  { email: 'sam', password: 'sam', name: 'Sam', color: CREW_COLORS[4], role: 'editor' },
];
const GALAXY = 'Solar System';

/** The ids of the demo users, in the order of DEMO. Those that are not there yet are made. */
export function demoUsers(db, { bcryptRounds = 12, at = new Date().toISOString() } = {}) {
  return DEMO.map(({ email, password, name, color }) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(email)
    ?? Number(db.prepare(`INSERT INTO users (email, password_hash, display_name, color, timezone, created_at) VALUES (?, ?, ?, ?, 'Europe/Amsterdam', ?)`)
      .run(email, bcrypt.hashSync(password, bcryptRounds), name, color, at).lastInsertRowid));
}

/** Returns how many stars were added, or 0 when the galaxy was there already. */
export function seed(db, { isReset = false, bcryptRounds = 12, now = () => new Date() } = {}) {
  const { tree, close } = createHelios({ db, secret: 'not used', now });
  const at = now().toISOString();
  const userIds = demoUsers(db, { bcryptRounds, at });

  const added = db.transaction(() => {
    // Only a galaxy with this name that the first demo user owns is the demo galaxy.
    const existing = db.prepare(`SELECT g.id FROM galaxies g JOIN crew c ON c.galaxy_id = g.id
      WHERE g.name = ? AND c.user_id = ? AND c.role = 'owner' ORDER BY g.id`).pluck().get(GALAXY, userIds[0]);
    if (existing && !isReset) return 0;
    if (existing) db.prepare('DELETE FROM galaxies WHERE id = ?').run(existing);
    const galaxyId = Number(db.prepare('INSERT INTO galaxies (name, created_at) VALUES (?, ?)').run(GALAXY, at).lastInsertRowid);
    DEMO.forEach(({ role }, i) => db.prepare('INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(galaxyId, userIds[i], role, at));
    // Both wrote about half of it.
    userIds.forEach((userId, i) => tree.addAll(galaxyId, userId, NOTES
      .filter(([sector]) => (['Moons', 'Missions'].includes(sector) ? 1 : 0) === i)
      .map(([sector, title, body]) => ({ path: sector ? [sector] : [], title, body: body.trimStart() }))));
    return NOTES.length;
  })();
  close();
  return added;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = openDb(DB_FILE);
  const added = seed(db, { isReset: process.argv.includes('--reset') });
  db.close();
  console.log(added ? `Added the galaxy “${GALAXY}” with ${added} stars.` : `The galaxy “${GALAXY}” is there already. Use “npm run seed -- --reset” to make it new.`);
  console.log(`Sign in as ${DEMO.map(({ email, password }) => `${email} with password ${password}`).join(', or as ')}.`);
}
