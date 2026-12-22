import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseAst } from 'rolldown/parseAst';
import { keyOf, languageFrom, speaking, tr, translator } from '../src/shared/i18n.js';
import { NL } from '../src/shared/words/nl.js';
import { client, crewed, startApp } from './helpers.js';

// HELIOS in Dutch. Every text of the code is the key of its Dutch, so a text without Dutch is found here, not by
// somebody reading the page.

const ROOT = path.join(import.meta.dirname, '..');

function* filesIn(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* filesIn(full);
    else if (entry.name.endsWith('.js')) yield full;
  }
}

function visit(node, fn) {
  if (!node || typeof node.type !== 'string') return;
  fn(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach((child) => visit(child, fn));
    else if (value && typeof value === 'object' && typeof value.type === 'string') visit(value, fn);
  }
}

// Server code that says nothing to people itself: what plugins and diagrams run in, and the live connection.
const SILENT = /^src\/server\/(plugin\/runtime|live|diagram\/frame)\.js$/;
// What the server says, besides tr`...`: the message of an error, and the functions that make one.
const SAYS = ['say', 'fail', 'refused', 'failed', 'wrong', 'refuse', 'needs', 'needsOwnerLeft', 'oneOf', 'treeName', 'unsupported'];

/** Every text in tr`...`, tr('...') and plural(), and what the server puts in an error: { key: 'file:line' }. */
function textsOfTheCode() {
  const found = new Map();
  for (const dir of ['src/client/js', 'src/shared', 'src/server']) {
    for (const file of filesIn(path.join(ROOT, dir))) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      if (rel.startsWith('src/shared/words/') || SILENT.test(rel)) continue;
      const code = fs.readFileSync(file, 'utf8');
      const isServer = rel.startsWith('src/server/');
      const add = (key, at, isServerWord = isServer) => {
        // A single word in small letters from the server is a name in the code, such as a role, not a sentence.
        if (!key || !/\p{L}/u.test(key) || (isServerWord && /^[a-z]+$/.test(key))) return;
        if (!found.has(key)) found.set(key, `${rel}:${code.slice(0, at).split('\n').length}`);
      };
      const isText = (n) => n && ((n.type === 'Literal' && typeof n.value === 'string') || n.type === 'TemplateLiteral');
      const keyFor = (n) => (n.type === 'Literal' ? n.value : keyOf(n.quasis.map((q) => q.value.cooked)));
      visit(parseAst(code, { sourceType: 'module' }), (node) => {
        if (node.type === 'TaggedTemplateExpression' && node.tag.name === 'tr') {
          add(keyOf(node.quasi.quasis.map((q) => q.value.cooked)), node.start, false);
        } else if (node.type === 'CallExpression' && node.callee.type === 'CallExpression' && node.callee.callee.name === 'sayIn') {
          node.arguments.filter(isText).forEach((arg) => add(keyFor(arg), arg.start, false));
        } else if (node.type === 'CallExpression' && node.callee.type === 'Identifier') {
          const { name } = node.callee;
          if (name === 'tr' && node.arguments[0]?.type === 'Literal') add(node.arguments[0].value, node.start, false);
          if (name === 'plural') node.arguments.slice(1).filter((arg) => arg.type === 'Literal').forEach((arg) => add(arg.value, arg.start, false));
          if (isServer && SAYS.includes(name)) node.arguments.filter(isText).forEach((arg) => add(keyFor(arg), arg.start));
        } else if (isServer && node.type === 'NewExpression' && node.callee.name === 'HttpError') {
          const [, message, fields] = node.arguments;
          if (isText(message)) add(keyFor(message), message.start);
          if (fields?.type === 'ObjectExpression') fields.properties.filter((p) => isText(p.value)).forEach((p) => add(keyFor(p.value), p.value.start));
        } else if (isServer && node.type === 'Property' && ['required', 'message', 'editor', 'owner', 'problem'].includes(node.key?.name) && isText(node.value)) {
          add(keyFor(node.value), node.value.start);
        } else if (isServer && node.type === 'VariableDeclarator' && /^[A-Z_]+$/.test(node.id?.name ?? '') && isText(node.init)) {
          const key = keyFor(node.init);
          if (/^[A-Z][^\n]*[a-z][^\n]*[.!?]$/.test(key) && !/SELECT|INSERT|CREATE|default-src/.test(key)) add(key, node.init.start);
        } else if (isServer && node.type === 'ReturnStatement' && isText(node.argument)) {
          const key = keyFor(node.argument);
          if (/^[A-Z][^<>\n]*[a-z][^<>\n]* [^<>\n]*[.!?]$/.test(key) && !/SELECT|INSERT|UPDATE|DELETE/.test(key)) add(key, node.argument.start);
        } else if (isServer && node.type === 'AssignmentExpression' && node.left.name === 'problem' && isText(node.right)) {
          add(keyFor(node.right), node.right.start);
        }
      });
    }
  }
  return found;
}

const holes = (text) => [...text.matchAll(/\{(\d+)\}/g)].map((found) => found[1]).sort().join(',');

