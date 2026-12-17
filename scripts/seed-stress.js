// Adds a very big galaxy for trying HELIOS under load: every page of an offline copy of the Minecraft Wiki
// as a star, with the links between them. The demo users of `npm run seed` share it. Running it again
// changes nothing, and `npm run seed-stress -- --reset` makes that one galaxy new.
//
// The wiki text is by the editors of https://minecraft.wiki, under CC BY-NC-SA 3.0. See scripts/stress/README.md.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { createHelios } from '../src/server/app.js';
import { DB_FILE } from '../src/server/config.js';
import { openDb } from '../src/server/db.js';
import { DEMO, demoUsers } from './seed.js';
import { starText, wikiStars } from './wikitext.js';

export const STRESS_GALAXY = 'Minecraft Wiki STRESS TEST';
export const WIKI_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stress', 'minecraft-wiki.md.gz');

const ABOUT = (count) => `
This galaxy is a stress test for HELIOS: ${count.toLocaleString('en')} pages of the Minecraft Wiki, each one a star, with the links between them. Pages below another page, like "Stone/Gallery", are in a sector named after that page.

The text comes from an offline copy of the [Minecraft Wiki](https://minecraft.wiki), written by its editors and shared under [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/). A script turned the MediaWiki markup into markdown, so pictures and the templates it did not know are left out. This galaxy is not made by or with the Minecraft Wiki, Mojang or Microsoft.

Start at [[Minecraft]], or open the Star Map.
`;

/** Returns how many stars were added, or 0 when the galaxy was there already. */
export function seedStress(db, { source = WIKI_FILE, isReset = false, bcryptRounds = 12, now = () => new Date() } = {}) {
  const at = now().toISOString();
  const userIds = demoUsers(db, { bcryptRounds, at });
  const existing = db.prepare(`SELECT g.id FROM galaxies g JOIN crew c ON c.galaxy_id = g.id
    WHERE g.name = ? AND c.user_id = ? AND c.role = 'owner' AND g.deleted_at IS NULL ORDER BY g.id`).pluck().get(STRESS_GALAXY, userIds[0]);
  if (existing && !isReset) return 0;

  // Read only when there is something to add: the copy is 87 MB of text.
  const stars = wikiStars(zlib.gunzipSync(fs.readFileSync(source)).toString('utf8'));
  const additions = [
    { path: [], title: 'About this galaxy', body: ABOUT(stars.length).trimStart() },
    ...stars.filter((star) => !(star.path.length === 0 && star.title.toLowerCase() === 'about this galaxy'))
      .map((star) => ({ path: star.path, title: star.title, body: starText(star) })),
  ];
  const { tree, close } = createHelios({ db, secret: 'not used', now });
  try {
    db.transaction(() => {
      if (existing) db.prepare('DELETE FROM galaxies WHERE id = ?').run(existing);
      const galaxyId = Number(db.prepare('INSERT INTO galaxies (name, created_at) VALUES (?, ?)').run(STRESS_GALAXY, at).lastInsertRowid);
      DEMO.forEach(({ role }, i) => db.prepare('INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(galaxyId, userIds[i], role, at));
      tree.addAll(galaxyId, userIds[0], additions);
    })();
  } finally {
    close();
  }
  return additions.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = openDb(DB_FILE);
  const started = Date.now();
  const added = seedStress(db, { isReset: process.argv.includes('--reset') });
  db.close();
  console.log(added
    ? `Added the galaxy “${STRESS_GALAXY}” with ${added.toLocaleString('en')} stars in ${Math.round((Date.now() - started) / 1000)} seconds.`
    : `The galaxy “${STRESS_GALAXY}” is there already. Use “npm run seed-stress -- --reset” to make it new.`);
  console.log(`Sign in as ${DEMO.map(({ email, password }) => `${email} with password ${password}`).join(', or as ')}.`);
}
