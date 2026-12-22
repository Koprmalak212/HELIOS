import { nameProblem } from '../../../shared/syntax.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { plural } from '../format.js';
import { empty, icon } from '../ui.js';
import { locale, tr } from '../../../shared/i18n.js';

const PAGE = 50; // rows shown at a time in each part
const IDS = { broken: 'broken-links', orphans: 'orphan-stars', duplicates: 'shared-titles' };

/** Why a broken link cannot become a star as it is written, or null. */
function problemOf(target) {
  const names = target.replace(/\.md$/i, '').split('/').map((name) => name.trim()).filter((name) => name && name !== '.');
  return names.length ? names.map(nameProblem).find(Boolean) ?? null : tr`It has no title.`;
}

/** Links that lead nowhere, stars that nothing links to, and titles that more than one star has. */
export async function linkHealthView(space) {
  let found = await api.get(`${space.path}/link-health`);
  let isLeft = false;
  const limits = { broken: PAGE, orphans: PAGE, duplicates: PAGE };
  const heading = h('h1', { tabindex: -1 }, tr`Link health`);
  const summary = h('p', { class: 'page-intro', role: 'status' });
  const parts = h('div', { class: 'tasks-list health' });

  const starLink = (id) => h('a', { href: space.starPath(id) }, space.star(id).title);
  const placeOf = (id) => space.star(id).path.join(' / ') || tr`At the top`;

  function brokenRow({ target, stars, count }) {
    const here = stars.filter((id) => space.star(id));
    if (!here.length) return null;
    const problem = problemOf(target);
    const more = count - Math.min(here.length, 3);
    return h('li', {},
      h('div', { class: 'health-text' },
        h('strong', { class: 'unlit-name' }, target),
        h('span', { class: 'quiet' }, tr`In `, here.slice(0, 3).map((id, i) => [i > 0 && ', ', starLink(id)]), more > 0 && tr` and ${plural(more, tr`more star`, tr`more stars`)}`),
        problem && h('span', { class: 'quiet' }, tr`This cannot be the title of a star. ${problem}`)),
      space.mayEdit && !problem && h('button', { type: 'button', class: 'button', 'aria-label': tr`Light “${target}”`, onclick: async (event) => {
        const { currentTarget: button } = event;
        const at = [...parts.querySelectorAll('#broken-links button')].indexOf(button);
        button.disabled = true;
        await space.lightFromLink(target, here[0]);
        await reload();
        ([...parts.querySelectorAll('#broken-links li button')][at] ?? heading).focus();
      } }, tr`Light`));
  }
  const orphanRow = (id) => space.star(id) && h('li', {}, h('div', { class: 'health-text' }, starLink(id), h('span', { class: 'quiet' }, placeOf(id))));
  function sharedRow({ title, stars }) {
    const here = stars.filter((id) => space.star(id));
    return here.length > 1 && h('li', {}, h('div', { class: 'health-text' },
      h('strong', {}, title),
      h('ul', { class: 'health-places' }, here.map((id) => h('li', {}, h('a', { href: space.starPath(id) }, placeOf(id)))))));
  }

  function part(name, title, about, { total, rows }, draw) {
    if (!total) return null;
    const shown = rows.slice(0, limits[name]);
    return h('section', { id: IDS[name], 'aria-labelledby': `${IDS[name]}-title` },
      h('h2', { id: `${IDS[name]}-title` }, title, h('span', { class: 'quiet' }, total.toLocaleString(locale()))),
      h('p', { class: 'hint' }, about),
      h('ul', {}, shown.map(draw)),
      rows.length > shown.length && h('button', { type: 'button', class: 'button', onclick: () => {
        const at = limits[name];
        limits[name] += PAGE;
        redraw();
        parts.querySelector(`#${IDS[name]} > ul > li:nth-child(${at + 1}) :is(a, button)`)?.focus();
      } }, tr`Show ${Math.min(PAGE, rows.length - shown.length)} more`),
      rows.length === shown.length && total > rows.length && h('p', { class: 'hint' }, tr`The first ${rows.length} of ${total.toLocaleString(locale())} are here. The rest follow when these are done.`));
  }

  function redraw() {
    const { broken, orphans, duplicates } = found;
    const counts = [
      broken.total && ['broken', plural(broken.total, tr`broken link`, tr`broken links`)],
      orphans.total && ['orphans', plural(orphans.total, tr`orphan star`, tr`orphan stars`)],
      duplicates.total && ['duplicates', plural(duplicates.total, tr`shared title`, tr`shared titles`)],
    ].filter(Boolean);
    summary.replaceChildren(...counts.flatMap(([name, words], i) => [i ? ', ' : '', h('a', { href: `#${IDS[name]}` }, words)]));
    summary.hidden = !counts.length;
    if (!counts.length) {
      parts.replaceChildren(space.stars.length
        ? empty(tr`Every link leads somewhere`, tr`All stars are linked, and no two have the same title. What breaks later is listed here.`)
        : empty(tr`No stars yet`, tr`Broken links, stars without links and titles that are used twice are listed here.`));
      return;
    }
    parts.replaceChildren(...[
      part('broken', tr`Broken links`, space.mayEdit
        ? tr`They lead to a star that is not there. Light it, or open the star and change the link.`
        : tr`They lead to a star that is not there.`, { total: broken.total, rows: broken.links }, brokenRow),
      part('orphans', tr`Orphan stars`, tr`No link leads to or from them. The panel next to a star finds where others already name it.`, { total: orphans.total, rows: orphans.stars }, orphanRow),
      part('duplicates', tr`Shared titles`, tr`A plain link goes to the star in the same sector, or else to the highest one. Name the sector to be sure, as in [[Moons/Titan]].`,
        { total: duplicates.total, rows: duplicates.titles }, sharedRow),
    ].filter(Boolean));
  }

  let timer;
  async function reload() {
    clearTimeout(timer);
    try {
      const now = await api.get(`${space.path}/link-health`);
      if (isLeft) return;
      found = now;
      const had = parts.contains(document.activeElement) ? document.activeElement : null;
      const key = had && [had.tagName, had.getAttribute('href'), had.getAttribute('aria-label')].join();
      redraw();
      if (key) [...parts.querySelectorAll(had.tagName)].find((node) => [node.tagName, node.getAttribute('href'), node.getAttribute('aria-label')].join() === key)?.focus({ preventScroll: true });
    } catch {
      // The page stays as it was.
    }
  }
  const reloadSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(reload, 1200);
  };
  const offs = [space.on('tree', reloadSoon), space.live.on('links', reloadSoon)];

  redraw();
  return {
    title: tr`Link health · ${space.galaxy.name}`,
    content: h('div', { class: 'page' }, h('div', { class: 'page-head' }, heading), summary, parts),
    leave() {
      isLeft = true;
      clearTimeout(timer);
      offs.forEach((off) => off());
    },
  };
}
