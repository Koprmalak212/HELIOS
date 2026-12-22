// Graphs of functions: "y = sin(x), x from -10 to 10", with more functions and a range for y on more lines.
import { calculator, readMeaning } from './calc.js';
import { compile, SourceError } from './formula.js';
import { AXIS, el, FONT, GRID, INK_3, label, numberText, px, SERIES, svg, ticksFor, tickText, widthOf } from './plot.js';
import { tr } from './i18n.js';

const MOST_FUNCTIONS = 6;
const FAR = 1e9;
const fail = (message) => { throw new SourceError(message); };

/** What comes after a title on the same line: a function, a number with a name, or a range. */
const AFTER_TITLE = /\s*(?:\p{L}[\p{L}\p{N}_]*\s*(?:\(\s*\p{L}[\p{L}\p{N}_]*\s*\))?\s*=|[xy]\s*(?:from\b|in\b|:))/iuy;
/**
 * The parts between commas, semicolons and new lines, as [{ text, row }] with the line each is on. The comma in max(x, 1),
 * in 2,5 and in a title are no end of a part.
 */
export function partsOf(source) {
  const text = source.replace(/^\s*graph:\s*/i, '');
  const parts = [{ text: '', row: 0 }];
  let depth = 0;
  let row = 0;
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at];
    const isInside = () => {
      if (depth || (letter === ',' && /^\d,\d$/.test(text.slice(at - 1, at + 2)))) return true;
      AFTER_TITLE.lastIndex = at + 1;
      return /^\s*title\s*:/i.test(parts.at(-1).text) && !AFTER_TITLE.test(text);
    };
    if (letter === '(') depth += 1;
    if (letter === ')') depth -= 1;
    if (letter === '\n') [depth, row] = [0, row + 1];
    if (letter === '\n' || ((letter === ',' || letter === ';') && !isInside())) parts.push({ text: '', row });
    else parts.at(-1).text += letter;
  }
  return parts.map((part) => ({ ...part, text: part.text.trim() })).filter(({ text: one }) => one && !one.startsWith('//'));
}

export const RANGE = /^([xy])\s*(?:from|:|in)\s*(.+?)\s*(?:\bto\b|\.\.+|…)\s*(.+)$/i;

/**
 * { functions: [{ name, at }], x: [from, to], y: [from, to] or null, title, sliders: [{ id, name, value, line }] }.
 * A slider is for a number with a name that the graph uses. Its `line` is null for a letter that has no number yet.
 *
 * Options: `first`, the line of the note where the source starts; `given`, what the graph uses from the lines above it,
 * as behind() gives it; `values`, other numbers for the sliders, by id; and `above`, the calculator of the note itself in
 * place of `given`. `graph.names` is what the note knows after the graph, and `graph.uses` what the graph has from above.
 * Throws a SourceError that says what is wrong.
 */
