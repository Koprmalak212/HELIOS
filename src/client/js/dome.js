import { h } from './dom.js';
import { rememberedPlace } from './places.js';
import { catalogue, clearOf, drawStar, keepTurning, loaded, PACE, siderealTime, textBoxes } from './sky.js';
import { onTheme, themeColors } from './theme.js';

// The sky behind the sun on the sign-in page and the list of galaxies: every star above the horizon in
// the reader's timezone, as seen when looking straight up. It starts at this moment and turns around
// the celestial pole, which lies behind the sun. Signed in, the constellations are drawn too.

const RAD = Math.PI / 180;

// Kept while going back and forth between signing in and creating an account.
const opened = Date.now();
const sky = { turned: 0, speed: 0 };

/**
 * Where the top of the sky is in the window, and how far from it the horizon. The pole goes
 * behind the sun. Near the equator it would be too far from the top for that, and then the sky
 * turns around a point outside the window.
 */
function frame(width, height, sun, lat) {
  const centre = [width / 2, height / 2];
  const most = Math.hypot(sun[0] - centre[0], sun[1] - centre[1]) || 1;
  const toPole = [(sun[0] - centre[0]) / most, (sun[1] - centre[1]) / most];
  let away = most;
  let top;
  let horizon;
  // Both depend on each other, and settle within a few rounds.
  for (let i = 0; i < 12; i += 1) {
    top = [sun[0] - toPole[0] * away, sun[1] - toPole[1] * away];
    horizon = Math.hypot(Math.max(top[0], width - top[0]), Math.max(top[1], height - top[1]));
    away = Math.min(most, horizon * Math.tan(((90 - Math.abs(lat)) / 2) * RAD));
  }
  // Looking up, west is to the right of north and to the left of south.
  const side = lat < 0 ? -1 : 1;
  return { top, horizon, toPole, toWest: [-toPole[1] * side, toPole[0] * side], side };
}

/**
 * The middle of an element while the page is not scrolled. On a wide screen the sun is fixed in the window, as the sky is,
 * and on a phone it scrolls away with the page. In both cases the sky has to stay where it is.
 */
function unscrolled(node) {
  let [x, y] = [node.offsetWidth / 2, node.offsetHeight / 2];
  for (let at = node; at; at = at.offsetParent) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return [x, y];
}

/** With isStill it does not turn, for the space around a galaxy's pages. */
export function dome(user, { isStill = false } = {}) {
  const place = rememberedPlace();
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const box = h('div', { class: 'band whole' }, canvas);
  const c = canvas.getContext('2d');
  const [sinLat, cosLat] = [Math.sin(place.lat * RAD), Math.cos(place.lat * RAD)];
  let width = 0;
  let height = 0;

  function draw() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, width, height);
    const sun = document.querySelector('.disc img');
    if (!sun && !isStill) return;
    const pole = sun ? unscrolled(sun) : [width * 0.8, height * -0.2];
    const { top, horizon, toPole, toWest, side } = frame(width, height, pole, place.lat);
    const clear = clearOf(textBoxes());
    const now = siderealTime(opened + sky.turned * 1000 * PACE, place.lon);

    const spot = (ra, sinDec, cosDec, time) => {
      const hour = (time - ra) * RAD;
      const up = sinLat * sinDec + cosLat * cosDec * Math.cos(hour);
      if (up < 0) return null;
      // This projection keeps the shape of a constellation, wherever it is.
      const scale = horizon / (1 + up);
      const pole = side * (cosLat * sinDec - sinLat * cosDec * Math.cos(hour)) * scale;
      const west = cosDec * Math.sin(hour) * scale;
      return [top[0] + toPole[0] * pole + toWest[0] * west, top[1] + toPole[1] * pole + toWest[1] * west, up];
    };

    if (user) {
      // Like the stars, lines fade on their way to a text. Both ends of a line can be far from one that it crosses,
      // so it is drawn in short pieces.
      const faded = [new Path2D(), new Path2D(), new Path2D()];
      const piece = (from, to) => {
        const path = faded[Math.ceil(Math.min(clear(...from), clear(...to)) * 3) - 1];
        path?.moveTo(...from);
        path?.lineTo(...to);
      };
      const connect = ([x1, y1], [x2, y2]) => {
        if (Math.max(x1, x2) < 0 || Math.min(x1, x2) > width || Math.max(y1, y2) < 0 || Math.min(y1, y2) > height) return;
        const pieces = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 20) || 1;
        const at = (i) => [x1 + ((x2 - x1) * i) / pieces, y1 + ((y2 - y1) * i) / pieces];
        for (let i = 0; i < pieces; i += 1) piece(at(i), at(i + 1));
      };
      for (const line of catalogue.lines) {
        let from = null;
        for (let i = 0; i < line.length; i += 2) {
          const dec = line[i + 1] * RAD;
          const to = spot(line[i], Math.sin(dec), Math.cos(dec), now);
          if (from && to) connect(from, to);
          from = to;
        }
      }
      c.strokeStyle = `rgb(${themeColors()['sky-light']} / 0.19)`;
      c.lineWidth = 1;
      faded.forEach((path, i) => {
        c.globalAlpha = (i + 1) / 3;
        c.stroke(path);
      });
    }

    catalogue.stars.forEach(([ra, dec], i) => {
      const [sinDec, cosDec] = [Math.sin(dec * RAD), Math.cos(dec * RAD)];
      const at = spot(ra, sinDec, cosDec, now);
      if (!at || at[0] < -80 || at[0] > width + 80 || at[1] < -80 || at[1] > height + 80) return;
      const [x, y, up] = at;
      drawStar(c, i, at, {
        up,
        clear: clear(x, y) * Math.min(1, up * 8),
        turned: sky.turned,
        speed: isStill ? 0 : sky.speed,
        before: (degrees) => spot(ra, sinDec, cosDec, now - degrees),
      });
    });
    c.globalAlpha = 1;
  }

  // A form that opens on the list of galaxies moves its headings, and a sky that stands still has to clear them again.
  let list = null;
  const sizes = new ResizeObserver(() => {
    ({ clientWidth: width, clientHeight: height } = box);
    if (!list) {
      list = document.querySelector('.home-list');
      if (list) sizes.observe(list);
    }
    if (width) draw();
  });
  sizes.observe(box);
  if (isStill) loaded.then(draw);
  else keepTurning(box, sky, draw);
  const off = onTheme(() => {
    if (!box.isConnected) off();
    else if (width) draw();
  });
  return box;
}
