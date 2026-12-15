import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { readChart, seriesOf } from '../shared/chart.js';
import { readGraph } from '../shared/graph.js';
import { render } from '../shared/markdown.js';
import { insertBlock, insertText, nextHeading, slashItems, slashMatch, toggleLines, toggleWrap } from '../client/js/galaxy/editor-format.js';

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
  assert.deepEqual(names('tod', {}), ['Today’s date']);
  assert.ok(names('', { canAddPictures: true }).includes('Picture'));
  assert.ok(!names('', { canAddPictures: false }).includes('Picture'));
  assert.deepEqual(names('check', {}), ['Task']);
  assert.deepEqual(names('nothing like this', {}), []);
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
  // An equation is typed between the two lines of $$.
  const math = stateOf('|').update(insertBlock(stateOf('|'), 'math')).state;
  assert.equal(math.doc.lineAt(math.selection.main.head).number, 2);
  assert.deepEqual(slashItems('math').map((item) => item.label), ['Math']);
  for (const word of ['callout', 'diagram', 'graph', 'chart', 'embed']) assert.equal(slashItems(word).length, 1, word);
});
