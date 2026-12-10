import { drawn, h, s } from './dom.js';
import { duration, KIND, shortDate } from './format.js';

const clock = (minutes) => `${String(((Math.floor(minutes / 60) % 24) + 24) % 24).padStart(2, '0')}:00`;

/** Height of the sun's path in pixels above the horizon, for a moment in minutes since midnight. */
function sunPath(sun, dayHeight, nightDepth) {
  if (sun.state !== 'normal') {
    const wave = (m) => Math.cos(((m - sun.noon.minutes) / 1440) * 2 * Math.PI);
    return sun.state === 'up'
      ? (m) => dayHeight * (0.6 + 0.4 * wave(m))
      : (m) => -nightDepth * (0.6 - 0.4 * wave(m));
  }
  const { minutes: rise } = sun.sunrise;
  const { minutes: set } = sun.sunset;
  // The night starts at the slope the day ends with, so the path crosses the horizon smoothly.
  const slope = (dayHeight * Math.PI) / (set - rise);
  const night = (distance) => -nightDepth * Math.tanh((slope * distance) / nightDepth);
  return (m) => {
    if (m < rise) return night(rise - m);
    if (m > set) return night(m - set);
    return dayHeight * Math.sin((Math.PI * (m - rise)) / (set - rise));
  };
}

function draw(width, { sun, now, entries }) {
  const small = width < 560;
  const height = small ? 240 : 288;
  const horizon = Math.round(height * (small ? 0.6 : 0.64));
  const marks = entries.map((entry) => entry.written.minutes);
  const start = Math.min(5 * 60, ...marks.map((m) => m - 45), ...(sun.sunrise ? [sun.sunrise.minutes - 45] : []));
  const end = Math.max(24 * 60, ...marks.map((m) => m + 45), ...(sun.sunset ? [sun.sunset.minutes + 45] : []));
  const x = (m) => ((m - start) / (end - start)) * width;
  // A longer day makes a higher arc as well as a wider one.
  const dayHeight = (horizon - (small ? 44 : 52)) * (0.62 + 0.38 * Math.min(1, sun.dayLength / 1000));
  const above = sunPath(sun, dayHeight, height * 0.17);
  const y = (m) => horizon - above(m);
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
    if (x(m) > 18 && x(m) < width - 18) ticks.push(m);
  }

  // A label goes where it covers the least: not the path, the horizon, a dot or another label.
  const spots = entries.map((entry) => ({ entry, cx: x(entry.written.minutes), cy: y(entry.written.minutes) }));
  const placed = [];
  const placeLabel = ({ cx, cy }) => {
    const covered = (labelX, labelY) => {
      const box = { left: labelX - 48, right: labelX + 48, top: labelY - 14, bottom: labelY + 6 };
      const hits = (left, top, right, bottom) => left < box.right && right > box.left && top < box.bottom && bottom > box.top;
      const onPath = Array.from({ length: 25 }, (_, i) => box.left + i * 4)
        .some((px) => { const py = y(start + (px / width) * (end - start)); return py > box.top && py < box.bottom; });
      return (box.left < 6 || box.right > width - 6 || box.bottom > height - 20 ? 8 : 0)
        + (onPath ? 4 : 0)
        + (spots.some((dot) => hits(dot.cx - 8, dot.cy - 8, dot.cx + 8, dot.cy + 8)) ? 4 : 0)
        + (placed.some((other) => hits(other.x - 48, other.y - 14, other.x + 48, other.y + 6)) ? 4 : 0)
        + (hits(0, horizon, width, horizon) ? 2 : 0);
    };
    const options = [cy - 15, cy + 23, horizon - 8, horizon + 19].filter((top) => Math.abs(top - cy) < 60)
      .flatMap((labelY) => [0, -24, 24, -46, 46, -60, 60].map((aside) => ({
        x: cx + aside, y: labelY, cost: covered(cx + aside, labelY) + Math.hypot(aside, labelY - cy) / 100,
      })));
    const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
    placed.push(best);
    return best;
  };
  const dots = spots.map(({ entry, cx, cy }) => {
    const label = placeLabel({ cx, cy });
    return s('a', { href: `#${entry.kind}`, class: `arc-entry ${entry.kind}`, 'aria-label': `${KIND[entry.kind]}, written at ${entry.written.time}` },
      s('circle', { class: 'arc-hit', cx, cy, r: 22 }),
      s('circle', { class: 'arc-dot', cx, cy, r: 7 }),
      s('text', { x: label.x, y: label.y, 'text-anchor': 'middle' },
        entry.kind === 'morning' ? 'Check-in ' : 'Wrap-up ',
        s('tspan', { class: 'arc-time' }, entry.written.time)));
  });

  return s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': 'The sun’s path on this day' },
    s('defs', {}, s('linearGradient', { id: 'daylight', x1: 0, y1: 0, x2: 0, y2: 1 },
      s('stop', { class: 'daylight-top', offset: '0' }), s('stop', { class: 'daylight-low', offset: '1' }))),
    day && s('path', { class: 'arc-light', d: `${line(...day)}L${x(day[1])} ${horizon}L${x(day[0])} ${horizon}Z` }),
    s('rect', { class: 'arc-ground', x: 0, y: horizon, width, height: height - horizon }),
    nights.map((night) => s('path', { class: 'arc-night', d: line(...night) })),
    day && s('path', { class: passed === null ? 'arc-day' : 'arc-day ahead', d: line(...day) }),
    passed !== null && passed > day[0] && s('path', { class: 'arc-day', d: line(day[0], passed) }),
    s('path', { class: 'arc-horizon', d: `M0 ${horizon}H${width}` }),
    ticks.map((m) => s('text', { class: 'arc-tick', x: x(m), y: height - 10, 'text-anchor': 'middle' }, clock(m))),
    now !== null && s('circle', { class: above(now) >= 0 ? 'arc-sun' : 'arc-sun set', cx: x(now), cy: y(now), r: 13 }),
    dots);
}

function change(minutes) {
  const seconds = Math.round(Math.abs(minutes) * 60);
  if (seconds < 10) return 'about the same as the day before';
  const size = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  return `${size} ${minutes > 0 ? 'longer' : 'shorter'} than the day before`;
}

/** Sunrise, sunset and day length, with the arc and the day's entries on it. */
export function sunArc({ sun, now, morning, evening }) {
  const written = [morning, evening].filter(Boolean);
  const entries = written.filter((entry) => entry.written.minutes !== null);
  const later = written.filter((entry) => entry.written.minutes === null);
  const fact = (name, value, note) => h('div', {}, h('dt', {}, name), h('dd', {}, value, note && h('small', {}, note)));

  return h('section', { class: 'card sky', 'aria-label': 'Daylight' },
    h('dl', { class: 'sun-facts' },
      sun.state === 'normal' && fact('Sunrise', sun.sunrise.time),
      fact('Day length', sun.state === 'up' ? 'Sun up all day' : sun.state === 'down' ? 'No sunrise' : duration(sun.dayLength),
        sun.state === 'normal' && change(sun.change)),
      sun.state === 'normal' && fact('Sunset', sun.sunset.time)),
    drawn('arc', (width) => draw(width, { sun, now, entries })),
    later.map((entry) => h('p', { class: 'arc-later' },
      `${KIND[entry.kind]} added on ${shortDate(entry.written.date)}, so it is not on this day’s arc.`)));
}
