import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import sharp from 'sharp';
import { render } from '../src/shared/markdown.js';
import { crewed } from './helpers.js';

const png = (background = '#f80', width = 40, height = 30) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
const NAME = /^[0-9a-f]{16}\.(png|jpg|gif|webp)$/;

async function upload({ base, at }, user, bytes, type = 'image/png', name = 'Pasted image.png') {
  const response = await fetch(`${base}${at}/pictures?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': type, cookie: user.cookie }, body: bytes });
  return { status: response.status, body: await response.json() };
}

async function fetchPicture({ base, at }, user, name) {
  const response = await fetch(`${base}${at}/pictures/${name}`, { headers: { cookie: user.cookie } });
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
}

const pack = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([file, body]) => [file, typeof body === 'string' ? strToU8(body) : new Uint8Array(body)])));

async function importZip({ base, at }, user, zip, name = 'Vault') {
  const response = await fetch(`${base}${at}/import?name=${name}`, { method: 'POST', headers: { 'Content-Type': 'application/zip', cookie: user.cookie }, body: zip });
  return { status: response.status, body: await response.json() };
}

test('an editor adds a picture, and the crew sees it with safe headers', async (t) => {
  const crew = await crewed(t);
  const { editor, viewer, outsider } = crew;
  const added = await upload(crew, editor, await png());
  assert.equal(added.status, 201);
  assert.match(added.body.name, NAME);
  assert.equal(added.body.markdown, `![Pasted image](pictures/${added.body.name})`);

  const seen = await fetchPicture(crew, viewer, added.body.name);
  assert.equal(seen.status, 200);
  assert.equal(seen.headers.get('content-type'), 'image/png');
  assert.equal(seen.headers.get('x-content-type-options'), 'nosniff');
  assert.match(seen.headers.get('content-security-policy'), /sandbox/);
  assert.match(seen.headers.get('cache-control'), /private/);
  assert.equal((await sharp(seen.bytes).metadata()).width, 40);

  assert.equal((await fetchPicture(crew, outsider, added.body.name)).status, 404);
  assert.equal((await upload(crew, viewer, await png())).status, 403);
  assert.equal((await fetchPicture(crew, viewer, 'ffffffffffffffff.png')).status, 404);
  assert.equal((await fetchPicture(crew, viewer, '..%2F..%2Fhelios.db')).status, 404);
});

test('a picture is made again without what the camera wrote in it', async (t) => {
  const crew = await crewed(t);
  const photo = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#08f' } })
    .jpeg().withExif({ IFD0: { Copyright: 'Taken at home, Lindenstraat 4', Artist: 'Somebody' } }).toBuffer();
  assert.ok((await sharp(photo).metadata()).exif, 'the test photo has metadata');

  const added = await upload(crew, crew.editor, photo, 'image/jpeg', 'IMG_2041.JPG');
  assert.equal(added.status, 201);
  assert.match(added.body.name, /\.jpg$/);
  const stored = (await fetchPicture(crew, crew.editor, added.body.name)).bytes;
  const meta = await sharp(stored).metadata();
  assert.equal(meta.exif, undefined);
  assert.ok(!stored.includes('Lindenstraat'));
});

test('only real PNG, JPEG, GIF and WebP pictures up to 5 MB are taken', async (t) => {
  const crew = await crewed(t);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const refused = await upload(crew, crew.editor, svg, 'image/png');
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /PNG, JPEG, GIF or WebP/);
  assert.equal((await upload(crew, crew.editor, svg, 'image/svg+xml')).status, 400);
  assert.equal((await upload(crew, crew.editor, Buffer.from('GIF89a and then nothing'), 'image/gif')).status, 400);
  assert.equal((await upload(crew, crew.editor, Buffer.alloc(5 * 1024 * 1024 + 1, 1), 'image/png')).status, 413);
  const huge = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
  const tooLarge = await upload(crew, crew.editor, huge);
  assert.equal(tooLarge.status, 400);
  assert.match(tooLarge.body.error, /pixels/);
});

test('the same picture twice is kept once', async (t) => {
  const crew = await crewed(t);
  const bytes = await png('#0a0');
  const first = await upload(crew, crew.editor, bytes);
  const second = await upload(crew, crew.owner, bytes, 'image/png', 'other.png');
  assert.equal(first.body.name, second.body.name);
  assert.equal(crew.db.prepare('SELECT count(*) FROM pictures').pluck().get(), 1);
});

test('pictures nobody uses any more are removed after a day, also from the disk', async (t) => {
  let clock = new Date('2026-12-01T10:00:00Z');
  const crew = await crewed(t, { now: () => clock });
  const { owner, editor, at, db } = crew;
  const [inText, inWreck, inVersion, unused, fresh] = await Promise.all(['#100', '#200', '#300', '#400', '#500'].map(async (colour) => (await upload(crew, editor, await png(colour))).body.name));
  const ownerId = db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const [kept, wrecked, versioned] = crew.tree.addAll(crew.galaxy, ownerId, [
    { path: [], title: 'Kept', body: `![](pictures/${inText})` },
    { path: [], title: 'Wrecked', body: `![](pictures/${inWreck})` },
    { path: [], title: 'Versioned', body: `![](pictures/${inVersion})` },
  ]);
  assert.ok(kept);
  await owner.post(`${at}/stars/${versioned}/versions`);
  db.prepare('UPDATE stars SET body = ? WHERE id = ?').run('No picture any more', versioned);
  await owner.del(`${at}/stars/${wrecked}`);

  clock = new Date('2026-12-02T09:00:00Z');
  const later = (await upload(crew, editor, await png('#600'))).body.name;
  assert.ok(fresh && later);
  clock = new Date('2026-12-02T11:00:00Z');
  assert.equal(await crew.cleanPictures(), 2, 'unused and fresh are older than a day; later is not');

  const names = db.prepare('SELECT name FROM pictures ORDER BY name').pluck().all();
  assert.deepEqual(names.sort(), [inText, inWreck, inVersion, later].sort());
  assert.equal((await fetchPicture(crew, editor, unused)).status, 404);
  const folder = path.join(crew.picturesDir, String(crew.galaxy));
  assert.deepEqual(fs.readdirSync(folder).sort(), names.sort());
});

test('the cleanup lets other work go on, and a picture found in use is looked for again only a day later', async (t) => {
  let clock = new Date('2026-12-01T10:00:00Z');
  const crew = await crewed(t, { now: () => clock });
  const { editor, db } = crew;
  const name = (await upload(crew, editor, await png('#0f0'))).body.name;
  const ownerId = db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  // Many texts with pictures in them, so that the cleanup has its work in several pieces.
  crew.tree.addAll(crew.galaxy, ownerId, Array.from({ length: 600 }, (_, i) => ({ path: [], title: `Star ${i}`, body: `![](pictures/0123456789abcdef.png) ${i}` })));
  const [holder] = crew.tree.addAll(crew.galaxy, ownerId, [{ path: [], title: 'Holder', body: `![](pictures/${name})` }]);

  clock = new Date('2026-12-02T11:00:00Z');
  const order = [];
  setImmediate(() => order.push('other work'));
  await Promise.resolve(crew.cleanPictures()).then((count) => order.push(`removed ${count}`));
  assert.deepEqual(order, ['other work', 'removed 0']);

  // Not used any more, but it was found in use an hour ago: it stays until a day after that.
  db.prepare('UPDATE stars SET body = ? WHERE id = ?').run('Gone', holder);
  clock = new Date('2026-12-02T12:00:00Z');
  assert.equal(await crew.cleanPictures(), 0);
  clock = new Date('2026-12-03T11:30:00Z');
  assert.equal(await crew.cleanPictures(), 1);
  assert.equal(db.prepare('SELECT count(*) FROM pictures').pluck().get(), 0);
});

test('a deleted galaxy takes its pictures along', async (t) => {
  const crew = await crewed(t);
  await upload(crew, crew.editor, await png());
  const folder = path.join(crew.picturesDir, String(crew.galaxy));
  assert.equal((await crew.owner.del(crew.at)).status, 204);
  // It can still come back for 30 days.
  await crew.cleanPictures();
  assert.equal(fs.readdirSync(folder).length, 1);
  assert.equal((await crew.owner.del(`/api/galaxies/deleted/${crew.galaxy}`)).status, 204);
  await crew.cleanPictures();
  assert.equal(fs.existsSync(folder), false);
});

test('an export holds the pictures, and an Obsidian vault brings its pictures along', async (t) => {
  const crew = await crewed(t);
  const { editor, owner, at, base } = crew;
  const name = (await upload(crew, editor, await png('#123'))).body.name;
  const ownerId = crew.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  crew.tree.addAll(crew.galaxy, ownerId, [{ path: ['Moons'], title: 'Titan', body: `Haze: ![The haze](pictures/${name})` }]);

  const exported = await fetch(`${base}${at}/export`, { headers: { cookie: owner.cookie } });
  const files = unzipSync(new Uint8Array(await exported.arrayBuffer()));
  assert.ok(files[`pictures/${name}`]);
  assert.match(strFromU8(files['Moons/Titan.md']), new RegExp(`pictures/${name}`));

  // The same zip in another galaxy keeps the names: the pictures are the same.
  const other = (await owner.post('/api/galaxies', { name: 'Copy' })).body.galaxy.id;
  const copy = { base, at: `/api/galaxies/${other}` };
  const imported = await importZip(copy, owner, pack(Object.fromEntries(Object.entries(files).map(([file, bytes]) => [file, Buffer.from(bytes)]))));
  assert.equal(imported.status, 200);
  assert.equal(imported.body.pictures, 1);
  assert.equal((await fetchPicture(copy, owner, name)).status, 200);

  // Obsidian writes ![[Pasted image.png]], or a path next to the note.
  const pasted = await png('#456');
  const photo = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#789' } }).jpeg().toBuffer();
  const vault = await importZip(crew, editor, pack({
    'Vault/Journal/Monday.md': 'Look: ![[Pasted image 20261211.png]] and ![a photo](../attachments/IMG 1.jpg) and ![[Missing.png]]',
    'Vault/Pasted image 20261211.png': pasted,
    'Vault/attachments/IMG 1.jpg': photo,
    'Vault/attachments/Unused.png': await png('#abc'),
  }));
  assert.equal(vault.status, 200);
  assert.equal(vault.body.added, 1);
  assert.equal(vault.body.pictures, 2);
  const body = crew.db.prepare("SELECT body FROM stars WHERE title = 'Monday'").pluck().get();
  const [first, second] = [...body.matchAll(/pictures\/([0-9a-f]{16}\.\w+)/g)].map((match) => match[1]);
  assert.match(body, /^Look: !\[Pasted image 20261211\]\(pictures\/[0-9a-f]{16}\.png\) and !\[a photo\]\(pictures\/[0-9a-f]{16}\.jpg\) and !\[\[Missing\.png\]\]$/);
  assert.equal((await fetchPicture(crew, editor, first)).status, 200);
  assert.equal((await fetchPicture(crew, editor, second)).status, 200);
});

test('a picture of the galaxy is shown, and one from another site stays a link', () => {
  const [paragraph] = render('![The rings](pictures/0123456789abcdef.png) ![x](https://example.com/a.png) ![y](pictures/../../a.png)');
  const [picture, , outside, , odd] = paragraph.children;
  assert.deepEqual(picture, { tag: 'picture', attrs: { name: '0123456789abcdef.png', alt: 'The rings' } });
  assert.equal(outside.tag, 'a');
  assert.deepEqual(outside.children, ['Picture: x']);
  assert.equal(odd.tag, 'span');
});

test('pictures are served also when the data folder is inside a folder whose name starts with a dot', async (t) => {
  const dotted = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-'));
  const picturesDir = path.join(dotted, '.helios', 'pictures');
  t.after(() => fs.rmSync(dotted, { recursive: true, force: true }));
  const crew = await crewed(t, { picturesDir });
  const added = await upload(crew, crew.editor, await png());
  assert.equal(added.status, 201);
  assert.equal((await fetchPicture(crew, crew.viewer, added.body.name)).status, 200);
});

test('a picture added again counts as new, so the cleanup does not take it while its text is still on the way', async (t) => {
  let clock = new Date('2026-12-01T10:00:00Z');
  const crew = await crewed(t, { now: () => clock });
  const { editor } = crew;
  const bytes = await png('#123');
  const first = (await upload(crew, editor, bytes)).body.name;
  // Two days later somebody pastes it again. Their star is not saved yet when the hourly cleanup comes.
  clock = new Date('2026-12-03T10:00:00Z');
  assert.equal((await upload(crew, editor, bytes)).body.name, first);
  clock = new Date('2026-12-03T11:00:00Z');
  assert.equal(await crew.cleanPictures(), 0);
  assert.equal((await fetchPicture(crew, editor, first)).status, 200);
});