export function readGraph(source, { first = 0, given = [], values = {}, above = null } = {}) {
  const before = above ?? calculator();
  const names = before.copy();
  const sliders = [];
  const uses = new Set();
  const learn = (text, line, into = names) => {
    const meaning = readMeaning(text);
    const id = `${line} ${meaning.name}`;
    const learned = into.learn(meaning, { line, value: values[id] ?? null, isLoose: !above });
    if (learned.isNumber) sliders.push({ id, name: learned.name, value: learned.value, line });
    return learned;
  };
  for (const one of given) learn(one.source, one.line, before);
  const guess = (letter) => {
    const value = values[letter] ?? 1;
    names.names.set(letter, { name: letter, params: null, value, from: [], isGuess: true });
    sliders.push({ id: letter, name: letter, value, line: null });
  };

  const graph = { functions: [], x: [-10, 10], y: null, title: '', sliders, names, uses };
  const use = (meanings) => { for (const one of meanings) if (one === before.names.get(one.name)) uses.add(one); };
  const constant = (text) => {
    const { at, uses: own } = compile(text, { names: names.names });
    use([...own].map((one) => names.names.get(one)));
    if (!Number.isFinite(at())) fail(tr`“${text.trim()}” is not a number.`);
    return at();
  };
  const add = (name, text) => {
    const { at, uses: own } = compile(text, { params: ['x'], names: names.names, guess });
    use([...own].filter((one) => one !== 'x').map((one) => names.names.get(one)));
    graph.functions.push({ name, at: (x) => at([x]), hasX: own.has('x') });
  };
  for (const { text, row } of partsOf(source)) {
    const title = /^title\s*:\s*(.+)$/i.exec(text);
    const range = RANGE.exec(text);
    const named = /^(?:y|\p{L}[\p{L}\p{N}_]*\s*\(\s*x\s*\))\s*=\s*(.*)$/iu.exec(text);
    const meaning = readMeaning(text);
    if (title) [, graph.title] = title;
    else if (range) {
      const ends = [constant(range[2]), constant(range[3])];
      if (!(ends[0] < ends[1])) fail(tr`“${text}” should go from a smaller number to a larger one.`);
      if (Math.max(...ends.map(Math.abs)) > FAR || ends[1] - ends[0] < 1e-9) fail(tr`“${text}” is a range HELIOS cannot draw.`);
      graph[range[1].toLowerCase()] = ends;
    } else if (named) {
      add(text, named[1]);
      // f(x) can be used below it, and y is only this line.
      if (meaning?.params) learn(text, first + row);
    } else if (meaning && !meaning.params && meaning.name !== 'x') {
      use(learn(text, first + row).from);
    } else if (/=/.test(text)) fail(tr`“${text}” should start with y = or f(x) =.`);
    // "graph: sin(x)" without y = is clear enough.
    else add(`y = ${text}`, text);
  }
  if (!graph.functions.length) fail(tr`Write a formula, such as y = sin(x), x from -10 to 10.`);
  if (graph.functions.length > MOST_FUNCTIONS) fail(tr`A graph can have ${MOST_FUNCTIONS} functions at most.`);
  return graph;
}

/** A range for y in which the functions can be seen, also when one of them goes to infinity somewhere. */
export function heightFor(graph, [from, to]) {
  if (graph.y) return graph.y;
  const values = [];
  for (const { at } of graph.functions) for (let i = 0; i <= 400; i += 1) values.push(at(from + ((to - from) * i) / 400));
  const real = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!real.length) return [-1, 1];
  let [low, high] = [real[0], real.at(-1)];
  const [few, most] = [real[Math.floor(real.length * 0.06)], real[Math.floor(real.length * 0.94)]];
  if (high - low > 6 * (most - few) && most > few) [low, high] = [few - (most - few) * 0.5, most + (most - few) * 0.5];
  if (high - low < 1e-9 * Math.max(1, Math.abs(high))) [low, high] = [low - 1, high + 1];
  const air = (high - low) * 0.08;
  return [Math.max(-1e15, low - air), Math.min(1e15, high + air)];
}

const LEFT = 46;
const RIGHT = 12;
const TOP = 10;
const BOTTOM = 26;

/** Where a graph of this size has its plot, and the scales in it. */
export function frameOf(view, width, height) {
  const [w, high] = [width - LEFT - RIGHT, height - TOP - BOTTOM];
  return {
    left: LEFT, top: TOP, width: w, height: high,
    toX: (x) => ((x - view.x[0]) / (view.x[1] - view.x[0])) * w,
    toY: (y) => (1 - (y - view.y[0]) / (view.y[1] - view.y[0])) * high,
    fromX: (at) => view.x[0] + (at / w) * (view.x[1] - view.x[0]),
    fromY: (at) => view.y[0] + (1 - at / high) * (view.y[1] - view.y[0]),
  };
}

