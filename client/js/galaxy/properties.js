import { api } from '../api.js';
import { h } from '../dom.js';
import { moment, plural } from '../format.js';
import { empty, icon, openDialog } from '../ui.js';

const PAGE = 200; // rows shown at a time
const FIRST_COLUMNS = 3; // properties shown before you choose
const columnsKey = (space) => `helios.property-columns.${space.id}`;
const shown = (value) => (Array.isArray(value) ? value.join(', ') : value ?? '');
const NUMBER = /^-?\d+(?:\.\d+)?$/;

/** Compares two values of a column: numbers as numbers, the rest as text. Empty ones go last either way. */
function compare(a, b) {
  const [x, y] = [shown(a), shown(b)];
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
  if (NUMBER.test(x) && NUMBER.test(y)) return Number(x) - Number(y);
  return x.localeCompare(y, 'en', { numeric: true, sensitivity: 'base' });
}

/** Every star as a row, with its sector, tags and the properties you choose as columns. Sort and filter. */
export async function propertiesView(space) {
  let { keys, stars } = await api.get(`${space.path}/properties`);
  const known = () => new Set(keys.map(({ key }) => key));
  let chosen = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(columnsKey(space)));
      if (Array.isArray(saved)) return saved.filter((key) => typeof key === 'string');
    } catch {
      // Chosen again below.
    }
    return keys.slice(0, FIRST_COLUMNS).map(({ key }) => key);
  })();
  let sort = { by: 'title', isUp: true };
  let limit = PAGE;
  const filter = { text: '', sector: '', tag: '' };

  const sectorPath = (id) => (id ? space.names.pathOf(id).join(' / ') : '');
  const value = (star, column) => {
    if (column === 'title') return star.title;
    if (column === 'sector') return sectorPath(star.sectorId);
    if (column === 'tags') return star.tags;
    if (column === 'updated') return star.updatedAt;
    return star.properties[column.slice(2)];
  };
  const columns = () => [
    ['title', 'Title'], ['sector', 'Sector'], ['tags', 'Tags'],
    ...chosen.filter((key) => known().has(key)).map((key) => [`p:${key}`, key]),
    ['updated', 'Changed'],
  ];

  const search = h('input', { type: 'search', placeholder: 'Filter by title', 'aria-label': 'Filter by title', oninput: () => { filter.text = search.value.trim().toLowerCase(); limit = PAGE; draw(); } });
  const sectorSelect = h('select', { 'aria-label': 'Sector', onchange: () => { filter.sector = sectorSelect.value; limit = PAGE; draw(); } });
  const tagSelect = h('select', { 'aria-label': 'Tag', onchange: () => { filter.tag = tagSelect.value; limit = PAGE; draw(); } });
  const columnsButton = h('button', { type: 'button', class: 'button', onclick: () => chooseColumns() }, icon('table', 18), 'Columns');
  const count = h('p', { class: 'quiet properties-count', 'aria-live': 'polite' });
  const table = h('table', { class: 'properties' });
  const more = h('div', { class: 'form-actions' });

  function drawFilters() {
    const sectors = space.sectors.map((sector) => [sector.id, sectorPath(sector.id)]).sort((a, b) => a[1].localeCompare(b[1]));
    sectorSelect.replaceChildren(h('option', { value: '' }, 'All sectors'), ...sectors.map(([id, name]) => h('option', { value: String(id) }, name)));
    sectorSelect.value = filter.sector;
    const tags = [...new Set(stars.flatMap((star) => star.tags))].sort((a, b) => a.localeCompare(b));
    tagSelect.replaceChildren(h('option', { value: '' }, 'All tags'), ...tags.map((tag) => h('option', { value: tag }, `#${tag}`)));
    tagSelect.value = filter.tag;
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

  function draw() {
    const inSector = filter.sector ? within(Number(filter.sector)) : null;
    const rows = stars.filter((star) => (!filter.text || star.title.toLowerCase().includes(filter.text))
      && (!inSector || inSector.has(star.sectorId))
      && (!filter.tag || star.tags.some((tag) => tag === filter.tag || tag.startsWith(`${filter.tag}/`))));
    rows.sort((a, b) => {
      const order = compare(value(a, sort.by), value(b, sort.by));
      const isEmpty = !shown(value(a, sort.by)) || !shown(value(b, sort.by));
      return (isEmpty || sort.isUp ? order : -order) || a.title.localeCompare(b.title);
    });
    count.textContent = rows.length === stars.length ? plural(stars.length, 'star') : `${plural(rows.length, 'star')} of ${stars.length.toLocaleString('en')}`;
    const list = columns();
    table.replaceChildren(
      h('caption', { class: 'visually-hidden' }, 'Stars with their properties. The column headings sort.'),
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
    more.replaceChildren(...rows.length > limit ? [h('button', { type: 'button', class: 'button', onclick: () => { limit += PAGE; draw(); } }, `Show ${Math.min(PAGE, rows.length - limit)} more`)] : []);
  }

  function chooseColumns() {
    const boxes = keys.map(({ key, count: uses }) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: key, checked: chosen.includes(key) }), key, h('span', { class: 'quiet' }, ` ${plural(uses, 'star')}`)));
    const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'columns-title' },
      h('h2', { id: 'columns-title' }, 'Columns'),
      keys.length ? h('p', {}, 'Which properties to show, besides the title, sector, tags and when it changed.') : h('p', {}, 'No star has properties yet.'),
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
        h('button', { class: 'button primary' }, 'Show these'),
        h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Cancel'))));
    (boxes[0]?.querySelector('input') ?? dialog.querySelector('button'))?.focus();
  }

  let timer;
  async function reload() {
    try {
      ({ keys, stars } = await api.get(`${space.path}/properties`));
      drawFilters();
      draw();
    } catch {
      // The page stays as it was.
    }
  }
  const reloadSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(reload, 1500);
  };
  const offs = [space.on('tree', reloadSoon), space.live.on('links', reloadSoon)];

  drawFilters();
  draw();
  return {
    title: `Properties · ${space.galaxy.name}`,
    content: h('div', { class: 'page wide-page properties-page' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Properties'), columnsButton),
      h('p', { class: 'quiet' }, 'Properties are the lines between --- at the top of a note, like “status: draft”.'),
      h('div', { class: 'properties-filters' }, search, sectorSelect, tagSelect, count),
      stars.length ? h('div', { class: 'table-box card' }, table) : empty('No stars yet', 'Stars appear here with their properties.'),
      more),
    leave() {
      clearTimeout(timer);
      offs.forEach((off) => off());
    },
  };
}
