import { drawn, h } from './dom.js';
import { placeOf } from './places.js';
import { isStill } from './motion.js';
import { isWave } from './sun-show.js';
import { onTheme, themeColors } from './theme.js';

// The real stars over the reader. The strip above a page places them by hour angle (how long ago a
// star stood at its highest) and altitude (degrees above the horizon). Angles are in degrees.

const RAD = Math.PI / 180;
const sin = (angle) => Math.sin(angle * RAD);
const cos = (angle) => Math.cos(angle * RAD);
const turn = (angle) => ((angle % 360) + 360) % 360;
const daysSince2000 = (time) => time / 86_400_000 - 10_957.5;
/** The right ascension that is highest in the sky at a moment. */
export const siderealTime = (time, lon) => turn(280.4606 + 360.98564737 * daysSince2000(time) + lon);

const STAR_COLORS = ['#ff9b7a', '#ffc08a', '#ffe6bd', '#fbf8f2', '#c6daff'];
/** While a sky turns, a day passes in four minutes. */
export const PACE = 360;
// Degrees of its path that a star then leaves behind it.
const TAIL = 5;

export let catalogue = { stars: [], lines: [] };
// Without the file the sky stays empty. Nothing else depends on it.
export const loaded = fetch('/data/sky.json').then((response) => response.json())
  .then((data) => { catalogue = data; }).catch(() => {});

/** Right ascension and declination of the sun at noon on a date, to about a hundredth of a degree. */
function sunAmongStars(date) {
  const days = daysSince2000(Date.parse(`${date}T12:00:00Z`));
  const anomaly = 357.529 + 0.98560028 * days;
  const longitude = 280.459 + 0.98564736 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly);
  return {
    ra: turn(Math.atan2(cos(23.437) * sin(longitude), cos(longitude)) / RAD),
    dec: Math.asin(sin(23.437) * sin(longitude)) / RAD,
  };
}

const altitude = (lat, dec, hourAngle) => Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(hourAngle)) / RAD;

/** The planet's edge: highest in the middle, lower towards both sides. */
const edge = (width, horizon, sag) => (x) => horizon + sag * (x / (width / 2) - 1) ** 2;

/** The places of the headings, the navigation and other text on the sky, with a margin. */
export const textBoxes = () => [...document.querySelectorAll('.bar > *, main h1, .wordmark, .welcome-intro, .portrait figcaption, .galaxies-of h2, .tabs')].map((node) => {
  const { left, right, top, bottom } = node.getBoundingClientRect();
  return { left: left - 10, right: right + 10, top: top - 6, bottom: bottom + 6 };
});

/** How visible something at a point may be. It fades on its way to a text, so nothing is ever behind one. */
export function clearOf(boxes) {
  return (x, y) => {
    let least = 1;
    for (const { left, right, top, bottom } of boxes) {
      const gap = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
      least = Math.min(least, gap / 30);
    }
    return least;
  };
}

/**
 * Draws star number i: larger when it is brighter, and with rays for the few brightest. `up` is the
 * sine of its altitude and `clear` how visible it may be. While the sky turns it twinkles, and it
 * leaves a trail through the places that before(degrees) gives.
 */
export function drawStar(c, i, [x, y], { up, clear, turned, speed, before }) {
  const [, , magnitude, color] = catalogue.stars[i];
  // Low stars twinkle most, because their light comes through more air.
  const twinkle = 1 - speed * (0.15 + 0.5 * (1 - up) ** 2) * (0.5 + 0.5 * Math.sin(turned * (3 + (i % 7)) + i * 2.4));
  const alpha = Math.min(1, 1.35 - 0.14 * magnitude) * twinkle * clear;
  if (alpha <= 0.02) return;
  c.fillStyle = STAR_COLORS[color];
  const half = speed > 0.02 && before((TAIL * speed) / 2);
  const end = half && before(TAIL * speed);
  if (end) {
    c.strokeStyle = STAR_COLORS[color];
    c.lineCap = 'round';
    c.lineWidth = Math.max(0.7, 1.9 - 0.25 * magnitude);
    c.globalAlpha = alpha * 0.28;
    c.beginPath();
    c.moveTo(end[0], end[1]);
    c.quadraticCurveTo(2 * half[0] - (x + end[0]) / 2, 2 * half[1] - (y + end[1]) / 2, x, y);
    c.stroke();
    c.globalAlpha = alpha * 0.4;
    c.beginPath();
    c.moveTo(half[0], half[1]);
    c.lineTo(x, y);
    c.stroke();
  }
  const size = Math.max(0.7, 2.9 - 0.47 * magnitude);
  c.globalAlpha = alpha;
  c.beginPath();
  c.arc(x, y, size, 0, 7);
  if (magnitude < 0.7) {
    const ray = size * 3.6;
    c.moveTo(x, y - ray);
    for (const [px, py] of [[ray, 0], [0, ray], [-ray, 0], [0, -ray]]) c.quadraticCurveTo(x, y, x + px, y + py);
  }
  c.fill();
}

