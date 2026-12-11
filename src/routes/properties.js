import { Router } from 'express';
import { propertiesOf } from '../../shared/syntax.js';

/** Properties are read from this many characters at the top of a note, at most. */
export const PROPERTIES_READ = 8_000;

/** The properties page: every star with its sector, tags and the properties at the top of its note. */
export function propertyRoutes({ db, docs }) {
  const router = Router({ mergeParams: true });
  // Only the top of a note that starts with properties is handed over.
  const stars = db.prepare(`SELECT s.id, s.title, s.sector_id AS sectorId, s.updated_at AS updatedAt,
      CASE WHEN substr(s.body, 1, 3) = '---' THEN substr(s.body, 1, ${PROPERTIES_READ}) ELSE '' END AS top,
      (SELECT json_group_array(tag) FROM (SELECT tag FROM star_tags WHERE star_id = s.id ORDER BY position)) AS tags
    FROM stars s WHERE s.galaxy_id = ? ORDER BY s.title COLLATE NOCASE, s.id`);

  router.get('/properties', (req, res) => {
    docs.settle(req.galaxy.id);
    const counts = new Map();
    const list = stars.all(req.galaxy.id).map(({ top, tags, ...star }) => {
      // Keys without minding capitals: "Status" and "status" are one column.
      const properties = Object.fromEntries(Object.entries(propertiesOf(top)).map(([key, value]) => [key.toLowerCase(), value]));
      for (const key of Object.keys(properties)) counts.set(key, (counts.get(key) ?? 0) + 1);
      return { ...star, tags: JSON.parse(tags), properties };
    });
    const keys = [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    res.json({ keys, stars: list });
  });

  return router;
}
