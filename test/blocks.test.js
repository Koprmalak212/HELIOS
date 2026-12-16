import assert from 'node:assert/strict';
import test from 'node:test';
import { readChart, readCsv, readNumber, seriesOf, starRows, tableFor } from '../src/shared/chart.js';
import { drawChart, hitAt } from '../src/shared/chart-draw.js';
import { constant, formula, SourceError } from '../src/shared/formula.js';
import { graphSvg, heightFor, readGraph } from '../src/shared/graph.js';
import { embedState, render, sectionOf } from '../src/shared/markdown.js';
import { toHtml } from '../src/shared/plot.js';
import { findLinks, tagsOf } from '../src/shared/syntax.js';
import { mathHtml } from '../src/server/math-html.js';
import { noteHtml } from '../src/server/public-page.js';
import { crewed, startApp } from './helpers.js';

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A page without other stars around it. */
const alone = { id: 1, starHref: () => null, pictureSrc: (name) => `/${name}`, embed: () => null };
const only = (text) => render(text)[0];

test('a star inside another one is a block of its own, also in the middle of a paragraph', () => {
  assert.deepEqual(only('![[Sun#Core]]'), { tag: 'embed', attrs: { target: 'Sun', heading: 'Core' }, children: ['Sun › Core'] });
  assert.deepEqual(render('before ![[Sun]] after').map((node) => node.tag), ['p', 'embed', 'p']);
  // In a heading there is no room for one.
  assert.equal(only('# ![[Sun]]').children[0].tag, 'star-link');
  assert.equal(only('`![[Sun]]`').children[0].tag, 'code');
});

test('a star is shown two deep at most, and never in itself', () => {
  assert.equal(embedState(['1#'], '2#'), 'shown');
  assert.equal(embedState(['1#', '2#'], '3#'), 'shown');
  assert.equal(embedState(['1#', '2#', '3#'], '4#'), 'deep');
  assert.equal(embedState(['1#', '2#'], '1#'), 'around');
  // A part of the star itself is no circle.
  assert.equal(embedState(['1#'], '1#core'), 'shown');
});

test('the part under a heading ends where the next one of that size starts', () => {
  const nodes = render('# A\n\na\n\n## B\n\nb\n\n### C\n\nc\n\n## D\n\nd');
  const words = (part) => part.filter((node) => node.tag === 'p').map((node) => node.children[0]).join(' ');
  assert.equal(words(sectionOf(nodes, 'B')), 'b c');
  assert.equal(words(sectionOf(nodes, 'A#D')), 'd');
  assert.equal(sectionOf(nodes, 'Nothing'), null);
});

test('callouts have a kind, a title and can fold; other quotes stay quotes', () => {
  const closed = only('> [!warning]- Mind **this**\n> Words');
  assert.deepEqual(closed.attrs, { kind: 'warning', fold: 'closed' });
  assert.equal(closed.title[1].tag, 'strong');
  assert.equal(closed.children.length, 1);
  assert.equal(only('> [!tip]+').attrs.fold, 'open');
  assert.deepEqual(only('> [!note]\n> x').title, ['Note']);
  assert.equal(only('> just words').tag, 'blockquote');
});

test('equations: $x$ in a line and $$x$$ as a block, but money and code are no equations', () => {
  assert.deepEqual(only('a $x^2$ b').children[1], { tag: 'math', attrs: { tex: 'x^2', isBlock: false } });
  assert.deepEqual(only('$$\na\nb\n$$').attrs, { tex: 'a\nb', isBlock: true, line: 0, end: 3 });
  for (const text of ['It costs $5 and $10.', '`$x$`', '\\$x$', 'a $ b $ c']) assert.equal(JSON.stringify(render(text)).includes('"math"'), false, text);
  // A link or a tag in an equation is none.
  assert.deepEqual(findLinks('$[[a]]$\n\n$$\n[[b]]\n$$\n\n[[c]]').map((link) => link.target), ['c']);
  assert.deepEqual(tagsOf('$a #b$ #c'), ['c']);
});

