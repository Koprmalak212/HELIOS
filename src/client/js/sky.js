import { drawn, h } from './dom.js';
import { placeOf } from './places.js';
import { bestPlace, cross, dot, drawTwinkling, GALAXY, isLoaded, loaded, mix, paintSky, placeAt, showSky, unit } from './stars.js';
import { isDaylight, onTheme, themeColors } from './theme.js';

// Which part of the real sky is over the reader, and the strip of it above every page that does not have its own. What
// is in the sky and how it is drawn is in stars.js. Angles are in degrees.

const RAD = Math.PI / 180;
const sin = (angle) => Math.sin(angle * RAD);
const cos = (angle) => Math.cos(angle * RAD);
const turn = (angle) => ((angle % 360) + 360) % 360;
const daysSince2000 = (time) => time / 86_400_000 - 10_957.5;
/** The right ascension that is highest in the sky at a moment. */
const siderealTime = (time, lon) => turn(280.4606 + 360.98564737 * daysSince2000(time) + lon);

/** The place of the sun among the stars at noon on a date, to about a hundredth of a degree. */
function sunAmongStars(date) {
  const days = daysSince2000(Date.parse(`${date}T12:00:00Z`));
  const anomaly = 357.529 + 0.98560028 * days;
  const longitude = 280.459 + 0.98564736 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly);
  return [cos(longitude), cos(23.437) * sin(longitude), sin(23.437) * sin(longitude)];
}

/** Straight up, north and east from a place on earth at a moment. */
function standingAt({ lat, lon }, time) {
  const sidereal = siderealTime(time, lon);
  return { zenith: placeAt(sidereal, lat), north: placeAt(sidereal, lat + 90), east: placeAt(sidereal + 90, 0) };
}

/** How many degrees of the sky fit along the longer side of the window. */
const ACROSS = 104;
/** How steep the Milky Way runs, from the lower left to the upper right, as on the Star Map. */
const SLANT = 24;
/** The middle of the window is at least this high above the horizon. */
const LOWEST = 42;

/**
 * Looking out of the window at the part of the sky where the Milky Way is at its best now, as a view for stars.js. This
 * projection keeps the shape of a constellation, wherever it is.
 */
export function lookUp(place, time, width, height) {
  const { zenith } = standingAt(place, time);
  const best = bestPlace(zenith);
  // Towards the top of the sky, until it is high enough.
  const up = Math.asin(dot(best, zenith)) / RAD;
  const centre = up < LOWEST ? unit(mix([best, cos(LOWEST - up)], [unit(mix([zenith, 1], [best, -dot(zenith, best)])), sin(LOWEST - up)])) : best;
  // Along the Milky Way. Both ways are as good, and the one that has the horizon below is taken.
  const along = unit(cross(GALAXY[2], centre));
  const over = cross(along, centre);
  const [right, above] = [1, -1].map((way) => {
    const [a, b] = [mix([along, way]), mix([over, way])];
    return [mix([a, cos(SLANT)], [b, -sin(SLANT)]), mix([a, sin(SLANT)], [b, cos(SLANT)])];
  }).sort((one, other) => dot(other[1], zenith) - dot(one[1], zenith))[0];
  const scale = Math.max(width, height) / 4 / Math.tan((ACROSS / 4) * RAD);
  return {
    key: [place.lat, place.lon, time, width, height].join(' '),
    width,
    height,
    degree: scale * RAD,
    spot(x, y, z) {
      const depth = 1 + x * centre[0] + y * centre[1] + z * centre[2];
      if (depth < 0.4) return null;
      const size = (2 * scale) / depth;
      return [width / 2 + (x * right[0] + y * right[1] + z * right[2]) * size, height / 2 - (x * above[0] + y * above[1] + z * above[2]) * size];
    },
    from(x, y) {
      const [a, b] = [(x - width / 2) / (2 * scale), (height / 2 - y) / (2 * scale)];
      const far = a * a + b * b;
      // Written out, because the Milky Way asks this a hundred thousand times.
      const [i, j, k] = [(2 * a) / (1 + far), (2 * b) / (1 + far), (1 - far) / (1 + far)];
      return [right[0] * i + above[0] * j + centre[0] * k, right[1] * i + above[1] * j + centre[1] * k, right[2] * i + above[2] * j + centre[2] * k];
    },
  };
}

