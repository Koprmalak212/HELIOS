import { drawn, h, s } from './dom.js';
import { duration, MOOD, RATING, shortDate } from './format.js';
import { icon, star } from './ui.js';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SERIES = [['mood', 'Mood'], ['energy', 'Energy']];
const HEIGHT = 260;
const one = (number) => number.toFixed(1);

/** A chart with a tooltip over it, and the same numbers as a table below it. */
function figure({ legend, draw, table }) {
  const tip = h('div', { class: 'tip', hidden: true });
  const show = (x, y, title, rows) => {
    tip.replaceChildren(h('strong', {}, title), ...rows.map(([key, value, name]) => h('span', {}, key && h('i', { class: `key ${key}` }), h('b', {}, value), ` ${name}`)));
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    const room = tip.parentElement.clientWidth;
    tip.style.left = `${Math.min(Math.max(x, half), room - half)}px`;
    tip.style.top = `${y}px`;
  };
  const hide = () => { tip.hidden = true; };
  return h('div', {},
    legend && h('p', { class: 'legend' }, legend),
    h('div', { class: 'chart' }, drawn('chart-canvas', (width) => {
      hide();
      return draw(width, { show, hide });
    }), tip),
    h('details', {}, h('summary', {}, icon('next', 18), 'Show as table'), h('div', { class: 'table-scroll' }, table)));
}

const table = (caption, head, rows) => h('table', {},
  h('caption', {}, caption),
  h('thead', {}, h('tr', {}, head.map((cell) => h('th', { scope: 'col' }, cell)))),
  h('tbody', {}, rows.map(([first, ...cells]) => h('tr', {}, h('th', { scope: 'row' }, first), cells.map((cell) => h('td', {}, cell))))));

/** Horizontal lines with a label at 1 to 5. */
const scoreLines = (y, left, width) => [1, 2, 3, 4, 5].map((score) => [
  s('path', { class: 'grid', d: `M${left} ${y(score)}H${width}` }),
  s('text', { class: 'axis', x: left - 10, y: y(score) + 4, 'text-anchor': 'end' }, String(score)),
]);

/** A bar that is rounded at the top and square on the baseline. */
const bar = (x, top, width, base) => {
  const r = Math.min(4, width / 2, base - top);
  return `M${x} ${base}V${top + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${base}Z`;
};

/** The last 30 days as a constellation: a star per rated day, higher for a better one, joined to the day before. */
export function monthChart(days, { best, worst }) {
  const said = (day) => (day.rating ? `${RATING[day.rating - 1]}, ${day.rating} of 5` : day.written ? 'Written, not rated' : 'Nothing written');
  let tapped;
  return figure({
    legend: days.some((day) => day.written && !day.rating)
      && h('span', { class: 'legend-written' }, star(0, 22), 'Written, not rated'),
    table: table('Rating of the last 30 days', ['Day', 'Rating'],
      days.toReversed().map((day) => [h('a', { href: `/day/${day.date}` }, shortDate(day.date)), said(day)])),
    draw: (width, { show, hide }) => {
      const left = 48;
      const base = HEIGHT - 30;
      const slot = (width - left) / days.length;
      const x = (index) => left + slot * (index + 0.5);
      const y = (rating) => base - 26 - ((rating - 1) / 4) * (base - 62);
      const size = width < 560 ? 20 : 34;

      return s('svg', { width, height: HEIGHT, role: 'group', 'aria-label': 'Rating of each of the last 30 days. The table below has the same days.' },
        [1, 2, 3, 4, 5].map((rating) => [
          s('path', { class: 'grid', d: `M${left} ${y(rating)}H${width}` }),
          s('text', { class: 'axis', x: 0, y: y(rating) + 4 }, RATING[rating - 1]),
        ]),
        s('path', { class: 'joined', d: days.map((day, index) => {
          const before = days[index - 1];
          return day.rating && before?.rating ? `M${x(index - 1)} ${y(before.rating)}L${x(index)} ${y(day.rating)}` : '';
        }).join('') }),
        days.map((day, index) => {
          const shape = star(day.rating ?? 0, day.rating ? size : size * 0.6);
          const half = shape.getAttribute('width') / 2;
          const middle = day.rating ? y(day.rating) : base;
          shape.setAttribute('x', x(index) - half);
          shape.setAttribute('y', middle - half);
          const name = day.date === best?.date ? 'Best' : day.date === worst?.date && 'Hardest';
          const open = (...more) => show(x(index), middle - half - 4, shortDate(day.date), [[null, said(day), ''], ...more]);
          return s('a', {
            href: `/day/${day.date}`,
            class: day.written && !day.rating ? 'mark written' : 'mark',
            'aria-label': `${shortDate(day.date)}: ${said(day)}`,
            onpointerenter: () => open(),
            onpointerleave: hide,
            // The days are narrower than a finger, so a first tap only says which one it is.
            onclick: (event) => {
              if (event.pointerType !== 'touch' || tapped === day.date) return;
              event.preventDefault();
              tapped = day.date;
              open([null, '', 'Tap again to open']);
            },
          },
          s('rect', { class: 'hit', x: x(index) - slot / 2 + 1, y: 1, width: slot - 2, height: base + 10, rx: 4 }),
          shape,
          name && s('text', {
            class: 'named', x: Math.min(x(index), width - 26), y: middle + (name === 'Best' ? -half - 4 : half + 14), 'text-anchor': 'middle',
          }, name));
        }),
        // Every week, or every other week where the dates would touch.
        days.map((day, index) => (days.length - 1 - index) % (slot * 7 < 54 ? 14 : 7) === 0 && s('text', {
          class: 'axis', x: Math.min(x(index), width - 20), y: HEIGHT - 2, 'text-anchor': 'middle',
        }, index === days.length - 1 ? 'Today' : shortDate(day.date).split(' ').slice(1).join(' '))));
    },
  });
}

