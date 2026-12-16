import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPropertyName, lanesOf, MAX_LANES, propertyChange } from '../src/shared/properties.js';
import { fieldsOf, propertiesOf } from '../src/shared/syntax.js';
import { crewed } from './helpers.js';

test('the properties at the top of a note, as Obsidian writes them', () => {
  const text = [
    '---',
    'status: draft',
    'Due: 2026-12-20',
    'rating: 4',
    'title with spaces: "Quoted, with a comma"',
    "single: 'one'",
    'authors: [Ann, "Bo Lee", Cy]',
    'aliases:',
    '  - Moon',
    '  - Luna',
    'tags: [moon, rock]',
    'empty:',
    '# a comment',
    '  stray: indented, not a property',
    'nested:',
    '  deeper: not a list',
    'status: second time is ignored',
    '---',
    '# The note',
    'status: not a property, it is below',
  ].join('\n');
  assert.deepEqual(propertiesOf(text), {
    status: 'draft',
    Due: '2026-12-20',
    rating: '4',
    'title with spaces': 'Quoted, with a comma',
    single: 'one',
    authors: ['Ann', 'Bo Lee', 'Cy'],
    aliases: ['Moon', 'Luna'],
    empty: '',
    nested: '',
  });
  assert.deepEqual(propertiesOf('No properties here.\n---\nstatus: x\n---'), {});
  assert.deepEqual(propertiesOf(''), {});
  // Long values are cut, and only so many properties are read.
  const long = propertiesOf(`---\nnote: ${'x'.repeat(500)}\n---`);
  assert.equal(long.note.length, 300);
  assert.ok(long.note.endsWith('…'));
  const many = propertiesOf(`---\n${Array.from({ length: 40 }, (_, i) => `key${i}: ${i}`).join('\n')}\n---`);
  assert.equal(Object.keys(many).length, 30);
});

test('the properties page lists every star with its sector, tags and properties, for the crew only', async (t) => {
  const crew = await crewed(t);
  const { viewer, outsider, at, db } = crew;
  const ownerId = db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const [io, europa, plain] = crew.tree.addAll(crew.galaxy, ownerId, [
    { path: ['Moons'], title: 'Io', body: '---\nstatus: done\ndiameter: 3643\ntags: [moon]\n---\nVolcanic. #hot' },
    { path: ['Moons'], title: 'Europa', body: '---\nStatus: draft\nauthors:\n  - Ann\n  - Bo\n---\nIce.' },
    { path: [], title: 'Plain', body: 'Nothing on top.' },
  ]);
  const moons = db.prepare("SELECT id FROM sectors WHERE galaxy_id = ? AND name = 'Moons'").pluck().get(crew.galaxy);
  const { status, body } = await viewer.get(`${at}/properties`);
  assert.equal(status, 200);
  // Keys are found without minding capitals, the most used first, and tags are a column of their own.
  assert.deepEqual(body.keys, [{ key: 'status', count: 2 }, { key: 'authors', count: 1 }, { key: 'diameter', count: 1 }]);
  const byId = new Map(body.stars.map((star) => [star.id, star]));
  assert.equal(body.stars.length, 3);
  assert.deepEqual(byId.get(io), { id: io, title: 'Io', sectorId: moons, tags: ['moon', 'hot'], properties: { status: 'done', diameter: '3643' }, createdAt: byId.get(io).createdAt, updatedAt: byId.get(io).updatedAt });
  assert.deepEqual(byId.get(europa).properties, { status: 'draft', authors: ['Ann', 'Bo'] });
  assert.deepEqual(byId.get(plain).properties, {});
  assert.equal((await outsider.get(`${at}/properties`)).status, 404);
});

test('a line with very many spaces in the properties is read at once, not in minutes', () => {
  const padded = `---\naliases: b${' '.repeat(100_000)}x\nlist:\n  - a${' '.repeat(100_000)}z\n---\n`;
  const started = performance.now();
  const found = propertiesOf(padded);
  assert.ok(performance.now() - started < 200, `took ${Math.round(performance.now() - started)} ms`);
  assert.equal(found.aliases.length, 300);
  assert.ok(found.aliases.startsWith('b '));
  assert.equal(found.list.length, 1);
});

const changed = (text, key, from, to) => {
  const edits = propertyChange(text, key, from, to);
  return edits && edits.reduceRight((all, { from: a, to: b, insert }) => all.slice(0, a) + insert + all.slice(b), text);
};

