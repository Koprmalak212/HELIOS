import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import { CREW_COLORS } from '../../shared/colors.js';
import { governProblem, isAdmin, makeResetLink, userSessions } from '../accounts.js';
import { adminLog } from '../admin-log.js';
import { pictureAddress } from '../profile-pictures.js';
import { accountRemover } from '../remove-account.js';
import { KEEP_SERVER_BACKUPS } from '../server-backups.js';
import { serverSettings, SIGNUPS } from '../server-settings.js';
import { twoStep } from '../two-step.js';
import { check, HttpError, newPassword, oneOf, optional, password, signInName } from '../validate.js';
import { displayName, limiter } from './auth.js';

// People see the account types as ranks: superadmin is Admiral, admin is Captain, user is Ensign.
const ONLY_ADMINS = 'Only captains and admirals of HELIOS can open this page.';
const ONLY_SUPER = 'Only an admiral can do this.';
const NOT_YOURS = 'That is not your password.';
const TAKEN = 'There is already an account with this email address or username.';
const count = (n, one, many) => `${n === 1 ? 'one' : n} ${n === 1 ? one : many}`;

/**
 * Every account, for admins and super admins: see ACCOUNT_TYPES in accounts.js. Only with a session, never with a token
 * for scripts. What an admin sees of somebody is what Settings shows of them, and how many galaxies they are in, never which.
 */
