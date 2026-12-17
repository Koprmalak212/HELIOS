import { inTurns } from './turns.js';
import { HttpError } from './validate.js';

export const DELETED_DAYS = 30;
const DAY = 86_400_000;
const MAX_OWNED = 100;
/** Deleted at: the mark of a galaxy that goes for good. It sorts before every date. */
const FOR_GOOD = '0';
const GONE = 'This galaxy is not there any more. Somebody may have restored it, or it was deleted for good.';

/** Its owners: those of its crew, and those of the cluster it is in. */
const OWNED = `g.deleted_at IS NOT NULL AND (
  EXISTS (SELECT 1 FROM crew c WHERE c.galaxy_id = g.id AND c.role = 'owner' AND c.user_id = @userId)
  OR EXISTS (SELECT 1 FROM cluster_members m WHERE m.cluster_id = g.cluster_id AND m.rank = 'owner' AND m.user_id = @userId))`;

/**
 * Galaxies that were deleted, for 30 days. Nothing moves: the galaxy gets a mark, and the reach view, which everything
 * else asks who may open what, leaves it out. So it comes back exactly as it was, with the same documents.
 */
export function deletedGalaxies({ db, docs, live, webhooks, now }) {
  const mark = db.prepare('UPDATE galaxies SET deleted_at = ?, deleted_by = ? WHERE id = ?');
  // Ways in for others than the crew. They do not come back: whoever restores a galaxy may not know of them.
  const waysIn = ['invites', 'api_tokens', 'webhooks', 'public_links'].map((table) => db.prepare(`DELETE FROM ${table} WHERE galaxy_id = ?`));
  const columns = `g.id, g.name, g.deleted_at AS deletedAt, u.display_name AS deletedBy, g.cluster_id AS clusterId, cl.name AS clusterName,
    (SELECT count(*) FROM stars WHERE galaxy_id = g.id) AS stars`;
  const owned = db.prepare(`SELECT ${columns} FROM galaxies g LEFT JOIN users u ON u.id = g.deleted_by LEFT JOIN clusters cl ON cl.id = g.cluster_id
    WHERE ${OWNED} ORDER BY g.deleted_at DESC, g.id DESC`);
  const isOwned = db.prepare(`SELECT g.cluster_id AS clusterId FROM galaxies g WHERE g.id = @galaxyId AND ${OWNED}`);
  const countMine = db.prepare(`SELECT count(*) FROM crew c JOIN galaxies g ON g.id = c.galaxy_id
    WHERE c.user_id = ? AND c.role = 'owner' AND g.cluster_id IS NULL AND g.deleted_at IS NULL`).pluck();
  const unmark = db.prepare('UPDATE galaxies SET deleted_at = NULL, deleted_by = NULL WHERE id = ?');
  const old = db.prepare('SELECT id FROM galaxies WHERE deleted_at < ?').pluck();
  const markForGood = db.prepare('UPDATE galaxies SET deleted_at = ?, cluster_id = NULL WHERE id = ? AND deleted_at IS NOT NULL');
  const forgetCrew = db.prepare('DELETE FROM crew WHERE galaxy_id = ?');
  const nextToGo = db.prepare('SELECT id FROM galaxies WHERE deleted_at = ? ORDER BY id').pluck();
  const starsOf = db.prepare('SELECT id FROM stars WHERE galaxy_id = ?').pluck();
  const removeStar = db.prepare('DELETE FROM stars WHERE id = ?');
  const piecesOf = db.prepare('SELECT id FROM backup_pieces WHERE galaxy_id = ?').pluck();
  const removePiece = db.prepare('DELETE FROM backup_pieces WHERE id = ?');
  const remove = db.prepare('DELETE FROM galaxies WHERE id = ?');
  const markedIn = db.prepare('SELECT id FROM galaxies WHERE cluster_id = ? AND deleted_at IS NOT NULL').pluck();
  const ownersIntoCrew = db.prepare(`INSERT INTO crew (galaxy_id, user_id, role, joined_at)
    SELECT @galaxyId, user_id, 'owner', @at FROM cluster_members WHERE cluster_id = @clusterId AND rank = 'owner'
    ON CONFLICT (galaxy_id, user_id) DO UPDATE SET role = 'owner'`);
  const outOfCluster = db.prepare('UPDATE galaxies SET cluster_id = NULL WHERE id = ?');
  const withoutOwner = db.prepare(`SELECT id FROM galaxies g WHERE deleted_at IS NOT NULL AND cluster_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM crew WHERE galaxy_id = g.id AND role = 'owner')`).pluck();
  const isOwnerless = db.prepare(`SELECT 1 FROM galaxies g WHERE g.id = ? AND g.deleted_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM crew WHERE galaxy_id = g.id AND role = 'owner')
    AND NOT EXISTS (SELECT 1 FROM cluster_members WHERE cluster_id = g.cluster_id AND rank = 'owner')`).pluck();

  const own = (galaxyId, userId) => isOwned.get({ galaxyId, userId }) ?? (() => { throw new HttpError(404, GONE); })();

  /** From here on it has no owner, so nobody can bring back what may be half gone already. */
  const giveUp = db.transaction((galaxyId) => {
    markForGood.run(FOR_GOOD, galaxyId);
    forgetCrew.run(galaxyId);
  });

  /** Removes what was given up. A large galaxy takes seconds, so it goes in turns. A stop halfway is no harm: it goes on at the next start. */
  async function removeAll() {
    let count = 0;
    for (let galaxyId = nextToGo.get(FOR_GOOD); galaxyId !== undefined; galaxyId = nextToGo.get(FOR_GOOD)) {
      // These are nearly all of it. The rest goes with the galaxy itself.
      await inTurns(db, starsOf.all(galaxyId), (id) => removeStar.run(id));
      await inTurns(db, piecesOf.all(galaxyId), (id) => removePiece.run(id));
      remove.run(galaxyId);
      count += 1;
    }
    return count;
  }
  let removing = null;
  function sweep() {
    removing ??= removeAll().finally(() => { removing = null; });
    return removing;
  }

  return {
    giveUp,
    /** Galaxies that were being made from a backup when the server stopped. Only at the start, when nobody is making one. */
    giveUpHalf: () => withoutOwner.all().forEach((galaxyId) => giveUp(galaxyId)),

    remove(galaxyId, userId) {
      // Saved before anybody is sent away: what was typed in the last moment comes back too.
      docs.settle(galaxyId);
      live.endGalaxy(galaxyId);
      db.transaction(() => {
        mark.run(now().toISOString(), userId, galaxyId);
        for (const statement of waysIn) statement.run(galaxyId);
      })();
      webhooks.changed();
    },

    list: (userId) => owned.all({ userId }).map(({ clusterId, clusterName, ...galaxy }) => ({
      ...galaxy,
      cluster: clusterId ? { id: clusterId, name: clusterName } : null,
      expiresAt: new Date(Date.parse(galaxy.deletedAt) + DELETED_DAYS * DAY).toISOString(),
    })),

    restore: db.transaction((galaxyId, userId) => {
      const { clusterId } = own(galaxyId, userId);
      if (!clusterId && countMine.get(userId) >= MAX_OWNED) throw new HttpError(400, `You already own ${MAX_OWNED} galaxies. Delete one first.`);
      unmark.run(galaxyId);
    }),

    /** For good, with everything in it. purge() removes it, and its pictures go with the next cleaning. */
    drop(galaxyId, userId) {
      own(galaxyId, userId);
      giveUp(galaxyId);
    },

    /** Removes what nobody can bring back any more. Resolves to how many galaxies that were. */
    purge() {
      for (const galaxyId of old.all(new Date(now().getTime() - DELETED_DAYS * DAY).toISOString())) giveUp(galaxyId);
      return sweep();
    },

    /** Before a cluster goes: its deleted galaxies stay with the people who own the cluster. */
    leaveCluster(clusterId) {
      for (const galaxyId of markedIn.all(clusterId)) {
        ownersIntoCrew.run({ galaxyId, clusterId, at: now().toISOString() });
        outOfCluster.run(galaxyId);
      }
    },

    ownedBy: (userId) => owned.all({ userId }).map(({ id }) => id),
    /** After an account went: the ones it owned that nobody can bring back any more. */
    dropOwnerless(galaxyIds) {
      for (const galaxyId of galaxyIds) if (isOwnerless.get(galaxyId)) giveUp(galaxyId);
    },
  };
}
