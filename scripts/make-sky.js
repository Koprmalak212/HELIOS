// Makes the sky behind the pages from NASA's star catalogues. Run `npm run make-sky`. It takes about a minute.
//
// The stars do not change, so this runs once and what it makes is part of HELIOS: nobody's browser and no server asks
// NASA for anything. It asks the archive at NASA's Goddard Space Flight Center (HEASARC), which needs no key:
//
//   hipparcos        the stars that can be seen as a point, with their place, brightness and colour
//   tycho2           2.5 million fainter stars, counted for each patch of sky of half a degree: that is the Milky Way
//   hiiregion, lbn   clouds of gas, from the catalogues of Sharpless and Lynds
//   ngc2000          and those of the southern sky, which the other two do not reach
//
// It writes three files in src/client/public/data:
//
//   stars.bin        the stars, brightest first: 16 bits for the right ascension of each, then 16 for each declination,
//                    then 8 for each magnitude and 8 for each colour. src/client/js/stars.js reads it.
//   milky-way.webp   a map of the whole sky with the middle of the Milky Way in the middle: red is how much light there
//                    is, green how warm it is
//   sky.json         `clouds` are the clouds of gas. The lines of the constellations in it are from d3-celestial, and stay.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const NASA = 'https://heasarc.gsfc.nasa.gov/xamin/vo/tap/sync';
const DATA = fileURLToPath(new URL('../src/client/public/data/', import.meta.url));
const FAINTEST = 7.2;
const RAD = Math.PI / 180;

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

/** The rows that a question in ADQL has for an answer, each a list of texts. What NASA does not know is ''. */
async function ask(query) {
  const response = await fetch(NASA, {
    method: 'POST',
    body: new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'text', QUERY: query }),
    signal: AbortSignal.timeout(300_000),
  });
  const text = await response.text();
  const rows = text.split('\n').filter((line) => line.includes('|')).slice(1)
    .map((line) => line.split('|').map((value) => (value.trim() === 'null' ? '' : value.trim())));
  // A question that is wrong has an answer too, and one that is too large stops halfway.
  if (!response.ok || !rows.length || text.includes('OVERFLOW')) throw new Error(`NASA did not answer "${query}": ${response.status} ${text.slice(0, 400)}`);
  return rows;
}

/** How far two places are apart, in degrees. */
function between([ra1, dec1], [ra2, dec2]) {
  const cos = Math.sin(dec1 * RAD) * Math.sin(dec2 * RAD) + Math.cos(dec1 * RAD) * Math.cos(dec2 * RAD) * Math.cos((ra1 - ra2) * RAD);
  return Math.acos(clamp(cos, -1, 1)) / RAD;
}

async function makeStars() {
  const stars = (await ask(`SELECT ra, dec, vmag, bv_color FROM hipparcos WHERE vmag < ${FAINTEST}`))
    // A star without a colour is as white as most of them.
    .map(([ra, dec, magnitude, color]) => [Number(ra), Number(dec), Number(magnitude), color === '' ? 0.4 : Number(color)])
    .sort((a, b) => a[2] - b[2]);
  const places = new Uint16Array(stars.length * 2);
  const looks = new Uint8Array(stars.length * 2);
  stars.forEach(([ra, dec, magnitude, color], i) => {
    places[i] = Math.round((ra / 360) * 65_536) % 65_536;
    places[stars.length + i] = Math.round(((dec + 90) / 180) * 65_535);
    looks[i] = clamp(Math.round((magnitude + 2) * 25), 0, 255);
    looks[stars.length + i] = clamp(Math.round((color + 0.5) * 100), 0, 255);
  });
  fs.writeFileSync(path.join(DATA, 'stars.bin'), Buffer.concat([Buffer.from(places.buffer), Buffer.from(looks.buffer)]));
  console.log(`${stars.length} stars`);
}

/* The Milky Way */

const [WIDE, HIGH] = [720, 360];
const CELL = 360 / WIDE;

/** Both maps, blurred more where there are fewer stars, so that a patch never has its light from a handful of them. */
function blur(count, color) {
  const light = new Float64Array(WIDE * HIGH);
  const warmth = new Float64Array(WIDE * HIGH);
  const area = Float64Array.from({ length: HIGH }, (_, y) => CELL ** 2 * Math.cos(((y + 0.5) * CELL - 90) * RAD));
  const spread = (x, y, sigma) => {
    const high = Math.min(Math.ceil((2.4 * sigma) / CELL), HIGH);
    const wide = Math.min(Math.ceil((2.4 * sigma) / CELL / Math.max(0.05, area[y] / CELL ** 2)), WIDE / 2 - 1);
    let [stars, colors, sky] = [0, 0, 0];
    for (let dy = -high; dy <= high; dy += 1) {
      const row = y + dy;
      if (row < 0 || row >= HIGH) continue;
      for (let dx = -wide; dx <= wide; dx += 1) {
        const at = row * WIDE + ((x + dx + WIDE) % WIDE);
        const weight = Math.exp(-((dy / high) ** 2 + (dx / wide) ** 2) * 2.9);
        stars += weight * count[at];
        colors += weight * color[at];
        sky += weight * area[row];
      }
    }
    return [stars / sky, colors / Math.max(stars, 1e-9)];
  };
  for (let y = 0; y < HIGH; y += 1) {
    for (let x = 0; x < WIDE; x += 1) {
      const i = y * WIDE + x;
      const [around] = spread(x, y, 1.5);
      [light[i]] = spread(x, y, clamp(Math.sqrt(90 / (6.283 * around)), 0.45, 3));
      [, warmth[i]] = spread(x, y, 2);
    }
  }
  return [light, warmth];
}

