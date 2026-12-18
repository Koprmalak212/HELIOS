import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { readChart, seriesOf } from '../src/shared/chart.js';
import { readGraph } from '../src/shared/graph.js';
import { render } from '../src/shared/markdown.js';
import { readQuery } from '../src/shared/query.js';
import { insertBlock, insertText, nextHeading, setDue, setRepeat, slashItems, slashMatch, toggleLines, toggleWrap } from '../src/client/js/galaxy/editor-format.js';

/** A text with | where the cursor is, or { and } around the selection. */
function stateOf(marked) {
  const text = marked.replace(/[|{}]/g, '');
  const cursor = marked.indexOf('|');
  const selection = cursor >= 0 ? EditorSelection.cursor(cursor) : EditorSelection.range(marked.indexOf('{'), marked.indexOf('}') - 1);
  return EditorState.create({ doc: text, selection });
}
/** The text after the change, with the cursor or selection marked the same way. */
function run(marked, change) {
  const state = stateOf(marked);
  const next = state.update(change(state)).state;
  const { from, to } = next.selection.main;
  const text = next.doc.toString();
  return from === to ? `${text.slice(0, from)}|${text.slice(from)}` : `${text.slice(0, from)}{${text.slice(from, to)}}${text.slice(to)}`;
}

test('bold, italic, strikethrough and code go around the selection and come off again', () => {
  assert.equal(run('a {word} b', (s) => toggleWrap(s, '**')), 'a **{word}** b');
  assert.equal(run('a **{word}** b', (s) => toggleWrap(s, '**')), 'a {word} b');
  assert.equal(run('a {**word**} b', (s) => toggleWrap(s, '**')), 'a {word} b');
  // The cursor in a word takes the whole word.
  assert.equal(run('a wo|rd b', (s) => toggleWrap(s, '*')), 'a *wo|rd* b');
  assert.equal(run('a *wo|rd* b', (s) => toggleWrap(s, '*')), 'a wo|rd b');
  // Italic is not taken from bold, and bold not from italic.
  assert.equal(run('a **{word}** b', (s) => toggleWrap(s, '*')), 'a ***{word}*** b');
  assert.equal(run('a ***{word}*** b', (s) => toggleWrap(s, '*')), 'a **{word}** b');
  assert.equal(run('a *{word}* b', (s) => toggleWrap(s, '**')), 'a ***{word}*** b');
  // Between words the marks come in pairs, with the cursor in between.
  assert.equal(run('a | b', (s) => toggleWrap(s, '~~')), 'a ~~|~~ b');
  assert.equal(run('{x = 1}', (s) => toggleWrap(s, '`')), '`{x = 1}`');
});

test('the heading button goes from 1 to 3, and takes away a heading of any deeper level', () => {
  assert.equal(run('Ti|tle', nextHeading), '# Ti|tle');
  assert.equal(run('# Ti|tle', nextHeading), '## Ti|tle');
  assert.equal(run('## Ti|tle', nextHeading), '### Ti|tle');
  for (const marks of ['###', '####', '#####', '######']) assert.equal(run(`${marks} Ti|tle`, nextHeading), 'Ti|tle');
});

test('headings, lists, tasks and quotes are put before lines, and taken away again', () => {
  assert.equal(run('Ti|tle', (s) => toggleLines(s, 'h2')), '## Ti|tle');
  assert.equal(run('## Ti|tle', (s) => toggleLines(s, 'h2')), 'Ti|tle');
  assert.equal(run('## Ti|tle', (s) => toggleLines(s, 'h1')), '# Ti|tle');
  assert.equal(run('{one\ntwo\nthree}', (s) => toggleLines(s, 'bullet')), '{- one\n- two\n- three}');
  assert.equal(run('{- one\n- two}', (s) => toggleLines(s, 'bullet')), '{one\ntwo}');
  assert.equal(run('{- one\n- two}', (s) => toggleLines(s, 'number')), '{1. one\n2. two}');
  assert.equal(run('  - [x] do|ne', (s) => toggleLines(s, 'bullet')), '  - do|ne');
  assert.equal(run('- ite|m', (s) => toggleLines(s, 'task')), '- [ ] ite|m');
  assert.equal(run('- [ ] ite|m', (s) => toggleLines(s, 'task')), 'ite|m');
  assert.equal(run('{a\nb}', (s) => toggleLines(s, 'quote')), '{> a\n> b}');
  // Lines with nothing on them stay empty, and a line where the selection only starts is left alone.
  assert.equal(run('{a\n\nb\n}c', (s) => toggleLines(s, 'bullet')), '{- a\n\n- b\n}c');
});

test('blocks get a line of their own with empty lines around them', () => {
  assert.equal(run('Some text|', (s) => insertBlock(s, 'divider')), 'Some text\n\n---\n|');
  assert.equal(run('|', (s) => insertBlock(s, 'divider')), '---\n|');
  assert.equal(run('One|\nTwo', (s) => insertBlock(s, 'code')), 'One\n\n```\n|\n```\n\nTwo');
  assert.equal(run('{let a}', (s) => insertBlock(s, 'code')), '```\n{let a}\n```');
  assert.equal(run('|', (s) => insertBlock(s, 'table')), '| {Column} | Column |\n| --- | --- |\n|  |  |\n');
  assert.equal(run('a {b} c', (s) => insertText(s, '2026-12-11')), 'a 2026-12-11| c');
});

