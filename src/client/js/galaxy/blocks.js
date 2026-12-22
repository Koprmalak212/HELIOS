import { withoutNumbers } from '../../../shared/calc.js';
import { h } from '../dom.js';
import { copy, icon } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

// What a note can have besides text: equations, diagrams, graphs and charts. The code that draws each of them is
// loaded the first time a note needs it, so a note with only text stays as quick as it was.
const DRAWERS = {
  math: () => import('./block-math.js'),
  mermaid: () => import('./block-mermaid.js'),
  graph: () => import('./block-graph.js'),
  chart: () => import('./block-chart.js'),
  query: () => import('./block-query.js'),
};
const here = new Map(); // kind → its module, once it is loaded
const loading = new Map();

function load(kind) {
  if (!loading.has(kind)) {
    loading.set(kind, DRAWERS[kind]().then((module) => {
      here.set(kind, module);
      return module;
    }, (error) => {
      // Tried again the next time, when there may be a connection.
      loading.delete(kind);
      throw error;
    }));
  }
  return loading.get(kind);
}

const CANNOT = { math: tr`This equation cannot be shown. `, mermaid: tr`This diagram cannot be shown. `, graph: tr`This graph cannot be shown. `, chart: tr`This chart cannot be shown. `, query: tr`This query cannot be shown. ` };

/** The source as it was typed, with what is wrong with it above. Never an empty space. */
export const problem = (kind, source, message) => h('div', { class: 'drawn-problem', role: 'note' },
  h('p', {}, h('strong', {}, CANNOT[kind]), message), h('pre', {}, h('code', {}, source)));

/** A button that copies the source. Its label says what that is. */
export const copyButton = (label, source, done) => h('button', { type: 'button', class: 'button text square drawn-copy', 'aria-label': label, title: label, onclick: () => copy(source, done) }, icon('copy', 18));

/** What a drawing is made of, apart from where it is in the note and the numbers that its sliders change. */
export function drawingKey(kind, { line, first, end, given = [], ...what }) {
  if (kind === 'graph') what.source = withoutNumbers(what.source);
  return `${kind} ${line === undefined} ${JSON.stringify([what, given.filter((one) => !one.isNumber).map((one) => one.source)])}`;
}

/**
 * The element for a drawn block of a note. It is kept as long as its source stays the same, so typing elsewhere in the
 * note does not draw it again: its update(attrs) gets what is new. `attrs` is what src/shared/markdown.js made of it, and
 * setNumber() writes another number in the note. `ready` of the element is a promise for when there is something to see.
 */
export function drawnBlock(kind, attrs, { space, star, memory, setNumber }) {
  const isInline = kind === 'math' && attrs.line === undefined;
  const block = memory.keep(drawingKey(kind, attrs), () => {
    const node = h(isInline ? 'span' : 'div', { class: `drawn ${kind}${isInline ? ' inline' : ''}` });
    const source = attrs.source ?? attrs.tex;
    let latest = { attrs, setNumber };
    let redraw = null; // what a graph gives, which has numbers that can change. False when it could not be drawn.
    const draw = (module) => {
      node.classList.remove('waiting');
      const made = module.draw(node, latest.attrs, { space, star, isInline, setNumber: latest.setNumber });
      if (kind !== 'graph') return made;
      redraw = made ?? false;
      return undefined;
    };
    node.update = (next, options) => {
      const isSame = JSON.stringify(next) === JSON.stringify(latest.attrs);
      latest = { attrs: next, setNumber: options.setNumber };
      if (redraw ? !redraw(next, latest) : redraw === false && !isSame) draw(here.get(kind));
    };
    if (here.has(kind)) node.ready = draw(here.get(kind));
    else {
      node.classList.add('waiting');
      node.append(h('code', {}, source));
      node.ready = load(kind).then(draw, () => {
        node.classList.remove('waiting');
        if (isInline) return;
        node.replaceChildren(problem(kind, source, tr`The part of HELIOS that draws it could not be loaded. Check your connection and open the star again.`));
      });
    }
    return node;
  });
  block.update(attrs, { setNumber });
  return block;
}
