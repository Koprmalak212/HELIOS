import { h } from '../dom.js';
import { copy, icon } from '../ui.js';

// What a note can have besides text: equations, diagrams, graphs and charts. The code that draws each of them is
// loaded the first time a note needs it, so a note with only text stays as quick as it was.
const DRAWERS = {
  math: () => import('./block-math.js'),
  mermaid: () => import('./block-mermaid.js'),
  graph: () => import('./block-graph.js'),
  chart: () => import('./block-chart.js'),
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

const NAMES = { math: 'equation', mermaid: 'diagram', graph: 'graph', chart: 'chart' };

/** The source as it was typed, with what is wrong with it above. Never an empty space. */
export const problem = (kind, source, message) => h('div', { class: 'drawn-problem', role: 'note' },
  h('p', {}, h('strong', {}, `This ${NAMES[kind]} cannot be shown. `), message), h('pre', {}, h('code', {}, source)));

/** A button that copies the source. Its label says what that is. */
export const copyButton = (label, source, done) => h('button', { type: 'button', class: 'button text square drawn-copy', 'aria-label': label, title: label, onclick: () => copy(source, done) }, icon('copy', 18));

/**
 * The element for a drawn block of a note. It is kept as long as its source stays the same, so typing elsewhere in the
 * note does not draw it again. `attrs` is what shared/markdown.js made of it. `ready` of the element is a promise for
 * when there is something to see.
 */
export function drawnBlock(kind, attrs, { space, star, memory }) {
  const { line, ...what } = attrs;
  const isInline = kind === 'math' && line === undefined;
  return memory.keep(`${kind} ${isInline} ${JSON.stringify(what)}`, () => {
    const node = h(isInline ? 'span' : 'div', { class: `drawn ${kind}${isInline ? ' inline' : ''}` });
    const source = attrs.source ?? attrs.tex;
    const draw = (module) => {
      node.classList.remove('waiting');
      return module.draw(node, attrs, { space, star, isInline });
    };
    if (here.has(kind)) node.ready = draw(here.get(kind));
    else {
      node.classList.add('waiting');
      node.append(h('code', {}, source));
      node.ready = load(kind).then(draw, () => {
        node.classList.remove('waiting');
        if (isInline) return;
        node.replaceChildren(problem(kind, source, 'The part of HELIOS that draws it could not be loaded. Check your connection and open the star again.'));
      });
    }
    return node;
  });
}
