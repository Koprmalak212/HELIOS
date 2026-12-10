import { Router } from 'express';
import { localDate } from '../time.js';
import { check, date, HttpError, id, optional, text, time } from '../validate.js';

const EVENT = {
  title: text({ max: 200, required: 'Give the event a name.' }),
  date,
  time: optional(time),
};

/** The user's events between two dates, each with the entries attached to it. */
export function eventLoader(db) {
  const events = db.prepare(`SELECT id, date, time, title, source FROM events
    WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date, time IS NOT NULL, time, id`);
  const attached = db.prepare(`SELECT e.event_id, e.date, e.kind FROM entries e JOIN events v ON v.id = e.event_id
    WHERE e.user_id = ? AND v.user_id = e.user_id AND v.date BETWEEN ? AND ? ORDER BY e.date, e.kind DESC`);
  return (userId, from, to) => {
    const notes = Map.groupBy(attached.all(userId, from, to), (row) => row.event_id);
    return events.all(userId, from, to).map((event) => ({
      ...event,
      notes: (notes.get(event.id) ?? []).map(({ date: day, kind }) => ({ date: day, kind })),
    }));
  };
}

export function eventRoutes({ db, now }) {
  const router = Router();
  const eventsBetween = eventLoader(db);
  const daysBetween = db.prepare(`SELECT date, MAX(rating) AS rating FROM entries
    WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`);
  const insert = db.prepare(`INSERT INTO events (user_id, date, time, title, source, created_at)
    VALUES (@userId, @date, @time, @title, 'manual', @now) RETURNING id, date, time, title, source`);
  const update = db.prepare(`UPDATE events SET date = @date, time = @time, title = @title
    WHERE id = @id AND user_id = @userId RETURNING id, date, time, title, source`);
  const remove = db.prepare('DELETE FROM events WHERE id = ? AND user_id = ?');
  const importedCount = db.prepare("SELECT COUNT(*) FROM events WHERE user_id = ? AND source = 'ics'").pluck();

  router.get('/calendar/:month', (req, res) => {
    const { month } = req.params;
    const { date: first } = check({ date: `${month}-01` }, { date });
    const last = `${month}-31`; // Dates sort as text, so this covers shorter months too.
    res.json({
      month,
      today: localDate(now(), req.user.timezone),
      days: daysBetween.all(req.user.id, first, last),
      events: eventsBetween(req.user.id, first, last),
      importedCount: importedCount.get(req.user.id),
    });
  });

  router.post('/events', (req, res) => {
    const input = check(req.body, EVENT);
    res.status(201).json({ event: insert.get({ ...input, userId: req.user.id, now: now().toISOString() }) });
  });

  // Another user's event and a deleted event get the same answer.
  const missing = () => new HttpError(404, 'That event is no longer in your calendar.');

  router.put('/events/:id', (req, res) => {
    const key = check(req.params, { id });
    const event = update.get({ ...check(req.body, EVENT), ...key, userId: req.user.id });
    if (!event) throw missing();
    res.json({ event });
  });

  router.delete('/events/:id', (req, res) => {
    const { changes } = remove.run(check(req.params, { id }).id, req.user.id);
    if (!changes) throw missing();
    res.status(204).end();
  });

  return router;
}