test('equations on a read-only page are MathML, and nothing typed in one becomes markup', () => {
  const html = mathHtml('\\frac{a}{b}', true, escape);
  assert.match(html, /^<math[^>]*display="block"/);
  assert.match(html, /<mfrac>/);
  assert.match(mathHtml('a \\quad b', true, escape), /<mi>a<\/mi><mspace width="1em"><\/mspace><mi>b<\/mi>/);
  for (const tex of ['\\text{<script>x</script>}', '\\href{javascript:alert(1)}{x}', '\\htmlStyle{color:red}{x}', '\\includegraphics{http://x/y.png}', '</math><img src=x>']) {
    const made = mathHtml(tex, false, escape);
    assert.doesNotMatch(made, /<(script|a|img|style)\b|<[^>]*\b(href|style|src|on\w+)=/i, tex);
  }
  assert.match(mathHtml('\\frac{1}{', false, escape), /This equation cannot be shown/);
  assert.match(mathHtml('\\ce{H2O}', false, escape), /<math/);
});

test('formulas are read, not run', () => {
  const at = (text, x) => formula(text)(x);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  near(at('2x sin(x) + 1', 1), 2 * Math.sin(1) + 1);
  near(at('-x^2', 3), -9);
  near(at('2^3^2', 0), 512);
  near(at('sin^2(x) + cos^2(x)', 1.3), 1);
  near(at('2|x - 5|', 2), 6);
  near(at('max(x, 1)', 0), 1);
  near(constant('-2pi'), -2 * Math.PI);
  for (const text of ['', '2 +', '(x', 'x)', 'foo(x)', 'constructor', 'x; y', 'sin(x, 2)', 'process.exit()', '__proto__', `${'('.repeat(300)}x`]) assert.throws(() => formula(text), SourceError, text);
});

test('graphs: functions, ranges, and gaps where a function jumps', () => {
  const graph = readGraph('y = sin(x), y = max(x, 2), x from -2pi to 2pi\ntitle: Two');
  assert.deepEqual(graph.functions.map((one) => one.name), ['y = sin(x)', 'y = max(x, 2)']);
  assert.equal(graph.title, 'Two');
  // A title may have commas in it, and what comes after it on the same line still counts.
  assert.equal(readGraph('title: Slow, normal; and fast\ny = x').title, 'Slow, normal; and fast');
  const inline = readGraph('graph: title: One, two, y = x, f(x) = 2x, x from 0 to 5');
  assert.deepEqual([inline.title, inline.functions.length, inline.x], ['One, two', 2, [0, 5]]);
  const pieces = (source) => {
    const one = readGraph(source);
    return toHtml(graphSvg(one, { x: one.x, y: heightFor(one, one.x) }, 600, 300)).match(/ d="([^"]*)"/)[1].match(/M/g).length;
  };
  assert.equal(pieces('y = 1/x'), 2);
  assert.equal(pieces('y = x^9, x from -2 to 2'), 1);
  for (const wrong of ['', 'x from 3 to 1', 'z = 3', 'y = x, x from 1 to 1e300']) assert.throws(() => readGraph(wrong), SourceError, wrong);
  assert.deepEqual(only('graph: y = x^2, x from 0 to 3').attrs, { source: 'y = x^2, x from 0 to 3', line: 0, first: 0, end: 0 });
});

