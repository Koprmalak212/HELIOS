import { AXIS, GRID, INK, INK_2, INK_3, numberText, SURFACE } from '../../../shared/plot.js';
import { h, s } from '../dom.js';
import { tr } from '../../../shared/i18n.js';

// What graphs and charts have in common: their tree as elements, the numbers at a place, and the table under them.

// Graphs and charts are drawn in the colours of HELIOS, which a read-only page keeps. Here they take those of the theme.
const THEMED = new Map([[INK, 'var(--ink)'], [INK_2, 'var(--ink-2)'], [INK_3, 'var(--ink-3)'], [GRID, 'var(--line)'], [AXIS, 'var(--line-strong)'], [SURFACE, 'var(--planet)']]);
export function nodeOf(tree) {
  if (typeof tree !== 'object') return tree;
  const node = s(tree.tag, tree.attrs, tree.children.map(nodeOf));
  for (const name of ['fill', 'stroke']) {
    if (THEMED.has(tree.attrs[name])) node.style[name] = THEMED.get(tree.attrs[name]);
  }
  return node;
}

/** What each colour is. `items` is [{ name, mark }] with the mark as a tree. */
export const legend = (items) => h('ul', { class: 'drawn-legend' }, items.map(({ name, mark }) => h('li', {}, nodeOf(mark), name)));

/** All numbers, to open under the picture. `table` is { head, rows } or a function that gives it. */
export function numbers(table) {
  const box = h('div', { class: 'table-box', tabindex: 0, role: 'group', 'aria-label': tr`Numbers` });
  const fill = () => {
    const { head, rows } = typeof table === 'function' ? table() : table;
    box.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, head.map((name) => h('th', { scope: 'col' }, name)))), h('tbody', {}, rows.map((row) => h('tr', {}, row.map((cell) => h('td', {}, cell)))))));
  };
  return h('details', { ontoggle: (event) => { if (event.currentTarget.open) fill(); } }, h('summary', {}, tr`Numbers`), box);
}

/**
 * The little card with the numbers at a place. show(x, y, title, lines) puts it next to that place and says the same to
 * a screen reader; `lines` is [{ name, color, value }].
 */
export function readout(width) {
  const card = h('div', { class: 'drawn-tip', 'aria-hidden': 'true', hidden: true });
  const spoken = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  return {
    nodes: [card, spoken],
    show(x, y, title, lines, { isSpoken = false } = {}) {
      card.replaceChildren(h('p', {}, title), ...lines.map(({ name, color, value }) => h('p', {},
        s('svg', { viewBox: '0 0 12 12', width: 12, height: 12 }, s('path', { d: 'M1 6h10', stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round' })),
        h('strong', {}, value === null ? '–' : numberText(value)), h('span', {}, name))));
      card.hidden = false;
      const { offsetWidth, offsetHeight } = card;
      const left = x + 14 + offsetWidth > width() ? x - 14 - offsetWidth : x + 14;
      card.style.left = `${Math.max(0, Math.min(width() - offsetWidth, left))}px`;
      card.style.top = `${Math.max(0, y - offsetHeight / 2)}px`;
      if (isSpoken) spoken.textContent = `${title}: ${lines.map(({ name, value }) => `${name} ${value === null ? 'nothing' : numberText(value)}`).join(', ')}`;
    },
    hide() {
      card.hidden = true;
      spoken.textContent = '';
    },
  };
}

/** Calls draw(width) when the box gets another width, also the first time it is on the page. */
export function onWidth(box, draw) {
  let width = 0;
  new ResizeObserver(([entry]) => {
    const next = Math.round(entry.contentRect.width);
    if (!next || next === width) return;
    width = next;
    draw(width);
  }).observe(box);
}
