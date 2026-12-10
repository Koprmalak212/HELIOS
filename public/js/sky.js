import { drawn, h } from './dom.js';
import { placeOf } from './places.js';
import { isStill, isWave } from './sun-show.js';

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
/** While a sky turns, a day passes in four minutes. */
export const PACE = 360;
// Degrees of its path that a star then leaves behind it.
const TAIL = 5;

export let catalogue = { stars: [], lines: [], names: [] };
// Without the file the sky stays empty. Nothing else depends on it.
export const loaded = fetch('/data/sky.json').then((response) => response.json())
  .then((data) => { catalogue = data; }).catch(() => {});

// A canvas cannot use CSS variables itself.
const NAME_FONT = `500 13px ${getComputedStyle(document.documentElement).getPropertyValue('--font-ui')}`;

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
 * sky.speed goes from 0 to 1. It waits while it is out of view or behind the solar wave. `rest` is the
 * least time between two drawings.
 */
export async function keepTurning(node, sky, draw, rest = 0) {
  await loaded;
  draw();
  // A sky at rest has to be drawn once more when the font for the names arrives.
  document.fonts.load(NAME_FONT).then(draw, () => {});
  let last = performance.now();
  const next = (now) => {
    if (!node.isConnected) return;
    requestAnimationFrame(next);
    if (now - last < rest) return;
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

/** The planet, which covers what is below its edge, and its air, which lights up where it is day. */
function ground({ width, height, limb, light }) {
  const canvas = h('canvas');
  const c = prepare(canvas, width, height);
  const along = (shift) => {
    c.beginPath();
    for (let x = 0; x <= width + 8; x += 8) c.lineTo(x, limb(x) + shift);
  };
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
  return canvas;
}

/**
 * `left` is the hour angle at the left side and `scale` the pixels per degree. Only with named(x, y)
 * are the constellations drawn and, where it allows, named, clear of the boxes in `labels`. `names`
 * keeps how visible each name is, so that names come and go gently while the sky turns.
 */
function paint(c, { width, height, limb, lift, left, scale, lat, faintest, named, labels, planet }, sidereal, { turned, speed, names }) {
  const clear = clearOf(textBoxes().map((box) => ({
    left: box.left + scrollX, right: box.right + scrollX, top: box.top + scrollY, bottom: box.bottom + scrollY,
  })));
  const place = (ra, dec) => {
    const hourAngle = sidereal - ra;
    const x = turn(hourAngle - left) * scale;
    const alt = altitude(lat, dec, hourAngle);
    return [x, limb(x) - lift(alt), alt];
  };

  c.clearRect(0, 0, width, height);

  if (named) {
    // Like the stars, lines fade on their way to a text.
    const faded = [new Path2D(), new Path2D(), new Path2D()];
    for (const line of catalogue.lines) {
      let from;
      for (let i = 0; i < line.length; i += 2) {
        // Towards the poles this projection pulls a figure apart.
        const to = Math.abs(line[i + 1]) < 62 ? place(line[i], line[i + 1]) : null;
        if (from && to && Math.abs(from[0] - to[0]) < 40 * scale) {
          const path = faded[Math.ceil(Math.min(clear(from[0], from[1]), clear(to[0], to[1])) * 3) - 1];
          path?.moveTo(from[0], from[1]);
          path?.lineTo(to[0], to[1]);
        }
        from = to;
      }
    }
    c.strokeStyle = 'rgb(140 170 255 / 0.2)';
    c.lineWidth = 1;
    faded.forEach((path, i) => {
      c.globalAlpha = (i + 1) / 3;
      c.stroke(path);
    });
  }

  for (let i = 0; i < catalogue.stars.length && catalogue.stars[i][2] <= faintest; i += 1) {
    const [ra, dec, magnitude] = catalogue.stars[i];
    const [x, y, alt] = place(ra, dec);
    // A little further than can be seen, because of the trails.
    if (x > width + TAIL * scale || alt < -TAIL) continue;
    drawStar(c, i, [x, y], {
      up: Math.max(0, sin(alt)),
      clear: clear(x, y),
      turned,
      speed,
      // Here the stars are close together. With a trail for each, they would look like rain.
      before: (degrees) => {
        if (magnitude > 3.6) return null;
        const then = x - degrees * scale;
        return [then, limb(then) - lift(altitude(lat, dec, sidereal - degrees - ra))];
      },
    });
  }

  if (named) {
    c.fillStyle = '#8c9ccd';
    c.font = NAME_FONT;
    c.textAlign = 'center';
    const taken = [...labels];
    // Names that are there already go first. Otherwise two that meet could take turns.
    for (const [name, ra, dec] of catalogue.names.toSorted((a, b) => (names.get(b[0]) ?? 0) - (names.get(a[0]) ?? 0))) {
      const [x, y] = place(ra, dec);
      const half = c.measureText(name).width / 2 + 6;
      const box = { left: x - half, right: x + half, top: y - 16, bottom: y + 8 };
      const fits = named(x, y) && !taken.some((other) => overlap(box, other));
      const visible = speed ? Math.min(1, Math.max(0, (names.get(name) ?? 0) + (fits ? 0.05 : -0.1))) : Number(fits);
      names.set(name, visible);
      if (!visible) continue;
      taken.push(box);
      c.globalAlpha = visible * clear(x, y);
      c.fillText(name, x, y);
    }
  }

  c.globalAlpha = 1;
  c.drawImage(planet, 0, 0, width, height);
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

/** A sky to draw on. draw() shows it at a sidereal time, at rest or while it turns. */
export function skyCanvas(width, height, view) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const c = prepare(canvas, width, height);
  const all = { width, height, ...view, planet: ground({ width, height, ...view }) };
  return { canvas, draw: (sidereal, sky = { turned: 0, speed: 0 }) => paint(c, all, sidereal, sky) };
}

/** Runs step(0 to 1) over the duration, easing out. When nothing may move, or in a hidden tab, it goes straight to the end. */
export async function settle(duration, step) {
  if (isStill() || document.hidden) return step(1);
  step(0);
  await loaded;
  const start = performance.now();
  await new Promise((done) => {
    const frame = (time) => {
      const part = Math.min(1, Math.max(0, time - start) / duration);
      step(1 - (1 - part) ** 4);
      if (part < 1) requestAnimationFrame(frame);
      else done();
    };
    requestAnimationFrame(frame);
  });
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
    const sky = skyCanvas(width, 190, {
      limb: edge(width, small ? 128 : 134, small ? 10 : 22),
      lift: (alt) => alt * scale,
      left: -width / 2 / scale,
      scale,
      lat,
      light: [[0, AIR.night], [0.5, isDay ? '#4c8fe8' : '#2f55b4'], [1, AIR.night]],
      faintest: 5,
    });
    sky.draw(sidereal);
    if (!catalogue.stars.length) loaded.then(() => sky.draw(sidereal));
    return sky.canvas;
  });
}
