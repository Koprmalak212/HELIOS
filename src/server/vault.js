import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { MAX_PICTURE, PICTURE_FILE } from './pictures.js';
import { MAX_NAME, nameKey, nameProblem } from '../shared/syntax.js';
import { cleanText, MAX_TEXT } from './docs.js';
import { HttpError } from './validate.js';

// A galaxy as a folder of .md files, the way Obsidian keeps its vaults: sectors are folders, stars are files.

// A whole galaxy fits in one import. Links between notes that come in separate imports can find another star with
// the same title while theirs is not there yet, and then keep pointing there.
export const MAX_FILES = 20_000;
const MAX_TOTAL = 100 * 1024 * 1024;
const MAX_FOLDERS = 12;
const MAX_PICTURES = 1000;
const MAX_PICTURE_TOTAL = 200 * 1024 * 1024;
const isHidden = (parts) => parts.some((part) => part.startsWith('.') || part === '__MACOSX');

const utf8 = new TextDecoder('utf-8', { fatal: true });
/** A name without the mark that says it is UTF-8. Most zip programs write UTF-8 anyway, and leave the mark out. */
const nameFrom = (bytes) => {
  try {
    return utf8.decode(bytes);
  } catch {
    return Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  }
};

/** A file or folder name that works as the name of a star or a sector. */
function usable(name) {
  let cleaned = name.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ')
    .slice(0, MAX_NAME).replace(/^[\s.]+|[\s.]+$/g, '') || 'Untitled';
  // What is left are names that Windows keeps for itself.
  if (nameProblem(cleaned)) cleaned = `${cleaned} note`;
  return cleaned;
}

const EMBED = /!\[\[([^\]|#^\n]+?)(?:[|#^][^\]\n]*)?\]\]/g;
const IMAGE = /!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\n]+?)\s*\)/g;

