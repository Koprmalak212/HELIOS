import { Prec } from '@codemirror/state';
import { keymap, showPanel } from '@codemirror/view';
import { h } from '../dom.js';
import { icon } from '../ui.js';
import { commands } from './editor-format.js';

const KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const BUTTONS = [
  ['bold', 'Bold', 'bold', `${KEY}B`],
  ['italic', 'Italic', 'italic', `${KEY}I`],
  ['heading', 'Heading: 1, 2, 3 and off again', 'heading'],
  ['bullet', 'Bulleted list', 'list'],
  ['number', 'Numbered list', 'listNumbered'],
  ['task', 'Task', 'task'],
  ['quote', 'Quote', 'quote'],
  ['code', 'Code', 'code'],
  ['link', 'Link to a star', 'link'],
];

/** A row of buttons above the text. Arrow keys move between them; Tab leaves the row. Type / in the text for more. */
function toolbar(view) {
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
  const dom = h('div', {
    class: 'format-bar',
    role: 'toolbar',
    'aria-label': 'Formatting',
    onkeydown: (event) => {
      const at = buttons.indexOf(document.activeElement);
      if (at < 0) return;
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      move((to + buttons.length) % buttons.length);
    },
  }, buttons, h('span', { class: 'format-hint', 'aria-hidden': 'true' }, 'Type / for more'));
  return { dom, top: true };
}

/** The toolbar and the keys for bold and italic. */
export const formatting = () => [
  showPanel.of(toolbar),
  Prec.high(keymap.of([{ key: 'Mod-b', run: commands.bold }, { key: 'Mod-i', run: commands.italic }])),
];
