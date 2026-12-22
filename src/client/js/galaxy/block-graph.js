import { frameOf, graphSvg, heightFor, pointsOf, readGraph } from '../../../shared/graph.js';
import { el, numberText, SERIES } from '../../../shared/plot.js';
import { h, s } from '../dom.js';
import { icon } from '../ui.js';
import { problem } from './blocks.js';
import { legend, nodeOf, numbers, onWidth, readout } from './block-plot.js';
import { tr } from '../../../shared/i18n.js';

const HEIGHT = 320;
const LEAST = 1e-6;
const MOST = 1e9;
const STEP = 1.5;

/** A slider goes as far as 1, 10, 100 and so on, in a hundred steps to each side or in finer ones for a number with decimals. */
function rangeFor(value) {
  const size = Math.abs(value);
  const most = size > 0 && size < 1 ? 1 : Math.max(10, 10 ** Math.ceil(Math.log10(size || 1)));
  const decimals = /\.(\d+)$/.exec(String(value))?.[1].length ?? 0;
  return { most, step: Math.min(most / 100, 10 ** -decimals) };
}

/**
 * A slider for each number with a name that the graph uses. The graph follows while one moves, and when it is let go the
 * number is written in the note, so everything else that uses it follows too.
 */
function slidersOf(onMove, onSet) {
  const list = h('div', { class: 'drawn-sliders' });
  const rows = new Map(); // id → its input and the number next to it
  const textOf = (value) => numberText(value).replace('-', '−');
  // One that comes back to where it was tells nothing else about it.
  for (const name of ['pointerup', 'pointercancel', 'focusout']) list.addEventListener(name, () => { self.isHeld = false; });
  const self = {
    list,
    /** Whether somebody is moving one now. */
    isHeld: false,
    show(sliders) {
      const keys = sliders.map(({ name }, i) => `${name} ${sliders.slice(0, i).filter((one) => one.name === name).length}`);
      for (const [key, { row }] of rows) {
        if (keys.includes(key)) continue;
        row.remove();
        rows.delete(key);
      }
      sliders.forEach((slider, i) => {
        if (!rows.has(keys[i])) {
          const { most, step } = rangeFor(slider.value);
          const number = h('output', {}, textOf(slider.value));
          const one = { slider, number };
          one.input = h('input', {
            type: 'range', min: -most, max: most, step, 'aria-label': slider.name,
            oninput: () => {
              self.isHeld = true;
              number.textContent = textOf(one.input.valueAsNumber);
              onMove(one.slider, one.input.valueAsNumber);
            },
            onchange: () => {
              self.isHeld = false;
              onSet(one.slider, one.input.valueAsNumber);
            },
          });
          one.row = h('label', {}, h('span', {}, slider.name), one.input, number);
          rows.set(keys[i], one);
          list.append(one.row);
        }
        const one = rows.get(keys[i]);
        one.slider = slider;
        if (self.isHeld) return;
        const { most, step } = rangeFor(slider.value);
        // A number that was typed may be further away, or finer, than the slider could go.
        if (most > Number(one.input.max)) Object.assign(one.input, { min: -most, max: most });
        if (step < Number(one.input.step)) one.input.step = step;
        one.input.value = slider.value;
        one.number.textContent = textOf(slider.value);
      });
      list.hidden = !sliders.length;
    },
  };
  return self;
}

/**
 * A graph you can move and zoom: by dragging, with two fingers, with Ctrl and the wheel, with the buttons and the keys.
 * Gives a function that draws it again with other numbers, and tells whether it could.
 */
