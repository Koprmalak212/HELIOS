import { dateTarget, normalTarget, parseNote } from '../public/js/note-syntax.js';

const TEXT_FIELDS = ['intention', 'win', 'note'];
const tokens = (entry) => TEXT_FIELDS.flatMap((name) => parseNote(entry[name]));

/** Finds what a [[target]] points to among one user's entries. */
function resolver(entries) {
  const byDay = new Map();
  const byTitle = new Map();
  // Oldest first, so when two notes share a title the newest one wins.
  for (const entry of entries) {
    byDay.set(`${entry.date} ${entry.kind}`, entry);
    if (entry.title) byTitle.set(normalTarget(entry.title), entry);
  }
  return (target) => {
    const day = dateTarget(target);
    if (!day) return byTitle.get(normalTarget(target));
    if (day.kind) return byDay.get(`${day.date} ${day.kind}`);
    return byDay.get(`${day.date} evening`) ?? byDay.get(`${day.date} morning`);
  };
}

/**
 * Tags and links are derived from note text. After any change all of a user's links are
 * worked out again: a new note can complete links that were written before it existed.
 */
export function noteIndex(db) {
  const entriesOf = db.prepare('SELECT id, date, kind, title, intention, win, note FROM entries WHERE user_id = ? ORDER BY date, kind DESC');
  const clearLinks = db.prepare('DELETE FROM links WHERE from_entry_id IN (SELECT id FROM entries WHERE user_id = ?)');
  const addLink = db.prepare('INSERT OR IGNORE INTO links (from_entry_id, to_entry_id) VALUES (?, ?)');
  const clearTags = db.prepare('DELETE FROM tags WHERE user_id = ?');
  const addTag = db.prepare(`INSERT INTO tags (user_id, name) VALUES (?, ?)
    ON CONFLICT (user_id, name) DO UPDATE SET name = excluded.name RETURNING id`);
  const tagEntry = db.prepare('INSERT OR IGNORE INTO entry_tags (entry_id, tag_id) VALUES (?, ?)');

  /** Call inside the transaction that changed the entries. */
  function rebuild(userId) {
    const entries = entriesOf.all(userId);
    const resolve = resolver(entries);
    clearLinks.run(userId);
    clearTags.run(userId);
    for (const entry of entries) {
      for (const token of tokens(entry)) {
        if (token.type === 'tag') tagEntry.run(entry.id, addTag.get(userId, token.name).id);
        if (token.type !== 'link') continue;
        const target = resolve(token.target);
        if (target && target.id !== entry.id) addLink.run(entry.id, target.id);
      }
    }
  }

  return { rebuild };
}

/** For showing entries: where their [[links]] go, and which entries link to them. */
export function linkReader(db) {
  // CROSS JOIN makes SQLite start from the links. Left to choose, it reads all of the user's
  // entries for each entry, which makes a large export take seconds.
  const outgoing = db.prepare(`SELECT t.id, t.date, t.kind, t.title FROM links l
    CROSS JOIN entries f ON f.id = l.from_entry_id CROSS JOIN entries t ON t.id = l.to_entry_id
    WHERE f.id = @id AND f.user_id = @userId AND t.user_id = @userId ORDER BY t.date, t.kind DESC`);
  const incoming = db.prepare(`SELECT f.id, f.date, f.kind, f.title FROM links l
    CROSS JOIN entries f ON f.id = l.from_entry_id CROSS JOIN entries t ON t.id = l.to_entry_id
    WHERE t.id = @id AND t.user_id = @userId AND f.user_id = @userId ORDER BY f.date DESC, f.kind`);

  return (entry, userId) => {
    const resolve = resolver(outgoing.all({ id: entry.id, userId }));
    const links = {};
    for (const token of tokens(entry)) {
      if (token.type !== 'link') continue;
      const target = resolve(token.target);
      if (target) links[token.target] = { date: target.date, kind: target.kind };
    }
    return {
      links,
      backlinks: incoming.all({ id: entry.id, userId }).map(({ date, kind, title }) => ({ date, kind, title })),
    };
  };
}
