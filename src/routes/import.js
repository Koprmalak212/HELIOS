import express, { Router } from 'express';
import { fetchFeed, MAX_BYTES } from '../ics/feed.js';
import { readCalendar } from '../ics/read.js';
import { addDays, localDate } from '../time.js';
import { check, HttpError, text } from '../validate.js';

export function importRoutes({ db, now, allowPrivateFeeds, importTimeout }) {
  const router = Router();
  const imported = db.prepare("SELECT id, ics_uid, ics_key, date, time, title FROM events WHERE user_id = ? AND source = 'ics'");
  const insert = db.prepare(`INSERT INTO events (user_id, date, time, title, source, ics_uid, ics_key, created_at)
    VALUES (@userId, @date, @time, @title, 'ics', @uid, @key, @now)`);
  const update = db.prepare('UPDATE events SET date = @date, time = @time, title = @title WHERE id = @id AND user_id = @userId');
  const remove = db.prepare('DELETE FROM events WHERE id = ? AND user_id = ?');
  const removeAll = db.prepare("DELETE FROM events WHERE user_id = ? AND source = 'ics'");
  const busy = new Set();

  /** Importing the same calendar again updates its events, so notes stay attached to them. */
  const store = db.transaction((userId, { events, uids, shortened }, from) => {
    const existing = new Map(imported.all(userId).map((row) => [row.ics_key, row]));
    const counts = { added: 0, updated: 0, removed: 0, unchanged: 0 };
    for (const event of events) {
      const { uid, key, date, time, title } = event;
      const old = existing.get(key);
      existing.delete(key);
      if (!old) {
        insert.run({ userId, uid, key, date, time, title, now: now().toISOString() });
        counts.added += 1;
      } else if (old.date !== date || old.time !== time || old.title !== title) {
        update.run({ userId, id: old.id, date, time, title });
        counts.updated += 1;
      } else counts.unchanged += 1;
    }
    // What is left was cancelled or moved. Repeats from before the period we read are kept.
    if (!shortened) {
      const seen = new Set(uids);
      for (const old of existing.values()) {
        if (seen.has(old.ics_uid) && old.date >= from) counts.removed += remove.run(old.id, userId).changes;
      }
    }
    return counts;
  });

  async function importFor(user, getText) {
    if (busy.has(user.id)) throw new HttpError(429, 'An import is already running. Wait for it to finish.');
    busy.add(user.id);
    try {
      const today = localDate(now(), user.timezone);
      const options = { timezone: user.timezone, today, from: addDays(today, -365), to: addDays(today, 365) };
      const calendar = await readCalendar(await getText(), options, importTimeout);
      const counts = store(user.id, calendar, options.from);
      return { ...counts, skipped: calendar.skipped, shortened: calendar.shortened };
    } finally {
      busy.delete(user.id);
    }
  }

  router.post('/import/file', express.text({ type: 'text/calendar', limit: MAX_BYTES }), async (req, res) => {
    if (typeof req.body !== 'string') throw new HttpError(400, 'Choose a calendar file that ends in .ics.');
    res.json(await importFor(req.user, () => req.body));
  });

  router.post('/import/url', async (req, res) => {
    const { url } = check(req.body, { url: text({ max: 2000, required: 'Paste the address of a calendar.' }) });
    res.json(await importFor(req.user, () => fetchFeed(url, { allowPrivate: allowPrivateFeeds })));
  });

  router.delete('/imported-events', (req, res) => {
    res.json({ removed: removeAll.run(req.user.id).changes });
  });

  return router;
}