export function draw(node, attrs, { setNumber }) {
  let { source, line, first, given } = attrs;
  let set = setNumber;
  let values = {};
  let graph;
  try {
    graph = readGraph(source, { first, given });
  } catch (error) {
    node.replaceChildren(problem('graph', source, error.message));
    return undefined;
  }
  let home = { x: graph.x, y: heightFor(graph, graph.x) };
  let view = home;
  let width = 0;
  let frame = null;
  let timer = null;
  const picture = h('div', { class: 'drawn-picture', 'aria-hidden': 'true' });
  const tip = readout(() => width);
  const box = h('div', {
    class: 'drawn-plot graph-plot', tabindex: 0, role: 'group',
    'aria-label': tr`Graph of ${graph.functions.map((one) => one.name).join(tr` and `)}. Arrow keys move it, plus and minus zoom, and 0 goes back.`,
  }, picture, tip.nodes);
  const numbersBelow = numbers(() => ({ head: ['x', ...graph.functions.map((one) => one.name)], rows: pointsOf(graph, view.x).map((row) => row.map(numberText)) }));
  const reset = h('button', { type: 'button', class: 'button text', hidden: true, onclick: () => show(home) }, tr`Reset`);

  const sliders = slidersOf((slider, value) => {
    values = { ...values, [slider.id]: value };
    again();
  }, (slider, value) => {
    values = { ...values, [slider.id]: value };
    // In a note that you can only read, the number changes here alone.
    if (!set?.({ line: slider.line ?? line, name: slider.name, value, isNew: slider.line === null })) again();
  });
  /** Other numbers, in the same view as long as the graph can be seen in it. */
  function again() {
    try {
      graph = readGraph(source, { first, given, values });
    } catch {
      return false; // A range that is none with these numbers.
    }
    sliders.show(graph.sliders);
    if (!sliders.isHeld) {
      const fitting = heightFor(graph, graph.x);
      const size = ([from, to]) => to - from;
      const isSeen = fitting[0] < home.y[1] && fitting[1] > home.y[0] && size(fitting) < 4 * size(home.y) && size(home.y) < 4 * size(fitting);
      const isSame = graph.x.every((one, i) => one === home.x[i]);
      if (!isSeen || !isSame) {
        const isHome = view === home;
        home = { x: graph.x, y: fitting };
        if (isHome) view = home;
        reset.hidden = view === home;
      }
    }
    if (numbersBelow.open) numbersBelow.open = false;
    tip.hide();
    timer ??= requestAnimationFrame(redraw);
    return true;
  }

  function redraw() {
    timer = null;
    if (!width) return;
    frame = frameOf(view, width, HEIGHT);
    const image = nodeOf(graphSvg(graph, view, width, HEIGHT));
    for (const name of ['role', 'aria-label']) image.removeAttribute(name);
    picture.replaceChildren(image);
  }
  function show(next) {
    for (const [from, to] of [next.x, next.y]) if (!(to - from > LEAST) || Math.max(Math.abs(from), Math.abs(to)) > (next.y.includes(from) ? 1e15 : MOST)) return;
    view = next;
    // The button that was used keeps the focus as long as it is there.
    if (view === home && document.activeElement === reset) box.focus();
    reset.hidden = view === home;
    if (numbersBelow.open) numbersBelow.open = false;
    tip.hide();
    timer ??= requestAnimationFrame(redraw);
  }
  /** Zooms around a place in the plot, given as a part of its width and height. */
  function zoom(factor, across = 0.5, down = 0.5) {
    const around = ([from, to], part) => {
      const middle = from + (to - from) * part;
      return [middle - (middle - from) / factor, middle + (to - middle) / factor];
    };
    show({ x: around(view.x, across), y: around(view.y, 1 - down) });
  }
  function move(x, y) {
    const [across, down] = [((view.x[1] - view.x[0]) * x) / frame.width, ((view.y[1] - view.y[0]) * y) / frame.height];
    show({ x: view.x.map((one) => one - across), y: view.y.map((one) => one + down) });
  }

  /* Pointing: the numbers at that x */

  const placeOf = (event) => {
    const { left, top } = box.getBoundingClientRect();
    return { x: event.clientX - left - frame.left, y: event.clientY - top - frame.top };
  };
  function point({ x, y }) {
    picture.querySelector('.drawn-cross')?.remove();
    if (x < 0 || x > frame.width || y < 0 || y > frame.height) return tip.hide();
    const at = frame.fromX(x);
    const rounded = Number(at.toPrecision(4));
    const values = graph.functions.map((one, i) => {
      const value = one.at(rounded);
      return { name: one.name, color: SERIES[i], value: Number.isFinite(value) ? value : null };
    });
    const on = values.map((one) => one.value !== null && frame.toY(one.value)).map((one) => (one !== false && one >= 0 && one <= frame.height ? one : null));
    picture.firstChild?.append(s('g', { class: 'drawn-cross' },
      s('line', { x1: frame.left + x, x2: frame.left + x, y1: frame.top, y2: frame.top + frame.height }),
      on.map((one, i) => one !== null && s('circle', { cx: frame.left + x, cy: frame.top + one, r: 4, fill: SERIES[i] }))));
    tip.show(frame.left + x, frame.top + y, `x = ${numberText(rounded)}`, values);
    return undefined;
  }

  const held = new Map(); // fingers and the mouse button that are down
  box.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !frame) return;
    held.set(event.pointerId, placeOf(event));
    box.setPointerCapture(event.pointerId);
  });
  box.addEventListener('pointermove', (event) => {
    if (!frame) return;
    const now = placeOf(event);
    const before = held.get(event.pointerId);
    if (!before) return point(now);
    const other = [...held].find(([id]) => id !== event.pointerId)?.[1];
    held.set(event.pointerId, now);
    if (!other) return move(now.x - before.x, now.y - before.y);
    const size = (a) => Math.max(20, Math.hypot(a.x - other.x, a.y - other.y));
    return zoom(size(now) / size(before), (now.x + other.x) / 2 / frame.width, (now.y + other.y) / 2 / frame.height);
  });
  for (const name of ['pointerup', 'pointercancel']) box.addEventListener(name, (event) => held.delete(event.pointerId));
  box.addEventListener('pointerleave', () => {
    picture.querySelector('.drawn-cross')?.remove();
    tip.hide();
  });
  // Without Ctrl the wheel scrolls the page, as everywhere. Two fingers on a touchpad come in as a wheel with Ctrl.
  box.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || !frame) return;
    event.preventDefault();
    const { x, y } = placeOf(event);
    zoom(Math.exp(Math.max(-60, Math.min(60, -event.deltaY)) / 150), x / frame.width, y / frame.height);
  }, { passive: false });
  box.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !frame) return;
    const keys = {
      ArrowLeft: () => move(40, 0), ArrowRight: () => move(-40, 0), ArrowUp: () => move(0, 40), ArrowDown: () => move(0, -40),
      '+': () => zoom(STEP), '=': () => zoom(STEP), '-': () => zoom(1 / STEP), 0: () => show(home),
    };
    if (!keys[event.key]) return;
    event.preventDefault();
    keys[event.key]();
  });

  node.replaceChildren(...[
    graph.title && h('p', { class: 'drawn-title' }, graph.title),
    legend(graph.functions.map(({ name }, i) => ({ name, mark: el('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': 'true' }, el('path', { d: 'M1 7h12', stroke: SERIES[i], 'stroke-width': 2, 'stroke-linecap': 'round' })) }))),
    box,
    sliders.list,
    h('div', { class: 'drawn-tools' }, numbersBelow, reset,
      h('button', { type: 'button', class: 'button text square', 'aria-label': tr`Zoom out`, title: tr`Zoom out`, onclick: () => zoom(1 / STEP) }, icon('minus', 18)),
      h('button', { type: 'button', class: 'button text square', 'aria-label': tr`Zoom in`, title: tr`Zoom in`, onclick: () => zoom(STEP) }, icon('plus', 18))),
  ].filter(Boolean));
  sliders.show(graph.sliders);
  onWidth(box, (next) => {
    width = next;
    redraw();
  });

  return (next, options) => {
    set = options.setNumber;
    const isSame = JSON.stringify([next.source, next.first, next.given]) === JSON.stringify([source, first, given]);
    ({ source, line, first, given } = next);
    // While somebody moves a slider, the graph shows what that gives.
    if (isSame || sliders.isHeld) return true;
    values = Object.fromEntries(Object.entries(values).filter(([id]) => graph.sliders.some((slider) => slider.id === id && slider.line === null)));
    return again();
  };
}