/** The planet's edge: highest in the middle, lower towards both sides. */
const edge = (width, horizon, sag) => (x) => horizon + sag * (x / (width / 2) - 1) ** 2;

/** The places of the headings, the navigation and other text on the sky, with a margin. */
export const textBoxes = () => [...document.querySelectorAll('.bar > *, main h1, .wordmark, .welcome-intro, .welcome .card, .home-note, .portrait figcaption, .galaxies-of h2, .tabs')].map((node) => {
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

/** The same for the soft light of the Milky Way. It is thin, so some of it stays, and it fades so slowly that no edge shows. */
export function dimAround(boxes) {
  return (x, y) => {
    let least = 1;
    for (const { left, right, top, bottom } of boxes) {
      least = Math.min(least, Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom)) / 150);
    }
    return 0.3 + 0.7 * least * least * (3 - 2 * least);
  };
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

/**
 * The sky just above the horizon, as a view for stars.js, with the planet's edge for a horizon. In the middle is where the
 * Milky Way stands highest, so that it comes down on both sides.
 */
function lookOut({ zenith, north, east }, width, height, limb) {
  const best = bestPlace(zenith);
  const middle = Math.atan2(dot(best, east), dot(best, north)) / RAD;
  const scale = Math.max(6, width / 240);
  return {
    width,
    height,
    degree: scale,
    spot(...place) {
      const up = Math.asin(Math.min(1, Math.max(-1, dot(place, zenith)))) / RAD;
      if (up < 0) return null;
      const x = width / 2 + (turn(Math.atan2(dot(place, east), dot(place, north)) / RAD - middle + 180) - 180) * scale;
      return [x, limb(x) - up * scale];
    },
    from(x, y) {
      const up = (limb(x) - y) / scale;
      if (up < 0) return null;
      const way = middle + (x - width / 2) / scale;
      return mix([north, cos(up) * cos(way)], [east, cos(up) * sin(way)], [zenith, sin(up)]);
    },
  };
}

/** The strip of sky above every page that does not have its own. Without a location it is the sky of the timezone. */
export function band(user) {
  const here = standingAt(user.lat != null ? user : placeOf(user.timezone), Date.now());
  const isDay = dot(here.zenith, sunAmongStars(new Date().toISOString().slice(0, 10))) > sin(-0.83);
  return drawn('band', (width) => {
    const height = 130;
    const small = width < 560;
    // Just under the header, so that the header is the sky and the page is the planet.
    const limb = edge(width, small ? 57 : 58, small ? 6 : 12);
    const canvas = h('canvas', { 'aria-hidden': 'true' });
    const c = prepare(canvas, width, height);
    const draw = () => {
      const clear = clearOf(textBoxes().map((box) => ({
        left: box.left + scrollX, right: box.right + scrollX, top: box.top + scrollY, bottom: box.bottom + scrollY,
      })));
      c.clearRect(0, 0, width, height);
      // By day the sky is blue air, and no star can be seen in it.
      if (!isDaylight()) {
        const sky = paintSky(lookOut(here, width, small ? 64 : 72, limb), { ratio: Math.min(devicePixelRatio || 1, 2), changed: draw });
        showSky(c, sky, { clear, dim: clear });
        drawTwinkling(c, sky);
      }
      const { limb: day, 'limb-night': night, 'limb-edge': ends } = themeColors();
      drawGround(c, width, height, limb, [[0, ends], [0.5, isDay ? day : night], [1, ends]]);
    };
    draw();
    const off = onTheme(() => (canvas.isConnected ? draw() : off()));
    if (!isLoaded()) loaded.then(draw);
    return canvas;
  });
}
