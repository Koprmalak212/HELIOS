import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { isPublicAddress } from '../src/ics/feed.js';
import { signUp, startApp } from './helpers.js';

const now = () => new Date('2026-12-10T12:00:00Z');
const ics = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...events.flat(), 'END:VCALENDAR', ''].join('\r\n');
const vevent = (...lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'];
const upload = (user, body) => user.post('/api/import/file', body, { 'Content-Type': 'text/calendar' });
const eventsIn = async (user, month) => (await user.get(`/api/calendar/${month}`)).body.events
  .map((event) => `${event.date} ${event.time ?? 'all-day'} ${event.title}`);

test('times land on the user’s clock, whatever timezone the file uses', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada'); // Europe/Amsterdam
  const result = await upload(ada, ics(
    ['BEGIN:VTIMEZONE', 'TZID:W. Europe Standard Time',
      'BEGIN:STANDARD', 'DTSTART:16010101T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10', 'END:STANDARD',
      'BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3', 'END:DAYLIGHT',
      'END:VTIMEZONE'],
    vevent('UID:1', 'DTSTART:20261214T233000Z', 'SUMMARY:Utc'),
    vevent('UID:2', 'DTSTART;TZID=America/New_York:20261214T090000', 'SUMMARY:New York'),
    vevent('UID:3', 'DTSTART;TZID=W. Europe Standard Time:20261216T100000', 'SUMMARY:Outlook'),
    vevent('UID:4', 'DTSTART:20261217T080000', 'SUMMARY:Floating\\, with comma'),
    vevent('UID:5', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261227', 'SUMMARY:Holiday'),
    vevent('UID:6', 'DTSTART:20261218T080000Z', 'STATUS:CANCELLED', 'SUMMARY:Cancelled'),
  ));
  assert.equal(result.status, 200);
  assert.equal(result.body.added, 7);
  assert.deepEqual(await eventsIn(ada, '2026-12'), [
    '2026-12-14 15:00 New York',
    '2026-12-15 00:30 Utc',
    '2026-12-16 10:00 Outlook',
    '2026-12-17 08:00 Floating, with comma',
    '2026-12-24 all-day Holiday',
    '2026-12-25 all-day Holiday',
    '2026-12-26 all-day Holiday',
  ]);
  assert.equal((await ada.get('/api/calendar/2026-12')).body.events[0].source, 'ics');
});

test('repeating events are written out, with exceptions, moves and clock changes', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  await upload(ada, ics(
    vevent('UID:w', 'DTSTART;TZID=Europe/Amsterdam:20200106T190000', 'RRULE:FREQ=WEEKLY;BYDAY=MO', 'EXDATE;TZID=Europe/Amsterdam:20261214T190000', 'SUMMARY:Choir'),
    vevent('UID:w', 'RECURRENCE-ID;TZID=Europe/Amsterdam:20261221T190000', 'DTSTART;TZID=Europe/Amsterdam:20261222T200000', 'SUMMARY:Choir concert'),
  ));
  assert.deepEqual(await eventsIn(ada, '2026-12'),
    ['2026-12-07 19:00 Choir', '2026-12-22 20:00 Choir concert', '2026-12-28 19:00 Choir']);
  assert.equal((await eventsIn(ada, '2027-06'))[0], '2027-06-07 19:00 Choir');
  assert.equal((await eventsIn(ada, '2028-01')).length, 0);
  assert.equal((await eventsIn(ada, '2025-11')).length, 0);
});

test('importing again updates events, keeps notes attached, and drops what was cancelled', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  const dentist = (start) => vevent('UID:d', `DTSTART:${start}`, 'SUMMARY:Dentist');
  const gym = (...extra) => vevent('UID:g', 'DTSTART:20261211T170000Z', 'SUMMARY:Gym', ...extra);
  await upload(ada, ics(dentist('20261210T090000Z'), gym()));
  const { id } = (await ada.get('/api/day/2026-12-10')).body.events[0];
  await ada.put('/api/entries/2026-12-10/evening', { rating: 4, eventId: id });
  await ada.post('/api/events', { title: 'Own event', date: '2026-12-11' });

  assert.deepEqual((await upload(ada, ics(dentist('20261210T090000Z'), gym()))).body,
    { added: 0, updated: 0, removed: 0, unchanged: 2, skipped: 0, shortened: false });
  const again = await upload(ada, ics(dentist('20261217T090000Z'), gym('STATUS:CANCELLED')));
  assert.equal(again.body.updated, 1);
  assert.equal(again.body.removed, 1);
  assert.deepEqual(await eventsIn(ada, '2026-12'), ['2026-12-11 all-day Own event', '2026-12-17 10:00 Dentist']);
  assert.equal((await ada.get('/api/day/2026-12-10')).body.evening.event.date, '2026-12-17');

  assert.deepEqual((await ada.del('/api/imported-events')).body, { removed: 1 });
  assert.deepEqual(await eventsIn(ada, '2026-12'), ['2026-12-11 all-day Own event']);
});