async function makeMilkyWay() {
  const count = new Float64Array(WIDE * HIGH);
  const color = new Float64Array(WIDE * HIGH);
  // NASA gives no more than 100,000 rows at a time, and there are 259,200 patches.
  for (const [from, to] of [[-90, -25], [-25, 0], [0, 25], [25, 91]]) {
    const rows = await ask(`SELECT floor(lii * 2) AS l, floor(bii * 2) AS b, COUNT(*) AS n, AVG(bt_mag - vt_mag) AS c FROM tycho2 WHERE bii >= ${from} AND bii < ${to} GROUP BY floor(lii * 2), floor(bii * 2)`);
    for (const [l, b, n, c] of rows) {
      // The longitude grows to the left, as in the sky, and 0 is in the middle.
      const i = clamp(Number(b) + HIGH / 2, 0, HIGH - 1) * WIDE + ((WIDE * 1.5 - 1 - Number(l)) % WIDE);
      count[i] += Number(n);
      // Not every star has both magnitudes. Of some patches no star has.
      color[i] += Number(n) * (c === '' ? 0.85 : Number(c));
    }
  }
  console.log(`${count.reduce((sum, n) => sum + n, 0)} stars counted for the Milky Way`);
  const [light, warmth] = blur(count, color);
  const pixels = Buffer.alloc(WIDE * HIGH * 3);
  for (let y = 0; y < HIGH; y += 1) {
    for (let x = 0; x < WIDE; x += 1) {
      const i = y * WIDE + x;
      // From the number of stars in a square degree away from the Milky Way to that in its brightest cloud.
      const at = ((HIGH - 1 - y) * WIDE + x) * 3;
      pixels[at] = 255 * clamp((light[i] - 30) / 330, 0, 1) ** 0.6;
      pixels[at + 1] = 255 * clamp((warmth[i] - 0.55) / 0.75, 0, 1);
    }
  }
  const file = path.join(DATA, 'milky-way.webp');
  await sharp(pixels, { raw: { width: WIDE, height: HIGH, channels: 3 } }).webp({ quality: 88, smartSubsample: true, effort: 6 }).toFile(file);
  console.log(`milky-way.webp ${fs.statSync(file).size} bytes`);
}

/* Clouds of gas */

/** The largest and brightest, as [right ascension, declination, size in degrees, brightness from 0 to 1, whether it is blue]. */
async function makeClouds() {
  const clouds = [];
  const add = (ra, dec, size, light, isBlue) => {
    // The same cloud is often in two catalogues.
    if (clouds.some((one) => between(one, [ra, dec]) < (one[2] + size) / 3)) return;
    clouds.push([Number(ra.toFixed(2)), Number(dec.toFixed(2)), Number(size.toFixed(2)), light, isBlue ? 1 : 0]);
  };
  const sharpless = await ask('SELECT ra, dec, diameter, bright FROM hiiregion WHERE bright >= 2 AND diameter >= 40 ORDER BY bright DESC, diameter DESC');
  for (const [ra, dec, size, light] of sharpless) {
    // Barnard's Loop and other clouds as wide as a constellation are too thin to see.
    if (Number(size) <= 400) add(Number(ra), Number(dec), Number(size) / 60, light === '3' ? 1 : 0.55, false);
  }
  const southern = await ask("SELECT ra, dec, ang_diameter FROM ngc2000 WHERE ang_diameter >= 20 AND dec < -27 AND (source_type = 'Nb' OR source_type = 'C+N') ORDER BY ang_diameter DESC");
  for (const [ra, dec, size] of southern) add(Number(ra), Number(dec), Number(size) / 60, 1, false);
  // Dust that only reflects the stars in it, such as around the Pleiades.
  const blue = await ask('SELECT ra, dec, large_dimension, small_dimension, brightness FROM lbn WHERE color = 1 AND brightness <= 3 AND small_dimension >= 20 ORDER BY brightness, large_dimension DESC');
  for (const [ra, dec, long, short, light] of blue) add(Number(ra), Number(dec), (Number(long) + Number(short)) / 120, light === '3' ? 0.45 : 0.8, true);

  const file = path.join(DATA, 'sky.json');
  const { lines } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ clouds, lines }));
  console.log(`${clouds.length} clouds of gas, of which ${clouds.filter((one) => one[4]).length} are blue`);
}

await makeStars();
await makeClouds();
await makeMilkyWay();
