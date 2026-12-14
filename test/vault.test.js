import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { MAX_TEXT } from '../src/docs.js';
import { MAX_FILES } from '../src/vault.js';
import { crewed } from './helpers.js';

const pack = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([path, body]) => [path, typeof body === 'string' ? strToU8(body) : body])));

/** The zip, with each file saying that it unpacks to `size` bytes. */
function claiming(zip, size) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  for (let i = 0; i < zip.length - 4; i += 1) {
    if (view.getUint32(i, true) === 0x04034b50) view.setUint32(i + 22, size, true);
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, size, true);
  }
  return zip;
}

/** Sends a zip, or asks for one, as this user. */
const bring = async (base, user, at, zip, name = '') => {
  const response = await fetch(`${base}${at}/import?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/zip', cookie: user.cookie }, body: zip });
  return { status: response.status, body: await response.json() };
};
async function take(base, user, at) {
  const response = await fetch(`${base}${at}/export`, { headers: { cookie: user.cookie } });
  assert.equal(response.status, 200);
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  return Object.fromEntries(Object.entries(files).map(([path, data]) => [path, strFromU8(data)]));
}

const VAULT = {
  'Start.md': '---\ntags: [guide]\n---\nSee [[Io]] and [[Moons/Europa|the icy one]]. #start',
  'Moons/Io.md': 'Volcanoes 🌋 of [[Jupiter]].\n',
  'Moons/Europa.md': 'Ice. Back to [[Start]].',
  'Moons/Small/Phobos.md': '',
  'Planets/Jupiter.md': '# Big\n\n- [ ] look up',
};

test('a vault comes in with its folders and links, and goes out the same', async (t) => {
  const { base, db, editor, viewer, owner, outsider, at, galaxy, elsewhere } = await crewed(t);
  const result = await bring(base, editor, at, pack({ ...VAULT, 'pictures/io.png': 'not a note', '.obsidian/app.json': '{}', '.trash/Old.md': 'gone' }));
  assert.deepEqual(result, { status: 200, body: { added: 5, same: 0, renamed: 0, others: 1, tooLarge: [], pictures: 0 } });
  const { body: map } = await viewer.get(`${at}/map`);
  assert.equal(map.links.length, 3);
  assert.equal(db.prepare('SELECT count(*) FROM star_links WHERE to_id IS NULL').pluck().get(), 0);

  await owner.post(`${at}/sectors`, { name: 'Empty', parentId: null });
  const out = await take(base, viewer, at);
  assert.deepEqual(Object.fromEntries(Object.entries(out).filter(([path]) => !path.endsWith('/'))), VAULT);
  assert.ok('Empty/' in out);

  // The export of one galaxy fills another, and a second time there is nothing new.
  const again = `/api/galaxies/${elsewhere}`;
  assert.equal((await bring(base, outsider, again, pack(out))).body.added, 5);
  assert.deepEqual((await bring(base, outsider, again, pack(out))).body, { added: 0, same: 5, renamed: 0, others: 0, tooLarge: [], pictures: 0 });
  assert.equal(db.prepare('SELECT count(*) FROM stars WHERE galaxy_id = ?').pluck().get(galaxy), 5);
});

test('importing changes nothing that is there', async (t) => {
  const { base, editor, at } = await crewed(t);
  await bring(base, editor, at, pack(VAULT));
  const { body } = await bring(base, editor, at, pack({ 'moons/IO.md': 'Another Io', 'Moons/Io.md': VAULT['Moons/Io.md'] }));
  assert.deepEqual([body.added, body.same, body.renamed], [1, 1, 1]);
  const out = await take(base, editor, at);
  assert.equal(out['Moons/Io.md'], VAULT['Moons/Io.md']);
  assert.equal(out['Moons/IO 2.md'], 'Another Io');
});

test('the folder that holds a whole vault is not a sector', async (t) => {
  const { base, editor, outsider, at, elsewhere } = await crewed(t);
  await bring(base, editor, at, pack({ 'My vault/A.md': 'a', 'My vault/Deep/B.md': 'b' }), 'My vault');
  assert.deepEqual(Object.keys(await take(base, editor, at)).sort(), ['A.md', 'Deep/', 'Deep/B.md']);
  await bring(base, outsider, `/api/galaxies/${elsewhere}`, pack({ 'Vault/.obsidian/app.json': '{}', 'Vault/A.md': 'a' }), 'download (1)');
  assert.deepEqual(Object.keys(await take(base, outsider, `/api/galaxies/${elsewhere}`)), ['A.md']);
});

test('strange names become usable, and no path leaves the galaxy', async (t) => {
  const { base, editor, at } = await crewed(t);
  const { body } = await bring(base, editor, at, pack({ 'What? A: test.md': '1', 'con.md': '2', 'a/b\\c.md': '3', '../../up.md': '4', [`${'x'.repeat(300)}.md`]: '5', '<b>bold.md': '6' }));
  assert.equal(body.added, 5);
  const names = Object.keys(await take(base, editor, at)).filter((name) => name.endsWith('.md'));
  assert.deepEqual(names.filter((name) => name.length < 100).sort(), ['-b-bold.md', 'What- A- test.md', 'a/b/c.md', 'con note.md']);
});

test('only editors import, and only the crew exports', async (t) => {
  const { base, db, viewer, outsider, editor, at } = await crewed(t);
  assert.equal((await bring(base, viewer, at, pack(VAULT))).status, 403);
  assert.equal((await bring(base, outsider, at, pack(VAULT))).status, 404);
  assert.equal((await outsider.get(`${at}/export`)).status, 404);
  assert.equal((await bring(base, editor, at, strToU8('this is no zip'))).status, 400);
  assert.equal((await editor.post(`${at}/import`, { a: 1 })).status, 400);
  assert.equal(db.prepare('SELECT count(*) FROM stars').pluck().get(), 0);
});

test('an import has limits, also for a zip that lies about its size', async (t) => {
  const { base, db, editor, at } = await crewed(t);
  const many = pack(Object.fromEntries(Array.from({ length: MAX_FILES + 1 }, (_, i) => [`${i}.md`, ''])));
  assert.equal((await bring(base, editor, at, many)).status, 400);
  // Long is too long once it is read. Huge says so before, and is not even unpacked.
  const large = await bring(base, editor, at, pack({ 'Long.md': 'x'.repeat(MAX_TEXT + 1), 'Huge.md': 'x'.repeat(MAX_TEXT * 4 + 1), 'Fine.md': 'ok', 'Full.md': 'x'.repeat(MAX_TEXT) }));
  assert.deepEqual([large.body.added, large.body.tooLarge.sort()], [2, ['Huge.md', 'Long.md']]);
  // Up to 100 MB of notes in one zip.
  const part = strToU8('x'.repeat(2 * 1024 * 1024));
  const together = zipSync(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`Part ${i}.md`, part])), { level: 1 });
  assert.deepEqual(await bring(base, editor, at, together), { status: 400, body: { error: 'The notes in this zip are too large together. Split it into several zips.' } });

  await bring(base, editor, at, claiming(pack({ 'Bomb.md': new Uint8Array(100 * 1024 * 1024).fill(65) }), 100));
  assert.ok(db.prepare("SELECT coalesce(max(length(body)), 0) FROM stars WHERE title LIKE 'Bomb%'").pluck().get() <= 100);
  // Last, because the server closes the connection while the rest of this zip is still coming in. The browser then
  // has the answer, or only sees the connection close: both times the zip was refused.
  const refused = await bring(base, editor, at, new Uint8Array(101 * 1024 * 1024)).then(({ status }) => status, (error) => error.cause?.code);
  assert.ok([413, 'ECONNRESET', 'EPIPE'].includes(refused), String(refused));
});
