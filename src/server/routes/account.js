import bcrypt from 'bcrypt';
import { Router } from 'express';
import { hashToken, LOCKED, userSessions } from '../accounts.js';
import { check, email, HttpError, newPassword, password, text } from '../validate.js';
import { accountRemover } from '../remove-account.js';
import { appAddress, CODE_MINUTES, newSecret, stepOfCode, twoStep } from '../two-step.js';
import { askForCode, limiter, publicUser, signIn } from './auth.js';

const NOT_YOURS = 'That is not your current password.';
const CODE_WRONG = 'That code does not work. Enter the one your app shows now.';
const LINK_GONE = 'This link does not work any more. It works once, for an hour. Ask for a new one.';
const tokenOf = (req) => (/^[\w-]{20,64}$/.test(req.params.token) ? hashToken(req.params.token) : '');

/** Choosing a new password with a link from "npm run reset-link". Before signing in, so outside requireUser. */
export function resetRoutes({ db, live, bcryptRounds, loginLimit, now }) {
  const router = Router();
  const sessions = userSessions(db);
  const find = db.prepare(`SELECT r.user_id AS userId, u.email, u.locked_at AS lockedAt FROM password_resets r JOIN users u ON u.id = r.user_id
    WHERE r.token_hash = ? AND r.expires_at > ?`);
  const used = db.prepare('DELETE FROM password_resets WHERE user_id = ?');
  const setHash = db.prepare('UPDATE users SET password_hash = ? WHERE id = ? RETURNING *');
  const revokeTokens = db.prepare('DELETE FROM api_tokens WHERE user_id = ?');
  const tooMany = limiter(loginLimit, 'Too many attempts. Wait 15 minutes, then try again.');

  const linkOf = (req) => {
    const link = find.get(tokenOf(req), now().toISOString());
    if (!link) throw new HttpError(404, LINK_GONE);
    // A new password does not open an account that an admin locked. The link still works once it is unlocked.
    if (link.lockedAt) throw new HttpError(403, LOCKED);
    return link;
  };

  router.get('/reset/:token', tooMany, (req, res) => res.json({ email: linkOf(req).email }));

  router.post('/reset/:token', tooMany, async (req, res) => {
    const input = check(req.body, { password: newPassword });
    const { userId } = linkOf(req);
    const hash = await bcrypt.hash(input.password, bcryptRounds);
    // Checked again after the wait, so two tabs cannot both use the link.
    // Whoever took over the account loses their tokens for scripts too.
    const user = db.transaction(() => (linkOf(req) && used.run(userId).changes ? (revokeTokens.run(userId), setHash.get(hash, userId)) : null))();
    if (!user) throw new HttpError(404, LINK_GONE);
    sessions.endAll(userId, live);
    // A new password is not a way around the code.
    if (user.two_step_secret) {
      await askForCode(req, userId);
      return res.json({ needsCode: true });
    }
    await signIn(req, userId);
    res.json({ user: publicUser(user) });
  });

  return router;
}

