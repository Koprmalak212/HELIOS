import fs from 'node:fs';
import { strToU8 } from 'fflate';
import { pathsOf } from './backup-compare.js';
import { zipTo } from './zip-writer.js';

// A backup as one file, to keep anywhere. It can be read without HELIOS: the notes are .md files in folders. Nothing in it
// lets anybody in, and it names people only where they wrote something: no addresses, and no numbers of accounts.

export const FILE_FORMAT = 'helios-backup';
export const FILE_VERSION = 1;
/** The largest file, the largest list of what is in it, and how much text all of it may unpack to. */
export const MAX_BACKUP = 1024 * 1024 * 1024;
export const MAX_DETAILS = 100 * 1024 * 1024;
export const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;
/** Characters of older texts in one file, with what is said about each of them. */
const HISTORY_PART = 4_000_000;
const ABOUT_ONE = 200;
export const DETAILS = 'backup.json';
export const historyPart = (number) => `history/${number}.json`;

const readMe = (name, madeAt, stars) => `This is a backup of the galaxy "${name}" in HELIOS, made on ${madeAt.slice(0, 10)}. It has ${stars.toLocaleString('en')} ${stars === 1 ? 'star' : 'stars'}.

To restore it
  Sign in to HELIOS, on any server. Under "Your galaxies", press "New galaxy" and then "Open a backup file", and
  choose this zip as it is. You get a new galaxy. Nothing that is there already changes.

To read it without HELIOS
  notes      every star as a .md file, in the folders of its sectors
  pictures   the pictures in them

For HELIOS itself
  backup.json and the folder "history" hold the rest: earlier texts, comments, templates, constellations and looks.

Who could open the galaxy is not in here. Anyone who has this file can read everything that is.
`;

/**
 * Writes a backup to `out`, a writable stream. `opened` is what backups.open() gives, person(value) the name of a writer or
 * null, and pictures a Map(name → file).
 */
export async function writeBackup(opened, out, { madeAt, person, pictures }) {
  const { top, text } = opened;
  const zip = zipTo(out, { max: MAX_BACKUP });
  const paths = pathsOf(top.sectors);
  let unpacked = 0;
  const add = async (name, bytes, how) => {
    unpacked += bytes.length;
    // What could not be restored is not a backup.
    if (unpacked > MAX_UNPACKED) throw new Error('This galaxy is too large for one file.');
    await zip.add(name, bytes, how);
  };
  const put = (name, words) => add(name, strToU8(words));
  await put('READ ME.txt', readMe(top.name, madeAt, top.stars));

  let parts = 0;
  let older = [];
  let length = 0;
  const putHistory = async () => {
    if (!older.length) return;
    parts += 1;
    await put(historyPart(parts), JSON.stringify(older));
    older = [];
    length = 0;
  };
  const stars = [];
  for (const { id, sector, title, text: body, createdAt, createdBy, updatedAt, updatedBy, versions, comments } of opened.stars()) {
    const file = `notes/${[...paths.get(sector), title].join('/')}.md`;
    await put(file, text(body));
    for (const { title: called, reason, savedAt, editedBy, text: was } of versions) {
      const words = text(was);
      older.push({ star: id, title: called, reason, savedAt, editedBy: editedBy.map(person), text: words });
      length += words.length + ABOUT_ONE;
      if (length > HISTORY_PART) await putHistory();
    }
    const places = new Map(comments.map((comment, place) => [comment.id, place]));
    stars.push({
      id, sector, title, file, createdAt, createdBy: person(createdBy), updatedAt, updatedBy: person(updatedBy),
      // `parent` is the place of the thread in this list.
      comments: comments.map(({ parent, body: words, quote, heading, author, authorName, createdAt: at, editedAt, resolvedAt, resolvedBy }) => ({
        parent: parent === null ? null : places.get(parent), body: words, quote, heading, author: person(author ?? authorName), createdAt: at, editedAt, resolvedAt, resolvedBy: person(resolvedBy),
      })),
    });
  }
  await putHistory();

  const shown = [];
  for (const name of top.pictures) {
    const bytes = pictures.has(name) ? await fs.promises.readFile(pictures.get(name)).catch(() => null) : null;
    if (!bytes) continue;
    await add(`pictures/${name}`, bytes, { isPacked: true });
    shown.push(name);
  }

  const details = JSON.stringify({
    format: FILE_FORMAT,
    version: FILE_VERSION,
    name: top.name,
    madeAt,
    theme: top.theme,
    sectors: top.sectors,
    daily: top.daily && { ...top.daily, template: text(top.daily.template) },
    periods: top.periods.map((one) => ({ ...one, template: text(one.template) })),
    templates: top.templates.map(({ name, text: body }) => ({ name, body: text(body) })),
    constellations: top.constellations,
    styles: top.styles.map((style) => ({ ...style, css: text(style.css) })),
    plugins: top.plugins.map(({ manifest, code, permissions, hosts }) => ({ manifest, code: text(code), permissions, hosts })),
    history: parts,
    pictures: shown,
    stars,
  });
  if (details.length * 3 > MAX_DETAILS && Buffer.byteLength(details) > MAX_DETAILS) throw new Error('This galaxy is too large for one file.');
  await put(DETAILS, details);
  zip.end();
}
