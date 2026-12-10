import { drawn, h, s } from './dom.js';
import { clock, duration, KIND, shortDate } from './format.js';
import { altitude, daylightStops, edge, keepTurning, lifter, overlap, PACE, settle, skyCanvas, sunAmongStars } from './sky.js';
import { EDGE, isWave, liveSun } from './sun-show.js';
import { star } from './ui.js';

// The sun comes along its path to its place once, when the app opens. After that it would only be in
// the way, and so it would be behind the wave that comes with signing in.
let arrived = false;

// The stars start at the moment shown and turn on from there, a day in four minutes.
const PER_SECOND = PACE / 60;
const sky = { date: null, shown: 0, turned: 0, speed: 0, names: new Map() };

/** When the same day is drawn again, after saving an entry for example, the stars go on where they were. */
function continueSky(date, shown) {
  if (sky.date === date) sky.turned -= (shown - sky.shown) / PER_SECOND;
  else Object.assign(sky, { turned: 0, speed: 0, names: new Map() });
  Object.assign(sky, { date, shown });
}

function draw(width, { date, sun, now, entries, shown }, lat) {
  const small = width < 560;
  const height = small ? 372 : 486;
  const horizon = small ? 300 : 390;
  const size = small ? 76 : 104;
  const marks = entries.map((entry) => entry.written.minutes);
  const start = Math.min(5 * 60, ...marks.map((m) => m - 45), ...(sun.sunrise ? [sun.sunrise.minutes - 45] : []));
  const end = Math.max(24 * 60, ...marks.map((m) => m + 45), ...(sun.sunset ? [sun.sunset.minutes + 45] : []));
  const x = (m) => ((m - start) / (end - start)) * width;
  const limb = edge(width, horizon, small ? 14 : 36);
  const lift = lifter(small ? 150 : 264, small ? 26 : 34);
  const { ra, dec } = sunAmongStars(date);
  const hourAngle = (m) => (m - sun.noon.minutes) / 4;
  // Sunrise counts from the top edge of the sun and the air bends its light, hence the 0.83 degrees.
  const above = (m) => lift(altitude(lat, dec, hourAngle(m)) + 0.83);
  const y = (m) => limb(x(m)) - above(m);
  const line = (from, to) => {
    const steps = Math.max(2, Math.ceil((x(to) - x(from)) / 3));
    return Array.from({ length: steps + 1 }, (_, i) => {
      const m = from + ((to - from) * i) / steps;
      return `${i ? 'L' : 'M'}${x(m).toFixed(1)} ${y(m).toFixed(1)}`;
    }).join('');
  };

  const day = sun.state === 'normal' ? [sun.sunrise.minutes, sun.sunset.minutes] : sun.state === 'up' ? [start, end] : null;
  const nights = !day ? [[start, end]] : sun.state === 'up' ? [] : [[start, day[0]], [day[1], end]];
  const passed = day && now !== null ? Math.min(Math.max(now, day[0]), day[1]) : null;

  const ticks = [];
  for (let m = Math.ceil(start / 180) * 180; m <= end; m += small ? 360 : 180) {
    if (x(m) > 22 && x(m) < width - 22) ticks.push(m);
  }

  // A label goes where it covers the least: not the path, the horizon, the sun, a dot or another label.
  const spots = entries.map((entry) => ({ entry, cx: x(entry.written.minutes), cy: y(entry.written.minutes), r: 12 }));
  const isUp = (m) => above(m) >= 0;
  const around = ({ cx, cy, r }) => ({ left: cx - r, right: cx + r, top: cy - r, bottom: cy + r });
  const marked = spots.map(around);
  if (now !== null) marked.push(around({ cx: x(now), cy: y(now), r: isUp(now) ? size * 0.42 : 10 }));
  const placed = [];
  const placeLabel = (cx, cy, half) => {
    const boxAt = (labelX, labelY) => ({ left: labelX - half, right: labelX + half, top: labelY - 14, bottom: labelY + 6 });
    const covered = (labelX, labelY) => {
      const box = boxAt(labelX, labelY);
      const onPath = Array.from({ length: Math.ceil(half / 2) + 1 }, (_, i) => box.left + i * 4)
        .some((px) => { const py = y(start + (px / width) * (end - start)); return py > box.top && py < box.bottom; });
      return (box.left < 6 || box.right > width - 6 || box.bottom > height - 20 ? 8 : 0)
        + (onPath ? 4 : 0)
        + (marked.some((mark) => overlap(box, mark)) ? 4 : 0)
        + (placed.some((other) => overlap(box, other)) ? 6 : 0)
        + (limb(labelX) > box.top && limb(labelX) < box.bottom ? 2 : 0);
    };
    const options = [cy - 18, cy + 27, limb(cx) - 8, limb(cx) + 19].filter((top) => Math.abs(top - cy) < 60)
      .flatMap((labelY) => [0, -24, 24, -46, 46, -64, 64].map((aside) => ({
        x: cx + aside, y: labelY, cost: covered(cx + aside, labelY) + Math.hypot(aside, labelY - cy) / 100,
      })));
    const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
    placed.push(boxAt(best.x, best.y));
    return { x: best.x, y: best.y, 'text-anchor': 'middle' };
  };
  const dots = spots.map(({ entry, cx, cy }) => {
    const shape = star(entry.mood ?? entry.rating, 22);
    shape.setAttribute('x', cx - 11);
    shape.setAttribute('y', cy - 11);
    return s('a', { href: `#${entry.kind}`, class: 'arc-entry', 'aria-label': `${KIND[entry.kind]}, written at ${entry.written.time}` },
      s('circle', { class: 'arc-hit', cx, cy, r: 22 }),
      s('circle', { class: 'arc-dot', cx, cy, r: 12 }),
      shape,
      s('text', placeLabel(cx, cy, 53),
        entry.kind === 'morning' ? 'Check-in ' : 'Wrap-up ',
        s('tspan', { class: 'arc-time' }, entry.written.time)));
  });

  // Above the horizon "now" is the sun, partly behind the planet when it is low. Below it, a line across the path.
  const picture = h('div', { class: 'arc-sun', 'data-sun': EDGE }, h('img', { src: '/img/sun-small.webp', alt: '' }));
  picture.style.width = `${size}px`;
  const tick = now !== null && s('g', { class: 'arc-now' },
    s('path', { d: `M${x(now)} ${y(now) - 13}v26`, 'data-sun': 0.5 }),
    !isUp(now) && s('text', placeLabel(x(now), y(now), 17), 'Now'));
  const moveSun = (m) => {
    picture.style.translate = `${x(m) - size / 2}px ${y(m) - size / 2}px`;
    picture.hidden = !isUp(m);
    tick.setAttribute('transform', `translate(${x(m) - x(now)} ${y(m) - y(now)})`);
    tick.setAttribute('visibility', isUp(m) ? 'hidden' : 'visible');
  };

  const sidereal = (m) => ra + hourAngle(m);
  const stars = skyCanvas(width, height, {
    limb,
    lift,
    left: hourAngle(start),
    scale: (width * 4) / (end - start),
    lat,
    light: daylightStops(sun.state, sun.sunrise && x(sun.sunrise.minutes) / width, sun.sunset && x(sun.sunset.minutes) / width, Math.max(40 / (end - start), 22 / width)),
    faintest: small ? 4 : 5,
    // Names keep clear of the heading, the buttons, the sun's path, the planet and the entries.
    labels: placed,
    named: (px, py) => !small && px > 60 && px < width - 60 && py > 170 && py < limb(px) - 46
      && Math.abs(py - y(start + (px / width) * (end - start))) > 34,
  });
  continueSky(date, shown);
  let behind = 0;
  const drawStars = () => stars.draw(sidereal(shown - behind + sky.turned * PER_SECOND), sky);
  drawStars();

  const sunlit = h('div', { class: 'arc-above' }, now !== null && picture);
  sunlit.style.clipPath = `path('M0 0H${width}V${limb(width)}${Array.from({ length: 41 }, (_, i) => `L${width * (1 - i / 40)} ${limb(width * (1 - i / 40))}`).join('')}Z')`;
  const layer = (props, ...children) => s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, ...props }, ...children);
  const box = h('div', {}, stars.canvas,
    layer({ 'aria-hidden': 'true' },
      nights.map((night) => s('path', { class: 'arc-night', d: line(...night) })),
      day && s('path', { class: passed === null ? 'arc-day' : 'arc-day ahead', d: line(...day) }),
      passed !== null && passed > day[0] && s('path', { class: 'arc-day', d: line(day[0], passed) })),
    sunlit,
    layer({ role: 'group', 'aria-label': 'The sun’s path on this day' },
      ticks.map((m) => s('text', { class: 'arc-tick', x: x(m), y: height - 10, 'text-anchor': 'middle' }, clock(m))),
      dots,
      tick));

  // Thirty times a second is enough for stars this slow.
  keepTurning(box, sky, drawStars, 30);
  if (now !== null) {
    moveSun(now);
    const coming = !arrived && !isWave() && settle(1800, (part) => {
      behind = 150 * (1 - part);
      moveSun(now - behind);
      drawStars();
    });
    // Afterwards, because getting the moving sun ready would make it stutter on its way.
    Promise.resolve(coming).then(() => { if (isUp(now)) liveSun(picture); });
  }
  arrived = true;
  return box;
}