/** Password, email and deleting the account. Each asks for the password again. */
export function accountRoutes({ db, live, push, webhooks, deleted, purgeDeleted, profilePictures, bcryptRounds, loginLimit }) {
  const router = Router();
  const sessions = userSessions(db);
  const hashOf = db.prepare('SELECT password_hash FROM users WHERE id = ?').pluck();
  const setHash = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  const byEmail = db.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').pluck();
  const setEmail = db.prepare('UPDATE users SET email = ? WHERE id = ? RETURNING *');
  const forgetResets = db.prepare('DELETE FROM password_resets WHERE user_id = ?');
  const forgetTokens = db.prepare('DELETE FROM api_tokens WHERE user_id = ?');
  const removal = accountRemover({ db, live, webhooks, deleted, purgeDeleted, profilePictures });
  const tooMany = limiter(loginLimit, 'Too many wrong passwords. Wait 15 minutes, then try again.', { skipSuccessfulRequests: true });

  async function confirm(req, field) {
    const given = check(req.body, { [field]: password })[field];
    if (!await bcrypt.compare(given, hashOf.get(req.user.id))) throw new HttpError(400, NOT_YOURS, { [field]: NOT_YOURS });
  }

  /* Two-step sign-in: see two-step.js. Turning it on takes the password, then a code from the app it was added to. */
  const steps = twoStep(db);
  const setupOf = (req) => {
    const setup = req.session.twoStepSetup;
    if (!setup || Date.parse(setup.until) < Date.now()) throw new HttpError(409, 'That took too long. Start again.');
    return setup;
  };

  router.get('/account/two-step', (req, res) => {
    res.json({ isOn: steps.isOn(req.user.id), codesLeft: steps.codesLeft(req.user.id) });
  });

  router.post('/account/two-step/start', tooMany, async (req, res) => {
    await confirm(req, 'password');
    if (steps.isOn(req.user.id)) throw new HttpError(409, 'Two-step sign-in is on already.');
    const secret = newSecret();
    req.session.twoStepSetup = { secret, until: new Date(Date.now() + CODE_MINUTES * 2 * 60_000).toISOString() };
    res.json({ secret, address: appAddress(secret, req.user.email) });
  });

  router.post('/account/two-step', tooMany, (req, res) => {
    const { code } = check(req.body, { code: text({ max: 20, required: 'Enter the code from your app.' }) });
    const { secret } = setupOf(req);
    const step = stepOfCode(secret, code.replace(/\s/g, ''), new Date(), null);
    if (step === null) throw new HttpError(400, CODE_WRONG, { code: CODE_WRONG });
    const recoveryCodes = steps.turnOn(req.user.id, secret, step);
    delete req.session.twoStepSetup;
    res.status(201).json({ recoveryCodes });
  });

  router.post('/account/two-step/off', tooMany, async (req, res) => {
    await confirm(req, 'password');
    steps.turnOff(req.user.id);
    res.status(204).end();
  });

  router.post('/account/two-step/recovery', tooMany, async (req, res) => {
    await confirm(req, 'password');
    if (!steps.isOn(req.user.id)) throw new HttpError(409, 'Two-step sign-in is off.');
    res.status(201).json({ recoveryCodes: steps.newCodes(req.user.id) });
  });

  /** Where this person is signed in. Never the session ids themselves. */
  router.get('/sessions', (req, res) => {
    res.json({ sessions: sessions.list(req.user.id, req.sessionID).map(({ sid, ...shown }) => shown) });
  });

  router.delete('/sessions/:id', (req, res) => {
    const found = sessions.list(req.user.id, req.sessionID).find((one) => one.id === req.params.id);
    if (!found) throw new HttpError(404, 'This session has ended already.');
    if (found.isThis) throw new HttpError(400, 'This is the browser you are using now. Use “Sign out” for it.');
    sessions.end(found.sid, live);
    res.status(204).end();
  });

  router.post('/sessions/end-others', (req, res) => {
    res.json({ ended: sessions.endAll(req.user.id, live, req.sessionID) });
  });

  router.put('/account/password', tooMany, async (req, res) => {
    const input = check(req.body, { current: password, password: newPassword });
    await confirm(req, 'current');
    const userId = req.user.id;
    setHash.run(await bcrypt.hash(input.password, bcryptRounds), userId);
    forgetResets.run(userId);
    forgetTokens.run(userId);
    // Whoever knew the old password is signed out. This browser stays signed in, with a new session id, so a
    // copy of its cookie stops working too. Its own tabs notice and carry on with the new one.
    const before = req.sessionID;
    await signIn(req, userId);
    push.move(before, req.sessionID);
    live.endSession(before);
    sessions.endAll(userId, live, req.sessionID);
    res.status(204).end();
  });

  router.put('/account/email', tooMany, async (req, res) => {
    const input = check(req.body, { email, password });
    await confirm(req, 'password');
    const taken = () => new HttpError(409, 'There is already an account with this email.', { email: 'There is already an account with this email.' });
    if (byEmail.get(input.email, req.user.id)) throw taken();
    try {
      const user = setEmail.get(input.email, req.user.id);
      // A reset link was made for the old address.
      forgetResets.run(req.user.id);
      res.json({ user: publicUser(user) });
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') throw taken();
      throw error;
    }
  });

  router.post('/account/delete', tooMany, async (req, res) => {
    await confirm(req, 'password');
    const userId = req.user.id;
    const { isLastSuperAdmin, galaxies, clusters, filledClusters } = removal.obstacles(userId);
    if (isLastSuperAdmin) {
      throw new HttpError(409, 'You are the only admiral. Make somebody else admiral first, with “npm run account-type” on the server.');
    }
    if (galaxies.length) {
      const names = galaxies.map((name) => `“${name}”`).join(', ');
      throw new HttpError(409, `You are the only owner of ${names}. Make somebody else owner there first, or delete ${galaxies.length > 1 ? 'those galaxies' : 'that galaxy'}.`);
    }
    if (clusters.length) {
      const names = clusters.map((name) => `the cluster “${name}”`).join(', ');
      throw new HttpError(409, `You are the only owner of ${names}. Make somebody else owner there first.`);
    }
    if (filledClusters.length) {
      const names = filledClusters.map((name) => `“${name}”`).join(', ');
      throw new HttpError(409, `Nobody else is in the cluster ${names}, and it still has galaxies. Delete them or invite somebody to own it first.`);
    }
    removal.remove(userId);
    req.session.destroy(() => {
      res.clearCookie('helios.sid');
      res.status(204).end();
    });
  });

  return router;
}
