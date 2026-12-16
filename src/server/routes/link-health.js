import { Router } from 'express';
import { periodOf } from '../../shared/periods.js';
import { targetKey } from '../../shared/syntax.js';

/** Rows in each list, at most. The totals count all of them. */
export const MAX_HEALTH = 300;
/** Stars named with a broken link, at most. */
const MAX_FROM = 8;
/** Notes that are read to find out how a target was written. */
const READ = 3;
// Where a link may start, with its target. Which of them are links is known already: only the spelling is wanted here.
const TARGET = /\[\[([^[\]\n|#]+)|\]\(([^()\s<>]+?\.md)(?=[#)])/g;

const decoded = (target) => {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
};

/** Link health: links that lead nowhere, stars that no link reaches, and titles that more than one star has. */
export function linkHealthRoutes({ db, docs }) {
  const router = Router({ mergeParams: true });
  const missing = db.prepare(`SELECT l.target, l.from_id FROM star_links l JOIN stars s ON s.id = l.from_id
    WHERE s.galaxy_id = ? AND l.to_id IS NULL ORDER BY s.title COLLATE NOCASE, s.id`).raw();
  // Not tied to another star, as on the Star Map: a link to itself, or to a star that is not there, does not count.
  const orphans = db.prepare(`SELECT s.id FROM stars s WHERE s.galaxy_id = ?
    AND NOT EXISTS (SELECT 1 FROM star_links l WHERE l.from_id = s.id AND l.to_id IS NOT NULL AND l.to_id <> s.id)
    AND NOT EXISTS (SELECT 1 FROM star_links l WHERE l.to_id = s.id AND l.from_id <> s.id)
    ORDER BY s.title COLLATE NOCASE, s.id`).pluck();
  const shared = db.prepare('SELECT json_group_array(id) FROM stars WHERE galaxy_id = ? GROUP BY title_key HAVING count(*) > 1 ORDER BY title_key').pluck();
  const textOf = db.prepare('SELECT title, body FROM stars WHERE id = ?');

  /** How the targets were written, with capitals when anybody used them. star_links only has them folded. */
  function asWritten(rows) {
    const written = new Map();
    const asked = Map.groupBy(rows.flatMap(({ target, from }) => from.slice(0, READ).map((star) => ({ target, star }))), ({ star }) => star);
    for (const [star, of] of asked) {
      const wanted = new Set(of.map(({ target }) => target));
      for (const [, wiki, file] of textOf.get(star).body.matchAll(TARGET)) {
        const target = wiki?.replace(/\\$/, '').trim() ?? decoded(file);
        const key = targetKey(target);
        if (wanted.has(key) && (written.get(key) ?? key) === key) written.set(key, target);
      }
    }
    return written;
  }

  router.get('/link-health', (req, res) => {
    const galaxyId = req.galaxy.id;
    docs.settle(galaxyId);
    // A daily star that links to tomorrow is not a mistake: the star of a day, a week or a month comes when it is time.
    const broken = [...Map.groupBy(missing.all(galaxyId).filter(([target]) => !periodOf(target.toUpperCase())), ([target]) => target)].map(([target, rows]) => ({ target, from: rows.map(([, from]) => from) }))
      .sort((a, b) => b.from.length - a.from.length || (a.target < b.target ? -1 : 1));
    const shown = broken.slice(0, MAX_HEALTH);
    const written = asWritten(shown);
    const alone = orphans.all(galaxyId);
    const titles = shared.all(galaxyId);
    res.json({
      broken: { total: broken.length, links: shown.map(({ target, from }) => ({ target: written.get(target) ?? target, stars: from.slice(0, MAX_FROM), count: from.length })) },
      orphans: { total: alone.length, stars: alone.slice(0, MAX_HEALTH) },
      duplicates: {
        total: titles.length,
        titles: titles.slice(0, MAX_HEALTH).map((ids) => JSON.parse(ids).sort((a, b) => a - b)).map((stars) => ({ title: textOf.get(stars[0]).title, stars })),
      },
    });
  });

  return router;
}
