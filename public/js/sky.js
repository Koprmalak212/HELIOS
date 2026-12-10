import { drawn, h } from './dom.js';
import { placeOf } from './places.js';

// The real stars over the reader, placed by hour angle (how long ago a star stood at its
// highest) and altitude (degrees above the horizon). The sun is placed in the same way, so it
// keeps its true position among the stars. Angles are in degrees.

const RAD = Math.PI / 180;
const sin = (angle) => Math.sin(angle * RAD);
const cos = (angle) => Math.cos(angle * RAD);
const turn = (angle) => ((angle % 360) + 360) % 360;
const daysSince2000 = (time) => time / 86_400_000 - 10_957.5;
/** The right ascension that is highest in the sky at a moment. */
export const siderealTime = (time, lon) => turn(280.4606 + 360.98564737 * daysSince2000(time) + lon);

const STAR_COLORS = ['#ff9b7a', '#ffc08a', '#ffe6bd', '#fbf8f2', '#c6daff'];
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');

export let catalogue = { stars: [], lines: [], names: [] };
// Without the file the sky stays empty. Nothing else depends on it. The font is for the constellation names.
export const loaded = Promise.all([fetch('/data/sky.json').then((response) => response.json()), document.fonts.load('500 13px Jost')])
  .then(([data]) => { catalogue = data; }).catch(() => {});

/** Right ascension and declination of the sun at noon on a date, to about a hundredth of a degree. */
export function sunAmongStars(date) {
  const days = daysSince2000(Date.parse(`${date}T12:00:00Z`));
  const anomaly = 357.529 + 0.98560028 * days;
  const longitude = 280.459 + 0.98564736 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly);
  return {
    ra: turn(Math.atan2(cos(23.437) * sin(longitude), cos(longitude)) / RAD),
    dec: Math.asin(sin(23.437) * sin(longitude)) / RAD,
  };
}

export const altitude = (lat, dec, hourAngle) => Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(hourAngle)) / RAD;

/** Pixels above the planet's edge for an altitude. Low altitudes get more room, so a winter sun still makes an arc. */
export function lifter(zenith, depth) {
  const bend = 0.012;
  const whole = 1 - Math.exp(-90 * bend);
  const slope = (zenith * bend) / whole;
  return (alt) => (alt >= 0 ? (zenith * (1 - Math.exp(-alt * bend))) / whole : -depth * Math.tanh((-alt * slope) / depth));
}

/** The planet's edge: highest in the middle, lower towards both sides. */
export const edge = (width, horizon, sag) => (x) => horizon + sag * (x / (width / 2) - 1) ** 2;

export const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** The places of the headings, the navigation and other text on the sky, with a margin. */
export const textBoxes = () => [...document.querySelectorAll('.bar > *, main h1, .sky-note, .stepper, .wordmark, .welcome-intro, .portrait figcaption')].map((node) => {
  const { left, right, top, bottom } = node.getBoundingClientRect();
  return { left: left - 10, right: right + 10, top: top - 6, bottom: bottom + 6 };
});

/** Whether a point on the page lies behind text. */
function behindText() {
  const boxes = textBoxes().map(({ left, right, top, bottom }) => ({
    left: left + scrollX, right: right + scrollX, top: top + scrollY, bottom: bottom + scrollY,
  }));
  return (x, y) => boxes.some((box) => x > box.left && x < box.right && y > box.top && y < box.bottom);
}

export const starColor = (color) => STAR_COLORS[color];

/** The outline of a star: larger when it is brighter, and with rays for the few brightest. */
export function starPath(c, x, y, magnitude) {
  const size = Math.max(0.7, 2.9 - 0.47 * magnitude);
  c.arc(x, y, size, 0, 7);
  if (magnitude >= 0.7) return;
  const ray = size * 3.6;
  c.moveTo(x, y - ray);
  for (const [px, py] of [[ray, 0], [0, ray], [-ray, 0], [0, -ray]]) c.quadraticCurveTo(x, y, x + px, y + py);
}

function prepare(canvas, width, height) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const c = canvas.getContext('2d');
  c.scale(ratio, ratio);
  return c;
}

/**
 * left is the hour angle at the left side and scale the pixels per degree. light says which part
 * of the planet's edge is in daylight, as stops along the width. Only with named(x, y) are the
 * constellations drawn and, where it allows, named, clear of the boxes in labels.
 */
