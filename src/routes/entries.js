import { Router } from 'express';
import { linkReader, noteIndex } from '../links.js';
import { sunFor } from '../sun.js';
import { clockMinutes, localDate, localTime } from '../time.js';
import { check, date, HttpError, id, number, oneOf, optional, score, text } from '../validate.js';
import { eventLoader } from './events.js';

export const KINDS = ['morning', 'evening'];

const RULES = {
  morning: {
    mood: score('Choose a mood from 1 to 5.'),
    energy: score('Choose an energy level from 1 to 5.'),
    sleepHours: optional(number({ min: 0, max: 24, message: 'Enter hours from 0 to 24, such as 7.5.' })),
    intention: text({ max: 280 }),
  },
  evening: {
    rating: score('Rate the day from 1 to 5.'),
    win: text({ max: 280 }),
    title: text({ max: 120, without: { pattern: /[[\]]/, message: 'Leave out square brackets, they mark links.' } }),
    note: text({ max: 10_000, multiline: true }),
    intentionDone: optional(oneOf(['yes', 'partly', 'no'], 'Choose yes, partly or no.')),
    eventId: optional(id),
  },
};
const FIELDS = Object.values(RULES).flatMap((rules) => Object.keys(rules));

// Someone who wraps up after midnight still means the evening before.
const LATEST_ON_ARC = 1440 + 4 * 60;

/** Database row to API shape. The row needs the event_* columns of ENTRY_SELECT. */
export function presentEntry(row, user) {
  const written = new Date(row.created_at);
  const minutes = clockMinutes(written, row.date, user.timezone);
  return {
    id: row.id,
    date: row.date,
    kind: row.kind,
    mood: row.mood,
    energy: row.energy,
    sleepHours: row.sleep_hours,
    intention: row.intention,
    rating: row.rating,
    win: row.win,
    title: row.title,
    note: row.note,
    intentionDone: row.intention_done,
    event: row.event_id && { id: row.event_id, title: row.event_title, date: row.event_date },
    written: {
      date: localDate(written, user.timezone),
      time: localTime(written, user.timezone),
      // Null for an entry added on a later day: it has no moment on this day's arc.
      minutes: minutes >= 0 && minutes <= LATEST_ON_ARC ? minutes : null,
    },
  };
}

export const ENTRY_SELECT = `SELECT e.*, v.title AS event_title, v.date AS event_date
  FROM entries e LEFT JOIN events v ON v.id = e.event_id AND v.user_id = e.user_id`;

export function entryRoutes({ db, now }) {
  const router = Router();
  const entriesOn = db.prepare(`${ENTRY_SELECT} WHERE e.user_id = ? AND e.date = ?`);
  const eventsBetween = eventLoader(db);
  const index = noteIndex(db);
  const linksOf = linkReader(db);
  const ownEvent = db.prepare('SELECT 1 FROM events WHERE id = ? AND user_id = ?');
  const remove = db.prepare('DELETE FROM entries WHERE user_id = ? AND date = ? AND kind = ?');
  // Editing keeps created_at, so the dot stays at the time the entry was first written.
  const save = db.prepare(`INSERT INTO entries
      (user_id, date, kind, mood, energy, sleep_hours, intention, rating, win, title, note, intention_done, event_id,
       created_at, updated_at)
    VALUES (@userId, @date, @kind, @mood, @energy, @sleepHours, @intention, @rating, @win, @title, @note, @intentionDone,
       @eventId, @now, @now)
    ON CONFLICT (user_id, date, kind) DO UPDATE SET
      mood = excluded.mood, energy = excluded.energy, sleep_hours = excluded.sleep_hours, intention = excluded.intention,
      rating = excluded.rating, win = excluded.win, title = excluded.title, note = excluded.note,
      intention_done = excluded.intention_done, event_id = excluded.event_id, updated_at = excluded.updated_at`);

  const entryKey = (params) => check(params, { date, kind: oneOf(KINDS, 'An entry is either morning or evening.') });

  function loadDay(user, day) {
    const today = localDate(now(), user.timezone);
    const entries = entriesOn.all(user.id, day).map((row) => ({ ...presentEntry(row, user), ...linksOf(row, user.id) }));
    return {
      date: day,
      today,
      now: day === today ? clockMinutes(now(), day, user.timezone) : null,
      sun: sunFor(day, user),
      morning: entries.find((entry) => entry.kind === 'morning') ?? null,
      evening: entries.find((entry) => entry.kind === 'evening') ?? null,
      events: eventsBetween(user.id, day, day),
    };
  }

  router.get('/day/today', (req, res) => {
    res.json(loadDay(req.user, localDate(now(), req.user.timezone)));
  });

  router.get('/day/:date', (req, res) => {
    res.json(loadDay(req.user, check(req.params, { date }).date));
  });

  router.put('/entries/:date/:kind', (req, res) => {
    const key = entryKey(req.params);
    if (key.date > localDate(now(), req.user.timezone)) {
      throw new HttpError(400, 'This day has not started yet. You can write its entries once it does.');
    }
    const input = check(req.body, RULES[key.kind]);
    if (input.eventId && !ownEvent.get(input.eventId, req.user.id)) {
      throw new HttpError(400, 'That event is no longer in your calendar.', { eventId: 'Choose another event.' });
    }
    const blank = Object.fromEntries(FIELDS.map((name) => [name, null]));
    db.transaction(() => {
      save.run({ ...blank, ...input, ...key, userId: req.user.id, now: now().toISOString() });
      index.rebuild(req.user.id);
    })();
    res.json(loadDay(req.user, key.date));
  });

  router.delete('/entries/:date/:kind', (req, res) => {
    const key = entryKey(req.params);
    db.transaction(() => {
      const { changes } = remove.run(req.user.id, key.date, key.kind);
      if (!changes) throw new HttpError(404, 'That entry is already gone.');
      index.rebuild(req.user.id);
    })();
    res.status(204).end();
  });

  return router;
}
