import { Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { h } from '../dom.js';
import { icon } from '../ui.js';
import { commands } from './editor-format.js';
import { tr } from '../../../shared/i18n.js';

const KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const BUTTONS = [
  ['bold', tr`Bold`, 'bold', `${KEY}B`],
  ['italic', tr`Italic`, 'italic', `${KEY}I`],
  ['heading', tr`Heading: 1, 2, 3 and off again`, 'heading'],
  ['bullet', tr`Bulleted list`, 'list'],
  ['number', tr`Numbered list`, 'listNumbered'],
  ['task', tr`Task`, 'task'],
  ['quote', tr`Quote`, 'quote'],
  ['code', tr`Code`, 'code'],
  ['link', tr`Link to a star`, 'link'],
];

/** A row of buttons for the text, for the page to put above the title. Arrow keys move between them; Tab leaves the row. Type / in the text for more. */
export function toolbar(view) {
  const buttons = BUTTONS.map(([name, label, picture, key], i) => h('button', {
    type: 'button',
    class: 'format-button',
    tabindex: i === 0 ? 0 : -1,
    'aria-label': label,
    title: key ? `${label} (${key})` : label,
    // The text keeps its selection when a button is pressed.
    onmousedown: (event) => event.preventDefault(),
    onclick: () => commands[name](view),
  }, icon(picture, 18)));
  const move = (to) => {
    buttons.forEach((button, i) => button.setAttribute('tabindex', i === to ? '0' : '-1'));
    buttons[to].focus();
  };
  return h('div', {
    class: 'format-bar',
    role: 'toolbar',
    'aria-label': tr`Formatting`,
    onkeydown: (event) => {
      const at = buttons.indexOf(document.activeElement);
      if (at < 0) return;
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      move((to + buttons.length) % buttons.length);
    },
  }, buttons, h('span', { class: 'format-hint', 'aria-hidden': 'true' }, tr`Type / for more`));
}

/** The keys for bold and italic. */
export const formatKeys = () => Prec.high(keymap.of([{ key: 'Mod-b', run: commands.bold }, { key: 'Mod-i', run: commands.italic }]));
