import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../src/shared/markdown.js';
import { countText, findLinks, headingsOf, nameProblem, retarget, tagsOf, targetKey } from '../src/shared/syntax.js';

const targets = (text) => findLinks(text).map((link) => link.target);

test('finds every way to write a link', () => {
  assert.deepEqual(targets('See [[Titan]] and [[ Moons/Io ]].'), ['Titan', 'Moons/Io']);
  assert.deepEqual(findLinks('[[Titan#Lakes|the lakes]]').map(({ target, heading, alias }) => ({ target, heading, alias })), [{ target: 'Titan', heading: 'Lakes', alias: 'the lakes' }]);
  assert.deepEqual(targets('![[Titan]]'), ['Titan']);
  assert.deepEqual(targets('| [[Titan\\|the moon]] |'), ['Titan']);
  assert.deepEqual(targets('[the moon](Moons/Titan%20II.md#Lakes)'), ['Moons/Titan II.md']);
  assert.deepEqual(targets('- [x] done with [[Io]]\n> quoting [[Europa]]'), ['Io', 'Europa']);
});

test('leaves alone what is not a link', () => {
  for (const text of ['`[[Titan]]`', '```\n[[Titan]]\n```', '~~~md\n[[Titan]]\n~~~', '``a ` [[Titan]]``', '\\[[Titan]]', '[[]]', '[[ ]]', '[[#Heading]]', '[[open', '[[two\nlines]]',
    '[site](https://example.com/Titan.md)', '---\nnote: "[[Titan]]"\n---\n', 'https://example.com/[[Titan]]'.replace('[[', '').replace(']]', '')]) {
    assert.deepEqual(targets(text), [], text);
  }
});

test('a fence only ends with the same mark, and code after it counts again', () => {
  assert.deepEqual(targets('````\n```\n[[No]]\n````\n[[Yes]]'), ['Yes']);
  assert.deepEqual(targets('```\n[[No]]\n~~~\n[[Neither]]'), []);
  assert.deepEqual(targets('One ` alone and [[Yes]]'), ['Yes']);
});

test('finds tags in the text and in the properties', () => {
  assert.deepEqual(tagsOf('#Moon and (#ice/Water), #moon again'), ['moon', 'ice/water']);
  assert.deepEqual(tagsOf('---\ntags: [moon, "ice"]\n---\n#extra'), ['moon', 'ice', 'extra']);
  assert.deepEqual(tagsOf('---\ntags:\n  - moon\n  - "#ice"\nother: 1\n---\n'), ['moon', 'ice']);
  assert.deepEqual(tagsOf('#élan #Österreich #日本 #tag-with_parts'), ['élan', 'österreich', '日本', 'tag-with_parts']);
});

test('leaves alone what is not a tag', () => {
  for (const text of ['# Heading', '#1', '#2026', 'page#part', 'C#', '`#code`', '```\n#code\n```', '[[Titan#Lakes]]', '[a](#place)', 'https://example.com/#part', '##double']) {
    assert.deepEqual(tagsOf(text), [], text);
  }
});

test('gives links another target and keeps the rest of them', () => {
  const apply = (text, change) => retarget(text, change).toReversed().reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text);
  const rename = (target) => (targetKey(target) === 'titan' ? 'Titan II' : null);
  assert.equal(apply('[[Titan]], [[titan#Lakes|lakes]], ![[TITAN]], [x](Titan.md), [[Io]] and `[[Titan]]`', rename),
    '[[Titan II]], [[Titan II#Lakes|lakes]], ![[Titan II]], [x](Titan%20II.md), [[Io]] and `[[Titan]]`');
  assert.equal(apply('| [[Titan\\|a]] |', rename), '| [[Titan II\\|a]] |');
});

test('names follow the rules for file names', () => {
  for (const name of ['Titan', 'It’s 5 o’clock', '2026-12-10', 'a.b', 'Ünïcode 🌋']) assert.equal(nameProblem(name), null, name);
  for (const name of ['a/b', 'a\\b', 'a:b', 'a*', 'a?', '"a"', '<a>', 'a|b', 'a#b', 'a^b', '[a]', '.a', 'a.', 'nul', 'COM1']) assert.ok(nameProblem(name), name);
});

