import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signUp, startApp } from './helpers.js';

const at = (iso) => () => new Date(iso);

test('a check-in and a wrap-up are saved on their day and placed by the time they were written', async (t) => {
  const clock = { now: '2026-12-10T06:15:00Z' };
  const { base } = await startApp(t, { now: () => new Date(clock.now) });
  const ada = await signUp(base, 'ada');

  const morning = { mood: 4, energy: 3, sleepHours: 7.5, intention: 'Walk before lunch' };
  const saved = await ada.put('/api/entries/2026-12-10/morning', morning);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.morning.intention, 'Walk before lunch');
  assert.deepEqual(saved.body.morning.written, { date: '2026-12-10', time: '07:15', minutes: 435 });

  // Saving again later edits the entry and leaves its dot where it was.
  clock.now = '2026-12-10T09:00:00Z';
  const edited = await ada.put('/api/entries/2026-12-10/morning', { ...morning, mood: 5 });
  assert.equal(edited.body.morning.mood, 5);
  assert.equal(edited.body.morning.written.time, '07:15');

  // Just past midnight still counts as that evening, the next afternoon does not.
  clock.now = '2026-12-10T23:30:00Z';
  const evening = await ada.put('/api/entries/2026-12-10/evening', { rating: 4, win: 'Walked', intentionDone: 'yes' });
  assert.equal(evening.body.evening.written.minutes, 1470);
  clock.now = '2026-12-11T14:00:00Z';
  await ada.del('/api/entries/2026-12-10/evening');
  const late = await ada.put('/api/entries/2026-12-10/evening', { rating: 4 });
  assert.equal(late.body.evening.written.minutes, null);
});

test('today follows the user’s timezone, not the server’s', async (t) => {
  const { base } = await startApp(t, { now: at('2026-12-10T12:00:00Z') });
  const west = await signUp(base, 'west', { timezone: 'Pacific/Honolulu' });
  const east = await signUp(base, 'east', { timezone: 'Pacific/Kiritimati' });
  assert.equal((await west.get('/api/day/today')).body.date, '2026-12-10');
  assert.equal((await east.get('/api/day/today')).body.date, '2026-12-11');
  assert.equal((await west.put('/api/entries/2026-12-11/morning', { mood: 3, energy: 3 })).status, 400);
  assert.equal((await east.put('/api/entries/2026-12-11/morning', { mood: 3, energy: 3 })).status, 200);
});

test('sun times: an ordinary day, a sunset after midnight, polar night, and no location', async (t) => {
  const { base } = await startApp(t);
  const sunAt = async (name, date, settings) => (await (await signUp(base, name, settings)).get(`/api/day/${date}`)).body.sun;

  const amsterdam = await sunAt('a', '2026-12-10', {});
  assert.equal(amsterdam.sunrise.time, '08:39');
  assert.equal(amsterdam.sunset.time, '16:27');
  assert.equal(Math.round(amsterdam.dayLength), 468);

  const reykjavik = await sunAt('r', '2026-06-21', { lat: 64.15, lon: -21.94, timezone: 'Atlantic/Reykjavik' });
  assert.ok(reykjavik.sunset.minutes > 1440 && reykjavik.dayLength > 1200);

  const tromso = { lat: 69.65, lon: 18.96, timezone: 'Europe/Oslo' };
  assert.equal((await sunAt('t', '2026-12-21', tromso)).state, 'down');
  assert.equal(await sunAt('n', '2026-12-10', { lat: null, lon: null }), null);
});

test('entry input is validated', async (t) => {
  const { base } = await startApp(t, { now: at('2026-12-10T12:00:00Z') });
  const ada = await signUp(base, 'ada');
  const good = { mood: 3, energy: 3 };
  for (const bad of [{ mood: 6 }, { mood: 2.5 }, { mood: null }, { energy: 'high' }, { sleepHours: 25 }, { sleepHours: -1 },
    { intention: 'x'.repeat(281) }, { intention: ['a'] }]) {
    assert.equal((await ada.put('/api/entries/2026-12-10/morning', { ...good, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await ada.put('/api/entries/2026-02-30/morning', good)).status, 400);
  assert.equal((await ada.put('/api/entries/2026-12-10/noon', good)).status, 400);
  assert.equal((await ada.put('/api/entries/2026-12-10/evening', { rating: 3, intentionDone: 'maybe' })).status, 400);
  assert.equal((await ada.get('/api/day/not-a-date')).status, 400);
  assert.equal((await ada.del('/api/entries/2026-12-10/morning')).status, 404);
});