test('the slash menu opens after a space or at the start of a line, and finds by name', () => {
  assert.deepEqual(slashMatch('/'), { from: 0, words: '' });
  assert.deepEqual(slashMatch('Text /he'), { from: 5, words: 'he' });
  assert.equal(slashMatch('and/or'), null);
  assert.equal(slashMatch('https://x'), null);
  assert.equal(slashMatch('/two words'), null);
  const names = (words, options) => slashItems(words, options).map((item) => item.label);
  assert.deepEqual(names('head', { canAddPictures: true }), ['Heading 1', 'Heading 2', 'Heading 3']);
  assert.deepEqual(names('tod', {}), ['Due today', 'Today’s date']);
  assert.deepEqual(names('due', {}), ['Due day…', 'Due today', 'Due tomorrow', 'Due Monday', 'Due in a week']);
  assert.deepEqual(names('', {}).filter((name) => name.startsWith('Due')), ['Due day…'], 'the quick days are not in the whole list');
  assert.ok(names('', { canAddPictures: true }).includes('Picture or file'));
  assert.ok(!names('', { canAddPictures: false }).includes('Picture or file'));
  assert.deepEqual(names('check', {}), ['Task']);
  assert.deepEqual(names('nothing like this', {}), []);
  const templates = () => [{ id: 1, name: 'Meeting' }, { id: 2, name: 'Heading of a page' }];
  assert.deepEqual(names('meet', { templates }), ['Meeting'], 'a template is found by its name');
  assert.deepEqual(names('head', { templates }), ['Heading 1', 'Heading 2', 'Heading 3', 'Heading of a page']);
  assert.ok(!names('', { templates }).includes('Meeting'));
});

test('a day goes to the task on the line, which becomes a task when it is none', () => {
  const after = (marked) => {
    const state = stateOf(marked);
    const next = state.update(setDue(state, '2026-12-24')).state;
    const { head } = next.selection.main;
    return `${next.sliceDoc(0, head)}|${next.sliceDoc(head)}`;
  };
  assert.equal(after('- [ ] Call Mia |'), '- [ ] Call Mia| 📅 2026-12-24');
  assert.equal(after('a\n  Call Mia |\nb'), 'a\n  - [ ] Call Mia| 📅 2026-12-24\nb');
  assert.equal(after('- Call| Mia'), '- [ ] Call Mia| 📅 2026-12-24');
  assert.equal(after('|'), '- [ ] | 📅 2026-12-24');
  assert.equal(after('- [ ] |'), '- [ ] | 📅 2026-12-24');
  assert.equal(after('> - [x] Call |'), '> - [x] Call| 📅 2026-12-24');
  assert.equal(after('- [ ] Call| due 2026-12-20 #x'), '- [ ] Call| due 2026-12-24 #x');
  assert.equal(after('Call| due 2026-12-20'), '- [ ] Call| due 2026-12-24');
});

test('the blocks of the / menu are blocks that the page can draw', () => {
  const made = (kind) => {
    const change = insertBlock(stateOf('Text\n|'), kind);
    const state = stateOf('Text\n|').update(change).state;
    const { from, to } = state.selection.main;
    return { node: render(state.doc.toString()).at(-1), selected: state.sliceDoc(from, to) };
  };
  assert.equal(made('callout').node.tag, 'callout');
  assert.equal(made('callout').selected, 'Title');
  assert.equal(made('diagram').node.tag, 'mermaid');
  assert.equal(made('diagram').selected, 'Start');
  assert.equal(made('graph').node.tag, 'graph');
  assert.equal(readGraph(made('graph').node.attrs.source).functions.length, 1);
  assert.equal(made('graph').selected, 'sin(x)');
  const chart = readChart(made('chart').node.attrs.source);
  assert.equal(seriesOf(chart, chart.rows).names.length, 3);
  assert.equal(made('chart').selected, 'Title');
  const query = made('query');
  assert.deepEqual([query.node.tag, query.selected, readQuery(query.node.attrs.source).limit], ['query', 'file.mtime', 10]);
  // An equation is typed between the two lines of $$.
  const math = stateOf('|').update(insertBlock(stateOf('|'), 'math')).state;
  assert.equal(math.doc.lineAt(math.selection.main.head).number, 2);
  assert.deepEqual(slashItems('math').map((item) => item.label), ['Math']);
  for (const word of ['callout', 'diagram', 'graph', 'chart', 'embed']) assert.equal(slashItems(word).length, 1, word);
});

test('a task can come back, with what it says about that selected', () => {
  const repeated = (doc) => {
    const state = EditorState.create({ doc, selection: { anchor: doc.length } });
    const next = state.update(setRepeat(state)).state;
    const { from, to } = next.selection.main;
    return [next.doc.toString(), next.sliceDoc(from, to)];
  };
  assert.deepEqual(repeated('- [ ] Bins'), ['- [ ] Bins 🔁 every week', 'every week']);
  assert.deepEqual(repeated('Bins'), ['- [ ] Bins 🔁 every week', 'every week']);
  assert.deepEqual(repeated('- [ ] Bins 📅 2026-12-20'), ['- [ ] Bins 🔁 every week 📅 2026-12-20', 'every week']);
  assert.deepEqual(repeated('- [ ] Bins 🔁 every 2 days 📅 2026-12-20'), ['- [ ] Bins 🔁 every 2 days 📅 2026-12-20', 'every 2 days']);
});
