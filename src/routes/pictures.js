import express, { Router } from 'express';
import { needs } from '../access.js';
import { MAX_PICTURE } from '../pictures.js';
import { check, HttpError, text } from '../validate.js';

/** Words for the picture in the note, from the name of its file: "Pasted image" for "Pasted image.png". */
export function altFor(fileName = '') {
  return fileName.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[[\]\\\n\r]/g, ' ').trim().slice(0, 100);
}

/** Adding pictures, for editors, and showing them, to the crew. */
export function pictureRoutes({ pictures }) {
  const router = Router({ mergeParams: true });
  const types = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

  router.post('/pictures', needs('editor'), express.raw({ type: () => true, limit: MAX_PICTURE }), async (req, res) => {
    if (!types.includes(req.get('content-type'))) throw new HttpError(400, 'This is not a PNG, JPEG, GIF or WebP picture, or it is damaged.');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Choose a picture.');
    const { name } = check(req.query, { name: text({ max: 300 }) });
    const added = await pictures.add(req.galaxy.id, req.user.id, req.body);
    res.status(201).json({ ...added, markdown: `![${altFor(name ?? '')}](pictures/${added.name})` });
  });

  router.get('/pictures/:name', (req, res, next) => {
    const found = pictures.find(req.galaxy.id, req.params.name);
    if (!found) throw new HttpError(404, 'This picture is not here.');
    res.sendFile(found.file, {
      // The name is checked already. Without this, a data folder inside a folder such as ~/.helios serves nothing.
      dotfiles: 'allow',
      cacheControl: false,
      headers: {
        'Content-Type': found.type,
        // Shown as a picture, never run as a page; asked again each time, because only the crew may see it.
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': `inline; filename="${req.params.name}"`,
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Cache-Control': 'private, no-cache',
      },
    }, (error) => { if (error && !res.headersSent) next(new HttpError(404, 'This picture is not here.')); });
  });

  return router;
}
