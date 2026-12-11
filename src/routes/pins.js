import { Router } from 'express';
import { check, HttpError, id } from '../validate.js';

export const MAX_PINS = 50;

/** Stars somebody keeps at hand in the sidebar. Everybody has their own, viewers too. */
export function pinRoutes({ db, tree, now }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare(`SELECT p.star_id FROM pins p JOIN stars s ON s.id = p.star_id AND s.galaxy_id = p.galaxy_id
    WHERE p.user_id = ? AND p.galaxy_id = ? ORDER BY p.pinned_at, p.star_id`).pluck();
  const count = db.prepare('SELECT count(*) FROM pins WHERE user_id = ? AND galaxy_id = ?').pluck();
  const add = db.prepare('INSERT INTO pins (user_id, galaxy_id, star_id, pinned_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING');
  const remove = db.prepare('DELETE FROM pins WHERE user_id = ? AND galaxy_id = ? AND star_id = ?');
  const starOf = (req) => tree.getStar(req.galaxy.id, check(req.params, { star: id }).star).id;

  router.get('/pins', (req, res) => res.json({ pins: list.all(req.user.id, req.galaxy.id) }));

  router.put('/pins/:star', (req, res) => {
    const star = starOf(req);
    // Pins of stars in Wreckage count too: they come back with the star.
    if (!list.all(req.user.id, req.galaxy.id).includes(star) && count.get(req.user.id, req.galaxy.id) >= MAX_PINS) {
      throw new HttpError(400, `You can pin at most ${MAX_PINS} stars in a galaxy. Unpin one first.`);
    }
    add.run(req.user.id, req.galaxy.id, star, now().toISOString());
    res.status(204).end();
  });

  router.delete('/pins/:star', (req, res) => {
    remove.run(req.user.id, req.galaxy.id, check(req.params, { star: id }).star);
    res.status(204).end();
  });

  return router;
}
