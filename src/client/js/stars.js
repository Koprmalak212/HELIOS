import { h } from './dom.js';
import { gasFor, glintSprite, maskSprite, painted, seeded, starSprite } from './galaxy/map-sky.js';
import { themeColors } from './theme.js';

// The real stars, the clouds of gas between them and the Milky Way, from NASA's catalogues (scripts/make-sky.js), and how
// they are drawn: with the light of the Star Map, so that both skies are one world. A place in the sky is a vector of
// length 1, with x towards right ascension 0, y towards 90 degrees and z towards the celestial north pole. Whoever draws
// has a view, which knows where on the page a place is and the other way around:
//
//   { width, height, degree, spot(x, y, z), from(x, y), key }
//
// `degree` is how many pixels a degree is. `spot` and `from` give null for what is not in the view. Views with the same
// `key` are the same, and without one a view is only used once.

const RAD = Math.PI / 180;
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => a.map((value) => value / Math.hypot(...a));
/** The sum of vectors, each times a number: mix([a, 2], [b, 3]). */
export const mix = (...parts) => [0, 1, 2].map((k) => parts.reduce((sum, [vector, share]) => sum + vector[k] * share, 0));
/** The place of a right ascension and declination in degrees. */
export const placeAt = (ra, dec) => [Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)];

/** Towards the centre of the Milky Way, along it, and away from it. */
export const GALAXY = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.4448296300, 0.7469822445],
  [-0.8676661490, -0.1980763734, 0.4559837762],
];

/* The files */

let stars = null; // { places: x, y and z of each, magnitudes, colors }, the brightest first
let clouds = [];
let lines = [];
let milky = null; // { wide, high, light, warmth }

/** The colours of a star from blue to red, for the difference between its brightness in blue and in yellow light. */
const COLORS = [[-0.3, 160, 188, 255], [0, 196, 213, 255], [0.35, 240, 243, 255], [0.65, 255, 241, 216], [1, 255, 214, 160], [1.45, 255, 180, 120], [2, 255, 146, 96]];
const SHADES = 24;
const shades = Array.from({ length: SHADES }, (_, i) => {
  const value = -0.3 + (i / (SHADES - 1)) * 2.3;
  const at = Math.max(1, COLORS.findIndex(([end]) => end >= value - 1e-9));
  const [from, to] = [COLORS[at - 1], COLORS[at]];
  const share = (value - from[0]) / (to[0] - from[0]);
  return `#${[1, 2, 3].map((k) => Math.round(from[k] + (to[k] - from[k]) * share).toString(16).padStart(2, '0')).join('')}`;
});

function readStars(buffer) {
  const count = buffer.byteLength / 6;
  const places = new Uint16Array(buffer, 0, count * 2);
  const looks = new Uint8Array(buffer, count * 4);
  stars = { places: new Float32Array(count * 3), magnitudes: new Float32Array(count), colors: new Uint8Array(count) };
  for (let i = 0; i < count; i += 1) {
    stars.places.set(placeAt((places[i] / 65_536) * 360, (places[count + i] / 65_535) * 180 - 90), i * 3);
    stars.magnitudes[i] = looks[i] / 25 - 2;
    stars.colors[i] = clamp(Math.round(((looks[count + i] / 100 - 0.5 + 0.3) / 2.3) * (SHADES - 1)), 0, SHADES - 1);
  }
}

async function readMilkyWay(blob) {
  const picture = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const { width: wide, height: high } = picture;
  const c = h('canvas', { width: wide, height: high }).getContext('2d', { willReadFrequently: true });
  c.drawImage(picture, 0, 0);
  const { data } = c.getImageData(0, 0, wide, high);
  milky = { wide, high, light: new Float32Array(wide * high), warmth: new Float32Array(wide * high) };
  for (let i = 0; i < wide * high; i += 1) {
    milky.light[i] = data[i * 4] / 255;
    milky.warmth[i] = data[i * 4 + 1] / 255;
  }
}

