import express, { Router } from 'express';
import { PICTURE_TYPES } from '../../shared/picture-files.js';
import { NOT_A_PICTURE } from '../pictures.js';
import { MAX_PROFILE_PICTURE } from '../profile-pictures.js';
import { check, HttpError, id } from '../validate.js';
import { limiter, publicUser } from './auth.js';

/** Making one again is work, so nobody can keep the server busy with it. */
const MOST_IN_A_WHILE = 30;

/** Your own picture, and those of the people you share a galaxy or a cluster with. */
export function profilePictureRoutes({ live, profilePictures }) {
  const router = Router();
  const tooMany = limiter(MOST_IN_A_WHILE, 'You changed your picture many times. Wait 15 minutes, then try again.', { keyGenerator: (req) => `user ${req.user.id}` });

  router.put('/account/picture', tooMany, express.raw({ type: () => true, limit: MAX_PROFILE_PICTURE }), async (req, res) => {
    if (!PICTURE_TYPES.includes(req.get('content-type'))) throw new HttpError(400, NOT_A_PICTURE);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Choose a picture.');
    res.json({ user: publicUser(await profilePictures.set(req.user.id, req.body)) });
    live.profileChanged(req.user.id);
  });

  router.delete('/account/picture', async (req, res) => {
    res.json({ user: publicUser(await profilePictures.remove(req.user.id)) });
    live.profileChanged(req.user.id);
  });

  router.get('/people/:id/picture/:name/:version', (req, res, next) => {
    const gone = () => new HttpError(404, 'This picture is not here.');
    const file = profilePictures.find(check(req.params, { id }).id, req.params.name, req.params.version, req.user.id);
    if (!file) throw gone();
    res.sendFile(file, {
      // The name is checked already. Without this, a data folder inside a folder such as ~/.helios serves nothing.
      dotfiles: 'allow',
      cacheControl: false,
      headers: {
        'Content-Type': 'image/webp',
        // Shown as a picture, never run as a page.
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': 'inline; filename="profile.webp"',
        'Cross-Origin-Resource-Policy': 'same-origin',
        // Another picture has another address, and a page shows the same few faces all the time.
        'Cache-Control': 'private, max-age=86400, immutable',
      },
    }, (error) => { if (error && !res.headersSent) next(gone()); });
  });

  return router;
}
