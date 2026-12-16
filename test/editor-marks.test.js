import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { starSyntax } from '../src/client/js/galaxy/editor-links.js';
import { hiddenMarks } from '../src/client/js/galaxy/editor-marks.js';

/** What you see of a text while writing. A | is the cursor; without one the cursor is not in the text. */
function seen(marked) {
  const cursor = marked.indexOf('|');
  const text = cursor < 0 ? marked : marked.slice(0, cursor) + marked.slice(cursor + 1);
  const state = EditorState.create({
    doc: text.replaceAll('¦', '|'),
    extensions: [markdown({ base: markdownLanguage, completeHTMLTags: false, extensions: [starSyntax, { remove: ['IndentedCode', 'HTMLBlock', 'HTMLTag'] }] })],
  });
  ensureSyntaxTree(state, state.doc.length, 5_000);
  let left = state.doc.toString();
  for (const { from, to } of hiddenMarks(state, { from: 0, to: state.doc.length, open: cursor < 0 ? [] : [{ from: cursor, to: cursor }] }).reverse()) {
    left = left.slice(0, from) + left.slice(to);
  }
  return left;
}

test('a heading of any level is shown without its marks', () => {
  for (let level = 1; level <= 6; level += 1) assert.equal(seen(`${'#'.repeat(level)} Title\n\ntext`), 'Title\n\ntext');
  assert.equal(seen('####   Wide ##\ntext'), 'Wide\ntext');
  assert.equal(seen('- #### In a list'), '- In a list');
});

test('the marks come back on the line with the cursor', () => {
  assert.equal(seen('#### Ti|tle\n\n### Next'), '#### Title\n\nNext');
  assert.equal(seen('#### Title|\n'), '#### Title\n');
  assert.equal(seen('#### Title\n|'), 'Title\n');
});

test('marks around words are hidden until the cursor touches them', () => {
  assert.equal(seen('**a** and *b* and ~~c~~ and `d`'), 'a and b and c and d');
  assert.equal(seen('**a** and *b|* and ~~c~~'), 'a and *b* and c');
  assert.equal(seen('**a**| and *b*'), '**a** and b');
  assert.equal(seen('***both***'), 'both');
  assert.equal(seen('no \\#tag'), 'no #tag');
});

test('a link is shown as its words', () => {
  assert.equal(seen('see [[Tag¦Tags]], [[Stone]] and [[Stone#Usage¦how]]'), 'see Tags, Stone and how');
  assert.equal(seen('see [[Tag¦Ta|gs]] and [[Stone]]'), 'see [[Tag|Tags]] and Stone');
  assert.equal(seen('[the wiki](https://minecraft.wiki)'), 'the wiki');
  assert.equal(seen('#### **[[Tag¦Tags]]**'), 'Tags');
});

test('what is not a mark stays', () => {
  for (const text of ['####', '#### ', '#tag', '2 * 3 * 4', '[](https://a.nl)', '![picture](pictures/0123456789abcdef.png)', '[a][b]', 'Title\n---', '- item\n1. one\n> quote',
    '```\n#### code **x** [[y]]\n```', '---\ntitle: "**x**"\n---']) assert.equal(seen(text), text);
});

test('the * and _ of an equation are no marks, and money is no equation', () => {
  for (const text of ['$a*b*c$ d', '$$\na*b*c\n+ x\n\n_y_\n$$', '> $$\n> a*b*c\n> $$', '- $$x*y*z$$']) assert.equal(seen(text), text);
  assert.equal(seen('It is $5 *more* than $10'), 'It is $5 more than $10');
  assert.equal(seen('US$5*a*b$'), 'US$5ab$');
  // Without an end it is text, and so is everything after it.
  assert.equal(seen('$$ *a*\n\n**b**'), '$$ a\n\nb');
  assert.equal(seen('$$\nx\n$$\n\n**b**'), '$$\nx\n$$\n\nb');
});

test('the properties at the top are no heading, and what follows them is read as usual', () => {
  const names = (doc) => {
    const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage, extensions: [starSyntax] })] });
    const found = [];
    ensureSyntaxTree(state, doc.length, 5_000).iterate({ enter: ({ name, from, to }) => { if (/Properties$|Heading|Rule/.test(name)) found.push(`${name} ${JSON.stringify(doc.slice(from, to))}`); } });
    return found;
  };
  assert.deepEqual(names('---\nsource: x\n---\n\n# Title\n\ntext\n---'), ['Properties "---\\nsource: x\\n---"', 'ATXHeading1 "# Title"', 'SetextHeading2 "text\\n---"']);
  assert.deepEqual(names('---\na: 1\n---'), ['Properties "---\\na: 1\\n---"']);
  // Without an end, or further down, it is a line across the page.
  assert.deepEqual(names('---\na: 1'), ['HorizontalRule "---"']);
  assert.deepEqual(names('text\n\n---\na: 1\n\n---'), ['HorizontalRule "---"', 'HorizontalRule "---"']);
});
