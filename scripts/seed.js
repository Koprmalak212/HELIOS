// Creates two demo users who share the galaxies below. Running it again changes nothing. `npm run seed -- --reset` makes
// these galaxies new, and `npm run seed -- --reset "Math Display"` only that one. Everything else in the database is left
// alone.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { CREW_COLORS } from '../src/shared/colors.js';
import { createHelios } from '../src/server/app.js';
import { DB_FILE } from '../src/server/config.js';
import { openDb } from '../src/server/db.js';
import { NOTES } from './seed-notes.js';

// Easy to type and easy to guess, so only for a copy that nobody else can reach. Nobody can
// register these names, because registering needs a real email address.
export const DEMO = [
  { email: 'admin', password: 'admin', name: 'Admin', color: CREW_COLORS[1], role: 'owner', accountType: 'admin' },
  { email: 'sam', password: 'sam', name: 'Sam', color: CREW_COLORS[4], role: 'editor', accountType: 'user' },
];

/** To try the admin page with. Not in the crew of the demo galaxies: admins govern accounts, not galaxies. */
export const SUPER_ADMIN = { email: 'superadmin', password: 'superadmin', name: 'Super Admin', color: CREW_COLORS[6], accountType: 'superadmin' };

/** The stars in a folder of .md files, as [sector, title, text]. The ones at the top come first. */
function notesIn(name) {
  const folder = fileURLToPath(new URL(`./${name}`, import.meta.url));
  return fs.readdirSync(folder, { recursive: true }).filter((file) => file.endsWith('.md'))
    .map((file) => [path.dirname(file) === '.' ? '' : path.dirname(file), path.basename(file, '.md'), fs.readFileSync(path.join(folder, file), 'utf8').replaceAll('\r\n', '\n')])
    .sort((a, b) => Number(a[1] !== 'Start here') - Number(b[1] !== 'Start here') || a[0].localeCompare(b[0], 'en') || a[1].localeCompare(b[1], 'en'));
}

/** The demo galaxies. Both users wrote about half of each: `bySecond` are the sectors of the second one. */
export const GALAXIES = [
  { name: 'Solar System', notes: NOTES, bySecond: ['Moons', 'Missions'] },
  { name: 'Math Display', notes: notesIn('math-display'), bySecond: ['Calculus', 'Chance', 'Science'] },
];

/**
 * The ids of the demo users, in the order of DEMO. Those that are not there yet are made, and the super admin as well.
 * Each gets its account type again, also when somebody changed it on the admin page.
 */
export function demoUsers(db, { bcryptRounds = 12, at = new Date().toISOString() } = {}) {
  const ids = [...DEMO, SUPER_ADMIN].map(({ email, password, name, color, accountType }) => {
    const id = db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(email)
      ?? Number(db.prepare(`INSERT INTO users (email, password_hash, display_name, color, timezone, created_at) VALUES (?, ?, ?, ?, 'Europe/Amsterdam', ?)`)
        .run(email, bcrypt.hashSync(password, bcryptRounds), name, color, at).lastInsertRowid);
    db.prepare('UPDATE users SET account_type = ? WHERE id = ?').run(accountType, id);
    return id;
  });
  return ids.slice(0, DEMO.length);
}

/**
 * Makes the demo galaxies that are not there yet, and with `isReset` also the others, or only the one called `only`.
 * Returns how many stars each got: { 'Solar System': 38 }, with 0 for a galaxy that was there already.
 */
export function seed(db, { isReset = false, only = null, bcryptRounds = 12, now = () => new Date() } = {}) {
  const { tree, close } = createHelios({ db, secret: 'not used', now });
  const at = now().toISOString();
  const userIds = demoUsers(db, { bcryptRounds, at });

  const make = db.transaction(({ name, notes, bySecond }) => {
    // Only a galaxy with this name that the first demo user owns is the demo galaxy.
    const existing = db.prepare(`SELECT g.id FROM galaxies g JOIN crew c ON c.galaxy_id = g.id
      WHERE g.name = ? AND c.user_id = ? AND c.role = 'owner' AND g.deleted_at IS NULL ORDER BY g.id`).pluck().get(name, userIds[0]);
    if (existing && !isReset) return 0;
    if (existing) db.prepare('DELETE FROM galaxies WHERE id = ?').run(existing);
    const galaxyId = Number(db.prepare('INSERT INTO galaxies (name, created_at) VALUES (?, ?)').run(name, at).lastInsertRowid);
    DEMO.forEach(({ role }, i) => db.prepare('INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(galaxyId, userIds[i], role, at));
    userIds.forEach((userId, i) => tree.addAll(galaxyId, userId, notes
      .filter(([sector]) => (bySecond.includes(sector) ? 1 : 0) === i)
      .map(([sector, title, body]) => ({ path: sector ? [sector] : [], title, body: body.trimStart() }))));
    return notes.length;
  });
  const added = Object.fromEntries(GALAXIES.filter(({ name }) => !only || name === only).map((galaxy) => [galaxy.name, make(galaxy)]));
  close();
  return added;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [only = null] = process.argv.slice(2).filter((word) => !word.startsWith('--'));
  if (only && !GALAXIES.some(({ name }) => name === only)) {
    console.error(`There is no demo galaxy “${only}”. There are: ${GALAXIES.map(({ name }) => name).join(', ')}.`);
    process.exit(1);
  }
  const db = openDb(DB_FILE);
  const added = seed(db, { isReset: process.argv.includes('--reset'), only });
  db.close();
  for (const [name, stars] of Object.entries(added)) {
    console.log(stars ? `Added the galaxy “${name}” with ${stars} stars.` : `The galaxy “${name}” is there already. Use “npm run seed -- --reset "${name}"” to make it new.`);
  }
  console.log(`Sign in as ${DEMO.map(({ email, password }) => `${email} with password ${password}`).join(', or as ')}.`);
  console.log(`For the Bridge, the admin page, sign in as ${SUPER_ADMIN.email} with password ${SUPER_ADMIN.password}.`);
}
