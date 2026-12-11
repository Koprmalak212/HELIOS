import assert from 'node:assert/strict';
import { test } from 'node:test';
import { propertiesOf } from '../shared/syntax.js';
import { crewed } from './helpers.js';

test('the properties at the top of a note, as Obsidian writes them', () => {
  const text = [
    '---',
    'status: draft',
    'Due: 2026-12-20',
    'rating: 4',
    'title with spaces: "Quoted, with a comma"',
    "single: 'one'",
    'authors: [Ann, "Bo Lee", Cy]',
    'aliases:',
    '  - Moon',
    '  - Luna',
    'tags: [moon, rock]',
    'empty:',
    '# a comment',
    '  stray: indented, not a property',
    'nested:',
    '  deeper: not a list',
    'status: second time is ignored',
    '---',
    '# The note',
    'status: not a property, it is below',
  ].join('\n');
  assert.deepEqual(propertiesOf(text), {
    status: 'draft',
    Due: '2026-12-20',
    rating: '4',
    'title with spaces': 'Quoted, with a comma',
    single: 'one',
    authors: ['Ann', 'Bo Lee', 'Cy'],
    aliases: ['Moon', 'Luna'],
    empty: '',
    nested: '',
  });
  assert.deepEqual(propertiesOf('No properties here.\n---\nstatus: x\n---'), {});
  assert.deepEqual(propertiesOf(''), {});
  // Long values are cut, and only so many properties are read.
  const long = propertiesOf(`---\nnote: ${'x'.repeat(500)}\n---`);
  assert.equal(long.note.length, 300);
  assert.ok(long.note.endsWith('…'));
  const many = propertiesOf(`---\n${Array.from({ length: 40 }, (_, i) => `key${i}: ${i}`).join('\n')}\n---`);
  assert.equal(Object.keys(many).length, 30);
});

test('the properties page lists every star with its sector, tags and properties, for the crew only', async (t) => {
  const crew = await crewed(t);
  const { viewer, outsider, at, db } = crew;
  const ownerId = db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const [io, europa, plain] = crew.tree.addAll(crew.galaxy, ownerId, [
    { path: ['Moons'], title: 'Io', body: '---\nstatus: done\ndiameter: 3643\ntags: [moon]\n---\nVolcanic. #hot' },
    { path: ['Moons'], title: 'Europa', body: '---\nStatus: draft\nauthors:\n  - Ann\n  - Bo\n---\nIce.' },
    { path: [], title: 'Plain', body: 'Nothing on top.' },
  ]);
  const moons = db.prepare("SELECT id FROM sectors WHERE galaxy_id = ? AND name = 'Moons'").pluck().get(crew.galaxy);
  const { status, body } = await viewer.get(`${at}/properties`);
  assert.equal(status, 200);
  // Keys are found without minding capitals, the most used first, and tags are a column of their own.
  assert.deepEqual(body.keys, [{ key: 'status', count: 2 }, { key: 'authors', count: 1 }, { key: 'diameter', count: 1 }]);
  const byId = new Map(body.stars.map((star) => [star.id, star]));
  assert.equal(body.stars.length, 3);
  assert.deepEqual(byId.get(io), { id: io, title: 'Io', sectorId: moons, tags: ['moon', 'hot'], properties: { status: 'done', diameter: '3643' }, updatedAt: byId.get(io).updatedAt });
  assert.deepEqual(byId.get(europa).properties, { status: 'draft', authors: ['Ann', 'Bo'] });
  assert.deepEqual(byId.get(plain).properties, {});
  assert.equal((await outsider.get(`${at}/properties`)).status, 404);
});

test('a line with very many spaces in the properties is read at once, not in minutes', () => {
  const padded = `---\naliases: b${' '.repeat(100_000)}x\nlist:\n  - a${' '.repeat(100_000)}z\n---\n`;
  const started = performance.now();
  const found = propertiesOf(padded);
  assert.ok(performance.now() - started < 200, `took ${Math.round(performance.now() - started)} ms`);
  assert.equal(found.aliases.length, 300);
  assert.ok(found.aliases.startsWith('b '));
  assert.equal(found.list.length, 1);
});