test('every text of the code has Dutch, with the same things filled in and the same spaces around it', () => {
  const texts = textsOfTheCode();
  assert.ok(texts.size > 1500, 'the texts were found');
  const missing = [...texts].filter(([key]) => NL[key] === undefined).map(([key, where]) => `${where}  ${JSON.stringify(key)}`);
  assert.deepEqual(missing, [], 'Add these to src/shared/words/nl.js');
  const ends = (text) => [text.match(/^\s*/)[0], text.match(/\s*$/)[0]].join('|');
  for (const [key, dutch] of Object.entries(NL)) {
    assert.equal(holes(dutch), holes(key), `the same {n} in ${JSON.stringify(key)}`);
    assert.equal(ends(dutch), ends(key), `the same spaces around ${JSON.stringify(key)}`);
    assert.notEqual(dutch.trim(), '', `Dutch for ${JSON.stringify(key)}`);
  }
});

test('the dictionary has no texts that the code no longer says', () => {
  const texts = textsOfTheCode();
  assert.deepEqual(Object.keys(NL).filter((key) => !texts.has(key)), []);
});

test('tr says a text in the language of the moment, with what is filled in where that language wants it', () => {
  const name = 'Io';
  assert.equal(tr`Delete ${name}?`, 'Delete Io?');
  speaking('nl', { 'Delete {0}?': '{0} verwijderen?', Find: 'Zoeken' }, () => {
    assert.equal(tr`Delete ${name}?`, 'Io verwijderen?');
    assert.equal(tr('Find'), 'Zoeken');
    assert.equal(tr`Not in it ${name}`, 'Not in it Io', 'what has no Dutch stays English');
  });
  assert.equal(tr('Find'), 'Find', 'and after that, English again');
  assert.throws(() => speaking('nl', NL, async () => {}), /does not wait/);
});

test('the server translates a whole message, also with a sentence filled in, but not a name', () => {
  const say = translator({
    'Keep this under {0} characters.': 'Houd dit onder de {0} tekens.',
    'This cannot be the title of a star. {0}': 'Dit kan niet de titel van een ster zijn. {0}',
    'Leave out the slash.': 'Laat de schuine streep weg.',
    Done: 'Klaar',
  });
  assert.equal(say('Keep this under 60 characters.'), 'Houd dit onder de 60 tekens.');
  assert.equal(say('This cannot be the title of a star. Leave out the slash.'), 'Dit kan niet de titel van een ster zijn. Laat de schuine streep weg.');
  assert.equal(say('Done'), 'Klaar');
  assert.equal(say('Something nobody wrote down.'), 'Something nobody wrote down.');
});

test('the language of a browser comes from Accept-Language, by its weights', () => {
  assert.equal(languageFrom('nl-NL,nl;q=0.9,en;q=0.8'), 'nl');
  assert.equal(languageFrom('en-GB,nl;q=0.5'), 'en');
  assert.equal(languageFrom('de-DE,nl;q=0.7,en;q=0.3'), 'nl');
  assert.equal(languageFrom('fr,de'), 'en');
  assert.equal(languageFrom('nl;q=0,en'), 'en');
  assert.equal(languageFrom(undefined), 'en');
});

const account = { email: 'jan@example.com', password: 'correct horse', displayName: 'Jan', timezone: 'Europe/Amsterdam' };

test('an error reaches you in the language of your browser, or the one your account chose', async (t) => {
  const { base } = await startApp(t);
  const jan = client(base);
  await jan.post('/api/register', account);
  const dutch = { 'Accept-Language': 'nl-NL,nl;q=0.9' };
  const visitor = client(base);
  assert.equal((await visitor.post('/api/login', { email: account.email, password: 'wrong' }, dutch)).body.error, NL['That email and password do not match. Try again.']);
  assert.equal((await visitor.post('/api/login', { email: account.email, password: 'wrong' })).body.error, 'That email and password do not match. Try again.');

  assert.equal((await jan.put('/api/account/language', { language: 'de' })).status, 400);
  const chosen = await jan.put('/api/account/language', { language: 'en' });
  assert.equal(chosen.body.user.language, 'en');
  const english = await jan.put('/api/account/password', { currentPassword: 'wrong', newPassword: 'another horse' }, dutch);
  assert.equal(english.status, 400);
  assert.doesNotMatch(JSON.stringify(english.body), /wachtwoord/i, 'the account chose English');
  assert.equal((await jan.put('/api/account/language', { language: 'nl' })).body.user.language, 'nl');
  assert.match(JSON.stringify((await jan.put('/api/account/password', { currentPassword: 'wrong', newPassword: 'another horse' })).body), /wachtwoord/i);
  assert.equal((await jan.put('/api/account/language', { language: null })).body.user.language, null);
  assert.equal((await jan.get('/api/me')).body.user.language, null);
});

test('a read-only page is in the language of whoever opens it', async (t) => {
  const crew = await crewed(t);
  const [io] = crew.tree.addAll(crew.galaxy, crew.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get('owner@example.com'), [
    { path: [], title: 'Io', body: 'The most volcanic world.' },
  ]);
  const { body } = await crew.owner.post(`${crew.at}/public-links`, { star: io });
  const open = async (headers) => (await fetch(`${crew.base}/p/${body.link.token}`, { headers })).text();
  const dutch = await open({ 'Accept-Language': 'nl' });
  assert.match(dutch, /<html lang="nl"/);
  assert.match(await open({}), /<html lang="en"/);
  assert.match(await open({ 'Accept-Language': 'fr' }), /<html lang="en"/);
  const gone = await fetch(`${crew.base}/p/${'x'.repeat(32)}`, { headers: { 'Accept-Language': 'nl' } });
  assert.equal(gone.status, 404);
  assert.match(await gone.text(), /<html lang="nl"/);
});
