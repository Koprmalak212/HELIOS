import { Router } from 'express';
import { dayLength } from '../sun.js';
import { addDays, localDate, weekday } from '../time.js';

const average = (numbers) => (numbers.length ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : null);

/** Days in a row with at least one entry. Today only counts once it has one, but does not break the row before. */
export function currentStreak(dates, today) {
  const written = new Set(dates);
  let day = written.has(today) ? today : addDays(today, -1);
  let days = 0;
  while (written.has(day)) {
    days += 1;
    day = addDays(day, -1);
  }
  return { days, includesToday: written.has(today) };
}

/** Highest and lowest rating. Equal ratings are decided by that morning's mood, then by the latest date. */
export function bestAndWorst(days) {
  const rated = days.filter((day) => day.rating !== null);
  if (new Set(rated.map((day) => day.rating)).size < 2) return { best: null, worst: null };
  const newest = (a, b) => b.date.localeCompare(a.date);
  const mood = (day) => day.mood ?? 3;
  return {
    best: rated.toSorted((a, b) => b.rating - a.rating || mood(b) - mood(a) || newest(a, b))[0],
    worst: rated.toSorted((a, b) => a.rating - b.rating || mood(a) - mood(b) || newest(a, b))[0],
  };
}

export function insightRoutes({ db, now }) {
  const router = Router();
  const daysOf = db.prepare(`SELECT date, MAX(mood) AS mood, MAX(energy) AS energy, MAX(rating) AS rating
    FROM entries WHERE user_id = ? GROUP BY date ORDER BY date`);

  router.get('/insights', (req, res) => {
    const { user } = req;
    const today = localDate(now(), user.timezone);
    const days = daysOf.all(user.id);
    const checkIns = days.filter((day) => day.mood !== null);
    const byDate = new Map(days.map((day) => [day.date, day]));

    const weekdays = Array.from({ length: 7 }, (_, index) => {
      const matching = checkIns.filter((day) => weekday(day.date) === index);
      return {
        mood: average(matching.map((day) => day.mood)),
        energy: average(matching.map((day) => day.energy)),
        count: matching.length,
      };
    });

    const last30 = Array.from({ length: 30 }, (_, index) => {
      const date = addDays(today, index - 29);
      return { date, mood: null, rating: null, written: byDate.has(date), ...byDate.get(date) };
    });

    const yearAgo = addDays(today, -365);
    const daylight = user.lat === null ? null : checkIns.filter((day) => day.date > yearAgo)
      .map((day) => ({ date: day.date, mood: day.mood, dayLength: Math.round(dayLength(day.date, user)) }));

    res.json({
      checkIns: checkIns.length,
      daysWritten: days.length,
      streak: currentStreak(byDate.keys(), today),
      ...bestAndWorst(last30),
      last30,
      weekdays,
      daylight,
    });
  });

  return router;
}
