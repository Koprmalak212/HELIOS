import { h } from '../dom.js';
import { icon } from '../ui.js';
import { tr } from '../../../shared/i18n.js';

const RECENT_SHOWN = 5;

/** Pinned stars and the stars opened last, above the tree. Each part is only there when it has stars. */
export function shelfView(space) {
  const box = h('section', { class: 'shelf', 'aria-label': tr`Pinned and recent stars` });

  const row = (star, extra) => h('li', { class: 'shelf-row', 'data-star': star.id },
    h('a', { href: space.starPath(star.id), ...star.id === space.currentStar()?.id && { 'aria-current': 'page' } }, icon('star', 16), h('span', {}, star.title)),
    extra);

  function draw() {
    const pinned = space.pinned();
    const pinnedIds = new Set(pinned.map((star) => star.id));
    const recent = space.recent().filter((star) => !pinnedIds.has(star.id)).slice(0, RECENT_SHOWN);
    // Where the focus was, by star: the rows are made again.
    const focused = box.contains(document.activeElement) ? document.activeElement : null;
    const focusedRow = focused?.closest('li');
    const hadFocus = focused && { star: focusedRow?.dataset.star, isButton: focused.matches('button'), next: focusedRow?.nextElementSibling?.dataset.star };
    // replaceChildren would show a false as text.
    box.replaceChildren(...[
      pinned.length > 0 && h('div', { class: 'shelf-part' },
        h('h2', { id: 'pinned-title' }, tr`Pinned`),
        h('ul', { 'aria-labelledby': 'pinned-title' }, pinned.map((star) => row(star,
          h('button', { type: 'button', class: 'row-more', 'aria-label': tr`Unpin “${star.title}”`, title: tr`Unpin`, onclick: () => space.unpin(star.id) }, icon('close', 16)))))),
      recent.length > 0 && h('div', { class: 'shelf-part' },
        h('h2', { id: 'recent-title' }, tr`Recent`),
        h('ul', { 'aria-labelledby': 'recent-title' }, recent.map((star) => row(star)))),
    ].filter(Boolean));
    box.hidden = !pinned.length && !recent.length;
    if (!hadFocus) return;
    const part = hadFocus.isButton ? 'button' : 'a';
    const at = (star) => star && box.querySelector(`li[data-star="${star}"] ${part}`);
    // After an unpin, the next pinned row takes the focus, or else the tree does.
    (at(hadFocus.star) ?? at(hadFocus.next) ?? box.querySelector(`.shelf-row ${part}`) ?? document.querySelector('.tree [tabindex="0"]'))?.focus();
  }

  space.on('tree', draw);
  space.on('page', draw);
  space.on('pins', draw);
  draw();
  return box;
}
