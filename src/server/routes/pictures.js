import express, { Router } from 'express';
import { AUDIO_KINDS, FILE_KINDS, PICTURE_MB, PICTURE_TYPES } from '../../shared/picture-files.js';
import { needs } from '../access.js';
import { MAX_FILE, MAX_PICTURE } from '../pictures.js';
import { check, HttpError, text } from '../validate.js';

/** Words for the picture in the note, from the name of its file: "Pasted image" for "Pasted image.png". */
export function altFor(fileName = '') {
  return fileName.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[[\]\\\n\r]/g, ' ').trim().slice(0, 100);
}

/** The name a file goes by in the note: the name it had, with what it is, as "Minutes May.pdf". */
export function labelFor(fileName, kind) {
  return fileName.replace(/^.*[\\/]/, '').replace(/[[\]\\\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || `File.${kind}`;
}

/**
 * How a picture or file is sent. Never run as a page, whatever it holds: its own type, no guessing (nosniff, for all of
 * HELIOS), and a sandbox. Pictures, PDF and sound are shown in the browser; Office documents, and anything asked for
 * with ?download=1, are saved instead. A PDF has no sandbox, so that the viewer of every browser opens it: the viewer
 * shows it as a document of its own, where nothing in the file reaches HELIOS, and it may load nothing else.
 */
export function fileHeaders({ type, kind }, { name, isDownload = false }) {
  const isSaved = isDownload || (kind in FILE_KINDS && kind !== 'pdf' && !AUDIO_KINDS.includes(kind));
  return {
    'Content-Type': type,
    'Content-Security-Policy': kind === 'pdf' ? "default-src 'none'; object-src 'none'; frame-ancestors 'none'" : "default-src 'none'; sandbox",
    // Without a name, the browser takes the one the link gives: the name the file had.
    'Content-Disposition': isSaved ? 'attachment' : `inline; filename="${name}"`,
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

/** Adding pictures and files, for editors, and showing them, to the crew. */
export function pictureRoutes({ pictures }) {
  const router = Router({ mergeParams: true });

  router.post('/pictures', needs('editor'), express.raw({ type: () => true, limit: MAX_FILE }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Choose a picture or a file.');
    // What the browser says it is only counts for the size: what it is, its first bytes say.
    if (PICTURE_TYPES.includes(req.get('content-type')) && req.body.length > MAX_PICTURE) throw new HttpError(413, `A picture can be at most ${PICTURE_MB} MB.`);
    const { name } = check(req.query, { name: text({ max: 300 }) });
    const added = await pictures.add(req.galaxy.id, req.user.id, req.body);
    const words = added.kind in FILE_KINDS ? labelFor(name ?? '', added.kind) : altFor(name ?? '');
    res.status(201).json({ ...added, markdown: `![${words}](pictures/${added.name})` });
  });

  router.get('/pictures/:name', (req, res, next) => {
    const found = pictures.find(req.galaxy.id, req.params.name);
    if (!found) throw new HttpError(404, 'This picture is not here.');
    res.sendFile(found.file, {
      // The name is checked already. Without this, a data folder inside a folder such as ~/.helios serves nothing.
      dotfiles: 'allow',
      cacheControl: false,
      headers: {
        ...fileHeaders(found, { name: req.params.name, isDownload: req.query.download === '1' }),
        // Asked again each time, because only the crew may see it.
        'Cache-Control': 'private, no-cache',
      },
    }, (error) => { if (error && !res.headersSent) next(new HttpError(404, 'This picture is not here.')); });
  });

  return router;
}
