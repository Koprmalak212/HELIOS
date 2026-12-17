import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import { MAX_BACKUP } from '../backup-file.js';
import { readBackup } from '../backup-reader.js';
import { HttpError } from '../validate.js';

/** A new galaxy from the file of a backup, of this server or another. */
export function backupFileRoutes({ access, copies, pictures, maxStars, maxBackup = MAX_BACKUP, now }) {
  const router = Router();

  /** Writes the body of a request to a file. It can be a gigabyte, so it is never in memory as a whole. */
  async function receive(req, res, file) {
    const tooLarge = () => {
      // The rest is never read, so this connection cannot carry another request.
      res.set('Connection', 'close');
      return new HttpError(413, `A backup file can be at most ${Math.round(maxBackup / 1024 / 1024).toLocaleString('en')} MB.`);
    };
    if (Number(req.get('content-length')) > maxBackup) throw tooLarge();
    const handle = await fs.promises.open(file, 'wx', 0o600);
    let bytes = 0;
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length;
        if (bytes > maxBackup) throw tooLarge();
        await handle.appendFile(chunk);
      }
    } finally {
      await handle.close();
    }
    if (!bytes) throw new HttpError(400, 'Choose the file of a backup.');
  }

  router.post('/galaxies/from-file', async (req, res) => {
    const file = path.join(os.tmpdir(), `helios-backup-${crypto.randomBytes(8).toString('hex')}.zip`);
    let leftOut = [];
    try {
      const galaxyId = await copies.make(req.user.id, async () => {
        await receive(req, res, file);
        const { close: release, ...source } = readBackup(file, { userId: req.user.id, pictures, now, maxStars });
        leftOut = source.leftOut;
        return { name: source.name, source: { ...source, release } };
      });
      res.status(201).json({ galaxy: access.galaxyFor(galaxyId, req.user.id), leftOut: leftOut.slice(0, 20), leftOutCount: leftOut.length });
    } catch (error) {
      // Whoever sent it went away: there is nobody to answer, and nothing went wrong here.
      if (!(error instanceof HttpError) && req.destroyed && !req.complete) return;
      throw error;
    } finally {
      await fs.promises.rm(file, { force: true });
    }
  });

  return router;
}
