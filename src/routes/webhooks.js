import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { needs } from '../access.js';
import { MAX_WEBHOOKS, newSecret } from '../webhooks.js';
import { check, HttpError, id } from '../validate.js';

const GONE = 'This webhook was deleted already.';
export const TESTS_PER_MINUTE = 10;

/** The webhooks of a galaxy. Only owners see them: they decide where news of the galaxy goes. */
export function webhookRoutes({ db, webhooks, now }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare(`SELECT id, url, is_active AS isActive, failures, last_status AS lastStatus, last_error AS lastError, last_at AS lastAt,
      created_at AS createdAt FROM webhooks WHERE galaxy_id = ? ORDER BY id`);
  const count = db.prepare('SELECT count(*) FROM webhooks WHERE galaxy_id = ?').pluck();
  const add = db.prepare(`INSERT INTO webhooks (galaxy_id, url, secret, created_by, created_at) VALUES (@galaxyId, @url, @secret, @userId, @at)`);
  const exists = db.prepare('SELECT 1 FROM webhooks WHERE id = ? AND galaxy_id = ?').pluck();
  const setActive = db.prepare('UPDATE webhooks SET is_active = @isActive, failures = CASE WHEN @isActive THEN 0 ELSE failures END WHERE id = @id');
  const setSecret = db.prepare('UPDATE webhooks SET secret = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM webhooks WHERE id = ?');

  const shown = (galaxyId) => list.all(galaxyId).map((hook) => ({ ...hook, isActive: Boolean(hook.isActive) }));
  const hookOf = (req) => {
    const hookId = check(req.params, { hook: id }).hook;
    if (!exists.get(hookId, req.galaxy.id)) throw new HttpError(404, GONE);
    return hookId;
  };

  // Each test reaches out to another computer, so there are not many.
  const fewTests = rateLimit({
    windowMs: 60_000,
    limit: TESTS_PER_MINUTE,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `user ${req.user.id}`,
    handler: (req, res) => res.status(429).json({ error: `At most ${TESTS_PER_MINUTE} tests a minute. Wait a moment, then try again.` }),
  });

  router.use('/webhooks', needs('owner'));

  router.get('/webhooks', (req, res) => res.json({ webhooks: shown(req.galaxy.id) }));

  router.post('/webhooks', (req, res) => {
    const url = webhooks.checkUrl(req.body?.url);
    if (count.get(req.galaxy.id) >= MAX_WEBHOOKS) throw new HttpError(400, `A galaxy has at most ${MAX_WEBHOOKS} webhooks.`);
    const secret = newSecret();
    const hookId = Number(add.run({ galaxyId: req.galaxy.id, url, secret, userId: req.user.id, at: now().toISOString() }).lastInsertRowid);
    webhooks.changed();
    res.status(201).json({ webhook: shown(req.galaxy.id).find((one) => one.id === hookId), secret });
  });

  /** Turns it off, or on again, which starts counting failures anew. */
  router.put('/webhooks/:hook', (req, res) => {
    const hookId = hookOf(req);
    const { isActive } = req.body ?? {};
    if (typeof isActive !== 'boolean') throw new HttpError(400, 'Choose whether the webhook is on.');
    setActive.run({ id: hookId, isActive: isActive ? 1 : 0 });
    webhooks.changed();
    res.json({ webhook: shown(req.galaxy.id).find((one) => one.id === hookId) });
  });

  router.post('/webhooks/:hook/secret', (req, res) => {
    const secret = newSecret();
    setSecret.run(secret, hookOf(req));
    res.json({ secret });
  });

  router.post('/webhooks/:hook/test', fewTests, async (req, res) => {
    res.json(await webhooks.ping(hookOf(req), req.user.id));
  });

  router.delete('/webhooks/:hook', (req, res) => {
    remove.run(hookOf(req));
    webhooks.changed();
    res.status(204).end();
  });

  return router;
}
