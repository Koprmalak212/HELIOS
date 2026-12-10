import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signUp, startApp } from './helpers.js';

const now = () => new Date('2026-12-10T12:00:00Z');

test('the month shows ratings and events, and a note attached to an event links both ways', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  const { event } = (await ada.post('/api/events', { title: 'Dentist', date: '2026-12-10', time: '15:30' })).body;
  await ada.post('/api/events', { title: 'Birthday', date: '2026-12-31' });
  await ada.put('/api/entries/2026-12-09/morning', { mood: 2, energy: 2 });
  const saved = await ada.put('/api/entries/2026-12-10/evening', { rating: 4, note: 'No cavities', eventId: event.id });
  assert.deepEqual(saved.body.evening.event, { id: event.id, title: 'Dentist', date: '2026-12-10' });

  const { body } = await ada.get('/api/calendar/2026-12');
  assert.deepEqual(body.days, [{ date: '2026-12-09', rating: null }, { date: '2026-12-10', rating: 4 }]);
  assert.deepEqual(body.events.map((e) => [e.title, e.time, e.source, e.notes.length]),
    [['Dentist', '15:30', 'manual', 1], ['Birthday', null, 'manual', 0]]);
  assert.equal((await ada.get('/api/calendar/2026-11')).body.events.length, 0);
});

test('moving an event keeps its note, and deleting the event keeps the note’s text', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  const { event } = (await ada.post('/api/events', { title: 'Dentist', date: '2026-12-10' })).body;
  await ada.put('/api/entries/2026-12-10/evening', { rating: 4, note: 'No cavities', eventId: event.id });
  await ada.put(`/api/events/${event.id}`, { title: 'Dentist', date: '2026-12-11' });
  assert.equal((await ada.get('/api/day/2026-12-10')).body.evening.event.date, '2026-12-11');
  assert.equal((await ada.del(`/api/events/${event.id}`)).status, 204);
  const { evening } = (await ada.get('/api/day/2026-12-10')).body;
  assert.equal(evening.event, null);
  assert.equal(evening.note, 'No cavities');
});

test('event input is validated', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  for (const bad of [{ title: ' ' }, { date: '2026-13-01' }, { time: '25:00' }, { time: '9' }, { title: 'x'.repeat(201) }]) {
    assert.equal((await ada.post('/api/events', { title: 'Ok', date: '2026-12-10', ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await ada.get('/api/calendar/2026-13')).status, 400);
  assert.equal((await ada.del('/api/events/999')).status, 404);
  assert.equal((await ada.del('/api/events/abc')).status, 400);
});
