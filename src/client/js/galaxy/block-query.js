import { asText, readQuery, runQuery } from '../../../shared/query.js';
import { h } from '../dom.js';
import { dateTimeIn, plainDate, plural, timeIn, todayIn } from '../format.js';
import { problem } from './blocks.js';
import { drawFromStars } from './galaxy-stars.js';
import { showWords } from './markdown-view.js';
import { tr } from '../../../shared/i18n.js';

/* A table or a list of stars that a ```dataview block asks for. */

const PAGE = 100;

export function draw(node, { source }, { space, star }) {
  const wrong = (error) => node.replaceChildren(problem('query', source, error.message));
  let query;
  try {
    query = readQuery(source);
  } catch (error) {
    wrong(error);
    return null;
  }
  let shown = PAGE;
  let last = null;

  /** One value, as text with its links, or as a link to its star. */
  function show(value) {
    if (Array.isArray(value)) return value.flatMap((one, i) => [i > 0 && ', ', show(one)]);
    if (value === null || value === undefined) return h('span', { class: 'quiet' }, '–');
    if (typeof value === 'object' && 'title' in value) return h('a', { class: 'star-link', href: space.starPath(value.star) }, value.title);
    if (typeof value === 'object' && 'date' in value) return h('time', { datetime: value.date }, `${plainDate(value.date)}${value.time ? `, ${value.time}` : ''}`);
    return typeof value === 'string' ? showWords(space, star, value) : asText(value);
  }

  function drawRows({ kind, head, rows }) {
    const some = rows.slice(0, shown);
    const more = rows.length > some.length && h('button', { type: 'button', class: 'button text', onclick: () => {
      shown += PAGE * 5;
      drawRows({ kind, head, rows });
    } }, tr`Show ${Math.min(PAGE * 5, rows.length - some.length)} more`);
    if (!rows.length) return node.replaceChildren(h('p', { class: 'quiet' }, tr`No star fits this query.`));
    const list = kind === 'list'
      ? h('ul', {}, some.map(({ cells }) => h('li', {}, cells.flatMap((value, i) => [i > 0 && ': ', show(value)]))))
      : h('div', { class: 'table-box', tabindex: 0, role: 'group', 'aria-label': tr`Table of stars` }, h('table', {},
        h('thead', {}, h('tr', {}, head.map((name) => h('th', { scope: 'col' }, name)))),
        h('tbody', {}, some.map(({ cells }) => h('tr', {}, cells.map((value) => h('td', {}, show(value))))))));
    node.replaceChildren(...[list, h('div', { class: 'drawn-tools' }, h('span', { class: 'query-count' }, (rows[0].star ? plural(rows.length, 'star', 'stars') : plural(rows.length, 'group', 'groups'))), more)].filter(Boolean));
  }

  const { timezone } = space.app.user ?? {};
  const local = dateTimeIn(timezone);
  return drawFromStars(space, node, {
    draw(stars) {
      try {
        const all = stars.map((one) => ({ ...one, path: space.names.pathOf(one.sectorId) }));
        const found = runQuery(query, all, { today: todayIn(timezone), time: timeIn(timezone), local, self: all.find((one) => one.id === star.id) });
        // Typing elsewhere in the galaxy does not draw it again.
        if (JSON.stringify(found) === last) return;
        last = JSON.stringify(found);
        drawRows(found);
      } catch (error) {
        last = null;
        wrong(error);
      }
    },
    waiting: () => node.replaceChildren(h('p', { class: 'quiet' }, tr`Looking through the stars…`)),
    failed: wrong,
  });
}