const file = async (name, as) => {
  const response = await fetch(`/data/${name}`);
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return response[as]();
};
/** Whether there are stars to draw. */
export const isLoaded = () => Boolean(stars);
/** Settled once what could be loaded is there. Without a file that part of the sky stays empty, and nothing else depends on it. */
export const loaded = Promise.allSettled([
  file('stars.bin', 'arrayBuffer').then(readStars),
  file('sky.json', 'json').then((sky) => { ({ clouds, lines } = sky); }),
  file('milky-way.webp', 'blob').then(readMilkyWay),
]);

/* The Milky Way */

/** How much light there is at a place, and how warm it is, as [light, warmth]. */
function lightAt(place) {
  const { wide, high, light, warmth } = milky;
  const longitude = Math.atan2(dot(place, GALAXY[1]), dot(place, GALAXY[0])) / RAD;
  const latitude = Math.asin(clamp(dot(place, GALAXY[2]), -1, 1)) / RAD;
  const x = ((180 - longitude) / 360) * wide - 0.5;
  const y = clamp(((90 - latitude) / 180) * high - 0.5, 0, high - 1.001);
  const [left, top] = [Math.floor(x), Math.floor(y)];
  const [right, down] = [x - left, y - top];
  const a = top * wide + ((left + wide) % wide);
  const b = top * wide + ((left + 1 + wide) % wide);
  const at = (map) => (map[a] * (1 - right) + map[b] * right) * (1 - down) + (map[a + wide] * (1 - right) + map[b + wide] * right) * down;
  return [at(light), at(warmth)];
}

/** How bright the Milky Way is around a longitude on it, in degrees: 1 is its brightest part. */
function brightness(longitude) {
  let sum = 0;
  for (let along = -24; along <= 24; along += 6) {
    for (let across = -9; across <= 9; across += 3) {
      const [l, b] = [(longitude + along) * RAD, across * RAD];
      sum += lightAt(mix([GALAXY[0], Math.cos(b) * Math.cos(l)], [GALAXY[1], Math.cos(b) * Math.sin(l)], [GALAXY[2], Math.sin(b)]))[0];
    }
  }
  return sum / 63;
}
let bright = null;

/** The place on the Milky Way where it is at its best now: high above the horizon, and bright. */
export function bestPlace(zenith) {
  bright ??= milky && Array.from({ length: 72 }, (_, i) => brightness(i * 5));
  let best = null;
  let most = -Infinity;
  for (let i = 0; i < 72; i += 1) {
    const place = mix([GALAXY[0], Math.cos(i * 5 * RAD)], [GALAXY[1], Math.sin(i * 5 * RAD)]);
    const up = Math.asin(dot(place, zenith)) / RAD;
    const worth = (bright?.[i] ?? 1) * clamp((up + 5) / 60, 0.001, 1) + up / 1000;
    if (worth > most) [best, most] = [place, worth];
  }
  return best;
}

const lattice = Float32Array.from({ length: 4096 }, seeded(2026));
/** Smooth noise between 0 and 1 in space, so that it has no seam anywhere in the sky. */
function noise(x, y, z) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  let u = x - i;
  let v = y - j;
  let w = z - k;
  u *= u * (3 - 2 * u);
  v *= v * (3 - 2 * v);
  w *= w * (3 - 2 * w);
  const one = i * 73 + j * 1259 + k * 2711;
  const two = one + 2711;
  const a = lattice[one & 4095] * (1 - u) + lattice[(one + 73) & 4095] * u;
  const b = lattice[(one + 1259) & 4095] * (1 - u) + lattice[(one + 1332) & 4095] * u;
  const c = lattice[two & 4095] * (1 - u) + lattice[(two + 73) & 4095] * u;
  const d = lattice[(two + 1259) & 4095] * (1 - u) + lattice[(two + 1332) & 4095] * u;
  return (a * (1 - v) + b * v) * (1 - w) + (c * (1 - v) + d * v) * w;
}
/** Noise from coarse to fine, which is what makes it look like gas. */
const coarse = (x, y, z) => (noise(x, y, z) * 2 + noise(x * 2.1 + 7, y * 2.1, z * 2.1)) / 3;
const fine = (x, y, z) => (noise(x, y, z) * 8 + noise(x * 2.1 + 7, y * 2.1, z * 2.1) * 4 + noise(x * 4.3, y * 4.3 + 19, z * 4.3) * 2 + noise(x * 8.7, y * 8.7, z * 8.7 + 5)) / 15;