/** Average mood and energy for each day of the week. */
export function weekdayChart(weekdays) {
  return figure({
    legend: SERIES.map(([key, name]) => h('span', {}, h('i', { class: `key ${key}` }), name)),
    table: table('Average score by weekday', ['Day', 'Mood', 'Energy', 'Check-ins'],
      weekdays.map((day, index) => [WEEKDAYS[index], day.count ? one(day.mood) : '–', day.count ? one(day.energy) : '–', String(day.count)])),
    draw: (width, { show, hide }) => {
      const left = 26;
      const base = HEIGHT - 30;
      const y = (score) => base - (score / 5) * (base - 12);
      const slot = (width - left) / 7;
      const thick = Math.min(20, (slot - 12) / 2);
      return s('svg', { width, height: HEIGHT, role: 'img', 'aria-label': 'Bar chart of average mood and energy by weekday. The table below has the same numbers.' },
        scoreLines(y, left, width),
        s('path', { class: 'baseline', d: `M${left} ${base}H${width}` }),
        weekdays.map((day, index) => {
          const middle = left + slot * (index + 0.5);
          const open = () => show(middle, y(Math.max(day.mood ?? 0, day.energy ?? 0)) - 10, WEEKDAYS[index], day.count
            ? [...SERIES.map(([key, name]) => [key, one(day[key]), name.toLowerCase()]), [null, String(day.count), day.count === 1 ? 'check-in' : 'check-ins']]
            : [[null, 'No', 'check-ins yet']]);
          return s('g', { class: 'mark', onpointerenter: open, onpointerdown: open, onpointerleave: hide },
            s('rect', { class: 'hit', x: middle - slot / 2, y: 0, width: slot, height: HEIGHT }),
            day.count > 0 && SERIES.map(([key], position) => s('path', {
              class: `fill-${key}`, d: bar(position ? middle + 1 : middle - 1 - thick, y(day[key]), thick, base),
            })),
            s('text', { class: 'axis', x: middle, y: HEIGHT - 8, 'text-anchor': 'middle' }, WEEKDAYS[index].slice(0, width < 420 ? 2 : 3)));
        }));
    },
  });
}

/** Round steps for a day-length axis, in minutes. */
function ticks(min, max, count) {
  const step = [10, 15, 30, 60, 120, 180, 240].find((size) => (max - min) / size <= count) ?? 360;
  const first = Math.floor(min / step) * step;
  const last = Math.max(Math.ceil(max / step) * step, first + step);
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, index) => first + index * step);
}

/** One dot per check-in: how long the day was, and the mood that morning. */
export function daylightChart(points, open) {
  return figure({
    table: table('Mood and day length', ['Day', 'Day length', 'Mood'],
      points.toReversed().map((point) => [h('a', { href: `/day/${point.date}` }, shortDate(point.date)), duration(point.dayLength), `${point.mood}, ${MOOD[point.mood - 1]}`])),
    draw: (width, { show, hide }) => {
      const left = 26;
      const base = HEIGHT - 46;
      const lengths = points.map((point) => point.dayLength);
      const steps = ticks(Math.min(...lengths), Math.max(...lengths), width < 420 ? 4 : 6);
      const [first, last] = [steps[0], steps.at(-1)];
      const y = (score) => base - 14 - ((score - 1) / 4) * (base - 30);
      const x = (minutes) => left + 14 + ((minutes - first) / (last - first)) * (width - left - 36);
      const focus = s('circle', { class: 'dot-focus', r: 9, hidden: true });
      const nearest = (event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const distance = (point) => Math.hypot(x(point.dayLength) - (event.clientX - box.left), y(point.mood) - (event.clientY - box.top));
        const point = points.reduce((a, b) => (distance(b) < distance(a) ? b : a));
        return distance(point) < 28 ? point : null;
      };
      const leave = () => {
        hide();
        focus.setAttribute('visibility', 'hidden');
      };
      leave();
      return s('svg', {
        class: 'scatter', width, height: HEIGHT, role: 'img',
        'aria-label': 'Scatter plot of mood against day length. The table below has the same numbers.',
        onpointermove: (event) => {
          const point = nearest(event);
          event.currentTarget.classList.toggle('on-dot', Boolean(point));
          if (!point) return leave();
          focus.setAttribute('cx', x(point.dayLength));
          focus.setAttribute('cy', y(point.mood));
          focus.setAttribute('visibility', 'visible');
          show(x(point.dayLength), y(point.mood) - 14, shortDate(point.date),
            [['mood', MOOD[point.mood - 1], `mood, ${point.mood} of 5`], [null, duration(point.dayLength), 'of daylight']]);
        },
        onpointerleave: leave,
        onclick: (event) => {
          const point = nearest(event);
          if (point) open(point.date);
        },
      },
      s('rect', { class: 'hit', x: 0, y: 0, width, height: HEIGHT }),
      scoreLines(y, left, width),
      steps.map((minutes) => s('text', { class: 'axis', x: x(minutes), y: base + 18, 'text-anchor': 'middle' },
        `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60}` : ''}`)),
      s('text', { class: 'axis', x: left + (width - left) / 2, y: HEIGHT - 6, 'text-anchor': 'middle' }, 'Length of the day'),
      points.map((point) => s('circle', { class: 'dot', cx: x(point.dayLength), cy: y(point.mood), r: 5 })),
      focus);
    },
  });
}