/** The picture file a note points at: next to the note, from the top of the vault, or the only file with that name. */
function pictureFor(target, folder, files, byName) {
  let wanted = target.replace(/^<|>$/g, '').replace(/\s+"[^"]*"$/, '').replace(/[?#].*$/, '');
  if (/^[a-z][a-z\d+.-]*:/i.test(wanted) || !PICTURE_FILE.test(wanted)) return null;
  try {
    wanted = decodeURIComponent(wanted);
  } catch { /* the name as it is */ }
  wanted = wanted.replaceAll('\\', '/');
  for (const at of [path.posix.join(folder, wanted), path.posix.normalize(wanted).replace(/^(\.\.\/)+|^\//, '')]) if (files.has(at)) return at;
  const same = byName.get(path.posix.basename(wanted).toLowerCase());
  return same?.length === 1 ? same[0] : null;
}

/** Reads the notes from a zip. `name` is that of the file, without .zip. */
export function readVault(data, name) {
  const entries = [];
  const tooLarge = [];
  let notes = 0;
  let total = 0;
  let pictures = 0;
  let pictureTotal = 0;
  let files;
  try {
    files = unzipSync(data, {
      filenameDecoder: nameFrom,
      // Runs before a file is unpacked. A packed file never unpacks to more than it says, but a stored one is copied
      // as it is, whatever it says, and entries can share their bytes. So each counts for the larger of both sizes.
      filter({ name: path, size: packed, originalSize }) {
        const parts = path.replaceAll('\\', '/').split('/');
        const bytes = Math.max(packed, originalSize);
        entries.push({ parts: parts.filter(Boolean), isFolder: parts.at(-1) === '' });
        if (isHidden(parts)) return false;
        // Pictures are read too. Only those that a note uses are kept.
        if (PICTURE_FILE.test(path)) {
          if (bytes > MAX_PICTURE) {
            tooLarge.push(parts.at(-1));
            return false;
          }
          pictures += 1;
          pictureTotal += bytes;
          if (pictures > MAX_PICTURES) throw new HttpError(400, `One import holds at most ${MAX_PICTURES.toLocaleString('en')} pictures. Split it into several zips.`);
          if (pictureTotal > MAX_PICTURE_TOTAL) throw new HttpError(400, 'The pictures in this zip are too large together. Split it into several zips.');
          return true;
        }
        if (!/\.(md|markdown)$/i.test(path)) return false;
        if (bytes > MAX_TEXT * 4) {
          tooLarge.push(parts.at(-1));
          return false;
        }
        notes += 1;
        total += bytes;
        if (notes > MAX_FILES) throw new HttpError(400, `One import holds at most ${MAX_FILES.toLocaleString('en')} notes. Split it into several zips.`);
        if (total > MAX_TOTAL) throw new HttpError(400, 'The notes in this zip are too large together. Split it into several zips.');
        return true;
      },
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'This is not a zip file, or it is damaged.');
  }

  // Zipping a vault often puts everything in one folder with its name, which is not a sector. What a Mac adds next
  // to that folder, as __MACOSX and .DS_Store, does not count; a file next to it does.
  const shown = entries.filter(({ parts }) => parts.length && !isHidden(parts.slice(0, 1)));
  const top = shown[0]?.parts[0];
  const root = shown.length && shown.every(({ parts, isFolder }) => parts[0] === top && (isFolder || parts.length > 1)) ? top : null;
  const isRoot = root !== null && (nameKey(root) === nameKey(name) || entries.some(({ parts }) => parts[0] === root && parts[1] === '.obsidian'));
  const found = [];
  const pictureFiles = new Map();
  for (const [path, bytes] of Object.entries(files)) {
    const parts = path.replaceAll('\\', '/').split('/').filter(Boolean).slice(isRoot ? 1 : 0);
    if (!parts.length) continue;
    if (PICTURE_FILE.test(path)) {
      pictureFiles.set(parts.join('/'), bytes);
      continue;
    }
    const title = parts.pop().replace(/\.(md|markdown)$/i, '');
    const body = cleanText(strFromU8(bytes));
    if (body.length > MAX_TEXT) tooLarge.push(`${title}.md`);
    else found.push({ path: parts.slice(0, MAX_FOLDERS).map(usable), title: usable(title), body, folder: parts.join('/') });
  }
  const others = entries.filter(({ parts, isFolder }) => !isFolder && parts.length && !isHidden(parts) && !/\.(md|markdown)$/i.test(parts.at(-1)) && !PICTURE_FILE.test(parts.at(-1))).length;
  return { notes: found, others, tooLarge, pictures: pictureFiles };
}

export function galaxyVault({ db, docs, index, tree, pictures }) {
  const starsOf = db.prepare('SELECT id, sector_id AS sectorId, title, body FROM stars WHERE galaxy_id = ?');
  const keyOf = (path, title) => [...path, title].map(nameKey).join('/');

  /** Keeps the pictures that the notes use, and points the notes at them as pictures/<name>. */
  async function keepPictures(galaxyId, userId, notes, files) {
    const byName = Map.groupBy(files.keys(), (file) => path.posix.basename(file).toLowerCase());
    const names = new Map();
    const broken = [];
    const nameOf = async (file) => {
      if (!names.has(file)) {
        try {
          names.set(file, (await pictures.add(galaxyId, userId, Buffer.from(files.get(file)))).name);
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          names.set(file, null);
          broken.push(path.posix.basename(file));
        }
      }
      return names.get(file);
    };
    for (const note of notes) {
      const found = [];
      for (const match of note.body.matchAll(EMBED)) found.push({ match, file: pictureFor(match[1].trim(), note.folder, files, byName), alt: path.posix.basename(match[1].trim()).replace(PICTURE_FILE, '') });
      for (const match of note.body.matchAll(IMAGE)) found.push({ match, file: pictureFor(match[2], note.folder, files, byName), alt: match[1] });
      // One inside another, as ![a](x.png#![[y.png]]), would garble the text when both are replaced: the first stays.
      const apart = [];
      for (const one of found.filter(({ file }) => file).sort((a, b) => a.match.index - b.match.index)) {
        const last = apart.at(-1);
        if (!last || one.match.index >= last.match.index + last.match[0].length) apart.push(one);
      }
      const changes = [];
      for (const { match, file, alt } of apart) {
        const picture = await nameOf(file);
        if (picture) changes.push({ at: match.index, length: match[0].length, text: `![${alt.replace(/[[\]]/g, '')}](pictures/${picture})` });
      }
      for (const change of changes.sort((a, b) => b.at - a.at)) note.body = note.body.slice(0, change.at) + change.text + note.body.slice(change.at + change.length);
    }
    const used = [...names.values()].filter(Boolean);
    return { count: new Set(used).size, broken, unused: files.size - names.size };
  }

  return {
    /**
     * Writes the whole galaxy as a zip to `out`, a writable stream, as it is made: one picture at a time is in
     * memory, and it waits while `out` is full. Resolves when the zip is complete.
     */
    async write(galaxyId, out) {
      docs.settle(galaxyId);
      const { pathOf } = index.resolverFor(galaxyId);
      // What the notes are now, before anything is sent.
      const sectors = tree.list(galaxyId).sectors.map(({ id }) => `${pathOf(id).join('/')}/`);
      const notes = starsOf.all(galaxyId).map((star) => [[...pathOf(star.sectorId), `${star.title}.md`].join('/'), star.body]);
      const shown = pictures.all(galaxyId);

      let failed = null;
      const zip = new Zip((error, chunk) => {
        if (error) failed = error;
        else out.write(chunk);
      });
      const put = async (File, name, data) => {
        const file = new File(name);
        zip.add(file);
        file.push(data, true);
        if (failed) throw failed;
        // Waits while it is full, unless the one downloading went away.
        if (out.writableNeedDrain && !out.destroyed) await Promise.race([once(out, 'drain'), once(out, 'close')]);
        if (out.destroyed) throw new Error('The download stopped.');
      };
      for (const name of sectors) await put(ZipPassThrough, name, new Uint8Array());
      for (const [name, body] of notes) await put(ZipDeflate, name, strToU8(body));
      // Notes point at them as pictures/<name>, and Obsidian finds them there too.
      for (const { name, file } of shown) {
        let data;
        try {
          data = await fs.promises.readFile(file);
        } catch {
          continue; // removed meanwhile
        }
        await put(ZipPassThrough, `pictures/${name}`, data);
      }
      zip.end();
      if (failed) throw failed;
    },

    /** Adds the notes of a zip. Nothing that is there changes: a note with a name that is taken gets a number. */
    async add(galaxyId, userId, data, name) {
      const { notes, others, tooLarge, pictures: files } = readVault(data, name);
      const kept = await keepPictures(galaxyId, userId, notes, files);
      // Pointing at its pictures makes a note longer. One that no longer fits in a star stays out, as a longer one did.
      for (const note of notes) if (note.body.length > MAX_TEXT) tooLarge.push(`${note.title}.md`);
      docs.settle(galaxyId);
      const { pathOf } = index.resolverFor(galaxyId);
      const known = new Map(starsOf.all(galaxyId).map((star) => [keyOf(pathOf(star.sectorId), star.title), star.body]));
      const additions = [];
      let same = 0;
      let renamed = 0;
      for (const note of notes.filter(({ body }) => body.length <= MAX_TEXT)) {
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
      return { added: additions.length, same, renamed, others: others + kept.unused, tooLarge: [...tooLarge, ...kept.broken].slice(0, 20), pictures: kept.count };
    },
  };
}