function change(minutes) {
  const seconds = Math.round(Math.abs(minutes) * 60);
  if (seconds < 10) return 'about the same as the day before';
  const size = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  return `${size} ${minutes > 0 ? 'longer' : 'shorter'} than the day before`;
}

/** Sunrise, sunset and day length, with the arc and the day's entries on it. */
export function sunArc(day, shown, lat) {
  const { sun, morning, evening } = day;
  const written = [morning, evening].filter(Boolean);
  const entries = written.filter((entry) => entry.written.minutes !== null);
  const later = written.filter((entry) => entry.written.minutes === null);
  const fact = (name, value, note) => h('div', {}, h('dt', {}, name), h('dd', {}, value, note && h('small', {}, note)));

  return h('section', { class: 'sky', 'aria-label': 'Daylight' },
    drawn('arc', (width) => draw(width, { ...day, entries, shown }, lat)),
    h('dl', { class: 'sun-facts' },
      sun.state === 'normal' && fact('Sunrise', sun.sunrise.time),
      fact('Day length', sun.state === 'up' ? 'Sun up all day' : sun.state === 'down' ? 'No sunrise' : duration(sun.dayLength),
        sun.state === 'normal' && change(sun.change)),
      sun.state === 'normal' && fact('Sunset', sun.sunset.time)),
    later.map((entry) => h('p', { class: 'arc-later' },
      `${KIND[entry.kind]} added on ${shortDate(entry.written.date)}, so it is not on this day’s arc.`)));
}
