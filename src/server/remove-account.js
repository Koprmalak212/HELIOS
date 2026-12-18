import { userSessions } from './accounts.js';

/**
 * Deleting an account, as somebody does in Settings and a super admin does on the admin page: what keeps it here,
 * and taking it away. It leaves every galaxy and cluster; galaxies and clusters that nobody else is in go with it.
 */
export function accountRemover({ db, live, webhooks, deleted, purgeDeleted, profilePictures }) {
  const sessions = userSessions(db);
  const removeUser = db.prepare('DELETE FROM users WHERE id = ?');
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

  return {
    /**
     * What keeps the account here, by name, so that whoever asks can say it in their own words. Empty lists, and no
     * isLastSuperAdmin, mean that it can go.
     */
    obstacles(userId) {
      return {
        // Nobody could choose the admins any more.
        isLastSuperAdmin: typeOf.get(userId) === 'superadmin' && !otherSuperAdmins.get(userId),
        galaxies: lastOwnerOf.all({ userId }),
        clusters: lastClusterOwnerOf.all({ userId }),
        filledClusters: aloneIn.all(userId).filter((cluster) => cluster.galaxies).map(({ name }) => name),
      };
    },

    /** Takes the account away, once nothing keeps it here. */
    remove(userId) {
      const alone = aloneIn.all(userId);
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
    },
  };
}
