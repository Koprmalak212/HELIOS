import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import sharp from 'sharp';

// The modules of the browser look at these when they start.
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document ??= { documentElement: { dataset: {}, style: {}, classList: { toggle() {}, add() {}, remove() {} } }, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
globalThis.addEventListener ??= () => {};
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { lookUp } = await import('../src/client/js/sky.js');
const { bestPlace, dot, GALAXY, placeAt } = await import('../src/client/js/stars.js');

const data = (name) => fs.readFileSync(new URL(`../src/client/public/data/${name}`, import.meta.url));
const AMSTERDAM = { lat: 52.37, lon: 4.9 };

/** The stars in the file, as [right ascension, declination, magnitude, difference between blue and yellow light]. */
function readStars() {
  const file = data('stars.bin');
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
  const count = buffer.byteLength / 6;
  const places = new Uint16Array(buffer, 0, count * 2);
  const looks = new Uint8Array(buffer, count * 4);
  return Array.from({ length: count }, (_, i) => [(places[i] / 65_536) * 360, (places[count + i] / 65_535) * 180 - 90, looks[i] / 25 - 2, looks[count + i] / 100 - 0.5]);
}
const near = (value, wanted, by) => assert.ok(Math.abs(value - wanted) <= by, `${value} is not within ${by} of ${wanted}`);

test('the star file has the real stars, the brightest first', () => {
  const stars = readStars();
  assert.ok(stars.length > 15_000, `${stars.length} stars`);
  assert.ok(stars.every((star, i) => !i || star[2] >= stars[i - 1][2] - 1e-9));
  const [sirius, canopus] = stars;
  for (const [star, ra, dec, magnitude] of [[sirius, 101.287, -16.716, -1.44], [canopus, 95.988, -52.696, -0.62]]) {
    near(star[0], ra, 0.01);
    near(star[1], dec, 0.01);
    near(star[2], magnitude, 0.03);
  }
  const betelgeuse = stars.find(([ra, dec]) => Math.abs(ra - 88.793) < 0.02 && Math.abs(dec - 7.407) < 0.02);
  assert.ok(betelgeuse[3] > 1.3, 'Betelgeuse is red');
});

test('the clouds of gas and the lines of the constellations are places in the sky', () => {
  const { clouds, lines } = JSON.parse(data('sky.json'));
  assert.ok(clouds.length > 50 && lines.length > 80);
  for (const [ra, dec, size, light, isBlue] of clouds) {
    assert.ok(ra >= 0 && ra < 360 && Math.abs(dec) <= 90 && size > 0 && size < 10 && light > 0 && light <= 1 && (isBlue === 0 || isBlue === 1));
  }
  assert.ok(lines.every((line) => line.length >= 4 && line.length % 2 === 0 && line.every(Number.isFinite)));
});

test('the map of the Milky Way is bright along the middle and dark above and below', async () => {
  const { data: pixels, info } = await sharp(data('milky-way.webp')).raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  assert.equal(width, height * 2);
  const light = (from, to) => {
    let sum = 0;
    for (let y = from; y < to; y += 1) for (let x = 0; x < width; x += 1) sum += pixels[(y * width + x) * channels];
    return sum / ((to - from) * width);
  };
  const [middle, top, bottom] = [light(height * 0.45, height * 0.55), light(0, height * 0.2), light(height * 0.8, height)].map(Math.round);
  assert.ok(middle > 4 * Math.max(top, bottom, 1), `${middle} in the middle, ${top} above and ${bottom} below`);
});

test('the places of the Milky Way and of the stars belong together', () => {
  const longitude = (ra, dec) => ((Math.atan2(dot(placeAt(ra, dec), GALAXY[1]), dot(placeAt(ra, dec), GALAXY[0])) * 180) / Math.PI + 360) % 360;
  near(longitude(310.358, 45.28), 84.28, 0.05); // Deneb
  near(longitude(101.287, -16.716), 227.23, 0.05); // Sirius
});

test('a point on the page and its place in the sky lead to each other, and constellations are not mirrored', () => {
  for (const time of [0, 6, 12, 18].map((hour) => Date.UTC(2026, 11, 16, hour))) {
    for (const place of [AMSTERDAM, { lat: -33.9, lon: 151.2 }, { lat: 0, lon: 0 }]) {
      const view = lookUp(place, time, 1600, 900);
      for (const [x, y] of [[0, 0], [800, 450], [1500, 120], [300, 880]]) {
        const [left, top] = view.spot(...view.from(x, y));
        near(left, x, 0.01);
        near(top, y, 0.01);
      }
      // Whoever looks out has right × up pointing back at them. In a mirror it would point away.
      const [middle, right, up] = [view.from(800, 450), view.from(810, 450), view.from(800, 440)];
      const [a, b] = [right, up].map((other) => other.map((value, k) => value - middle[k]));
      const back = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      assert.ok(dot(back, middle) < 0);
    }
  }
});

test('the window looks at a part of the Milky Way that is above the horizon', () => {
  for (let hour = 0; hour < 24; hour += 3) {
    const zenith = placeAt(hour * 15, AMSTERDAM.lat);
    const best = bestPlace(zenith);
    near(dot(best, GALAXY[2]), 0, 1e-6);
    assert.ok(dot(best, zenith) > 0);
  }
});
