import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookmarklet, clippedText, markdownOf, pageAddress, readClip, titleOf } from '../src/client/js/clip.js';
import { findLinks, propertiesOf, tagsOf } from '../src/shared/syntax.js';

/** A part of a page, as far as the clipper looks at it. */
function el(name, attributes, ...children) {
  const childNodes = children.flat().map((child) => (typeof child === 'string' ? { nodeType: 3, nodeName: '#text', nodeValue: child, textContent: child, childNodes: [] } : child));
  return { nodeType: 1, nodeName: name.toUpperCase(), childNodes, getAttribute: (key) => attributes?.[key] ?? null, get textContent() { return childNodes.map((child) => child.textContent).join(''); } };
}
const BASE = 'https://example.com/news/page';
const clip = (...children) => markdownOf(el('body', null, ...children), BASE);

test('headings, paragraphs, marks and links become markdown', () => {
  assert.equal(clip(el('h2', null, 'The ', el('em', null, 'moon')), el('p', null, 'It is\n   ', el('b', null, 'bright '), 'tonight.', el('br'), 'See ', el('a', { href: '../more?a=(1)' }, 'more'), '.')),
    '## The *moon*\n\nIt is **bright** tonight.  \nSee [more](https://example.com/more?a=%281%29).');
  assert.equal(clip('Loose text ', el('span', null, 'in a span'), el('div', null, 'A block'), 'and after'), 'Loose text in a span\n\nA block\n\nand after');
  assert.equal(clip(el('a', { href: 'javascript:alert(1)' }, 'Press'), ' ', el('a', { href: '#top' }, 'Top'), ' ', el('a', { href: '/x' }, el('img', { src: 'data:image/png;base64,AA' }))), 'Press Top');
  assert.equal(clip(el('script', null, 'alert(1)'), el('style', null, 'p {}'), el('p', null, 'Text')), 'Text');
  assert.equal(clip(el('p', null, el('img', { src: '/a/moon.png' }), el('img', { src: 'b.jpg', alt: 'A [big] crater' }))), '![moon.png](https://example.com/a/moon.png)![A big crater](https://example.com/news/b.jpg)');
});

test('lists, quotes, code and tables keep their shape', () => {
  assert.equal(clip(el('ul', null, el('li', null, 'One', el('ol', { start: '3' }, el('li', null, 'a'), el('li', null, 'b'))), ' ', el('li', null, el('p', null, 'Two'), el('p', null, 'more')))),
    '- One\n  3. a\n  4. b\n- Two\n\n  more');
  assert.equal(clip(el('blockquote', null, el('p', null, 'A'), el('p', null, 'B')), el('hr')), '> A\n>\n> B\n\n---');
  assert.equal(clip(el('pre', null, el('code', { class: 'hljs language-js' }, 'let a = 1;\n  // ```\n'))), '````js\nlet a = 1;\n  // ```\n````');
  assert.equal(clip(el('p', null, 'Run ', el('code', null, 'a `b` *c*'))), 'Run ``  a `b` *c*  ``'.replace(/ {2}/g, ' '));
  const cell = (name) => (text) => el(name, null, text);
  assert.equal(clip(el('table', null, el('thead', null, el('tr', null, ['Moon', 'Size'].map(cell('th')))), el('tbody', null, el('tr', null, ['Io | Jupiter', '3,643'].map(cell('td'))), el('tr', null, [cell('td')('Titan')])))),
    '| Moon | Size |\n| --- | --- |\n| Io \\| Jupiter | 3,643 |\n| Titan |  |');
  assert.equal(clip(el('table', null, el('tr', null, el('td', null, el('p', null, 'Only for the layout'))))), 'Only for the layout');
});

test('text of a page stays text: no tags, links to stars, equations or lists by accident', () => {
  const text = clip(el('p', null, '#launch is [[here]] and costs $5 or 5$ * 2 * 3, see snake_case _now_ `x`'), el('p', null, '1. is no list'), el('p', null, '# no heading'), el('p', null, '- no item'), el('p', null, '---'));
  assert.deepEqual(tagsOf(text), []);
  assert.deepEqual(findLinks(text), []);
  assert.equal(text, '\\#launch is \\[[here]] and costs \\$5 or 5$ \\* 2 \\* 3, see snake_case \\_now\\_ \\`x\\`\n\n1\\. is no list\n\n\\# no heading\n\n\\- no item\n\n\\---');
});

test('the title is not in the text twice', () => {
  const page = el('body', null, el('h1', null, 'Moon landing'), el('p', null, 'Text'));
  assert.equal(markdownOf(page, BASE, 'Moon landing | Example News'), 'Text');
  assert.equal(markdownOf(page, BASE, 'Another title'), '# Moon landing\n\nText');
  assert.equal(titleOf('Moon landing | Example News', ' Moon\n landing'), 'Moon landing');
  assert.equal(titleOf('Example News', 'Moon landing'), 'Example News');
  assert.equal(titleOf('Example News', undefined), 'Example News');
});

test('what comes along in the address is read, and only pages are addresses', () => {
  const given = new URLSearchParams({ url: BASE, title: ' The  moon ', html: '<p>a & b #c</p>' });
  assert.deepEqual(readClip({ hash: `#${given}`, search: '' }), { url: BASE, title: 'The moon', text: '', html: '<p>a & b #c</p>', isCut: false });
  // From the share menu of a phone, with the address in the text.
  assert.deepEqual(readClip({ hash: '', search: '?title=Moon&text=Look+at+this+https%3A%2F%2Fexample.com%2Fa' }), { url: 'https://example.com/a', title: 'Moon', text: 'Look at this', html: '', isCut: false });
  assert.deepEqual(readClip({}), { url: null, title: '', text: '', html: '', isCut: false });
  assert.equal(readClip({ hash: '#url=javascript%3Aalert(1)' }).url, null);
  assert.equal(pageAddress('example.com'), null);
});

test('the star says where it came from, as properties', () => {
  const text = clippedText({ url: BASE, text: '\nWords\n\n', date: '2026-12-16' });
  assert.equal(text, `---\nsource: ${BASE}\nclipped: 2026-12-16\n---\n\nWords\n`);
  assert.deepEqual(propertiesOf(text), { source: BASE, clipped: '2026-12-16' });
  assert.equal(clippedText({ url: null, text: 'x', date: '2026-12-16' }), '---\nclipped: 2026-12-16\n---\n\nx\n');
});

test('the bookmark is one line of code that the browser can run, and only opens HELIOS', () => {
  const code = bookmarklet('https://helios.test');
  assert.match(code, /^javascript:[^\s]+$/);
  const source = decodeURIComponent(code.slice('javascript:'.length));
  assert.doesNotThrow(() => new Function(source));
  assert.ok(source.includes("'https://helios.test/clip#'"));
  assert.doesNotMatch(source, /fetch|XMLHttpRequest|Authorization/);
});
