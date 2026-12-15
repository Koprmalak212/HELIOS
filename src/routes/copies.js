// For a device that keeps a galaxy to work without a connection: which stars changed, their documents, and what was
// written while the server could not be reached. The documents go as Yjs made them, so that everybody's changes merge.
import express, { Router } from 'express';
import { needs } from '../access.js';
import { MAX_STATE, MAX_TEXT } from '../docs.js';
import { MAX_NAME } from '../../shared/syntax.js';
import { check, HttpError, id, optional, text, treeName } from '../validate.js';

/** Stars that can be asked for at once, and about how many bytes of them go in one answer. */
const MAX_IDS = 500;
const MAX_ANSWER = 4 * 1024 * 1024;
const NAMES_TRIED = 1000;

const starTitle = treeName('Give the star a title.');
const bytes = express.raw({ type: 'application/octet-stream', limit: MAX_STATE });
const ids = (value) => (Array.isArray(value) && value.length <= MAX_IDS ? value.map(id) : (() => { throw new HttpError(400, `Ask for at most ${MAX_IDS} stars.`); })());

export function copyRoutes({ db, docs, tree, now }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare('SELECT id, updated_at FROM stars WHERE galaxy_id = ? ORDER BY id').raw();
  const count = db.prepare('SELECT count(*) FROM stars WHERE galaxy_id = ?').pluck();
  const size = db.prepare('SELECT coalesce(sum(length(doc)), 0) FROM stars WHERE galaxy_id = ?').pluck();
  const one = db.prepare(`SELECT s.id, s.created_at AS createdAt, s.updated_at AS updatedAt, u.display_name AS updatedBy, s.doc
    FROM stars s LEFT JOIN users u ON u.id = s.updated_by WHERE s.id = ? AND s.galaxy_id = ?`);
  const madeBefore = db.prepare('SELECT star_id FROM device_stars WHERE user_id = ? AND key = ?').pluck();
  const remember = db.prepare('INSERT INTO device_stars (user_id, key, star_id, made_at) VALUES (?, ?, ?, ?)');

  const copyOf = (starId, galaxyId) => {
    const found = one.get(starId, galaxyId);
    if (!found) return null;
    const { doc, ...star } = found;
    return { ...star, state: doc.toString('base64') };
  };

  /** How much it is, before somebody decides to keep it. */
  router.get('/copies/size', (req, res) => res.json({ stars: count.get(req.galaxy.id), bytes: size.get(req.galaxy.id) }));

  /** Every star with when it last changed, so that a device knows which ones it has to ask for. */
  router.get('/copies', (req, res) => {
    docs.settle(req.galaxy.id);
    res.json({ stars: list.all(req.galaxy.id), bytes: size.get(req.galaxy.id) });
  });

  /** The documents of some stars. `left` are the ones that did not fit in this answer. */
  router.post('/copies', (req, res) => {
    const asked = check(req.body, { ids }).ids;
    docs.settle(req.galaxy.id);
    const stars = [];
    let total = 0;
    let at = 0;
    for (; at < asked.length && total < MAX_ANSWER; at += 1) {
      const star = copyOf(asked[at], req.galaxy.id);
      if (!star) continue;
      stars.push(star);
      total += star.state.length;
    }
    res.json({ stars, left: asked.slice(at) });
  });

  /**
   * A star that was lit without a connection. Its text follows as a change. `key` is what the device calls it: asking
   * again, because the answer was lost, gives the same star. A title that is taken by now gets a number.
   */
  router.post('/copies/new', needs('editor'), (req, res) => {
    const input = check(req.body, { key: text({ max: 64, required: 'Say which star it is.' }), title: starTitle, sectorId: optional(id) });
    const before = madeBefore.get(req.user.id, input.key);
    if (before) return res.json({ id: before });
    const sectorId = input.sectorId && tree.hasSector(req.galaxy.id, input.sectorId) ? input.sectorId : null;
    let title = input.title;
    for (let n = 2; tree.starByKey(req.galaxy.id, sectorId, title) && n < NAMES_TRIED; n += 1) title = `${input.title.slice(0, MAX_NAME - 5)} ${n}`;
    const made = db.transaction(() => {
      const starId = tree.createStar(req.galaxy.id, req.user.id, { title, sectorId, body: '' });
      remember.run(req.user.id, input.key, starId, now().toISOString());
      return starId;
    })();
    res.status(201).json({ id: made });
  });

  /**
   * What was written in a star without a connection: its document as the device has it. Answers with the document as it
   * is now, with everybody's changes. `made` is when the star was made: another star can have this id in a database
   * that was put back from a backup.
   */
  router.post('/copies/:id', needs('editor'), bytes, (req, res) => {
    const { id: starId } = check(req.params, { id });
    if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'Send the document as application/octet-stream.');
    tree.getStar(req.galaxy.id, starId);
    if (req.query.made && one.get(starId, req.galaxy.id).createdAt !== req.query.made) throw new HttpError(404, 'This star could not be found. Somebody may have deleted it.');
    let isTaken;
    try {
      isTaken = docs.receive(starId, req.user.id, new Uint8Array(req.body));
    } catch {
      throw new HttpError(400, 'This is not a document of a star.');
    }
    if (!isTaken) throw new HttpError(413, `A star holds at most ${MAX_TEXT.toLocaleString('en')} characters.`);
    res.json({ star: copyOf(starId, req.galaxy.id) });
  });

  return router;
}
