import path from 'node:path';
import express from 'express';
import session from 'express-session';
import { ROOT } from './config.js';
import { authRoutes, requireUser, settingsRoutes } from './routes/auth.js';
import { entryRoutes } from './routes/entries.js';
import { eventRoutes } from './routes/events.js';
import { exportRoutes } from './routes/export.js';
import { importRoutes } from './routes/import.js';
import { insightRoutes } from './routes/insights.js';
import { noteRoutes } from './routes/notes.js';
import { SqliteStore } from './session-store.js';
import { HttpError } from './validate.js';

const PUBLIC = path.join(ROOT, 'public');
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; "
    + "font-src https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; "
    + "form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
};

/** SameSite treats every port on localhost as one site, so writes also need a matching origin. */
function sameOriginWrites(req, res, next) {
  const { origin, host } = req.headers;
  if (req.method === 'GET' || req.method === 'HEAD' || !origin) return next();
  if (!URL.canParse(origin) || new URL(origin).host !== host) {
    throw new HttpError(403, 'This request came from another site, so it was not carried out.');
  }
  next();
}

export function createApp({
  db,
  secret,
  bcryptRounds = 12,
  loginLimit = 10,
  registerLimit = 20,
  now = () => new Date(),
  allowPrivateFeeds = false,
  importTimeout = 10_000,
  sunDir,
}) {
  const app = express();
  const context = { db, bcryptRounds, loginLimit, registerLimit, now, allowPrivateFeeds, importTimeout };
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set(SECURITY_HEADERS);
    next();
  });

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(sameOriginWrites);
  api.use(session({
    name: 'helios.sid',
    secret,
    store: new SqliteStore(db),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 30 * 24 * 60 * 60 * 1000 },
  }));
  api.use(express.json({ limit: '100kb' }));
  api.use(authRoutes(context));
  api.use(requireUser(db));
  api.use(settingsRoutes(context));
  api.use(entryRoutes(context));
  api.use(eventRoutes(context));
  api.use(noteRoutes(context));
  api.use(importRoutes(context));
  api.use(insightRoutes(context));
  api.use(exportRoutes(context));
  api.use(() => { throw new HttpError(404, 'That could not be found.'); });

  app.use('/api', api);
  // Today's photograph of the sun goes before the one in public/img.
  if (sunDir) app.use('/img', express.static(sunDir));
  app.use(express.static(PUBLIC));
  // Views have their own addresses, so a reload or a bookmark has to load the page shell.
  app.get('/{*path}', (req, res, next) => {
    if (path.extname(req.path)) return next();
    res.sendFile(path.join(PUBLIC, 'index.html'));
  });
  app.use((req, res) => res.status(404).type('text').send('Not found'));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message, fields: error.fields });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'That is too large to save.' });
    }
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: 'That request could not be read.' });
    }
    console.error(error);
    res.status(500).json({ error: 'Something went wrong on our side. Try again in a moment.' });
  });

  return app;
}
