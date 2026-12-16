import express, { Router } from 'express';
import { periodOf } from '../../shared/periods.js';
import { findLinks } from '../../shared/syntax.js';
import { needs } from '../access.js';
import { cleanText, MAX_TEXT } from '../docs.js';
import { check, HttpError, id, optional, text, treeName } from '../validate.js';

const sectorName = treeName('Give the sector a name.');
const starTitle = treeName('Give the star a title.');

// A star's text as the body of a request, for scripts: up to MAX_TEXT characters of UTF-8.
const plainText = express.text({ type: 'text/*', limit: `${MAX_TEXT * 4}b` });
const FULL = `A star holds at most ${MAX_TEXT.toLocaleString('en')} characters.`;

const HERE = '\u0001';
const AROUND = 80;

/** Only the words of a line: "- **See** [[Titan|the moon]]" becomes "See the moon". */
const plain = (line) => line
  .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target, alias) => alias || target.replace('#', ' › '))
  .replace(/^[\s>#*+-]+(?=\s)|[*`|]|\[[ xX]\] /g, '').trim();

/** The line around a link, so you see why a star points somewhere. */
function contextOf(body, link) {
  const from = body.lastIndexOf('\n', link.from - 1) + 1;
  const end = body.indexOf('\n', link.to);
  const line = plain(body.slice(from, link.from) + HERE + body.slice(link.from, end < 0 ? body.length : end));
  const at = line.indexOf(HERE);
  const words = line.replace(HERE, '');
  // Cuts between words.
  const start = at > AROUND ? words.indexOf(' ', at - AROUND) + 1 : 0;
  const stop = words.length > at + 2 * AROUND ? words.lastIndexOf(' ', at + 2 * AROUND) : words.length;
  return `${start ? '…' : ''}${words.slice(start, Math.max(stop, at + 1))}${stop < words.length ? '…' : ''}`;
}

/** The tree of a galaxy and its stars. Their text goes over the live connection. */
export function starRoutes({ db, docs, index, periods, tree }) {
  const router = Router({ mergeParams: true });
  const details = db.prepare(`SELECT s.id, s.title, s.sector_id AS sectorId, s.body, s.created_at AS createdAt, s.updated_at AS updatedAt, u.display_name AS updatedBy
    FROM stars s LEFT JOIN users u ON u.id = s.updated_by WHERE s.id = ? AND s.galaxy_id = ?`);
  const tags = db.prepare('SELECT tag FROM star_tags WHERE star_id = ? ORDER BY position').pluck();
  const links = db.prepare('SELECT target, to_id AS star FROM star_links WHERE from_id = ? ORDER BY target');
  const backlinks = db.prepare(`SELECT s.id, s.title, s.sector_id AS sectorId, s.body FROM star_links l JOIN stars s ON s.id = l.from_id
    WHERE l.to_id = @id AND s.galaxy_id = @galaxyId AND s.id <> @id GROUP BY s.id ORDER BY s.title COLLATE NOCASE`);

  const only = (req) => check(req.params, { id }).id;
  const starText = (value) => {
    if (typeof value !== 'string') throw new HttpError(400, 'The text should be text.');
    const cleaned = cleanText(value);
    if (cleaned.length > MAX_TEXT) throw new HttpError(413, FULL);
    return cleaned;
  };

  router.get('/', (req, res) => res.json({ galaxy: req.galaxy, ...tree.list(req.galaxy.id) }));

  router.post('/sectors', needs('editor'), (req, res) => {
    const input = check(req.body, { name: sectorName, parentId: optional(id) });
    res.status(201).json({ id: tree.createSector(req.galaxy.id, req.user.id, input) });
  });
  router.put('/sectors/:id', needs('editor'), (req, res) => {
    tree.updateSector(req.galaxy.id, req.user.id, only(req), check(req.body, { name: sectorName, parentId: optional(id) }));
    res.status(204).end();
  });
  router.delete('/sectors/:id', needs('editor'), (req, res) => {
    tree.deleteSector(req.galaxy.id, req.user.id, only(req));
    res.status(204).end();
  });

  router.post('/stars', needs('editor'), (req, res) => {
    const input = check(req.body, { title: starTitle, sectorId: optional(id), text: optional(starText) });
    res.status(201).json({ id: tree.createStar(req.galaxy.id, req.user.id, { title: input.title, sectorId: input.sectorId, body: input.text ?? '' }) });
  });
  // A [[link]] that was clicked. `from` is the star it is in.
  router.post('/follow', needs('editor'), (req, res) => {
    const input = check(req.body, { target: text({ max: 600, required: 'This link has no title.' }), from: id });
    const { sector_id: sectorId } = tree.getStar(req.galaxy.id, input.from);
    // The star of a day, a week or a month goes to its own sector, with its template.
    const isPeriod = periodOf(input.target) && !index.resolverFor(req.galaxy.id).resolve(input.target, sectorId);
    const { id: star, isNew } = isPeriod ? periods.light(req.galaxy, req.user, input.target) : tree.followLink(req.galaxy.id, req.user.id, input.target, sectorId);
    res.status(isNew ? 201 : 200).json({ id: star, isNew });
  });
  router.get('/stars/:id', (req, res) => {
    const starId = only(req);
    tree.getStar(req.galaxy.id, starId);
    docs.settle(req.galaxy.id);
    const names = index.resolverFor(req.galaxy.id);
    res.json({
      star: details.get(starId, req.galaxy.id),
      tags: tags.all(starId),
      links: links.all(starId),
      backlinks: backlinks.all({ id: starId, galaxyId: req.galaxy.id }).map((from) => {
        const link = findLinks(from.body).find(({ target }) => names.resolve(target, from.sectorId) === starId);
        return { id: from.id, title: from.title, context: link ? contextOf(from.body, link) : '' };
      }),
    });
  });
  router.put('/stars/:id', needs('editor'), (req, res) => {
    tree.updateStar(req.galaxy.id, req.user.id, only(req), check(req.body, { title: starTitle, sectorId: optional(id) }));
    res.status(204).end();
  });
  router.delete('/stars/:id', needs('editor'), (req, res) => {
    tree.deleteStar(req.galaxy.id, req.user.id, only(req));
    res.status(204).end();
  });

  /** The text sent as text/plain, cleaned as typed text is. */
  function sentText(req) {
    if (typeof req.body !== 'string') throw new HttpError(415, 'Send the text as text/plain.');
    return cleanText(req.body);
  }
  // Only the text: for a star that is shown inside another one.
  router.get('/stars/:id/text', (req, res) => {
    const starId = only(req);
    tree.getStar(req.galaxy.id, starId);
    docs.settle(req.galaxy.id);
    res.json({ body: details.get(starId, req.galaxy.id).body });
  });
  // For scripts: the whole text at once, or a part at the end. Through the live document, so open editors see it.
  router.put('/stars/:id/text', needs('editor'), plainText, (req, res) => {
    const starId = only(req);
    tree.getStar(req.galaxy.id, starId);
    const body = sentText(req);
    if (body.length > MAX_TEXT) throw new HttpError(413, FULL);
    docs.replaceText(starId, req.user.id, body);
    res.status(204).end();
  });
  router.post('/stars/:id/text', needs('editor'), plainText, (req, res) => {
    const starId = only(req);
    tree.getStar(req.galaxy.id, starId);
    const added = sentText(req);
    let isFull = false;
    docs.edit(starId, req.user.id, (old) => {
      // An addition starts on a line of its own.
      const insert = old && !old.endsWith('\n') ? `\n${added}` : added;
      isFull = old.length + insert.length > MAX_TEXT;
      return isFull || !added ? [] : [{ from: old.length, to: old.length, insert }];
    });
    if (isFull) throw new HttpError(413, FULL);
    res.status(204).end();
  });

  return router;
}
