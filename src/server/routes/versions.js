import { Router } from 'express';
import { needs } from '../access.js';
import { check, HttpError, id } from '../validate.js';

/** Earlier texts of a star. */
export function versionRoutes({ db, docs, tree }) {
  const router = Router({ mergeParams: true });
  const COLUMNS = `v.id, v.title, v.reason, v.saved_at AS savedAt,
    (SELECT json_group_array(CASE e.type WHEN 'text' THEN e.value || ' (from a backup)' ELSE coalesce(u.display_name, 'Former member') END)
      FROM json_each(v.edited_by) e LEFT JOIN users u ON e.type = 'integer' AND u.id = e.value) AS people`;
  const list = db.prepare(`SELECT ${COLUMNS}, length(v.body) AS length FROM star_versions v WHERE v.star_id = ? ORDER BY v.id DESC`);
  const find = db.prepare(`SELECT ${COLUMNS}, v.body FROM star_versions v WHERE v.id = ? AND v.star_id = ?`);
  const withPeople = (version) => ({ ...version, people: JSON.parse(version.people) });

  /** The star in this galaxy, or an error. */
  function starOf(req) {
    const star = check({ id: req.params.id }, { id }).id;
    tree.getStar(req.galaxy.id, star);
    return star;
  }
  function versionOf(req, star) {
    const version = find.get(check({ id: req.params.version }, { id }).id, star);
    if (!version) throw new HttpError(404, 'This version could not be found. Only the last hundred automatic versions are kept.');
    return version;
  }

  router.get('/stars/:id/versions', (req, res) => res.json({ versions: list.all(starOf(req)).map(withPeople) }));
  router.get('/stars/:id/versions/:version', (req, res) => res.json({ version: withPeople(versionOf(req, starOf(req))) }));

  /** Keeps the text as it is now. */
  router.post('/stars/:id/versions', needs('editor'), (req, res) => {
    res.json({ isNew: docs.keepVersion(starOf(req), req.user.id, 'manual') });
  });

  /** Puts an earlier text back, for everybody who has the star open too. What it replaces is kept first. */
  router.post('/stars/:id/versions/:version/restore', needs('editor'), (req, res) => {
    const star = starOf(req);
    const { body } = versionOf(req, star);
    docs.keepVersion(star, req.user.id, 'restore');
    docs.replaceText(star, req.user.id, body);
    res.status(204).end();
  });

  return router;
}