test('charts read CSV, JSON, and numbers as people write them', () => {
  assert.deepEqual(['1,234.5', '1.234,5', '€ 12', '45%', '3,5', '1,234', 'x', ''].map(readNumber), [1234.5, 1234.5, 12, 45, 3.5, 1234, null, null]);
  assert.deepEqual(readCsv('a;b\n"x;y";"say ""hi"""'), [['a', 'b'], ['x;y', 'say "hi"']]);
  const numbers = (source) => {
    const chart = readChart(source);
    const { names, series } = seriesOf(chart, chart.rows);
    return [names, series.map((one) => one.values)];
  };
  assert.deepEqual(numbers('type: bar\nMonth, Sales\nJan, 3\nFeb, 5'), [['Jan', 'Feb'], [[3, 5]]]);
  assert.deepEqual(numbers('[{"m":"Jan","a":3,"b":1},{"m":"Feb","a":5}]'), [['Jan', 'Feb'], [[3, 5], [1, null]]]);
  assert.deepEqual(numbers('{"type":"pie","data":{"x":3,"y":4}}'), [['x', 'y'], [[3, 4]]]);
  assert.deepEqual(numbers('{"x":3,"y":4}'), [['x', 'y'], [[3, 4]]]);
  for (const wrong of ['', 'type: cake\na,1', 'a\nb', '{bad', 'data: moon', 'data: table\na,1', 'type: pie\na,-1', 'type: scatter\na,1', 'y: q\nn,m\na,1']) {
    assert.throws(() => numbers(wrong), SourceError, wrong);
  }
});

test('a chart takes a table of the same star, by number or by the heading above it', () => {
  const text = '| a | b |\n|--|--|\n| x | 1 |\n\n## Costs\n\n| c | d |\n|--|--|\n| y | **2** |\n\n';
  const rows = (which) => {
    const { attrs } = render(`${text}\`\`\`chart\ndata: ${which}\n\`\`\``).at(-1);
    return tableFor(readChart(attrs.source), attrs.tables);
  };
  assert.deepEqual(rows('table'), [['a', 'b'], ['x', '1']]);
  assert.deepEqual(rows('table 2'), [['c', 'd'], ['y', '2']]);
  assert.deepEqual(rows('table costs'), rows('table 2'));
  assert.throws(() => rows('table 3'), SourceError);
});

test('a chart counts stars per property, tag or sector', () => {
  const stars = [{ sectorId: 1, tags: ['moon/ice'], properties: { status: 'done' } }, { sectorId: null, tags: ['moon'], properties: { status: ['idea', 'Done'] } }, { sectorId: 1, tags: [], properties: {} }];
  const name = (id) => (id === 1 ? 'Moons' : null);
  assert.deepEqual(starRows({}, stars, name), [['status', 'Stars'], ['done', 2], ['idea', 1]]);
  assert.deepEqual(starRows({ by: 'tag' }, stars, name), [['tag', 'Stars'], ['#moon', 1], ['#moon/ice', 1]]);
  assert.deepEqual(starRows({ by: 'sector' }, stars, name), [['sector', 'Stars'], ['Moons', 2], ['No sector', 1]]);
  assert.deepEqual(starRows({ tag: '#moon', sector: 'moons' }, stars, name), [['status', 'Stars'], ['done', 1]]);
  assert.throws(() => starRows({ by: 'nothing' }, stars, name), SourceError);
});

test('every place in a chart that tells something can be pointed at, at any width', () => {
  for (const source of ['Jan, 12\nFeb, -30\nMar, 0', 'A rather long name, 3\nAnother rather long name, 5', 'type: line\na,1,2\nb,,3\nc,4,', 'type: scatter\n1,2,9\n5,6,7', 'type: pie\na,3\nb,1\nc,9']) {
    const chart = readChart(source);
    const data = seriesOf(chart, chart.rows);
    for (const width of [640, 260]) {
      const drawn = drawChart(data, width);
      assert.doesNotMatch(toHtml(drawn.svg), /NaN|undefined|Infinity/);
      drawn.hits.forEach((hit, i) => assert.equal(hitAt(drawn, hit.x, hit.y + 1), i, `${source} at ${width}: ${i}`));
    }
  }
});

