import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

const MINUTE = 60_000;

/** A crew with a clock the test moves, the stars Io and Europa from 09:00, and a way to write in them. */
async function started(t) {
  const clock = { at: Date.parse('2026-12-10T09:00:00Z') };
  const crew = await crewed(t, { now: () => new Date(clock.at) });
  const userId = (name) => crew.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);
  const [io, europa] = crew.tree.addAll(crew.galaxy, userId('owner'), [
    { path: [], title: 'Io', body: 'Volcanoes' },
    { path: ['Moons'], title: 'Europa', body: 'Ice' },
  ]);
  const visit = (user) => user.post(`${crew.at}/visit`);
  const left = (user) => user.post(`${crew.at}/visit/left`);
  const news = async (user) => (await user.get(`${crew.at}/since`)).body;
  /** Writes a text in a star, as that person, and waits until it is saved. */
  async function write(user, star, text) {
    const tab = await connect(crew.base, user, crew.galaxy);
    const note = await tab.open(star);
    note.doc.transact(() => {
      note.text.delete(0, note.text.length);
      note.text.insert(0, text);
    });
    await tab.until(() => tab.last('saved'), 'saved');
    tab.close();
    // The star is saved and let go of when the tab is gone.
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  return { ...crew, clock, io, europa, visit, left, news, write, userId };
}

test('the first visit shows nothing as new; after a break, what others changed and made since is listed', async (t) => {
  const { clock, at, viewer, editor, io, visit, left, news, write } = await started(t);
  const first = await visit(viewer);
  assert.equal(first.status, 200);
  assert.equal(first.body.count, 0);
  assert.deepEqual((await news(viewer)).stars, []);
  await left(viewer);

  clock.at += 3 * 60 * MINUTE;
  await write(editor, io, 'Volcanoes and lava');
  const created = await editor.post(`${at}/stars`, { title: 'Ganymede' });
  assert.equal(created.status, 201);
  clock.at += 60 * MINUTE;

  const again = await visit(viewer);
  assert.equal(again.body.count, 2);
  const { since, stars } = await news(viewer);
  assert.equal(since, '2026-12-10T09:00:00.000Z');
  assert.deepEqual(stars.map(({ title, isNew, people }) => ({ title, isNew, people })), [
    { title: 'Ganymede', isNew: true, people: ['editor'] },
    { title: 'Io', isNew: false, people: ['editor'] },
  ]);
  // The version from before the visit is what Compare starts from.
  const changed = stars.find((star) => star.title === 'Io');
  assert.equal(changed.isTextChanged, true);
  const before = await viewer.get(`${at}/stars/${io}/versions/${changed.before}`);
  assert.equal(before.body.version.body, 'Volcanoes');
  assert.equal(stars.find((star) => star.title === 'Ganymede').before, null);
});

test('your own changes are not new, and a short break keeps the same start until you mark it all as seen', async (t) => {
  const { clock, at, owner, editor, io, europa, visit, left, news, write } = await started(t);
  await visit(owner);
  await visit(editor);
  await left(owner);
  await left(editor);
  clock.at += 2 * 60 * MINUTE;
  await write(editor, io, 'Volcanoes, by the editor');
  await write(owner, europa, 'Ice, by the owner');
  clock.at += 2 * 60 * MINUTE;

  assert.equal((await visit(owner)).body.count, 1);
  assert.deepEqual((await news(owner)).stars.map((star) => star.title), ['Io']);
  assert.equal((await visit(editor)).body.count, 1);
  assert.deepEqual((await news(editor)).stars.map((star) => star.title), ['Europa']);

  // Away for ten minutes is the same visit.
  await left(owner);
  clock.at += 10 * MINUTE;
  assert.equal((await visit(owner)).body.count, 1);

  const done = await owner.post(`${at}/visit/done`);
  assert.equal(done.status, 204);
  assert.equal((await visit(owner)).body.count, 0);
  assert.deepEqual((await news(owner)).stars, []);
});

test('stars in Wreckage are not listed, and only the crew has a feed', async (t) => {
  const { clock, at, viewer, editor, outsider, io, visit, left, news, write } = await started(t);
  await visit(viewer);
  await left(viewer);
  clock.at += 2 * 60 * MINUTE;
  await write(editor, io, 'Gone soon');
  clock.at += 2 * 60 * MINUTE;
  assert.equal((await visit(viewer)).body.count, 1);
  assert.equal((await editor.del(`${at}/stars/${io}`)).status, 204);
  assert.deepEqual((await news(viewer)).stars, []);

  for (const call of [visit(outsider), left(outsider), outsider.get(`${at}/since`), outsider.post(`${at}/visit/done`)]) {
    assert.equal((await call).status, 404);
  }
});
