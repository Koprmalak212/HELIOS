// Draws the charts of chart.js: bars, lines, points and pies, as a tree of SVG (see plot.js).
import { MOST_BARS } from './chart.js';
import { AXIS, el, FONT, GRID, INK_3, label, numberText, px, SERIES, shorten, SURFACE, svg, ticksFor, tickText, widthOf } from './plot.js';
import { tr } from './i18n.js';

/** Parts of a pie. With more, the smallest ones together are one part. */
const MOST_SLICES = 6;

const KIND = { bar: tr`Bar chart`, line: tr`Line chart`, scatter: tr`Scatter chart`, pie: tr`Pie chart` };
export const chartName = ({ type, title, names, series }) => `${KIND[type]}${title ? `: ${title}` : ''}. ${series.map((one) => one.name).join(', ')}, ${names.length === 1 ? tr`1 row` : tr`${names.length} rows`}`;

const line = (x1, y1, x2, y2, stroke) => el('line', { x1: px(x1), y1: px(y1), x2: px(x2), y2: px(y2), stroke, 'stroke-width': 1 });
const valuesIn = ({ series }) => series.flatMap((one) => one.values).filter((value) => value !== null);

/** A bar with round corners where the number is, and square ones on the line it stands on. */
function barPath(x, y, width, height, end) {
  const r = Math.min(4, width / 2, height / 2);
  const [right, bottom] = [x + width, y + height];
  const [tl, tr, br, bl] = { up: [1, 1, 0, 0], down: [0, 0, 1, 1], right: [0, 1, 1, 0], left: [1, 0, 0, 1] }[end].map((on) => on * r);
  const corner = (size, ...by) => (size ? `q${by.map((one) => px(one * size)).join(' ')}` : '');
  return `M${px(x + tl)} ${px(y)}H${px(right - tr)}${corner(tr, 1, 0, 1, 1)}V${px(bottom - br)}${corner(br, 0, 1, -1, 1)}H${px(x + bl)}${corner(bl, -1, 0, -1, -1)}V${px(y + tl)}${corner(tl, 0, -1, 1, -1)}Z`;
}

/** From which number to which an axis goes. Bars stand on zero; a line may start higher, when all of it is far from zero. */
function scaleFor(values, size, hasZero) {
  let [low, high] = [Infinity, -Infinity];
  for (const value of values) [low, high] = [Math.min(low, value), Math.max(high, value)];
  const span = high - low;
  if (hasZero || (low > 0 && low < span * 2)) low = Math.min(0, low);
  if (hasZero || (high < 0 && -high < span * 2)) high = Math.max(0, high);
  if (low === high) [low, high] = low === 0 ? [0, 1] : [low - Math.abs(low) * 0.1, high + Math.abs(high) * 0.1];
  const rough = ticksFor(low, high, Math.max(2, size / 48)).step;
  // Half a star does not exist.
  const step = rough < 1 && values.every(Number.isInteger) ? 1 : rough;
  const [from, to] = [Math.floor(low / step + 1e-9) * step, Math.ceil(high / step - 1e-9) * step];
  const { ticks } = ticksFor(from, to, (to - from) / step);
  const largest = Math.max(...ticks.map(Math.abs));
  return { ticks, text: (tick) => tickText(tick, step, largest), at: (value) => (value - from) / (to - from) };
}
const widestTick = (scale) => Math.max(...scale.ticks.map((tick) => widthOf(scale.text(tick))));
/** The lines behind the marks with their numbers, for an axis that goes up. */
const rowsOf = (scale, y, left, width) => scale.ticks.map((tick) => [
  line(left, y(tick), width - 4, y(tick), tick === 0 ? AXIS : GRID), label(scale.text(tick), left - 8, y(tick) + FONT / 3, { 'text-anchor': 'end', fill: INK_3 }),
]);

