import { isPropertyName, lanesOf, valuesOf } from '../../../shared/properties.js';
import { nameKey } from '../../../shared/syntax.js';
import { h } from '../dom.js';
import { plural } from '../format.js';
import { field, icon, menuButton, openDialog } from '../ui.js';
import { locale, tr } from '../../../shared/i18n.js';

const PAGE = 50; // cards shown in a column at a time

/** A small window with a form. done(values) returns what is wrong, or nothing and the window closes; after() is next. */
function askFor(title, fields, action, done, after) {
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'board-ask' },
    h('h2', { id: 'board-ask' }, title),
    h('form', {
      onsubmit: (event) => {
        event.preventDefault();
        const problem = done(Object.fromEntries(new FormData(event.target)));
        if (!problem) {
          dialog.close();
          return after?.();
        }
        event.target.querySelector('.form-error').textContent = problem;
        event.target.querySelector('.form-error').hidden = false;
      },
    },
    h('p', { class: 'form-error', role: 'alert', hidden: true }),
    fields,
    h('div', { class: 'form-actions' },
      h('button', { class: 'button primary' }, action),
      h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`))));
  dialog.querySelector('input').select();
}

const names = (text) => [...new Map(text.split(',').map((name) => name.trim()).filter(Boolean).map((name) => [nameKey(name), name])).values()];

/** Asks for the property that a new board goes by, and its columns. Nothing is written in a star for it. */
export function newBoardDialog(known, make) {
  const name = h('input', { name: 'key', required: true, maxlength: 60, autocomplete: 'off', value: known.has('status') ? '' : 'status' });
  const lanes = h('input', { name: 'lanes', maxlength: 600, autocomplete: 'off', value: tr`To do, Doing, Done` });
  askFor(tr`New board`, [
    field(tr`Property`, name, { hint: tr`The stars are in columns by this line at the top of their note.` }),
    field(tr`Columns`, lanes, { hint: tr`With commas between them. A star is only changed once you move it.` }),
  ], tr`Make the board`, (values) => {
    const key = values.key.trim().toLowerCase();
    if (!isPropertyName(key)) return tr`A property has a name of letters, numbers and spaces, like “status”. Tags cannot be one.`;
    make(key, names(values.lanes));
  });
}

/**
 * The stars in columns by one property. `on` has what the page does: move(star, from, to, isByMenu), keep(lanes) for
 * the order of the columns, and drawn() when a drag is over.
 */
export function boardView(space, on) {
  const box = h('div', { class: 'board', role: 'group', 'aria-label': tr`Board` });
  const limits = new Map(); // column → cards shown
  let state = null; // what is on the board now: { key, lanes, without }
  let dragged = null; // { star, lane }
  let isWaiting = false; // a change came in during a drag

  const order = () => state.lanes.map((lane) => lane.name);

  // What is in the text of a star as "status:: open" is changed there.
  const mayMove = (star) => space.mayEdit && !star.inText?.includes(state.key);

  function card(star, lane, fields) {
    const others = () => [...state.lanes, ...lane.id ? [{ id: '', name: tr`No ${state.key}` }] : []]
      .filter((one) => one.id !== lane.id)
      .map((one) => [tr`Move to ${one.id ? one.name : `“${one.name}”`}`, () => move(star, lane, one, true)]);
    const facts = fields.filter((key) => key !== state.key && valuesOf(star, key).length);
    return h('li', { class: 'board-card', draggable: mayMove(star) && 'true', 'data-star': star.id },
      h('a', { href: space.starPath(star.id), draggable: 'false', 'data-focus': `card ${star.id} ${lane.id}` }, star.title),
      mayMove(star) && menuButton({ class: 'button text square', 'aria-label': tr`Move “${star.title}”`, 'data-focus': `move ${star.id} ${lane.id}` }, icon('more', 16), others),
      star.sectorId && h('p', { class: 'quiet' }, space.names.pathOf(star.sectorId).join(' / ')),
      space.mayEdit && !mayMove(star) && h('p', { class: 'quiet' }, tr`“${state.key}” is in its text`),
      facts.length > 0 && h('dl', {}, facts.map((key) => h('div', {}, h('dt', {}, key), h('dd', {}, valuesOf(star, key).join(', '))))));
  }

  function section(lane, index, fields) {
    const limit = limits.get(lane.id) ?? PAGE;
    const swap = (by) => {
      const next = order();
      [next[index], next[index + by]] = [next[index + by], next[index]];
      on.keep(next);
      show(lane.id);
    };
    const choices = () => [
      index > 0 && [tr`Move column left`, () => swap(-1)],
      index < state.lanes.length - 1 && [tr`Move column right`, () => swap(1)],
      !lane.total && [tr`Remove column`, () => {
        on.keep(order().filter((name) => nameKey(name) !== lane.id));
        box.querySelector('.lane-new button')?.focus();
      }],
    ];
    const name = lane.id ? lane.name : tr`No ${state.key}`;
    const node = h('section', { class: 'lane', 'data-lane': lane.id, 'aria-label': `${name}, ${plural(lane.stars.length, 'star', 'stars')}` },
      h('header', {},
        h('h2', {}, name),
        h('span', { class: 'quiet', 'aria-hidden': 'true' }, lane.stars.length.toLocaleString(locale())),
        lane.id && (state.lanes.length > 1 || !lane.total) && menuButton({ class: 'button text square', 'aria-label': tr`Column “${name}”`, 'data-focus': `lane ${lane.id}` }, icon('more', 16), choices)),
      h('ul', {}, lane.stars.slice(0, limit).map((star) => card(star, lane, fields))),
      lane.stars.length > limit && h('button', { type: 'button', class: 'button text', onclick: () => { limits.set(lane.id, limit + PAGE); redraw(); } }, tr`Show ${Math.min(PAGE, lane.stars.length - limit)} more`));
    return node;
  }

  let last = null; // what draw() was called with
  const redraw = () => draw(last);
  function draw(input) {
    last = input;
    if (dragged) {
      isWaiting = true;
      return;
    }
    const { key, stars, shown, order: wanted, fields } = input;
    state = { key, ...lanesOf(stars, key, { order: wanted, shown }) };
    const focus = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const { scrollLeft } = box;
    box.replaceChildren(
      ...state.lanes.map((lane, index) => section(lane, index, fields)),
      section({ id: '', name: '', stars: state.without }, -1, fields),
      space.mayEdit ? h('div', { class: 'lane lane-new' }, h('button', { type: 'button', class: 'button text', onclick: addLane }, icon('plus', 18), tr`Add column`)) : '',
    );
    box.scrollLeft = scrollLeft;
    if (focus) focusOn(focus);
    return state;
  }
  const focusOn = (name) => [...box.querySelectorAll('[data-focus]')].find((node) => node.dataset.focus === name)?.focus({ preventScroll: true });

  /** Brings a column into view, without moving the page up or down. */
  function show(id) {
    focusOn(`lane ${id}`);
    const node = [...box.querySelectorAll('.lane')].find((one) => one.dataset.lane === id);
    const [inner, outer] = [node.getBoundingClientRect(), box.getBoundingClientRect()];
    box.scrollLeft += Math.min(0, inner.left - outer.left) || Math.max(0, inner.right - outer.right);
  }

  function addLane() {
    let id = null;
    askFor(tr`Add column`, [field(tr`Name`, h('input', { name: 'name', required: true, maxlength: 100, autocomplete: 'off' }), { hint: tr`Moving a star here writes “${state.key}:” and this name at the top of its note.` })], tr`Add column`, ({ name }) => {
      if (!name.trim()) return tr`Give the column a name.`;
      if (state.lanes.some((lane) => lane.id === nameKey(name))) return tr`There is a column with this name already.`;
      id = nameKey(name);
      on.keep([...order(), name.trim()]);
    }, () => show(id));
  }

  async function move(star, from, to, isByMenu = false) {
    const value = from.id ? valuesOf(star, state.key).find((one) => nameKey(one) === from.id) ?? null : null;
    await on.move(star, value, to.id ? to.name : null, isByMenu);
    if (isByMenu) focusOn(`move ${star.id} ${to.id}`);
  }

  /* Dragging. On a touch screen and with the keyboard, the menu of a card does the same. */

  const laneAt = (event) => event.target.closest?.('.lane[data-lane]');
  const clear = () => box.querySelectorAll('.drop').forEach((node) => node.classList.remove('drop'));
  const laneOf = (node) => state.lanes.find((lane) => lane.id === node.dataset.lane) ?? { id: '' };
  box.addEventListener('dragstart', (event) => {
    const node = event.target.closest?.('.board-card[draggable]');
    if (!node) return;
    const star = last.stars.find((one) => one.id === Number(node.dataset.star));
    dragged = { star, lane: laneOf(laneAt(event)) };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', star.title);
    node.classList.add('dragged');
  });
  box.addEventListener('dragover', (event) => {
    const node = dragged && laneAt(event);
    clear();
    if (!node || node.dataset.lane === dragged.lane.id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    node.classList.add('drop');
  });
  box.addEventListener('dragleave', (event) => { if (!box.contains(event.relatedTarget)) clear(); });
  box.addEventListener('drop', (event) => {
    const node = dragged && laneAt(event);
    if (!node) return;
    event.preventDefault();
    const { star, lane } = dragged;
    dragged = null;
    if (node.dataset.lane !== lane.id) move(star, lane, laneOf(node));
  });
  box.addEventListener('dragend', () => {
    dragged = null;
    clear();
    box.querySelector('.dragged')?.classList.remove('dragged');
    if (isWaiting) redraw();
    isWaiting = false;
  });

  return { box, draw };
}
