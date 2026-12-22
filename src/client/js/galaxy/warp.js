import { nameProblem } from '../../../shared/syntax.js';
import { h } from '../dom.js';
import { icon, openDialog } from '../ui.js';
import { search } from './match.js';
import { starFromTemplate } from './templates.js';
import { tr } from '../../../shared/i18n.js';

const MOST = 40;

/** "Warp to…": type a few letters and press Enter. */
export function warp(space) {
  if (document.querySelector('dialog')) return;
  const back = document.activeElement;
  let options = [];
  let at = 0;
  const list = h('ul', { id: 'warp-list', class: 'warp-list', role: 'listbox', 'aria-label': tr`Places` });
  const input = h('input', {
    type: 'text', class: 'warp-input', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'warp-list', 'aria-autocomplete': 'list',
    'aria-label': tr`Warp to a star`, placeholder: tr`Warp to…`, autocomplete: 'off', spellcheck: 'false', autofocus: true,
    oninput: () => { at = 0; draw(); },
    onkeydown: (event) => {
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.min(options.length - 1, at + 8), PageUp: Math.max(0, at - 8) }[event.key];
      if (to !== undefined) {
        event.preventDefault();
        mark((to + options.length) % options.length);
      } else if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        choose(options[at]);
      }
    },
  });

  function choose(option) {
    if (!option) return;
    dialog.close();
    option.run();
  }
  function mark(index) {
    at = index;
    [...list.children].forEach((node, i) => node.setAttribute('aria-selected', String(i === at)));
    const node = list.children[at];
    node?.scrollIntoView({ block: 'nearest' });
    if (node) input.setAttribute('aria-activedescendant', node.id);
    else input.removeAttribute('aria-activedescendant');
  }
  const go = (path) => () => space.app.go(space.base + path);
  const places = () => [
    { label: tr`Star Map`, name: 'map', run: go('') },
    { label: tr`Today’s star`, name: 'today', run: space.openToday },
    { label: tr`This week’s star`, name: 'today', run: () => space.openPeriod('this-week') },
    { label: tr`This month’s star`, name: 'today', run: () => space.openPeriod('this-month') },
    ...space.mayEdit ? [{ label: tr`New star from a template`, name: 'plus', run: () => starFromTemplate(space, space.currentStar()?.sectorId ?? null) }] : [],
    { label: tr`Daily stars`, name: 'calendar', run: go('/daily') },
    { label: tr`Tasks`, name: 'task', run: go('/tasks') },
    ...space.mayEdit ? [{ label: tr`Find and replace`, name: 'search', run: go('/replace') }] : [],
    { label: tr`Tags`, name: 'tag', run: go('/tags') },
    { label: tr`Properties`, name: 'table', run: go('/properties') },
    { label: tr`Link health`, name: 'link', run: go('/link-health') },
    { label: tr`Crew`, name: 'crew', run: go('/crew') },
    ...space.mayEdit ? [{ label: tr`Wreckage`, name: 'wreckage', run: go('/wreckage') }, { label: tr`Backups`, name: 'backup', run: go('/backups') }] : [],
    { label: tr`Galaxy settings`, name: 'settings', run: go('/settings') },
    ...space.plugins.commands(),
    { label: tr`Your galaxies`, name: 'open', run: () => space.app.go('/') },
  ];
  function draw() {
    const typed = input.value.trim().replace(/\s+/g, ' ');
    const recent = space.recent();
    const stars = typed ? search(space.stars, typed, (star) => [star.title, space.star(star.id).path.join(' ')])
      : [...recent, ...space.stars.filter((star) => !recent.includes(star))];
    options = stars.slice(0, MOST).map((star) => ({ label: star.title, detail: space.star(star.id).path.join(' / '), name: 'star', run: go(`/star/${star.id}`) }));
    if (typed) {
      options.push(...search(places(), typed, (place) => [place.label, place.detail ?? '']));
      options.push({ label: tr`Search the text of all stars for “${typed}”`, name: 'search', run: go(`/search?q=${encodeURIComponent(typed)}`) });
      const isTaken = space.stars.some((star) => star.title.toLowerCase() === typed.toLowerCase());
      if (space.mayEdit && !isTaken && !nameProblem(typed)) options.push({ label: tr`Light a new star “${typed}”`, name: 'plus', run: () => space.lightStar(space.currentStar()?.sectorId ?? null, typed) });
    } else options.push(...places());
    list.replaceChildren(...options.map((option, i) => h('li', {
      id: `warp-${i}`,
      role: 'option',
      onpointermove: () => { if (at !== i) mark(i); },
      onclick: () => choose(option),
    }, icon(option.name, 18), h('span', {}, option.label), option.detail && h('span', { class: 'quiet' }, option.detail))));
    mark(0);
  }

  const { dialog, closed } = openDialog({ class: 'warp', 'aria-label': tr`Warp to` }, input, list);
  closed.then(() => { if (back?.isConnected && document.activeElement === document.body) back.focus(); });
  draw();
}
