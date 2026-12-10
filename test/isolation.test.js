import assert from 'node:assert/strict';
import { test } from 'node:test';
import { client, signUp, startApp } from './helpers.js';

const now = () => new Date('2026-12-10T12:00:00Z');
const READS = ['/day/today', '/day/2026-12-10', '/calendar/2026-12', '/search', '/search?q=note', '/tags', '/titles',
  '/export.json', '/export.md'];

/** Ada has private data. Bob is signed in as somebody else. */
async function twoUsers(t) {
  const { base, db } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  const bob = await signUp(base, 'bob');
  const { event } = (await ada.post('/api/events', { title: 'Secret clinic', date: '2026-12-10', time: '09:00' })).body;
  await ada.put('/api/entries/2026-12-10/morning', { mood: 1, energy: 1, intention: 'Secret intention' });
  await ada.put('/api/entries/2026-12-10/evening', {
    rating: 5, win: 'Secret win', title: 'Secret title', note: 'Secret note #secret', eventId: event.id,
  });
  const adaId = db.prepare("SELECT id FROM users WHERE email = 'ada@example.com'").get().id;
  const adaRows = () => JSON.stringify(['entries', 'events', 'tags'].map(
    (table) => db.prepare(`SELECT * FROM ${table} WHERE user_id = ? ORDER BY id`).all(adaId)));
  return { db, ada, bob, event, adaRows };
}

test('signed out, every data route answers 401', async (t) => {
  const { base } = await startApp(t, { now });
  const visitor = client(base);
  for (const path of READS) assert.equal((await visitor.get(`/api${path}`)).status, 401, path);
  assert.equal((await visitor.put('/api/entries/2026-12-10/morning', { mood: 3, energy: 3 })).status, 401);
  assert.equal((await visitor.post('/api/events', { title: 'x', date: '2026-12-10' })).status, 401);
  assert.equal((await visitor.del('/api/events/1')).status, 401);
});

test('user A’s data appears in nothing user B can read', async (t) => {
  const { ada, bob } = await twoUsers(t);
  for (const path of READS) {
    assert.match(JSON.stringify((await ada.get(`/api${path}`)).body), /secret/i, `${path} shows Ada her own data`);
    const seen = await bob.get(`/api${path}`);
    assert.equal(seen.status, 200, path);
    assert.doesNotMatch(JSON.stringify(seen.body), /secret/i, path);
  }
});

test('user B’s insights stay empty whatever user A writes', async (t) => {
  const { ada, bob } = await twoUsers(t);
  assert.equal((await ada.get('/api/insights')).body.daysWritten, 1);
  const { body } = await bob.get('/api/insights');
  assert.equal(body.daysWritten, 0);
  assert.equal(body.streak.days, 0);
  assert.deepEqual(body.daylight, []);
  assert.ok(body.last30.every((day) => day.rating === null && !day.written));
});

test('user B cannot change, delete or attach to user A’s data', async (t) => {
  const { bob, event, adaRows } = await twoUsers(t);
  const before = adaRows();

  assert.equal((await bob.put(`/api/events/${event.id}`, { title: 'Mine now', date: '2026-12-10' })).status, 404);
  assert.equal((await bob.del(`/api/events/${event.id}`)).status, 404);
  assert.equal((await bob.del('/api/entries/2026-12-10/evening')).status, 404);
  const attach = await bob.put('/api/entries/2026-12-10/evening', { rating: 2, eventId: event.id });
  assert.equal(attach.status, 400);
  assert.doesNotMatch(JSON.stringify(attach.body), /secret/i);

  // The same date, and someone else's ids in the body, still only touch Bob's own entry.
  const own = await bob.put('/api/entries/2026-12-10/evening', { rating: 2, id: 1, user_id: 1, userId: 1 });
  assert.equal(own.status, 200);
  assert.equal(adaRows(), before);
});

test('links never cross between users, even with the same titles and dates', async (t) => {
  const { db, ada, bob } = await twoUsers(t);
  const written = await bob.put('/api/entries/2026-12-09/evening', { rating: 3, note: '[[Secret title]] [[2026-12-10]]' });
  assert.deepEqual(written.body.evening.links, {});
  assert.deepEqual((await ada.get('/api/day/2026-12-10')).body.evening.backlinks, []);

  // Even if a row linking the two ever got into the table, neither side would see it.
  const idOf = db.prepare(`SELECT e.id FROM entries e JOIN users u ON u.id = e.user_id
    WHERE u.email = ? AND e.kind = 'evening'`).pluck();
  db.prepare('INSERT INTO links VALUES (?, ?)').run(idOf.get('bob@example.com'), idOf.get('ada@example.com'));
  assert.deepEqual((await bob.get('/api/day/2026-12-09')).body.evening.links, {});
  assert.deepEqual((await ada.get('/api/day/2026-12-10')).body.evening.backlinks, []);
});

test('importing or removing the same calendar leaves the other user’s copy alone', async (t) => {
  const { ada, bob, adaRows } = await twoUsers(t);
  const calendar = (title) => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:shared', 'DTSTART:20261212T100000Z', `SUMMARY:${title}`,
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const upload = (user, title) => user.post('/api/import/file', calendar(title), { 'Content-Type': 'text/calendar' });
  await upload(ada, 'Secret meeting');
  const before = adaRows();
  assert.equal((await upload(bob, 'Other title')).body.added, 1);
  assert.deepEqual((await bob.del('/api/imported-events')).body, { removed: 1 });
  assert.equal(adaRows(), before);
});