test('unreadable, broken and endless calendars get a clear answer', async (t) => {
  const { base } = await startApp(t, { now, importTimeout: 1500 });
  const ada = await signUp(base, 'ada');
  assert.equal((await upload(ada, '<html>Sign in</html>')).status, 400);
  assert.equal((await upload(ada, 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nnonsense')).status, 400);
  const partly = await upload(ada, ics(
    vevent('UID:a', 'SUMMARY:No start'), vevent('UID:b', 'DTSTART:20261212T100000Z', 'SUMMARY:Fine')));
  assert.equal(partly.body.added, 1);
  assert.equal(partly.body.skipped, 1);

  // The server keeps answering others while this one runs into its time limit.
  const endless = upload(ada, ics(vevent('UID:e', 'DTSTART:20260101T100000Z', 'RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30', 'SUMMARY:Never')));
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  const started = performance.now();
  assert.equal((await ada.get('/api/me')).status, 200);
  assert.ok(performance.now() - started < 500);
  assert.equal((await upload(ada, ics())).status, 429);
  assert.equal((await endless).status, 422);
  assert.equal((await upload(ada, ics())).status, 200);
});

test('a feed is followed through redirects, and only public addresses are allowed', async (t) => {
  const feed = http.createServer((req, res) => {
    if (req.url === '/moved') return res.writeHead(302, { Location: '/cal.ics' }).end();
    if (req.url === '/loop') return res.writeHead(302, { Location: '/loop' }).end();
    if (req.url === '/file') return res.writeHead(302, { Location: 'file:///etc/passwd' }).end();
    if (req.url !== '/cal.ics') return res.writeHead(404).end();
    res.end(ics(vevent('UID:1', 'DTSTART:20261214T100000Z', 'SUMMARY:From feed')));
  });
  await new Promise((resolve) => { feed.listen(0, '127.0.0.1', resolve); });
  t.after(() => feed.close());
  const address = `http://127.0.0.1:${feed.address().port}`;

  const open = await startApp(t, { now, allowPrivateFeeds: true });
  const ada = await signUp(open.base, 'ada');
  const fromUrl = (user, url) => user.post('/api/import/url', { url });
  assert.equal((await fromUrl(ada, `${address}/moved`)).body.added, 1);
  for (const path of ['/loop', '/missing']) assert.equal((await fromUrl(ada, address + path)).status, 422, path);
  for (const url of [`${address}/file`, 'ftp://example.com/a.ics', 'not a url', '']) {
    assert.equal((await fromUrl(ada, url)).status, 400, url);
  }

  const normal = await startApp(t, { now });
  const bob = await signUp(normal.base, 'bob');
  const { port } = feed.address();
  for (const host of ['127.0.0.1', 'localhost', '[::1]', '[::ffff:127.0.0.1]', '0x7f.1', '10.0.0.1', '169.254.169.254', '192.168.1.1']) {
    const refused = await fromUrl(bob, `http://${host}:${port}/cal.ics`);
    assert.equal(refused.status, 400, host);
    assert.match(refused.body.error, /public internet/, host);
  }
});

test('address ranges', () => {
  for (const address of ['8.8.8.8', '172.32.0.1', '2a00:1450:4001::1', '2001:4860:4860::8888']) assert.ok(isPublicAddress(address), address);
  for (const address of ['172.16.0.1', '100.64.0.1', '0.0.0.0', '::', '::1', 'fe80::1', 'fd00::1', '2002:7f00:1::', '64:ff9b::7f00:1', 'x']) {
    assert.ok(!isPublicAddress(address), address);
  }
});
