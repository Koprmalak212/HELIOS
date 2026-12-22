import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import { galaxyAccess } from './access.js';
import { galaxyBackups } from './backups.js';
import { DIST, PICTURES_DIR, SERVER_BACKUPS_DIR } from './config.js';
import { manifest, shellFiles, workerSource } from './offline.js';
import { diagramFrame } from './diagrams.js';
import { deletedGalaxies } from './deleted-galaxies.js';
import { starDocs } from './docs.js';
import { liveGalaxies } from './live.js';
import { noteIndex } from './note-index.js';
import { SESSION_DAYS } from './accounts.js';
import { accountRoutes, resetRoutes } from './routes/account.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes, requireUser, settingsRoutes } from './routes/auth.js';
import { backupRoutes } from './routes/backups.js';
import { backupFileRoutes } from './routes/backup-files.js';
import { commentRoutes, inboxRoutes } from './routes/comments.js';
import { exploreRoutes } from './routes/explore.js';
import { pushRoutes } from './routes/push.js';
import { replaceRoutes } from './routes/replace.js';
import { clusterRoutes } from './routes/clusters.js';
import { galaxyRoutes } from './routes/galaxies.js';
import { pictureRoutes } from './routes/pictures.js';
import { profilePictureRoutes } from './routes/profile-pictures.js';
import { constellationRoutes, mapViewRoutes } from './routes/map-views.js';
import { dailyRoutes, templateRoutes } from './routes/daily.js';
import { pluginFrame } from './plugins.js';
import { pluginRoutes } from './routes/plugins.js';
import { propertyRoutes } from './routes/properties.js';
import { linkHealthRoutes } from './routes/link-health.js';
import { mentionRoutes } from './routes/mentions.js';
import { copyRoutes } from './routes/copies.js';
import { pinRoutes } from './routes/pins.js';
import { publicLinkRoutes, publicPages } from './routes/public-links.js';
import { starRoutes } from './routes/stars.js';
import { styleRoutes } from './routes/styles.js';
import { taskRoutes } from './routes/tasks.js';
import { tokenGate, tokenRoutes } from './routes/tokens.js';
import { webhookRoutes } from './routes/webhooks.js';
import { galaxyWebhooks } from './webhooks.js';
import { pushNotifications } from './push.js';
import { sayTo } from './speech.js';
import { vaultRoutes } from './routes/vault.js';
import { versionRoutes } from './routes/versions.js';
import { visitRoutes } from './routes/visits.js';
import { wreckageRoutes } from './routes/wreckage.js';
import { SqliteStore } from './session-store.js';
import { starTree } from './tree.js';
import { galaxyTasks } from './galaxy-tasks.js';
import { taskReminders } from './reminders.js';
import { HttpError } from './validate.js';
import { galaxyWreckage } from './wreckage.js';
import { periodStars } from './period-stars.js';
import { galaxyPictures } from './pictures.js';
import { galaxyPutBack } from './put-back.js';
import { newGalaxies } from './new-galaxy.js';
import { profilePictures as peoplePictures } from './profile-pictures.js';
import { serverBackups as wholeBackups } from './server-backups.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // An invite link is a secret, so no other site may see the address of a page.
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
};

/** The editor adds its own style sheet, which the browser only accepts with the nonce. */
const contentPolicy = (nonce) => `default-src 'self'; img-src 'self' data:; style-src 'self' ${nonce ? `'nonce-${nonce}' ` : ''}https://fonts.googleapis.com; `
  + "font-src https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** How long after a start the backups of today are made, in milliseconds. */
const FIRST_BACKUPS = 60_000;

/** Whether a request comes from this site itself. Browsers always send the origin with a write and a WebSocket. */
function isSameOrigin({ headers: { origin, host } }) {
  return URL.canParse(origin) && new URL(origin).host === host;
}

/** SameSite treats every port on localhost as one site, so writes also need a matching origin. */
function sameOriginWrites(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || !req.headers.origin) return next();
  if (!isSameOrigin(req)) throw new HttpError(403, 'This request came from another site, so it was not carried out.');
  next();
}

/**
 * The page shell, with a new nonce every time. It is read again when the file changes, so that after a new build
 * the page asks for the new files, not for the ones the build removed.
 */
