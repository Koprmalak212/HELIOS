import { defaultKeymap, indentLess, indentMore } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { ChangeSet, EditorState } from '@codemirror/state';
import { drawSelection, dropCursor, EditorView, keymap, placeholder } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import * as Y from 'yjs';
import { nameKey } from '../../../shared/syntax.js';
import { todayIn } from '../format.js';
import { sharedCursors } from './editor-cursors.js';
import { drawnBlocks } from './editor-drawn.js';
import { slashMenu } from './editor-format.js';
import { formatKeys, toolbar } from './editor-toolbar.js';
import { isPlain, redrawLinks, starExtensions, starSyntax } from './editor-links.js';
import { quietMarks } from './editor-marks.js';
import { blockPreview } from './editor-preview.js';
import { picturesIn } from './pictures.js';
import { tr } from '../../../shared/i18n.js';

/** What CodeMirror itself says: in its search panel (Ctrl+F in a note), and to screen readers. $ is what it fills in. */
const editorWords = () => EditorState.phrases.of({
  Find: tr`Find`, Replace: tr`Replace`, next: tr`next`, previous: tr`previous`, all: tr`all`, 'match case': tr`match case`,
  regexp: tr`regexp`, 'by word': tr`by word`, replace: tr`replace`, 'replace all': tr`replace all`, close: tr`close`,
  'Go to line': tr`Go to line`, go: tr`go`, 'current match': tr`current match`, 'on line': tr`on line`,
  'replaced $ matches': tr('replaced $ matches'), 'replaced match on line $': tr('replaced match on line $'),
  'Control character': tr`Control character`, 'Selection deleted': tr`Selection deleted`, Completions: tr`Completions`,
  'folded code': tr`folded code`, unfold: tr`unfold`, to: tr`to`, 'Folded lines': tr`Folded lines`, 'Unfolded lines': tr`Unfolded lines`,
  'Fold line': tr`Fold line`, 'Unfold line': tr`Unfold line`,
});

const look = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--ink)', fontSize: '1.125rem' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-note)', lineHeight: '1.65', overflow: 'auto' },
  '.cm-content': { boxSizing: 'border-box', width: '100%', maxWidth: 'var(--measure)', margin: '0 auto', padding: '0.75rem var(--side) 40vh', caretColor: 'var(--gold)' },
  '.cm-line': { padding: '0' },
  '.cm-heading-line': { paddingTop: '0.5rem' },
  '.cm-cursor': { borderLeft: '2px solid var(--gold)', marginLeft: '-1px' },
  '.cm-dropCursor': { borderLeft: '2px solid var(--gold-light)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--selected)' },
  // The editor draws the selection itself, behind the text, so the dark letters that go with gold would not be readable.
  '.cm-line::selection, .cm-line ::selection': { color: 'currentcolor' },
  '.cm-placeholder': { color: 'var(--ink-3)' },
  '.cm-selectionMatch, .cm-searchMatch': { backgroundColor: 'var(--match)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--gold)', color: 'var(--on-gold)' },
  '.cm-star-link': { textDecoration: 'none' },
  '.cm-star-link.missing': { textDecoration: 'underline dashed 1px var(--ink-3)', textUnderlineOffset: '0.2em' },
  '.cm-tooltip': { overflow: 'hidden', border: '1px solid var(--line)', borderRadius: 'var(--radius-s)', backgroundColor: 'var(--raised)', boxShadow: 'var(--shadow)', color: 'var(--ink)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { maxHeight: '17rem', maxWidth: 'min(30rem, 92vw)', padding: '0.3rem', fontFamily: 'var(--font-ui)', fontSize: '0.875rem' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'baseline', gap: '1rem', padding: '0.35rem 0.65rem', borderRadius: 'var(--radius-xs)', lineHeight: '1.4' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--fill-strong)', color: 'var(--ink)' },
  '.cm-completionLabel': { overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-completionDetail': { flex: 'none', marginLeft: 'auto', color: 'var(--ink-2)', fontSize: '0.8125rem', fontStyle: 'normal' },
  '.cm-panels': { backgroundColor: 'var(--card)', color: 'var(--ink)', fontFamily: 'var(--font-ui)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
}, { dark: true });

const heading = { fontFamily: 'var(--font-heading)', fontWeight: '600', lineHeight: '1.35', letterSpacing: '-0.01em' };
const colors = HighlightStyle.define([
  ...[1, 2, 3, 4, 5, 6].map((level) => ({ tag: tags[`heading${level}`], ...heading, fontSize: `var(--note-h${level})`, ...(level === 6 && { color: 'var(--ink-2)' }) })),
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--gold-light)' },
  { tag: tags.labelName, color: 'var(--air)' },
  { tag: tags.monospace, fontFamily: 'var(--font-code)', fontSize: '0.9em', color: 'var(--code)' },
  { tag: tags.quote, color: 'var(--ink-2)', fontStyle: 'italic' },
  { tag: tags.attributeValue, fontFamily: 'var(--font-ui)', fontSize: '0.8em', color: 'var(--ink-2)' },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.meta], color: 'var(--ink-3)' },
]);

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
/** Tab indents lists and selected lines. Anywhere else it goes to the next control, as on every page. */
const tabInLists = (command) => (view) => {
  const { doc, selection: { main } } = view.state;
  const isMany = doc.lineAt(main.from).number !== doc.lineAt(main.to).number;
  return (isMany || LIST_ITEM.test(doc.lineAt(main.head).text)) && command(view);
};

/**
 * The markdown editor for a note that other people can have open as well. open(link) follows a [[link]], isAlone() says
 * that the page is not next to it, setNumber() writes the number of a slider in the text, and addTemplate(template) puts
 * a template in it.
 */
