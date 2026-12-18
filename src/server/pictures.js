import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { FILE_KINDS, FILE_MB, KIND_TYPES, kindOfName, PICTURE_KINDS, PICTURE_MB, STORED_NAME } from '../shared/picture-files.js';
import { HttpError } from './validate.js';

// Pictures and other files in notes. Each picture is made again by sharp, so that nothing the camera or a program wrote
// in the file (a place, a name, a serial number) stays in it, and nothing but pixels gets through. The other files, PDF,
// audio and Office documents, are kept as they are, after their first bytes showed what they are; what a program wrote
// in them stays. A file is kept in the data folder as pictures/<galaxy id>/<16 hex of its hash>.<kind>: a name that
// works on every system. Pictures and files share one table, one quota and one cleanup.

export const MAX_PICTURE = PICTURE_MB * 1024 * 1024;
export const MAX_FILE = FILE_MB * 1024 * 1024;
export const MAX_PIXELS = 40_000_000;
export const GALAXY_PICTURES = 500 * 1024 * 1024;
/** A picture nobody uses is removed after this long, so that one being written about is not. */
export const UNUSED_HOURS = 24;
export const NOT_A_PICTURE = 'This is not a PNG, JPEG, GIF or WebP picture, or it is damaged.';
export const NOT_A_FILE = 'This is not a PNG, JPEG, GIF or WebP picture, or a PDF, Word, Excel, PowerPoint, MP3, M4A, Ogg or WAV file, or it is damaged.';