function pageShell(dist) {
  const file = path.join(dist, 'index.html');
  let read = { at: null, html: '' };
  const current = () => {
    const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null;
    if (at !== read.at) read = { at, html: at === null ? 'The front end is not built yet. Run: npm run build' : fs.readFileSync(file, 'utf8') };
    return read.html;
  };
  return (req, res) => {
    const html = current();
    const nonce = crypto.randomBytes(16).toString('base64');
    res.set('Content-Security-Policy', contentPolicy(nonce)).set('Cache-Control', 'no-cache').type('html').send(html.replaceAll('%NONCE%', nonce));
  };
}

/** The whole application. `server` still has to listen, and close() saves what is open. */
export function createHelios({
  db,
  secret,
  bcryptRounds = 12,
  loginLimit = 10,
  registerLimit = 20,
  publicLimit,
  maxStars,
  maxBackup,
  tokenLimit,
  webhooks: webhookOptions = {},
  push: pushOptions = {},
  pluginRequest,
  now = () => new Date(),
  sunDir,
  picturesDir = PICTURES_DIR,
  serverBackupsDir = SERVER_BACKUPS_DIR,
  dist = DIST,
  vite,
}) {
  const app = express();
  const server = http.createServer(app);
  // The file of a backup can be large, and a connection slow. Node allows five minutes for a whole request.
  server.requestTimeout = 60 * 60_000;
  const sessions = session({
    name: 'helios.sid',
    secret,
    store: new SqliteStore(db),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: SESSION_DAYS * 86_400_000 },
  });
  const access = galaxyAccess(db);
  const index = noteIndex(db);
  const docs = starDocs({ db, index, now });
  const live = liveGalaxies({ db, server, sessions, access, docs, isSameOrigin });
  const wreckage = galaxyWreckage({ db, now });
  const webhooks = galaxyWebhooks({ db, now, ...webhookOptions });
  const push = pushNotifications({ db, now, ...pushOptions });
  const tasks = galaxyTasks({ db });
  const treeChanged = (galaxyId) => {
    tasks.treeChanged(galaxyId);
    live.tell(galaxyId, { type: 'tree' });
  };
  const tree = starTree({
    db, index, docs, wreckage, now, maxStars, changed: treeChanged, removed: live.starsRemoved, noted: webhooks.note,
  });
  // Text that changed: typed, written by a script, or links that followed a rename.
  docs.events.on('saved', ({ starId, galaxyId, room, isChanged }) => {
    if (isChanged) webhooks.note(galaxyId, 'star.changed', [{ id: starId }], room.lastEditor);
  });
  const pictures = galaxyPictures({ db, dir: picturesDir, now });
  const profilePictures = peoplePictures({ db, dir: picturesDir });
  const serverBackups = wholeBackups({ db, dir: serverBackupsDir, picturesDir, now });
  const periods = periodStars({ db, docs, index, tree, now });
  const reminders = taskReminders({ db, access, tasks, now });
  const deleted = deletedGalaxies({ db, docs, live, webhooks, now });
  const backups = galaxyBackups({ db, docs, now });
  const putBack = galaxyPutBack({
    db, index, docs, live, wreckage, backups, now, maxStars, changed: treeChanged, removed: live.starsRemoved, noted: webhooks.note,
  });
  const copies = newGalaxies({
    db, docs, index, pictures, now, maxStars,
    discard(galaxyId) {
      deleted.giveUp(galaxyId);
      purgeDeleted();
    },
  });
  deleted.giveUpHalf();
  // What has been in Wreckage for 30 days goes for good, and so do deleted galaxies. Every hour, so a computer that
  // slept catches up. A purge that fails waits for the next hour; it does not stop the server.
  const purging = (what, purge) => () => {
    try {
      return purge();
    } catch (error) {
      console.warn(`${what} not purged: ${error.message}. It is tried again in an hour.`);
      return 0;
    }
  };
  const purgeWreckage = purging('Wreckage was', wreckage.purge);
  /** The same for what goes in turns. */
  const clearing = (what, clear) => () => clear().catch((error) => {
    if (!db.open) return 0; // A script, such as the seed, that is done already.
    console.warn(`${what} not removed: ${error.message}. It is tried again in an hour.`);
    return 0;
  });
  const purgeDeleted = clearing('Deleted galaxies were', async () => deleted.purge());
  // Pictures that nobody uses any more go too, after Wreckage: a picture in a wreck is still in use.
  const cleanPictures = clearing('Unused pictures were', pictures.clean);
  const tidy = () => {
    purgeWreckage();
    purgeDeleted().then(cleanPictures);
    profilePictures.clean();
    push.tidy();
  };
  tidy();
  const tidying = setInterval(() => {
    tidy();
    backups.daily();
  }, 60 * 60_000).unref();
  // Not right away: first the people who were waiting for the server.
  const firstBackups = setTimeout(backups.daily, FIRST_BACKUPS).unref();

  const context = { db, access, index, docs, live, tree, periods, tasks, reminders, wreckage, deleted, purgeDeleted, backups, putBack, copies, pictures, maxStars, maxBackup, profilePictures, serverBackups, webhooks, push, pluginRequest, bcryptRounds, loginLimit, registerLimit, now };

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set(SECURITY_HEADERS);
    if (!vite) res.set('Content-Security-Policy', contentPolicy());
    next();
  });

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(sameOriginWrites);
  // Scripts send a token instead of a cookie, and get no session.
  api.use(tokenGate({ db, now, tokenLimit }));
  api.use((req, res, next) => (req.token ? next() : sessions(req, res, next)));
  api.use(express.json({ limit: '100kb' }));
  api.use(authRoutes(context));
  api.use(resetRoutes(context));
  api.use(requireUser(db));
  api.use(settingsRoutes(context));
  api.use(accountRoutes(context));
  api.use(adminRoutes(context));
  api.use(profilePictureRoutes(context));
  api.use(tokenRoutes(context));
  api.use(inboxRoutes(context));
  api.use(pushRoutes(context));
  api.use(clusterRoutes(context));
  // Before the routes of one galaxy, which would take "from-file" for its number.
  api.use(backupFileRoutes(context));
  api.use(galaxyRoutes(context, [starRoutes(context), versionRoutes(context), exploreRoutes(context), replaceRoutes(context), vaultRoutes(context), wreckageRoutes(context), backupRoutes(context), pinRoutes(context), copyRoutes(context), pictureRoutes(context), commentRoutes(context), visitRoutes(context), publicLinkRoutes(context), mapViewRoutes(context), constellationRoutes(context), dailyRoutes(context), templateRoutes(context), taskRoutes(context), propertyRoutes(context), mentionRoutes(context), linkHealthRoutes(context), webhookRoutes(context), styleRoutes(context), pluginRoutes(context)]));
  api.use(() => { throw new HttpError(404, 'That could not be found.'); });

  app.use('/api', api);
  // Read-only links: plain pages for people without an account.
  app.use('/p', publicPages({ ...context, publicLimit }));
  // The frame that draws diagrams, with a content policy of its own.
  app.use('/diagram', diagramFrame());
  // The frame that plugins run in. The same holds for it, and it may not load anything at all.
  app.use('/plugin-frame', pluginFrame());
  // Today's photograph of the sun goes before the one that came with HELIOS.
  if (sunDir) app.use('/img', express.static(sunDir));
  app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify(manifest)));
  if (vite) app.use(vite);
  else {
    const shell = pageShell(dist);
    // Read again each time, so that a new build is a new version.
    app.get('/sw.js', (req, res) => res.type('text/javascript').set('Cache-Control', 'no-cache').send(workerSource(shellFiles(dist))));
    // Vite puts a hash of the content in these names.
    for (const folder of ['assets', 'extra']) app.use(`/${folder}`, express.static(path.join(dist, folder), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.get('/', shell);
    app.use(express.static(dist, { index: false }));
    // Views have their own addresses, so a reload or a bookmark has to load the page shell.
    app.get('/{*path}', (req, res, next) => (path.extname(req.path) ? next() : shell(req, res)));
  }
  app.use((req, res) => res.status(404).type('text').send('Not found'));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    // In the language of whoever asked.
    const say = sayTo(req);
    if (error instanceof HttpError) {
      const fields = error.fields && Object.fromEntries(Object.entries(error.fields).map(([name, message]) => [name, say(message)]));
      return res.status(error.status).json({ error: say(error.message), fields });
    }
    if (error.type === 'entity.too.large') {
      // The rest of the body is never read, so this connection cannot carry another request.
      return res.status(413).set('Connection', 'close').json({ error: say('That is too large.') });
    }
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: say('That request could not be read.') });
    }
    console.error(error);
    res.status(500).json({ error: say('Something went wrong on our side. Try again in a moment.') });
  });

  return {
    server,
    tree,
    docs,
    purgeWreckage,
    purgeDeleted,
    cleanPictures,
    push,
    makeBackups: backups.daily,
    close() {
      clearInterval(tidying);
      clearTimeout(firstBackups);
      webhooks.close();
      live.close();
    },
  };
}
