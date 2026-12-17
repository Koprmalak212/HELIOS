import { Router } from 'express';
import { needs } from '../access.js';
import { compare, matching, pathsOf } from '../backup-compare.js';
import { FILE_VERSION, writeBackup } from '../backup-file.js';
import { check, HttpError, id, oneOf, optional, text } from '../validate.js';

const name = text({ max: 80 });
const galaxyName = text({ max: 80, required: 'Give the galaxy a name.' });
/** Differences in one answer. The numbers count all of them. */
const MOST_STARS = 1000;
const KINDS = ['changed', 'renamed', 'moved', 'deleted', 'added'];

/** Backups of a whole galaxy: for those who may change it. Removing one, and putting everything back, is for owners. */
export function backupRoutes({ db, access, backups, putBack, copies, pictures, live, now }) {
  const router = Router({ mergeParams: true });
  const personOf = db.prepare('SELECT display_name FROM users WHERE id = ?').pluck();
  /** Somebody's number, or already a name: as in a galaxy that was made from a backup. Null when they have no account any more. */
  const writer = (one) => (typeof one === 'string' ? one : personOf.get(one) ?? null);
  const bodyOf = db.prepare('SELECT body FROM stars WHERE id = ?').pluck();
  router.use('/backups', needs('editor'));
  const only = (req) => check(req.params, { backup: id }).backup;
  const told = (req) => live.tell(req.galaxy.id, { type: 'backups' });

  router.get('/backups', (req, res) => {
    res.json({ backups: backups.list(req.galaxy.id), bytes: backups.size(req.galaxy.id) });
  });

  router.post('/backups', async (req, res) => {
    const input = check(req.body, { name });
    const made = await backups.make(req.galaxy.id, { kind: 'manual', name: input.name, userId: req.user.id });
    told(req);
    res.status(201).json({ backup: backups.list(req.galaxy.id).find((one) => one.id === made.id) });
  });

  /** Runs work(then, now, backup), with a backup and the galaxy as it is. */
  async function withBoth(req, work) {
    const backupId = only(req);
    backups.find(req.galaxy.id, backupId);
    const now = await backups.present(req.galaxy.id);
    try {
      const { contents, ...backup } = backups.find(req.galaxy.id, backupId);
      return work(backups.open(req.galaxy.id, contents), now, backup);
    } finally {
      now.release();
    }
  }

  /** What differs between a backup and now. With ?kind=, only the stars that differ in that way. */
  router.get('/backups/:backup', async (req, res) => {
    const { kind } = check(req.query, { kind: optional(oneOf(KINDS, 'Choose what to show.')) });
    res.json(await withBoth(req, (then, now, backup) => {
      const { stars, ...rest } = compare(then, now);
      const place = (star) => star.path.join('\n');
      stars.sort((a, b) => place(a).localeCompare(place(b), 'en') || a.title.localeCompare(b.title, 'en'));
      const counts = Object.fromEntries(KINDS.map((kind) => [kind, stars.filter((star) => star.kinds.includes(kind)).length]));
      const shown = kind ? stars.filter((star) => star.kinds.includes(kind)) : stars;
      return { backup, counts, total: stars.length, stars: shown.slice(0, MOST_STARS), ...rest };
    }));
  });

  /** One star as it was, next to how it is. */
  router.get('/backups/:backup/stars/:star', async (req, res) => {
    const { star: starId } = check(req.params, { star: id });
    res.json(await withBoth(req, (then, now, backup) => {
      const star = then.star(starId);
      if (!star) throw new HttpError(404, 'This star is not in this backup.');
      const here = { sectors: now.top.sectors, stars: [...now.stars()] };
      const nowId = matching({ sectors: then.top.sectors, stars: [...then.stars()] }, here).stars.get(starId);
      const its = here.stars.find((one) => one.id === nowId);
      return {
        backup,
        star: {
          id: star.id, title: star.title, path: pathsOf(then.top.sectors).get(star.sector), updatedAt: star.updatedAt,
          updatedBy: personOf.get(star.updatedBy) ?? null, text: then.text(star.text),
        },
        now: its ? { id: its.id, title: its.title, path: pathsOf(here.sectors).get(its.sector), text: bodyOf.get(its.id) } : null,
      };
    }));
  });

  /** Puts back one star, a sector with what was in it, or everything. Which one is always said, so nothing is by accident. */
  router.post('/backups/:backup/restore', async (req, res) => {
    const { star, sector, everything } = check(req.body, {
      star: optional(id), sector: optional(id), everything: optional(oneOf([true], 'Say what to put back.')),
    });
    if ([star, sector, everything].filter(Boolean).length !== 1) throw new HttpError(400, 'Say what to put back: a star, a sector, or everything.');
    if (everything) needs('owner')(req, res, () => {});
    const done = await putBack(req.galaxy.id, req.user.id, only(req), { star, sector });
    told(req);
    res.json(done);
  });

  /** Opens a backup next to the galaxy it was made of, for whoever asks. */
  router.post('/backups/:backup/galaxy', async (req, res) => {
    if (req.token) throw new HttpError(403, 'A token for scripts cannot make a galaxy.');
    const { name: called } = check(req.body, { name: galaxyName });
    const galaxyId = await copies.make(req.user.id, () => {
      const held = backups.hold(req.galaxy.id, backups.find(req.galaxy.id, only(req)).contents);
      return {
        name: called,
        source: {
          ...held,
          // Only the maker is in the new galaxy as a person; the others are names.
          people: (one) => (one === req.user.id ? { id: one } : writer(one) && { name: writer(one) }),
          addPictures: (to) => pictures.copy(req.galaxy.id, to, req.user.id, held.top.pictures),
        },
      };
    });
    res.status(201).json({ galaxy: access.galaxyFor(galaxyId, req.user.id) });
  });

  /** Sends a backup as a file, while it is made. */
  async function send(req, res, opened, madeAt) {
    const called = req.galaxy.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-');
    res.attachment(`${called} backup ${madeAt.slice(0, 10)}.zip`).type('application/zip');
    try {
      await writeBackup(opened, res, { madeAt, person: writer, pictures: new Map(pictures.all(req.galaxy.id).map(({ name: picture, file }) => [picture, file])) });
      res.end();
    } catch (error) {
      if (!res.destroyed) console.warn(`A backup of galaxy ${req.galaxy.id} was not sent: ${error.message}`);
      // Half a zip is no zip: the download fails instead of looking complete.
      res.destroy(error);
    } finally {
      opened.release();
    }
  }

  /** The galaxy as it is, for who keeps a backup elsewhere. With the ETag of the last one it answers 304 when nothing changed. */
  router.get('/backups/now/file', async (req, res) => {
    const opened = await backups.present(req.galaxy.id);
    const tag = `"${FILE_VERSION}-${opened.hash}"`;
    res.set('ETag', tag);
    if (req.get('if-none-match')?.includes(tag)) {
      opened.release();
      return res.status(304).end();
    }
    await send(req, res, opened, now().toISOString());
  });

  router.get('/backups/:backup/file', async (req, res) => {
    const { contents, seenAt } = backups.find(req.galaxy.id, only(req));
    await send(req, res, backups.hold(req.galaxy.id, contents), seenAt);
  });

  router.delete('/backups/:backup', needs('owner'), async (req, res) => {
    await backups.remove(req.galaxy.id, only(req));
    told(req);
    res.status(204).end();
  });

  return router;
}
