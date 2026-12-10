import { Router } from 'express';
import { normalTag } from '../../public/js/note-syntax.js';
import { check, text } from '../validate.js';

const LIMIT = 100;
const SEARCHED = "fold(concat_ws(' ', e.title, e.intention, e.win, e.note, v.title))";
const TAGGED = `EXISTS (SELECT 1 FROM entry_tags et JOIN tags t ON t.id = et.tag_id
  WHERE et.entry_id = e.id AND t.user_id = e.user_id AND t.name = ?)`;

export function noteRoutes({ db }) {
  const router = Router();
  const tagsOf = db.prepare(`SELECT t.name FROM tags t JOIN entry_tags et ON et.tag_id = t.id
    WHERE et.entry_id = ? AND t.user_id = ? ORDER BY t.name`).pluck();
  const allTags = db.prepare(`SELECT t.name, COUNT(*) AS count FROM tags t JOIN entry_tags et ON et.tag_id = t.id
    WHERE t.user_id = ? GROUP BY t.id ORDER BY count DESC, t.name`);
  const allTitles = db.prepare(`SELECT title, date FROM entries
    WHERE user_id = ? AND title IS NOT NULL ORDER BY date DESC LIMIT 500`);

  /** Every word has to occur somewhere in the note. Words that start with # are tags. */
  router.get('/search', (req, res) => {
    const { q } = check(req.query, { q: text({ max: 200 }) });
    const terms = (q ?? '').split(' ').filter((term) => term && term !== '#').slice(0, 12);
    const tags = terms.filter((term) => term.startsWith('#')).map((term) => normalTag(term.slice(1)));
    const words = terms.filter((term) => !term.startsWith('#'));
    const rows = db.prepare(`SELECT e.id, e.date, e.kind, e.title, e.intention, e.win, e.note, v.title AS event
      FROM entries e LEFT JOIN events v ON v.id = e.event_id AND v.user_id = e.user_id
      WHERE e.user_id = ? AND coalesce(e.title, e.intention, e.win, e.note) IS NOT NULL
      ${words.map(() => `AND instr(${SEARCHED}, fold(?)) > 0`).join(' ')}
      ${tags.map(() => `AND ${TAGGED}`).join(' ')}
      ORDER BY e.date DESC, e.kind LIMIT ${LIMIT + 1}`).all(req.user.id, ...words, ...tags);
    res.json({
      words,
      more: rows.length > LIMIT,
      results: rows.slice(0, LIMIT).map(({ id, ...note }) => ({ ...note, tags: tagsOf.all(id, req.user.id) })),
    });
  });

  router.get('/tags', (req, res) => {
    res.json({ tags: allTags.all(req.user.id) });
  });

  router.get('/titles', (req, res) => {
    res.json({ titles: allTitles.all(req.user.id) });
  });

  return router;
}