function paint(c, { width, height, limb, lift, left, scale, lat, sidereal, light, faintest, named, labels }, turned = sidereal) {
  const quiet = behindText();
  const place = (ra, dec, time = turned) => {
    const hourAngle = time - ra;
    const x = turn(hourAngle - left) * scale;
    return [x, limb(x) - lift(altitude(lat, dec, hourAngle))];
  };
  const along = (shift) => {
    c.beginPath();
    for (let x = 0; x <= width + 8; x += 8) c.lineTo(x, limb(x) + shift);
  };

  c.clearRect(0, 0, width, height);

  c.strokeStyle = 'rgb(140 170 255 / 0.2)';
  c.lineWidth = 1;
  c.beginPath();
  for (const line of named ? catalogue.lines : []) {
    let from;
    for (let i = 0; i < line.length; i += 2) {
      // Towards the poles this projection pulls a figure apart.
      const to = Math.abs(line[i + 1]) < 62 ? place(line[i], line[i + 1]) : null;
      if (from && to && Math.abs(from[0] - to[0]) < 40 * scale && !quiet(...from) && !quiet(...to)) {
        c.moveTo(...from);
        c.lineTo(...to);
      }
      from = to;
    }
  }
  c.stroke();

  for (const [ra, dec, magnitude, color] of catalogue.stars) {
    if (magnitude > faintest) break;
    const [x, y] = place(ra, dec);
    if (x > width || y > limb(x) || quiet(x, y)) continue;
    c.globalAlpha = Math.min(1, 1.2 - 0.14 * magnitude);
    c.fillStyle = STAR_COLORS[color];
    c.beginPath();
    starPath(c, x, y, magnitude);
    c.fill();
  }

  if (named) {
    c.globalAlpha = 1;
    c.fillStyle = '#8c9ccd';
    c.font = '500 13px Jost, sans-serif';
    c.textAlign = 'center';
    const taken = [...labels];
    for (const [name, ra, dec] of catalogue.names) {
      // Chosen for where the sky comes to rest, so no name flickers while it turns.
      const [x, y] = place(ra, dec, sidereal);
      const half = c.measureText(name).width / 2 + 6;
      const box = { left: x - half, right: x + half, top: y - 16, bottom: y + 8 };
      if (!named(x, y) || taken.some((other) => overlap(box, other))) continue;
      taken.push(box);
      c.fillText(name, ...place(ra, dec));
    }
  }

  // The planet covers what is below its edge, and its air lights up where it is day.
  c.globalAlpha = 1;
  along(0);
  c.lineTo(width + 8, height);
  c.lineTo(0, height);
  c.fillStyle = '#070c1c';
  c.fill();
  const tint = c.createLinearGradient(0, 0, width, 0);
  for (const [at, color] of light) tint.addColorStop(Math.min(1, Math.max(0, at)), color);
  c.strokeStyle = tint;
  // Twice the step between the lines, so every pixel is covered equally often and no stripes show.
  c.lineWidth = 2;
  const glow = width < 560 ? 9 : 15;
  for (let up = glow * 5; up > 0; up -= 1) {
    c.globalAlpha = 0.4 * Math.exp(-up / glow);
    along(-up);
    c.stroke();
  }
  for (let down = glow * 4; down > 0; down -= 1) {
    c.globalAlpha = 0.15 * Math.exp(-down / glow);
    along(down);
    c.stroke();
  }
  c.globalAlpha = 1;
  along(0);
  c.stroke();
}

const AIR = { night: '#24408a', day: '#62b5ff', low: '#ff9a57' };

/** Colours along the planet's edge, with sunrise and sunset as fractions of the width. */
export function daylightStops(state, sunrise, sunset, margin) {
  if (state !== 'normal') return [[0, state === 'up' ? AIR.day : AIR.night]];
  return [
    [sunrise - margin, AIR.night], [sunrise, AIR.low], [sunrise + margin, AIR.day],
    [sunset - margin, AIR.day], [sunset, AIR.low], [sunset + margin, AIR.night],
  ];
}

/** Draws the sky now, and again as soon as the stars have arrived. */
export function skyCanvas(width, height, view) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const c = prepare(canvas, width, height);
  const draw = (turned) => paint(c, { width, height, ...view }, turned);
  draw();
  if (!catalogue.stars.length) loaded.then(() => draw());
  return { canvas, draw };
}

/** Runs step(0 to 1) over the duration, easing out. With reduced motion, or in a hidden tab, it goes straight to the end. */
export async function settle(duration, step) {
  if (REDUCED.matches || document.hidden) return step(1);
  step(0);
  await loaded;
  const start = performance.now();
  const frame = (time) => {
    const part = Math.min(1, Math.max(0, time - start) / duration);
    step(1 - (1 - part) ** 4);
    if (part < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** The strip of sky above every page that does not have its own. Without a location it is the sky of the timezone. */
export function band(user) {
  const { lat, lon } = user.lat != null ? user : placeOf(user.timezone);
  const sidereal = siderealTime(Date.now(), lon);
  const sun = sunAmongStars(new Date().toISOString().slice(0, 10));
  const isDay = altitude(lat, sun.dec, sidereal - sun.ra) > -0.83;
  return drawn('band', (width) => {
    const small = width < 560;
    const scale = Math.max(5, width / 285);
    return skyCanvas(width, 190, {
      limb: edge(width, small ? 128 : 134, small ? 10 : 22),
      lift: (alt) => alt * scale,
      left: -width / 2 / scale,
      scale,
      lat,
      sidereal,
      light: [[0, AIR.night], [0.5, isDay ? '#4c8fe8' : '#2f55b4'], [1, AIR.night]],
      faintest: 5,
    }).canvas;
  });
}
