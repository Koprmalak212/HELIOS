import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cssClassesOf } from '../src/shared/syntax.js';
import { isCss, snippetCss, themeCss } from '../src/server/theme-css.js';
import { crewed } from './helpers.js';

const THEME = '@import url("https://evil.example/a.css");\n/* Night { */\n.theme-dark { --background-primary: #123; color: red; --logo: url(https://evil.example/x.png) }\nbutton { display: none }\n.markdown-preview-view h1 { color: gold }';

test('of a theme the names count everywhere, and the other rules only in a note', () => {
  const [names, rules] = themeCss(THEME).split('@layer theme');
  assert.match(names, /\.theme-dark\{--background-primary: #123;\}/);
  assert.match(names, /--planet:var\(--background-primary/);
  assert.doesNotMatch(names.slice(names.indexOf('\n')), /button|red|gold/);
  assert.match(rules, /^\{@scope \(\.work\)\{/);
  assert.match(rules, /:scope\{--background-primary: #123;color: red;\}/);
  assert.match(rules, /button\{display: none;\}/);
  assert.doesNotMatch(themeCss(THEME), /evil|@import/);
});

test('css cannot get out of the block it is in, whatever is in the file', () => {
  for (const css of ['} } } body { display: none }', 'a { b: c } } } button { x: y }', '@layer x; } html { a: b', 'a{b:"}', '/* never closed', 'a{b:c\\', '@font-face { src: url(data:x) }', '@page { margin: 0 }', '{{{{']) {
    for (const made of [themeCss(css), snippetCss(css)]) {
      // Every rule of the file is deeper than the block that HELIOS puts around it.
      const inside = made.slice(made.startsWith('body') ? made.indexOf('@scope') : made.indexOf('.work.work'));
      let deep = 0;
      let lowest = Infinity;
      const body = inside.slice(inside.indexOf('{') + 1, inside.trimEnd().lastIndexOf('}'));
      for (const mark of body.replace(/"[^"\n]*"?/g, '')) {
        if (mark === '{') deep += 1;
        if (mark === '}') deep -= 1;
        lowest = Math.min(lowest, deep);
      }
      assert.ok(lowest >= (made.startsWith('body') ? -1 : 0), css);
      assert.doesNotMatch(made, /@font-face|@page/);
    }
  }
  const started = performance.now();
  for (const mark of ['{', '(', '"', '/*', 'a{', '\\', ';', '/']) themeCss(mark.repeat(200_000 / mark.length));
  assert.ok(performance.now() - started < 3000, 'a strange file takes no longer than another');
});

test('a snippet counts more than HELIOS, also for the whole page and with its own animation', () => {
  const css = snippetCss('body.theme-dark h2, .a { color: red } html body .b { c: d } @media print { :root { --x: 1 } } @keyframes spin { to { rotate: 1turn } }');
  assert.match(css, /^@keyframes spin\{to\{rotate: 1turn;\}\}\n\.work\.work\{color:var\(--ink\);--planet/);
  assert.match(css, /\n& h2, \.a\{color: red;\}\n& \.b\{c: d;\}\n@media print\{&\{--x: 1;\}\}\n\}\n$/);
});

test('a data address in css stays whole, and one outside HELIOS goes', () => {
  const css = snippetCss('a { background: url(data:image/png;base64,AA{}==) ; cursor: url( "/api/x" ) } b { mask: url("#m") }');
  assert.match(css, /url\(data:image\/png;base64,AA\{\}==\)/);
  assert.match(css, /url\("#m"\)/);
  assert.doesNotMatch(css, /\/api\/x/);
  assert.equal(isCss('just words'), false);
  assert.equal(isCss('a { b: c }'), true);
});

test('only owners give a galaxy a theme, and everybody in it gets it', async (t) => {
  const { owner, editor, viewer, outsider, at, base, elsewhere } = await crewed(t);
  const add = (person, kind, name, css = THEME, type = 'text/css') => fetch(`${base}${at}/styles?${new URLSearchParams({ kind, name })}`, { method: 'POST', headers: { 'Content-Type': type, cookie: person.cookie }, body: css }).then(async (response) => ({ status: response.status, body: await response.json() }));
  for (const [person, status] of [[editor, 403], [viewer, 403], [outsider, 404]]) assert.equal((await add(person, 'theme', 'Night')).status, status);

  const { status, body: { styles: [night] } } = await add(owner, 'theme', 'Night');
  assert.equal(status, 201);
  assert.deepEqual([night.name, night.kind, night.isOn, night.hash.length, night.css], ['Night', 'theme', true, 64, undefined]);
  // One theme at a time, and as many snippets as you like.
  await add(owner, 'snippet', 'Pictures', 'img { border: 0 }');
  const { styles } = (await add(owner, 'theme', 'Day')).body;
  assert.deepEqual(styles.map(({ name, isOn }) => [name, isOn]), [['Day', true], ['Night', false], ['Pictures', true]]);
  const put = await owner.put(`${at}/styles/${night.id}`, { isOn: true });
  assert.deepEqual(put.body.styles.map(({ name, isOn }) => [name, isOn]), [['Day', false], ['Night', true], ['Pictures', true]]);
  assert.equal((await owner.put(`${at}/styles/${night.id}`, { isOn: 'yes' })).status, 400);
  assert.equal((await editor.put(`${at}/styles/${night.id}`, { isOn: false })).status, 403);

  const css = await fetch(`${base}${at}/styles/${night.id}/css?v=${night.hash}`, { headers: { cookie: viewer.cookie } });
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css/);
  assert.equal(css.headers.get('x-content-type-options'), 'nosniff');
  assert.match(css.headers.get('cache-control'), /^private/);
  assert.equal(await css.text(), themeCss(THEME));
  assert.equal((await outsider.get(`${at}/styles/${night.id}/css`)).status, 404);
  assert.equal((await outsider.get(`/api/galaxies/${elsewhere}/styles/${night.id}/css`)).status, 404, 'not through another galaxy');

  // The same name is a newer version, which stays on.
  const again = await add(owner, 'theme', 'night', '.theme-dark { --text-normal: red }');
  assert.equal(again.status, 200);
  assert.equal(again.body.styles.length, 3);
  const newer = again.body.styles.find(({ id }) => id === night.id);
  assert.equal(newer.isOn, true);
  assert.notEqual(newer.hash, night.hash);

  for (const [kind, name, text, type] of [['theme', '', THEME], ['other', 'X', THEME], ['theme', 'X', 'no css'], ['theme', 'X', THEME, 'application/json'], ['theme', 'X', `a{b:c}${' '.repeat(600_001)}`]]) assert.equal((await add(owner, kind, name, text, type)).status, 400, `${kind} ${name}`);
  assert.equal((await add(owner, 'theme', 'X', 'a'.repeat(1_300_000))).status, 413);
  for (let i = 0; i < 17; i += 1) assert.equal((await add(owner, 'snippet', `S${i}`, 'a{b:c}')).status, 201);
  assert.equal((await add(owner, 'snippet', 'One more', 'a{b:c}')).status, 400);
  assert.equal((await editor.del(`${at}/styles/${night.id}`)).status, 403);
  assert.equal((await owner.del(`${at}/styles/${night.id}`)).body.styles.length, 19);
  assert.equal((await owner.del(`${at}/styles/${night.id}`)).status, 404);
});

test('a token for scripts of an owner cannot give a theme', async (t) => {
  const { owner, galaxy, at, base } = await crewed(t);
  const { body: { secret } } = await owner.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: 30, password: 'correct horse' });
  const headers = { Authorization: `Bearer ${secret}`, 'Content-Type': 'text/css' };
  assert.equal((await fetch(`${base}${at}/styles?kind=theme&name=X`, { method: 'POST', headers, body: THEME })).status, 403);
  assert.equal((await fetch(`${base}${at}/styles`, { headers })).status, 200);
});

test('a note names its css classes as in Obsidian', () => {
  assert.deepEqual(cssClassesOf('---\ncssclasses: dashboard, wide\n---'), ['dashboard', 'wide']);
  assert.deepEqual(cssClassesOf('---\ncssclass: [a, "b c"]\ncssclasses:\n  - d\n  - 1x\n  - "<x>"\n---'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(cssClassesOf('cssclasses: no'), []);
});
