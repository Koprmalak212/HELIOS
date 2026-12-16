import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render, sectionOf } from '../src/shared/markdown.js';
import { crewed } from './helpers.js';

/* What plugins of Obsidian write in a note: fields of Dataview, boards of Kanban, and drawings of Excalidraw. */

const flat = (nodes) => nodes.flatMap((node) => (typeof node === 'string' ? [] : [node, ...flat(node.children ?? [])]));
const words = (nodes) => nodes.map((node) => (typeof node === 'string' ? node : words(node.children ?? []))).join('');
const fields = (text) => flat(render(text)).filter(({ tag }) => tag === 'field').map(({ attrs, children }) => [attrs.key, words(children), Boolean(attrs.isHidden)]);

const BOARD = '---\nkanban-plugin: board\n---\n\n## To do\n\n- [ ] Offer for [[Acme]] @{2026-12-20}\n- [ ] Cables<br>Twelve\n\n\n## Done\n\n**Complete**\n- [x] Visit\n\n***\n\n## Archive\n\n- [x] Secret old card\n\n%% kanban:settings\n```\n{"kanban-plugin":"board"}\n```\n%%';
const DRAWING = '---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== You can decompress\n\n# Excalidraw Data\n## Text Elements\nServer room ^abc12345\n\n<b>Switch</b> ^abc12346\n\n%%\n## Drawing\n```compressed-json\nN4KgoDATA\n```\n%%';

test('fields stand out where Dataview sees one', () => {
  assert.deepEqual(fields('Status:: open\n**Owner**:: Mia and *Bo*\n\n- Hours:: 12\n\nIt was [mood:: very good] and (place:: in Delft (Holland)).'), [
    ['Status', 'open', false], ['Owner', 'Mia and Bo', false], ['Hours', '12', false], ['mood', 'very good', false], ['place', 'in Delft (Holland)', true],
  ]);
  assert.deepEqual(flat(render('Client:: [[Acme]]')).filter(({ tag }) => tag === 'star-link').map(({ attrs }) => attrs.target), ['Acme']);
  for (const text of ['std::cout << x', '`a:: b`', '```\na:: b\n```', 'empty::', '(no) :: (q:: )', '[text](https://a.example/b::c)', '**Owner** is:: not', '## Head:: ing']) assert.deepEqual(fields(text), [], text);
  // The text of the note is still all there.
  assert.equal(words(render('a (b:: c) d [e:: f]')), 'a c d f');
});

test('a day as a field of a task is its day', () => {
  const tags = flat(render('- [ ] Pay [due:: 2026-12-20] [cost:: 12]'));
  assert.equal(tags.find(({ tag }) => tag === 'due').attrs.due, '2026-12-20');
  assert.equal(tags.find(({ tag }) => tag === 'field').attrs.key, 'cost');
});

test('a note of the Kanban plugin is a board, with the lines of its tasks', () => {
  const [board, ...rest] = render(BOARD);
  assert.equal(board.tag, 'board');
  assert.deepEqual(rest, [], 'its settings are not shown');
  assert.deepEqual(board.children.map(({ attrs, children: [head, cards] }) => [words([head]), cards.children.length, attrs.isArchive]), [['To do', 2, false], ['Done', 1, false], ['Archive', 1, true]]);
  const boxes = flat([board]).filter(({ tag }) => tag === 'task-box').map(({ attrs }) => BOARD.split('\n')[attrs.line]);
  assert.deepEqual(boxes, ['- [ ] Offer for [[Acme]] @{2026-12-20}', '- [ ] Cables<br>Twelve', '- [x] Visit', '- [x] Secret old card']);
  assert.ok(flat([board]).some(({ tag, attrs }) => tag === 'due' && attrs.due === '2026-12-20'));
  assert.ok(flat([board]).some(({ tag }) => tag === 'br'));
  assert.equal(words(sectionOf(render(BOARD), 'Done')).includes('Visit'), true, 'a link to a lane finds it');
  // Without that property it is a note like any other.
  assert.equal(render(BOARD.replace('kanban-plugin: board', 'a: b'))[0].tag, 'h2');
});

test('a drawing of Excalidraw shows its words and not its data', () => {
  const nodes = render(DRAWING);
  assert.deepEqual(nodes, [{ tag: 'drawing', attrs: {}, children: ['Server room', '<b>Switch</b>'] }]);
  assert.equal(words(render(DRAWING.replace('# Excalidraw Data', 'My own note.\n\n# Excalidraw Data'))).startsWith('My own note.'), true);
  assert.equal(render('---\nexcalidraw-plugin: raw\n---\n')[0].tag, 'drawing');
});

test('shared pages show them as well, without what is only for the crew', async (t) => {
  const { owner, base, at } = await crewed(t);
  const pageOf = async (title, text) => {
    const { id } = (await owner.post(`${at}/stars`, { title, text })).body;
    const { body } = await owner.post(`${at}/public-links`, { star: id });
    return (await fetch(`${base}/p/${body.link.token}`)).text();
  };
  const board = await pageOf('Board', BOARD);
  assert.match(board, /class="kanban"/);
  assert.match(board, /Cables<br>Twelve/);
  assert.doesNotMatch(board, /Secret old card|kanban:settings/);
  const drawing = await pageOf('Drawing', DRAWING);
  assert.match(drawing, /&lt;b&gt;Switch&lt;\/b&gt;/);
  assert.doesNotMatch(drawing, /N4KgoDATA/);
  const list = await pageOf('List', 'Status:: <i>open</i>\n\n```dataview\nLIST\n```');
  assert.match(list, /only its crew can see it/);
  assert.match(list, /&lt;i&gt;open/);
  assert.doesNotMatch(list, /Drawing/);
});
