import { h } from '../dom.js';
import { plural } from '../format.js';
import { lineDiff } from './diff.js';
import { tr } from '../../../shared/i18n.js';

/** Unchanged lines that stay around a change. */
const AROUND = 2;

/** The lines that change when one text becomes another, with a few around them. Null when nothing changes. */
export function changedLines(from, to) {
  const lines = lineDiff(from, to);
  if (lines.every((line) => line.type === 'same')) return null;
  const isNear = lines.map((_, i) => lines.slice(Math.max(0, i - AROUND), i + AROUND + 1).some((line) => line.type !== 'same'));
  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    const { type, text } = lines[i];
    if (isNear[i]) rows.push(h(type === 'in' ? 'ins' : type === 'out' ? 'del' : 'span', {}, text || ' '));
    else {
      let end = i;
      while (end < lines.length && !isNear[end]) end += 1;
      rows.push(h('span', { class: 'skipped' }, tr`${plural(end - i, 'line', 'lines')} the same`));
      i = end - 1;
    }
  }
  return h('div', { class: 'changes', role: 'group', 'aria-label': tr`Changes` }, rows);
}
