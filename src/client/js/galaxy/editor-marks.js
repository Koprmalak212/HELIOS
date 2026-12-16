// Keeps markdown out of sight while you write: "#### Title" is shown as a title, and [[Stone|stones]] as "stones". The
// text itself keeps its marks, and they come back where the cursor is.
import { syntaxTree } from '@codemirror/language';
import { searchPanelOpen } from '@codemirror/search';
import { Facet, StateEffect } from '@codemirror/state';
import { Decoration, ViewPlugin } from '@codemirror/view';
import { frontmatter, readWiki, WIKI_HERE } from '../../../shared/syntax.js';

/**
 * What the editor draws in the text, from editor-drawn.js: linesOf(state) has the starts of the lines that calculate, in
 * which * is no mark, and equation(tex) gives the widget for $tex$.
 */
export const drawings = Facet.define({ combine: ([first]) => first ?? { linesOf: () => null, equation: null } });

/** The properties at the top of a note are looked for in this much of it. */
const TOP = 10_000;
const PAIRS = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough', 'InlineCode']);

/** The parts of a heading, a link or marked words that need not be seen, or none when nothing would be left. */
function marksOf(node, state) {
  const { name, from, to } = node;
  if (name.startsWith('ATXHeading')) {
    const [start, end] = node.getChildren('HeaderMark');
    const line = state.sliceDoc(start.to, end?.from ?? to);
    const title = line.trim();
    return title ? [[from, start.to + line.indexOf(title)], [start.to + line.trimEnd().length, to]] : [];
  }
  if (PAIRS.has(name)) {
    const { firstChild: first, lastChild: last } = node;
    return first && last && first.to < last.from ? [[from, first.to], [last.from, to]] : [];
  }
  if (name === 'StarLink') {
    WIKI_HERE.lastIndex = 0;
    const match = WIKI_HERE.exec(state.sliceDoc(from, to));
    const alias = match && readWiki(match).alias;
    const start = match && (alias ? match[0].indexOf('|') + 1 : match[0].indexOf('[[') + 2);
    return match && !(match[0].includes('|') && !alias) ? [[from, from + start], [to - 2, to]] : [];
  }
  if (name === 'Link') {
    const [open, close] = node.getChildren('LinkMark');
    return node.getChild('URL') && close && open.to < close.from ? [[from, open.to], [close.from, to]] : [];
  }
  return name === 'Escape' ? [[from, from + 1]] : [];
}

/**
 * The marks to hide between two places, in order. `open` are the selections: a heading shows its marks when one is on
 * its line, and words and links when one touches them.
 */
export function hiddenMarks(state, { from, to, open }) {
  const { doc } = state;
  const top = from < TOP && doc.length > 3 && state.sliceDoc(0, 3) === '---' ? frontmatter(state.sliceDoc(0, TOP)).length : 0;
  const hidden = [];
  const { linesOf, equation } = state.facet(drawings);
  const sums = linesOf(state);
  syntaxTree(state).iterate({
    from,
    to,
    enter(ref) {
      if (ref.name === 'FencedCode') return false;
      if (ref.name === 'Document' || ref.to <= top) return undefined;
      const isEquation = equation && ref.name === 'InlineMath' && state.sliceDoc(ref.from, ref.from + 2) !== '$$';
      if (PAIRS.has(ref.name) && sums?.has(doc.lineAt(ref.from).from)) return undefined;
      const marks = isEquation ? [[ref.from, ref.to]] : marksOf(ref.node, state).filter(([start, end]) => start < end);
      if (!marks.length) return undefined;
      const place = ref.name.startsWith('ATXHeading') ? doc.lineAt(ref.from) : ref;
      if (open.some((range) => range.from <= place.to && range.to >= place.from)) return undefined;
      // Only whole lines could take a line end with them.
      for (const [start, end] of marks) if (doc.lineAt(start).to >= end) hidden.push({ from: start, to: end, ...(isEquation && { tex: state.sliceDoc(start + 1, end - 1) }) });
      return undefined;
    },
  });
  return hidden.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** Where the lines with a heading start, apart from the first line of the note. */
function headingLines(state, { from, to }) {
  const starts = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter({ name, from: at }) {
      if (name.startsWith('ATXHeading') && at > 0) starts.push(state.doc.lineAt(at).from);
    },
  });
  return starts;
}

/** The mouse button went up. */
export const released = StateEffect.define();
const hide = Decoration.replace({});
const headingLine = Decoration.line({ class: 'cm-heading-line' });

/** Hides the marks in the editor. */
export const quietMarks = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.open = this.selections();
    this.decorations = this.read();
    this.release = () => {
      this.letGo();
      view.dispatch({ effects: released.of(null) });
    };
  }

  update({ docChanged, viewportChanged, selectionSet, focusChanged, startState, state, changes, transactions }) {
    const isReleased = transactions.some((one) => one.effects.some((effect) => effect.is(released)));
    if (!this.isPressed) this.open = this.selections();
    else if (docChanged) this.open = this.open.map((range) => ({ from: changes.mapPos(range.from), to: changes.mapPos(range.to) }));
    const isMoved = !this.isPressed && (selectionSet || focusChanged || searchPanelOpen(startState) !== searchPanelOpen(state));
    const { linesOf } = state.facet(drawings);
    if (isReleased || isMoved || docChanged || viewportChanged || syntaxTree(startState) !== syntaxTree(state) || linesOf(startState) !== linesOf(state)) this.decorations = this.read();
  }

  /** Where the cursor is. Not when you are somewhere else on the page, apart from searching in the text. */
  selections() {
    const { state, hasFocus } = this.view;
    return hasFocus || searchPanelOpen(state) ? state.selection.ranges.map(({ from, to }) => ({ from, to })) : [];
  }

  read() {
    const { state, visibleRanges } = this.view;
    const { equation } = state.facet(drawings);
    return Decoration.set(visibleRanges.flatMap((range) => [
      ...headingLines(state, range).map((at) => headingLine.range(at)),
      ...hiddenMarks(state, { ...range, open: this.open }).map(({ from, to, tex }) => (tex ? Decoration.replace({ widget: equation(tex) }) : hide).range(from, to)),
    ]), true);
  }

  /** While the mouse is down the text stays as it is, so that it does not move away under a selection. */
  press() {
    if (this.isPressed) return;
    this.isPressed = true;
    for (const name of ['mouseup', 'dragend', 'blur']) window.addEventListener(name, this.release);
  }

  letGo() {
    this.isPressed = false;
    for (const name of ['mouseup', 'dragend', 'blur']) window.removeEventListener(name, this.release);
  }

  destroy() { this.letGo(); }
}, { decorations: (plugin) => plugin.decorations, eventHandlers: { mousedown() { this.press(); } } });