/** What plugins suggest while somebody types. */
const pluginSuggestions = (space) => async (context) => {
  if (isPlain(context.state, context.pos)) return null;
  const found = await space.plugins.suggest();
  return found?.options.length ? { ...found, filter: false } : null;
};

export function createEditor({ space, star, note, label, open, addPictures, choosePictures, isAlone, setNumber, addTemplate, chooseTemplate, chooseDay, onSelect }) {
  const undoManager = new Y.UndoManager(note.text);
  const tools = {
    canAddPictures: Boolean(choosePictures), choosePictures, today: () => todayIn(space.app.user?.timezone), templates: space.templatesNow, addTemplate, chooseTemplate, chooseDay,
  };
  const drawn = drawnBlocks({ space, star, isWanted: isAlone, setNumber });
  const snapshots = new Set(); // { changes }: what a plugin was given, and everything that changed since
  const view = new EditorView({
    state: EditorState.create({
      doc: note.text.toString(),
      extensions: [
        EditorView.cspNonce.of(document.querySelector('meta[property=csp-nonce]')?.nonce ?? ''),
        // Positions have to be the same here and in the shared text, so nothing else may count as a line end.
        EditorState.lineSeparator.of('\n'),
        editorWords(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' }),
        drawSelection(),
        dropCursor(),
        highlightSelectionMatches({ minSelectionLength: 3 }),
        indentUnit.of('    '),
        placeholder(tr`Write in markdown…`),
        starExtensions({ space, star, open, more: [slashMenu(tools), pluginSuggestions(space)] }),
        EditorView.updateListener.of(({ docChanged, selectionSet, changes }) => {
          if (docChanged) for (const one of snapshots) one.changes = one.changes.compose(changes);
          if (selectionSet) onSelect?.();
        }),
        formatKeys(),
        // Pasted and dropped pictures are sent, and go into the text where they were put.
        EditorView.domEventHandlers({
          paste(event, view) {
            const files = picturesIn(event.clipboardData);
            if (!files.length) return false;
            event.preventDefault();
            addPictures(files, view.state.selection.main.head);
            return true;
          },
          drop(event, view) {
            const files = picturesIn(event.dataTransfer);
            if (!files.length) return false;
            event.preventDefault();
            addPictures(files, view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head);
            return true;
          },
        }),
        markdown({
          base: markdownLanguage,
          completeHTMLTags: false,
          // The page does not read these either. See src/shared/markdown.js.
          extensions: [starSyntax, { remove: ['IndentedCode', 'HTMLBlock', 'HTMLTag'] }],
        }),
        drawn.extension,
        quietMarks,
        blockPreview({ space, star, isWanted: isAlone }),
        yCollab(note.text, null, { undoManager }),
        // After the text itself, so that it already has the new letters when it looks up a cursor.
        sharedCursors(space.live, note, () => space.following?.id ?? null),
        keymap.of([
          { key: 'Tab', run: tabInLists(indentMore), shift: tabInLists(indentLess) },
          ...yUndoManagerKeymap, ...searchKeymap, ...defaultKeymap,
        ]),
        look,
        syntaxHighlighting(colors),
      ],
    }),
  });
  return {
    view,
    dom: view.dom,
    /** The formatting buttons. */
    bar: toolbar(view),
    /**
     * The text and the selection as they are now, for a plugin, which answers a moment later. apply(edits, selection)
     * makes its changes, each counted from the text after the one before, also when somebody wrote meanwhile.
     */
    snapshot() {
      const { from, to } = view.state.selection.main;
      const one = { changes: ChangeSet.empty(view.state.doc.length) };
      snapshots.add(one);
      return {
        text: view.state.doc.toString(),
        from,
        to,
        apply(edits, selection) {
          if (!snapshots.has(one)) return;
          const made = edits.reduce((all, edit) => all.compose(ChangeSet.of(edit, all.newLength)), ChangeSet.empty(one.changes.length));
          const since = one.changes.map(made, true);
          const place = (at) => since.mapPos(at, 1);
          view.dispatch({ changes: made.map(one.changes), ...(selection && { selection: { anchor: place(selection.from), head: place(selection.to) }, scrollIntoView: true }), userEvent: 'input.plugin' });
          one.changes = since;
          if (selection) view.focus();
        },
        close: () => snapshots.delete(one),
      };
    },
    /** After the page came next to the text, or went. */
    redrawBlocks: () => drawn.refresh(view),
    /** After stars were added, renamed or deleted. */
    redrawLinks: () => redrawLinks(view),
    /** Scrolls to a heading. */
    goTo(name) {
      const key = nameKey(name);
      for (let n = 1; n <= view.state.doc.lines; n += 1) {
        const line = view.state.doc.line(n);
        const match = /^#{1,6}\s+(.*?)\s*#*$/.exec(line.text);
        if (!match || nameKey(match[1]) !== key) continue;
        view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 16 }) });
        return;
      }
    },
    /** Puts the cursor at the start of a line, counted from 0, at the top of the screen: for a heading. */
    goToTop(at) {
      if (at >= view.state.doc.lines) return;
      const { from } = view.state.doc.line(at + 1);
      view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'start', yMargin: 16 }) });
      view.focus();
    },
    /** Puts the cursor at the end of a line, counted from 0, in the middle of the screen. */
    goToLine(at) {
      if (at >= view.state.doc.lines) return;
      const { to } = view.state.doc.line(at + 1);
      view.dispatch({ selection: { anchor: to }, effects: EditorView.scrollIntoView(to, { y: 'center' }) });
      view.focus();
    },
    destroy() {
      view.destroy();
      undoManager.destroy();
    },
  };
}
