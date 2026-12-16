import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineDiff } from '../src/client/js/galaxy/diff.js';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

/** A crew with a clock that the test can move, and the star “Io”, imported with a text. */
async function started(t) {
  const clock = { at: Date.parse('2026-12-10T12:00:00Z') };
  const crew = await crewed(t, { now: () => new Date(clock.at) });
  const [star] = crew.tree.addAll(crew.galaxy, 1, [{ path: [], title: 'Io', body: 'First' }]);
  const tab = await connect(crew.base, crew.editor, crew.galaxy);
  const note = await tab.open(star);
  const at = `${crew.at}/stars/${star}/versions`;
  let saves = 0;
  /** Types and waits until it is saved. */
  async function write(text) {
    note.doc.transact(() => {
      note.text.delete(0, note.text.length);
      note.text.insert(0, text);
    });
    saves += 1;
    await tab.until(() => tab.last('saved')?.received === saves, `save ${saves}`);
  }
  const list = async (user = crew.viewer) => (await user.get(at)).body.versions;
  const bodies = async () => Promise.all((await list()).map(async ({ id }) => (await crew.viewer.get(`${at}/${id}`)).body.version.body));
  return { ...crew, clock, star, tab, note, at, write, list, bodies, body: () => crew.db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(star) };
}

test('a version is kept every few minutes, when the writing stops, and from before the first change', async (t) => {
  const { clock, tab, write, list, bodies } = await started(t);
  assert.deepEqual(await list(), []);
  await write('Second');
  // The text from the import, which nobody had a version of.
  const start = await bodies();
  assert.equal(start.at(-1), 'First');
  clock.at += 60_000;
  await write('Third');
  assert.deepEqual(await bodies(), start);
  clock.at += 5 * 60_000;
  await write('Fourth');
  assert.equal((await bodies())[0], 'Fourth');
  clock.at += 1000;
  await write('Fifth');
  tab.close();
  await tab.closed();
  for (let i = 0; i < 50 && (await bodies())[0] !== 'Fifth'; i += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal((await bodies())[0], 'Fifth');
  assert.deepEqual((await list())[0].people, ['editor']);
});

test('an editor keeps a version and restores one, also for who has the star open', async (t) => {
  const { editor, at, write, list, bodies, note, body, tab } = await started(t);
  await write('Good text');
  assert.deepEqual((await editor.post(at)).body, { isNew: true });
  assert.deepEqual((await editor.post(at)).body, { isNew: false });
  const [{ id: good, reason }] = await list();
  assert.equal(reason, 'manual');
  await write('Oh no');
  assert.equal((await editor.post(`${at}/${good}/restore`)).status, 204);
  await note.says('Good text');
  assert.equal(body(), 'Good text');
  // What was replaced can be restored as well.
  assert.equal((await bodies())[0], 'Oh no');
  assert.equal((await list())[0].reason, 'restore');
  assert.ok(tab.last('versions'));
});

test('a viewer reads versions but changes nothing, and nobody reaches versions of another star', async (t) => {
  const { viewer, editor, outsider, at, at: path, elsewhere, star, write, list, body, tree, galaxy } = await started(t);
  await write('Second');
  const [{ id }] = await list(viewer);
  assert.equal((await viewer.post(at)).status, 403);
  assert.equal((await viewer.post(`${at}/${id}/restore`)).status, 403);
  for (const url of [path, `${path}/${id}`, `/api/galaxies/${elsewhere}/stars/${star}/versions`, `/api/galaxies/${elsewhere}/stars/${star}/versions/${id}`]) {
    assert.equal((await outsider.get(url)).status, 404);
  }
  assert.equal((await outsider.post(`/api/galaxies/${elsewhere}/stars/${star}/versions/${id}/restore`)).status, 404);
  const [other] = tree.addAll(galaxy, 1, [{ path: [], title: 'Europa', body: 'Ice' }]);
  assert.equal((await editor.get(path.replace(`/${star}/`, `/${other}/`) + `/${id}`)).status, 404);
  assert.equal((await editor.post(`${path.replace(`/${star}/`, `/${other}/`)}/${id}/restore`)).status, 404);
  assert.equal(body(), 'Second');
});

test('comparing two texts gives the lines that change', () => {
  const signs = (from, to) => lineDiff(from, to).map(({ type, text }) => `${{ same: ' ', in: '+', out: '-' }[type]}${text}`);
  assert.deepEqual(signs('a\nb\nc', 'a\nc'), [' a', '-b', ' c']);
  assert.deepEqual(signs('a\nb\nc\nd', 'a\nx\nc\ny\nd'), [' a', '-b', '+x', ' c', '+y', ' d']);
  assert.deepEqual(signs('', 'a'), ['-', '+a']);
  assert.deepEqual(signs('same', 'same'), [' same']);
  // Too much to compare line by line, but still right.
  const many = (letter) => Array.from({ length: 3000 }, (_, i) => `${letter}${i}`).join('\n');
  assert.equal(signs(many('a'), many('b')).length, 6000);
});
