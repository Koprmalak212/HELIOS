import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO, seed } from '../scripts/seed.js';
import { client, signUp, startApp } from './helpers.js';

const clock = new Date('2026-12-10T21:00:00Z');
const now = () => clock;

test('the JSON export holds everything except the password', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  const { event } = (await ada.post('/api/events', { title: 'Dentist', date: '2026-12-10', time: '15:30' })).body;
  await ada.put('/api/entries/2026-12-10/morning', { mood: 4, energy: 3, sleepHours: 7.5, intention: 'Floss' });
  await ada.put('/api/entries/2026-12-10/evening', { rating: 5, title: 'Teeth', note: 'See [[2026-12-10 morning]] #health', eventId: event.id });

  const { headers, body } = await ada.get('/api/export.json');
  assert.equal(headers.get('content-disposition'), 'attachment; filename=helios-2026-12-10.json');
  assert.equal(body.profile.email, 'ada@example.com');
  assert.deepEqual(body.entries.map((entry) => entry.kind), ['morning', 'evening']);
  assert.equal(body.entries[0].backlinks.length, 1);
  assert.deepEqual(body.entries[1].tags, ['health']);
  assert.equal(body.entries[1].event.id, body.events[0].id);
  assert.doesNotMatch(JSON.stringify(body), /\$2b\$|password/i);
});

test('the Markdown export reads as a journal', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  await ada.post('/api/events', { title: 'Dentist', date: '2026-12-10', time: '15:30' });
  await ada.put('/api/entries/2026-12-10/evening', { rating: 5, win: 'No cavities', title: 'Teeth', note: 'Line one\nLine two #health' });
  const { headers, body } = await ada.get('/api/export.md');
  assert.match(headers.get('content-type'), /^text\/markdown/);
  assert.equal(body, `# HELIOS journal of ada

Exported on 2026-12-10.

## Thursday 10 December 2026

### Events

- 15:30 Dentist

### Evening wrap-up (22:00)

- Day: 5/5
- One win: No cavities

#### Teeth

Line one
Line two #health
`);
});

test('the demo account can be seeded again and again without touching other accounts', async (t) => {
  const { base, db } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  await ada.put('/api/entries/2026-12-10/morning', { mood: 4, energy: 3 });
  seed(db, clock, 4);
  seed(db, clock, 4);
  assert.equal(db.prepare('SELECT COUNT(*) FROM users').pluck().get(), 2);
  assert.equal((await ada.get('/api/export.json')).body.entries.length, 1);

  const demo = client(base);
  assert.equal((await demo.post('/api/login', DEMO)).status, 200);
  const insights = (await demo.get('/api/insights')).body;
  assert.ok(insights.daysWritten >= 30);
  assert.ok(insights.best && insights.worst);
  assert.ok(insights.weekdays.every((day) => day.count >= 4));
  const { entries, events } = (await demo.get('/api/export.json')).body;
  assert.ok(entries.every((entry) => entry.createdAt <= clock.toISOString()));
  assert.ok(entries.some((entry) => entry.backlinks.length) && entries.some((entry) => entry.event));
  assert.deepEqual(new Set(events.map((event) => event.source)), new Set(['manual', 'ics']));
});
