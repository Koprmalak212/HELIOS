import { Router } from 'express';
import { cleanTag, propertiesOf } from '../../shared/syntax.js';
import { check, text } from '../validate.js';
import { PROPERTIES_READ } from './properties.js';

const MAX_RESULTS = 50;
// Around the words that were found. They cannot be in a note, see cleanText() in docs.js.
const FOUND = '\u0002';
const END = '\u0003';

/** Properties in which a note says when it was written, as Obsidian and other apps keep them, the most telling first. */
const MADE = ['created', 'date created', 'created at', 'created_at', 'creation date', 'date'];

/**
 * When a star was made: when it came into HELIOS, or earlier when its note says so, as a note brought in from another
 * app does. Only a date counts, as 2024-05-06 or 2024-05-06T21:58, never a date after it came here.
 */
function madeAt(createdAt, top) {
  const here = Date.parse(createdAt);
  if (!top) return here;
  const properties = Object.fromEntries(Object.entries(propertiesOf(top)).map(([key, value]) => [key.toLowerCase(), value]));
  for (const key of MADE) {
    const value = properties[key];
    const at = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? Date.parse(value) : NaN;
    if (Number.isFinite(at)) return Math.min(here, at);
  }
  return here;
}

const query = text({ max: 200 });
const tag = text({ max: 60, required: 'Choose a tag.' });

/** Every word has to occur, and the last letters of each may be missing. Quotes keep the words from being FTS5 syntax. */
const matchFor = (words) => words.match(/[\p{L}\p{N}\p{M}]+/gu)?.map((word) => `"${word}"*`).join(' ');

/** The text around the words as pieces, so that the page can mark what was found. */
const pieces = (snippet) => snippet.replace(/!?\[\[|\]\]/g, '').split(FOUND).flatMap((part, i) => {
  if (!i) return [{ text: part }];
  const [found, rest] = part.split(END);
  return [{ text: found, isFound: true }, { text: rest }];
}).filter((piece) => piece.text);

/** Finding stars: by their text and by tag. Today's star is in daily.js. */
export function exploreRoutes({ db, docs, index, tree, now }) {
  const router = Router({ mergeParams: true });
  const search = db.prepare(`SELECT s.id, snippet(star_search, 1, '${FOUND}', '${END}', '…', 24) AS snippet
    FROM star_search JOIN stars s ON s.id = star_search.rowid
    WHERE star_search MATCH ? AND s.galaxy_id = ? ORDER BY bm25(star_search, 10, 1), s.title COLLATE NOCASE LIMIT ${MAX_RESULTS + 1}`);
  const tags = db.prepare(`SELECT t.tag, count(*) AS stars FROM star_tags t JOIN stars s ON s.id = t.star_id
    WHERE s.galaxy_id = ? GROUP BY t.tag ORDER BY t.tag`);
  const tagged = db.prepare(`SELECT DISTINCT s.id FROM star_tags t JOIN stars s ON s.id = t.star_id
    WHERE s.galaxy_id = @galaxyId AND (t.tag = @tag OR substr(t.tag, 1, length(@tag) + 1) = @tag || '/')`).pluck();

  const tagsByStar = db.prepare('SELECT t.star_id, t.tag FROM star_tags t JOIN stars s ON s.id = t.star_id WHERE s.galaxy_id = ? ORDER BY t.star_id, t.position');
  // A line on the map has no direction. Both ends are in this galaxy, because links never leave it.
  const pairs = db.prepare(`SELECT DISTINCT min(l.from_id, l.to_id), max(l.from_id, l.to_id) FROM star_links l
    JOIN stars s ON s.id = l.from_id JOIN stars t ON t.id = l.to_id
    WHERE s.galaxy_id = @galaxyId AND t.galaxy_id = @galaxyId AND l.from_id <> l.to_id ORDER BY 1, 2`).raw();

  const born = db.prepare(`SELECT id, created_at, CASE WHEN substr(body, 1, 3) = '---' THEN substr(body, 1, ${PROPERTIES_READ}) ELSE '' END
    FROM stars WHERE galaxy_id = ?`).raw();
  const lastChanges = db.prepare('SELECT id, updated_at FROM stars WHERE galaxy_id = ? ORDER BY id').raw();

  router.get('/search', (req, res) => {
    const { q } = check(req.query, { q: query });
    const match = matchFor(q ?? '');
    if (!match) return res.json({ results: [], hasMore: false });
    docs.settle(req.galaxy.id);
    const found = search.all(match, req.galaxy.id);
    res.json({
      results: found.slice(0, MAX_RESULTS).map((star) => ({ id: star.id, snippet: pieces(star.snippet) })),
      hasMore: found.length > MAX_RESULTS,
    });
  });

  router.get('/tags', (req, res) => res.json({ tags: tags.all(req.galaxy.id) }));

  /** The stars with this tag or one below it: #moon also finds #moon/ice. */
  router.get('/tagged', (req, res) => {
    const input = check(req.query, { tag });
    res.json({ stars: tagged.all({ galaxyId: req.galaxy.id, tag: cleanTag(input.tag) ?? '' }) });
  });

  /** For the Star Map: the tags of every star that has any, which stars are linked, and when each star last changed. */
  router.get('/map', (req, res) => {
    const stars = Map.groupBy(tagsByStar.all(req.galaxy.id), (row) => row.star_id);
    res.json({
      stars: [...stars].map(([id, rows]) => ({ id, tags: rows.map((row) => row.tag) })),
      links: pairs.all({ galaxyId: req.galaxy.id }),
      changed: lastChanges.all(req.galaxy.id).map(([star, at]) => [star, Date.parse(at)]),
    });
  });

  /** For the timelapse: when each star was made, oldest first, in milliseconds. */
  router.get('/map/timeline', (req, res) => {
    docs.settle(req.galaxy.id);
    const stars = born.all(req.galaxy.id).map(([star, at, top]) => [star, madeAt(at, top)]);
    res.json({ stars: stars.sort((a, b) => a[1] - b[1] || a[0] - b[0]) });
  });

  return router;
}