const FULL = `The pictures of a galaxy can take at most ${GALAXY_PICTURES / 1024 / 1024} MB. Remove pictures that are no longer used, or start another galaxy. Pictures in its backups count too.`;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** What a file really is, from its first bytes. What it calls itself does not count. */
export function kindOf(bytes) {
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length > 6 && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'gif';
  if (bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// What MP4 audio calls itself after "ftyp". A video comes in as such too, and then only its sound is played.
const MP4_BRANDS = new Set(['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'iso2', 'dash']);

/** Of a zip: a Word, Excel or PowerPoint document when it holds what those always hold. A plain zip is not taken. */
function officeKind(bytes) {
  const names = new Set();
  try {
    // Only the list of what is in it is read; nothing is unpacked.
    unzipSync(bytes, { filter: ({ name }) => { names.add(name); return false; } });
  } catch {
    return null;
  }
  if (!names.has('[Content_Types].xml')) return null;
  if (names.has('word/document.xml')) return 'docx';
  if (names.has('xl/workbook.xml')) return 'xlsx';
  if (names.has('ppt/presentation.xml')) return 'pptx';
  return null;
}

/**
 * What a file that is not a picture really is, from its first bytes, or null. Only these kinds: a page (HTML) or a drawing
 * that can hold a script (SVG) is never one of them, whatever it is called.
 */
export function fileKindOf(bytes) {
  const at = (from, to) => bytes.toString('latin1', from, to);
  if (bytes.length > 8 && at(0, 5) === '%PDF-') return 'pdf';
  if (bytes.length > 4 && at(0, 4) === 'OggS') return 'ogg';
  if (bytes.length > 12 && at(0, 4) === 'RIFF' && at(8, 12) === 'WAVE') return 'wav';
  if (bytes.length > 12 && at(4, 8) === 'ftyp' && MP4_BRANDS.has(at(8, 12))) return 'm4a';
  // MP3: a tag first, or straight away a frame of MPEG audio layer III.
  if (bytes.length > 10 && (at(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2))) return 'mp3';
  if (bytes.length > 30 && bytes.readUInt32LE(0) === 0x04034b50) return officeKind(bytes);
  return null;
}

/** The same picture, written anew without any metadata. Moving pictures keep moving. */
async function remake(bytes, kind) {
  const isAnimated = kind === 'gif' || kind === 'webp';
  let meta;
  try {
    meta = await sharp(bytes, { animated: isAnimated }).metadata();
  } catch {
    throw new HttpError(400, NOT_A_PICTURE);
  }
  const pages = meta.pages ?? 1;
  const height = meta.pageHeight ?? meta.height;
  if (!meta.width || !height || meta.width * height * pages > MAX_PIXELS) {
    throw new HttpError(400, `This picture has too many pixels. At most ${MAX_PIXELS / 1e6} million, all frames together.`);
  }
  try {
    let image = sharp(bytes, { animated: isAnimated, limitInputPixels: MAX_PIXELS, failOn: 'error' });
    // A photo is turned the way the camera held it, before the note of how to turn it goes.
    if (kind === 'jpg') image = image.rotate().jpeg({ quality: 88, mozjpeg: true });
    else if (kind === 'png') image = image.png();
    else if (kind === 'gif') image = image.gif();
    else image = image.webp({ quality: 88 });
    const { data, info } = await image.toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.pageHeight ?? info.height };
  } catch {
    throw new HttpError(400, NOT_A_PICTURE);
  }
}

/** Texts read at a time when looking for pictures that are not used any more. */
const TEXT_PAGE = 200;

export function galaxyPictures({ db, dir, now }) {
  const find = db.prepare('SELECT name, type FROM pictures WHERE galaxy_id = ? AND name = ?');
  const known = db.prepare('SELECT name, width, height FROM pictures WHERE galaxy_id = ? AND (name = ? OR source_hash = ?)');
  const used = db.prepare('SELECT coalesce(sum(bytes), 0) FROM pictures WHERE galaxy_id = ?').pluck();
  const insert = db.prepare(`INSERT INTO pictures (galaxy_id, name, hash, source_hash, type, bytes, width, height, added_by, added_at)
    VALUES (@galaxyId, @name, @hash, @sourceHash, @type, @bytes, @width, @height, @userId, @at) ON CONFLICT DO NOTHING`);
  const namesOf = db.prepare('SELECT name FROM pictures WHERE galaxy_id = ?').pluck();
  // A backup can need a picture that no star uses any more.
  const IN_NO_BACKUP = 'NOT EXISTS (SELECT 1 FROM backup_pictures b WHERE b.galaxy_id = pictures.galaxy_id AND b.name = pictures.name)';
  const old = db.prepare(`SELECT galaxy_id AS galaxyId, name FROM pictures WHERE added_at < ? AND ${IN_NO_BACKUP} ORDER BY galaxy_id`);
  // Not when it was added again meanwhile: the text that uses it may not be saved yet.
  const remove = db.prepare(`DELETE FROM pictures WHERE galaxy_id = ? AND name = ? AND added_at < ? AND ${IN_NO_BACKUP}`);
  const addedAgain = db.prepare('UPDATE pictures SET added_at = ? WHERE galaxy_id = ? AND name = ?');
  const galaxies = db.prepare('SELECT id FROM galaxies').pluck();
  // Everything a picture can be used in: the text of a star, its history, and both of those in Wreckage. Read a
  // page at a time, and only the texts that have a picture at all: SQLite looks for that without handing them over.
  const page = (sql, body) => db.prepare(`${sql} AND instr(${body}, 'pictures/') > 0 ORDER BY at LIMIT ${TEXT_PAGE}`);
  const texts = [
    page('SELECT rowid AS at, body FROM stars WHERE galaxy_id = ? AND rowid > ?', 'body'),
    page('SELECT v.rowid AS at, v.body AS body FROM star_versions v JOIN stars s ON s.id = v.star_id WHERE s.galaxy_id = ? AND v.rowid > ?', 'v.body'),
    page('SELECT w.rowid AS at, w.body AS body FROM wreck_stars w JOIN wrecks k ON k.id = w.wreck_id WHERE k.galaxy_id = ? AND w.rowid > ?', 'w.body'),
    page('SELECT w.rowid AS at, w.body AS body FROM wreck_versions w JOIN wrecks k ON k.id = w.wreck_id WHERE k.galaxy_id = ? AND w.rowid > ?', 'w.body'),
  ];
  const inAStar = db.prepare("SELECT 1 FROM stars WHERE galaxy_id = ? AND instr(body, 'pictures/' || ?) > 0 LIMIT 1").pluck();
  const fileOf = (galaxyId, name) => path.join(dir, String(galaxyId), name);
  // Pictures found in use, with when: they are looked for again a day later, not every hour.
  const inUse = new Map();
  const keyOf = (galaxyId, name) => `${galaxyId}/${name}`;
  let cleaning = null;

  /** The names among `names` that no text of the galaxy uses. Lets other work go on between pages. */
  async function unused(galaxyId, names) {
    const left = new Set(names);
    for (const statement of texts) {
      for (let after = 0; ;) {
        const rows = statement.all(galaxyId, after);
        for (const { body } of rows) {
          for (const name of left) if (body.includes(name)) left.delete(name);
          if (!left.size) return left;
        }
        if (rows.length < TEXT_PAGE) break;
        after = rows.at(-1).at;
        await new Promise((resolve) => { setImmediate(resolve); });
      }
    }
    return left;
  }

  async function clean() {
    const time = now().getTime();
    const cutoff = new Date(time - UNUSED_HOURS * 3_600_000).toISOString();
    for (const [key, seen] of inUse) if (seen <= time - UNUSED_HOURS * 3_600_000) inUse.delete(key);
    const due = old.all(cutoff).filter((row) => !inUse.has(keyOf(row.galaxyId, row.name)));
    let count = 0;
    for (const [galaxyId, rows] of Map.groupBy(due, (row) => row.galaxyId)) {
      const names = rows.map((row) => row.name);
      const left = await unused(galaxyId, names);
      for (const name of names) if (!left.has(name)) inUse.set(keyOf(galaxyId, name), time);
      for (const name of left) {
        // A star may have taken it while the others were read.
        if (inAStar.get(galaxyId, name)) continue;
        if (!remove.run(galaxyId, name, cutoff).changes) continue;
        fs.rmSync(fileOf(galaxyId, name), { force: true });
        count += 1;
      }
    }
    const kept = new Set(galaxies.all().map(String));
    if (fs.existsSync(dir)) {
      for (const entry of fs.readdirSync(dir)) if (/^\d+$/.test(entry) && !kept.has(entry)) fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
    }
    return count;
  }

  function write({ galaxyId, userId, name, hash, sourceHash, kind, data, width, height }) {
    const file = fileOf(galaxyId, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Written under another name first, so that a half-written file never has the real one.
    const part = `${file}.${crypto.randomBytes(4).toString('hex')}.part`;
    fs.writeFileSync(part, data);
    fs.renameSync(part, file);
    insert.run({ galaxyId, name, hash, sourceHash, type: KIND_TYPES[kind], bytes: data.length, width, height, userId, at: now().toISOString() });
  }

  const ofNames = db.prepare('SELECT * FROM pictures WHERE galaxy_id = ? AND name IN (SELECT value FROM json_each(?))');

  return {
    /** Gives another galaxy these pictures too. The files are shared where the disk can: they never change. */
    async copy(fromId, toId, userId, names) {
      fs.mkdirSync(path.dirname(fileOf(toId, 'x')), { recursive: true });
      for (const { hash, source_hash: sourceHash, name, type, bytes, width, height } of ofNames.all(fromId, JSON.stringify(names))) {
        try {
          await fs.promises.link(fileOf(fromId, name), fileOf(toId, name)).catch(() => fs.promises.copyFile(fileOf(fromId, name), fileOf(toId, name)));
        } catch {
          continue; // The file is gone, as after somebody tidied the folder by hand.
        }
        insert.run({ galaxyId: toId, name, hash, sourceHash, type, bytes, width, height, userId, at: now().toISOString() });
      }
    },

    /** Removes the files of a galaxy that is gone. The cleaning would do it too, within the hour. */
    dropAll: (galaxyId) => fs.rmSync(path.join(dir, String(galaxyId)), { recursive: true, force: true }),

    /**
     * Keeps a picture or another file. The same one again gives the name it has already, and counts as added now: it is
     * about to be used, so the cleanup leaves it for another day. Gives { name, width, height, kind, bytes }.
     */
    async add(galaxyId, userId, bytes) {
      const again = (picture) => {
        addedAgain.run(now().toISOString(), galaxyId, picture.name);
        return { ...picture, kind: kindOfName(picture.name) };
      };
      const kind = kindOf(bytes);
      if (!kind) {
        const fileKind = fileKindOf(bytes);
        if (!fileKind) throw new HttpError(400, NOT_A_FILE);
        if (bytes.length > MAX_FILE) throw new HttpError(413, `A file can be at most ${FILE_MB} MB.`);
        const hash = sha256(bytes);
        const name = `${hash.slice(0, 16)}.${fileKind}`;
        const same = known.get(galaxyId, name, hash);
        if (same) return again(same);
        if (used.get(galaxyId) + bytes.length > GALAXY_PICTURES) throw new HttpError(400, FULL);
        write({ galaxyId, userId, name, hash, sourceHash: hash, kind: fileKind, data: bytes, width: 0, height: 0 });
        return { name, width: 0, height: 0, kind: fileKind };
      }
      if (bytes.length > MAX_PICTURE) throw new HttpError(413, `A picture can be at most ${PICTURE_MB} MB.`);
      const sourceHash = sha256(bytes);
      // A picture that HELIOS made already comes back unchanged, for example from an export.
      const before = known.get(galaxyId, `${sourceHash.slice(0, 16)}.${kind}`, sourceHash);
      if (before) return again(before);
      const { data, width, height } = await remake(bytes, kind);
      const hash = sha256(data);
      const name = `${hash.slice(0, 16)}.${kind}`;
      const same = known.get(galaxyId, name, hash);
      if (same) return again(same);
      if (used.get(galaxyId) + data.length > GALAXY_PICTURES) {
        throw new HttpError(400, FULL);
      }
      write({ galaxyId, userId, name, hash, sourceHash, kind, data, width, height });
      return { name, width, height, kind };
    },

    /**
     * Puts a picture or file from a backup back under the name it has in the texts. It is checked like any other: the
     * file can come from anybody, whatever the name says. A picture is made again.
     */
    async restore(galaxyId, userId, name, bytes) {
      const kind = kindOfName(name);
      if (kind in FILE_KINDS) {
        if (fileKindOf(bytes) !== kind || bytes.length > MAX_FILE) throw new HttpError(400, NOT_A_FILE);
        if (used.get(galaxyId) + bytes.length > GALAXY_PICTURES) throw new HttpError(400, FULL);
        const hash = sha256(bytes);
        write({ galaxyId, userId, name, hash, sourceHash: hash, kind, data: bytes, width: 0, height: 0 });
        return;
      }
      if (!(kind in PICTURE_KINDS) || kindOf(bytes) !== kind) throw new HttpError(400, NOT_A_PICTURE);
      const { data, width, height } = await remake(bytes, kind);
      if (used.get(galaxyId) + data.length > GALAXY_PICTURES) throw new HttpError(400, FULL);
      write({ galaxyId, userId, name, hash: sha256(data), sourceHash: sha256(bytes), kind, data, width, height });
    },

    /** The file, type and kind of a picture or file, or null. */
    find(galaxyId, name) {
      const found = STORED_NAME.test(name) && find.get(galaxyId, name);
      return found ? { file: fileOf(galaxyId, name), type: found.type, kind: kindOfName(name) } : null;
    },

    /** Every picture of a galaxy, for an export. */
    all(galaxyId) {
      return namesOf.all(galaxyId).map((name) => ({ name, file: fileOf(galaxyId, name) })).filter(({ file }) => fs.existsSync(file));
    },

    /**
     * Removes pictures that no text uses, not in history, in Wreckage or in a backup either, once they are a day old,
     * and the folders of galaxies that are gone. A picture found in use is looked for again a day later. Resolves
     * to how many pictures went; a second call while one runs gets the same answer.
     */
    clean() {
      cleaning ??= clean().finally(() => { cleaning = null; });
      return cleaning;
    },
  };
}
