// Graphs, charts, diagrams and equations draw themselves in the text while you write, and a sum gets its answer. The
// text keeps only what was typed. A block between ``` or $$ is shown as its drawing until the cursor is in it; a line
// such as "y = a x^2" always stays, with its graph below it.
import { Prec, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from '@codemirror/view';
import { h } from '../dom.js';
import { drawingKey } from './blocks.js';
import { drawnIn, OPENS } from './drawn-in.js';
import { drawings, released } from './editor-marks.js';
import { answerNode, showNodes } from './markdown-view.js';
import { tr } from '../../../shared/i18n.js';

/** How long after the last letter a note is read again: a long one takes longer to read. */
const PAUSE = 80;
const LONG_PAUSE = 300;
const LONG = 50_000;
/** How long the last drawing stays while the next one is made. */
const PATIENCE = 1200;
/** About how high a drawing is that was never on the screen. */
const HEIGHTS = { graph: 430, chart: 400, mermaid: 320, math: 70, query: 260 };

const IS_GRAPH = /(?:^|\s)(?:y|\p{L}[\p{L}\p{N}_]*\s*\(\s*x\s*\))\s*=/iu;

const setFound = StateEffect.define();
const focused = StateEffect.define();

/**
 * Draws the blocks. Options: `space` and star() for what a drawing may need, isWanted() whether the drawings have a place
 * here, which is not so when the page is next to the text, and setNumber() for the sliders. Gives { extension,
 * refresh(view) }.
 */
export function drawnBlocks({ space, star, isWanted, setNumber }) {
  const boxes = new Map(); // id of a block → { key, element, height }: what is drawn, also when it is off the screen
  const sizes = new WeakMap();
  let lastId = 0;
  const noMemory = { keep: (key, make) => make() };
  const make = ({ node }) => showNodes(space, star(), [node], { memory: noMemory, setNumber })[0];

  class Drawing extends WidgetType {
    constructor(block, isHidden) {
      super();
      Object.assign(this, { block, hidesSource: isHidden, stamp: JSON.stringify([block.node.attrs, isHidden, block.isStale]) });
    }

    eq(other) { return other.block.id === this.block.id && other.stamp === this.stamp; }

    get estimatedHeight() { return boxes.get(this.block.id)?.height ?? HEIGHTS[this.block.kind]; }

    toDOM(view) {
      const { block } = this;
      const edit = (event) => {
        event.preventDefault();
        const now = view.state.field(field).blocks.find((one) => one.id === block.id);
        if (!now) return;
        const { doc } = view.state;
        const first = doc.lineAt(now.from);
        view.dispatch({ selection: { anchor: first.to < now.to ? doc.line(first.number + 1).to : now.to }, scrollIntoView: true });
        view.focus();
      };
      const dom = h('div', { class: 'cm-drawn note', 'data-kind': block.kind, onclick: (event) => { if (block.kind === 'math' && dom.classList.contains('hidden-source') && !event.target.closest('button')) edit(event); } },
        h('p', { class: 'cm-drawn-why', hidden: true }),
        h('button', { type: 'button', class: 'button text cm-drawn-edit', onclick: edit }, tr`Edit`));
      const size = new ResizeObserver(([entry]) => {
        const box = boxes.get(block.id);
        if (box && entry.contentRect.height) box.height = entry.target.offsetHeight;
        view.requestMeasure();
      });
      size.observe(dom);
      sizes.set(dom, size);
      let box = boxes.get(block.id);
      if (box?.key !== block.key) boxes.set(block.id, box = { key: block.key, element: make(block), height: box?.height });
      else box.element.update?.(block.node.attrs, { setNumber });
      dom.prepend(box.element);
      this.mark(dom);
      return dom;
    }

    mark(dom, why = '') {
      dom.classList.toggle('hidden-source', this.hidesSource);
      dom.classList.toggle('stale', Boolean(why || this.block.isStale));
      const line = dom.querySelector(':scope > .cm-drawn-why');
      line.textContent = why;
      line.hidden = !why;
    }

    /** The drawing of a block that changed takes the place of the old one when it is ready, not after an empty moment. */
    updateDOM(dom, view, from) {
      const { block, hidesSource } = this;
      const box = boxes.get(block.id);
      if (from.block.id !== block.id || !box) return false;
      box.next = null;
      if (box.key === block.key) {
        box.element.update?.(block.node.attrs, { setNumber });
        if (!dom.contains(box.element)) dom.prepend(box.element);
        this.mark(dom);
        return true;
      }
      const next = make(block);
      box.next = next;
      const put = () => {
        if (box.next !== next) return;
        const problem = next.querySelector(':scope > .drawn-problem > p');
        // Half of a formula is no reason to take away the graph it was.
        const isKept = problem && !hidesSource && !box.element.querySelector(':scope > .drawn-problem');
        if (!isKept) {
          box.element.remove();
          Object.assign(box, { key: block.key, element: next });
          dom.prepend(next);
        }
        this.mark(dom, isKept ? problem.lastChild.textContent : '');
        view.requestMeasure();
      };
      if (next.ready) Promise.race([next.ready, new Promise((done) => { setTimeout(done, PATIENCE); })]).then(put);
      else put();
      return true;
    }

    destroy(dom) { sizes.get(dom)?.disconnect(); }
  }

  class Answer extends WidgetType {
    constructor(node) {
      super();
      this.node = node;
    }

    eq({ node }) { return node.children[0] === this.node.children[0] && node.attrs.isExtra === this.node.attrs.isExtra; }

    toDOM() { return h('span', { class: 'cm-answer' }, answerNode(this.node)); }
  }

  /** $x$ in a line, drawn as long as the cursor is somewhere else. */
  class Equation extends WidgetType {
    constructor(tex) {
      super();
      this.tex = tex;
    }

    eq({ tex }) { return tex === this.tex; }

    toDOM() { return h('span', { class: 'cm-equation' }, showNodes(space, star(), [{ tag: 'math', attrs: { tex: this.tex, isBlock: false } }], { memory: noMemory })); }

    // A click puts the cursor next to it, and then its source is there.
    ignoreEvent() { return false; }
  }

  const sumLine = Decoration.line({ class: 'cm-sum' });
  /** The decorations for what was found. The cursors are where the selection starts and ends. */
  function decorate({ blocks, answers, cursors, isActive }, doc) {
    const ranges = [];
    let last = -1;
    for (const block of blocks) {
      const { from, to, canHide } = block;
      if (from <= last) continue;
      last = to;
      const isHidden = canHide && !(isActive && cursors.some((at) => at >= from && at <= to));
      const widget = new Drawing(block, isHidden);
      if (isHidden) ranges.push(Decoration.replace({ widget, block: true }).range(from, to));
      else {
        ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(to));
        if (!canHide && !OPENS.test(doc.lineAt(from).text)) for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n += 1) ranges.push(sumLine.range(doc.line(n).from));
      }
    }
    for (const { from, node } of answers) {
      const line = doc.lineAt(from);
      ranges.push(sumLine.range(line.from));
      if (node.children.length) ranges.push(Decoration.widget({ widget: new Answer(node), side: 1 }).range(line.to));
    }
    return Decoration.set(ranges, true);
  }
  const cursorsOf = (state) => state.selection.ranges.flatMap(({ anchor, head }) => [anchor, head]);

  const field = StateField.define({
    create: (state) => ({ blocks: [], answers: [], cursors: cursorsOf(state), isActive: false, decorations: Decoration.none }),
    update(value, transaction) {
      const { state, changes, docChanged, effects } = transaction;
      let next = value;
      if (docChanged) {
        const lineStart = (at) => state.doc.lineAt(changes.mapPos(at, 1)).from;
        next = {
          ...next,
          answers: next.answers.map((one) => ({ ...one, from: state.doc.lineAt(changes.mapPos(one.from, -1)).from })),
          blocks: next.blocks.flatMap((one) => {
            const [from, to] = [changes.mapPos(one.from, -1), changes.mapPos(one.to, -1)];
            // Typed above it on the same line, or deleted with everything in it.
            return to <= from ? [] : [{ ...one, from: Math.min(state.doc.lineAt(from).from, lineStart(one.from)), to: state.doc.lineAt(to).to }];
          }),
        };
      }
      for (const effect of effects) {
        if (effect.is(setFound)) next = { ...next, ...effect.value };
        if (effect.is(focused) && !next.isActive) next = { ...next, isActive: true };
      }
      // While the mouse is down the text stays where it is. `released` tells when it is up.
      const isLetGo = effects.some((effect) => effect.is(released));
      if (isLetGo || docChanged || (transaction.selection && !transaction.isUserEvent('select.pointer'))) {
        const cursors = cursorsOf(state);
        if (String(cursors) !== String(next.cursors)) next = { ...next, cursors };
      }
      return next === value ? value : { ...next, decorations: decorate(next, state.doc) };
    },
    provide: (self) => EditorView.decorations.from(self, (value) => value.decorations),
  });

  /** The blocks with their places, each with the number of the one it was before. */
  function read(state) {
    const { doc } = state;
    const old = [...state.field(field).blocks];
    const found = drawnIn(doc.toString());
    const answers = found.answers.map(({ line, node }) => ({ from: doc.line(line + 1).from, node }));
    if (!isWanted()) return { blocks: [], answers };
    const blocks = found.blocks.map((one) => ({ ...one, key: drawingKey(one.kind, one.node.attrs), from: doc.line(one.line + 1).from, to: doc.line(one.end + 1).to }));
    const claim = (fits) => {
      for (const block of blocks) {
        if (block.id) continue;
        const at = old.findIndex((one) => one.kind === block.kind && fits(one, block));
        if (at >= 0) [{ id: block.id }] = old.splice(at, 1);
      }
    };
    claim((one, block) => one.from === block.from && one.key === block.key);
    claim((one, block) => one.key === block.key);
    claim((one, block) => one.from === block.from);
    for (const block of blocks) block.id ??= lastId += 1;
    // "y = x^" is no formula for a moment. Its graph stays as long as the cursor is in that line.
    const { head } = state.selection.main;
    for (const one of old) {
      const isHere = head >= one.from && head <= one.to && one.kind === 'graph' && !one.canHide;
      if (isHere && IS_GRAPH.test(state.sliceDoc(one.from, one.to)) && blocks.every((block) => block.to < one.from || block.from > one.to)) blocks.push({ ...one, isStale: true });
    }
    blocks.sort((a, b) => a.from - b.from);
    for (const id of boxes.keys()) if (!blocks.some((block) => block.id === id)) boxes.delete(id);
    return { blocks, answers };
  }

  const reader = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.timer = null;
      // Not in the middle of making the editor.
      this.soon(0);
    }

    update({ docChanged, selectionSet, state }) {
      if (docChanged) this.soon(state.doc.length > LONG ? LONG_PAUSE : PAUSE);
      else if (selectionSet && state.field(field).blocks.some((one) => one.isStale)) this.soon(PAUSE);
    }

    soon(pause) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.read(), pause);
    }

    read() {
      clearTimeout(this.timer);
      this.view.dispatch({ effects: setFound.of(read(this.view.state)) });
    }

    destroy() {
      clearTimeout(this.timer);
      boxes.clear();
    }
  });

  /** The arrow keys go into a block whose source is out of sight, as into any other line. */
  const into = (isDown) => (view) => {
    const { state } = view;
    const { main } = state.selection;
    if (!main.empty) return false;
    const line = state.doc.lineAt(main.head);
    const { blocks, cursors, isActive } = state.field(field);
    const block = blocks.find((one) => one.canHide && (isDown ? one.from === line.to + 1 : one.to === line.from - 1) && !(isActive && cursors.some((at) => at >= one.from && at <= one.to)));
    if (!block) return false;
    // A long line has more rows, and the cursor may not be in the last one.
    const [here, edge] = [view.coordsAtPos(main.head), view.coordsAtPos(isDown ? line.to : line.from)];
    if (here && edge && Math.abs(here.top - edge.top) > 4) return false;
    view.dispatch({ selection: { anchor: isDown ? block.from : block.to }, scrollIntoView: true, userEvent: 'select' });
    return true;
  };

  /** Where the lines start that calculate. In them * is a sign, and not a mark around words. */
  const starts = new WeakMap();
  function linesOf(state) {
    const value = state.field(field);
    if (!starts.has(value.decorations)) {
      const lines = new Set(value.answers.map((one) => one.from));
      for (const { from, to, kind, canHide } of value.blocks) if (kind === 'graph' && !canHide) for (let at = from; at <= to; at = state.doc.lineAt(at).to + 1) lines.add(at);
      starts.set(value.decorations, lines);
    }
    return starts.get(value.decorations);
  }

  return {
    extension: [
      field, reader,
      drawings.of({ linesOf, equation: (tex) => new Equation(tex) }),
      EditorView.focusChangeEffect.of((state, isFocusing) => (isFocusing ? focused.of(null) : null)),
      Prec.high(keymap.of([{ key: 'ArrowDown', run: into(true) }, { key: 'ArrowUp', run: into(false) }])),
    ],
    refresh: (view) => view.plugin(reader)?.read(),
  };
}
