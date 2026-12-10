import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { MAX_NAME, nameKey, nameProblem } from '../shared/syntax.js';
import { cleanText, MAX_TEXT } from './docs.js';
import { HttpError } from './validate.js';

// A galaxy as a folder of .md files, the way Obsidian keeps its vaults: sectors are folders, stars are files.

const MAX_FILES = 5000;
const MAX_TOTAL = 60 * 1024 * 1024;
const MAX_FOLDERS = 12;

/** A file or folder name that works as the name of a star or a sector. */
function usable(name) {
  let cleaned = name.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ')
    .slice(0, MAX_NAME).replace(/^[\s.]+|[\s.]+$/g, '') || 'Untitled';
  // What is left are names that Windows keeps for itself.
  if (nameProblem(cleaned)) cleaned = `${cleaned} note`;
  return cleaned;
}

/** Reads the notes from a zip. `name` is that of the file, without .zip. */
export function readVault(data, name) {
  const paths = [];
  const tooLarge = [];
  let notes = 0;
  let total = 0;
  let files;
  try {
    files = unzipSync(data, {
      // Runs before a file is unpacked. The unpacked file never gets larger than the size checked here.
      filter({ name: path, originalSize }) {
        const parts = path.replaceAll('\\', '/').split('/');
        paths.push(parts);
        if (!/\.(md|markdown)$/i.test(path) || parts.some((part) => part.startsWith('.') || part === '__MACOSX')) return false;
        if (originalSize > MAX_TEXT * 4) {
          tooLarge.push(parts.at(-1));
          return false;
        }
        notes += 1;
        total += originalSize;
        if (notes > MAX_FILES) throw new HttpError(400, `One import holds at most ${MAX_FILES.toLocaleString('en')} notes. Split it into several zips.`);
        if (total > MAX_TOTAL) throw new HttpError(400, 'The notes in this zip are too large together. Split it into several zips.');
        return true;
      },
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'This is not a zip file, or it is damaged.');
  }

  // Zipping a vault often puts everything in one folder with its name, which is not a sector.
  const root = paths[0]?.length > 1 && paths.every((parts) => parts[0] === paths[0][0]) ? paths[0][0] : null;
  const isRoot = root !== null && (nameKey(root) === nameKey(name) || paths.some((parts) => parts[1] === '.obsidian'));
  const found = [];
  for (const [path, bytes] of Object.entries(files)) {
    const parts = path.replaceAll('\\', '/').split('/').filter(Boolean);
    const title = parts.pop().replace(/\.(md|markdown)$/i, '');
    const body = cleanText(strFromU8(bytes));
    if (body.length > MAX_TEXT) tooLarge.push(`${title}.md`);
    else found.push({ path: parts.slice(isRoot ? 1 : 0).slice(0, MAX_FOLDERS).map(usable), title: usable(title), body });
  }
  const others = paths.filter((parts) => parts.at(-1) && !parts.some((part) => part.startsWith('.') || part === '__MACOSX') && !/\.(md|markdown)$/i.test(parts.at(-1))).length;
  return { notes: found, others, tooLarge };
}

export function galaxyVault({ db, docs, index, tree }) {
  const starsOf = db.prepare('SELECT id, sector_id AS sectorId, title, body FROM stars WHERE galaxy_id = ?');
  const keyOf = (path, title) => [...path, title].map(nameKey).join('/');

  return {
    /** The whole galaxy as a zip. */
    write(galaxyId) {
      docs.settle(galaxyId);
      const { pathOf } = index.resolverFor(galaxyId);
      const files = {};
      for (const { id } of tree.list(galaxyId).sectors) files[`${pathOf(id).join('/')}/`] = new Uint8Array();
      for (const star of starsOf.all(galaxyId)) files[[...pathOf(star.sectorId), `${star.title}.md`].join('/')] = strToU8(star.body);
      return Buffer.from(zipSync(files));
    },

    /** Adds the notes of a zip. Nothing that is there changes: a note with a name that is taken gets a number. */
    add(galaxyId, userId, data, name) {
      const { notes, others, tooLarge } = readVault(data, name);
      docs.settle(galaxyId);
      const { pathOf } = index.resolverFor(galaxyId);
      const known = new Map(starsOf.all(galaxyId).map((star) => [keyOf(pathOf(star.sectorId), star.title), star.body]));
      const additions = [];
      let same = 0;
      let renamed = 0;
      for (const note of notes) {
        let { title } = note;
        if (known.get(keyOf(note.path, title)) === note.body) {
          same += 1;
          continue;
        }
        for (let n = 2; known.has(keyOf(note.path, title)); n += 1) title = `${note.title.slice(0, MAX_NAME - 6)} ${n}`;
        if (title !== note.title) renamed += 1;
        known.set(keyOf(note.path, title), note.body);
        additions.push({ ...note, title });
      }
      if (additions.length) tree.addAll(galaxyId, userId, additions);
      return { added: additions.length, same, renamed, others, tooLarge: tooLarge.slice(0, 20) };
    },
  };
}