/**
 * Keeps a sky turning for as long as `node` is on the page: sky.turned counts the seconds, and
 * sky.speed goes from 0 to 1. It waits while it is out of view or behind the solar wave.
 */
export async function keepTurning(node, sky, draw) {
  await loaded;
  draw();
  let last = performance.now();
  const next = (now) => {
    if (!node.isConnected) return;
    requestAnimationFrame(next);
    const passed = Math.min(0.1, Math.max(0, now - last) / 1000);
    last = now;
    if (isWave() || (isStill() && !sky.speed) || node.getBoundingClientRect().bottom < 0) return;
    // Starts slowly, and stops soon after "Pause".
    sky.speed = isStill() ? Math.max(0, sky.speed - passed / 0.4) : Math.min(1, sky.speed + passed / 2.5);
    sky.turned += passed * sky.speed ** 2;
    draw();
  };
  requestAnimationFrame(next);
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

/** The planet, which covers what is below its edge, and its air, which is lit in the middle. */
function drawGround(c, width, height, limb, light) {
  const along = (shift) => {
    c.beginPath();
    for (let x = 0; x <= width + 8; x += 8) c.lineTo(x, limb(x) + shift);
  };
  along(0);
  c.lineTo(width + 8, height);
  c.lineTo(0, height);
  c.fillStyle = themeColors().planet;
  c.fill();
  const tint = c.createLinearGradient(0, 0, width, 0);
  for (const [at, color] of light) tint.addColorStop(at, color);
  c.strokeStyle = tint;
  // Twice the step between the lines, so every pixel is covered equally often and no stripes show.
  c.lineWidth = 2;
  const glow = width < 560 ? 5 : 7;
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

/** The strip of sky above every page that does not have its own. Without a location it is the sky of the timezone. */
export function band(user) {
  const { lat, lon } = user.lat != null ? user : placeOf(user.timezone);
  const sidereal = siderealTime(Date.now(), lon);
  const sun = sunAmongStars(new Date().toISOString().slice(0, 10));
  const isDay = altitude(lat, sun.dec, sidereal - sun.ra) > -0.83;
  return drawn('band', (width) => {
    const height = 130;
    const small = width < 560;
    const scale = Math.max(5, width / 285);
    // Just under the header, so that the header is the sky and the page is the planet.
    const limb = edge(width, small ? 57 : 58, small ? 6 : 12);
    const canvas = h('canvas', { 'aria-hidden': 'true' });
    const c = prepare(canvas, width, height);
    const draw = () => {
      const clear = clearOf(textBoxes().map((box) => ({
        left: box.left + scrollX, right: box.right + scrollX, top: box.top + scrollY, bottom: box.bottom + scrollY,
      })));
      c.clearRect(0, 0, width, height);
      catalogue.stars.forEach(([ra, dec], i) => {
        const hourAngle = sidereal - ra;
        const x = turn(hourAngle + width / 2 / scale) * scale;
        const alt = altitude(lat, dec, hourAngle);
        if (x > width || alt < 0) return;
        const y = limb(x) - alt * scale;
        drawStar(c, i, [x, y], { up: sin(alt), clear: clear(x, y), turned: 0, speed: 0 });
      });
      c.globalAlpha = 1;
      const { limb: day, 'limb-night': night, 'limb-edge': ends } = themeColors();
      drawGround(c, width, height, limb, [[0, ends], [0.5, isDay ? day : night], [1, ends]]);
    };
    draw();
    const off = onTheme(() => (canvas.isConnected ? draw() : off()));
    if (!catalogue.stars.length) loaded.then(draw);
    return canvas;
  });
}
