import crypto from 'node:crypto';
import { Router } from 'express';
import { needs, ROLES } from '../access.js';
import { check, email, HttpError, id, oneOf, text } from '../validate.js';

const INVITE_DAYS = 7;
const name = text({ max: 80, required: 'Give the galaxy a name.' });
const role = oneOf(ROLES, 'Choose owner, editor or viewer.');
const invitedRole = oneOf(['editor', 'viewer'], 'Choose editor or viewer.');

/** The user's galaxies, joining one, and the crew. Everything in a galaxy itself goes in `inside`. */
export function galaxyRoutes({ db, access, live, webhooks, now }, inside) {
  const router = Router();
  const mine = db.prepare(`SELECT g.id, g.name, c.role,
      (SELECT count(*) FROM stars WHERE galaxy_id = g.id) AS stars,
      (SELECT count(*) FROM crew WHERE galaxy_id = g.id) AS crew,
      (SELECT max(updated_at) FROM stars WHERE galaxy_id = g.id) AS updatedAt
    FROM crew c JOIN galaxies g ON g.id = c.galaxy_id WHERE c.user_id = ?
    ORDER BY coalesce(updatedAt, g.created_at) DESC, g.id DESC`);
  const countMine = db.prepare("SELECT count(*) FROM crew WHERE user_id = ? AND role = 'owner'").pluck();
  // Up to 300 stars are enough for the picture of a galaxy in the list.
  const starGroups = db.prepare(`SELECT s.sector_id AS sectorId, (SELECT count(*) FROM star_links WHERE to_id = s.id) AS links
    FROM stars s WHERE s.galaxy_id = ? ORDER BY s.id LIMIT 300`);
  const addGalaxy = db.prepare('INSERT INTO galaxies (name, created_at) VALUES (?, ?)');
  const rename = db.prepare('UPDATE galaxies SET name = ? WHERE id = ?');
  const removeGalaxy = db.prepare('DELETE FROM galaxies WHERE id = ?');

  const crewOf = db.prepare(`SELECT u.id, u.display_name AS name, u.email, u.color, c.role FROM crew c JOIN users u ON u.id = c.user_id
    WHERE c.galaxy_id = ? ORDER BY CASE c.role WHEN 'owner' THEN 1 WHEN 'editor' THEN 2 ELSE 3 END, u.display_name COLLATE NOCASE, u.id`);
  const roleOf = db.prepare('SELECT role FROM crew WHERE galaxy_id = ? AND user_id = ?').pluck();
  const addMember = db.prepare('INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)');
  const setRole = db.prepare('UPDATE crew SET role = ? WHERE galaxy_id = ? AND user_id = ?');
  const removeMember = db.prepare('DELETE FROM crew WHERE galaxy_id = ? AND user_id = ?');
  const forgetTokens = db.prepare('DELETE FROM api_tokens WHERE galaxy_id = ? AND user_id = ?');
  const forgetWebhooks = db.prepare('DELETE FROM webhooks WHERE galaxy_id = ? AND created_by = ?');
  const otherOwners = db.prepare("SELECT count(*) FROM crew WHERE galaxy_id = ? AND role = 'owner' AND user_id <> ?").pluck();

  const invitesOf = db.prepare(`SELECT id, token, email, role, expires_at AS expiresAt FROM invites
    WHERE galaxy_id = ? AND expires_at > ? ORDER BY id DESC`);
  const countInvites = db.prepare('SELECT count(*) FROM invites WHERE galaxy_id = ? AND expires_at > ?').pluck();
  const addInvite = db.prepare(`INSERT INTO invites (token, galaxy_id, email, role, invited_by, created_at, expires_at)
    VALUES (@token, @galaxyId, @email, @role, @userId, @at, @expiresAt)`);
  const removeInvite = db.prepare('DELETE FROM invites WHERE id = ? AND galaxy_id = ?');
  const findInvite = db.prepare(`SELECT i.id, i.galaxy_id AS galaxyId, i.role, g.name AS galaxy, u.display_name AS invitedBy
    FROM invites i JOIN galaxies g ON g.id = i.galaxy_id LEFT JOIN users u ON u.id = i.invited_by WHERE i.token = ? AND i.expires_at > ?`);

  const at = () => now().toISOString();

  router.get('/galaxies', (req, res) => {
    res.json({ galaxies: mine.all(req.user.id).map((galaxy) => ({ ...galaxy, picture: starGroups.all(galaxy.id) })) });
  });

  router.post('/galaxies', (req, res) => {
    const input = check(req.body, { name });
    if (countMine.get(req.user.id) >= 100) throw new HttpError(400, 'You already own 100 galaxies. Delete one first.');
    const galaxyId = db.transaction(() => {
      const created = Number(addGalaxy.run(input.name, at()).lastInsertRowid);
      addMember.run(created, req.user.id, 'owner', at());
      return created;
    })();
    res.status(201).json({ galaxy: access.galaxyFor(galaxyId, req.user.id) });
  });

  /* Joining. The link is all that is needed, besides an account. */

  function invite(token) {
    const found = typeof token === 'string' && token.length < 100 ? findInvite.get(token, at()) : undefined;
    if (!found) throw new HttpError(404, 'This invite does not work any more. It was used, withdrawn or is older than a week. Ask for a new link.');
    return found;
  }

  router.get('/invites/:token', (req, res) => {
    const { galaxyId, galaxy, role: invitedAs, invitedBy } = invite(req.params.token);
    res.json({ galaxy, role: invitedAs, invitedBy, isMember: Boolean(roleOf.get(galaxyId, req.user.id)), galaxyId: roleOf.get(galaxyId, req.user.id) ? galaxyId : null });
  });

  router.post('/invites/:token/accept', (req, res) => {
    const galaxyId = db.transaction(() => {
      const found = invite(req.params.token);
      // Somebody who is in the crew already keeps their role, and the link stays good for the person it was meant for.
      if (roleOf.get(found.galaxyId, req.user.id)) return found.galaxyId;
      addMember.run(found.galaxyId, req.user.id, found.role, at());
      removeInvite.run(found.id, found.galaxyId);
      return found.galaxyId;
    })();
    live.tell(galaxyId, { type: 'crew' });
    res.json({ galaxy: access.galaxyFor(galaxyId, req.user.id) });
  });

  /* One galaxy */

  const one = Router({ mergeParams: true });
  router.use('/galaxies/:galaxy', access.enter, one);

  one.put('/', needs('owner'), (req, res) => {
    const input = check(req.body, { name });
    rename.run(input.name, req.galaxy.id);
    live.tell(req.galaxy.id, { type: 'tree' });
    res.json({ galaxy: { ...req.galaxy, name: input.name } });
  });

  one.delete('/', needs('owner'), (req, res) => {
    live.endGalaxy(req.galaxy.id);
    removeGalaxy.run(req.galaxy.id);
    res.status(204).end();
  });

  one.get('/crew', (req, res) => {
    const isOwner = req.galaxy.role === 'owner';
    res.json({
      crew: crewOf.all(req.galaxy.id).map((member) => ({
        ...member,
        // Addresses are for owners, who need them to tell people apart, and for oneself.
        email: isOwner || member.id === req.user.id ? member.email : undefined,
        isYou: member.id === req.user.id,
      })),
      invites: isOwner ? invitesOf.all(req.galaxy.id, at()) : [],
    });
  });

  function member(req) {
    const userId = check(req.params, { user: id }).user;
    const current = roleOf.get(req.galaxy.id, userId);
    if (!current) throw new HttpError(404, 'This person is not in the crew any more.');
    return { userId, current };
  }
  const needsOwnerLeft = (galaxyId, userId, message) => {
    if (!otherOwners.get(galaxyId, userId)) throw new HttpError(400, message);
  };

  one.put('/crew/:user', needs('owner'), (req, res) => {
    const { userId, current } = member(req);
    const input = check(req.body, { role });
    if (current === 'owner' && input.role !== 'owner') {
      needsOwnerLeft(req.galaxy.id, userId, 'A galaxy needs an owner. Make somebody else owner first.');
    }
    setRole.run(input.role, req.galaxy.id, userId);
    live.roleChanged(req.galaxy.id, userId);
    live.tell(req.galaxy.id, { type: 'crew' });
    res.json({ role: input.role });
  });

  // Owners can remove anybody, and everybody can leave.
  one.delete('/crew/:user', (req, res) => {
    if (req.token) throw new HttpError(403, 'A token for scripts cannot change the crew.');
    const { userId, current } = member(req);
    if (userId !== req.user.id && req.galaxy.role !== 'owner') throw new HttpError(403, 'Only an owner of this galaxy can do that.');
    if (current === 'owner') needsOwnerLeft(req.galaxy.id, userId, 'You are the only owner. Make somebody else owner first, or delete the galaxy.');
    removeMember.run(req.galaxy.id, userId);
    // Their tokens for scripts would only work again if they came back. Their webhooks would keep telling them.
    forgetTokens.run(req.galaxy.id, userId);
    if (forgetWebhooks.run(req.galaxy.id, userId).changes) webhooks.changed();
    live.removeMember(req.galaxy.id, userId);
    live.tell(req.galaxy.id, { type: 'crew' });
    res.status(204).end();
  });

  one.post('/invites', needs('owner'), (req, res) => {
    const input = check(req.body, { email, role: invitedRole });
    if (countInvites.get(req.galaxy.id, at()) >= 100) throw new HttpError(400, 'There are 100 open invites already. Withdraw some first.');
    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(now().getTime() + INVITE_DAYS * 86_400_000).toISOString();
    const { lastInsertRowid } = addInvite.run({ ...input, token, galaxyId: req.galaxy.id, userId: req.user.id, at: at(), expiresAt });
    res.status(201).json({ invite: { id: Number(lastInsertRowid), token, ...input, expiresAt } });
  });

  one.delete('/invites/:invite', needs('owner'), (req, res) => {
    const { invite: inviteId } = check(req.params, { invite: id });
    if (!removeInvite.run(inviteId, req.galaxy.id).changes) throw new HttpError(404, 'This invite was already used or withdrawn.');
    res.status(204).end();
  });

  for (const routes of inside) one.use(routes);
  return router;
}
