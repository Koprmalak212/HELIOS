import { StateEffect } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import * as Y from 'yjs';
import { CREW_COLORS } from '../../../shared/colors.js';
import { h } from '../dom.js';

const SEND_AFTER = 60;
const moved = StateEffect.define();
const classFor = (color) => `person-${Math.max(0, CREW_COLORS.indexOf(color))}`;

const look = EditorView.baseTheme({
  ...Object.fromEntries(CREW_COLORS.map((color, i) => [`.person-${i}`, { '--person': color }])),
  '.cm-person-selection': { backgroundColor: 'color-mix(in srgb, var(--person) 28%, transparent)' },
  '.cm-person': { position: 'relative', zIndex: '1', marginLeft: '-1px', marginRight: '-1px', borderLeft: '2px solid var(--person)' },
  '.cm-person-name': {
    position: 'absolute', bottom: '100%', left: '-2px', padding: '0.1rem 0.4rem', borderRadius: '6px 6px 6px 0', backgroundColor: 'var(--person)', color: '#0a1128',
    fontFamily: 'var(--font-ui)', fontSize: '0.75rem', fontStyle: 'normal', fontWeight: '600', letterSpacing: '0', lineHeight: '1.35', whiteSpace: 'nowrap', pointerEvents: 'none', userSelect: 'none',
  },
  // On the first line there is no room above it.
  '.cm-line:first-child .cm-person-name': { top: '100%', bottom: 'auto', borderRadius: '0 6px 6px 6px' },
});

/** The cursor of somebody else. A new one is drawn each time it moves, which shows the name again for a while. */
class Caret extends WidgetType {
  constructor(person, position) {
    super();
    this.person = person;
    this.position = position;
  }

  eq(other) {
    return other.position === this.position && other.person.id === this.person.id && other.person.name === this.person.name && other.person.color === this.person.color;
  }

  toDOM() {
    return h('span', { class: `cm-person ${classFor(this.person.color)}`, 'data-connection': this.person.id, 'aria-hidden': 'true' }, '⁠', h('span', { class: 'cm-person-name' }, this.person.name));
  }

  ignoreEvent() { return true; }
}

const encode = (text, index) => btoa(String.fromCharCode(...Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index))));
function decode(note, position) {
  try {
    const relative = Y.decodeRelativePosition(Uint8Array.from(atob(position), (one) => one.charCodeAt(0)));
    const found = Y.createAbsolutePositionFromRelativePosition(relative, note.doc);
    return found?.type === note.text ? found.index : null;
  } catch {
    return null;
  }
}

/** How long after your own typing the cursor of the person you follow leaves your view alone. */
const TYPING_FOR = 3_000;

/**
 * Where in the text the cursor of the person you follow is, to bring it into sight, or null. Not while you are
 * typing in the same note, so your own place stays where it is.
 */
export function cursorToShow({ cursors, followed, decode: place, hasFocus, typedAt, now }) {
  const cursor = followed === null ? null : cursors?.get(followed);
  if (!cursor || (hasFocus && now - typedAt < TYPING_FOR)) return null;
  return place(cursor.head);
}

/** Shows where the others are in a note, and tells them where you are. followed() is the connection you follow. */
export const sharedCursors = (live, note, followed = () => null) => [look, ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.sent = null;
    this.typedAt = 0;
    this.decorations = this.read();
    const redraw = () => view.dispatch({ effects: moved.of(null) });
    const redrawAndShow = ({ star }) => {
      if (star !== note.id) return;
      redraw();
      const at = cursorToShow({
        cursors: live.cursors.get(note.id), followed: followed(), decode: (head) => decode(note, head),
        hasFocus: view.hasFocus, typedAt: this.typedAt, now: Date.now(),
      });
      if (at !== null && at <= view.state.doc.length) view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'nearest', yMargin: 64 }) });
    };
    this.offs = [
      live.on('cursor', redrawAndShow),
      live.on('cursors', redrawAndShow),
      live.on('people', redraw),
      live.on('welcome', () => { this.sent = null; this.tellSoon(); }),
    ];
  }

  update(update) {
    if (update.transactions.some((one) => one.isUserEvent('input') || one.isUserEvent('delete'))) this.typedAt = Date.now();
    if (update.docChanged || update.transactions.some((one) => one.effects.some((effect) => effect.is(moved)))) this.decorations = this.read();
    if (update.docChanged || update.selectionSet || update.focusChanged) this.tellSoon();
  }

  read() {
    const marks = [];
    const { length } = this.view.state.doc;
    for (const { id, anchor, head } of live.cursors.get(note.id)?.values() ?? []) {
      const person = live.people.find((one) => one.id === id);
      const at = person && decode(note, head);
      const from = person && decode(note, anchor);
      if (at == null || from == null || at > length || from > length) continue;
      if (at !== from) marks.push(Decoration.mark({ class: `cm-person-selection ${classFor(person.color)}` }).range(Math.min(at, from), Math.max(at, from)));
      marks.push(Decoration.widget({ widget: new Caret(person, head), side: 1 }).range(at));
    }
    return Decoration.set(marks, true);
  }

  tellSoon() { this.timer ??= setTimeout(() => this.tell(), SEND_AFTER); }

  tell() {
    this.timer = null;
    if (note.isOver) return;
    const { anchor, head } = this.view.state.selection.main;
    const cursor = this.view.hasFocus ? { anchor: encode(note.text, anchor), head: encode(note.text, head) } : null;
    if (JSON.stringify(cursor) === JSON.stringify(this.sent)) return;
    this.sent = cursor;
    live.point(note.id, cursor);
  }

  destroy() {
    clearTimeout(this.timer);
    this.offs.forEach((off) => off());
    if (this.sent && !note.isOver) live.point(note.id, null);
  }
}, { decorations: (plugin) => plugin.decorations })];