/** How many pixels of the page one pixel of the Milky Way is. It is soft, so few of them are enough, also on a large screen. */
const grainOf = ({ width, height }) => Math.max(3, Math.sqrt((width * height) / 170_000));
/**
 * The light of the Milky Way. Where it is and how bright comes from the number of stars that NASA counted there. Finer
 * than half a degree there is nothing to count, so there it is folded like the gas on the Star Map.
 */
function makeMilkyWay(view) {
  const grain = grainOf(view);
  const [width, height] = [Math.ceil(view.width / grain) + 1, Math.ceil(view.height / grain) + 1];
  const canvas = h('canvas', { width, height });
  const c = canvas.getContext('2d');
  const picture = c.createImageData(width, height);
  const { data } = picture;
  const [cool, pale, warm] = [[58, 80, 210], [196, 184, 244], [255, 200, 150]];
  for (let py = 0; py < height; py += 1) {
    for (let px = 0; px < width; px += 1) {
      const place = view.from((px + 0.5) * grain, (py + 0.5) * grain);
      if (!place) continue;
      const [light, warmth] = lightAt(place);
      if (light < 0.02) continue;
      const bent = coarse(place[0] * 22 + 40, place[1] * 22, place[2] * 22) * 1.6;
      const folds = fine(place[0] * 33 + bent, place[1] * 33 + bent, place[2] * 33 + 60);
      const amount = (light * 1.25) ** 1.9 * clamp(1 + (folds - 0.5) * 1.8, 0.3, 1.7);
      const heat = clamp((warmth - 0.28) * 2, 0, 1) * clamp(light * 1.8, 0, 1);
      const white = clamp(amount * 1.1, 0, 1);
      const i = (py * width + px) * 4;
      for (let k = 0; k < 3; k += 1) {
        const hue = cool[k] + (pale[k] - cool[k]) * white;
        data[i + k] = hue + (warm[k] - hue) * heat * 0.65;
      }
      data[i + 3] = 255 * clamp(amount * 0.6, 0, 0.7);
    }
  }
  c.putImageData(picture, 0, 0);
  return canvas;
}

let kept = {};
/** Draws the Milky Way. It is made once for a view, because that takes a tenth of a second. */
function drawMilkyWay(c, view) {
  if (!view.key || kept.key !== view.key) kept = { key: view.key, picture: makeMilkyWay(view) };
  const { picture } = kept;
  const grain = grainOf(view);
  c.imageSmoothingQuality = 'high';
  c.drawImage(picture, 0, 0, picture.width * grain, picture.height * grain);
}

/* Drawing */

const sprites = new Map();
const sprite = (kind, color) => {
  const key = kind + color;
  if (!sprites.has(key)) {
    sprites.set(key, kind === 'mask' ? painted(96, (c, middle) => {
      // Twice, because one is thin.
      for (let i = 0; i < 2; i += 1) c.drawImage(maskSprite(), -middle, -middle);
    }) : kind === 'glint' ? glintSprite(color) : starSprite(color, kind === 'great'));
  }
  return sprites.get(key);
};

/** Gas in a few shapes is enough: each cloud has one of them, turned another way. */
const GASES = [['#f0668c', 5], ['#7fa8ff', 2]].map(([color, shapes]) => Array.from({ length: shapes }, (_, i) => [`sky ${i}`, color]));
const shaped = new Map(); // number of the cloud → its picture
/** A soft round piece of gas. */
function shapeOf(i, gas) {
  if (!shaped.has(i)) {
    shaped.set(i, painted(128, (c, middle) => {
      c.rotate(i * 2.4);
      c.drawImage(gas, -middle * 2, -middle * 2, middle * 4, middle * 4);
      c.globalCompositeOperation = 'destination-in';
      c.drawImage(sprite('mask', ''), -middle, -middle, middle * 2, middle * 2);
    }));
  }
  return shaped.get(i);
}

