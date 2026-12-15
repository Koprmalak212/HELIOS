// Shows what the block at the cursor becomes, in a card next to it: an equation, a diagram, a graph, a chart or another
// star. The card lies over the text and goes when the cursor leaves the block, so the text itself never moves.
import { syntaxTree } from '@codemirror/language';
import { Prec, StateEffect, StateField } from '@codemirror/state';
import { keymap, showTooltip, tooltips, ViewPlugin } from '@codemirror/view';
import { render, renderWords } from '../../../shared/markdown.js';
import { h } from '../dom.js';
import { pageMemory, showNodes } from './markdown-view.js';

const PAUSE = 250;
/** How long the last drawing stays while the next one is made. */
const PATIENCE = 1200;
/** Less room than this above and below a block is too little for the card. */
const ROOM = 160;
const DRAWN = new Set(['math', 'mermaid', 'graph', 'chart']);

/** The block of the page that starts on this line, wherever it is in quotes and lists. */
function onLine(nodes, line) {
  for (const node of nodes) {
    if (DRAWN.has(node.tag) && node.attrs.line === line) return node;
    const found = node.children && onLine(node.children, line);
    if (found) return found;
  }
  return null;
}

/**
 * What can be shown for the place of the cursor: { from, to, nodes, isInline }, or null. The nodes come from the same
 * reader as the page, so the card shows what the page will show.
 */
export function blockAt(state) {
  const { doc, selection: { main } } = state;
  for (const side of [-1, 1]) {
    for (let node = syntaxTree(state).resolveInner(main.head, side); node; node = node.parent) {
      const { name, from, to } = node;
      if (main.from < from || main.to > to) continue;
      const source = () => state.sliceDoc(from, to);
      if (name === 'InlineMath') return { from, to, nodes: renderWords(source()), isInline: true };
      if (name === 'StarLink' && source().startsWith('!')) {
        const nodes = render(source());
        return nodes[0]?.tag === 'embed' ? { from, to, nodes } : null;
      }
      if (name === 'MathBlock' || (name === 'FencedCode' && /^[`~]+\s*(?:mermaid|graph|plot|chart)\b/i.test(source())) || (name === 'Paragraph' && /^graph:/i.test(source()))) {
        const found = onLine(render(doc.toString()), doc.lineAt(from).number - 1);
        return found && { from, to, nodes: [found] };
      }
    }
  }
  return null;
}

const setBlock = StateEffect.define();

/** `isWanted()` says whether the card has something to add: not when the page is next to the text already. */
export function blockPreview({ space, star, isWanted }) {
  /** The card itself. It stays the same while its block is being typed in. */
  function create(view) {
    const memory = pageMemory();
    const dom = h('div', {
      class: 'cm-preview note', role: 'region', 'aria-label': 'Preview',
      // A click in the card leaves the cursor in the text, unless it is on something that works.
      onmousedown: (event) => { if (!event.target.closest('a, button, summary, [tabindex]')) event.preventDefault(); },
    });
    let turn = 0;
    function draw() {
      const { nodes, isInline } = view.state.field(shown);
      memory.begin();
      dom.classList.toggle('inline', Boolean(isInline));
      const { paddingLeft, paddingRight } = getComputedStyle(view.contentDOM);
      dom.style.width = isInline ? '' : `${Math.min(620, view.contentDOM.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight))}px`;
      const made = showNodes(space, star(), nodes, { memory });
      const mine = turn += 1;
      const put = () => {
        if (mine !== turn) return;
        dom.replaceChildren(...made);
        view.requestMeasure();
      };
      if (!dom.childNodes.length) put();
      // What is drawn later comes in place of what is there, not after an empty moment.
      else Promise.race([Promise.all(made.map((one) => one.ready)), new Promise((done) => { setTimeout(done, PATIENCE); })]).then(put);
    }
    draw();
    const size = new ResizeObserver(() => view.requestMeasure());
    size.observe(dom);
    return {
      dom,
      offset: { x: 0, y: 8 },
      getCoords() {
        const { from, to } = view.state.field(shown) ?? { from: 0, to: 0 };
        const seen = view.scrollDOM.getBoundingClientRect();
        const [start, end] = [view.coordsAtPos(from, 1), view.coordsAtPos(to, -1)];
        const left = start?.left ?? view.contentDOM.getBoundingClientRect().left;
        const [top, bottom] = [Math.max(seen.top, start?.top ?? seen.top), Math.min(seen.bottom, end?.bottom ?? seen.bottom)];
        if (seen.bottom - bottom >= ROOM || top - seen.top >= ROOM) return { left, right: left, top, bottom };
        // The block fills the screen. The card goes to the side of the screen where the cursor is not.
        const head = view.coordsAtPos(view.state.selection.main.head);
        const at = head && head.top > (seen.top + seen.bottom) / 2 ? seen.top : Math.max(seen.top, seen.bottom - 2 * ROOM);
        return { left, right: left, top: at, bottom: at };
      },
      update({ startState, state }) {
        if (state.field(shown) && startState.field(shown)?.nodes !== state.field(shown).nodes) draw();
      },
      destroy: () => size.disconnect(),
    };
  }

  const shown = StateField.define({
    create: () => null,
    update(value, transaction) {
      for (const effect of transaction.effects) if (effect.is(setBlock)) return effect.value;
      if (!value) return null;
      const next = transaction.docChanged ? { ...value, from: transaction.changes.mapPos(value.from, -1), to: transaction.changes.mapPos(value.to, 1) } : value;
      const { from, to } = transaction.state.selection.main;
      return from < next.from || to > next.to ? null : next;
    },
    provide: (field) => showTooltip.from(field, (value) => value && { pos: value.from, create }),
  });

  let hushed = null; // where a block starts whose card was closed with Escape
  const watcher = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.timer = null;
    }

    update({ docChanged, selectionSet, focusChanged, changes }) {
      if (docChanged && hushed !== null) hushed = changes.mapPos(hushed, -1);
      if (docChanged || selectionSet || focusChanged) this.soon();
    }

    soon() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.look(), PAUSE);
    }

    look() {
      const { view } = this;
      const inCard = view.dom.querySelector('.cm-preview')?.contains(document.activeElement);
      if (inCard) return;
      const now = view.state.field(shown);
      const found = view.hasFocus && isWanted() ? blockAt(view.state) : null;
      if (found?.from !== hushed) hushed = null;
      const next = found && found.from !== hushed ? found : null;
      if (next === now || (next && now && JSON.stringify([next.from, next.to, next.nodes]) === JSON.stringify([now.from, now.to, now.nodes]))) return;
      view.dispatch({ effects: setBlock.of(next) });
    }

    destroy() { clearTimeout(this.timer); }
  }, {
    // After a button in the card was used, and the focus goes somewhere else on the page.
    eventHandlers: { focusout() { this.soon(); } },
  });

  const close = (view) => {
    const now = view.state.field(shown);
    if (!now) return false;
    hushed = now.from;
    view.dispatch({ effects: setBlock.of(null) });
    return true;
  };
  // Cards and lists stay off the bars above and below the text.
  const room = ({ scrollDOM }) => {
    const { top, bottom } = scrollDOM.getBoundingClientRect();
    return { top: top + 8, bottom: bottom - 8, left: 8, right: document.documentElement.clientWidth - 8 };
  };
  return [shown, watcher, tooltips({ tooltipSpace: room }), Prec.high(keymap.of([{ key: 'Escape', run: close }]))];
}
