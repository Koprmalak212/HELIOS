import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestAndWorst, currentStreak } from '../src/routes/insights.js';
import { signUp, startApp } from './helpers.js';

test('a streak counts back from today, or from yesterday while today is still empty', () => {
  const days = ['2026-12-05', '2026-12-07', '2026-12-08', '2026-12-09'];
  assert.deepEqual(currentStreak(days, '2026-12-09'), { days: 3, includesToday: true });
  assert.deepEqual(currentStreak(days, '2026-12-10'), { days: 3, includesToday: false });
  assert.deepEqual(currentStreak(days, '2026-12-11'), { days: 0, includesToday: false });
  assert.deepEqual(currentStreak(['2026-02-28', '2026-03-01'], '2026-03-01'), { days: 2, includesToday: true });
});

test('best and worst day, with ties decided by mood and then by date', () => {
  const day = (date, rating, mood = null) => ({ date, rating, mood });
  const { best, worst } = bestAndWorst([day('01', 5, 3), day('02', 5, 5), day('03', 1), day('04', 1), day('05', null, 1)]);
  assert.equal(best.date, '02');
  assert.equal(worst.date, '04');
  assert.deepEqual(bestAndWorst([day('01', 4), day('02', 4)]), { best: null, worst: null });
});

test('insights add up for one user', async (t) => {
  const { base } = await startApp(t, { now: () => new Date('2026-12-10T12:00:00Z') });
  const ada = await signUp(base, 'ada');
  assert.equal((await ada.get('/api/insights')).body.daysWritten, 0);
  await ada.put('/api/entries/2026-12-07/morning', { mood: 5, energy: 2 }); // Monday
  await ada.put('/api/entries/2026-11-30/morning', { mood: 2, energy: 3 }); // Monday
  await ada.put('/api/entries/2026-12-09/evening', { rating: 4 });
  await ada.put('/api/entries/2026-10-01/evening', { rating: 1 }); // too long ago for best and worst

  const { body } = await ada.get('/api/insights');
  assert.deepEqual(body.weekdays[0], { mood: 3.5, energy: 2.5, count: 2 });
  assert.deepEqual(body.weekdays[2], { mood: null, energy: null, count: 0 });
  assert.equal(body.worst, null);
  assert.equal(body.last30.length, 30);
  assert.equal(body.last30.at(-1).date, '2026-12-10');
  assert.deepEqual(body.streak, { days: 1, includesToday: false });
  assert.deepEqual(body.daylight.map((point) => point.date), ['2026-11-30', '2026-12-07']);
  assert.ok(body.daylight[0].dayLength > body.daylight[1].dayLength);

  await ada.put('/api/settings', { displayName: 'ada', timezone: 'Europe/Amsterdam' });
  assert.equal((await ada.get('/api/insights')).body.daylight, null);
});