function columns(data, width) {
  const { names, series } = data;
  const height = 280;
  const plot = { top: 18, height: height - 18 - 28 };
  const scale = scaleFor(valuesIn(data), plot.height, true);
  const left = widestTick(scale) + 14;
  const band = (width - left - 4) / names.length;
  const y = (value) => plot.top + (1 - scale.at(value)) * plot.height;
  const thick = Math.max(1, Math.min(24, (band * 0.72) / series.length - 2));
  const group = (thick + 2) * series.length - 2;
  const isLabelled = series.length === 1 && band >= Math.max(...series[0].values.map((value) => widthOf(numberText(value)))) + 4;
  const marks = [];
  const hits = names.map((name, i) => {
    const middle = left + band * (i + 0.5);
    series.forEach(({ values }, n) => {
      const value = values[i];
      if (value === null) return;
      if (value) marks.push(el('path', { d: barPath(middle - group / 2 + n * (thick + 2), Math.min(y(value), y(0)), thick, Math.max(1, Math.abs(y(value) - y(0))), value > 0 ? 'up' : 'down'), fill: SERIES[n], 'data-hit': i }));
      if (isLabelled) marks.push(label(numberText(value), middle, value < 0 ? y(value) + 14 : y(value) - 6, { 'text-anchor': 'middle' }));
    });
    return { title: name, lines: series.map(({ name: of, values }, n) => ({ name: of, color: SERIES[n], value: values[i] })), x: middle, y: plot.top, box: [left + band * i, plot.top, band, plot.height] };
  });
  // Names that do not all fit: as many as do.
  const every = Math.ceil(30 / band);
  return { height, hits, children: [
    rowsOf(scale, y, left, width), marks,
    names.map((name, i) => (i % every ? null : label(shorten(name, band * every - 4), left + band * (i + 0.5), height - 10, { 'text-anchor': 'middle' }))),
  ] };
}

/** Bars that lie down, for names that need the room. */
function lyingBars(data, width) {
  const { names, series } = data;
  const left = Math.min(width * 0.38, Math.max(...names.map((name) => widthOf(name))) + 14);
  const thick = Math.min(18, Math.max(8, 20 - series.length * 2));
  const band = (thick + 2) * series.length + 12;
  const height = band * names.length + 30;
  const isLabelled = series.length === 1;
  const room = width - left - (isLabelled ? Math.max(...series[0].values.map((value) => widthOf(numberText(value)))) + 14 : 12);
  const scale = scaleFor(valuesIn(data), room * 0.6, true);
  const x = (value) => left + scale.at(value) * room;
  const marks = [];
  const hits = names.map((name, i) => {
    const top = band * i + 6;
    series.forEach(({ values }, n) => {
      const value = values[i];
      const at = top + n * (thick + 2);
      if (value === null) return;
      if (value) marks.push(el('path', { d: barPath(Math.min(x(value), x(0)), at, Math.max(1, Math.abs(x(value) - x(0))), thick, value > 0 ? 'right' : 'left'), fill: SERIES[n], 'data-hit': i }));
      if (isLabelled) marks.push(label(numberText(value), Math.max(x(value), x(0)) + 6, at + thick / 2 + FONT / 3));
    });
    const longest = Math.max(0, ...series.map(({ values }) => values[i] ?? 0));
    return { title: name, lines: series.map(({ name: of, values }, n) => ({ name: of, color: SERIES[n], value: values[i] })), x: x(longest), y: top, box: [0, band * i, width, band] };
  });
  return { height, hits, children: [
    scale.ticks.map((tick) => [line(x(tick), 0, x(tick), height - 26, tick === 0 ? AXIS : GRID), label(scale.text(tick), x(tick), height - 10, { 'text-anchor': 'middle', fill: INK_3 })]),
    marks,
    names.map((name, i) => label(shorten(name, left - 14), left - 10, band * i + 6 + (band - 14) / 2 + FONT / 3, { 'text-anchor': 'end' })),
  ] };
}

/** Columns, or bars that lie down when their names need the room. */
function bars(data, width) {
  const { names, series } = data;
  const isDown = names.length * series.length <= MOST_BARS && names.some((name) => widthOf(name) > (width - 60) / names.length - 6);
  return isDown ? lyingBars(data, width) : columns(data, width);
}