let gases = null;
function drawClouds(c, view, changed) {
  // All at once, so that the sky is not drawn anew for each of them.
  let missing = 0;
  const made = () => {
    missing -= 1;
    if (!missing) changed();
  };
  gases ??= GASES.map((shapes) => shapes.map(([key, color]) => {
    const gas = gasFor(key, color, made);
    if (!gas) missing += 1;
    return gas;
  }));
  if (missing) {
    gases = null;
    return;
  }
  for (const [i, [ra, dec, size, light, isBlue]] of clouds.entries()) {
    const at = view.spot(...placeAt(ra, dec));
    // A soft edge reaches further than the size in the catalogue.
    const half = Math.max(7, (size * view.degree) / 2) * 2;
    if (!at || at[0] < -half || at[0] > view.width + half || at[1] < -half || at[1] > view.height + half) continue;
    c.globalAlpha = light;
    c.drawImage(shapeOf(i, gases[isBlue][i % gases[isBlue].length]), at[0] - half, at[1] - half, half * 2, half * 2);
  }
  c.globalAlpha = 1;
}

/**
 * Stars too faint to know one by one. There are more of them where NASA counted more, so the Milky Way is made of stars
 * here too. Places in the sky are tried in the same order every time.
 */
function drawDust(c, view) {
  const random = seeded(77);
  const count = Math.min(20_000, Math.round((view.width * view.height) / 110));
  for (let i = 0; i < count; i += 1) {
    const [x, y, chance, light, color] = [random() * view.width, random() * view.height, random(), random(), random()];
    const place = view.from(x, y);
    if (!place || chance > 0.1 + lightAt(place)[0] ** 1.5) continue;
    c.globalAlpha = 0.12 + 0.42 * light ** 2;
    c.fillStyle = shades[Math.floor((0.1 + color ** 2 * 0.6) * SHADES)];
    const size = 0.8 + 0.5 * light;
    c.fillRect(x, y, size, size);
  }
  c.globalAlpha = 1;
}

/** The lines of the constellations, which stop just before a star. */
function drawLines(c, view) {
  c.strokeStyle = `rgb(${themeColors()['sky-light']} / 0.2)`;
  c.lineWidth = 1;
  c.beginPath();
  for (const line of lines) {
    let from = null;
    for (let i = 0; i < line.length; i += 2) {
      const to = view.spot(...placeAt(line[i], line[i + 1]));
      const gap = from && to && 7 / Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (gap && gap < 0.35) {
        c.moveTo(from[0] + (to[0] - from[0]) * gap, from[1] + (to[1] - from[1]) * gap);
        c.lineTo(to[0] - (to[0] - from[0]) * gap, to[1] - (to[1] - from[1]) * gap);
      }
      from = to;
    }
  }
  c.stroke();
}

/** Brighter than this, a star has a halo and twinkles. */
const GLOWS = 4.4;
/** And brighter than this, rays too. */
const GREAT = 2.1;

/** Draws the stars that do not twinkle, and gives the others. */
function drawStars(c, view) {
  const twinkling = [];
  for (let i = 0; i < stars.magnitudes.length; i += 1) {
    const at = view.spot(stars.places[i * 3], stars.places[i * 3 + 1], stars.places[i * 3 + 2]);
    if (!at || at[0] < -40 || at[0] > view.width + 40 || at[1] < -40 || at[1] > view.height + 40) continue;
    const magnitude = stars.magnitudes[i];
    const color = shades[stars.colors[i]];
    if (magnitude < GLOWS) {
      const kind = magnitude < GREAT ? 'great' : 'glint';
      twinkling.push({
        x: at[0],
        y: at[1],
        picture: sprite(kind, color),
        half: kind === 'great' ? 15 + 8 * (GREAT - magnitude) : 3.2 + 1.9 * (GLOWS - magnitude),
        light: Math.min(1, 1.02 - 0.1 * Math.max(0, magnitude - GREAT)),
        clear: 1,
        flicker: kind === 'great' ? 0.06 : 0.13,
        // Radians a second: from about two to seven seconds for one flicker.
        speed: 0.9 + ((i * 0.618) % 1) * 1.6,
        phase: i * 2.4,
      });
      continue;
    }
    c.globalAlpha = clamp(0.82 - 0.2 * (magnitude - GLOWS), 0.2, 1);
    c.fillStyle = color;
    c.beginPath();
    c.arc(at[0], at[1], Math.max(0.42, 1.15 - 0.25 * (magnitude - GLOWS)), 0, 7);
    c.fill();
  }
  c.globalAlpha = 1;
  return twinkling;
}

