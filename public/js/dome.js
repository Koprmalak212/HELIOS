import { h } from './dom.js';
import { rememberedPlace } from './places.js';
import { catalogue, clearOf, drawStar, keepTurning, PACE, siderealTime, textBoxes } from './sky.js';

// The sky behind the sun on the sign-in page: every star above the horizon in the reader's
// timezone, as seen when looking straight up. It starts at this moment and turns around the
// celestial pole, which lies behind the sun.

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

export function dome() {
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
    const sun = document.querySelector('.disc img')?.getBoundingClientRect();
    if (!sun) return;
    const { top, horizon, toPole, toWest, side } = frame(width, height, [sun.left + sun.width / 2, sun.top + scrollY + sun.height / 2], place.lat);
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

    catalogue.stars.forEach(([ra, dec], i) => {
      const [sinDec, cosDec] = [Math.sin(dec * RAD), Math.cos(dec * RAD)];
      const at = spot(ra, sinDec, cosDec, now);
      if (!at || at[0] < -80 || at[0] > width + 80 || at[1] < -80 || at[1] > height + 80) return;
      const [x, y, up] = at;
      drawStar(c, i, at, {
        up,
        clear: clear(x, y) * Math.min(1, up * 8),
        ...sky,
        before: (degrees) => spot(ra, sinDec, cosDec, now - degrees),
      });
    });
    c.globalAlpha = 1;
  }

  new ResizeObserver(() => {
    ({ clientWidth: width, clientHeight: height } = box);
    if (width) draw();
  }).observe(box);
  keepTurning(box, sky, draw);
  return box;
}
