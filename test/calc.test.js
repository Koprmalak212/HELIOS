import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeNumber, numberFor, withoutNumbers } from '../src/shared/calc.js';
import { compile, formula, SourceError } from '../src/shared/formula.js';
import { readGraph } from '../src/shared/graph.js';
import { render } from '../src/shared/markdown.js';
import { noteHtml } from '../src/server/public-page.js';

/** Every node of this kind in a text, in order. */
function all(text, tag) {
  const found = [];
  const look = (nodes) => nodes.forEach((node) => {
    if (node.tag === tag) found.push(node);
    look(node.children ?? []);
  });
  look(render(text));
  return found;
}
const answers = (text) => all(text, 'answer').map((node) => node.children.join(''));
const graphs = (text) => all(text, 'graph').map((node) => node.attrs);
const alone = { id: 1, starHref: () => null, pictureSrc: (name) => name };

test('a line that ends with = has an answer', () => {
  const sums = {
    '2 + 3 * 4 =': '14', '2*3*4=': '24', '(1 + 2)^2 =': '9', '10 / 4 =': '2.5', '0.1 + 0.2 =': '0.3', '1200 * 12 =': '14,400', '5! =': '120', 'sqrt(16) =': '4', '√(9) =': '3',
    'sin(30°) =': '0.5', 'sin(pi) =': '0', '2pi =': '6.283185307', '3 × 4 ÷ 2 − 1 =': '5', '4² =': '16', '2^100 =': '1.2676506e30', '1/0 =': 'no answer', 'Rent: 800 + 120 =': '920', '- 3 + 4 =': '7', '- [ ] 3 + 4 =': '7', '> 3 + 4 =': '7',
  };
  for (const [sum, answer] of Object.entries(sums)) assert.deepEqual(answers(sum), [answer], sum);
});

test('numbers are read as people write them, and % is of what stands before it', () => {
  const sums = { '3,5 + 1 =': '4.5', '1,234.5 * 2 =': '2,469', '1,000,000 / 4 =': '250,000', 'max(1,2) + 1 =': '3', '120 + 21% =': '145.2', '120 - 50% =': '60', '20% of 150 =': '30', '50% =': '0.5' };
  for (const [sum, answer] of Object.entries(sums)) assert.deepEqual(answers(sum), [answer], sum);
});

test('a name has the meaning of the lines above it', () => {
  assert.deepEqual(answers('price = 100\ntax = 21%\ntotal = price + price tax\ntotal / 4 ='), ['', '0.21', '121', '30.25']);
  assert.deepEqual(answers('area(w, h) = w h\n\n- area(3, 4) ='), ['', '12']);
  // The last one counts, and a name does not count before it is there.
  assert.deepEqual(answers('a = 1\na = a + 1\na * 10 ='), ['', '2', '20']);
  assert.deepEqual(answers('a * 10 =\na = 1'), ['']);
  assert.deepEqual(answers('total = 3 * 4 ='), ['12']);
  assert.deepEqual(answers('cost = 5\ncost * 2 ='), ['', '10']);
});

test('text stays text', () => {
  for (const text of ['E = mc^2', 'y = the cost of x', 'just = text', 'What is 2 + 2?', '5 =', '2024 =', 'a = b', '10 20 =', '`2 + 3 =`', '```\n2 + 3 =\n```', '# 2 + 3 =', 'pi = 3', 'a == b', 'x =', '=', '1.234,56 =']) {
    assert.deepEqual([all(text, 'answer'), all(text, 'graph')], [[], []], text);
  }
  // What stands around a sum keeps its marks.
  assert.deepEqual(render('**a** b\n2*3*4 =\n[[c]]')[0].children.map((one) => one.tag ?? one), ['', 'strong', ' b', 'br', '2*3*4 =', 'answer', 'br', 'star-link']);
});

test('nothing in a sum is run, and no sum takes long', () => {
  for (const text of ['constructor =', '__proto__ + 1 =', 'alert(1) =', 'toString() =', 'process.exit() =']) assert.deepEqual(answers(text), [], text);
  const names = new Map([['a', { value: 2 }]]);
  for (const text of ['a.b', 'a[0]', 'b', 'a; a']) assert.throws(() => compile(text, { names }), SourceError, text);
  // Functions that use each other twice would double the work with each line.
  const lines = ['f0(x) = x', ...Array.from({ length: 60 }, (_, i) => `f${i + 1}(x) = f${i}(x) + f${i}(x)`), 'f60(1) =', 'y = f60(x)'];
  const start = performance.now();
  assert.deepEqual(answers(lines.join('\n\n')).filter(Boolean), []);
  assert.throws(() => readGraph('y = f(x)', { given: Array.from({ length: 1 }, () => ({ source: `f(x) = ${'x + '.repeat(120)}x` })).concat(Array.from({ length: 12 }, () => ({ source: 'f(x) = f(x) + f(x)' }))) }), /too much work/);
  render(`y = x\n${'title: T\n'.repeat(5000)}`);
  withoutNumbers('\n '.repeat(50_000));
  noteHtml(lines.join('\n\n'), alone);
  assert.ok(performance.now() - start < 5000);
});

