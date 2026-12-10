import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNote } from '../public/js/note-syntax.js';
import { signUp, startApp } from './helpers.js';

const now = () => new Date('2026-12-10T12:00:00Z');
const evening = (user, day, fields) => user.put(`/api/entries/2026-12-${day}/evening`, { rating: 3, ...fields });
const dayOf = async (user, day) => (await user.get(`/api/day/2026-12-${day}`)).body;
const found = async (user, q) => (await user.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results.map((note) => note.date.slice(8));

test('note text splits into links, tags and plain text', () => {
  assert.deepEqual(parseNote('See [[Garden  Plan]], #Home'), [
    { type: 'text', text: 'See ' },
    { type: 'link', text: 'Garden  Plan', target: 'garden plan' },
    { type: 'text', text: ', ' },
    { type: 'tag', text: '#Home', name: 'home' },
  ]);
  const tags = (text) => parseNote(text).filter((part) => part.type === 'tag').map((part) => part.name);
  assert.deepEqual(tags('#één #2fast (#paren) #a-b_c.'), ['één', '2fast', 'paren', 'a-b_c']);
  assert.deepEqual(tags('#1 C#sharp a.html#part ## # example.com/#x'), []);
  assert.deepEqual(parseNote('[[ ]] [[a\nb]] [[]]'), [{ type: 'text', text: '[[ ]] [[a\nb]] [[]]' }]);
  assert.deepEqual(parseNote(null), []);
});

test('links resolve by title, date and kind, and show up as backlinks', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  await evening(ada, '05', { title: 'Garden plan', note: 'Beds and paths' });
  await ada.put('/api/entries/2026-12-06/morning', { mood: 3, energy: 3, intention: 'Dig, see [[garden PLAN]]' });
  await evening(ada, '07', { note: '[[2026-12-05]], [[2026-12-06]], [[2026-12-06 evening]] and [[Nowhere]]' });

  assert.deepEqual((await dayOf(ada, '07')).evening.links, {
    '2026-12-05': { date: '2026-12-05', kind: 'evening' },
    '2026-12-06': { date: '2026-12-06', kind: 'morning' },
  });
  assert.deepEqual((await dayOf(ada, '05')).evening.backlinks.map((link) => `${link.date} ${link.kind}`),
    ['2026-12-07 evening', '2026-12-06 morning']);
});

test('a link written first starts working when its note appears, and stops when it goes', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  await evening(ada, '05', { note: 'Later: [[Reading list]]' });
  assert.deepEqual((await dayOf(ada, '05')).evening.links, {});
  const saved = await evening(ada, '06', { title: 'Reading list' });
  assert.equal(saved.body.evening.backlinks.length, 1);
  assert.deepEqual((await dayOf(ada, '05')).evening.links, { 'reading list': { date: '2026-12-06', kind: 'evening' } });
  await ada.del('/api/entries/2026-12-06/evening');
  assert.deepEqual((await dayOf(ada, '05')).evening.links, {});
});

test('search by word, tag and attached event', async (t) => {
  const { base } = await startApp(t, { now });
  const ada = await signUp(base, 'ada');
  const { event } = (await ada.post('/api/events', { title: 'Dentist', date: '2026-12-05' })).body;
  await evening(ada, '05', { note: 'Koffie in het Café #Family', eventId: event.id });
  await evening(ada, '06', { win: '100% done_ish', note: '#family #work' });
  await evening(ada, '07', {});

  assert.deepEqual(await found(ada, ''), ['06', '05']);
  assert.deepEqual(await found(ada, 'cafe'), ['05']);
  assert.deepEqual(await found(ada, 'CAFÉ koffie'), ['05']);
  assert.deepEqual(await found(ada, 'dentist'), ['05']);
  assert.deepEqual(await found(ada, '#family'), ['06', '05']);
  assert.deepEqual(await found(ada, '#family koffie'), ['05']);
  assert.deepEqual(await found(ada, '#fam'), []);
  // Characters with a meaning in SQL patterns are searched for as they are.
  assert.deepEqual(await found(ada, '100%'), ['06']);
  assert.deepEqual(await found(ada, '%'), ['06']);
  assert.deepEqual(await found(ada, "' OR 1=1 --"), []);

  assert.deepEqual((await ada.get('/api/tags')).body.tags, [{ name: 'family', count: 2 }, { name: 'work', count: 1 }]);
  await evening(ada, '06', { note: 'No tags now' });
  assert.deepEqual((await ada.get('/api/tags')).body.tags, [{ name: 'family', count: 1 }]);
});