test('one property changes and the rest of the note stays as it was', () => {
  const note = '---\ntitle: "A: b"\nStatus: draft\nrating: 4\n---\n# The note\n\nstatus: draft\n';
  assert.equal(changed(note, 'status', 'draft', 'In review'), note.replace('Status: draft', 'Status: In review'));
  assert.equal(changed(note, 'status', 'draft', ''), note.replace('Status: draft\n', ''));
  assert.equal(changed(note, 'status', 'done', 'x'), null, 'it is not done');
  assert.equal(changed(note, 'owner', '', 'Ann'), note.replace('rating: 4\n', 'rating: 4\nowner: Ann\n'));
  assert.equal(changed(note, 'owner', 'Bo', 'Ann'), null);
  // A note without properties gets them, and loses the block with the last one.
  assert.equal(changed('# Plain', 'status', '', 'todo'), '---\nstatus: todo\n---\n# Plain');
  assert.equal(changed('---\nstatus: todo\n---\n# Plain', 'status', 'todo', ''), '# Plain');
  assert.equal(changed('', 'status', '', 'todo'), '---\nstatus: todo\n---\n');
  assert.equal(changed('# Plain', 'status', '', ''), '# Plain');
  assert.equal(changed('---\nstatus:\nx: 1\n---\n', 'status', '', 'todo'), '---\nstatus: todo\nx: 1\n---\n');
});

test('in a list only the one value changes', () => {
  const inLine = '---\nauthors: [Ann, "Bo Lee", Cy]\n---\n';
  assert.equal(changed(inLine, 'authors', 'Bo Lee', 'Di'), '---\nauthors: [Ann, Di, Cy]\n---\n');
  assert.equal(changed(inLine, 'authors', 'Bo Lee', 'ann'), '---\nauthors: [Ann, Cy]\n---\n', 'not twice in a list');
  assert.equal(changed(inLine, 'authors', 'Bo Lee', ''), '---\nauthors: [Ann, Cy]\n---\n');
  assert.equal(changed(inLine, 'authors', 'Eve', 'Di'), null);
  assert.deepEqual(propertiesOf(changed(inLine, 'authors', 'Cy', 'Lee, Bo')).authors, ['Ann', 'Bo Lee', 'Lee, Bo']);
  const lines = '---\naliases:\n  - Moon\n  - Luna\nx: 1\n---\n';
  assert.equal(changed(lines, 'aliases', 'Luna', 'Selene'), '---\naliases:\n  - Moon\n  - Selene\nx: 1\n---\n');
  assert.equal(changed('---\naliases:\n  - Moon\nx: 1\n---\n', 'aliases', 'Moon', ''), '---\nx: 1\n---\n');
  assert.equal(changed('---\nx: []\n---\n', 'x', '', 'a'), '---\nx: [a]\n---\n');
});

test('whatever is written is read back as it was', () => {
  for (const value of ['done', 'To do', '2026-12-16', 'a: b', 'yes # no', '[[Titan]]', '- dash', '5" pipe', '"quoted"', "it's", '#tag', '{x}', '@ann', 'Ω', '50%', 'a, b', 'ends:']) {
    for (const note of ['Text', '---\nstatus: old\n---\nText', '---\nstatus: [old, other]\n---\nText', '---\nstatus:\n  - old\n  - other\n---\nText']) {
      const from = note === 'Text' ? '' : 'old';
      const next = changed(note, 'status', from, value);
      assert.ok([propertiesOf(next).status].flat().includes(value), `${value} in ${JSON.stringify(next)}`);
      assert.ok(next.endsWith('Text'));
      // And from there back again.
      assert.ok(changed(next, 'status', value, 'old'), value);
    }
  }
  for (const name of ['status', 'due day', 'a.b', 'Größe']) assert.ok(isPropertyName(name), name);
  for (const name of ['tags', 'Tag', 'a:b', '-x', '', ' x', 'a\nb']) assert.ok(!isPropertyName(name), name);
});

test('editors move a star on the board, and it goes through the live document', async (t) => {
  const { viewer, editor, outsider, at, db, galaxy, tree } = await crewed(t);
  const [io, plain] = tree.addAll(galaxy, 1, [
    { path: [], title: 'Io', body: '---\nstatus: draft\n---\nVolcanic.' },
    { path: [], title: 'Plain', body: 'Nothing on top.' },
  ]);
  const move = (who, star, from, to, key = 'status') => who.put(`${at}/stars/${star}/properties`, { key, from, to });
  const moved = await move(editor, io, 'draft', 'done');
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.body.star.properties, { status: 'done' });
  assert.equal(db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(io), '---\nstatus: done\n---\nVolcanic.');
  assert.equal((await move(editor, plain, null, 'draft')).body.star.properties.status, 'draft');
  // Somebody else was first.
  const late = await move(editor, io, 'draft', 'review');
  assert.equal(late.status, 409);
  assert.match(late.body.error, /meanwhile/);
  assert.equal((await move(viewer, io, 'done', 'draft')).status, 403);
  assert.equal((await move(outsider, io, 'done', 'draft')).status, 404);
  for (const key of ['tags', 'a:b', '', null]) assert.equal((await move(editor, io, null, 'x', key)).status, 400);
  // A note has 30 properties at most, so one more would not be seen.
  const [full] = tree.addAll(galaxy, 1, [{ path: [], title: 'Full', body: `---\n${Array.from({ length: 30 }, (_, i) => `k${i}: 1`).join('\n')}\n---\n` }]);
  assert.equal((await move(editor, full, null, 'x')).status, 400);
  // A page that heard of a change asks for those stars only.
  const some = await viewer.get(`${at}/properties?stars=${io},${plain}`);
  assert.deepEqual(some.body.stars.map((star) => star.properties.status).sort(), ['done', 'draft']);
  assert.equal((await viewer.get(`${at}/properties?stars=x`)).status, 400);
});

