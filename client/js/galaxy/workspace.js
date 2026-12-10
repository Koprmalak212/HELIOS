import { api } from '../api.js';
import { h } from '../dom.js';
import { dome } from '../dome.js';
import { empty, icon } from '../ui.js';
import { crewView } from './crew.js';
import { galaxySettingsView } from './galaxy-settings.js';

const VIEWS = [
  [/^\/$/, (space) => ({
    title: space.galaxy.name,
    content: h('div', { class: 'narrow' }, empty('This galaxy is empty', 'Light the first star.')),
  })],
  [/^\/crew$/, crewView],
  [/^\/settings$/, galaxySettingsView],
];

/** Opens a galaxy. What this returns stays the same while you move around in it. */
export async function openWorkspace(app, id) {
  const path = `/galaxies/${id}`;
  const space = {
    app,
    id,
    path,
    base: `/g/${id}`,
    galaxy: (await api.get(path)).galaxy,
    get mayEdit() { return space.galaxy.role !== 'viewer'; },
    get isOwner() { return space.galaxy.role === 'owner'; },

    async view(rest, query) {
      const found = VIEWS.find(([pattern]) => pattern.test(rest));
      space.current = rest;
      if (!found) return { title: 'Not found', content: h('div', { class: 'narrow' }, empty('There is nothing at this address', 'The link may be old or mistyped.', h('a', { class: 'button', href: space.base }, 'Go to the galaxy'))) };
      return found[1](space, { params: rest.match(found[0]).slice(1), query });
    },

    drawFrame(bar, side, brand) {
      if (bar.dataset.galaxy !== String(id)) {
        bar.dataset.galaxy = id;
        bar.replaceChildren(dome(app.user, { isStill: true }), header(space, brand));
        side.replaceChildren(sidebar(space));
      }
      space.drawName();
      for (const link of side.querySelectorAll('nav a')) {
        if (link.getAttribute('href') === space.base + (space.current === '/' ? '' : space.current)) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    },

    drawName() { document.querySelector('.galaxy-name').textContent = space.galaxy.name; },
    /** Resolves once everything typed has reached the server, or after a moment. */
    settled: async () => {},
    close() { delete document.getElementById('nav').dataset.galaxy; },
  };
  return space;
}

const header = (space, brand) => h('header', { class: 'bar' },
  brand(),
  h('a', { class: 'galaxy-name', href: space.base }, space.galaxy.name),
  h('div', { class: 'account' },
    h('a', { class: 'quiet-link', href: '/settings' }, space.app.user.displayName),
    h('button', { type: 'button', class: 'button text', onclick: space.app.signOut }, 'Sign out')));

const sidebar = (space) => h('div', { class: 'sidebar' },
  h('nav', { 'aria-label': 'Galaxy' }, [['/crew', 'Crew', 'crew'], ['/settings', 'Galaxy settings', 'settings']].map(([href, label, name]) => h('a', { href: space.base + href }, icon(name, 20), label))));
