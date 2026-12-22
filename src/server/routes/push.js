import { Router } from 'express';
import { sayTo } from '../speech.js';
import { HttpError } from '../validate.js';

// Notifications on a device: see push.js. Each browser turns them on for itself, so a token for scripts has no part in it.
export function pushRoutes({ push }) {
  const router = Router();
  const browser = (req) => {
    if (req.token) throw new HttpError(403, 'Notifications are for browsers, not for scripts with a token.');
  };

  // The key that a browser subscribes with, and the subscription of this browser, if HELIOS has one.
  router.get('/push', (req, res) => {
    browser(req);
    res.json({ key: push.key(), endpoints: push.endpointsOf(req.sessionID) });
  });

  router.post('/push', (req, res) => {
    browser(req);
    push.subscribe({ endpoint: req.body?.endpoint, user: req.user.id, sid: req.sessionID });
    res.status(201).json({ endpoints: push.endpointsOf(req.sessionID) });
  });

  router.delete('/push', (req, res) => {
    browser(req);
    push.unsubscribe(req.sessionID);
    res.status(204).end();
  });

  router.post('/push/test', (req, res) => {
    browser(req);
    push.test(req.user.id, req.sessionID).catch(() => {});
    res.status(202).json({});
  });

  // Asked by the service worker when a message arrives: what to show. Each notification once per browser.
  router.post('/push/news', (req, res) => {
    browser(req);
    res.json({ news: push.news(req.user.id, typeof req.body?.endpoint === 'string' ? req.body.endpoint : '', sayTo(req)) });
  });

  return router;
}
