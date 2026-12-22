import { compareValues, valuesOf } from '../../../shared/properties.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { moment, plural } from '../format.js';
import { empty, icon, openDialog, toast } from '../ui.js';
import { boardView, newBoardDialog } from './board.js';
import { savedViewsDialog } from './saved-views.js';
import { locale, tr } from '../../../shared/i18n.js';

const PAGE = 200; // rows shown at a time
const FIRST_COLUMNS = 3; // properties shown before you choose
const MOST_LANES = 12; // a property with more values than this is not what a board starts with
const ASK_STARS = 50; // more changed stars than this, and the page asks for all of them
const NEW_BOARD = '+';
const columnsKey = (space) => `helios.property-columns.${space.id}`;
const boardKey = (space) => `helios.property-board.${space.id}`;
const shown = (value) => (Array.isArray(value) ? value.join(', ') : value ?? '');

function stored(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

/** The properties that stars have, the one that is used most first. */
function keysOf(stars) {
  const counts = new Map();
  for (const { properties } of stars) for (const key of Object.keys(properties)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** What a board goes by at first: the status, or else the property most used that has only a few values. */
function firstGroup(stars, keys) {
  if (keys.some(({ key }) => key === 'status')) return 'status';
  return keys.find(({ key }) => {
    const values = new Set(stars.flatMap((star) => valuesOf(star, key)));
    return values.size > 1 && values.size <= MOST_LANES;
  })?.key ?? null;
}

/**
 * Every star with its sector, tags and properties: as the rows of a table, or on a board, in columns by one property.
 * Filter, sort, and save what you see as a view.
 */
export async function propertiesView(space) {
  let { keys, stars } = await api.get(`${space.path}/properties`);
  const known = () => new Set(keys.map(({ key }) => key));
  const columnsBefore = stored(columnsKey(space));
  let chosen = Array.isArray(columnsBefore) ? columnsBefore.filter((key) => typeof key === 'string') : keys.slice(0, FIRST_COLUMNS).map(({ key }) => key);
  // How the board was left: its property, and the columns of each property in their order.
  const board = { layout: 'table', group: null, lanes: {}, ...stored(boardKey(space)) };
  board.group ??= firstGroup(stars, keys);
  let sort = { by: 'title', isUp: true };
  let limit = PAGE;
  const filter = { text: '', sector: '', tag: '' };
  const keepBoard = () => localStorage.setItem(boardKey(space), JSON.stringify(board));

  const sectorPath = (id) => (id ? space.names.pathOf(id).join(' / ') : '');
  const value = (star, column) => {
    if (column === 'title') return star.title;
    if (column === 'sector') return sectorPath(star.sectorId);
    if (column === 'tags') return star.tags;
    if (column === 'updated') return star.updatedAt;
    return star.properties[column.slice(2)];
  };
  const columns = () => [
    ['title', tr`Title`], ['sector', tr`Sector`], ['tags', tr`Tags`],
    ...chosen.filter((key) => known().has(key)).map((key) => [`p:${key}`, key]),
    ['updated', tr`Changed`],
  ];

  const search = h('input', { type: 'search', placeholder: tr`Filter by title`, 'aria-label': tr`Filter by title`, oninput: () => { filter.text = search.value.trim().toLowerCase(); limit = PAGE; draw(); } });
  const sectorSelect = h('select', { 'aria-label': tr`Sector`, onchange: () => { filter.sector = sectorSelect.value; limit = PAGE; draw(); } });
  const tagSelect = h('select', { 'aria-label': tr`Tag`, onchange: () => { filter.tag = tagSelect.value; limit = PAGE; draw(); } });
  const groupSelect = h('select', { 'aria-label': tr`Columns by`, onchange: () => chooseGroup() });
  const columnsButton = h('button', { type: 'button', class: 'button', onclick: () => chooseColumns() }, icon('table', 18), h('span', {}));
  const viewsButton = h('button', { type: 'button', class: 'button', onclick: () => views() }, tr`Saved views`);
  const layouts = h('div', { class: 'modes', role: 'group', 'aria-label': tr`Layout` }, [['table', tr`Table`], ['board', tr`Board`]].map(([name, label]) => h('button', {
    type: 'button',
    'data-layout': name,
    onclick: () => {
      board.layout = name;
      keepBoard();
      draw();
    },
  }, label)));
  const count = h('p', { class: 'quiet properties-count', 'aria-live': 'polite' });
  const table = h('table', { class: 'properties' });
  const content = h('div', {});
  const tableBox = h('div', { class: 'table-box card' }, table);
  const more = h('div', { class: 'form-actions' });
  const lanes = boardView(space, {
    move,
    keep(order) {
      board.lanes[board.group] = order;
      keepBoard();
      draw();
    },
  });

  function drawFilters() {
    const sectors = space.sectors.map((sector) => [sector.id, sectorPath(sector.id)]).sort((a, b) => a[1].localeCompare(b[1]));
    sectorSelect.replaceChildren(h('option', { value: '' }, tr`All sectors`), ...sectors.map(([id, name]) => h('option', { value: String(id) }, name)));
    sectorSelect.value = filter.sector;
    const tags = [...new Set(stars.flatMap((star) => star.tags))].sort((a, b) => a.localeCompare(b));
    tagSelect.replaceChildren(h('option', { value: '' }, tr`All tags`), ...tags.map((tag) => h('option', { value: tag }, `#${tag}`)));
    tagSelect.value = filter.tag;
    // A board can go by a property that no star has yet.
    const groups = [...new Set([...keys.map(({ key }) => key), ...board.group ? [board.group] : []])];
    groupSelect.replaceChildren(...groups.map((key) => h('option', { value: key }, tr`Columns by ${key}`)), space.mayEdit ? h('option', { value: NEW_BOARD }, tr`Another property…`) : '');
    groupSelect.value = board.group ?? '';
  }

  /** The sector and the sectors inside it. */
  function within(sectorId) {
    const ids = new Set([sectorId]);
    for (let grew = true; grew;) {
      grew = false;
      for (const sector of space.sectors) if (ids.has(sector.parentId) && !ids.has(sector.id)) grew = ids.add(sector.id);
    }
    return ids;
  }

  /** The stars that the filters leave, in order. */
  function rowsNow() {
    const inSector = filter.sector ? within(Number(filter.sector)) : null;
    const rows = stars.filter((star) => (!filter.text || star.title.toLowerCase().includes(filter.text))
      && (!inSector || inSector.has(star.sectorId))
      && (!filter.tag || star.tags.some((tag) => tag === filter.tag || tag.startsWith(`${filter.tag}/`))));
    return rows.sort((a, b) => {
      const order = compareValues(value(a, sort.by), value(b, sort.by));
      const isEmpty = !shown(value(a, sort.by)) || !shown(value(b, sort.by));
      return (isEmpty || sort.isUp ? order : -order) || a.title.localeCompare(b.title);
    });
  }

  function draw() {
    const isBoard = board.layout === 'board';
    for (const button of layouts.children) button.setAttribute('aria-pressed', String(button.dataset.layout === board.layout));
    columnsButton.lastChild.textContent = isBoard ? tr`On the cards` : tr`Columns`;
    groupSelect.hidden = !isBoard || !board.group;
    const rows = rowsNow();
    count.textContent = rows.length === stars.length ? plural(stars.length, 'star', 'stars') : tr`${plural(rows.length, 'star', 'stars')} of ${stars.length.toLocaleString(locale())}`;
    const part = !stars.length ? empty(tr`No stars yet`, tr`Stars appear here with their properties.`)
      : !isBoard ? tableBox
        : board.group ? lanes.box
          : empty(tr`No board yet`, space.mayEdit
            ? tr`A board puts the stars in columns by one of their properties, like “status: draft”. Moving a star changes that line in its note.`
            : tr`A board puts the stars in columns by one of their properties, like “status: draft”. No star has any yet.`,
          ...space.mayEdit ? [h('button', { type: 'button', class: 'button primary', onclick: newBoard }, tr`Make a board`)] : []);
    if (content.firstChild !== part) content.replaceChildren(part);
    if (isBoard) {
      more.replaceChildren();
      if (stars.length && board.group) {
        const drawn = lanes.draw({ key: board.group, stars, shown: rows, order: board.lanes[board.group] ?? [], fields: chosen });
        if (drawn?.more) more.replaceChildren(h('p', { class: 'quiet' }, tr`“${board.group}” has ${plural(drawn.more, tr`more value`, tr`more values`)} than fit on a board. The ones used most are here.`));
      }
    } else drawTable(rows);
  }

  function drawTable(rows) {
    const list = columns();
    table.replaceChildren(
      h('caption', { class: 'visually-hidden' }, tr`Stars with their properties. The column headings sort.`),
      h('thead', {}, h('tr', {}, list.map(([key, label]) => {
        const isSorted = sort.by === key;
        return h('th', { scope: 'col', 'aria-sort': isSorted ? (sort.isUp ? 'ascending' : 'descending') : 'none' },
          h('button', { type: 'button', class: 'sort', onclick: () => { sort = { by: key, isUp: isSorted ? !sort.isUp : true }; draw(); table.querySelector(`th:nth-child(${list.findIndex(([one]) => one === key) + 1}) button`)?.focus(); } },
            label, h('span', { class: 'sort-mark', 'aria-hidden': 'true' }, isSorted ? (sort.isUp ? '↑' : '↓') : '')));
      }))),
      h('tbody', {}, rows.slice(0, limit).map((star) => h('tr', {}, list.map(([key]) => {
        if (key === 'title') return h('th', { scope: 'row' }, h('a', { href: space.starPath(star.id) }, star.title));
        if (key === 'tags') return h('td', {}, star.tags.map((tag) => h('a', { class: 'tag', href: `${space.base}/tags/${tag.split('/').map(encodeURIComponent).join('/')}` }, `#${tag}`)));
        if (key === 'updated') return h('td', { class: 'quiet' }, moment(star.updatedAt));
        return h('td', {}, shown(value(star, key)));
      })))),
    );
    more.replaceChildren(...rows.length > limit ? [h('button', { type: 'button', class: 'button', onclick: () => { limit += PAGE; draw(); } }, tr`Show ${Math.min(PAGE, rows.length - limit)} more`)] : []);
  }

  function chooseColumns() {
    const isBoard = board.layout === 'board';
    const boxes = keys.map(({ key, count: uses }) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: key, checked: chosen.includes(key) }), key, h('span', { class: 'quiet' }, ` ${plural(uses, 'star', 'stars')}`)));
    const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'columns-title' },
      h('h2', { id: 'columns-title' }, isBoard ? tr`On the cards` : tr`Columns`),
      keys.length ? h('p', {}, isBoard ? tr`Which properties to show on a card, besides the title and the sector.` : tr`Which properties to show, besides the title, sector, tags and when it changed.`) : h('p', {}, tr`No star has properties yet.`),
      h('form', {
        class: 'column-choice',
        onsubmit: (event) => {
          event.preventDefault();
          chosen = boxes.map((label) => label.querySelector('input')).filter((box) => box.checked).map((box) => box.value);
          localStorage.setItem(columnsKey(space), JSON.stringify(chosen));
          dialog.close();
          draw();
          columnsButton.focus();
        },
      },
      h('div', { class: 'column-list' }, boxes),
      h('div', { class: 'form-actions' },
        h('button', { class: 'button primary' }, tr`Show these`),
        h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`))));
    (boxes[0]?.querySelector('input') ?? dialog.querySelector('button'))?.focus();
  }

  /* The board */

  function newBoard() {
    newBoardDialog(known(), (key, order) => {
      board.group = key;
      board.lanes[key] = order;
      keepBoard();
      // The table shows it as well, once a star has it.
      if (!chosen.includes(key)) chosen.push(key);
      drawFilters();
      draw();
    });
  }
  function chooseGroup() {
    if (groupSelect.value === NEW_BOARD) {
      groupSelect.value = board.group ?? '';
      return newBoard();
    }
    board.group = groupSelect.value;
    keepBoard();
    draw();
  }

  const replace = (star) => { stars = stars.map((one) => (one.id === star.id ? star : one)); };
  /** Gives a star another value. It is on its new place at once, and back when that fails. */
  async function move(star, from, to, isByMenu) {
    const key = board.group;
    const before = star.properties[key];
    const next = { ...star.properties };
    if (Array.isArray(before)) next[key] = [...new Set(before.map((one) => (one === from ? to : one)).filter(Boolean))];
    else if (to) next[key] = to;
    else delete next[key];
    replace({ ...star, properties: next });
    draw();
    try {
      const { star: saved } = await api.put(`${space.path}/stars/${star.id}/properties`, { key, from, to });
      replace(saved);
      keys = keysOf(stars);
      drawFilters();
      draw();
      if (isByMenu) toast(to ? tr`“${star.title}” is in “${to}” now.` : tr`“${star.title}” has no ${key} now.`);
    } catch (error) {
      replace(star);
      draw();
      toast(error.message);
      reloadSoon();
    }
  }

  /* Saved views: yours only. */

  const views = () => savedViewsDialog(space, {
    path: '/property-views',
    none: tr`None yet. A view keeps the layout, the columns, their order and the filters.`,
    state: () => ({
      layout: board.layout,
      columns: chosen,
      sortBy: sort.by,
      isUp: sort.isUp,
      text: filter.text || null,
      sector: filter.sector ? Number(filter.sector) : null,
      tag: filter.tag || null,
      group: board.group,
      lanes: board.lanes[board.group] ?? [],
    }),
    apply(state) {
      board.layout = state.layout;
      board.group = state.group ?? board.group;
      if (state.group) board.lanes[state.group] = state.lanes;
      keepBoard();
      chosen = state.columns;
      localStorage.setItem(columnsKey(space), JSON.stringify(chosen));
      sort = { by: state.sortBy, isUp: state.isUp };
      Object.assign(filter, { text: state.text ?? '', sector: state.sector && space.sector(state.sector) ? String(state.sector) : '', tag: state.tag ?? '' });
      search.value = filter.text;
      limit = PAGE;
      drawFilters();
      draw();
      viewsButton.focus();
    },
  });

  /* Changes by others */

  let timer;
  let isLeft = false;
  let changed = new Set(); // stars with other text, or null when the tree changed
  async function reload() {
    const asked = changed;
    changed = new Set();
    try {
      if (asked && asked.size <= ASK_STARS) {
        const { stars: some } = await api.get(`${space.path}/properties?stars=${[...asked].join(',')}`);
        const fresh = new Map(some.map((star) => [star.id, star]));
        stars = stars.map((star) => fresh.get(star.id) ?? star);
        keys = keysOf(stars);
      } else ({ keys, stars } = await api.get(`${space.path}/properties`));
      if (isLeft) return;
      drawFilters();
      draw();
    } catch {
      // The page stays as it was.
    }
  }
  const reloadSoon = (star) => {
    if (star && changed) changed.add(star);
    else changed = null;
    clearTimeout(timer);
    timer = setTimeout(reload, 1500);
  };
  const offs = [space.on('tree', () => reloadSoon()), space.live.on('text', ({ star }) => reloadSoon(star))];

  drawFilters();
  draw();
  return {
    title: tr`Properties · ${space.galaxy.name}`,
    content: h('div', { class: 'page wide-page properties-page' },
      h('div', { class: 'page-head' }, h('h1', {}, tr`Properties`), h('div', { class: 'page-tools' }, layouts, viewsButton, columnsButton)),
      h('p', { class: 'quiet' }, tr`Properties are the lines between --- at the top of a note, like “status: draft”. A line “status:: draft” in the text counts too.`),
      h('div', { class: 'properties-filters' }, groupSelect, search, sectorSelect, tagSelect, count),
      content,
      more),
    leave() {
      isLeft = true;
      clearTimeout(timer);
      offs.forEach((off) => off());
    },
  };
}
