import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { HttpError } from './validate.js';

// Pictures in notes. Each one is made again by sharp, so that nothing the camera or a program wrote in the file
// (a place, a name, a serial number) stays in it, and nothing but pixels gets through. The file is kept in the data
// folder as pictures/<galaxy id>/<16 hex of its hash>.<png|jpg|gif|webp>: a name that works on every system.

export const MAX_PICTURE = 5 * 1024 * 1024;
export const MAX_PIXELS = 40_000_000;
export const GALAXY_PICTURES = 500 * 1024 * 1024;
/** A picture nobody uses is removed after this long, so that one being written about is not. */
export const UNUSED_HOURS = 24;
export const PICTURE_NAME = /^[0-9a-f]{16}\.(?:png|jpg|gif|webp)$/;
export const PICTURE_FILE = /\.(png|jpe?g|gif|webp)$/i;
export const TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const NOT_A_PICTURE = 'This is not a PNG, JPEG, GIF or WebP picture, or it is damaged.';

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** What a file really is, from its first bytes. What it calls itself does not count. */
export function kindOf(bytes) {
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length > 6 && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'gif';
  if (bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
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

export function galaxyPictures({ db, dir, now }) {
  const find = db.prepare('SELECT name, type FROM pictures WHERE galaxy_id = ? AND name = ?');
  const known = db.prepare('SELECT name, width, height FROM pictures WHERE galaxy_id = ? AND (name = ? OR source_hash = ?)');
  const used = db.prepare('SELECT coalesce(sum(bytes), 0) FROM pictures WHERE galaxy_id = ?').pluck();
  const insert = db.prepare(`INSERT INTO pictures (galaxy_id, name, hash, source_hash, type, bytes, width, height, added_by, added_at)
    VALUES (@galaxyId, @name, @hash, @sourceHash, @type, @bytes, @width, @height, @userId, @at) ON CONFLICT DO NOTHING`);
  const namesOf = db.prepare('SELECT name FROM pictures WHERE galaxy_id = ?').pluck();
  const old = db.prepare('SELECT galaxy_id AS galaxyId, name FROM pictures WHERE added_at < ? ORDER BY galaxy_id');
  const remove = db.prepare('DELETE FROM pictures WHERE galaxy_id = ? AND name = ?');
  const galaxies = db.prepare('SELECT id FROM galaxies').pluck();
  // Everything a picture can be used in: the text of a star, its history, and both of those in Wreckage.
  const texts = [
    db.prepare('SELECT body FROM stars WHERE galaxy_id = ?').pluck(),
    db.prepare('SELECT v.body FROM star_versions v JOIN stars s ON s.id = v.star_id WHERE s.galaxy_id = ?').pluck(),
    db.prepare('SELECT w.body FROM wreck_stars w JOIN wrecks k ON k.id = w.wreck_id WHERE k.galaxy_id = ?').pluck(),
    db.prepare('SELECT w.body FROM wreck_versions w JOIN wrecks k ON k.id = w.wreck_id WHERE k.galaxy_id = ?').pluck(),
  ];
  const fileOf = (galaxyId, name) => path.join(dir, String(galaxyId), name);

  /** The names among `names` that no text of the galaxy uses. */
  function unused(galaxyId, names) {
    const left = new Set(names);
    for (const statement of texts) {
      for (const body of statement.iterate(galaxyId)) {
        for (const name of left) if (body.includes(name)) left.delete(name);
        if (!left.size) return left;
      }
    }
    return left;
  }

  return {
    /** Keeps a picture. The same picture again gives the name it has already. */
    async add(galaxyId, userId, bytes) {
      if (bytes.length > MAX_PICTURE) throw new HttpError(413, 'A picture can be at most 5 MB.');
      const kind = kindOf(bytes);
      if (!kind) throw new HttpError(400, NOT_A_PICTURE);
      const sourceHash = sha256(bytes);
      // A picture that HELIOS made already comes back unchanged, for example from an export.
      const before = known.get(galaxyId, `${sourceHash.slice(0, 16)}.${kind}`, sourceHash);
      if (before) return before;
      const { data, width, height } = await remake(bytes, kind);
      const hash = sha256(data);
      const name = `${hash.slice(0, 16)}.${kind}`;
      const same = known.get(galaxyId, name, hash);
      if (same) return same;
      if (used.get(galaxyId) + data.length > GALAXY_PICTURES) {
        throw new HttpError(400, `The pictures of a galaxy can take at most ${GALAXY_PICTURES / 1024 / 1024} MB. Remove pictures that are no longer used, or start another galaxy.`);
      }
      const file = fileOf(galaxyId, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Written under another name first, so that a half-written file never has the real one.
      const part = `${file}.${crypto.randomBytes(4).toString('hex')}.part`;
      fs.writeFileSync(part, data);
      fs.renameSync(part, file);
      insert.run({ galaxyId, name, hash, sourceHash, type: TYPES[kind], bytes: data.length, width, height, userId, at: now().toISOString() });
      return { name, width, height };
    },

    /** The file and type of a picture, or null. */
    find(galaxyId, name) {
      const found = PICTURE_NAME.test(name) && find.get(galaxyId, name);
      return found ? { file: fileOf(galaxyId, name), type: found.type } : null;
    },

    /** Every picture of a galaxy, for an export. */
    all(galaxyId) {
      return namesOf.all(galaxyId).map((name) => ({ name, file: fileOf(galaxyId, name) })).filter(({ file }) => fs.existsSync(file));
    },

    /**
     * Removes pictures that no text uses, not in history and not in Wreckage either, once they are a day old,
     * and the folders of galaxies that are gone. Returns how many pictures went.
     */
    clean() {
      const cutoff = new Date(now().getTime() - UNUSED_HOURS * 3_600_000).toISOString();
      const byGalaxy = Map.groupBy(old.all(cutoff), (row) => row.galaxyId);
      let count = 0;
      for (const [galaxyId, rows] of byGalaxy) {
        for (const name of unused(galaxyId, rows.map((row) => row.name))) {
          remove.run(galaxyId, name);
          fs.rmSync(fileOf(galaxyId, name), { force: true });
          count += 1;
        }
      }
      const kept = new Set(galaxies.all().map(String));
      if (fs.existsSync(dir)) {
        for (const entry of fs.readdirSync(dir)) if (/^\d+$/.test(entry) && !kept.has(entry)) fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
      }
      return count;
    },
  };
}