export function adminRoutes({ db, live, now, bcryptRounds, loginLimit, webhooks, deleted, purgeDeleted, profilePictures, serverBackups }) {
  const router = Router();
  const sessions = userSessions(db);
  const byId = db.prepare('SELECT id, email, display_name, color, picture, account_type, locked_at, created_at FROM users WHERE id = ?');
  const ROW = `SELECT u.id, u.email, u.display_name, u.color, u.picture, u.account_type, u.locked_at, u.created_at,
      u.two_step_secret IS NOT NULL AS two_step,
      (SELECT count(*) FROM crew c JOIN galaxies g ON g.id = c.galaxy_id WHERE c.user_id = u.id AND g.deleted_at IS NULL) AS galaxies,
      -- The galaxies that would go with the account: nobody else is in them, and no cluster keeps them.
      (SELECT count(*) FROM crew c JOIN galaxies g ON g.id = c.galaxy_id WHERE c.user_id = u.id AND g.deleted_at IS NULL
        AND g.cluster_id IS NULL AND NOT EXISTS (SELECT 1 FROM crew o WHERE o.galaxy_id = c.galaxy_id AND o.user_id <> u.id)) AS alone
    FROM users u`;
  const all = db.prepare(`${ROW} ORDER BY CASE u.account_type WHEN 'superadmin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
    u.display_name COLLATE NOCASE, u.id`);
  const one = db.prepare(`${ROW} WHERE u.id = ?`);
  // Where each account is signed in, as with "Sessions" in Settings: a session is renewed on every request.
  const signedIn = db.prepare(`SELECT json_extract(data, '$.userId') AS userId, count(*) AS count, max(expires) AS last
    FROM sessions WHERE expires > ? GROUP BY 1`);
  const setType = db.prepare('UPDATE users SET account_type = ? WHERE id = ?');
  const setLocked = db.prepare('UPDATE users SET locked_at = ? WHERE id = ?');
  const hashOf = db.prepare('SELECT password_hash FROM users WHERE id = ?').pluck();
  const takenBy = db.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').pluck();
  const insert = db.prepare(`INSERT INTO users (email, password_hash, display_name, color, timezone, created_at, account_type)
    VALUES (@email, @hash, @displayName, @color, @timezone, @createdAt, @accountType)`);
  const setDetails = db.prepare('UPDATE users SET display_name = @displayName, email = @email WHERE id = @id');
  const setHash = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  const forgetResets = db.prepare('DELETE FROM password_resets WHERE user_id = ?');
  const forgetTokens = db.prepare('DELETE FROM api_tokens WHERE user_id = ?');
  const tooMany = limiter(loginLimit, 'Too many wrong passwords. Wait 15 minutes, then try again.', { skipSuccessfulRequests: true });
  const removal = accountRemover({ db, live, webhooks, deleted, purgeDeleted, profilePictures });
  const log = adminLog(db, now);
  const settings = serverSettings(db);
  const steps = twoStep(db);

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
    // How many of those go when the account is deleted: only a number, as with the galaxies.
    galaxiesAlone: row.alone,
    sessions: session.count ?? 0,
    // Whether signing in takes a code too: see two-step.js. Never the secret.
    twoStep: Boolean(row.two_step),
    isYou: row.id === actor.id,
    // What the one who asks may do here. The routes below check it again.
    mayGovern: !governProblem(actor, row),
    mayChooseType: actor.account_type === 'superadmin' && !governProblem(actor, row),
    // The name, what they sign in with, the password, and deleting the account.
    mayEdit: actor.account_type === 'superadmin' && !governProblem(actor, row),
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
  const onlySuper = (req) => {
    if (req.user.account_type !== 'superadmin') throw new HttpError(403, ONLY_SUPER);
  };
  // What would let somebody into an account asks for the super admin's own password, as tokens for scripts do: a
  // browser's session alone, left open or taken, is not enough to take over accounts or to make new ones.
  const confirm = async (req, given) => {
    if (!given) throw new HttpError(400, 'Enter your password.', { password: 'Enter your password.' });
    if (!await bcrypt.compare(given, hashOf.get(req.user.id))) throw new HttpError(400, NOT_YOURS, { password: NOT_YOURS });
  };
  const taken = () => new HttpError(409, TAKEN, { email: TAKEN });
  const unique = (write) => {
    try {
      return write();
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') throw taken();
      throw error;
    }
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
    if (req.user.account_type !== 'superadmin') throw new HttpError(403, 'Only an admiral can choose who is captain.');
    const { accountType } = check(req.body, { accountType: oneOf(['user', 'admin'], 'Choose captain or ensign.') });
    const row = target(req);
    setType.run(accountType, row.id);
    if (accountType !== row.account_type) log.add({ actor: req.user, action: 'type', target: row, detail: accountType });
    answer(req, res, row.id);
  });

  // Locking signs the account out everywhere, live connections included. Its tokens for scripts stop working until it is unlocked.
  router.put('/admin/accounts/:id/lock', (req, res) => {
    const { isLocked } = check(req.body, { isLocked: oneOf([true, false], 'Say whether the account is locked.') });
    const row = target(req);
    if (isLocked && !row.locked_at) {
      setLocked.run(now().toISOString(), row.id);
      sessions.endAll(row.id, live);
      log.add({ actor: req.user, action: 'lock', target: row });
    }
    if (!isLocked && row.locked_at) {
      setLocked.run(null, row.id);
      log.add({ actor: req.user, action: 'unlock', target: row });
    }
    answer(req, res, row.id);
  });

  router.post('/admin/accounts/:id/sign-out', (req, res) => {
    const row = target(req);
    const ended = sessions.endAll(row.id, live);
    if (ended) log.add({ actor: req.user, action: 'sign-out', target: row });
    res.json({ ended });
  });

  // A new account, made by a super admin, who hands on the password. It starts as a user or an admin, never a super admin,
  // in the timezone of whoever made it until its owner chooses another in Settings.
  router.post('/admin/accounts', tooMany, async (req, res) => {
    onlySuper(req);
    const input = check(req.body, {
      displayName,
      email: signInName,
      newPassword,
      accountType: oneOf(['user', 'admin'], 'Choose captain or ensign.'),
      password,
    });
    await confirm(req, input.password);
    if (takenBy.get(input.email, 0)) throw taken();
    const hash = await bcrypt.hash(input.newPassword, bcryptRounds);
    const { lastInsertRowid } = unique(() => insert.run({
      email: input.email,
      hash,
      displayName: input.displayName,
      color: CREW_COLORS[crypto.randomInt(CREW_COLORS.length)],
      timezone: req.user.timezone || 'UTC',
      createdAt: now().toISOString(),
      accountType: input.accountType,
    }));
    log.add({ actor: req.user, action: 'create', target: { id: Number(lastInsertRowid), display_name: input.displayName }, detail: input.accountType });
    answer(req, res.status(201), Number(lastInsertRowid));
  });

  // The name, what they sign in with, and a new password. A new password signs them out everywhere and revokes their
  // tokens for scripts, as when they change it themselves; a new email address or username ends their reset links.
  router.put('/admin/accounts/:id', tooMany, async (req, res) => {
    onlySuper(req);
    const row = target(req);
    const input = check(req.body, {
      displayName,
      email: signInName,
      newPassword: optional(newPassword),
      password: optional(password),
    });
    const isNewEmail = input.email !== row.email;
    if (isNewEmail || input.newPassword) await confirm(req, input.password);
    if (isNewEmail && takenBy.get(input.email, row.id)) throw taken();
    const hash = input.newPassword && await bcrypt.hash(input.newPassword, bcryptRounds);
    unique(() => db.transaction(() => {
      setDetails.run({ id: row.id, displayName: input.displayName, email: input.email });
      if (isNewEmail || hash) forgetResets.run(row.id);
      if (hash) {
        setHash.run(hash, row.id);
        forgetTokens.run(row.id);
      }
    })());
    if (hash) sessions.endAll(row.id, live);
    if (input.displayName !== row.display_name) live.profileChanged(row.id);
    const changed = [input.displayName !== row.display_name && 'name', isNewEmail && 'sign-in', hash && 'password'].filter(Boolean);
    // Under the name it had before, so that the log says whose name changed.
    if (changed.length) log.add({ actor: req.user, action: 'edit', target: row, detail: changed.join(',') });
    answer(req, res, row.id);
  });

  // Deleting somebody else's account, as they could in Settings, and with the same limits: a galaxy or a cluster that
  // others are in never loses its last owner this way. Which ones keep the account here is not said, only how many,
  // because admins see accounts and never galaxies. Galaxies that nobody else is in go with the account.
  router.post('/admin/accounts/:id/delete', tooMany, async (req, res) => {
    onlySuper(req);
    const row = target(req);
    await confirm(req, check(req.body, { password: optional(password) }).password);
    const name = row.display_name;
    const { galaxies, clusters, filledClusters } = removal.obstacles(row.id);
    const meanwhile = 'Until then you can lock the account.';
    if (galaxies.length) {
      throw new HttpError(409, `${name} is the only owner of ${count(galaxies.length, 'galaxy', 'galaxies')} that other people are in. ${name} has to make somebody else owner there first, or delete ${galaxies.length > 1 ? 'them' : 'it'}. ${meanwhile}`);
    }
    if (clusters.length) {
      throw new HttpError(409, `${name} is the only owner of ${count(clusters.length, 'cluster', 'clusters')} that other people are in. ${name} has to make somebody else owner there first. ${meanwhile}`);
    }
    if (filledClusters.length) {
      throw new HttpError(409, `${name} is alone in ${count(filledClusters.length, 'cluster that still has', 'clusters that still have')} galaxies. ${name} has to delete those galaxies, or invite somebody to own ${filledClusters.length > 1 ? 'them' : 'it'}, first. ${meanwhile}`);
    }
    removal.remove(row.id);
    log.add({ actor: req.user, action: 'delete', target: { display_name: name } });
    res.status(204).end();
  });

  // A link for somebody to choose a new password themselves, as "npm run reset-link" makes on the server. It lets
  // whoever has it into the account, so it asks for the admiral's own password, and the link is only shown this once.
  router.post('/admin/accounts/:id/reset-link', tooMany, async (req, res) => {
    onlySuper(req);
    const row = target(req);
    await confirm(req, check(req.body, { password: optional(password) }).password);
    if (row.locked_at) throw new HttpError(409, `${row.display_name} is locked, so the link would not work. Unlock the account first.`);
    const { token, expiresAt } = makeResetLink({ db, email: row.email, now: now() });
    log.add({ actor: req.user, action: 'reset-link', target: row });
    res.status(201).json({ token, expiresAt });
  });

  // Copies of all of HELIOS, kept on the server: see server-backups.js. Never sent to a browser.
  router.get('/admin/server-backups', async (req, res) => {
    onlySuper(req);
    res.json({ backups: await serverBackups.list(), isRunning: serverBackups.isRunning, keep: KEEP_SERVER_BACKUPS });
  });

  router.post('/admin/server-backups', async (req, res) => {
    onlySuper(req);
    const backup = await serverBackups.make();
    log.add({ actor: req.user, action: 'backup', detail: backup.at });
    res.status(201).json({ backup });
  });

  router.delete('/admin/server-backups/:name', async (req, res) => {
    onlySuper(req);
    const backup = await serverBackups.remove(req.params.name);
    log.add({ actor: req.user, action: 'backup-delete', detail: backup.at });
    res.status(204).end();
  });

  // For somebody who lost their authenticator app and their recovery codes: the password is enough again.
  router.post('/admin/accounts/:id/two-step-off', tooMany, async (req, res) => {
    onlySuper(req);
    const row = target(req);
    await confirm(req, check(req.body, { password: optional(password) }).password);
    if (!steps.isOn(row.id)) throw new HttpError(409, `${row.display_name} signs in without a code already.`);
    steps.turnOff(row.id);
    log.add({ actor: req.user, action: 'two-step-off', target: row });
    answer(req, res, row.id);
  });

  // Who can create an account on the sign-in page. Admirals add accounts here whatever it is.
  router.put('/admin/signups', (req, res) => {
    onlySuper(req);
    const { signups } = check(req.body, { signups: oneOf(SIGNUPS, 'Choose who can create an account.') });
    if (signups !== settings.signups()) {
      settings.setSignups(signups);
      log.add({ actor: req.user, action: 'signups', detail: signups });
    }
    res.json({ signups });
  });

  // What was done here, newest first, 50 at a time: ?before= the oldest entry shown so far.
  router.get('/admin/log', (req, res) => {
    const before = Number(req.query.before);
    res.json(log.list(Number.isSafeInteger(before) && before > 0 ? before : undefined));
  });

  return router;
}
