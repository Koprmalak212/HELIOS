import express, { Router } from 'express';
import { needs } from '../access.js';
import { galaxyVault } from '../vault.js';
import { check, HttpError, text } from '../validate.js';

/** Taking a galaxy along as .md files, and bringing notes in. */
export function vaultRoutes(context) {
  const router = Router({ mergeParams: true });
  const vault = galaxyVault(context);

  // Sent while it is made, so that the pictures of a large galaxy are not all in memory at once.
  router.get('/export', async (req, res) => {
    const name = req.galaxy.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-');
    res.attachment(`${name}.zip`).type('application/zip');
    try {
      await vault.write(req.galaxy.id, res);
      res.end();
    } catch (error) {
      // Half a zip is no zip: the download fails instead of looking complete.
      res.destroy(error);
    }
  });

  // The zip itself is the body. Only who may add notes can make the server read it.
  router.post('/import', needs('editor'), express.raw({ type: 'application/zip', limit: '100mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Choose a zip file with .md files.');
    const { name } = check(req.query, { name: text({ max: 300 }) });
    res.json(await vault.add(req.galaxy.id, req.user.id, req.body, name ?? ''));
  });

  return router;
}
