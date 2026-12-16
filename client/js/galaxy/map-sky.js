import { h } from '../dom.js';

// The look of the Star Map: the gas of the sectors, the far stars, the band of the Milky Way, the stars of
// the notes and the sun's corona. Pictures are made once and drawn many times. Nothing here knows where a
// star of the map is; map-canvas.js puts everything in its place.

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
export const withAlpha = (hex, alpha) => `${hex}${Math.round(clamp(alpha, 0, 1) * 255).toString(16).padStart(2, '0')}`;
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The same numbers between 0 and 1 for the same seed, every time. */
export function seeded(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A whole number for a text or number, to seed with. */
export function hashOf(value) {
  let hash = 2_166_136_261;
  for (const char of String(value)) hash = Math.imul(hash ^ char.codePointAt(0), 16_777_619);
  return hash >>> 0;
}

/** Smooth noise between 0 and 1 on a plane, different for every seed. */
function noiseOf(seed) {
  const random = seeded(seed);
  const values = Float32Array.from({ length: 256 }, random);
  const order = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const perm = Uint8Array.from({ length: 512 }, (_, i) => order[i & 255]);
  return (x, y) => {
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const [u0, v0] = [x - fx, y - fy];
    const u = u0 * u0 * (3 - 2 * u0);
    const v = v0 * v0 * (3 - 2 * v0);
    const [X, Y] = [fx & 255, fy & 255];
    const a = values[perm[X + perm[Y]]];
    const b = values[perm[X + 1 + perm[Y]]];
    const c = values[perm[X + perm[Y + 1]]];
    const d = values[perm[X + 1 + perm[Y + 1]]];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** Noise in layers, from coarse to fine, which is what makes it look like gas. */
function layered(noise, x, y, octaves) {
  let [sum, amount, total] = [0, 0.5, 0];
  for (let i = 0; i < octaves; i += 1) {
    sum += amount * noise(x, y);
    total += amount;
    [x, y] = [x * 2.03 + 17.1, y * 2.03 + 3.7];
    amount *= 0.5;
  }
  return sum / total;
}

/** The colour of the same lightness, with its hue turned by so many degrees. */
function turnHue([r, g, b], degrees) {
  const [max, min] = [Math.max(r, g, b) / 255, Math.min(r, g, b) / 255];
  const light = (max + min) / 2;
  if (max === min) return [r, g, b];
  const d = max - min;
  const sat = light > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue = max === r / 255 ? (g - b) / 255 / d + (g < b ? 6 : 0) : max === g / 255 ? (b - r) / 255 / d + 2 : (r - g) / 255 / d + 4;
  hue = (hue / 6 + degrees / 360 + 1) % 1;
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const part = (t) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [part(hue + 1 / 3), part(hue), part(hue - 1 / 3)].map((value) => value * 255);
}

const canvasOf = (width, height = width) => h('canvas', { width, height });

/** A square picture, painted with its middle as the origin. */
export function painted(size, paint) {
  const canvas = canvasOf(size);
  const c = canvas.getContext('2d');
  c.translate(size / 2, size / 2);
  paint(c, size / 2);
  return canvas;
}

/* Gas */

/** Pixels across the gas of one sector. It is soft, so it may be scaled up a lot. */
export const GAS = 208;
const gasMade = new Map(); // `${seed} ${color}` → canvas, for as long as the app is open
const gasWanted = new Map();
let isMaking = false;
const settled = []; // called once all gas that was asked for is made

/**
 * The gas of a sector: its colour and one close to it, in billows of noise with dark lanes of dust, and
 * brighter where it is thickest. The alpha is how much gas there is; the shape of the sector goes over it.
 */
function makeGas(color, seed) {
  const canvas = canvasOf(GAS);
  const c = canvas.getContext('2d');
  const picture = c.createImageData(GAS, GAS);
  const { data } = picture;
  const [one, two, three, four] = [1, 2, 3, 4].map((k) => noiseOf(seed * 7 + k));
  const base = rgbOf(color);
  const companion = turnHue(base, seed % 2 ? 42 : -42);
  const hot = base.map((value) => value + (255 - value) * 0.7);
  const scale = 5.5 / GAS;
  for (let py = 0; py < GAS; py += 1) {
    for (let px = 0; px < GAS; px += 1) {
      const [x, y] = [px * scale, py * scale];
      // Noise bent by noise bent by noise: folds and streamers instead of round blobs.
      const qx = layered(one, x, y, 3);
      const qy = layered(two, x + 5.2, y + 1.3, 3);
      const r = layered(three, x + 3.4 * qx + 1.7, y + 3.4 * qy + 9.2, 4);
      const folds = layered(one, x + 3.8 * r + 8.3, y + 3.8 * qx + 2.8, 4);
      const lanes = layered(four, x * 1.9 + 2.6 * qx, y * 1.9 + 2.6 * r, 3);
      let glow = clamp((folds - 0.3) * 2.2, 0, 1);
      glow = glow * glow * (3 - 2 * glow);
      const dust = clamp((lanes - 0.52) * 5, 0, 1);
      const amount = (0.2 + 0.95 * glow) * (1 - 0.82 * dust);
      const tint = clamp(r * 1.7 - 0.4, 0, 1) * 0.6;
      const heat = clamp((glow - 0.68) * 2.6, 0, 1) * (1 - dust);
      const i = (py * GAS + px) * 4;
      for (let k = 0; k < 3; k += 1) {
        const hue = base[k] + (companion[k] - base[k]) * tint;
        data[i + k] = hue + (hot[k] - hue) * heat;
      }
      data[i + 3] = 255 * clamp(amount, 0, 1);
    }
  }
  c.putImageData(picture, 0, 0);
  return canvas;
}

const idle = (next) => (window.requestIdleCallback ? requestIdleCallback(next, { timeout: 120 }) : setTimeout(next, 16));

/** Makes the gas that was asked for, one sector at a time while the browser has nothing else to do. */
function makeNext() {
  const next = gasWanted.entries().next().value;
  if (!next) {
    isMaking = false;
    settled.splice(0).forEach((done) => done());
    return;
  }
  const [name, { color, seed, done }] = next;
  gasWanted.delete(name);
  gasMade.set(name, makeGas(color, seed));
  // The oldest go first. Eighty sectors are more than a screen shows.
  if (gasMade.size > 80) gasMade.delete(gasMade.keys().next().value);
  done.forEach((call) => call());
  idle(makeNext);
}

/** The gas of this sector and colour, or null while it is being made. `done` is called once it is there. */
export function gasFor(key, color, done) {
  const seed = hashOf(key);
  const name = `${seed} ${color}`;
  if (gasMade.has(name)) return gasMade.get(name);
  if (!gasWanted.has(name)) gasWanted.set(name, { color, seed, done: new Set() });
  gasWanted.get(name).done.add(done);
  if (!isMaking) {
    isMaking = true;
    idle(makeNext);
  }
  return null;
}

/** Waits until all the gas that was asked for is made, such as for a picture of the map. */
export const gasSettled = () => (isMaking ? new Promise((done) => settled.push(done)) : Promise.resolve());

/* Stars of the notes */

/**
 * A star of this colour: a white-hot core, a halo of its colour and four diffraction spikes, long for a star
 * with many links and short for the others. The star itself is an eighth of the picture.
 */
export function starSprite(color, isBright) {
  return painted(128, (c, half) => {
    c.globalCompositeOperation = 'lighter';
    const wide = c.createRadialGradient(0, 0, 0, 0, 0, half);
    wide.addColorStop(0, withAlpha(color, 0.6));
    wide.addColorStop(0.1, withAlpha(color, 0.32));
    wide.addColorStop(0.3, withAlpha(color, 0.09));
    wide.addColorStop(0.6, withAlpha(color, 0.025));
    wide.addColorStop(1, withAlpha(color, 0));
    c.fillStyle = wide;
    c.fillRect(-half, -half, half * 2, half * 2);

    const spike = (length, width, alpha, turn) => {
      const along = c.createLinearGradient(0, 0, length, 0);
      along.addColorStop(0, `rgb(255 255 255 / ${alpha})`);
      along.addColorStop(0.25, withAlpha(color, alpha * 0.75));
      along.addColorStop(1, withAlpha(color, 0));
      c.save();
      c.rotate(turn);
      c.fillStyle = along;
      c.beginPath();
      c.moveTo(0, -width);
      c.quadraticCurveTo(length * 0.3, -width * 0.25, length, 0);
      c.quadraticCurveTo(length * 0.3, width * 0.25, 0, width);
      c.fill();
      c.restore();
    };
    for (let i = 0; i < 4; i += 1) {
      spike(half * (isBright ? 0.98 : 0.42), half * (isBright ? 0.045 : 0.035), isBright ? 0.9 : 0.55, (i * Math.PI) / 2);
      if (isBright) spike(half * 0.36, half * 0.03, 0.35, (i * Math.PI) / 2 + Math.PI / 4);
    }

    const core = c.createRadialGradient(0, 0, 0, 0, 0, half / 8);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.5, `rgb(${rgbOf(color).map((value) => Math.round(value + (255 - value) * 0.55)).join(' ')})`);
    core.addColorStop(1, withAlpha(color, 1));
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = core;
    c.beginPath();
    c.arc(0, 0, half / 8, 0, 7);
    c.fill();
  });
}

/** A soft white spot that the shapes of sectors are made of. */
export const maskSprite = () => painted(96, (c, half) => {
  const spot = c.createRadialGradient(0, 0, 0, 0, 0, half);
  spot.addColorStop(0, 'rgb(255 255 255 / 0.42)');
  spot.addColorStop(0.45, 'rgb(255 255 255 / 0.2)');
  spot.addColorStop(1, 'rgb(255 255 255 / 0)');
  c.fillStyle = spot;
  c.fillRect(-half, -half, half * 2, half * 2);
});

/** A small glint of light, for far stars that twinkle and for light running along a link. */
export const glintSprite = (color) => painted(32, (c, half) => {
  const glow = c.createRadialGradient(0, 0, 0, 0, 0, half);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(0.18, withAlpha(color, 0.9));
  glow.addColorStop(0.45, withAlpha(color, 0.22));
  glow.addColorStop(1, withAlpha(color, 0));
  c.fillStyle = glow;
  c.fillRect(-half, -half, half * 2, half * 2);
});

/* The far sky. Made up, because this sky is the user's own. */

const TILE = 512;
const TEMPERATURES = ['#cdd8f6', '#ffffff', '#dfe6ff', '#ffe9c9', '#b9c9ff', '#ffd9b8'];

/** A square of far stars that repeats without a seam. */
function starTile(count, { least, most, dim, bright }, seed) {
  const canvas = canvasOf(TILE);
  const c = canvas.getContext('2d');
  const random = seeded(seed);
  for (let i = 0; i < count; i += 1) {
    const [x, y] = [random() * TILE, random() * TILE];
    const size = least + (most - least) * random() ** 3;
    c.globalAlpha = dim + (bright - dim) * random() ** 2;
    c.fillStyle = TEMPERATURES[Math.floor(random() ** 2 * TEMPERATURES.length)];
    // Also on the other side of an edge it touches, so that the tile repeats without a seam.
    for (const [dx, dy] of [[0, 0], [-TILE, 0], [TILE, 0], [0, -TILE], [0, TILE]]) {
      c.beginPath();
      c.arc(x + dx, y + dy, size, 0, 7);
      c.fill();
    }
  }
  return canvas;
}

let farSky = null;
/** Three layers of far stars, from small and many to large and few, each moving along a little more. */
export function farLayers() {
  farSky ??= [
    { tile: starTile(900, { least: 0.3, most: 0.75, dim: 0.12, bright: 0.42 }, 11), depth: 0.012 },
    { tile: starTile(230, { least: 0.45, most: 1.05, dim: 0.22, bright: 0.62 }, 23), depth: 0.035 },
    { tile: starTile(40, { least: 0.7, most: 1.35, dim: 0.35, bright: 0.8 }, 37), depth: 0.07 },
  ];
  return farSky;
}

/** Brighter far stars that twinkle. Places are shares of the window, so that they spread over any size. */
export const twinklers = Array.from({ length: 46 }, (_, i) => {
  const random = seeded(4049 + i * 13);
  return {
    x: random(), y: random(), size: 3 + random() ** 2 * 5, alpha: 0.35 + random() * 0.45, depth: 0.05 + random() * 0.08,
    // Radians a second: from about two to seven seconds for one flicker.
    speed: 0.9 + random() * 1.6, phase: random() * 6.283, color: TEMPERATURES[Math.floor(random() * TEMPERATURES.length)],
  };
});

let band = null;
/**
 * The band of the Milky Way across the sky: faint billows of blue and violet, warmer towards one end, with
 * dark lanes of dust down the middle. Made once, small, and drawn as large as the window.
 */
export function milkyWay() {
  if (band) return band;
  const [width, height] = [384, 240];
  band = canvasOf(width, height);
  const c = band.getContext('2d');
  const picture = c.createImageData(width, height);
  const { data } = picture;
  const [one, two, three] = [71, 72, 73].map(noiseOf);
  const [cos, sin] = [Math.cos(-0.42), Math.sin(-0.42)];
  const [cool, warm] = [[74, 92, 186], [178, 160, 218]];
  for (let py = 0; py < height; py += 1) {
    for (let px = 0; px < width; px += 1) {
      const [x, y] = [((px / width) * 2 - 1) * (width / height), (py / height) * 2 - 1];
      const along = x * cos + y * sin;
      const across = -x * sin + y * cos;
      const bend = (layered(one, along * 1.4 + 3, across * 1.4 + 1, 3) - 0.5) * 0.45;
      const inBand = Math.exp(-(((across + bend) / 0.34) ** 2));
      if (inBand < 0.01) continue;
      const billows = layered(two, along * 2.6 + 2, across * 5.5 + 1, 5);
      const lanes = layered(three, along * 4.2, across * 10 + bend * 3, 4);
      const dust = clamp((lanes - 0.5) * 4, 0, 1) * Math.exp(-(((across + bend * 0.7) / 0.13) ** 2));
      const core = Math.exp(-(((along - 0.55) / 1.1) ** 2));
      const amount = inBand * (0.25 + 0.95 * billows ** 1.6) * (1 - 0.88 * dust) * (0.55 + 0.45 * core);
      const warmth = clamp(core * inBand * billows * 1.4, 0, 1);
      const i = (py * width + px) * 4;
      for (let k = 0; k < 3; k += 1) data[i + k] = cool[k] + (warm[k] - cool[k]) * warmth;
      data[i + 3] = 255 * clamp(amount, 0, 1);
    }
  }
  c.putImageData(picture, 0, 0);
  return band;
}

/* The sun */

/** The sun's radius in a picture of its streamers, which reach out to the picture's edge. */
const CORONA = 512;
const CORONA_SUN = CORONA / 2 / 3.4;
let streamerLayers = null;

/** Soft streamers of gas around the sun, blurred once, in two layers that turn against each other. */
function makeStreamers(seed, count) {
  const sharp = canvasOf(CORONA);
  const c = sharp.getContext('2d');
  c.translate(CORONA / 2, CORONA / 2);
  c.globalCompositeOperation = 'lighter';
  const random = seeded(seed);
  for (let i = 0; i < count; i += 1) {
    const angle = random() * Math.PI * 2;
    const reach = CORONA_SUN * (1.35 + random() ** 1.6 * 2);
    const width = 0.05 + random() * 0.1;
    const streamer = c.createRadialGradient(0, 0, CORONA_SUN * 0.8, 0, 0, reach);
    streamer.addColorStop(0, `rgb(255 228 176 / ${0.45 + random() * 0.4})`);
    streamer.addColorStop(0.3, 'rgb(255 192 90 / 0.22)');
    streamer.addColorStop(1, 'rgb(255 170 60 / 0)');
    c.fillStyle = streamer;
    const bend = (random() - 0.5) * 0.25;
    c.beginPath();
    c.moveTo(Math.cos(angle - width) * CORONA_SUN * 0.9, Math.sin(angle - width) * CORONA_SUN * 0.9);
    c.quadraticCurveTo(Math.cos(angle + bend) * reach * 0.6, Math.sin(angle + bend) * reach * 0.6, Math.cos(angle + bend * 1.6) * reach, Math.sin(angle + bend * 1.6) * reach);
    c.quadraticCurveTo(Math.cos(angle + bend) * reach * 0.6, Math.sin(angle + bend) * reach * 0.6, Math.cos(angle + width) * CORONA_SUN * 0.9, Math.sin(angle + width) * CORONA_SUN * 0.9);
    c.fill();
  }
  const soft = canvasOf(CORONA);
  const s = soft.getContext('2d');
  s.filter = 'blur(4px)';
  s.drawImage(sharp, 0, 0);
  return soft;
}

/**
 * The corona around the sun: a wide warm halo that breathes, and two layers of streamers that slowly turn
 * against each other. `time` is in seconds and stands still with the rest of the map.
 */
export function drawCorona(c, x, y, radius, time) {
  streamerLayers ??= [makeStreamers(5, 34), makeStreamers(17, 22)];
  c.save();
  c.globalCompositeOperation = 'lighter';
  const breath = 0.9 + 0.1 * Math.sin(time * 0.7);
  const halo = c.createRadialGradient(x, y, radius * 0.6, x, y, radius * 8);
  halo.addColorStop(0, `rgb(255 214 133 / ${0.62 * breath})`);
  halo.addColorStop(0.1, `rgb(255 190 61 / ${0.3 * breath})`);
  halo.addColorStop(0.3, `rgb(255 150 40 / ${0.085 * breath})`);
  halo.addColorStop(0.6, `rgb(255 140 30 / ${0.022 * breath})`);
  halo.addColorStop(1, 'rgb(255 140 30 / 0)');
  c.fillStyle = halo;
  c.fillRect(x - radius * 8, y - radius * 8, radius * 16, radius * 16);
  const half = (radius / CORONA_SUN) * (CORONA / 2);
  for (const [i, layer] of streamerLayers.entries()) {
    c.save();
    c.translate(x, y);
    c.rotate(time * (i ? -0.013 : 0.021));
    // The streamers reach further and draw back, each layer at its own pace.
    const swell = 1 + 0.06 * Math.sin(time * (i ? 0.43 : 0.31) + i * 2);
    c.globalAlpha = i ? 0.75 + 0.25 * Math.sin(time * 0.5 + 1) : 1;
    c.drawImage(layer, -half * swell, -half * swell, half * 2 * swell, half * 2 * swell);
    c.restore();
  }
  c.restore();
}

/** Darker towards the sun's edge, as a ball of gas is, with a thin bright rim. Drawn over the photograph. */
export function drawLimb(c, x, y, radius) {
  const limb = c.createRadialGradient(x, y, radius * 0.55, x, y, radius);
  limb.addColorStop(0, 'rgb(40 12 0 / 0)');
  limb.addColorStop(0.75, 'rgb(40 12 0 / 0.18)');
  limb.addColorStop(1, 'rgb(40 12 0 / 0.55)');
  c.fillStyle = limb;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/* The warp, when a star is opened */

/** Directions and distances of the streaks of light. */
const streaks = Array.from({ length: 150 }, (_, i) => {
  const random = seeded(9091 + i * 7);
  return { angle: random() * Math.PI * 2, distance: 0.04 + random() ** 0.7 * 0.9, alpha: 0.25 + random() * 0.6 };
});

/** Streaks of light out of one point, longer and brighter as `share` goes from 0 to 1. */
export function drawStreaks(c, x, y, { width, height }, share) {
  c.globalCompositeOperation = 'lighter';
  c.lineCap = 'round';
  const far = Math.hypot(width, height);
  for (const { angle, distance, alpha } of streaks) {
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const from = distance * far * (0.3 + 0.7 * share);
    const to = from * (1.06 + share * 0.95);
    c.strokeStyle = `rgb(215 225 255 / ${(alpha * Math.min(1, share * 1.8)).toFixed(3)})`;
    c.lineWidth = 0.6 + alpha * 1.3;
    c.beginPath();
    c.moveTo(x + dx * from, y + dy * from);
    c.lineTo(x + dx * to, y + dy * to);
    c.stroke();
  }
  c.globalCompositeOperation = 'source-over';
}
