import { FILE_REFERENCE } from '../shared/picture-files.js';
import { findLinks } from '../shared/syntax.js';
import { MAX_TEXT } from './docs.js';

// Find and replace in every star of a galaxy, for editors and owners. First the stars where the text is, each with a few
// lines around it, then the replacing, in the stars that were chosen. Before it changes anything HELIOS makes a backup of
// the galaxy, as before putting a backup back, so that one star or all of them can be put back. Links stay as they are:
// renaming a star changes the links to it, and keeps every one of them working. So do the places where a text points
// at one of its pictures: changed, they would point at nothing.

/** The most characters of what is looked for and of what replaces it. */
export const MAX_FIND = 200;
/** The most stars in one list, and in one replacing. */
export const MAX_LISTED = 500;
const EXCERPTS = 3;
const AROUND = 40;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A letter, a digit or a mark of any language, or an underscore.
const WORD = '[\\p{L}\\p{N}\\p{M}_]';

/** Where `find` is in a text, as [from, to] that do not overlap, in order. */
export function placesOf(text, find, { matchCase = false, wholeWord = false } = {}) {
  if (!find) return [];
  const pattern = new RegExp(wholeWord ? `(?<!${WORD})${escape(find)}(?!${WORD})` : escape(find), matchCase ? 'gu' : 'giu');
  return [...text.matchAll(pattern)].map((found) => [found.index, found.index + found[0].length]);
}

/** The places outside links and pictures, and how many were inside one. */
export function placesIn(text, ask) {
  const all = placesOf(text, ask.find, ask);
  if (!all.length) return { places: all, inLinks: 0 };
  const kept = [
    ...findLinks(text),
    ...[...text.matchAll(FILE_REFERENCE)].map((found) => ({ from: found.index, to: found.index + found[0].length })),
  ];
  const places = all.filter(([from, to]) => !kept.some((link) => from < link.to && to > link.from));
  return { places, inLinks: all.length - places.length };
}

/** A place in a text with some of its line on both sides, to show what would change. */
function excerpt(text, [from, to]) {
  const start = text.lastIndexOf('\n', from - 1) + 1;
  const lineEnd = text.indexOf('\n', to);
  const end = lineEnd === -1 ? text.length : lineEnd;
  const left = Math.max(start, from - AROUND);
  const right = Math.min(end, to + AROUND);
  return {
    before: `${left > start ? '…' : ''}${text.slice(left, from)}`,
    found: text.slice(from, to),
    after: `${text.slice(to, right)}${right < end ? '…' : ''}`,
  };
}

export function galaxyReplace({ db, docs, backups }) {
  const starsOf = db.prepare('SELECT id, title, body FROM stars WHERE galaxy_id = ? ORDER BY title COLLATE NOCASE, id');
  const starIn = db.prepare('SELECT id, title, body FROM stars WHERE galaxy_id = ? AND id = ?');

  /** The stars where `find` is, with how often and a few places, and the totals. */
  function find(galaxyId, ask) {
    docs.settle(galaxyId);
    const stars = [];
    let [times, starCount, inLinks] = [0, 0, 0];
    for (const star of starsOf.iterate(galaxyId)) {
      const found = placesIn(star.body, ask);
      const { places } = found;
      inLinks += found.inLinks;
      if (!places.length) continue;
      times += places.length;
      starCount += 1;
      if (stars.length < MAX_LISTED) stars.push({ id: star.id, title: star.title, times: places.length, excerpts: places.slice(0, EXCERPTS).map((place) => excerpt(star.body, place)) });
    }
    return { stars, times, starCount, inLinks, hasMore: starCount > stars.length };
  }

  /**
   * Replaces `find` with `with` in the stars that were chosen, as they are now. A star that would become too long stays as
   * it is. The backup is forgotten again when nothing changed.
   */
  async function replace(galaxyId, userId, ask, starIds) {
    const before = await backups.make(galaxyId, { kind: 'before', name: ask.find, reason: 'replace', userId });
    // From here to the end nothing else runs, so the backup is how the galaxy is.
    let isChanged = false;
    try {
      docs.settle(galaxyId);
      const changed = [];
      const tooLong = [];
      let times = 0;
      for (const starId of new Set(starIds)) {
        const star = starIn.get(galaxyId, starId);
        const places = star ? placesIn(star.body, ask).places : [];
        if (!places.length) continue;
        const length = places.reduce((sum, [from, to]) => sum + ask.with.length - (to - from), star.body.length);
        if (length > MAX_TEXT) {
          tooLong.push({ id: star.id, title: star.title });
          continue;
        }
        docs.edit(star.id, userId, (text) => placesIn(text, ask).places.map(([from, to]) => ({ from, to, insert: ask.with })));
        changed.push({ id: star.id, title: star.title, times: places.length });
        times += places.length;
      }
      isChanged = changed.length > 0;
      return { changed, tooLong, times, backup: isChanged ? before.id : null };
    } finally {
      if (!isChanged) backups.forget(galaxyId, before.id);
    }
  }

  return { find, replace };
}
