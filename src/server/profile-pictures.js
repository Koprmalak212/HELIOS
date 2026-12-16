import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { PROFILE_PICTURE_MB } from '../shared/picture-files.js';
import { kindOf, NOT_A_PICTURE } from './pictures.js';
import { HttpError } from './validate.js';

// The picture of a person. As with pictures in notes, each one is made again, so that nothing but pixels gets through.
// They are kept as WebP, also what was a GIF: a moving picture of HD size is ready in seconds then, not in half a
// minute, and less than half as large. The files are pictures/people/<user id>/<name>-<version>.webp in the data folder.

export const MAX_PROFILE_PICTURE = PROFILE_PICTURE_MB * 1024 * 1024;
/** All frames together: 72 of 1920 × 1080, or 162 of 1280 × 720. */
export const MAX_PROFILE_PIXELS = 150_000_000;
/** The most that is kept, lying or standing. A larger one is made smaller. */
const HD = { long: 1920, short: 1080 };
/** Square, for next to a name: at most 6rem wide on the page, so sharp on a dense screen too. */
const SMALL = 192;
/** What a picture is asked for as. The ones that stand still are only there for a picture that moves. */
const VERSION = /^(?:small|large)(?:-still)?$/;
const NAME = /^[0-9a-f]{16}(?:-moving)?$/;

/** The address of somebody's picture in a query, without its version, or NULL. `users` is what the table is called there. */
export const pictureOf = (users) => `'/api/people/' || ${users}.id || '/picture/' || ${users}.picture`;
export const pictureAddress = ({ id, picture }) => (picture ? `/api/people/${id}/picture/${picture}` : null);

/** The versions of a picture as files: { name, files: { small, large, 'small-still', 'large-still' } }. */
async function versionsOf(bytes) {
  const kind = kindOf(bytes);
  if (!kind) throw new HttpError(400, NOT_A_PICTURE);
  let meta;
  try {
    meta = await sharp(bytes, { animated: kind === 'gif' || kind === 'webp' }).metadata();
  } catch {
    throw new HttpError(400, NOT_A_PICTURE);
  }
  const { width, pages = 1 } = meta;
  const height = meta.pageHeight ?? meta.height;
  if (!width || !height || width * height * pages > MAX_PROFILE_PIXELS) {
    throw new HttpError(400, pages > 1
      ? `This picture is too long for its size: ${pages} frames of ${width} × ${height}. Make it shorter or smaller.`
      : `This picture has too many pixels. At most ${MAX_PROFILE_PIXELS / 1e6} million.`);
  }
  const isMoving = pages > 1;
  const make = (isStill, change) => {
    const image = sharp(bytes, { animated: isMoving && !isStill, limitInputPixels: MAX_PROFILE_PIXELS, failOn: 'error' });
    // A photo is turned the way the camera held it, before the note of how to turn it goes.
    return change(isMoving ? image : image.autoOrient()).webp({ quality: 85, effort: isMoving && !isStill ? 1 : 4 }).toBuffer();
  };
  const isTurned = !isMoving && meta.orientation >= 5;
  const isStanding = isTurned ? width > height : height > width;
  const large = (image) => image.resize({
    width: isStanding ? HD.short : HD.long, height: isStanding ? HD.long : HD.short, fit: 'inside', withoutEnlargement: true,
  });
  const small = (image) => image.resize({ width: SMALL, height: SMALL, fit: 'cover' });
  try {
    const files = { large: await make(false, large), small: await make(false, small) };
    if (isMoving) Object.assign(files, { 'large-still': await make(true, large), 'small-still': await make(true, small) });
    const hash = crypto.createHash('sha256').update(files.large).digest('hex').slice(0, 16);
    return { name: `${hash}${isMoving ? '-moving' : ''}`, files };
  } catch {
    throw new HttpError(400, NOT_A_PICTURE);
  }
}

export function profilePictures({ db, dir }) {
  const folder = path.join(dir, 'people');
  const set = db.prepare('UPDATE users SET picture = ? WHERE id = ? RETURNING *');
  const nameOf = db.prepare('SELECT picture FROM users WHERE id = ?').pluck();
  // People see each other in the galaxies and the clusters they are both in, and nowhere else.
  const areTogether = db.prepare(`SELECT 1 FROM reach a JOIN reach b ON b.galaxy_id = a.galaxy_id WHERE a.user_id = @userId AND b.user_id = @otherId
    UNION ALL SELECT 1 FROM cluster_members a JOIN cluster_members b ON b.cluster_id = a.cluster_id WHERE a.user_id = @userId AND b.user_id = @otherId
    LIMIT 1`).pluck();
  const folderOf = (userId) => path.join(folder, String(userId));
  const fileOf = (userId, name, version) => path.join(folderOf(userId), `${name}-${version}.webp`);
  // One at a time: a moving picture of HD size takes seconds, and more than a hundred MB of memory, to make.
  let last = Promise.resolve();
  const inTurn = (work) => {
    const done = last.then(work);
    last = done.catch(() => {});
    return done;
  };

  /** Removes the files of somebody, except those of the picture they have now. What is in use waits for the next time. */
  function tidy(userId) {
    const name = nameOf.get(userId);
    try {
      if (!name) return fs.rmSync(folderOf(userId), { recursive: true, force: true });
      for (const file of fs.readdirSync(folderOf(userId))) {
        if (!file.startsWith(`${name}-`)) fs.rmSync(path.join(folderOf(userId), file), { force: true });
      }
    } catch {
      // clean() looks again every hour.
    }
  }

  return {
    /** Gives somebody this picture, in place of the one they had. Resolves to their account. */
    set: (userId, bytes) => inTurn(async () => {
      if (bytes.length > MAX_PROFILE_PICTURE) throw new HttpError(413, `A profile picture can be at most ${PROFILE_PICTURE_MB} MB.`);
      const { name, files } = await versionsOf(bytes);
      fs.mkdirSync(folderOf(userId), { recursive: true });
      for (const [version, data] of Object.entries(files)) fs.writeFileSync(fileOf(userId, name, version), data);
      const user = set.get(name, userId);
      tidy(userId);
      // The account was deleted while the picture was made.
      if (!user) throw new HttpError(401, 'Your session has ended. Sign in to continue.');
      return user;
    }),

    /** Back to initials. In turn as well, so that a picture that is still being made does not come after it. */
    remove: (userId) => inTurn(() => {
      const user = set.get(null, userId);
      tidy(userId);
      return user;
    }),

    /** After the account is deleted. */
    forget: tidy,

    /** The file of somebody's picture for `viewerId`, or null when it is not there, or not theirs to see. */
    find(userId, name, version, viewerId) {
      if (!NAME.test(name) || !VERSION.test(version) || nameOf.get(userId) !== name) return null;
      if (userId !== viewerId && !areTogether.get({ userId: viewerId, otherId: userId })) return null;
      return fileOf(userId, name, name.endsWith('-moving') ? version : version.replace('-still', ''));
    },

    /** Removes what is left of pictures that nobody has any more. */
    clean() {
      if (!fs.existsSync(folder)) return;
      for (const entry of fs.readdirSync(folder)) if (/^\d+$/.test(entry)) tidy(Number(entry));
    },
  };
}