function lines(data, width) {
  const { names, series } = data;
  const height = 280;
  const plot = { top: 14, height: height - 14 - 28 };
  const scale = scaleFor(valuesIn(data), plot.height, false);
  const left = widestTick(scale) + 14;
  const room = width - left - 16;
  const x = (i) => left + (names.length > 1 ? (i / (names.length - 1)) * room : room / 2);
  const y = (value) => plot.top + (1 - scale.at(value)) * plot.height;
  const marks = series.map(({ values }, n) => {
    let path = '';
    const dots = [];
    values.forEach((value, i) => {
      if (value === null) return;
      const isFirst = (values[i - 1] ?? null) === null;
      path += `${isFirst ? 'M' : 'L'}${px(x(i))} ${px(y(value))}`;
      // A number between two empty places would not show as a line. With few numbers, all of them are dots.
      if (names.length <= 12 || i === values.length - 1 || (isFirst && (values[i + 1] ?? null) === null)) dots.push(el('circle', { cx: px(x(i)), cy: px(y(value)), r: 4, fill: SERIES[n], stroke: SURFACE, 'stroke-width': 2 }));
    });
    return [el('path', { d: path, fill: 'none', stroke: SERIES[n], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }), dots];
  });
  const widest = Math.max(...names.map((name) => Math.min(110, widthOf(name)))) + 14;
  const least = (widest * names.length) / Math.max(1, room);
  const every = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((one) => one >= least) ?? Math.ceil(least);
  const band = names.length > 1 ? room / (names.length - 1) : room;
  return { height, hasCross: true, hits: names.map((name, i) => ({
    title: name, lines: series.map(({ name: of, values }, n) => ({ name: of, color: SERIES[n], value: values[i] })), x: x(i), y: plot.top, box: [x(i) - band / 2, plot.top, band, plot.height],
  })), children: [
    rowsOf(scale, y, left, width), marks,
    names.map((name, i) => {
      if (i % every) return null;
      const text = shorten(name, 110);
      const half = widthOf(text) / 2;
      return label(text, Math.min(width - half - 1, Math.max(half, x(i))), height - 10, { 'text-anchor': 'middle' });
    }),
  ] };
}

/** Points of different series have different forms too, because any two of them can lie next to each other. */
const SHAPES = [
  (x, y) => `M${px(x - 4.5)} ${px(y)}a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0z`, (x, y) => `M${px(x - 4)} ${px(y - 4)}h8v8h-8z`,
  (x, y) => `M${px(x)} ${px(y - 5.5)}l5.5 10h-11z`, (x, y) => `M${px(x)} ${px(y - 6)}l6 6l-6 6l-6 -6z`,
];
const shapeAt = (n, x, y, attrs) => el('path', { d: SHAPES[n % SHAPES.length](x, y), fill: SERIES[n], ...attrs });

function scatter(data, width) {
  const { names, series, xs, first } = data;
  const height = first ? 310 : 292;
  const plot = { top: 14, height: 250 };
  const scale = scaleFor(valuesIn(data), plot.height, false);
  const left = widestTick(scale) + 14;
  const room = width - left - 16;
  const across = scaleFor(xs.filter((x) => x !== null), room * 0.6, false);
  const x = (value) => left + across.at(value) * room;
  const y = (value) => plot.top + (1 - scale.at(value)) * plot.height;
  const marks = [];
  const hits = [];
  xs.forEach((value, i) => series.forEach(({ name, values }, n) => {
    if (value === null || values[i] === null) return;
    marks.push(shapeAt(n, x(value), y(values[i]), { stroke: SURFACE, 'stroke-width': 1.5, 'data-hit': hits.length }));
    hits.push({ title: `${first || 'x'}: ${names[i]}`, lines: [{ name, color: SERIES[n], value: values[i] }], x: x(value), y: y(values[i]), isPoint: true });
  }));
  return { height, hits, children: [
    rowsOf(scale, y, left, width),
    across.ticks.map((tick) => [line(x(tick), plot.top, x(tick), plot.top + plot.height, tick === 0 ? AXIS : GRID), label(across.text(tick), x(tick), plot.top + plot.height + 18, { 'text-anchor': 'middle', fill: INK_3 })]),
    marks,
    first && label(shorten(first, room), left + room / 2, height - 8, { 'text-anchor': 'middle' }),
  ] };
}

