import { h } from '../dom.js';
import { icon, openDialog, openMenu } from '../ui.js';
import { othersOnline } from './presence.js';
import { starFromTemplate } from './templates.js';
import { tr } from '../../../shared/i18n.js';

const OPEN_AFTER = 600;

/** Asks for another sector. The keyboard's way to do what dragging does. */
export function moveDialog(space, item, isSector) {
  const now = isSector ? item.parentId : item.sectorId;
  const places = space.sectors
    .filter((sector) => !isSector || !space.above(sector.id).includes(item.id))
    .map((sector) => [sector.id, space.names.pathOf(sector.id).join(' / ')])
    .sort((a, b) => a[1].localeCompare(b[1]));
  const select = h('select', { id: 'move-place', value: now ?? '', autofocus: true },
    h('option', { value: '' }, tr`No sector`), places.map(([id, label]) => h('option', { value: id }, label)));
  const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'move-title' },
    h('h2', { id: 'move-title' }, tr`Move “${item.title ?? item.name}”`),
    h('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        const to = Number(select.value) || null;
        dialog.close();
        if (to === now) return;
        if (isSector) await space.changeSector(item, { parentId: to });
        else await space.changeStar(item, { sectorId: to });
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'move-place' }, tr`Sector`), select),
    h('div', { class: 'form-actions' },
      h('button', { class: 'button primary' }, tr`Move`),
      h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Cancel`))));
}

/** The sectors and stars of a galaxy. Keys: arrows, Enter, F2 to rename, Delete, and Shift+F10 for the menu. */
export function treeView(space) {
  const storeKey = `helios.open.${space.id}`;
  const open = new Set(JSON.parse(localStorage.getItem(storeKey) ?? '[]'));
  const list = h('div', { class: 'tree', role: 'tree', 'aria-labelledby': 'tree-title' });
  let focused = null; // the one row that Tab reaches
  let renaming = null;
  let dragged = null;

  // A key is "s" and the id of a sector, or "n" and the id of a star.
  const idOf = (key) => Number(key.slice(1));
  const isSector = (key) => key[0] === 's';
  const find = (key) => (isSector(key) ? space.sector(idOf(key)) : space.star(idOf(key)));
  const placeOf = (key) => (isSector(key) ? find(key).parentId : find(key).sectorId);
  const keep = () => localStorage.setItem(storeKey, JSON.stringify([...open]));
  const rowOf = (key) => list.querySelector(`[data-key="${key}"]`);
  const items = () => [...list.querySelectorAll('[role=treeitem]')];
  const change = (key, to) => (isSector(key) ? space.changeSector : space.changeStar)(find(key), to);

  function toggle(id, isOpen = !open.has(id)) {
    if (isOpen) open.add(id);
    else open.delete(id);
    keep();
    draw();
  }

  /* Actions */

  async function addSector(parentId) {
    const id = await space.addSector(parentId);
    if (!id) return;
    if (parentId !== null) open.add(parentId);
    keep();
    rename(`s${id}`);
  }

  function rename(key) {
    renaming = key;
    draw();
    const input = list.querySelector('input');
    input?.focus();
    input?.select();
  }

  function menuFor(key) {
    const item = find(key);
    return [
      isSector(key) && [tr`New star in here`, () => { toggle(item.id, true); space.lightStar(item.id); }],
      isSector(key) && [tr`New star from a template…`, () => { toggle(item.id, true); starFromTemplate(space, item.id); }],
      isSector(key) && [tr`New sector in here`, () => addSector(item.id)],
      !isSector(key) && (space.isPinned(item.id) ? [tr`Unpin`, () => space.unpin(item.id)] : [tr`Pin to the sidebar`, () => space.pin(item.id)]),
      space.isOwner && [tr`Share a read-only link`, () => space.share(isSector(key) ? { sector: item.id } : { star: item.id }, item.title ?? item.name)],
      [tr`Rename`, () => rename(key), { 'data-keys': 'F2' }],
      [tr`Move…`, () => moveDialog(space, item, isSector(key))],
      [tr`Delete…`, () => (isSector(key) ? space.deleteSector : space.deleteStar)(item), { class: 'danger', 'data-keys': 'Del' }],
    ];
  }

  function renameField(key) {
    const item = find(key);
    const name = item.title ?? item.name;
    let isDone = false;
    const finish = async (isKept) => {
      if (isDone) return;
      isDone = true;
      const value = input.value.trim();
      if (isKept && value && value !== name && !await change(key, isSector(key) ? { name: value } : { title: value }) && input.isConnected) {
        isDone = false;
        return input.focus();
      }
      const hadFocus = document.activeElement === input || document.activeElement === document.body;
      renaming = null;
      focused = key;
      draw();
      if (hadFocus) rowOf(key)?.firstChild.focus();
    };
    const input = h('input', {
      value: name,
      maxlength: 120,
      'aria-label': tr`New name for ${name}`,
      onkeydown: (event) => {
        if (event.key === 'Enter') finish(true);
        else if (event.key === 'Escape') finish(false);
      },
      onblur: () => finish(true),
    });
    return input;
  }

  /* Rows */

  function row(key, level) {
    const item = find(key);
    const name = item.title ?? item.name;
    const isRenamed = renaming === key;
    const props = { role: 'treeitem', tabindex: -1, 'aria-level': level + 1, title: name };
    let body;
    if (isRenamed) body = renameField(key);
    else if (isSector(key)) {
      body = h('button', { type: 'button', ...props, 'aria-expanded': String(open.has(item.id)), onclick: () => toggle(item.id) }, icon('open', 16), h('span', {}, name));
    } else {
      body = h('a', { href: space.starPath(item.id), draggable: 'false', ...props, 'aria-current': item.id === space.currentStar()?.id && 'page' }, icon('star', 14), h('span', {}, name), h('span', { class: 'row-people' }));
    }
    const canChange = space.mayEdit && !isRenamed;
    const node = h('div', { class: 'tree-row', role: 'none', 'data-key': key, draggable: canChange && 'true' }, body,
      // The same menu opens with Shift+F10 or the menu key.
      canChange && h('button', {
        type: 'button', class: 'row-more', tabindex: -1, 'aria-hidden': 'true', title: tr`More for ${name}`,
        onclick: (event) => openMenu(event.currentTarget, menuFor(key), { back: body }),
      }, icon('more', 18)));
    node.style.setProperty('--level', level);
    return node;
  }

  const rows = (parentId, level) => [
    ...space.sectorsIn(parentId).flatMap(({ id }) => [row(`s${id}`, level), ...open.has(id) ? rows(id, level + 1) : []]),
    ...space.starsIn(parentId).map(({ id }) => row(`n${id}`, level)),
  ];

  /** A dot in somebody's colour behind the star they are in. */
  function drawPeople() {
    for (const box of list.querySelectorAll('.row-people')) if (box.firstChild) box.replaceChildren();
    for (const person of othersOnline(space)) {
      const dot = h('i', { title: person.name });
      dot.style.backgroundColor = person.color;
      rowOf(`n${person.star}`)?.querySelector('.row-people')?.append(dot);
    }
  }

  function draw() {
    if (renaming && !find(renaming)) renaming = null;
    // A tree that changes must not take away a name somebody is typing.
    if (renaming && rowOf(renaming)?.querySelector('input') === document.activeElement) return;
    const hadFocus = list.contains(document.activeElement);
    list.replaceChildren(...rows(null, 0));
    // A tree needs items. Without stars it is a plain note, so a screen reader does not announce an empty tree.
    if (list.children.length) list.setAttribute('role', 'tree');
    else {
      list.removeAttribute('role');
      list.append(h('p', { class: 'quiet' }, tr`No stars yet.`));
    }
    drawPeople();
    const star = space.currentStar();
    const reached = (focused && rowOf(focused)) || (star && rowOf(`n${star.id}`)) || list.querySelector('.tree-row');
    const target = reached?.querySelector('[role=treeitem]');
    if (!target) return;
    target.tabIndex = 0;
    if (hadFocus) target.focus({ preventScroll: true });
  }

  list.addEventListener('focusin', ({ target }) => {
    if (target.role !== 'treeitem') return;
    items().forEach((item) => { item.tabIndex = item === target ? 0 : -1; });
    focused = target.parentNode.dataset.key;
  });

  list.addEventListener('keydown', (event) => {
    if (event.target.role !== 'treeitem' || event.ctrlKey || event.metaKey || event.altKey) return;
    const all = items();
    const at = all.indexOf(event.target);
    const { key } = event.target.parentNode.dataset;
    const isOpen = isSector(key) && open.has(idOf(key));
    let to;
    if (event.key === 'ArrowDown') to = all[at + 1];
    else if (event.key === 'ArrowUp') to = all[at - 1];
    else if (event.key === 'Home') [to] = all;
    else if (event.key === 'End') to = all.at(-1);
    else if (event.key === 'ArrowRight' && isOpen) to = all[at + 1];
    else if (event.key === 'ArrowRight' && isSector(key)) toggle(idOf(key), true);
    else if (event.key === 'ArrowLeft' && isOpen) toggle(idOf(key), false);
    else if (event.key === 'ArrowLeft') to = placeOf(key) !== null && rowOf(`s${placeOf(key)}`).firstChild;
    else if (event.key === 'F2' && space.mayEdit) rename(key);
    else if (event.key === 'Delete' && space.mayEdit) (isSector(key) ? space.deleteSector : space.deleteStar)(find(key));
    else if (event.key.length === 1 && event.key !== ' ') {
      to = [...all.slice(at + 1), ...all.slice(0, at)].find((one) => one.title.toLowerCase().startsWith(event.key.toLowerCase()));
    } else return;
    event.preventDefault();
    if (to) to.focus();
  });

  list.addEventListener('contextmenu', (event) => {
    const node = event.target.closest('.tree-row');
    if (!node || !space.mayEdit || event.target.matches('input')) return;
    event.preventDefault();
    openMenu({ x: event.clientX, y: event.clientY }, menuFor(node.dataset.key), { back: node.firstChild });
  });

  /* Dragging */

  let hovered;
  let openTimer;
  function clearDrop() {
    clearTimeout(openTimer);
    hovered = undefined;
    list.classList.remove('drop');
    list.querySelectorAll('.drop').forEach((node) => node.classList.remove('drop'));
  }
  /** The sector under the pointer, null for the top, or undefined where it cannot go. */
  function dropPlace(target) {
    const key = target.closest('.tree-row')?.dataset.key;
    const place = !key ? null : isSector(key) ? idOf(key) : placeOf(key);
    return isSector(dragged) && space.above(place).includes(idOf(dragged)) ? undefined : place;
  }
  /** While hovering over a closed sector. Redrawing the tree would end the drag, so only its rows are added. */
  function openWhileDragging(id) {
    open.add(id);
    keep();
    const node = rowOf(`s${id}`);
    node.firstChild.setAttribute('aria-expanded', 'true');
    node.after(...rows(id, Number(node.style.getPropertyValue('--level')) + 1));
  }

  list.addEventListener('dragstart', (event) => {
    dragged = event.target.closest?.('.tree-row')?.dataset.key ?? null;
    if (!dragged) return;
    const item = find(dragged);
    event.dataTransfer.effectAllowed = 'copyMove';
    // Dropped in a note, a star becomes a link.
    event.dataTransfer.setData('text/plain', isSector(dragged) ? item.name : `[[${space.names.targetFor(item.id, space.currentStar()?.sectorId ?? null)}]]`);
    rowOf(dragged).classList.add('dragged');
  });
  list.addEventListener('dragover', (event) => {
    if (!dragged) return;
    const place = dropPlace(event.target);
    if (place === undefined) return clearDrop();
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (hovered === place) return;
    clearDrop();
    hovered = place;
    (place === null ? list : rowOf(`s${place}`)).classList.add('drop');
    if (place !== null && !open.has(place)) openTimer = setTimeout(openWhileDragging, OPEN_AFTER, place);
  });
  list.addEventListener('dragleave', (event) => { if (!list.contains(event.relatedTarget)) clearDrop(); });
  list.addEventListener('drop', async (event) => {
    if (!dragged) return;
    event.preventDefault();
    const key = dragged;
    const place = dropPlace(event.target);
    if (place === undefined || !find(key) || place === placeOf(key)) return;
    if (place !== null) open.add(place);
    keep();
    focused = key;
    await change(key, isSector(key) ? { parentId: place } : { sectorId: place });
  });
  list.addEventListener('dragend', () => {
    dragged = null;
    clearDrop();
    draw();
  });

  let shown = null;
  space.live.on('people', drawPeople);
  space.on('tree', () => { if (!dragged) draw(); });
  space.on('page', () => {
    const star = space.currentStar();
    // Opening a star shows where it is. After that its sector can be closed again.
    if (star && star.id !== shown) {
      space.above(star.sectorId).forEach((id) => open.add(id));
      focused = `n${star.id}`;
      keep();
    }
    const isNew = star && star.id !== shown;
    shown = star?.id ?? null;
    draw();
    if (isNew) rowOf(`n${star.id}`).scrollIntoView({ block: 'nearest' });
  });
  draw();

  /** New things go next to the row that was used last. */
  const here = () => {
    if (focused && find(focused)) return isSector(focused) ? idOf(focused) : placeOf(focused);
    return space.currentStar()?.sectorId ?? null;
  };
  return h('section', { class: 'tree-box', 'aria-labelledby': 'tree-title' },
    h('div', { class: 'tree-head' },
      h('h2', { id: 'tree-title' }, tr`Stars`),
      space.mayEdit && [
        h('button', { type: 'button', class: 'button text square', 'aria-label': tr`New sector`, title: tr`New sector`, onclick: () => addSector(here()) }, icon('newSector', 20)),
        h('button', { type: 'button', class: 'button text square', 'aria-label': tr`New star`, title: tr`New star`, onclick: () => space.lightStar(here()) }, icon('plus', 20)),
      ]),
    list);
}
