import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import sharp from 'sharp';
import { MAX_TEXT } from '../src/server/docs.js';
import { MAX_FILES, readVault } from '../src/server/vault.js';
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

test('what Obsidian writes for equations, diagrams, callouts and embeds goes out as it came in', async (t) => {
  const { base, editor, at } = await crewed(t);
  const body = [
    '---', 'status: done', '---', '', '$$', '\\ce{2H2 + O2 -> 2H2O} \\\\', '\\frac{a}{b}', '$$', '', 'Inline $E = mc^2$ and $5.', '',
    '```mermaid', 'flowchart LR', '  A[[Io]] --> B{"#tag?"}', '```', '', '> [!warning]- Closed *title*', '> > [!quote]', '> > ![[Io#Lava]]', '',
    '![[Io]] ![[Io#Lava|alias]]  ', '![[Io#^block]]', '', '```chart', 'type: pie', 'a;\t3', '```', '', 'graph: y = sin(x), x from -10 to 10', '', 'text ^block', '',
  ].join('\n');
  const files = { 'Io.md': '# Io\n\n## Lava\n\nHot. ^block\n', 'Blocks.md': body };
  assert.equal((await bring(base, editor, at, pack(files))).body.added, 2);
  const out = await take(base, editor, at);
  for (const [name, text] of Object.entries(files)) assert.equal(out[Object.keys(out).find((path) => path.endsWith(name))], text, name);
});

test('a vault comes in with its folders and links, and goes out the same', async (t) => {
  const { base, db, editor, viewer, owner, outsider, at, galaxy, elsewhere } = await crewed(t);
  const result = await bring(base, editor, at, pack({ ...VAULT, 'pictures/io.png': 'not a note', '.obsidian/app.json': '{}', '.trash/Old.md': 'gone' }));
  assert.deepEqual(result, { status: 200, body: { added: 5, same: 0, renamed: 0, others: 1, tooLarge: [], pictures: 0, files: 0 } });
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
  assert.deepEqual((await bring(base, outsider, again, pack(out))).body, { added: 0, same: 5, renamed: 0, others: 0, tooLarge: [], pictures: 0, files: 0 });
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

/** A zip whose `count` entries all point at the bytes of one stored file, each saying that it unpacks to one byte. */
function overlapping(extension, data, count) {
  const one = Buffer.from(zipSync({ [`a.${extension}`]: data }, { level: 0 }));
  const end = one.subarray(one.length - 22);
  const record = one.subarray(end.readUInt32LE(16), end.readUInt32LE(16) + end.readUInt32LE(12));
  const records = Array.from({ length: count }, (_, i) => {
    const name = Buffer.from(`n${i}.${extension}`);
    const copy = Buffer.alloc(46 + name.length);
    record.copy(copy, 0, 0, 46);
    copy.writeUInt32LE(zlib.crc32(data), 16);
    copy.writeUInt32LE(data.length, 20);
    copy.writeUInt32LE(1, 24);
    copy.writeUInt16LE(name.length, 28);
    copy.writeUInt16LE(0, 30);
    copy.writeUInt16LE(0, 32);
    copy.writeUInt32LE(0, 42);
    name.copy(copy, 46);
    return copy;
  });
  const directory = Buffer.concat(records);
  const close = Buffer.alloc(22);
  close.writeUInt32LE(0x06054b50, 0);
  close.writeUInt16LE(count, 8);
  close.writeUInt16LE(count, 10);
  close.writeUInt32LE(directory.length, 12);
  close.writeUInt32LE(end.readUInt32LE(16), 16);
  return new Uint8Array(Buffer.concat([one.subarray(0, end.readUInt32LE(16)), directory, close]));
}

test('a file counts for the bytes it holds, also when the zip says it is smaller or shares them', () => {
  // Sixty entries of 2 MB that say they are 1 byte: 120 MB of notes.
  assert.throws(() => readVault(overlapping('md', new Uint8Array(2 * 1024 * 1024).fill(120), 60), 'Upload'),
    { status: 400, message: 'The notes in this zip are too large together. Split it into several zips.' });
  assert.deepEqual(readVault(overlapping('md', new Uint8Array(MAX_TEXT * 4 + 1).fill(120), 1), 'Upload').tooLarge, ['n0.md']);
  assert.deepEqual(readVault(overlapping('png', new Uint8Array(6 * 1024 * 1024), 1), 'Upload').tooLarge, ['n0.png']);
});

test('names that start with a slash, or folders that only a Mac adds, keep the notes where they are', () => {
  const titles = (zip, name) => readVault(zip, name).notes.map((note) => [...note.path, note.title].join('/')).sort();
  assert.deepEqual(titles(pack({ '/A/n.md': 'x', '/b.md': 'y' }), ''), ['A/n', 'b']);
  assert.deepEqual(titles(pack({ 'x.md/a.md': 'x', 'x.md': 'y' }), 'x.md'), ['x', 'x.md/a']);
  // Finder puts copies of the extended attributes in __MACOSX next to the folder of the vault.
  assert.deepEqual(titles(pack({ 'Vault/a.md': 'x', 'Vault/Moons/b.md': 'y', '__MACOSX/Vault/._a.md': 'z', '.DS_Store': '' }), 'Vault'), ['Moons/b', 'a']);
});

test('names without the UTF-8 mark are read as UTF-8 when they are', () => {
  const zip = pack({ 'Café.md': 'x' });
  // Clear bit 11, which says that names are UTF-8, as some zip programs leave it out.
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  for (let i = 0; i < zip.length - 4; i += 1) {
    if (view.getUint32(i, true) === 0x04034b50) view.setUint16(i + 6, view.getUint16(i + 6, true) & ~0x800, true);
    if (view.getUint32(i, true) === 0x02014b50) view.setUint16(i + 8, view.getUint16(i + 8, true) & ~0x800, true);
  }
  assert.deepEqual(readVault(zip, 'Upload').notes.map((note) => note.title), ['Café']);
});

test('pictures in a note do not garble it, nor make it longer than a star can be', async (t) => {
  const { base, db, editor, at } = await crewed(t);
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#f80' } }).png().toBuffer();
  const nested = 'before ![a](x.png#![[y.png]]) after';
  const full = `${'x'.repeat(MAX_TEXT - 10)}![[a.png]]`;
  const result = await bring(base, editor, at, pack({ 'Nested.md': nested, 'Full.md': full, 'x.png': png, 'y.png': png, 'a.png': png }));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body.tooLarge, ['Full.md']);
  const body = db.prepare("SELECT body FROM stars WHERE title = 'Nested'").pluck().get();
  assert.match(body, /^before !\[a\]\(pictures\/[0-9a-f]{16}\.png\) after$/);
  assert.equal(db.prepare("SELECT count(*) FROM stars WHERE title = 'Full'").pluck().get(), 0);
});
