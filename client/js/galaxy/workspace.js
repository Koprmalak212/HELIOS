import { resolver } from '../../../shared/resolver.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { dome } from '../dome.js';
import { emitter } from '../emitter.js';
import { plural } from '../format.js';
import { ask, empty, icon, toast } from '../ui.js';
import { crewView } from './crew.js';
import { galaxySettingsView } from './galaxy-settings.js';
import { connect } from './live.js';
import { starView } from './star.js';
import { treeView } from './tree-view.js';

const VIEWS = [
  [/^\/$/, startView],
  [/^\/star\/(\d+)$/, starView],
  [/^\/crew$/, crewView],
  [/^\/settings$/, galaxySettingsView],
];

function startView(space) {
  return {
    title: space.galaxy.name,
    content: h('div', { class: 'narrow' }, space.stars.length
      ? empty('Pick a star', 'Open one from the list, or light a new one.')
      : emptyGalaxy(space)),
  };
}

const emptyGalaxy = (space) => (space.mayEdit
  ? empty('This galaxy is empty', 'Light the first star. A star is a note, and the links between stars draw the map.',
    h('button', { type: 'button', class: 'button primary', onclick: () => space.lightStar(null) }, 'Light the first star'))
  : empty('This galaxy is empty', 'Nobody has lit a star here yet.'));

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** "Untitled", or "Untitled 2" when that is taken. */
function freeName(base, siblings) {
  const taken = new Set(siblings.map((name) => name.toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
  return name;
}

/** Opens a galaxy. What this returns stays the same while you move around in it. */
export async function openWorkspace(app, id) {
  const { on, emit } = emitter();
  const path = `/galaxies/${id}`;
  const space = {
    app,
    id,
    path,
    base: `/g/${id}`,
    /** The address of the page on screen, within the galaxy. */
    current: '/',
    /** Events: 'tree' when sectors or stars changed, 'page' when another page is shown, 'crew'. */
    on,
    get mayEdit() { return space.galaxy.role !== 'viewer'; },
    get isOwner() { return space.galaxy.role === 'owner'; },
    starPath: (star) => `${space.base}/star/${star}`,
    sectorsIn: (parentId) => space.sectors.filter((sector) => sector.parentId === parentId),
    starsIn: (sectorId) => space.stars.filter((star) => star.sectorId === sectorId),
    star: (star) => space.names.star(star),
    sector: (sector) => space.names.sector(sector),
    currentStar: () => space.star(Number(/^\/star\/(\d+)$/.exec(space.current)?.[1])),
    /** The ids of a sector and everything above it. */
    above(sectorId) {
      const ids = [];
      for (let at = sectorId; at !== null; at = space.sector(at)?.parentId ?? null) ids.push(at);
      return ids;
    },
  };

  function take({ galaxy, sectors, stars }) {
    space.galaxy = galaxy;
    space.sectors = sectors.sort((a, b) => byName.compare(a.name, b.name));
    space.stars = stars.sort((a, b) => byName.compare(a.title, b.title));
    space.names = resolver(sectors, stars);
  }
  take(await api.get(path));

  let loading = null;
  let isStale = false;
  /** Loads the tree again. When it changes while that happens, it is loaded once more. */
  space.refresh = () => {
    isStale = true;
    loading ??= (async () => {
      try {
        while (isStale) {
          isStale = false;
          take(await api.get(path));
        }
        emit('tree');
      } finally {
        loading = null;
      }
    })();
    return loading;
  };

  /* Changing the tree */

  /** Runs a change and shows what went wrong. Returns the result, or false. */
  async function attempt(work) {
    try {
      const result = await work();
      await space.refresh();
      return result ?? true;
    } catch (error) {
      if (error.status === undefined) console.error(error);
      toast(error.message);
      return false;
    }
  }
  Object.assign(space, {
    attempt,
    async lightStar(sectorId) {
      const title = freeName('Untitled', space.starsIn(sectorId).map((star) => star.title));
      const made = await attempt(() => api.post(`${path}/stars`, { title, sectorId }));
      if (made) app.go(`${space.starPath(made.id)}?new`);
    },
    /** Opens the star a [[target]] leads to, and lights it when there is none. */
    async follow(target, from) {
      const found = await attempt(() => api.post(`${path}/follow`, { target, from }));
      if (!found) return;
      app.go(`${space.starPath(found.id)}${found.isNew ? '?write' : ''}`);
      if (found.isNew) toast(`“${space.star(found.id).title}” is a new star.`);
    },
    /** Returns the id of the new sector. */
    async addSector(parentId) {
      const name = freeName('New sector', space.sectorsIn(parentId).map((sector) => sector.name));
      return (await attempt(() => api.post(`${path}/sectors`, { name, parentId }))).id;
    },
    changeStar: (star, change) => attempt(() => api.put(`${path}/stars/${star.id}`, { title: star.title, sectorId: star.sectorId, ...change })),
    changeSector: (sector, change) => attempt(() => api.put(`${path}/sectors/${sector.id}`, { name: sector.name, parentId: sector.parentId, ...change })),
    async deleteStar(star) {
      if (!await ask(`Delete “${star.title}”?`, 'The star and its history will be gone for the whole crew. This cannot be undone.', 'Delete star')) return;
      if (!await attempt(() => api.del(`${path}/stars/${star.id}`))) return;
      toast(`“${star.title}” is deleted.`);
    },
    async deleteSector(sector) {
      const inside = space.stars.filter((star) => space.above(star.sectorId).includes(sector.id)).length;
      const stars = plural(inside, 'star');
      const isSure = inside
        ? await ask(`Delete “${sector.name}” and ${stars}?`, 'Everything in it and its history will be gone for the whole crew. This cannot be undone.', `Delete sector and ${stars}`)
        : await ask(`Delete “${sector.name}”?`, 'There are no stars in it.', 'Delete sector');
      if (!isSure || !await attempt(() => api.del(`${path}/sectors/${sector.id}`))) return;
      toast(`“${sector.name}” is deleted.`);
    },
  });

  /* The live connection */

  const live = connect(id);
  space.live = live;
  let drawn = null;
  let wasOffline = false;
  live.on('tree', () => space.refresh().catch(() => {}));
  live.on('crew', () => emit('crew'));
  live.on('role', ({ role }) => {
    if (role === space.galaxy.role) return;
    space.galaxy.role = role;
    toast(role === 'viewer' ? 'You can now only read this galaxy.' : `You are now ${role} of this galaxy.`);
    drawn = null;
    app.reload();
  });
  live.on('welcome', async ({ role }) => {
    const isChanged = role !== space.galaxy.role;
    if (!wasOffline && !isChanged) return;
    wasOffline = false;
    // Anything can have changed while there was no connection.
    await space.refresh().catch(() => {});
    if (!isChanged) return;
    drawn = null;
    app.reload();
  });
  live.on('state', () => {
    if (!live.isOnline) wasOffline = true;
    document.body.classList.toggle('is-offline', !live.isOnline);
  });
  live.on('ended', (reason) => {
    if (reason === 'signed-out') return app.sessionEnded();
    const { name } = space.galaxy;
    app.leaveGalaxy();
    app.go('/', { replace: true });
    toast(`“${name}” is closed: it was deleted, or you are no longer in its crew.`);
  });

  /* Pages and the frame around them */

  function setDrawer(isOpen) {
    document.body.classList.toggle('drawer-open', isOpen);
    document.getElementById('main').inert = isOpen;
    document.querySelector('.drawer-button')?.setAttribute('aria-expanded', String(isOpen));
  }
  const toggleDrawer = () => setDrawer(!document.body.classList.contains('drawer-open'));
  function onKey(event) {
    if (event.key !== 'Escape' || !document.body.classList.contains('drawer-open') || document.querySelector('dialog, [popover]:popover-open')) return;
    setDrawer(false);
    document.querySelector('.drawer-button').focus();
  }
  function onPress(event) {
    if (document.body.classList.contains('drawer-open') && !event.target.closest('.bar, #side, dialog, [popover]')) setDrawer(false);
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onPress);

  return Object.assign(space, {
    async view(rest, query) {
      const found = VIEWS.find(([pattern]) => pattern.test(rest));
      if (found) return found[1](space, { params: rest.match(found[0]).slice(1), query });
      return {
        title: 'Not found',
        content: h('div', { class: 'narrow' }, empty('There is nothing at this address', 'The link may be old or mistyped.', h('a', { class: 'button', href: space.base }, 'Go to the galaxy'))),
      };
    },

    drawFrame(bar, side, brand, rest) {
      space.current = rest;
      live.look(space.currentStar()?.id ?? null);
      if (!drawn || drawn !== bar.firstChild) {
        bar.replaceChildren(dome(app.user, { isStill: true }), header(space, brand, toggleDrawer));
        side.replaceChildren(sidebar(space));
        drawn = bar.firstChild;
      }
      setDrawer(false);
      space.drawName();
      for (const link of side.querySelectorAll('nav a')) {
        if (link.getAttribute('href') === space.base + (rest === '/' ? '' : rest)) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
      emit('page');
    },

    drawName() { document.querySelector('.galaxy-name').textContent = space.galaxy.name; },
    /** Resolves once everything typed has reached the server, or after a moment. */
    settled: () => live.settled(1500),
    hasUnsent: live.hasUnsent,
    close() {
      live.stop();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress);
      setDrawer(false);
      document.body.classList.remove('is-offline');
    },
  });
}

const header = (space, brand, toggleDrawer) => h('header', { class: 'bar' },
  h('button', { type: 'button', class: 'button text square drawer-button', 'aria-label': 'Stars and sectors', 'aria-expanded': 'false', onclick: toggleDrawer }, icon('menu')),
  brand(),
  h('a', { class: 'galaxy-name', href: space.base }, space.galaxy.name),
  h('div', { class: 'account' },
    h('a', { class: 'quiet-link', href: '/settings' }, space.app.user.displayName),
    h('button', { type: 'button', class: 'button text', onclick: space.app.signOut }, 'Sign out')));

const sidebar = (space) => h('div', { class: 'sidebar' },
  h('nav', { 'aria-label': 'Galaxy' }, [['/crew', 'Crew', 'crew'], ['/settings', 'Galaxy settings', 'settings']].map(([href, label, name]) => h('a', { href: space.base + href }, icon(name, 20), label))),
  treeView(space));
