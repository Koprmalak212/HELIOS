import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placesIn, placesOf } from '../src/server/replace.js';
import { crewed } from './helpers.js';

test('find and replace finds a text as typed, or only as a whole word, with or without the same capitals', () => {
  const text = 'Moon, moonlight and the MOON. Honeymoon.';
  assert.equal(placesOf(text, 'moon').length, 4);
  assert.deepEqual(placesOf(text, 'moon', { matchCase: true }), [[6, 10], [35, 39]]);
  assert.deepEqual(placesOf(text, 'moon', { wholeWord: true }), [[0, 4], [24, 28]]);
  assert.deepEqual(placesOf(text, 'Moon', { wholeWord: true, matchCase: true }), [[0, 4]]);
  // What a regular expression would do with these is not done.
  assert.deepEqual(placesOf('a.b axb (c)', 'a.b'), [[0, 3]]);
  assert.deepEqual(placesOf('a.b axb (c)', '(c)'), [[8, 11]]);
  assert.deepEqual(placesOf('Ünïcode ünïcode', 'ÜNÏCODE', { wholeWord: true }), [[0, 7], [8, 15]]);
  assert.deepEqual(placesOf('', 'x'), []);
  // What a link leads to changes by renaming that star, which keeps all links working.
  assert.deepEqual(placesIn('A moon: [[The Moon]], [[Io|a moon]], [the moon](The%20Moon.md), ![[moon.png]].', { find: 'moon' }), { places: [[2, 6]], inLinks: 5 });
  // Nor where a text points at one of its pictures: it would point at nothing. The words for the picture can change.
  const picture = '![pictures of Io](pictures/0123456789abcdef.png) and pictures';
  assert.deepEqual(placesIn(picture, { find: 'pictures' }), { places: [[2, 10], [53, 61]], inLinks: 1 });
  assert.deepEqual(placesIn(picture, { find: 'png' }), { places: [], inLinks: 1 });
  assert.deepEqual(placesIn(picture, { find: '0123' }), { places: [], inLinks: 1 });
});

test('editors and owners replace a text in the stars they choose, after a backup that can put it back', async (t) => {
  const { owner, editor, viewer, outsider, at } = await crewed(t);
  const make = async (title, text) => (await editor.post(`${at}/stars`, { title, text })).body.id;
  const titan = await make('Titan', 'Titan is a moon of [[Saturn]].\nThe moon has lakes. A moonlit night.');
  const europa = await make('Europa', 'Europa is a moon of Jupiter.');
  const mars = await make('Mars', 'No moon here, only Phobos and Deimos.');
  const linked = await make('Links', 'See [[Titan]] for the moon of [[Saturn|the moon planet]].');
  const textOf = async (id) => (await viewer.get(`${at}/stars/${id}/text`)).body.body;

  for (const [person, status] of [[viewer, 403], [outsider, 404]]) {
    assert.equal((await person.get(`${at}/replace?find=moon`)).status, status);
    assert.equal((await person.post(`${at}/replace`, { find: 'moon', with: 'satellite', stars: [titan] })).status, status);
  }

  const found = (await editor.get(`${at}/replace?find=moon&wholeWord=1`)).body;
  assert.deepEqual([found.times, found.starCount, found.inLinks, found.hasMore], [5, 4, 1, false]);
  assert.deepEqual(found.stars.map(({ title, times }) => [title, times]), [['Europa', 1], ['Links', 1], ['Mars', 1], ['Titan', 2]]);
  assert.deepEqual(found.stars[3].excerpts, [
    { before: 'Titan is a ', found: 'moon', after: ' of [[Saturn]].' },
    { before: 'The ', found: 'moon', after: ' has lakes. A moonlit night.' },
  ]);
  assert.equal((await editor.get(`${at}/replace?find=moon`)).body.times, 6);

  const { backups: before } = (await owner.get(`${at}/backups`)).body;
  const done = await editor.post(`${at}/replace`, { find: 'moon', with: 'satellite', wholeWord: true, stars: [titan, mars, linked, titan, 999_999] });
  assert.equal(done.status, 200);
  assert.deepEqual([done.body.times, done.body.changed.map(({ title, times }) => [title, times]), done.body.tooLong], [4, [['Titan', 2], ['Mars', 1], ['Links', 1]], []]);
  assert.equal(await textOf(linked), 'See [[Titan]] for the satellite of [[Saturn|the moon planet]].');
  assert.equal(await textOf(titan), 'Titan is a satellite of [[Saturn]].\nThe satellite has lakes. A moonlit night.');
  assert.equal(await textOf(mars), 'No satellite here, only Phobos and Deimos.');
  assert.equal(await textOf(europa), 'Europa is a moon of Jupiter.', 'a star that was not chosen stays');

  const { backups } = (await owner.get(`${at}/backups`)).body;
  assert.equal(backups.length, before.length + 1);
  const backup = backups.find(({ id }) => id === done.body.backup);
  assert.deepEqual([backup.kind, backup.reason, backup.name, backup.madeBy], ['before', 'replace', 'moon', 'editor']);
  assert.equal((await owner.post(`${at}/backups/${backup.id}/restore`, { star: titan })).status, 200);
  assert.equal(await textOf(titan), 'Titan is a moon of [[Saturn]].\nThe moon has lakes. A moonlit night.');

  // When nothing changes, no backup is kept.
  const nothing = await editor.post(`${at}/replace`, { find: 'Callisto', with: 'Io', stars: [europa] });
  assert.deepEqual([nothing.body.times, nothing.body.backup], [0, null]);
  assert.equal((await owner.get(`${at}/backups`)).body.backups.length, backups.length + 1, 'only the one before putting back');

  // Spaces count, and the text is one line.
  assert.equal((await editor.get(`${at}/replace?find=${encodeURIComponent(' of ')}`)).body.times, 3);
  for (const [body, message] of [
    [{ find: '', with: 'x', stars: [titan] }, 'Type what to look for.'],
    [{ find: 'moon', with: 'moon', stars: [titan] }, 'That is the same text.'],
    [{ find: 'moon', with: 'a\nb', stars: [titan] }, 'Find and replace work on one line at a time, without tabs.'],
    [{ find: 'x'.repeat(201), with: '', stars: [titan] }, 'Keep this under 200 characters.'],
    [{ find: 'moon', with: '', stars: [] }, 'Choose at least one star.'],
    [{ find: 'moon', with: '', stars: ['1'] }, 'That is not a list of stars.'],
  ]) {
    const refused = await editor.post(`${at}/replace`, body);
    assert.deepEqual([refused.status, refused.body.error], [400, message], JSON.stringify(body));
  }
  // Nothing typed in its place removes it.
  await editor.post(`${at}/replace`, { find: ' Deimos', with: '', stars: [mars] });
  assert.equal(await textOf(mars), 'No satellite here, only Phobos and.');
});
