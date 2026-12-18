import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { mayEdit } from '../access.js';
import { hashToken, LOCKED } from '../accounts.js';
import { check, HttpError, id, oneOf, password, text } from '../validate.js';
import { limiter } from './auth.js';

export const MAX_TOKENS = 20;
export const TOKEN_LIMIT = 300;
const MAX_TOKEN_NAME = 60;
const EXPIRY_DAYS = [30, 90, 365, null];
const USED_EVERY = 60_000;
const TOKEN = /^Bearer (helios_[A-Za-z0-9_-]{43})$/;
const NOT_YOURS = 'That is not your current password.';
const INVALID = 'This token does not work. It may have been revoked, or it expired.';

/** A token for scripts: "helios_" and 32 random bytes. Only its hash is kept. */
export const newToken = () => `helios_${crypto.randomBytes(32).toString('base64url')}`;

/**
 * A request with an Authorization header comes from a script. It never uses the session, and only reaches the
 * galaxy of its token; access.enter() caps the role there. A token that does not work is a 401, also when the
 * browser has a cookie.
 */
export function tokenGate({ db, now, tokenLimit = TOKEN_LIMIT }) {
  const find = db.prepare(`SELECT id, user_id AS userId, galaxy_id AS galaxyId, access, expires_at AS expiresAt, last_used_at AS lastUsedAt
    FROM api_tokens WHERE token_hash = ?`);
  // The tokens of a locked account wait until it is unlocked.
  const userOf = db.prepare('SELECT id, email, display_name, color, theme, lat, lon, timezone, created_at FROM users WHERE id = ? AND locked_at IS NULL');
  const used = db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?');
  const perToken = rateLimit({
    windowMs: 60_000,
    limit: tokenLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `token ${req.token.id}`,
    handler: (req, res) => res.status(429).json({ error: `Too many requests with this token: at most ${tokenLimit} a minute. Wait a minute, then try again.` }),
  });

  const gate = (req, res, next) => {
    const header = req.headers.authorization;
    // Basic and others belong to a proxy in front of HELIOS. A Bearer header is always a token, and never the session.
    if (header === undefined || !/^Bearer\s/i.test(header)) return next();
    const secret = TOKEN.exec(header)?.[1];
    const found = secret ? find.get(hashToken(secret)) : undefined;
    const at = now();
    if (!found || (found.expiresAt && found.expiresAt <= at.toISOString())) throw new HttpError(401, INVALID);
    const galaxyId = Number(/^\/galaxies\/(\d{1,15})(?:\/|$)/.exec(req.path)?.[1]);
    if (galaxyId !== found.galaxyId) throw new HttpError(403, 'A token for scripts only works inside its own galaxy.');
    req.user = userOf.get(found.userId);
    if (!req.user) throw new HttpError(403, LOCKED);
    req.token = found;
    if (!found.lastUsedAt || at - new Date(found.lastUsedAt) >= USED_EVERY) used.run(at.toISOString(), found.id);
    next();
  };
  return [gate, (req, res, next) => (req.token ? perToken(req, res, next) : next())];
}

/** Your own tokens: made with the password, shown once, revoked at any time. Not with a token. */
export function tokenRoutes({ db, access, now, loginLimit }) {
  const router = Router();
  const list = db.prepare(`SELECT t.id, t.name, t.galaxy_id AS galaxyId, g.name AS galaxyName, t.access, t.created_at AS createdAt,
      t.last_used_at AS lastUsedAt, t.expires_at AS expiresAt
    FROM api_tokens t JOIN galaxies g ON g.id = t.galaxy_id WHERE t.user_id = ? ORDER BY t.id DESC`);
  const count = db.prepare('SELECT count(*) FROM api_tokens WHERE user_id = ?').pluck();
  const add = db.prepare(`INSERT INTO api_tokens (token_hash, user_id, galaxy_id, name, access, created_at, expires_at)
    VALUES (@hash, @userId, @galaxyId, @name, @access, @at, @expiresAt)`);
  const remove = db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?');
  const hashOf = db.prepare('SELECT password_hash FROM users WHERE id = ?').pluck();
  const tooMany = limiter(loginLimit, 'Too many wrong passwords. Wait 15 minutes, then try again.', { skipSuccessfulRequests: true });

  const shown = ({ galaxyId, galaxyName, ...token }) => ({ ...token, galaxy: { id: galaxyId, name: galaxyName } });

  router.get('/tokens', (req, res) => res.json({ tokens: list.all(req.user.id).map(shown) }));

  router.post('/tokens', tooMany, async (req, res) => {
    const input = check(req.body, {
      name: text({ max: MAX_TOKEN_NAME, required: 'Give the token a name, so you know what uses it.' }),
      galaxyId: id,
      access: oneOf(['read', 'write'], 'Choose whether the token only reads, or also writes.'),
      expiresInDays: oneOf(EXPIRY_DAYS, 'Choose when the token stops working.'),
      password,
    });
    if (!await bcrypt.compare(input.password, hashOf.get(req.user.id))) throw new HttpError(400, NOT_YOURS, { password: NOT_YOURS });
    const galaxy = access.galaxyFor(input.galaxyId, req.user.id);
    if (!galaxy) throw new HttpError(404, 'This galaxy could not be found. It may be deleted, or you are not in its crew.');
    if (input.access === 'write' && !mayEdit(galaxy.role)) {
      throw new HttpError(400, 'You can only read this galaxy, so a token for it can only read.', { access: 'Choose “Read”.' });
    }
    if (count.get(req.user.id) >= MAX_TOKENS) throw new HttpError(400, `You can have at most ${MAX_TOKENS} tokens. Revoke one you no longer use.`);
    const secret = newToken();
    const at = now();
    const expiresAt = input.expiresInDays === null ? null : new Date(at.getTime() + input.expiresInDays * 86_400_000).toISOString();
    const tokenId = Number(add.run({
      hash: hashToken(secret), userId: req.user.id, galaxyId: galaxy.id, name: input.name, access: input.access, at: at.toISOString(), expiresAt,
    }).lastInsertRowid);
    res.status(201).json({ token: shown(list.all(req.user.id).find((one) => one.id === tokenId)), secret });
  });

  router.delete('/tokens/:id', (req, res) => {
    const tokenId = check(req.params, { id }).id;
    if (!remove.run(tokenId, req.user.id).changes) throw new HttpError(404, 'This token was revoked already.');
    res.status(204).end();
  });

  return router;
}
