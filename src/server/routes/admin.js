import { Router } from 'express';
import { governProblem, isAdmin, userSessions } from '../accounts.js';
import { pictureAddress } from '../profile-pictures.js';
import { check, HttpError, oneOf } from '../validate.js';

const ONLY_ADMINS = 'Only admins of HELIOS can open this page.';

/**
 * Every account, for admins and super admins: see ACCOUNT_TYPES in accounts.js. Only with a session, never with a token
 * for scripts. What an admin sees of somebody is what Settings shows of them, and how many galaxies they are in, never which.
 */
export function adminRoutes({ db, live, now }) {
  const router = Router();
  const sessions = userSessions(db);
  const byId = db.prepare('SELECT id, email, display_name, color, picture, account_type, locked_at, created_at FROM users WHERE id = ?');
  const ROW = `SELECT u.id, u.email, u.display_name, u.color, u.picture, u.account_type, u.locked_at, u.created_at,
      (SELECT count(*) FROM crew c JOIN galaxies g ON g.id = c.galaxy_id WHERE c.user_id = u.id AND g.deleted_at IS NULL) AS galaxies
    FROM users u`;
  const all = db.prepare(`${ROW} ORDER BY CASE u.account_type WHEN 'superadmin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
    u.display_name COLLATE NOCASE, u.id`);
  const one = db.prepare(`${ROW} WHERE u.id = ?`);
  // Where each account is signed in, as with "Sessions" in Settings: a session is renewed on every request.
  const signedIn = db.prepare(`SELECT json_extract(data, '$.userId') AS userId, count(*) AS count, max(expires) AS last
    FROM sessions WHERE expires > ? GROUP BY 1`);
  const setType = db.prepare('UPDATE users SET account_type = ? WHERE id = ?');
  const setLocked = db.prepare('UPDATE users SET locked_at = ? WHERE id = ?');

  const shown = (actor, row, session = {}) => ({
    id: row.id,
    name: row.display_name,
    email: row.email,
    color: row.color,
    picture: pictureAddress(row),
    accountType: row.account_type,
    lockedAt: row.locked_at,
    createdAt: row.created_at,
    galaxies: row.galaxies,
    sessions: session.count ?? 0,
    isYou: row.id === actor.id,
    // What the one who asks may do here. The routes below check it again.
    mayGovern: !governProblem(actor, row),
    mayChooseType: actor.account_type === 'superadmin' && !governProblem(actor, row),
  });

  router.use('/admin', (req, res, next) => {
    if (req.token || !isAdmin(req.user)) throw new HttpError(403, ONLY_ADMINS);
    next();
  });

  /** The account at :id, as long as the one who asks may govern it. */
  const target = (req) => {
    const row = byId.get(Number(req.params.id) || 0);
    if (!row) throw new HttpError(404, 'There is no such account any more.');
    const problem = governProblem(req.user, row);
    if (problem) throw new HttpError(403, problem);
    return row;
  };
  const answer = (req, res, id) => {
    const session = signedIn.all(Date.now()).find((place) => place.userId === id);
    res.json({ account: shown(req.user, one.get(id), session) });
  };

  router.get('/admin/accounts', (req, res) => {
    const where = new Map(signedIn.all(Date.now()).map((one) => [one.userId, one]));
    res.json({ accounts: all.all().map((row) => shown(req.user, row, where.get(row.id))) });
  });

  // Admin or not. Making somebody super admin is for whoever runs the server.
  router.put('/admin/accounts/:id/type', (req, res) => {
    if (req.user.account_type !== 'superadmin') throw new HttpError(403, 'Only a super admin can choose who is admin.');
    const { accountType } = check(req.body, { accountType: oneOf(['user', 'admin'], 'Choose admin or user.') });
    const row = target(req);
    setType.run(accountType, row.id);
    answer(req, res, row.id);
  });

  // Locking signs the account out everywhere, live connections included. Its tokens for scripts stop working until it is unlocked.
  router.put('/admin/accounts/:id/lock', (req, res) => {
    const { isLocked } = check(req.body, { isLocked: oneOf([true, false], 'Say whether the account is locked.') });
    const row = target(req);
    if (isLocked && !row.locked_at) {
      setLocked.run(now().toISOString(), row.id);
      sessions.endAll(row.id, live);
    }
    if (!isLocked) setLocked.run(null, row.id);
    answer(req, res, row.id);
  });

  router.post('/admin/accounts/:id/sign-out', (req, res) => {
    const row = target(req);
    res.json({ ended: sessions.endAll(row.id, live) });
  });

  return router;
}
