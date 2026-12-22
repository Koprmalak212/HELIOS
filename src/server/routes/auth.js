import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { CREW_COLORS } from '../../shared/colors.js';
import { THEME_KEYS } from '../../shared/themes.js';
import { LANGUAGES } from '../../shared/i18n.js';
import { describeAgent, LOCKED } from '../accounts.js';
import { pictureAddress } from '../profile-pictures.js';
import { serverSettings } from '../server-settings.js';
import { CODE_MINUTES, CODE_TRIES, twoStep } from '../two-step.js';
import { isTimezone } from '../time.js';
import { check, email, HttpError, newPassword, number, oneOf, optional, password, text, timezone } from '../validate.js';

export const SIGNUPS_CLOSED = 'HELIOS takes no new accounts. Ask an admiral of HELIOS to add one for you.';
export const ONLY_INVITED = 'HELIOS only takes new accounts that come with an invite link. Ask somebody in a galaxy or a cluster to invite you.';

// Looser than `email`, because the demo account signs in as "admin".
// Email addresses and usernames are kept in lower case, so "Sam" signs in as sam.
const whoSignsIn = (value) => text({ max: 254, required: 'Enter your email address or username.' })(value).toLowerCase();
export const displayName = text({ max: 60, required: 'Enter the name you want to see here.' });

export function publicUser(user) {
  return {
    // For a device that keeps galaxies: whose they are.
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    color: user.color,
    picture: pictureAddress(user),
    theme: user.theme,
    lat: user.lat,
    lon: user.lon,
    timezone: user.timezone,
    // user, admin or superadmin: see ACCOUNT_TYPES in accounts.js.
    accountType: user.account_type,
    // 'en' or 'nl', or null for the language of the browser: see src/shared/i18n.js.
    language: user.language ?? null,
  };
}

/**
 * After the right password of an account with two-step sign-in: a fresh session that is not signed in, and only waits a
 * few minutes for the code. See two-step.js.
 */
export function askForCode(req, userId, now = new Date()) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.waiting = { userId, until: new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(), tries: 0 };
      // Nothing to keep for a month: the session that signing in makes next has a cookie of its own.
      req.session.cookie.maxAge = CODE_MINUTES * 60_000;
      req.session.save((saveError) => (saveError ? reject(saveError) : resolve()));
    });
  });
}

export const CODE_LATE = 'Sign in again: the code is asked for within 5 minutes of the password.';
const CODE_WRONG = 'That code does not work. Enter the one your app shows now, or a recovery code.';

/** Starts a fresh session id, so an id planted before login is useless afterwards. */
export function signIn(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = userId;
      // For the list of sessions in Settings.
      req.session.createdAt = new Date().toISOString();
      req.session.agent = describeAgent(req.headers['user-agent']);
      req.session.save((saveError) => (saveError ? reject(saveError) : resolve()));
    });
  });
}

export const limiter = (limit, message, options = {}) => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: message }),
  ...options,
});

