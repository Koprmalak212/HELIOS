import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { openDb } from '../src/server/db.js';
import { crewed, join, signUp, startApp } from './helpers.js';
import { connect } from './live-client.js';

const still = (width = 300, height = 200, background = '#f80') => sharp({ create: { width, height, channels: 3, background } });
/** A GIF in which a light square walks over a dark picture. */
async function gif({ width = 120, height = 90, frames = 4, delay = [40, 80, 120, 160] } = {}) {
  const raw = Buffer.alloc(width * height * 3 * frames, 20);
  for (let frame = 0; frame < frames; frame += 1) {
    for (let y = 10; y < 30; y += 1) raw.fill(230, ((frame * height + y) * width + frame * 20) * 3, ((frame * height + y) * width + frame * 20 + 20) * 3);
  }
  return sharp(raw, { raw: { width, height: height * frames, channels: 3, pageHeight: height } }).gif({ delay, loop: 0 }).toBuffer();
}

async function give(base, user, bytes, type = 'image/png') {
  const response = await fetch(`${base}/api/account/picture`, { method: 'PUT', headers: { 'Content-Type': type, cookie: user.cookie }, body: bytes });
  return { status: response.status, body: await response.json() };
}
async function look(base, user, address) {
  const response = await fetch(base + address, { headers: { cookie: user.cookie } });
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
}
const filesOf = (picturesDir, id) => {
  const folder = path.join(picturesDir, 'people', String(id));
  return fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [];
};
const idOf = (db, name) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);

test('a person gives themselves a picture, and the people they are with see it', async (t) => {
  const { base, db, owner, editor, outsider, at, picturesDir } = await crewed(t);
  assert.equal((await editor.get('/api/me')).body.user.picture, null);
  const given = await give(base, editor, await still().png().toBuffer());
  assert.equal(given.status, 200);
  const { picture } = given.body.user;
  assert.match(picture, /^\/api\/people\/\d+\/picture\/[0-9a-f]{16}$/);
  assert.equal((await editor.get('/api/me')).body.user.picture, picture);

  const crew = (await owner.get(`${at}/crew`)).body.crew;
  assert.equal(crew.find(({ name }) => name === 'editor').picture, picture);
  assert.equal(crew.find(({ name }) => name === 'owner').picture, null);

  const small = await look(base, owner, `${picture}/small`);
  assert.equal(small.status, 200);
  assert.equal(small.headers.get('content-type'), 'image/webp');
  assert.equal(small.headers.get('x-content-type-options'), 'nosniff');
  assert.match(small.headers.get('content-security-policy'), /sandbox/);
  assert.match(small.headers.get('cache-control'), /^private, max-age=\d+/);
  const { width, height } = await sharp(small.bytes).metadata();
  assert.deepEqual([width, height], [192, 192]);
  const large = await sharp((await look(base, owner, `${picture}/large`)).bytes).metadata();
  assert.deepEqual([large.width, large.height], [300, 200], 'not made larger than it is');

  // Nobody else, and nothing next to it.
  assert.equal((await look(base, outsider, `${picture}/small`)).status, 404);
  assert.equal((await look(base, { cookie: '' }, `${picture}/small`)).status, 401);
  for (const wrong of [`${picture}/huge`, `${picture.slice(0, -16)}ffffffffffffffff/small`, `${picture.slice(0, -16)}..%2F..%2Fhelios.db/small`, '/api/people/999/picture/ffffffffffffffff/small']) {
    assert.equal((await look(base, owner, wrong)).status, 404, wrong);
  }

  // Another one takes its place, and then there are initials again.
  const next = (await give(base, editor, await still(50, 50, '#08f').jpeg().toBuffer(), 'image/jpeg')).body.user.picture;
  assert.notEqual(next, picture);
  assert.equal((await look(base, owner, `${picture}/small`)).status, 404);
  assert.deepEqual(filesOf(picturesDir, idOf(db, 'editor')).length, 2);
  assert.equal((await editor.del('/api/account/picture')).body.user.picture, null);
  assert.deepEqual(filesOf(picturesDir, idOf(db, 'editor')), []);
  assert.equal((await look(base, owner, `${next}/small`)).status, 404);
});

test('people who are only in a cluster together see each other too', async (t) => {
  const { base } = await startApp(t);
  const [ada, sam] = await Promise.all(['ada', 'sam'].map((name) => signUp(base, name)));
  const { picture } = (await give(base, sam, await still().png().toBuffer())).body.user;
  assert.equal((await look(base, ada, `${picture}/small`)).status, 404);
  const cluster = (await ada.post('/api/clusters', { name: 'Both of us' })).body.cluster.id;
  const { invite } = (await ada.post(`/api/clusters/${cluster}/invites`, { email: 'sam@example.com', rank: 'member' })).body;
  await sam.post(`/api/cluster-invites/${invite.token}/accept`);
  const { members } = (await ada.get(`/api/clusters/${cluster}/members`)).body;
  assert.equal(members.find(({ name }) => name === 'sam').picture, picture);
  assert.equal((await look(base, ada, `${picture}/small`)).status, 200);
});