test('a read-only page draws graphs and charts itself, and shows a diagram as its source', () => {
  const html = noteHtml('graph: y = x^2\n\n```chart\ntype: pie\n<b>, 3\nc, 1\n```\n\n```mermaid\nflowchart LR\n  A --> B["<i>"]\n```\n\n```chart\ndata: stars\n```', alone);
  assert.equal(html.match(/<svg[^>]*role="img"/g).length, 4); // twice each: for wide and for narrow pages
  assert.match(html, /<pre><code>flowchart LR\n {2}A --&gt; B\[&quot;&lt;i&gt;&quot;\]<\/code><\/pre>/);
  assert.match(html, /only its crew can see it/);
  assert.doesNotMatch(html, /<b>|<i>|<script|style=/);
});

test('a read-only page never shows a star that is not shared, not even that it is there', async (t) => {
  const crew = await crewed(t);
  const ownerId = crew.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get('owner@example.com');
  const [, , page] = crew.tree.addAll(crew.galaxy, ownerId, [
    { path: [], title: 'Secret', body: 'The password is PLUTO.\n\n## Part\n\nCERES' },
    { path: ['Open'], title: 'Shared', body: 'Shown words.\n\n![[Secret]]' },
    { path: ['Open'], title: 'Page', body: '![[Shared]]\n\n![[Secret]]\n\n![[Secret#Part]]\n\n![[Typo]]\n\n![[Page]]\n\n$x$\n\n> [!tip]- T\n> folded' },
  ]);
  const sector = crew.db.prepare("SELECT id FROM sectors WHERE galaxy_id = ? AND name = 'Open'").pluck().get(crew.galaxy);
  const { body: { link } } = await crew.owner.post(`${crew.at}/public-links`, { sector });
  const html = await (await fetch(`${crew.base}/p/${link.token}/star/${page}`)).text();
  assert.match(html, /Shown words/);
  assert.match(html, /<details class="callout tip">/);
  assert.doesNotMatch(html, /PLUTO|CERES|<script|style="/);
  // The same for a star that is not shared and for one that does not exist.
  assert.match(html, /<p><span class="star-link">Secret<\/span><\/p>/);
  assert.match(html, /<p><span class="star-link">Typo<\/span><\/p>/);
});

test('the crew reads the text of a star for showing it in another one, and nobody else does', async (t) => {
  const { at, tree, db, galaxy, editor, viewer, outsider } = await crewed(t);
  const [id] = tree.addAll(galaxy, db.prepare('SELECT id FROM users WHERE email = ?').pluck().get('owner@example.com'), [{ path: [], title: 'Io', body: 'Volcanoes' }]);
  assert.deepEqual((await viewer.get(`${at}/stars/${id}/text`)).body, { body: 'Volcanoes' });
  assert.equal((await outsider.get(`${at}/stars/${id}/text`)).status, 404);
  assert.equal((await editor.get(`${at}/stars/99999/text`)).status, 404);
});

test('the frame that draws diagrams is a page of its own: in a sandbox, with its own rules, and only the files it needs', async (t) => {
  const { base } = await startApp(t);
  const frame = await fetch(`${base}/diagram/`);
  const rules = frame.headers.get('content-security-policy');
  assert.match(rules, /default-src 'none'.*frame-ancestors 'self'; sandbox allow-scripts$/);
  assert.doesNotMatch(rules, /allow-same-origin|connect-src/);
  const script = /src="([^"]+)"/.exec(await frame.text())[1];
  assert.match((await fetch(base + script)).headers.get('content-type'), /javascript/);
  const folder = script.slice(0, script.lastIndexOf('/'));
  assert.equal((await fetch(`${base}${folder}/mermaid.esm.min.mjs`)).status, 200);
  for (const path of ['/mermaid.js', '/../package.json', '/%2e%2e/package.json', '/chunks/mermaid.esm.min/../../mermaid.js', '/chunks/mermaid.esm.min/..%2f..%2fmermaid.js']) {
    assert.notEqual((await fetch(base + folder + path)).status, 200, path);
  }
  // The rules of HELIOS itself did not become wider for it.
  const own = (await fetch(`${base}/`)).headers.get('content-security-policy');
  assert.match(own, /default-src 'self'/);
  assert.doesNotMatch(own, /unsafe|blob:|frame-src/);
});