export function authRoutes({ db, live, push, bcryptRounds, loginLimit, registerLimit }) {
  const router = Router();
  const settings = serverSettings(db);
  // An invite to a galaxy or a cluster that still works, for when only invited people may create an account.
  const isInvite = db.prepare(`SELECT 1 FROM invites WHERE token = @token AND expires_at > @now
    UNION ALL SELECT 1 FROM cluster_invites WHERE token = @token AND expires_at > @now`).pluck();
  const byEmail = db.prepare('SELECT * FROM users WHERE email = ?');
  const byId = db.prepare('SELECT * FROM users WHERE id = ?');
  const insert = db.prepare(`INSERT INTO users (email, password_hash, display_name, color, timezone, created_at)
    VALUES (@email, @hash, @displayName, @color, @timezone, @createdAt)`);
  // Compared against when the email is unknown, so both cases take equally long.
  const decoyHash = bcrypt.hashSync('no account uses this password', bcryptRounds);

  const tooManyLogins = limiter(loginLimit,
    'Too many failed attempts. Wait 15 minutes, then try again.', { skipSuccessfulRequests: true });
  const steps = twoStep(db);
  const tooManyCodes = limiter(loginLimit, 'Too many wrong codes. Wait 15 minutes, then try again.', { skipSuccessfulRequests: true });
  const tooManyAccounts = limiter(registerLimit,
    'Too many sign-ups from this connection. Wait 15 minutes, then try again.');

  /** Who can create an account: see server-settings.js. The sign-in page asks, before anybody is signed in. */
  router.get('/signups', (req, res) => {
    res.json({ signups: settings.signups() });
  });

  router.post('/register', tooManyAccounts, async (req, res) => {
    const signups = settings.signups();
    if (signups === 'closed') throw new HttpError(403, SIGNUPS_CLOSED);
    const invite = typeof req.body?.invite === 'string' ? req.body.invite.slice(0, 100) : '';
    if (signups === 'invited' && !(invite && isInvite.get({ token: invite, now: new Date().toISOString() }))) {
      throw new HttpError(403, ONLY_INVITED);
    }
    const input = check(req.body, { email, password: newPassword, displayName });
    const taken = () => new HttpError(409, 'There is already an account with this email. Sign in instead.',
      { email: 'There is already an account with this email.' });
    if (byEmail.get(input.email)) throw taken();

    const hash = await bcrypt.hash(input.password, bcryptRounds);
    const zone = req.body.timezone;
    let user;
    try {
      const { lastInsertRowid } = insert.run({
        email: input.email,
        hash,
        displayName: input.displayName,
        color: CREW_COLORS[crypto.randomInt(CREW_COLORS.length)],
        timezone: typeof zone === 'string' && zone.length <= 64 && isTimezone(zone) ? zone : 'UTC',
        createdAt: new Date().toISOString(),
      });
      user = byId.get(lastInsertRowid);
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') throw taken();
      throw error;
    }
    await signIn(req, user.id);
    res.status(201).json({ user: publicUser(user) });
  });

  router.post('/login', tooManyLogins, async (req, res) => {
    const input = check(req.body, { email: whoSignsIn, password });
    const user = byEmail.get(input.email);
    const matches = await bcrypt.compare(input.password, user?.password_hash ?? decoyHash);
    if (!user || !matches) throw new HttpError(401, 'That email and password do not match. Try again.');
    // Only after the password, so that nobody learns from this which accounts there are.
    if (user.locked_at) throw new HttpError(403, LOCKED);
    if (user.two_step_secret) {
      await askForCode(req, user.id);
      return res.json({ needsCode: true });
    }
    await signIn(req, user.id);
    res.json({ user: publicUser(user) });
  });

  // The second step: the code of the authenticator app, or a recovery code. Only in the session that gave the password.
  router.post('/login/code', tooManyCodes, async (req, res) => {
    const { code } = check(req.body, { code: text({ max: 40, required: 'Enter the code from your app.' }) });
    const { waiting } = req.session;
    const giveUp = (message, status = 401) => {
      delete req.session.waiting;
      return new HttpError(status, message);
    };
    if (!waiting || Date.parse(waiting.until) < Date.now()) throw giveUp(CODE_LATE);
    const user = byId.get(waiting.userId);
    if (!user || !user.two_step_secret) throw giveUp(CODE_LATE);
    if (user.locked_at) throw giveUp(LOCKED, 403);
    if (!steps.check(user.id, code, new Date())) {
      waiting.tries += 1;
      if (waiting.tries >= CODE_TRIES) throw giveUp('That was the wrong code too often. Sign in again.');
      throw new HttpError(400, CODE_WRONG, { code: CODE_WRONG });
    }
    await signIn(req, user.id);
    res.json({ user: publicUser(user) });
  });

  router.post('/logout', (req, res, next) => {
    const { sessionID } = req;
    req.session.destroy((error) => {
      if (error) return next(error);
      live.endSession(sessionID);
      // This browser shows no notifications any more: whoever signs in next turns them on for themselves.
      push.unsubscribe(sessionID);
      res.clearCookie('helios.sid');
      res.status(204).end();
    });
  });

  // 200 with null rather than 401: being signed out is a normal state when the page loads.
  router.get('/me', (req, res) => {
    const user = req.session.userId ? byId.get(req.session.userId) : null;
    res.json({ user: user && !user.locked_at ? publicUser(user) : null });
  });

  return router;
}

/** Everything registered after this can rely on req.user. */
export function requireUser(db) {
  // A locked account is signed out everywhere already. This holds for a session that would still come in.
  const byId = db.prepare(`SELECT id, email, display_name, color, theme, lat, lon, timezone, created_at, account_type, language FROM users
    WHERE id = ? AND locked_at IS NULL`);
  return (req, res, next) => {
    // A script was let in by its token already.
    if (req.token) return next();
    req.user = req.session.userId ? byId.get(req.session.userId) : undefined;
    if (!req.user) throw new HttpError(401, 'Your session has ended. Sign in to continue.');
    next();
  };
}

export function settingsRoutes({ db, live }) {
  const router = Router();
  const update = db.prepare(`UPDATE users SET display_name = @displayName, color = @color, lat = @lat, lon = @lon, timezone = @timezone
    WHERE id = @userId RETURNING *`);

  const setTheme = db.prepare('UPDATE users SET theme = ? WHERE id = ? RETURNING *');
  const setLanguage = db.prepare('UPDATE users SET language = ? WHERE id = ? RETURNING *');

  router.put('/settings', (req, res) => {
    const input = check(req.body, {
      displayName,
      color: oneOf(CREW_COLORS, 'Choose one of the colours.'),
      lat: optional(number({ min: -90, max: 90, message: 'Latitude runs from -90 to 90.' })),
      lon: optional(number({ min: -180, max: 180, message: 'Longitude runs from -180 to 180.' })),
      timezone,
    });
    if ((input.lat === null) !== (input.lon === null)) {
      const missing = input.lat === null ? 'lat' : 'lon';
      throw new HttpError(400, 'Fill in both latitude and longitude, or leave both empty.',
        { [missing]: 'This is needed as well.' });
    }
    res.json({ user: publicUser(update.get({ ...input, userId: req.user.id })) });
    live.profileChanged(req.user.id);
  });

  router.put('/account/theme', (req, res) => {
    const { theme } = check(req.body, { theme: oneOf(THEME_KEYS, 'Choose one of the themes.') });
    res.json({ user: publicUser(setTheme.get(theme, req.user.id)) });
  });

  router.put('/account/language', (req, res) => {
    const { language } = check(req.body, { language: oneOf([...Object.keys(LANGUAGES), null], 'Choose one of the languages.') });
    res.json({ user: publicUser(setLanguage.get(language, req.user.id)) });
  });

  return router;
}
