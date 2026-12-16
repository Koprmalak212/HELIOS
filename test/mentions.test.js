import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findMentions } from '../src/shared/syntax.js';
import { crewed } from './helpers.js';

const at = (text, mentions) => mentions.map(({ from, to }) => text.slice(from, to));

test('a mention is the name as a whole word, outside links, code and properties', () => {
  const text = 'Io is hot. io too. Not Iota, not #Io, not [[Io]], not ![[Io]], not `Io`, not [Io](Io.md), not [the moon](https://x.io/Io), not https://x.io/Io.\n```\nIo\n```\nIo!';
  const found = findMentions(text, ['Io']);
  assert.deepEqual(at(text, found), ['Io', 'io', 'Io']);
  assert.deepEqual(found.map(({ from }) => from), [0, 11, text.length - 3]);
  assert.equal(found[1].name, 'Io');

  const top = '---\ntitle: Io\naliases: [Io]\n---\nIo';
  assert.deepEqual(findMentions(top, ['Io']).map(({ from }) => from), [top.length - 2]);

  // The longest name wins where two overlap, and names are found in any letters.
  const spot = 'The Great Red Spot and the red spot. Jove! Ölmez and ölmez.';
  assert.deepEqual(at(spot, findMentions(spot, ['Red Spot', 'Great Red Spot', 'Jove', 'Ölmez'])), ['Great Red Spot', 'red spot', 'Jove', 'Ölmez', 'ölmez']);
  assert.deepEqual(findMentions('A (moon) and $moon', ['moon']).length, 2);
  assert.deepEqual(at('I like C++ (lang) a lot', findMentions('I like C++ (lang) a lot', ['C++ (lang)'])), ['C++ (lang)']);
  // Names without letters or digits, and names of one character, find nothing.
  assert.deepEqual(findMentions('a ... a', ['...', 'a', '']), []);
});

test('unlinked mentions: everybody sees them, editors turn them into links', async (t) => {
  const crew = await crewed(t);
  const { owner, editor, viewer, outsider, at: base, db, galaxy } = crew;
  const ownerId = db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const [io, trip, other, , myth] = crew.tree.addAll(galaxy, ownerId, [
    { path: ['Moons'], title: 'Io', body: '---\naliases: [Ioh]\n---\nA moon.' },
    { path: [], title: 'Trip', body: 'We saw Io and io again. Ioh! Also [[Io]].' },
    { path: [], title: 'Other', body: 'Nothing here about iota.' },
    { path: ['Fiction'], title: 'Io', body: 'A priestess.' },
    { path: ['Fiction'], title: 'Myth', body: 'Io was a priestess.' },
  ]);
  const body = (star) => db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(star);

  const { status, body: list } = await viewer.get(`${base}/stars/${io}/mentions`);
  assert.equal(status, 200);
  assert.deepEqual(list.stars.map((star) => [star.title, star.mentions.map((one) => [one.at, one.text])]), [
    ['Myth', [[0, 'Io']]],
    ['Trip', [[7, 'Io'], [14, 'io'], [24, 'Ioh']]],
  ]);
  assert.deepEqual(list.stars[1].mentions[0].context, { before: 'We saw ', found: 'Io', after: ' and io again. Ioh! Also Io.' });
  assert.equal(list.hasMore, false);
  assert.equal(other > 0, true);
  assert.equal((await outsider.get(`${base}/stars/${io}/mentions`)).status, 404);

  const link = (who, input) => who.post(`${base}/stars/${io}/mentions/link`, input);
  assert.equal((await link(viewer, { from: trip, at: 14 })).status, 403);
  assert.equal((await link(editor, { from: io, at: 0 })).status, 400);
  assert.equal((await link(editor, { from: trip, at: 'x' })).status, 400);
  assert.equal((await link(editor, { from: 999999, at: 0 })).status, 404);

  // One mention: it keeps its letters, and the link still leads here.
  assert.deepEqual((await link(editor, { from: trip, at: 14 })).body, { linked: 1 });
  assert.equal(body(trip), 'We saw Io and [[io]] again. Ioh! Also [[Io]].');
  // The text changed under it: that place is no mention any more.
  assert.equal((await link(editor, { from: trip, at: 14 })).status, 409);

  // All of them in one star, with the alias shown as written.
  assert.deepEqual((await link(owner, { from: trip })).body, { linked: 2 });
  assert.equal(body(trip), 'We saw [[Io]] and [[io]] again. [[Io|Ioh]]! Also [[Io]].');
  // In a sector with an Io of its own, the link names the way to this one.
  assert.deepEqual((await link(editor, { from: myth, at: 0 })).body, { linked: 1 });
  assert.equal(body(myth), '[[Moons/Io|Io]] was a priestess.');

  const after = await viewer.get(`${base}/stars/${io}/mentions`);
  assert.deepEqual(after.body.stars, []);
  const backlinks = (await viewer.get(`${base}/stars/${io}`)).body.backlinks.map((one) => one.title);
  assert.deepEqual(backlinks, ['Myth', 'Trip']);
});

test('looking for mentions stops after reading a few million characters, so one galaxy cannot hold up the server', async (t) => {
  const crew = await crewed(t);
  const { viewer, at, db } = crew;
  const ownerId = db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const filler = `${'word '.repeat(80_000)}\n`;
  const [titan] = crew.tree.addAll(crew.galaxy, ownerId, [
    { path: [], title: 'Titan', body: `---\naliases: T${' '.repeat(100_000)}x\n---\n` },
    // Titan only in code: the search index finds them, but they are no mentions.
    ...Array.from({ length: 6 }, (_, i) => ({ path: [], title: `Code ${i}`, body: `${filler}\`\`\`\nTitan\n\`\`\`\n` })),
  ]);
  const started = performance.now();
  const found = await viewer.get(`${at}/stars/${titan}/mentions`);
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
  assert.deepEqual(found.body, { stars: [], hasMore: true });
});
