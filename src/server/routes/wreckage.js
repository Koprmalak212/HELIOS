import { Router } from 'express';
import { needs } from '../access.js';
import { check, HttpError, id } from '../validate.js';
import { WRECK_GONE } from '../wreckage.js';

/** What was deleted, for those who may delete: listing it, bringing it back and removing it for good. */
export function wreckageRoutes({ wreckage, tree, live }) {
  const router = Router({ mergeParams: true });
  const only = (req) => check(req.params, { wreck: id }).wreck;

  router.get('/wreckage', needs('editor'), (req, res) => res.json({ wrecks: wreckage.list(req.galaxy.id) }));

  router.post('/wreckage/:wreck/restore', needs('editor'), (req, res) => {
    res.json(tree.restore(req.galaxy.id, req.user.id, only(req)));
  });

  router.delete('/wreckage/:wreck', needs('editor'), (req, res) => {
    if (!wreckage.drop(req.galaxy.id, only(req))) throw new HttpError(404, WRECK_GONE);
    live.tell(req.galaxy.id, { type: 'tree' });
    res.status(204).end();
  });

  return router;
}
