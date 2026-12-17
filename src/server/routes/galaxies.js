import crypto from 'node:crypto';
import { Router } from 'express';
import { needs, ROLE_AT, ROLES } from '../access.js';
import { pictureOf } from '../profile-pictures.js';
import { check, email, HttpError, id, oneOf, optional, text } from '../validate.js';

const INVITE_DAYS = 7;
const name = text({ max: 80, required: 'Give the galaxy a name.' });
const role = oneOf(ROLES, 'Choose owner, editor or viewer.');
const invitedRole = oneOf(['editor', 'viewer'], 'Choose editor or viewer.');
const openTo = oneOf(['member', 'manager', 'owner'], 'Choose who in the cluster can open it.');
const clusterRole = oneOf(['editor', 'viewer'], 'Choose whether they can write in it, or only read.');
const CLUSTER_GALAXIES = 500;

/** The user's galaxies, joining one, and the crew. Everything in a galaxy itself goes in `inside`. */
export function galaxyRoutes({ db, access, live, webhooks, deleted, purgeDeleted, now }, inside) {
  const router = Router();
  // Everything this person can open: their own, the ones they were invited to, and those of their clusters.
  const mine = db.prepare(`SELECT g.id, g.name, max(r.rank) AS rank, g.cluster_id AS clusterId, cl.name AS clusterName,
      g.open_to AS openTo, g.cluster_role AS clusterRole, EXISTS (SELECT 1 FROM cluster_members m WHERE m.cluster_id = g.cluster_id AND m.user_id = r.user_id) AS isInCluster,
      (SELECT count(*) FROM stars WHERE galaxy_id = g.id) AS stars,
      (SELECT count(DISTINCT user_id) FROM reach WHERE galaxy_id = g.id) AS crew,
      (SELECT max(updated_at) FROM stars WHERE galaxy_id = g.id) AS updatedAt
    FROM reach r JOIN galaxies g ON g.id = r.galaxy_id LEFT JOIN clusters cl ON cl.id = g.cluster_id
    WHERE r.user_id = ? GROUP BY g.id
    ORDER BY coalesce(updatedAt, g.created_at) DESC, g.id DESC`);
  // Galaxies of a cluster count for the cluster, not for whoever made them.
  const countMine = db.prepare(`SELECT count(*) FROM crew c JOIN galaxies g ON g.id = c.galaxy_id
    WHERE c.user_id = ? AND c.role = 'owner' AND g.cluster_id IS NULL AND g.deleted_at IS NULL`).pluck();
  const rankIn = db.prepare('SELECT rank FROM cluster_members WHERE cluster_id = ? AND user_id = ?').pluck();
  const clusterName = db.prepare('SELECT name FROM clusters WHERE id = ?').pluck();
  const countInCluster = db.prepare('SELECT count(*) FROM galaxies WHERE cluster_id = ? AND deleted_at IS NULL').pluck();
  const setCluster = db.prepare('UPDATE galaxies SET cluster_id = @clusterId, open_to = @openTo, cluster_role = @clusterRole WHERE id = @galaxyId');
  const clusterSettings = db.prepare('SELECT cluster_id AS clusterId, open_to AS openTo, cluster_role AS clusterRole FROM galaxies WHERE id = ?');
  const throughCluster = db.prepare(`SELECT u.id, u.display_name AS name, u.email, u.color, ${pictureOf('u')} AS picture, r.rank, r.cluster_rank AS clusterRank
    FROM reach r JOIN users u ON u.id = r.user_id WHERE r.galaxy_id = ? AND r.cluster_rank IS NOT NULL`);
  // Up to 300 stars are enough for the picture of a galaxy in the list.
  const starGroups = db.prepare(`SELECT s.sector_id AS sectorId, (SELECT count(*) FROM star_links WHERE to_id = s.id) AS links
    FROM stars s WHERE s.galaxy_id = ? ORDER BY s.id LIMIT 300`);
  const addGalaxy = db.prepare(`INSERT INTO galaxies (name, created_at, cluster_id, open_to, cluster_role)
    VALUES (@name, @at, @cluster, @openTo, @clusterRole)`);
  const rename = db.prepare('UPDATE galaxies SET name = ? WHERE id = ?');

  const crewOf = db.prepare(`SELECT u.id, u.display_name AS name, u.email, u.color, ${pictureOf('u')} AS picture, c.role FROM crew c JOIN users u ON u.id = c.user_id
    WHERE c.galaxy_id = ? ORDER BY CASE c.role WHEN 'owner' THEN 1 WHEN 'editor' THEN 2 ELSE 3 END, u.display_name COLLATE NOCASE, u.id`);
  const roleOf = db.prepare('SELECT role FROM crew WHERE galaxy_id = ? AND user_id = ?').pluck();
  const addMember = db.prepare('INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)');
  const setRole = db.prepare('UPDATE crew SET role = ? WHERE galaxy_id = ? AND user_id = ?');
  const removeMember = db.prepare('DELETE FROM crew WHERE galaxy_id = ? AND user_id = ?');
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

  const listed = ({ rank, clusterId, clusterName: inCluster, openTo: open, clusterRole: write, isInCluster, ...galaxy }) => ({
    ...galaxy,
    role: ROLE_AT[rank],
    cluster: clusterId ? { id: clusterId, name: inCluster, openTo: open, role: write, isMember: Boolean(isInCluster) } : null,
    picture: starGroups.all(galaxy.id),
  });

  router.get('/galaxies', (req, res) => {
    res.json({ galaxies: mine.all(req.user.id).map(listed) });
  });

  /** Managers and owners of a cluster may put galaxies in it. */
  function clusterToFill(clusterId, userId) {
    const rank = rankIn.get(clusterId, userId);
    if (!rank) throw new HttpError(404, 'This cluster could not be found. It may be deleted, or you are not in it.');
    if (rank === 'member') throw new HttpError(403, 'Only managers and owners of a cluster can put galaxies in it.');
    if (countInCluster.get(clusterId) >= CLUSTER_GALAXIES) throw new HttpError(400, `This cluster has ${CLUSTER_GALAXIES} galaxies already. Delete one first.`);
  }

  router.post('/galaxies', (req, res) => {
    const input = check(req.body, { name, cluster: optional(id), openTo: optional(openTo), clusterRole: optional(clusterRole) });
    if (input.cluster) clusterToFill(input.cluster, req.user.id);
    else if (countMine.get(req.user.id) >= 100) throw new HttpError(400, 'You already own 100 galaxies. Delete one first.');
    const galaxyId = db.transaction(() => {
      const created = Number(addGalaxy.run({ ...input, openTo: input.openTo ?? 'member', clusterRole: input.clusterRole ?? 'editor', at: at() }).lastInsertRowid);
      // Whoever makes a galaxy owns it, also in a cluster: as on GitHub, where you keep admin of a repository you made.
      addMember.run(created, req.user.id, 'owner', at());
      return created;
    })();
    res.status(201).json({ galaxy: access.galaxyFor(galaxyId, req.user.id) });
  });

  /* Deleted galaxies. Before the routes of one galaxy, which would take "deleted" for its number. */

  router.get('/galaxies/deleted', (req, res) => res.json({ galaxies: deleted.list(req.user.id) }));

  router.post('/galaxies/deleted/:galaxy/restore', (req, res) => {
    const { galaxy } = check(req.params, { galaxy: id });
    deleted.restore(galaxy, req.user.id);
    res.json({ galaxy: access.galaxyFor(galaxy, req.user.id) });
  });

  router.delete('/galaxies/deleted/:galaxy', (req, res) => {
    const { galaxy } = check(req.params, { galaxy: id });
    deleted.drop(galaxy, req.user.id);
    purgeDeleted();
    res.status(204).end();
  });

  /* Joining. The link is all that is needed, besides an account. */

  function invite(token) {
    const found = typeof token === 'string' && token.length < 100 ? findInvite.get(token, at()) : undefined;
    if (!found) throw new HttpError(404, 'This invite does not work any more. It was used, withdrawn or is older than a week. Ask for a new link.');
    return found;
  }

  router.get('/invites/:token', (req, res) => {
    const { galaxyId, galaxy, role: invitedAs, invitedBy } = invite(req.params.token);
    const isMember = Boolean(access.galaxyFor(galaxyId, req.user.id));
    res.json({ galaxy, role: invitedAs, invitedBy, isMember, galaxyId: isMember ? galaxyId : null });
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
    deleted.remove(req.galaxy.id, req.user.id);
    res.status(204).end();
  });

  const RANK_OF = { owner: 3, editor: 2, viewer: 1 };
  const ORDER = { owner: 1, editor: 2, viewer: 3 };

  /** The crew, and the people of the cluster who can open the galaxy too. Their role is the highest of both. */
  function everybodyIn(galaxyId) {
    const people = new Map(crewOf.all(galaxyId).map((member) => [member.id, { ...member, crewRole: member.role, clusterRank: null }]));
    for (const { rank, clusterRank, ...person } of throughCluster.all(galaxyId)) {
      const known = people.get(person.id);
      const role = ROLE_AT[Math.max(rank, RANK_OF[known?.role] ?? 0)];
      people.set(person.id, { ...person, ...known, role, crewRole: known?.crewRole ?? null, clusterRank });
    }
    return [...people.values()].sort((a, b) => ORDER[a.role] - ORDER[b.role] || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id - b.id);
  }

  one.get('/crew', (req, res) => {
    const isOwner = req.galaxy.role === 'owner';
    res.json({
      crew: everybodyIn(req.galaxy.id).map((member) => ({
        ...member,
        // Addresses are for owners, who need them to tell people apart, and for oneself.
        email: isOwner || member.id === req.user.id ? member.email : undefined,
        isYou: member.id === req.user.id,
      })),
      invites: isOwner ? invitesOf.all(req.galaxy.id, at()) : [],
    });
  });

  /* Its cluster: moving it in or out, and who in the cluster may open it. */

  one.get('/cluster', needs('owner'), (req, res) => {
    const settings = clusterSettings.get(req.galaxy.id);
    const isIn = Boolean(settings.clusterId);
    res.json({ ...settings, name: isIn ? clusterName.get(settings.clusterId) : null, rank: isIn ? rankIn.get(settings.clusterId, req.user.id) ?? null : null });
  });

  one.put('/cluster', needs('owner'), (req, res) => {
    if (req.token) throw new HttpError(403, 'A token for scripts cannot move a galaxy.');
    const input = check(req.body, { cluster: optional(id), openTo, clusterRole });
    const before = clusterSettings.get(req.galaxy.id);
    if (input.cluster !== before.clusterId) {
      // Out of a cluster is for its owners: the galaxy is theirs as much as it is yours.
      if (before.clusterId && rankIn.get(before.clusterId, req.user.id) !== 'owner') {
        throw new HttpError(403, 'Only an owner of the cluster can take a galaxy out of it.');
      }
      if (input.cluster) clusterToFill(input.cluster, req.user.id);
      // Out of a cluster, it is one of the 100 galaxies its owner may have.
      else if (countMine.get(req.user.id) >= 100) throw new HttpError(400, 'You already own 100 galaxies. Delete one first.');
    }
    db.transaction(() => {
      setCluster.run({ ...input, clusterId: input.cluster, galaxyId: req.galaxy.id });
      // Out of a cluster, it still needs an owner of its own.
      if (!input.cluster) {
        if (roleOf.get(req.galaxy.id, req.user.id)) setRole.run('owner', req.galaxy.id, req.user.id);
        else addMember.run(req.galaxy.id, req.user.id, 'owner', at());
      }
    })();
    if (access.forgetLost(req.galaxy.id)) webhooks.changed();
    live.recheck(req.galaxy.id);
    live.tell(req.galaxy.id, { type: 'crew' });
    // The cluster can have a theme.
    live.tell(req.galaxy.id, { type: 'styles' });
    res.json({ ...clusterSettings.get(req.galaxy.id), name: input.cluster ? clusterName.get(input.cluster) : null });
  });

  function member(req) {
    const userId = check(req.params, { user: id }).user;
    const current = roleOf.get(req.galaxy.id, userId);
    if (!current) throw new HttpError(404, 'This person is not in the crew any more.');
    return { userId, current };
  }
  const needsOwnerLeft = (galaxyId, userId, message) => {
    // The owners of its cluster own a galaxy in a cluster too, and a cluster always has an owner.
    if (clusterSettings.get(galaxyId).clusterId) return;
    if (!otherOwners.get(galaxyId, userId)) throw new HttpError(400, message);
  };

  one.put('/crew/:user', needs('owner'), (req, res) => {
    const { userId, current } = member(req);
    const input = check(req.body, { role });
    if (current === 'owner' && input.role !== 'owner') {
      needsOwnerLeft(req.galaxy.id, userId, 'A galaxy needs an owner. Make somebody else owner first.');
    }
    setRole.run(input.role, req.galaxy.id, userId);
    live.recheck(req.galaxy.id);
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
    // Somebody who can still open it through its cluster keeps them.
    if (access.forgetLost(req.galaxy.id)) webhooks.changed();
    live.recheck(req.galaxy.id);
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