test('a GIF keeps moving at its own pace, and has versions that stand still', async (t) => {
  const { base, owner, editor } = await crewed(t);
  const { picture } = (await give(base, editor, await gif(), 'image/gif')).body.user;
  assert.match(picture, /-moving$/);
  for (const [version, size, pages] of [['small', 192, 4], ['large', 120, 4], ['small-still', 192, 1], ['large-still', 120, 1]]) {
    const { status, bytes } = await look(base, owner, `${picture}/${version}`);
    assert.equal(status, 200, version);
    const meta = await sharp(bytes, { animated: true }).metadata();
    assert.equal(meta.format, 'webp');
    assert.deepEqual([meta.width, meta.pages ?? 1], [size, pages], version);
    if (pages > 1) assert.deepEqual([meta.delay, meta.loop], [[40, 80, 120, 160], 0]);
  }
});

test('a picture is kept in HD at most, the right way up, and without what the camera wrote', async (t) => {
  const { base, editor } = await crewed(t);
  const sizeOf = async (bytes, type) => {
    const { picture } = (await give(base, editor, bytes, type)).body.user;
    const { bytes: kept } = await look(base, editor, `${picture}/large`);
    const { width, height, exif } = await sharp(kept).metadata();
    assert.equal(exif, undefined);
    assert.ok(!kept.includes('Lindenstraat'));
    return [width, height];
  };
  assert.deepEqual(await sizeOf(await still(4000, 3000).png().toBuffer(), 'image/png'), [1440, 1080]);
  assert.deepEqual(await sizeOf(await still(3840, 2160).webp().toBuffer(), 'image/webp'), [1920, 1080]);
  assert.deepEqual(await sizeOf(await still(2160, 3840).png().toBuffer(), 'image/png'), [1080, 1920], 'standing');
  // Lying in the file, with a note that it was taken standing.
  const photo = await still(3840, 2160).jpeg().withExif({ IFD0: { Copyright: 'Taken at home, Lindenstraat 4' } }).withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'Lindenstraat 4' } } }).toBuffer();
  assert.ok((await sharp(photo).metadata()).exif, 'the test photo has metadata');
  assert.deepEqual(await sizeOf(photo, 'image/jpeg'), [1080, 1920]);
});

test('what is not a picture, or too much of one, is not taken', async (t) => {
  const { base, db, editor, at } = await crewed(t);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  for (const [bytes, type, status, words] of [
    [svg, 'image/png', 400, /PNG, JPEG, GIF or WebP/],
    [svg, 'image/svg+xml', 400, /PNG, JPEG, GIF or WebP/],
    [Buffer.from('GIF89a and then nothing'), 'image/gif', 400, /PNG, JPEG, GIF or WebP/],
    [Buffer.alloc(0), 'image/png', 400, /Choose a picture/],
    [Buffer.alloc(25 * 1024 * 1024 + 1, 1), 'image/png', 413, /too large/],
    [await still(15_000, 11_000).png().toBuffer(), 'image/png', 400, /too many pixels/],
  ]) {
    const { status: got, body } = await give(base, editor, bytes, type);
    assert.equal(got, status, `${type} ${bytes.length}`);
    assert.match(body.error, words);
  }
  assert.equal((await editor.get('/api/me')).body.user.picture, null);

  // A token for scripts is for a galaxy, not for the account.
  const galaxyId = Number(at.split('/').at(-1));
  const { secret } = (await editor.post('/api/tokens', { name: 'Script', galaxyId, access: 'write', expiresInDays: 30, password: 'correct horse' })).body;
  const byScript = await fetch(`${base}/api/account/picture`, { method: 'PUT', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'image/png' }, body: await still().png().toBuffer() });
  assert.equal(byScript.status, 403);
  assert.equal(db.prepare('SELECT count(*) FROM users WHERE picture IS NOT NULL').pluck().get(), 0);
});

test('comments and who is online have the picture, and it goes with the account', async (t) => {
  const { base, db, owner, editor, galaxy, at, picturesDir } = await crewed(t);
  const live = await connect(base, owner, galaxy);
  await connect(base, editor, galaxy);
  const { picture } = (await give(base, editor, await still().png().toBuffer())).body.user;
  await live.until(() => live.messages.some(({ type, people }) => type === 'people' && people.some((one) => one.name === 'editor' && one.picture === picture)), 'the picture');

  const star = (await owner.post(`${at}/stars`, { title: 'Star' })).body.id;
  await editor.post(`${at}/stars/${star}/comments`, { body: 'Hello' });
  const author = async () => (await owner.get(`${at}/stars/${star}/comments`)).body.threads[0].author;
  assert.equal((await author()).picture, picture);
  const id = idOf(db, 'editor');
  await owner.del(`${at}/crew/${id}`);
  assert.equal((await author()).picture, null, 'they are nowhere together any more');
  assert.equal((await look(base, owner, `${picture}/small`)).status, 404);

  await join(owner, galaxy, editor, 'editor');
  assert.equal(filesOf(picturesDir, id).length, 2);
  // What a crash left behind goes as well.
  fs.writeFileSync(path.join(picturesDir, 'people', String(id), '0000000000000000-large.webp'), 'left');
  assert.equal((await editor.post('/api/account/delete', { password: 'correct horse' })).status, 204);
  assert.deepEqual(filesOf(picturesDir, id), []);
});

test('an older database gets the column, and nobody has a picture yet', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-older-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'helios.db');
  const before = openDb(file);
  before.exec("INSERT INTO users (email, password_hash, display_name, color, created_at) VALUES ('ada@example.com', 'x', 'Ada', '#fff', '2026-01-01'); ALTER TABLE users DROP COLUMN picture;");
  before.close();
  const db = openDb(file);
  assert.deepEqual(db.prepare('SELECT display_name AS name, picture FROM users').all(), [{ name: 'Ada', picture: null }]);
  db.close();
});
