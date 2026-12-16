import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { develop, refreshSunPhoto, takenAt } from '../src/server/sun-photo.js';
import { BUNDLED_SUN_DIR } from '../src/server/config.js';
import { client, startApp } from './helpers.js';

const TAKEN = new Date('2026-12-11T06:00:10Z');

/** A grey disc on black with a caption in the corner, like the published picture. */
const picture = (disc = '#b0a020', extra = '') => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048">
  <rect width="2048" height="2048"/><circle cx="1024" cy="1024" r="820" fill="${disc}"/>${extra}
  <rect x="20" y="1965" width="900" height="40" fill="#fff"/></svg>`)).jpeg().toBuffer();

function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-sun-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const bundled = path.join(root, 'bundled');
  fs.mkdirSync(bundled);
  fs.writeFileSync(path.join(bundled, 'sun.json'), '{ "taken": "2026-12-10T11:56:46.000Z" }');
  return { dir: path.join(root, 'sun'), bundled };
}

const source = (jpeg, asked = []) => async (name) => {
  asked.push(name);
  return name.endsWith('.txt') ? Buffer.from('20261211_060010\n') : jpeg;
};

test('a picture gets a transparent background and loses its caption', async () => {
  const files = await develop(await picture(), TAKEN);
  const { data, info } = await sharp(files['sun.webp']).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [1400, 1400, 4]);
  const alpha = (x, y) => data[(y * 1400 + x) * 4 + 3];
  assert.equal(alpha(700, 700), 255);
  assert.equal(alpha(10, 10), 0);
  assert.equal(alpha(300, 1357), 0, 'where the caption was');
  assert.equal((await sharp(files['sun-small.webp']).metadata()).width, 176);
});

test('a picture without a whole sun is refused', async () => {
  await assert.rejects(develop(await picture('#000'), TAKEN), /not properly in view/);
  await assert.rejects(develop(await picture('#b0a020', '<rect width="1024" height="1024"/>'), TAKEN), /not properly in view/);
  await assert.rejects(develop(await sharp(await picture()).resize(512).toBuffer(), TAKEN), /another size/);
  assert.throws(() => takenAt('<html>'), /time of the picture/);
});

test('a new photograph is fetched once a day', async (t) => {
  const places = folders(t);
  const asked = [];
  const get = source(await picture(), asked);
  assert.equal(await refreshSunPhoto({ ...places, get, now: new Date('2026-12-10T20:00:00Z') }), false, 'the bundled one is from today');
  assert.equal(asked.length, 0);
  assert.equal(await refreshSunPhoto({ ...places, get, now: new Date('2026-12-11T06:30:00Z') }), true);
  assert.deepEqual(fs.readdirSync(places.dir).sort(), ['sun-small.webp', 'sun.json', 'sun.webp']);
  assert.equal(await refreshSunPhoto({ ...places, get, now: new Date('2026-12-11T07:30:00Z') }), false);
  assert.equal(asked.length, 2);
});

test('a failed or bad download leaves the last photograph in place', async (t) => {
  const places = folders(t);
  await refreshSunPhoto({ ...places, get: source(await picture()), now: TAKEN });
  const before = fs.readFileSync(path.join(places.dir, 'sun.webp'));
  const now = new Date('2026-12-12T08:00:00Z');
  const next = (jpeg) => async (name) => (name.endsWith('.txt') ? Buffer.from('20261212_074510') : jpeg);
  await assert.rejects(refreshSunPhoto({ ...places, now, get: async () => { throw new Error('offline'); } }), /offline/);
  await assert.rejects(refreshSunPhoto({ ...places, now, get: next(Buffer.from('not a picture')) }));
  await assert.rejects(refreshSunPhoto({ ...places, now, get: next(await picture('#000')) }));
  assert.deepEqual(fs.readFileSync(path.join(places.dir, 'sun.webp')), before);
  assert.match(fs.readFileSync(path.join(places.dir, 'sun.json'), 'utf8'), /2026-12-11/);
});

test('the bundled photograph is served until there is a newer one', async (t) => {
  const places = folders(t);
  const { base } = await startApp(t, { sunDir: places.dir, dist: path.dirname(BUNDLED_SUN_DIR) });
  const visitor = client(base);
  assert.match((await visitor.get('/img/sun.json')).body.taken, /^2026-12-10/);
  await refreshSunPhoto({ ...places, get: source(await picture()), now: TAKEN });
  assert.match((await visitor.get('/img/sun.json')).body.taken, /^2026-12-11/);
  const photo = await fetch(`${base}/img/sun-small.webp`);
  assert.equal(photo.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), fs.readFileSync(path.join(places.dir, 'sun-small.webp')));
});
