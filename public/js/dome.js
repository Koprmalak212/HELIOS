import { h } from './dom.js';
import { rememberedPlace } from './places.js';
import { catalogue, loaded, siderealTime, starColor, starPath, textBoxes } from './sky.js';
import { isStill } from './sun-show.js';

// The sky behind the sun on the sign-in page: every star above the horizon in the reader's
// timezone, as seen when looking straight up. It starts at this moment and turns around the
// celestial pole, which lies behind the sun.

const RAD = Math.PI / 180;
// A day passes in four minutes.
const PACE = 360;
// Degrees of its path that a star leaves behind it at full speed.
const TAIL = 5;

// Kept while going back and forth between signing in and creating an account.
const opened = Date.now();
let turned = 0;
let speed = 0;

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
  let last = 0;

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
    const boxes = textBoxes();
    const now = siderealTime(opened + turned * 1000 * PACE, place.lon);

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
    // Stars fade on their way to a text, so none is ever behind it.
    const clear = (x, y) => {
      let least = 1;
      for (const { left, right, top: above, bottom } of boxes) {
        const gap = Math.hypot(Math.max(left - x, 0, x - right), Math.max(above - y, 0, y - bottom));
        least = Math.min(least, gap / 30);
      }
      return least;
    };

    c.lineCap = 'round';
    catalogue.stars.forEach(([ra, dec, magnitude, color], i) => {
      const [sinDec, cosDec] = [Math.sin(dec * RAD), Math.cos(dec * RAD)];
      const at = spot(ra, sinDec, cosDec, now);
      if (!at || at[0] < -80 || at[0] > width + 80 || at[1] < -80 || at[1] > height + 80) return;
      const [x, y, up] = at;
      // Low stars twinkle most, because their light comes through more air.
      const twinkle = 1 - speed * (0.15 + 0.5 * (1 - up) ** 2) * (0.5 + 0.5 * Math.sin(turned * (3 + (i % 7)) + i * 2.4));
      const alpha = Math.min(1, 1.35 - 0.14 * magnitude) * twinkle * clear(x, y) * Math.min(1, up * 8);
      if (alpha <= 0.02) return;
      c.fillStyle = starColor(color);
      const half = speed > 0.02 && spot(ra, sinDec, cosDec, now - (TAIL * speed) / 2);
      const end = half && spot(ra, sinDec, cosDec, now - TAIL * speed);
      if (end) {
        c.strokeStyle = c.fillStyle;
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
      c.globalAlpha = alpha;
      c.beginPath();
      starPath(c, x, y, magnitude);
      c.fill();
    });
    c.globalAlpha = 1;
  }

  const next = (time) => {
    if (!box.isConnected) return;
    requestAnimationFrame(next);
    const passed = Math.min(0.1, (time - last) / 1000);
    last = time;
    const wanted = isStill() ? 0 : 1;
    if (!wanted && !speed) return;
    // Starts slowly, and stops soon after "Pause".
    speed = wanted ? Math.min(1, speed + passed / 2.5) : Math.max(0, speed - passed / 0.4);
    turned += passed * speed ** 2;
    draw();
  };

  new ResizeObserver(() => {
    ({ clientWidth: width, clientHeight: height } = box);
    if (width) draw();
  }).observe(box);
  loaded.then(() => {
    if (!box.isConnected) return;
    draw();
    requestAnimationFrame(next);
  });
  return box;
}
