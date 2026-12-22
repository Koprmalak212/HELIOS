import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { StateEffect } from '@codemirror/state';
import { Decoration, EditorView, keymap, ViewPlugin } from '@codemirror/view';
import { styleTags, tags } from '@lezer/highlight';
import { beforeTag, cleanTag, frontmatter, MATH_HERE, nameProblem, readWiki, TAG_HERE, WIKI_HERE } from '../../../shared/syntax.js';
import { search } from './match.js';
import { tr } from '../../../shared/i18n.js';

const OPEN_KEY = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl';
const at = (pattern, cx, pos) => {
  pattern.lastIndex = 0;
  return pattern.exec(cx.slice(pos, cx.end));
};

/** Further than this, the end of an equation is not looked for. */
const MATH_AHEAD = 20_000;
/** Where an equation between lines of $$ ends that starts on this line, or -1. One that has no end is just text. */
function mathEnd(cx, line) {
  if (!line.text.startsWith('$$', line.pos)) return -1;
  const start = cx.lineStart + line.pos + 2;
  const ahead = cx.input.read(start, Math.min(cx.input.length, start + MATH_AHEAD));
  const end = ahead.indexOf('$$');
  return end > 0 && ahead.slice(0, end).trim() && /^\$\$[ \t]*(?:\n|$)/.test(ahead.slice(end)) ? start + end + 2 : -1;
}

/** How long the block of properties at the top of a note can be, in the editor. */
const PROPERTIES_AHEAD = 10_000;

/**
 * [[Links]], #tags and equations for the markdown parser of the editor, so that they are not seen inside code, and so
 * that the _ and * of an equation are no marks. The properties at the top are a block too: the --- under them would
 * otherwise make a heading of them.
 */
export const starSyntax = {
  defineNodes: ['StarLink', 'StarLinkMark', 'HashTag', { name: 'MathBlock', block: true }, 'InlineMath', 'MathMark', { name: 'Properties', block: true }, 'PropertiesMark'],
  parseBlock: [{
    name: 'Properties',
    before: 'FencedCode',
    parse(cx, line) {
      if (cx.lineStart > 0 || !/^---[ \t]*$/.test(line.text)) return false;
      const size = frontmatter(cx.input.read(0, Math.min(cx.input.length, PROPERTIES_AHEAD))).length;
      if (!size) return false;
      let last = 0;
      while (cx.nextLine() && cx.lineStart < size) last = cx.lineStart;
      cx.addElement(cx.elt('Properties', 0, last + 3, [cx.elt('PropertiesMark', 0, 3), cx.elt('PropertiesMark', last, last + 3)]));
      return true;
    },
  }, {
    name: 'MathBlock',
    before: 'FencedCode',
    parse(cx, line) {
      const end = mathEnd(cx, line);
      if (end < 0) return false;
      const from = cx.lineStart + line.pos;
      while (cx.lineStart + line.text.length < end && cx.nextLine());
      cx.nextLine();
      cx.addElement(cx.elt('MathBlock', from, end, [cx.elt('MathMark', from, from + 2), cx.elt('MathMark', end - 2, end)]));
      return true;
    },
    endLeaf: (cx, line) => mathEnd(cx, line) >= 0,
  }],
  parseInline: [{
    name: 'InlineMath',
    before: 'Escape',
    parse(cx, next, pos) {
      if (next !== 36) return -1; // "$"
      // With the letter before it, because "US$5" is no equation.
      const start = Math.max(cx.offset, pos - 1);
      MATH_HERE.lastIndex = pos - start;
      const match = MATH_HERE.exec(cx.slice(start, cx.end));
      if (!match) return -1;
      const [end, size] = [pos + match[0].length, match[1] === undefined ? 1 : 2];
      return cx.addElement(cx.elt('InlineMath', pos, end, [cx.elt('MathMark', pos, pos + size), cx.elt('MathMark', end - size, end)]));
    },
  }, {
    name: 'StarLink',
    before: 'Link',
    parse(cx, next, pos) {
      const open = next === 33 ? pos + 1 : pos; // "!"
      if (cx.char(open) !== 91 || cx.char(open + 1) !== 91) return -1; // "[["
      const match = at(WIKI_HERE, cx, pos);
      if (!match) return -1;
      const end = pos + match[0].length;
      return cx.addElement(cx.elt('StarLink', pos, end, [cx.elt('StarLinkMark', pos, open + 2), cx.elt('StarLinkMark', end - 2, end)]));
    },
  }, {
    name: 'HashTag',
    parse(cx, next, pos) {
      if (next !== 35 || !beforeTag(pos > cx.offset ? cx.slice(pos - 1, pos) : undefined)) return -1; // "#"
      const match = at(TAG_HERE, cx, pos);
      return match && cleanTag(match[1]) ? cx.addElement(cx.elt('HashTag', pos, pos + match[0].length)) : -1;
    },
  }],
  props: [styleTags({
    'StarLink/...': tags.link, StarLinkMark: tags.processingInstruction, HashTag: tags.labelName, 'InlineMath MathBlock': tags.monospace, MathMark: tags.processingInstruction,
    Properties: tags.attributeValue, PropertiesMark: tags.processingInstruction,
  })],
};

