import crypto from 'node:crypto';
import { Router } from 'express';
import { RANKS, ROLE_AT } from '../access.js';
import { clusterPluginRoutes } from './plugins.js';
import { pictureOf } from '../profile-pictures.js';
import { sharedTopics } from '../shared-topics.js';
import { THEME_KEYS } from '../../shared/themes.js';
import { check, email, HttpError, id, oneOf, optional, text } from '../validate.js';

const INVITE_DAYS = 7;
const MAX_OWNED = 100;
const name = text({ max: 80, required: 'Give the cluster a name.' });
const about = text({ max: 300, multiline: true });
const rank = oneOf(RANKS, 'Choose owner, manager or member.');
const invitedRank = oneOf(['manager', 'member'], 'Choose manager or member.');
const LEVEL = { owner: 3, manager: 2, member: 1 };
const NOT_FOUND = 'This cluster could not be found. It may be deleted, or you are not in it.';

/**
 * Clusters: a group of people with galaxies of their own, as an organization on GitHub. Owners run it and own
 * all its galaxies. Managers invite people and add galaxies. Each galaxy says which ranks may open it.
 */
export function clusterRoutes({ db, access, live, webhooks, deleted, now }) {
  const router = Router();
  const at = () => now().toISOString();

  const mine = db.prepare(`SELECT cl.id, cl.name, cl.about, m.rank,
      (SELECT count(*) FROM cluster_members WHERE cluster_id = cl.id) AS members
    FROM cluster_members m JOIN clusters cl ON cl.id = m.cluster_id WHERE m.user_id = ?
    ORDER BY cl.name COLLATE NOCASE, cl.id`);
  const countOwned = db.prepare("SELECT count(*) FROM cluster_members WHERE user_id = ? AND rank = 'owner'").pluck();
  const addCluster = db.prepare('INSERT INTO clusters (name, about, created_at) VALUES (@name, @about, @at)');
  const editCluster = db.prepare('UPDATE clusters SET name = @name, about = @about WHERE id = @id');
  const setTheme = db.prepare('UPDATE clusters SET theme = ? WHERE id = ?');
  const removeCluster = db.prepare('DELETE FROM clusters WHERE id = ?');
  const find = db.prepare(`SELECT cl.id, cl.name, cl.about, cl.theme, cl.created_at AS createdAt, m.rank
    FROM cluster_members m JOIN clusters cl ON cl.id = m.cluster_id WHERE cl.id = ? AND m.user_id = ?`);

  // Only the galaxies this person can open. The others are not even counted, as private repositories on GitHub.
  const galaxiesOf = db.prepare(`SELECT g.id, g.name, g.open_to AS openTo, g.cluster_role AS clusterRole, max(r.rank) AS rank,
      (SELECT count(*) FROM stars WHERE galaxy_id = g.id) AS stars,
      (SELECT count(DISTINCT user_id) FROM reach WHERE galaxy_id = g.id) AS crew,
      (SELECT max(updated_at) FROM stars WHERE galaxy_id = g.id) AS updatedAt
    FROM galaxies g JOIN reach r ON r.galaxy_id = g.id AND r.user_id = @userId
    WHERE g.cluster_id = @clusterId GROUP BY g.id
    ORDER BY coalesce(updatedAt, g.created_at) DESC, g.id DESC`);
  const openTo = db.prepare(`SELECT DISTINCT g.id FROM galaxies g JOIN reach r ON r.galaxy_id = g.id AND r.user_id = @userId
    WHERE g.cluster_id = @clusterId ORDER BY g.id`).pluck();
  const sharedBy = sharedTopics({ db });
  const allGalaxies = db.prepare('SELECT id FROM galaxies WHERE cluster_id = ? AND deleted_at IS NULL').pluck();
  const starGroups = db.prepare(`SELECT s.sector_id AS sectorId, (SELECT count(*) FROM star_links WHERE to_id = s.id) AS links
    FROM stars s WHERE s.galaxy_id = ? ORDER BY s.id LIMIT 300`);
  // A few galaxies for the picture of a cluster in the list.
  const someGalaxies = db.prepare(`SELECT g.id, (SELECT count(*) FROM stars WHERE galaxy_id = g.id) AS stars
    FROM galaxies g WHERE g.cluster_id = @clusterId
      AND EXISTS (SELECT 1 FROM reach r WHERE r.galaxy_id = g.id AND r.user_id = @userId)
    ORDER BY stars DESC, g.id LIMIT 7`);
  const countOpen = db.prepare(`SELECT count(*) FROM galaxies g WHERE g.cluster_id = @clusterId
    AND EXISTS (SELECT 1 FROM reach r WHERE r.galaxy_id = g.id AND r.user_id = @userId)`).pluck();

  const membersOf = db.prepare(`SELECT u.id, u.display_name AS name, u.email, u.color, ${pictureOf('u')} AS picture, m.rank, m.joined_at AS joinedAt
    FROM cluster_members m JOIN users u ON u.id = m.user_id WHERE m.cluster_id = ?
    ORDER BY CASE m.rank WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END, u.display_name COLLATE NOCASE, u.id`);
  const rankOf = db.prepare('SELECT rank FROM cluster_members WHERE cluster_id = ? AND user_id = ?').pluck();
  const addMember = db.prepare('INSERT INTO cluster_members (cluster_id, user_id, rank, joined_at) VALUES (?, ?, ?, ?)');
  const setRank = db.prepare('UPDATE cluster_members SET rank = ? WHERE cluster_id = ? AND user_id = ?');
  const removeMember = db.prepare('DELETE FROM cluster_members WHERE cluster_id = ? AND user_id = ?');
  const otherOwners = db.prepare("SELECT count(*) FROM cluster_members WHERE cluster_id = ? AND rank = 'owner' AND user_id <> ?").pluck();
  // Leaving a cluster is leaving its galaxies, also the ones made in it.
  const leaveCrews = db.prepare('DELETE FROM crew WHERE user_id = ? AND galaxy_id IN (SELECT id FROM galaxies WHERE cluster_id = ?)');

  // Managers only see and withdraw invites for members: with the link of an owner's invite for a manager, they could
  // make managers after all.
  const invitesOf = db.prepare(`SELECT id, token, email, rank, expires_at AS expiresAt FROM cluster_invites
    WHERE cluster_id = @clusterId AND expires_at > @at AND (@isOwner OR rank = 'member') ORDER BY id DESC`);
  const countInvites = db.prepare('SELECT count(*) FROM cluster_invites WHERE cluster_id = ? AND expires_at > ?').pluck();
  const addInvite = db.prepare(`INSERT INTO cluster_invites (token, cluster_id, email, rank, invited_by, created_at, expires_at)
    VALUES (@token, @clusterId, @email, @rank, @userId, @at, @expiresAt)`);
  const removeInvite = db.prepare('DELETE FROM cluster_invites WHERE id = ? AND cluster_id = ?');
  const withdrawInvite = db.prepare(`DELETE FROM cluster_invites WHERE id = @inviteId AND cluster_id = @clusterId
    AND (@isOwner OR rank = 'member')`);
  const findInvite = db.prepare(`SELECT i.id, i.cluster_id AS clusterId, i.rank, cl.name AS cluster, u.display_name AS invitedBy,
      (SELECT count(*) FROM cluster_members WHERE cluster_id = i.cluster_id) AS members
    FROM cluster_invites i JOIN clusters cl ON cl.id = i.cluster_id LEFT JOIN users u ON u.id = i.invited_by
    WHERE i.token = ? AND i.expires_at > ?`);

  /** Everything the cluster's galaxies hand out follows who is in it, and as what. */
  function afterChange(clusterId) {
    let isWebhookGone = false;
    for (const galaxyId of allGalaxies.all(clusterId)) {
      isWebhookGone = access.forgetLost(galaxyId) || isWebhookGone;
      live.recheck(galaxyId);
      live.tell(galaxyId, { type: 'crew' });
    }
    if (isWebhookGone) webhooks.changed();
  }

  router.get('/clusters', (req, res) => {
    res.json({
      clusters: mine.all(req.user.id).map((cluster) => {
        const where = { clusterId: cluster.id, userId: req.user.id };
        return {
          ...cluster,
          galaxies: countOpen.get(where),
          pictures: someGalaxies.all(where).map((galaxy) => ({ ...galaxy, picture: starGroups.all(galaxy.id).slice(0, 120) })),
        };
      }),
    });
  });

  router.post('/clusters', (req, res) => {
    const input = check(req.body, { name, about });
    if (countOwned.get(req.user.id) >= MAX_OWNED) throw new HttpError(400, `You already own ${MAX_OWNED} clusters. Delete one first.`);
    const clusterId = db.transaction(() => {
      const made = Number(addCluster.run({ ...input, about: input.about ?? '', at: at() }).lastInsertRowid);
      addMember.run(made, req.user.id, 'owner', at());
      return made;
    })();
    res.status(201).json({ cluster: find.get(clusterId, req.user.id) });
  });

  /* Joining, with a link, as for a galaxy. */

  function invite(token) {
    const found = typeof token === 'string' && token.length < 100 ? findInvite.get(token, at()) : undefined;
    if (!found) throw new HttpError(404, 'This invite does not work any more. It was used, withdrawn or is older than a week. Ask for a new link.');
    return found;
  }

  router.get('/cluster-invites/:token', (req, res) => {
    const { clusterId, cluster, rank: invitedAs, invitedBy, members } = invite(req.params.token);
    const isMember = Boolean(rankOf.get(clusterId, req.user.id));
    res.json({ cluster, rank: invitedAs, invitedBy, members, isMember, clusterId: isMember ? clusterId : null });
  });

  router.post('/cluster-invites/:token/accept', (req, res) => {
    const clusterId = db.transaction(() => {
      const found = invite(req.params.token);
      if (rankOf.get(found.clusterId, req.user.id)) return found.clusterId;
      addMember.run(found.clusterId, req.user.id, found.rank, at());
      removeInvite.run(found.id, found.clusterId);
      return found.clusterId;
    })();
    afterChange(clusterId);
    res.json({ cluster: find.get(clusterId, req.user.id) });
  });

  /* One cluster */

  const one = Router({ mergeParams: true });
  router.use('/clusters/:cluster', (req, res, next) => {
    const clusterId = Number(req.params.cluster);
    req.cluster = Number.isSafeInteger(clusterId) && clusterId > 0 ? find.get(clusterId, req.user.id) : undefined;
    // The same answer whether it does not exist or is somebody else's.
    if (!req.cluster) throw new HttpError(404, NOT_FOUND);
    next();
  }, one);

  const needs = (least, message) => (req, res, next) => {
    if (LEVEL[req.cluster.rank] < LEVEL[least]) throw new HttpError(403, message);
    next();
  };
  const ownersOnly = needs('owner', 'Only an owner of this cluster can do that.');
  one.use(clusterPluginRoutes({ db, live, now }));

  one.get('/', (req, res) => {
    const galaxies = galaxiesOf.all({ clusterId: req.cluster.id, userId: req.user.id }).map(({ rank: reach, ...galaxy }) => ({
      ...galaxy, role: ROLE_AT[reach], picture: starGroups.all(galaxy.id),
    }));
    res.json({ cluster: req.cluster, galaxies, members: membersOf.all(req.cluster.id).length });
  });

  // For the Cluster Map: what its galaxies have in common, of the ones this person can open.
  one.get('/shared', (req, res) => {
    res.json({ pairs: sharedBy(openTo.all({ clusterId: req.cluster.id, userId: req.user.id })) });
  });

  one.put('/', ownersOnly, (req, res) => {
    const input = check(req.body, { name, about });
    editCluster.run({ ...input, about: input.about ?? '', id: req.cluster.id });
    for (const galaxyId of allGalaxies.all(req.cluster.id)) live.tell(galaxyId, { type: 'tree' });
    res.json({ cluster: find.get(req.cluster.id, req.user.id) });
  });

  // For everybody in it, on its pages and in the galaxies that have no theme of their own.
  one.put('/theme', ownersOnly, (req, res) => {
    const { theme } = check(req.body, { theme: optional(oneOf(THEME_KEYS, 'Choose one of the themes.')) });
    setTheme.run(theme, req.cluster.id);
    for (const galaxyId of allGalaxies.all(req.cluster.id)) live.tell(galaxyId, { type: 'styles' });
    res.json({ cluster: find.get(req.cluster.id, req.user.id) });
  });

  one.delete('/', ownersOnly, (req, res) => {
    const left = allGalaxies.all(req.cluster.id).length;
    if (left) {
      throw new HttpError(409, `This cluster still has ${left === 1 ? 'a galaxy' : `${left} galaxies`}. Take ${left === 1 ? 'it' : 'them'} out of the cluster or delete ${left === 1 ? 'it' : 'them'} first.`);
    }
    db.transaction(() => {
      deleted.leaveCluster(req.cluster.id);
      removeCluster.run(req.cluster.id);
    })();
    res.status(204).end();
  });

  one.get('/members', (req, res) => {
    const mayInvite = LEVEL[req.cluster.rank] >= LEVEL.manager;
    res.json({
      members: membersOf.all(req.cluster.id).map((member) => ({
        ...member,
        // As in a crew: addresses for those who run it, and for oneself.
        email: mayInvite || member.id === req.user.id ? member.email : undefined,
        isYou: member.id === req.user.id,
      })),
      invites: mayInvite ? invitesOf.all({ clusterId: req.cluster.id, at: at(), isOwner: Number(req.cluster.rank === 'owner') }) : [],
    });
  });

  function member(req) {
    const userId = check(req.params, { user: id }).user;
    const current = rankOf.get(req.cluster.id, userId);
    if (!current) throw new HttpError(404, 'This person is not in the cluster any more.');
    return { userId, current };
  }
  const needsOwnerLeft = (clusterId, userId, message) => {
    if (!otherOwners.get(clusterId, userId)) throw new HttpError(400, message);
  };

  one.put('/members/:user', ownersOnly, (req, res) => {
    const { userId, current } = member(req);
    const input = check(req.body, { rank });
    if (current === 'owner' && input.rank !== 'owner') {
      needsOwnerLeft(req.cluster.id, userId, 'A cluster needs an owner. Make somebody else owner first.');
    }
    setRank.run(input.rank, req.cluster.id, userId);
    afterChange(req.cluster.id);
    res.json({ rank: input.rank });
  });

  // Everybody can leave. Owners can remove anybody, and managers can remove members.
  one.delete('/members/:user', (req, res) => {
    const { userId, current } = member(req);
    if (userId !== req.user.id) {
      const mayRemove = req.cluster.rank === 'owner' || (req.cluster.rank === 'manager' && current === 'member');
      if (!mayRemove) throw new HttpError(403, req.cluster.rank === 'manager' ? 'Managers can remove members, but not other managers or owners.' : 'Only owners and managers of this cluster can remove people.');
    }
    if (current === 'owner') needsOwnerLeft(req.cluster.id, userId, 'You are the only owner. Make somebody else owner first, or delete the cluster.');
    db.transaction(() => {
      removeMember.run(req.cluster.id, userId);
      leaveCrews.run(userId, req.cluster.id);
    })();
    afterChange(req.cluster.id);
    res.status(204).end();
  });

  one.post('/invites', needs('manager', 'Only owners and managers of this cluster can invite people.'), (req, res) => {
    const input = check(req.body, { email, rank: invitedRank });
    if (input.rank === 'manager' && req.cluster.rank !== 'owner') throw new HttpError(403, 'Only an owner can invite a manager. Invite them as a member.');
    if (countInvites.get(req.cluster.id, at()) >= 100) throw new HttpError(400, 'There are 100 open invites already. Withdraw some first.');
    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(now().getTime() + INVITE_DAYS * 86_400_000).toISOString();
    const { lastInsertRowid } = addInvite.run({ ...input, token, clusterId: req.cluster.id, userId: req.user.id, at: at(), expiresAt });
    res.status(201).json({ invite: { id: Number(lastInsertRowid), token, ...input, expiresAt } });
  });

  one.delete('/invites/:invite', needs('manager', 'Only owners and managers of this cluster can withdraw invites.'), (req, res) => {
    const { invite: inviteId } = check(req.params, { invite: id });
    const isOwner = Number(req.cluster.rank === 'owner');
    if (!withdrawInvite.run({ inviteId, clusterId: req.cluster.id, isOwner }).changes) throw new HttpError(404, 'This invite was already used or withdrawn.');
    res.status(204).end();
  });

  return router;
}
