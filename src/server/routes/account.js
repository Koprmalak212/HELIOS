import bcrypt from 'bcrypt';
import { Router } from 'express';
import { hashToken, LOCKED, userSessions } from '../accounts.js';
import { check, email, HttpError, newPassword, password } from '../validate.js';
import { limiter, publicUser, signIn } from './auth.js';

const NOT_YOURS = 'That is not your current password.';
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
    await signIn(req, userId);
    res.json({ user: publicUser(user) });
  });

  return router;
}

/** Password, email and deleting the account. Each asks for the password again. */
export function accountRoutes({ db, live, webhooks, deleted, purgeDeleted, profilePictures, bcryptRounds, loginLimit }) {
  const router = Router();
  const sessions = userSessions(db);
  const hashOf = db.prepare('SELECT password_hash FROM users WHERE id = ?').pluck();
  const setHash = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  const byEmail = db.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').pluck();
  const setEmail = db.prepare('UPDATE users SET email = ? WHERE id = ? RETURNING *');
  const removeUser = db.prepare('DELETE FROM users WHERE id = ?');
  const forgetResets = db.prepare('DELETE FROM password_resets WHERE user_id = ?');
  const forgetTokens = db.prepare('DELETE FROM api_tokens WHERE user_id = ?');
  const forgetWebhooks = db.prepare('DELETE FROM webhooks WHERE created_by = ?');
  const removeGalaxy = db.prepare('DELETE FROM galaxies WHERE id = ?');
  // Galaxies the account would leave without an owner, while others are still in them.
  // A galaxy in a cluster has the owners of the cluster.
  const lastOwnerOf = db.prepare(`SELECT g.name FROM crew c JOIN galaxies g ON g.id = c.galaxy_id
    WHERE c.user_id = @userId AND c.role = 'owner' AND g.cluster_id IS NULL AND g.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM crew o WHERE o.galaxy_id = c.galaxy_id AND o.role = 'owner' AND o.user_id <> @userId)
      AND EXISTS (SELECT 1 FROM crew o WHERE o.galaxy_id = c.galaxy_id AND o.user_id <> @userId)
    ORDER BY g.name COLLATE NOCASE`).pluck();
  const galaxiesOf = db.prepare(`SELECT c.galaxy_id AS id, (SELECT count(*) FROM crew o WHERE o.galaxy_id = c.galaxy_id) AS crew,
      g.cluster_id AS clusterId
    FROM crew c JOIN galaxies g ON g.id = c.galaxy_id WHERE c.user_id = ? AND g.deleted_at IS NULL`);
  // Clusters the account would leave without an owner, while others are still in them.
  const lastClusterOwnerOf = db.prepare(`SELECT cl.name FROM cluster_members m JOIN clusters cl ON cl.id = m.cluster_id
    WHERE m.user_id = @userId AND m.rank = 'owner'
      AND NOT EXISTS (SELECT 1 FROM cluster_members o WHERE o.cluster_id = m.cluster_id AND o.rank = 'owner' AND o.user_id <> @userId)
      AND EXISTS (SELECT 1 FROM cluster_members o WHERE o.cluster_id = m.cluster_id AND o.user_id <> @userId)
    ORDER BY cl.name COLLATE NOCASE`).pluck();
  // Clusters with only this person in them. Empty ones go along; ones with galaxies wait for those to go first.
  const aloneIn = db.prepare(`SELECT cl.id, cl.name, (SELECT count(*) FROM galaxies g WHERE g.cluster_id = cl.id AND g.deleted_at IS NULL) AS galaxies
    FROM cluster_members m JOIN clusters cl ON cl.id = m.cluster_id
    WHERE m.user_id = ? AND NOT EXISTS (SELECT 1 FROM cluster_members o WHERE o.cluster_id = m.cluster_id AND o.user_id <> m.user_id)
    ORDER BY cl.name COLLATE NOCASE`);
  const removeCluster = db.prepare('DELETE FROM clusters WHERE id = ?');
  const otherSuperAdmins = db.prepare("SELECT count(*) FROM users WHERE account_type = 'superadmin' AND id <> ?").pluck();
  const typeOf = db.prepare('SELECT account_type FROM users WHERE id = ?').pluck();
  const tooMany = limiter(loginLimit, 'Too many wrong passwords. Wait 15 minutes, then try again.', { skipSuccessfulRequests: true });

  async function confirm(req, field) {
    const given = check(req.body, { [field]: password })[field];
    if (!await bcrypt.compare(given, hashOf.get(req.user.id))) throw new HttpError(400, NOT_YOURS, { [field]: NOT_YOURS });
  }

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
    // Nobody could choose the admins any more.
    if (typeOf.get(userId) === 'superadmin' && !otherSuperAdmins.get(userId)) {
      throw new HttpError(409, 'You are the only super admin. Make somebody else super admin first, with “npm run account-type” on the server.');
    }
    const stuck = lastOwnerOf.all({ userId });
    if (stuck.length) {
      const names = stuck.map((name) => `“${name}”`).join(', ');
      throw new HttpError(409, `You are the only owner of ${names}. Make somebody else owner there first, or delete ${stuck.length > 1 ? 'those galaxies' : 'that galaxy'}.`);
    }
    const stuckClusters = lastClusterOwnerOf.all({ userId });
    if (stuckClusters.length) {
      const names = stuckClusters.map((name) => `the cluster “${name}”`).join(', ');
      throw new HttpError(409, `You are the only owner of ${names}. Make somebody else owner there first.`);
    }
    const alone = aloneIn.all(userId);
    const filled = alone.filter((cluster) => cluster.galaxies);
    if (filled.length) {
      const names = filled.map(({ name }) => `“${name}”`).join(', ');
      throw new HttpError(409, `Nobody else is in the cluster ${names}, and it still has galaxies. Delete them or invite somebody to own it first.`);
    }
    // A galaxy in a cluster stays with the cluster.
    const galaxies = galaxiesOf.all(userId).map((galaxy) => ({ ...galaxy, crew: galaxy.clusterId ? Infinity : galaxy.crew }));
    // First the live connections, while everything still exists: what this person typed last is saved with
    // their name, and the open stars of a galaxy that goes are let go of.
    for (const galaxy of galaxies) {
      if (galaxy.crew === 1) live.endGalaxy(galaxy.id);
      else live.removeMember(galaxy.id, userId);
    }
    db.transaction(() => {
      const waiting = deleted.ownedBy(userId);
      // A galaxy that nobody else is in would have no crew at all.
      for (const galaxy of galaxies.filter((one) => one.crew === 1)) removeGalaxy.run(galaxy.id);
      // Webhooks this person added would go on telling them about galaxies they left.
      forgetWebhooks.run(userId);
      for (const cluster of alone) deleted.leaveCluster(cluster.id);
      removeUser.run(userId);
      for (const cluster of alone) removeCluster.run(cluster.id);
      deleted.dropOwnerless(waiting);
    })();
    purgeDeleted();
    webhooks.changed();
    profilePictures.forget(userId);
    for (const galaxy of galaxies.filter((one) => one.crew > 1)) live.tell(galaxy.id, { type: 'crew' });
    sessions.endAll(userId, live);
    req.session.destroy(() => {
      res.clearCookie('helios.sid');
      res.status(204).end();
    });
  });

  return router;
}