const layer = ({ width, height }, ratio) => {
  const canvas = h('canvas', { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) });
  const c = canvas.getContext('2d');
  c.scale(ratio, ratio);
  return [canvas, c];
};

/**
 * Draws what is in a view, for showSky: the soft light, the points and lines, and the stars that twinkle. `ratio` is how
 * many pixels of the screen go in one of the page, and `changed` is called when there is more to draw.
 */
export function paintSky(view, { ratio = 1, hasLines = false, changed }) {
  // The light is soft, so it is not drawn finer than the page.
  const [light, l] = layer(view, 1);
  l.globalCompositeOperation = 'lighter';
  if (milky) drawMilkyWay(l, view);
  drawClouds(l, view, changed);
  const [points, p] = layer(view, ratio);
  if (milky) drawDust(p, view);
  if (hasLines) drawLines(p, view);
  return { view, light, points, twinkling: stars ? drawStars(p, view) : [] };
}

/** How much of a pixel is seen, as a picture of one colour. It changes slowly, so it is asked once for every few pixels. */
const VEIL = 10;
function veilOf({ width, height }, visible) {
  const veil = h('canvas', { width: Math.ceil(width / VEIL) + 1, height: Math.ceil(height / VEIL) + 1 });
  const v = veil.getContext('2d');
  const picture = v.createImageData(veil.width, veil.height);
  for (let i = 0; i < veil.width * veil.height; i += 1) {
    picture.data[i * 4 + 3] = 255 * clamp(visible(((i % veil.width) + 0.5) * VEIL, (Math.floor(i / veil.width) + 0.5) * VEIL), 0, 1);
  }
  v.putImageData(picture, 0, 0);
  return veil;
}
function cover(c, view, visible) {
  const veil = veilOf(view, visible);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(veil, 0, 0, veil.width * VEIL, veil.height * VEIL);
  c.globalCompositeOperation = 'source-over';
}

/**
 * Puts a sky from paintSky on an empty canvas, without the stars that twinkle. `clear(x, y)` is how visible a star or a
 * line may be at a point, from 0 to 1, and `dim` the same for the soft light. This is fast enough to do while scrolling.
 */
export function showSky(c, { view, light, points, twinkling }, { clear, dim }) {
  const { width, height } = view;
  c.drawImage(points, 0, 0, width, height);
  cover(c, view, clear);
  const [dimmed, d] = layer(view, 1);
  d.drawImage(light, 0, 0);
  cover(d, view, dim);
  c.globalCompositeOperation = 'destination-over';
  c.drawImage(dimmed, 0, 0, width, height);
  c.globalCompositeOperation = 'source-over';
  for (const star of twinkling) star.clear = clamp(clear(star.x, star.y), 0, 1);
}

/** Draws the stars that twinkle, `time` in seconds. Without a time they shine as they do on average. */
export function drawTwinkling(c, { twinkling }, time) {
  for (const { x, y, picture, half, light, clear, flicker, speed, phase } of twinkling) {
    c.globalAlpha = light * clear * (1 - flicker + (time === undefined ? 0 : flicker * Math.sin(time * speed + phase)));
    c.drawImage(picture, x - half, y - half, half * 2, half * 2);
  }
  c.globalAlpha = 1;
}
