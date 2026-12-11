import { Router } from 'express';

/** A break this long starts a new visit. A shorter one, as when looking at another tab, does not. */
export const VISIT_GAP = 60 * 60_000;
/** Stars listed at most; the count says how many there are. */
export const MAX_LISTED = 50;

/**
 * "Since you were last here": the stars that others changed or made since the end of your last visit, who did it,
 * and the version from before, to compare with. A browser says when you arrive and when you leave.
 */
export function visitRoutes({ db, now }) {
  const router = Router({ mergeParams: true });
  const get = db.prepare('SELECT since, seen_at AS seenAt FROM visits WHERE user_id = ? AND galaxy_id = ?');
  const put = db.prepare(`INSERT INTO visits (user_id, galaxy_id, since, seen_at) VALUES (@user, @galaxy, @since, @at)
    ON CONFLICT (user_id, galaxy_id) DO UPDATE SET since = @since, seen_at = @at`);
  const seen = db.prepare('UPDATE visits SET seen_at = ? WHERE user_id = ? AND galaxy_id = ?');
  // A star counts unless you are the only one who changed it since then. Who changed it: whoever wrote in the
  // versions kept since, the last to change it, and whoever made it, when that was since. Nobody known counts too.
  const byOthers = `FROM stars s WHERE s.galaxy_id = @galaxy AND s.updated_at > @since AND NOT (
      (s.updated_by = @user OR (s.created_at > @since AND s.created_by = @user)
        OR EXISTS (SELECT 1 FROM star_versions v, json_each(v.edited_by) j WHERE v.star_id = s.id AND v.saved_at > @since AND j.value = @user))
      AND coalesce(s.updated_by, @user) = @user
      AND (s.created_at <= @since OR coalesce(s.created_by, @user) = @user)
      AND NOT EXISTS (SELECT 1 FROM star_versions v, json_each(v.edited_by) j WHERE v.star_id = s.id AND v.saved_at > @since AND j.value <> @user))`;
  const counted = db.prepare(`SELECT count(*) ${byOthers}`).pluck();
  // Only the stars that are listed are read in full.
  const changed = db.prepare(`SELECT id, title, sector_id AS sectorId, body, created_at AS createdAt, created_by AS createdBy,
      updated_at AS updatedAt, updated_by AS updatedBy
    ${byOthers} ORDER BY s.updated_at DESC, s.id DESC LIMIT ${MAX_LISTED}`);
  const editors = db.prepare(`SELECT DISTINCT j.value FROM star_versions v, json_each(v.edited_by) j
    WHERE v.star_id = ? AND v.saved_at > ?`).pluck();
  const before = db.prepare(`SELECT id, body FROM star_versions WHERE star_id = ? AND saved_at <= ?
    ORDER BY saved_at DESC, id DESC LIMIT 1`);
  const names = db.prepare('SELECT id, display_name AS name FROM users WHERE id IN (SELECT value FROM json_each(?))');

  /** How many stars others changed since the start of this visit. */
  function count(userId, galaxyId) {
    const since = get.get(userId, galaxyId)?.since;
    return since ? counted.get({ galaxy: galaxyId, since, user: userId }) : 0;
  }

  /** What others did since the start of this visit, newest first: how many, and the first of them in full. */
  function news(userId, galaxyId) {
    const since = get.get(userId, galaxyId)?.since;
    if (!since) return { since: null, stars: [] };
    const stars = [];
    for (const star of changed.all({ galaxy: galaxyId, since, user: userId })) {
      const isNew = star.createdAt > since;
      const people = new Set([...editors.all(star.id, since), star.updatedBy, isNew ? star.createdBy : null]);
      people.delete(null);
      people.delete(userId);
      const old = isNew ? null : before.get(star.id, since);
      stars.push({ ...star, isNew, people: [...people], before: old?.id ?? null, isTextChanged: isNew || old?.body !== star.body });
    }
    // The names of everybody at once. Somebody without an account any more is a former member.
    const known = new Map(names.all(JSON.stringify([...new Set(stars.flatMap((star) => star.people))])).map((one) => [one.id, one.name]));
    return {
      since,
      count: count(userId, galaxyId),
      stars: stars.map(({ body, createdBy, updatedBy, people, ...star }) => ({
        ...star,
        people: people.length ? [...new Set(people.map((one) => known.get(one) ?? 'Former member'))] : ['Former member'],
      })),
    };
  }

  // Arriving: after a break of an hour or more, a new visit starts where the last one ended.
  router.post('/visit', (req, res) => {
    const at = now();
    const last = get.get(req.user.id, req.galaxy.id);
    const since = !last ? at.toISOString() : at - new Date(last.seenAt) >= VISIT_GAP ? last.seenAt : last.since;
    put.run({ user: req.user.id, galaxy: req.galaxy.id, since, at: at.toISOString() });
    res.json({ since, count: count(req.user.id, req.galaxy.id) });
  });

  // Leaving, or looking at something else.
  router.post('/visit/left', (req, res) => {
    seen.run(now().toISOString(), req.user.id, req.galaxy.id);
    res.status(204).end();
  });

  // "Mark all as seen".
  router.post('/visit/done', (req, res) => {
    const at = now().toISOString();
    put.run({ user: req.user.id, galaxy: req.galaxy.id, since: at, at });
    res.status(204).end();
  });

  router.get('/since', (req, res) => {
    const { since, count, stars } = news(req.user.id, req.galaxy.id);
    res.json({ since, count: count ?? 0, stars });
  });

  return router;
}
