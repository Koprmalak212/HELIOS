import { api } from '../api.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { empty, icon, toast } from '../ui.js';

const names = new Intl.ListFormat('en-GB');

/** "today 14:05", "yesterday 14:05" or "3 December 14:05". */
function when(iso) {
  const said = moment(iso);
  return /^\d\d:\d\d$/.test(said) ? `today ${said}` : said;
}

/** The stars that others changed or made since your last visit, and the way to see what changed. */
export async function sinceView(space) {
  let found = await api.get(`${space.path}/since`);
  const heading = h('h1', { tabindex: -1 }, 'Since you were last here');
  const box = h('section', { class: 'card', 'aria-label': 'Changed stars' });
  const intro = h('p', { class: 'page-intro' });
  const done = h('button', { type: 'button', class: 'button', onclick: async () => {
    done.disabled = true;
    try {
      await space.seenAll();
      found = { ...found, count: 0, stars: [] };
      draw();
      heading.focus();
    } catch (error) {
      toast(error.message);
    }
    done.disabled = false;
  } }, 'Mark all as seen');

  const place = (star) => {
    const path = space.above(star.sectorId).map((sector) => space.sector(sector)?.name).filter(Boolean).reverse();
    return path.length ? path.join(' / ') : 'At the top';
  };

  function row(star) {
    return h('li', {},
      icon('star', 20),
      h('span', { class: 'news-text' },
        h('a', { href: space.starPath(star.id) }, h('strong', {}, star.title)),
        h('span', { class: 'quiet' }, place(star)),
        h('span', { class: 'quiet' }, `${star.isNew ? 'New' : 'Changed'} by ${names.format(star.people)}, ${when(star.updatedAt)}`)),
      star.before && star.isTextChanged && h('a', {
        class: 'button text', href: `${space.starPath(star.id)}/history?version=${star.before}&view=since`,
        'aria-label': `What changed in “${star.title}”`,
      }, 'What changed'));
  }

  function draw() {
    const since = found.since && when(found.since);
    intro.textContent = found.count
      ? `What others changed in ${space.galaxy.name} since ${since}${found.count > found.stars.length ? `. The ${found.stars.length} newest of ${found.count} are here` : ''}.`
      : 'Nothing changed since your last visit.';
    done.hidden = !found.count;
    box.replaceChildren(found.count
      ? h('ul', { class: 'news-list' }, found.stars.map(row))
      : empty('You are up to date', 'When others change or make stars while you are away, they are listed here the next time you come.'));
  }
  draw();

  return {
    title: `Since you were last here · ${space.galaxy.name}`,
    content: h('div', { class: 'page' }, h('div', { class: 'page-head' }, heading, done), intro, box),
  };
}
