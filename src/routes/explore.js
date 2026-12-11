import { Router } from 'express';
import { mayEdit } from '../access.js';
import { localDate } from '../time.js';
import { cleanTag } from '../../shared/syntax.js';
import { check, HttpError, text } from '../validate.js';

const MAX_RESULTS = 50;
// Around the words that were found. They cannot be in a note, see cleanText() in docs.js.
const FOUND = '\u0002';
const END = '\u0003';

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

/** Finding stars: by their text, by tag and by today's date. */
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

  const born = db.prepare('SELECT id, created_at FROM stars WHERE galaxy_id = ? ORDER BY created_at, id').raw();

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

  /** For the Star Map: the tags of every star that has any, and which stars are linked. */
  router.get('/map', (req, res) => {
    const stars = Map.groupBy(tagsByStar.all(req.galaxy.id), (row) => row.star_id);
    res.json({
      stars: [...stars].map(([id, rows]) => ({ id, tags: rows.map((row) => row.tag) })),
      links: pairs.all({ galaxyId: req.galaxy.id }),
    });
  });

  /** For the timelapse: when each star was made, oldest first, in milliseconds. */
  router.get('/map/timeline', (req, res) => {
    res.json({ stars: born.all(req.galaxy.id).map(([star, at]) => [star, Date.parse(at)]) });
  });

  /** Today's star, which is created when there is none. */
  router.post('/today', (req, res) => {
    const title = localDate(now(), req.user.timezone);
    const found = index.resolverFor(req.galaxy.id).resolve(title);
    if (found) return res.json({ id: found, isNew: false });
    if (!mayEdit(req.galaxy.role)) throw new HttpError(403, 'Nobody has lit a star for today yet, and you can only read this galaxy.');
    const [id] = tree.addAll(req.galaxy.id, req.user.id, [{ path: ['Daily'], title, body: '' }]);
    res.status(201).json({ id, isNew: true });
  });

  return router;
}