test('saved views of the properties are your own', async (t) => {
  const { viewer, editor, outsider, at } = await crewed(t);
  const views = `${at}/property-views`;
  const state = { layout: 'board', columns: ['status', 'due'], sortBy: 'title', isUp: true, text: null, sector: null, tag: 'moon', group: 'status', lanes: ['To do', 'Doing', 'Done'] };
  const saved = await viewer.post(views, { name: 'Moons', state });
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.view.state, state);
  assert.equal((await viewer.post(views, { name: 'moons', state: { ...state, layout: 'table' } })).status, 200, 'the same name replaces it');
  assert.deepEqual((await viewer.get(views)).body.views.map((view) => [view.name, view.state.layout]), [['moons', 'table']]);
  assert.deepEqual((await editor.get(views)).body.views, []);
  assert.equal((await outsider.get(views)).status, 404);
  for (const wrong of [null, [], { ...state, layout: 'cloud' }, { ...state, lanes: [1] }, { ...state, columns: 'status' }, { ...state, more: 1 }, { ...state, lanes: Array(51).fill('x') }]) {
    assert.equal((await viewer.post(views, { name: 'x', state: wrong })).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await editor.del(`${views}/${saved.body.view.id}`)).status, 404);
  assert.equal((await viewer.del(`${views}/${saved.body.view.id}`)).status, 204);
});

test('the columns of a board', () => {
  const star = (id, status) => ({ id, properties: status === undefined ? {} : { status } });
  const stars = [star(1, 'Done'), star(2, 'done'), star(3, 'Done'), star(4, 'draft'), star(5), star(6, ['draft', 'Idea']), star(7, '')];
  const names = (board) => board.lanes.map((lane) => [lane.name, lane.stars.map((one) => one.id)]);
  const board = lanesOf(stars, 'status');
  assert.deepEqual(names(board), [['Done', [1, 2, 3]], ['draft', [4, 6]], ['Idea', [6]]], 'capitals make no other column, and a list is in each');
  assert.deepEqual(board.without.map((one) => one.id), [5, 7]);
  // The order somebody chose comes first, also for a column without stars. A filter empties a column but keeps it.
  assert.deepEqual(names(lanesOf(stars, 'status', { order: ['Idea', 'Review', 'DONE'], shown: [stars[0]] })), [['Idea', []], ['Review', []], ['Done', [1]], ['draft', []]]);
  const many = lanesOf(Array.from({ length: 60 }, (_, i) => star(i + 1, `v${i}`)), 'status');
  assert.equal(many.lanes.length, MAX_LANES);
  assert.equal(many.more, 20);
  // Numbers in their order.
  assert.deepEqual(lanesOf([star(1, '10'), star(2, '9')], 'status').lanes.map((lane) => lane.name), ['9', '10']);
});

test('fields in the text are found as Dataview writes them, and nothing else is', () => {
  const text = ['---', 'a:: not here', '---', 'Status:: open', '- **Owner**:: [[Mia]]', '> size:: 3', 'On [due day:: 2026-12-20] in a (mood:: good (very)) way', '- [ ] a task [due:: 2026-12-20]',
    '```', 'code:: x', '```', 'std::cout', 'status:: done', 'empty::', '`x:: y` and https://a.example/b::c', 'tags:: moon', '2001::1'].join('\n');
  assert.deepEqual(fieldsOf(text), { Status: ['open', 'done'], Owner: '[[Mia]]', size: '3', 'due day': '2026-12-20', mood: 'good (very)' });
  assert.equal(fieldsOf(`a:: ${'x'.repeat(500)}`).a.length, 300);
  assert.equal(Object.keys(fieldsOf(Array.from({ length: 40 }, (_, i) => `key${i}:: ${i}`).join('\n'))).length, 30);
});

test('fields in the text are properties too, changed in the text itself', async (t) => {
  const { editor, at } = await crewed(t);
  const star = (await editor.post(`${at}/stars`, { title: 'Io', text: '---\nstatus: draft\nsize:\n---\nStatus:: done\nSize:: 3\nMade of:: rock' })).body;
  const row = async () => (await editor.get(`${at}/properties?stars=${star.id}`)).body.stars[0];
  const before = await row();
  assert.deepEqual(before.properties, { status: 'draft', size: '3', 'made of': 'rock' }, 'what is at the top wins');
  assert.deepEqual(before.inText, ['size', 'made of']);
  assert.ok((await editor.get(`${at}/properties`)).body.keys.some(({ key }) => key === 'made of'));
  const refused = await editor.put(`${at}/stars/${star.id}/properties`, { key: 'size', from: '3', to: '4' });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /in its text/);
  const { status, body } = await editor.put(`${at}/stars/${star.id}/properties`, { key: 'status', from: 'draft', to: 'done' });
  assert.equal(status, 200);
  assert.deepEqual([body.star.properties.status, body.star.inText], ['done', ['size', 'made of']]);
});
