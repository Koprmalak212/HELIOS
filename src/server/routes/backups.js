import { Router } from 'express';
import { needs } from '../access.js';
import { check, id, text } from '../validate.js';

const name = text({ max: 80 });

/** Backups of a whole galaxy: for those who may change it. Removing one, and putting everything back, is for owners. */
export function backupRoutes({ backups, live }) {
  const router = Router({ mergeParams: true });
  router.use('/backups', needs('editor'));
  const only = (req) => check(req.params, { backup: id }).backup;
  const told = (req) => live.tell(req.galaxy.id, { type: 'backups' });

  router.get('/backups', (req, res) => {
    res.json({ backups: backups.list(req.galaxy.id), bytes: backups.size(req.galaxy.id) });
  });

  router.post('/backups', async (req, res) => {
    const input = check(req.body, { name });
    const made = await backups.make(req.galaxy.id, { kind: 'manual', name: input.name, userId: req.user.id });
    told(req);
    res.status(201).json({ backup: backups.list(req.galaxy.id).find((one) => one.id === made.id) });
  });

  router.delete('/backups/:backup', needs('owner'), async (req, res) => {
    await backups.remove(req.galaxy.id, only(req));
    told(req);
    res.status(204).end();
  });

  return router;
}