function pie(data, width) {
  const all = data.names.map((name, i) => ({ name, value: data.series[0].values[i] ?? 0 })).filter((one) => one.value > 0).sort((a, b) => b.value - a.value);
  const rest = all.length > MOST_SLICES ? all.slice(MOST_SLICES - 1) : [];
  const slices = rest.length ? [...all.slice(0, MOST_SLICES - 1), { name: tr`${rest.length} others`, value: rest.reduce((sum, one) => sum + one.value, 0) }] : all;
  const total = slices.reduce((sum, one) => sum + one.value, 0);
  const isNarrow = width < 420;
  const r = isNarrow ? Math.min(100, width / 2 - 10) : 110;
  const [cx, cy] = [isNarrow ? width / 2 : r + 8, r + 8];
  // The names stand next to the circle, or under it, and say what each part is.
  const listed = isNarrow ? { x: 0, y: cy + r + 30 } : { x: cx + r + 36, y: cy - (slices.length * 26) / 2 + 17 };
  const height = isNarrow ? listed.y + slices.length * 26 - 12 : 2 * r + 16;
  const point = (at, size = r) => [cx + Math.cos(at) * size, cy + Math.sin(at) * size];
  const share = (value) => `${((value / total) * 100).toLocaleString('en', { maximumFractionDigits: value / total < 0.1 ? 1 : 0 })}%`;
  const marks = [];
  let angle = -Math.PI / 2;
  const hits = slices.map(({ name, value }, i) => {
    const from = angle;
    angle += (value / total) * 2 * Math.PI;
    const [a, b] = [point(from), point(angle)];
    const shape = { fill: SERIES[i], stroke: SURFACE, 'stroke-width': 2, 'stroke-linejoin': 'round', 'data-hit': i };
    marks.push(slices.length === 1 ? el('circle', { cx: px(cx), cy: px(cy), r: px(r), ...shape })
      : el('path', { d: `M${px(cx)} ${px(cy)}L${px(a[0])} ${px(a[1])}A${px(r)} ${px(r)} 0 ${angle - from > Math.PI ? 1 : 0} 1 ${px(b[0])} ${px(b[1])}Z`, ...shape }));
    const [x, y] = point((from + angle) / 2, r * 0.66);
    return { title: name, lines: [{ name: share(value), color: SERIES[i], value }], x, y, slice: { cx, cy, r, from: from + Math.PI / 2, to: angle + Math.PI / 2 }, box: [listed.x, listed.y + i * 26 - 17, width - listed.x, 26] };
  });
  return { height, hits, children: [marks, slices.map(({ name, value }, i) => {
    const number = `${numberText(value)} · ${share(value)}`;
    const own = shorten(name, Math.max(40, width - listed.x - 36 - widthOf(number)));
    return [el('rect', { x: px(listed.x), y: px(listed.y + i * 26 - 10), width: 12, height: 12, rx: 3, fill: SERIES[i] }),
      label(own, listed.x + 20, listed.y + i * 26), label(number, width - 2, listed.y + i * 26, { 'text-anchor': 'end', fill: INK_3 })];
  })] };
}

/**
 * A chart of this width: { svg, hits, legend, hasCross }. `hits` are the places that tell something when you point at
 * them, each with its title, its lines [{ name, color, value }] and where it is. The marks of hit 3 have data-hit="3".
 */
export function drawChart(data, width) {
  const { children, height, hits, hasCross = false } = { bar: bars, line: lines, scatter, pie }[data.type](data, width);
  const marks = { line: (n) => el('path', { d: 'M1 7h12', stroke: SERIES[n], 'stroke-width': 2, 'stroke-linecap': 'round' }), scatter: (n) => shapeAt(n, 7, 7) };
  const markOf = marks[data.type] ?? ((n) => el('rect', { x: 1, y: 1, width: 12, height: 12, rx: 3, fill: SERIES[n] }));
  return {
    hits, hasCross,
    svg: svg(width, height, chartName(data), children.flat(Infinity)),
    /** What each colour is, with two series or more: { name, mark } with the mark as an SVG of 14 by 14. */
    legend: data.type === 'pie' || data.series.length < 2 ? [] : data.series.map(({ name }, n) => ({ name, mark: el('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': 'true' }, markOf(n)) })),
  };
}

/** Which hit is at this place, or -1. A point has room around it, so that it can be reached with a finger too. */
export function hitAt(drawn, x, y) {
  const { hits } = drawn;
  if (hits[0]?.isPoint) {
    let [nearest, distance] = [-1, 24];
    hits.forEach((hit, i) => {
      const far = Math.hypot(hit.x - x, hit.y - y);
      if (far < distance) [nearest, distance] = [i, far];
    });
    return nearest;
  }
  return hits.findIndex(({ box, slice }) => {
    if (x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3]) return true;
    if (!slice || Math.hypot(x - slice.cx, y - slice.cy) > slice.r) return false;
    const angle = (Math.atan2(y - slice.cy, x - slice.cx) + Math.PI * 2.5) % (Math.PI * 2);
    return angle >= slice.from && angle <= slice.to;
  });
}