test('a function of x on a line of its own is a graph', () => {
  assert.deepEqual(graphs('y = x^2'), [{ source: 'y = x^2', line: 0, first: 0, end: 0 }]);
  assert.deepEqual(graphs('f(x) = 2x').length, 1);
  // Lines under each other are one graph, with its range and title.
  const [one] = graphs('Text\ny = sin(x)\ny = cos(x)\nx from 0 to 2pi\ntitle: Waves\nText');
  assert.deepEqual([one.line, one.end], [1, 4]);
  assert.deepEqual([readGraph(one.source).functions.length, readGraph(one.source).title], [2, 'Waves']);
  assert.deepEqual(render('Text\ny = x\nMore').map((node) => node.tag), ['p', 'graph', 'p']);
  // y without x is a number with a name.
  assert.deepEqual([graphs('y = 3').length, answers('y = 3\ny + 1 =')], [0, ['', '4']]);
});

test('a graph uses the numbers above it, and each of them can be changed', () => {
  const [graph] = graphs('a = 2\nb = 3a\nunused = 5\ny = a x + b');
  assert.deepEqual(graph.given, [{ source: 'a = 2', line: 0, isNumber: true }, { source: 'b = 3a', line: 1 }]);
  const read = (options) => readGraph(graph.source, { first: graph.first, given: graph.given, ...options });
  assert.deepEqual(read().sliders, [{ id: '0 a', name: 'a', value: 2, line: 0 }]);
  assert.equal(read().functions[0].at(1), 8);
  assert.equal(read({ values: { '0 a': 10 } }).functions[0].at(1), 40);
  // A letter without a number is 1 until somebody gives it one.
  const guess = readGraph('y = m x + k');
  assert.deepEqual(guess.sliders.map(({ name, value, line }) => [name, value, line]), [['m', 1, null], ['k', 1, null]]);
  assert.equal(readGraph('y = ax', { values: { a: 3 } }).functions[0].at(2), 6);
  // Names in a block of their own, also for what comes after it.
  const [fence] = graphs('```graph\na = 2\nf(x) = a x\nx from 0 to a\n```');
  assert.deepEqual([fence.line, fence.first, fence.end], [0, 1, 4]);
  assert.deepEqual([readGraph(fence.source, fence).x, readGraph(fence.source, fence).sliders[0].line], [[0, 2], 1]);
  assert.deepEqual(answers('```graph\na = 2\nf(x) = a x\n```\n\nf(4) ='), ['8']);
  // A name that gets another number in the block was made from the one above it.
  const [again] = graphs('a = 2\n\n```graph\na = a + 1\ny = a x\n```');
  assert.equal(readGraph(again.source, again).functions[0].at(1), 3);
});

test('a slider changes one number in the text and nothing else', () => {
  const set = (line, name, value) => {
    const change = changeNumber(line, name, value);
    return change && line.slice(0, change.from) + change.insert + line.slice(change.to);
  };
  assert.equal(set('a = 2', 'a', 3.5), 'a = 3.5');
  assert.equal(set('- aa = 1, a = -2, b = 3', 'a', -0.1), '- aa = 1, a = -0.1, b = 3');
  assert.equal(set('a = 2,5', 'a', 3.5), 'a = 3,5');
  assert.equal(set('a = 2b', 'a', 1), null);
  assert.equal(set('b = 2', 'a', 1), null);
  assert.equal(numberFor(0.1 + 0.2), '0.3');
  assert.equal(withoutNumbers('a = 2\ny = a x, b = -1.5, x from 0 to 3'), withoutNumbers('a = 7\ny = a x, b = 4, x from 0 to 3'));
  assert.notEqual(withoutNumbers('y = 2'), withoutNumbers('y = 3'));
});

test('a formula without options works as before', () => {
  assert.equal(formula('2x + 1')(3), 7);
  assert.throws(() => formula('a x'), /A line above it can give it a value: a = 2/);
});

test('a read-only page has the answers, and says which numbers a graph was drawn with', () => {
  const html = noteHtml('2 < 3\n\n2 + 3 =\na = 4\nb = 2a\ny = a x + k', alone);
  assert.match(html, /2 \+ 3 = <span class="answer">5<\/span>/);
  assert.match(html, /b = 2a <span class="answer extra">= 8<\/span>/);
  assert.match(html, /With a = 4, k = 1\./);
  assert.match(html, /<svg/);
});
