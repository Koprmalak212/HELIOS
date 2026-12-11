import { h } from '../dom.js';
import { icon } from '../ui.js';

const RECENT_SHOWN = 5;

/** Pinned stars and the stars opened last, above the tree. Each part is only there when it has stars. */
export function shelfView(space) {
  const box = h('section', { class: 'shelf', 'aria-label': 'Pinned and recent stars' });

  const row = (star, extra) => h('li', { class: 'shelf-row', 'data-star': star.id },
    h('a', { href: space.starPath(star.id), ...star.id === space.currentStar()?.id && { 'aria-current': 'page' } }, icon('star', 16), h('span', {}, star.title)),
    extra);

  function draw() {
    const pinned = space.pinned();
    const pinnedIds = new Set(pinned.map((star) => star.id));
    const recent = space.recent().filter((star) => !pinnedIds.has(star.id)).slice(0, RECENT_SHOWN);
    const hadFocus = box.contains(document.activeElement) && document.activeElement.matches('button');
    box.replaceChildren(
      pinned.length > 0 && h('div', { class: 'shelf-part' },
        h('h2', { id: 'pinned-title' }, 'Pinned'),
        h('ul', { 'aria-labelledby': 'pinned-title' }, pinned.map((star) => row(star,
          h('button', { type: 'button', class: 'row-more', 'aria-label': `Unpin “${star.title}”`, title: 'Unpin', onclick: () => space.unpin(star.id) }, icon('close', 16)))))),
      recent.length > 0 && h('div', { class: 'shelf-part' },
        h('h2', { id: 'recent-title' }, 'Recent'),
        h('ul', { 'aria-labelledby': 'recent-title' }, recent.map((star) => row(star)))));
    box.hidden = !pinned.length && !recent.length;
    // After an unpin, the next pinned row takes the focus, or else the tree does.
    if (hadFocus) (box.querySelector('.shelf-row button') ?? document.querySelector('.tree [tabindex="0"]'))?.focus();
  }

  space.on('tree', draw);
  space.on('page', draw);
  space.on('pins', draw);
  draw();
  return box;
}
