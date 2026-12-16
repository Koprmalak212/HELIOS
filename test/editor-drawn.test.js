import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { drawnIn } from '../src/client/js/galaxy/drawn-in.js';
import { drawings, hiddenMarks } from '../src/client/js/galaxy/editor-marks.js';
import { starSyntax } from '../src/client/js/galaxy/editor-links.js';

/** What is drawn, as "kind first-last", with a + when the drawing takes the place of its source. */
const seen = (text) => drawnIn(text).blocks.map(({ kind, line, end, canHide }) => `${kind} ${line}-${end}${canHide ? ' +' : ''}`);

test('every block that the page draws is drawn in the text, at its own lines', () => {
  assert.deepEqual(seen('Text\n\n$$\nx\n$$\n\n```graph\ny = x\n```\n\n```chart\nA, 1\n```\n\n```mermaid\nflowchart LR\n```'), ['math 2-4 +', 'graph 6-8 +', 'chart 10-12 +', 'mermaid 14-16 +']);
  assert.deepEqual(seen('---\ntype: x\n---\n$$x$$'), ['math 3-3 +']);
  assert.deepEqual(seen('> $$\n> x\n> $$\n\n- a\n\n  ```plot\n  y = x\n  ```'), ['math 0-2 +', 'graph 6-8 +']);
  assert.deepEqual(seen('```js\nx = 1\n```\n\nWords with $x$ and $5.'), []);
});

test('a formula on a line of its own keeps its line, and so does a block that is not closed yet', () => {
  assert.deepEqual(seen('a = 2\ny = a x\nx from 0 to 3\n\ngraph: y = x'), ['graph 1-2', 'graph 4-4']);
  assert.deepEqual(seen('```graph\ny = x'), ['graph 0-1']);
  assert.deepEqual(seen('~~~graph\ny = x\n~~~'), ['graph 0-2 +']);
});

test('the answers are at their lines, also in lists and quotes', () => {
  const found = drawnIn('2 + 3 =\na = 4\n\n- x\n- a * 2 =\n\n> a + 1 =').answers;
  assert.deepEqual(found.map(({ line, node }) => [line, node.children.join('')]), [[0, '5'], [1, ''], [4, '8'], [6, '5']]);
});

test('an equation in a line is drawn while the cursor is somewhere else, and * in a sum is no mark', () => {
  const doc = 'a $x^2$ b *c*\n2*3*4 =';
  const state = EditorState.create({
    doc,
    extensions: [markdown({ base: markdownLanguage, extensions: [starSyntax] }), drawings.of({ linesOf: () => new Set([doc.indexOf('2*3')]), equation: (tex) => tex })],
  });
  ensureSyntaxTree(state, doc.length, 5_000);
  const hidden = (at) => hiddenMarks(state, { from: 0, to: doc.length, open: [{ from: at, to: at }] }).map(({ from, to, tex }) => tex ?? doc.slice(from, to));
  assert.deepEqual(hidden(0), ['x^2', '*', '*']);
  assert.deepEqual(hidden(4), ['*', '*']);
});