/** In code and in equations, [[, # and / are only what they are. */
export const isPlain = (state, pos) => /Code|Comment|Math/.test(syntaxTree(state).resolveInner(pos, -1).name);

const treeChanged = StateEffect.define();

/** The link in the text at that position. */
function linkAt(state, pos) {
  for (let node = syntaxTree(state).resolveInner(pos, pos === state.doc.length ? -1 : 1); node; node = node.parent) {
    if (node.name !== 'StarLink') continue;
    WIKI_HERE.lastIndex = 0;
    const match = WIKI_HERE.exec(state.sliceDoc(node.from, node.to));
    return match && readWiki(match);
  }
  return null;
}

/** Marks links to stars that do not exist, and tells how to open the others. */
const linkMarks = (space, star) => ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.read(view); }

  update(update) {
    if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)
      || update.transactions.some((one) => one.effects.some((effect) => effect.is(treeChanged)))) this.decorations = this.read(update.view);
  }

  read(view) {
    const marks = [];
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from,
        to,
        enter(node) {
          if (node.name !== 'StarLink') return;
          WIKI_HERE.lastIndex = 0;
          const link = readWiki(WIKI_HERE.exec(view.state.sliceDoc(node.from, node.to)) ?? ['', '', '']);
          const found = link.target && star() && space.names.resolve(link.target, star().sectorId);
          marks.push(Decoration.mark({
            class: link.target && !found ? 'cm-star-link missing' : 'cm-star-link',
            attributes: { title: found || !link.target ? tr`${OPEN_KEY}+click to open` : tr`This star does not exist yet. ${OPEN_KEY}+click to light it.` },
          }).range(node.from, node.to));
        },
      });
    }
    return Decoration.set(marks);
  }
}, { decorations: (plugin) => plugin.decorations });

/** Suggestions after [[ and #. */
function suggestions(space, star, more) {
  const closed = (view, to) => (view.state.sliceDoc(to, to + 2) === ']]' ? to + 2 : to);
  const insertLink = (target) => (view, completion, from, to) => {
    const end = closed(view, to);
    view.dispatch({ changes: { from, to: end, insert: `${target}]]` }, selection: { anchor: from + target.length + 2 }, userEvent: 'input.complete' });
  };

  function links(context) {
    const typed = context.matchBefore(/\[\[[^[\]|#\n]*$/);
    if (!typed || isPlain(context.state, context.pos)) return null;
    const words = typed.text.slice(2).trim();
    const options = search(space.stars, words, (one) => [one.title, space.star(one.id).path.join('/')]).slice(0, 30).map((one) => ({
      label: one.title,
      detail: space.star(one.id).path.join(' / '),
      apply: insertLink(space.names.targetFor(one.id, star()?.sectorId ?? null)),
    }));
    if (words && !nameProblem(words) && !space.names.resolve(words, star()?.sectorId ?? null)) {
      options.push({
        label: tr`Light “${words}”`,
        detail: tr`new star`,
        apply(view, completion, from, to) {
          insertLink(words)(view, completion, from, to);
          space.lightFromLink(words, star().id);
        },
      });
    }
    return { from: typed.from + 2, options, filter: false };
  }

  async function hashTags(context) {
    const typed = context.matchBefore(/#[\p{L}\p{N}\p{M}_/-]*$/u);
    if (!typed || (typed.text === '#' && !context.explicit) || !beforeTag(context.state.sliceDoc(typed.from - 1, typed.from) || undefined)) return null;
    if (isPlain(context.state, context.pos)) return null;
    const known = await space.tags();
    const words = typed.text.slice(1).toLowerCase();
    const options = known.filter(({ tag }) => tag.includes(words) && tag !== words)
      .map(({ tag, stars }) => ({ label: `#${tag}`, detail: String(stars) }));
    return options.length ? { from: typed.from, options, filter: false } : null;
  }

  return autocompletion({ override: [links, hashTags, ...more], icons: false, activateOnTyping: true, maxRenderedOptions: 30 });
}

/** Everything that makes the editor know about stars. `open(link)` follows one. */
export function starExtensions({ space, star, open, more = [] }) {
  const openAt = (view, pos) => {
    const link = pos === null ? null : linkAt(view.state, pos);
    if (link) open(link);
    return Boolean(link);
  };
  return [
    linkMarks(space, star),
    suggestions(space, star, more),
    EditorView.domEventHandlers({
      mousedown: (event, view) => (event.ctrlKey || event.metaKey) && event.button === 0 && openAt(view, view.posAtCoords({ x: event.clientX, y: event.clientY })),
    }),
    keymap.of([{ key: 'Mod-Enter', run: (view) => openAt(view, view.state.selection.main.head) }, ...completionKeymap]),
  ];
}

export const redrawLinks = (view) => view.dispatch({ effects: treeChanged.of(null) });