/* Markdown */

const flat = (nodes) => nodes.flatMap((node) => (typeof node === 'string' ? [] : [node, ...flat(node.children ?? [])]));
const words = (nodes) => nodes.map((node) => (typeof node === 'string' ? node : words(node.children ?? []))).join('');

test('nothing in a note becomes markup that was not asked for', () => {
  const attacks = [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](data:text/html,<script>alert(1)</script>)',
    '![x](https://example.com/track.png)', '<a href="javascript:alert(1)">x</a>', '[x](vbscript:x)', '<javascript:alert(1)>', '[[x|<img src=x onerror=alert(1)>]]', '#tag"onclick="alert(1)',
    '[x][1]\n\n[1]: javascript:alert(1)', '<style>*{display:none}</style>', '```"><script>\nx\n```', '[x](//example.com/a)',
  ];
  const tags = new Set(['p', 'a', 'span', 'code', 'pre', 'star-link', 'tag-link', 'br', 'em', 'strong', 'blockquote']);
  const attributes = { a: ['href', 'target', 'rel'], 'star-link': ['target', 'heading'], 'tag-link': ['tag'] };
  for (const attack of attacks) {
    for (const { tag, attrs = {} } of flat(render(attack))) {
      assert.ok(tags.has(tag), `${tag} from ${attack}`);
      for (const name of Object.keys(attrs)) assert.ok(attributes[tag]?.includes(name), `${tag} ${name} from ${attack}`);
      if (tag === 'a') assert.match(attrs.href, /^(https?:\/\/|mailto:|tel:)/i);
    }
  }
});

test('the page shows the same links and tags as the index stores', () => {
  const text = '---\ntitle: x\n---\n# About [[Titan|it]]\n\n#moon and `#code` with [[Io]], [b](Europa.md) and `[[No]]`\n\n- [ ] see [[Callisto#Craters]] #todo/later\n\n```\n[[No]] #no\n```\n';
  const nodes = flat(render(text));
  assert.deepEqual(nodes.filter((node) => node.tag === 'star-link').map((node) => node.attrs.target), targets(text));
  assert.deepEqual(nodes.filter((node) => node.tag === 'tag-link').map((node) => node.attrs.tag), tagsOf(text));
});

test('a task knows its line, also below the properties', () => {
  const text = '---\na: 1\n---\nTo do:\n\n- [ ] one\n- [x] two\n  - [ ] three\n1. [ ] four';
  const boxes = flat(render(text)).filter((node) => node.tag === 'task-box').map((node) => node.attrs);
  assert.deepEqual(boxes, [{ checked: false, line: 5 }, { checked: true, line: 6 }, { checked: false, line: 7 }, { checked: false, line: 8 }]);
  assert.equal(words(render('- [ ] buy soil')), 'buy soil');
});

test('counts words and characters as a writer does', () => {
  assert.deepEqual(countText(''), { words: 0, characters: 0 });
  assert.deepEqual(countText('# Titan\n\nIt is a moon of [[Saturn]].'), { words: 7, characters: 34 });
  // Words with something inside them are one word; marks and symbols alone are none.
  assert.deepEqual(countText("don't e-mail 3.14 snake_case - * > |").words, 4);
  // A line end is not a character, also not in Windows; an emoji is one.
  assert.deepEqual(countText('Hi 🚀\r\nthere'), { words: 2, characters: 9 });
  assert.equal(countText('Één café, naïve Ωμέγα').words, 4);
});

test('the outline has the headings of a note, not those in code or the properties', () => {
  const text = '---\ntitle: x\n---\n# Titan\nText\n## The [[Saturn|planet]] and **rings** ##\n```\n# not a heading\n```\n#tag is no heading\n###### Deep';
  assert.deepEqual(headingsOf(text).map(({ level, text: shown, line }) => [level, shown, line]),
    [[1, 'Titan', 3], [2, 'The planet and rings', 5], [6, 'Deep', 10]]);
  assert.deepEqual(headingsOf('Nothing here'), []);
});
