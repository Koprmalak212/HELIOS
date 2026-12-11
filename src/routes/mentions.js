import { Router } from 'express';
import { findMentions, nameKey, propertiesOf } from '../../shared/syntax.js';
import { needs } from '../access.js';
import { MAX_TEXT } from '../docs.js';
import { PROPERTIES_READ } from './properties.js';
import { check, HttpError, id, number, optional } from '../validate.js';

/** Stars listed at a time, and mentions shown of each. */
export const MAX_MENTION_STARS = 50;
export const MAX_MENTIONS = 20;
/** Aliases of a star that count as its name, besides its title. */
export const MAX_ALIASES = 10;
const MAX_CANDIDATES = 2000;
/** Characters of other notes read for one list: the rest waits for "more", so one request cannot hold up the server. */
export const MENTIONS_READ = 2_000_000;
const AROUND = 60;

/** The title and the aliases in the properties. An alias that could not be the text of a link is left out. */
function namesOf(star) {
  const { aliases = [], alias = [] } = Object.fromEntries(Object.entries(propertiesOf(star.body.slice(0, PROPERTIES_READ))).map(([key, value]) => [key.toLowerCase(), value]));
  const more = [aliases, alias].flat().filter((name) => name && !/[[\]|#^\\\n]/.test(name)).slice(0, MAX_ALIASES);
  return [star.title, ...more];
}

/** The search index finds the stars that have the words, in any letters. findMentions() decides. */
function searchFor(names) {
  const phrases = names.map((name) => name.match(/[\p{L}\p{N}]+/gu)).filter(Boolean).map((words) => `"${words.join(' ')}"`);
  return phrases.length ? `body : (${phrases.join(' OR ')})` : null;
}

const tidy = (part) => part
  .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target, alias) => alias || target.replace('#', ' › '))
  .replace(/[*`|]|\[[ xX]\] /g, '');

/** The words around a mention on its line. */
function contextOf(body, from, to) {
  const start = body.lastIndexOf('\n', from - 1) + 1;
  const end = body.indexOf('\n', to);
  let before = tidy(body.slice(start, from)).replace(/^[\s>#*+-]+(?=\s)/, '').trimStart();
  let after = tidy(body.slice(to, end < 0 ? body.length : end)).trimEnd();
  if (before.length > AROUND) before = `…${before.slice(before.indexOf(' ', before.length - AROUND) + 1)}`;
  if (after.length > AROUND) {
    const cut = after.lastIndexOf(' ', AROUND);
    after = `${after.slice(0, cut > 0 ? cut : AROUND)}…`;
  }
  return { before, found: body.slice(from, to), after };
}

/** The link that replaces a mention. It keeps the words as they were written. */
function linkFor(way, written) {
  if (written === way) return `[[${way}]]`;
  if (!way.includes('/') && nameKey(written) === nameKey(way)) return `[[${written}]]`;
  return `[[${way}|${written}]]`;
}

/** Unlinked mentions: where other stars name this one without linking to it, and turning those into links. */
export function mentionRoutes({ db, docs, index, tree }) {
  const router = Router({ mergeParams: true });
  const starOf = db.prepare('SELECT id, title, sector_id AS sectorId, body FROM stars WHERE id = ? AND galaxy_id = ?');
  const candidates = db.prepare(`SELECT s.id, s.title, s.body FROM star_search JOIN stars s ON s.id = star_search.rowid
    WHERE star_search MATCH ? AND s.galaxy_id = ? AND s.id <> ? ORDER BY s.title COLLATE NOCASE, s.id LIMIT ${MAX_CANDIDATES}`);

  const named = (req) => {
    const { id: starId } = check(req.params, { id });
    tree.getStar(req.galaxy.id, starId);
    return starOf.get(starId, req.galaxy.id);
  };

  router.get('/stars/:id/mentions', (req, res) => {
    docs.settle(req.galaxy.id);
    const star = named(req);
    // findMentions() leaves out names of one character, or without a letter or digit.
    const names = namesOf(star).filter((name) => name.length > 1 && /[\p{L}\p{N}]/u.test(name));
    const query = names.length ? searchFor(names) : null;
    const stars = [];
    let hasMore = false;
    let read = 0;
    for (const source of query ? candidates.iterate(query, req.galaxy.id, star.id) : []) {
      if (read && read + source.body.length > MENTIONS_READ) {
        hasMore = true;
        break;
      }
      read += source.body.length;
      const mentions = findMentions(source.body, names);
      if (!mentions.length) continue;
      if (stars.length === MAX_MENTION_STARS) {
        hasMore = true;
        break;
      }
      stars.push({
        id: source.id,
        title: source.title,
        count: mentions.length,
        mentions: mentions.slice(0, MAX_MENTIONS).map(({ from, to, text }) => ({ at: from, text, context: contextOf(source.body, from, to) })),
      });
    }
    res.json({ stars, hasMore });
  });

  // One mention (at is where it starts) or all of them in the star `from`.
  router.post('/stars/:id/mentions/link', needs('editor'), (req, res) => {
    const input = check(req.body, {
      from: id,
      at: optional(number({ min: 0, max: MAX_TEXT, integer: true, message: 'That place in the text is not valid.' })),
    });
    docs.settle(req.galaxy.id);
    const star = named(req);
    if (input.from === star.id) throw new HttpError(400, 'A star does not need a link to itself.');
    const { sector_id: sectorId } = tree.getStar(req.galaxy.id, input.from);
    const names = namesOf(star);
    const way = index.resolverFor(req.galaxy.id).targetFor(star.id, sectorId);
    let linked = 0;
    let isFull = false;
    docs.edit(input.from, req.user.id, (text) => {
      const edits = findMentions(text, names)
        .filter(({ from }) => input.at === null || from === input.at)
        .map(({ from, to, text: written }) => ({ from, to, insert: linkFor(way, written) }));
      const added = edits.reduce((sum, { from, to, insert }) => sum + insert.length - (to - from), 0);
      if (text.length + added > MAX_TEXT) {
        isFull = true;
        return [];
      }
      linked = edits.length;
      return edits;
    });
    if (isFull) throw new HttpError(413, 'That star is full. Make room in it first.');
    if (!linked) {
      throw new HttpError(409, input.at === null ? 'That star has no unlinked mentions any more.' : 'The text has changed there. Look at the mentions again.');
    }
    res.json({ linked });
  });

  return router;
}