/** The line of a function as a path, with gaps where it has no value or jumps from one infinity to the other. */
function pathOf(at, view, frame) {
  const steps = Math.max(2, Math.round(frame.width));
  const span = view.y[1] - view.y[0];
  const height = (y) => px(Math.min(3 * frame.height, Math.max(-2 * frame.height, frame.toY(y))));
  let path = '';
  let last = null;
  for (let i = 0; i <= steps; i += 1) {
    const x = view.x[0] + ((view.x[1] - view.x[0]) * i) / steps;
    const y = at(x);
    if (!Number.isFinite(y)) {
      last = null;
      continue;
    }
    // Between two points far apart: does it go there, or away over one edge and back over the other?
    const isGap = last !== null && Math.abs(y - last.y) > span && Math.sign(y - (view.y[0] + span / 2)) !== Math.sign(last.y - (view.y[0] + span / 2))
      && !isBetween(at, last.x, x, last.y, y);
    path += `${last === null || isGap ? 'M' : 'L'}${px(frame.toX(x))} ${height(y)}`;
    last = { x, y };
  }
  return path;
}
/** Whether a steep piece really passes through the middle, as x^9 does and 1/x does not. */
function isBetween(at, from, to, a, b) {
  let [left, right] = [from, to];
  const isUp = b > a;
  for (let i = 0; i < 30; i += 1) {
    const middle = (left + right) / 2;
    const y = at(middle);
    if (!Number.isFinite(y)) return false;
    if (y > Math.max(a, b) || y < Math.min(a, b)) return false;
    if ((y - a > b - y) === isUp) right = middle;
    else left = middle;
  }
  return Math.abs(at(right) - at(left)) < Math.abs(b - a) / 2;
}

/** The picture of a graph for a part of the plane: view = { x: [from, to], y: [from, to] }. */
export function graphSvg(graph, view, width, height) {
  const frame = frameOf(view, width, height);
  const across = ticksFor(...view.x, Math.max(2, frame.width / 80));
  const down = ticksFor(...view.y, Math.max(2, frame.height / 48));
  const zero = { x: frame.toX(0), y: frame.toY(0) };
  const largest = ({ ticks }) => Math.max(...ticks.map(Math.abs));
  const inside = (at, size) => at >= 0 && at <= size;
  const line = (x1, y1, x2, y2, stroke) => el('line', { x1: px(x1), y1: px(y1), x2: px(x2), y2: px(y2), stroke, 'stroke-width': 1 });
  const name = tr`Graph of ${graph.functions.map((one) => one.name).join(tr` and `)}, x from ${numberText(view.x[0])} to ${numberText(view.x[1])}`;
  return svg(width, height, graph.title ? `${graph.title}. ${name}` : name,
    // A picture in the picture cuts off what is outside it.
    el('svg', { x: frame.left, y: frame.top, width: px(frame.width), height: px(frame.height) },
      across.ticks.map((x) => line(frame.toX(x), 0, frame.toX(x), frame.height, GRID)),
      down.ticks.map((y) => line(0, frame.toY(y), frame.width, frame.toY(y), GRID)),
      inside(zero.x, frame.width) && line(zero.x, 0, zero.x, frame.height, AXIS),
      inside(zero.y, frame.height) && line(0, zero.y, frame.width, zero.y, AXIS),
      graph.functions.map(({ at }, i) => el('path', { d: pathOf(at, view, frame), fill: 'none', stroke: SERIES[i], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }))),
    across.ticks.filter((x) => inside(frame.toX(x), frame.width)).map((x) => {
      const text = tickText(x, across.step, largest(across));
      const half = widthOf(text) / 2;
      return label(text, Math.min(width - half - 1, frame.left + frame.toX(x)), height - 8, { 'text-anchor': 'middle', fill: INK_3 });
    }),
    down.ticks.filter((y) => inside(frame.toY(y), frame.height)).map((y) => label(tickText(y, down.step, largest(down)), frame.left - 8, frame.top + frame.toY(y) + FONT / 3, { 'text-anchor': 'end', fill: INK_3 })));
}

/** Some of its points, for a table. */
export function pointsOf(graph, [from, to], count = 11) {
  const { ticks } = ticksFor(from, to, count - 1);
  return ticks.map((x) => [x, ...graph.functions.map(({ at }) => {
    const y = at(x);
    return Number.isFinite(y) ? y : null;
  })]);
}
