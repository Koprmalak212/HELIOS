import { resolver } from '../../../shared/resolver.js';
import { accountMenu } from '../account.js';
import { api, ApiError } from '../api.js';
import { h } from '../dom.js';
import { dome } from '../dome.js';
import { emitter } from '../emitter.js';
import { plural, publicAddress } from '../format.js';
import { ask, clusterName, emptyPage, hasUnsavedWork, icon, toast } from '../ui.js';
import { crewView } from './crew.js';
import { galaxySettingsView } from './galaxy-settings.js';
import { searchView, tagsView } from './explore.js';
import { replaceView } from './replace.js';
import { historyView } from './history.js';
import { connect } from './live.js';
import { inboxLink, refreshInbox } from '../inbox.js';
import { follower } from './follow.js';
import { followNote, othersOnline, presenceBar } from './presence.js';
import { shelfView } from './shelf.js';
import { starView } from './star.js';
import { galaxyPlugins } from './plugins.js';
import { galaxyStyles } from './styles.js';
import { galaxyTemplates } from './templates.js';
import { treeView } from './tree-view.js';
import { warp } from './warp.js';
import { sinceView } from './since.js';
import { dailyView } from './daily.js';
import { linkHealthView } from './link-health.js';
import { propertiesView } from './properties.js';
import { tasksView } from './tasks.js';
import { starTexts } from './texts.js';
import { backupView } from './backup.js';
import { backupsView } from './backups.js';
import { wreckageView } from './wreckage.js';
import { tr } from '../../../shared/i18n.js';

const VIEWS = [
  [/^\/$/, startView],
  [/^\/star\/(\d+)$/, starView],
  [/^\/star\/(\d+)\/history$/, historyView],
  [/^\/tags((?:\/.+)?)$/, tagsView],
  [/^\/search$/, searchView],
  [/^\/replace$/, replaceView],
  [/^\/crew$/, crewView],
  [/^\/settings$/, galaxySettingsView],
  [/^\/wreckage$/, wreckageView],
  [/^\/backups$/, backupsView],
  [/^\/backups\/(\d+)$/, backupView],
  [/^\/since$/, sinceView],
  [/^\/daily$/, dailyView],
  [/^\/tasks$/, tasksView],
  [/^\/properties$/, propertiesView],
  [/^\/link-health$/, linkHealthView],
];

async function startView(space, options) {
  if (space.stars.length) return (await import('./map.js')).mapView(space, options);
  return {
    title: space.galaxy.name,
    content: h('div', { class: 'narrow' }, emptyGalaxy(space)),
    // Somebody else can light the first star.
    leave: space.on('tree', () => { if (space.stars.length && space.current === '/') space.app.reload(); }),
  };
}

const emptyGalaxy = (space) => (space.mayEdit
  ? emptyPage(tr`This galaxy is empty`, tr`Light the first star. A star is a note, and the links between stars draw the map.`,
    h('button', { type: 'button', class: 'button primary', onclick: () => space.lightStar(null) }, tr`Light the first star`),
    h('a', { class: 'button text', href: `${space.base}/settings` }, tr`Import notes`))
  : emptyPage(tr`This galaxy is empty`, tr`Nobody has lit a star here yet.`));

/** After the tree changed, a device that keeps the galaxy gets what is new in it, this much later. */
const SYNC_AFTER = 10_000;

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
    /** Events: 'tree' when sectors or stars changed, 'page' when another page is shown, 'crew', 'pins', 'follow'. */
    on,
    get mayEdit() { return space.galaxy.role !== 'viewer'; },
    get isOwner() { return space.galaxy.role === 'owner'; },
    starPath: (star) => `${space.base}/star/${star}`,
    sectorsIn: (parentId) => space.sectors.filter((sector) => sector.parentId === parentId),
    starsIn: (sectorId) => space.stars.filter((star) => star.sectorId === sectorId),
    star: (star) => space.names.star(star),
    sector: (sector) => space.names.sector(sector),
    currentStar: () => space.star(Number(/^\/star\/(\d+)(?:\/history)?$/.exec(space.current)?.[1])),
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
  const first = await api.get(path);
  take(first);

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
    /** Creates a star and opens it. Without a title you are asked for one on its page. */
    async lightStar(sectorId, title) {
      const free = title ?? freeName('Untitled', space.starsIn(sectorId).map((star) => star.title));
      const made = await attempt(() => api.post(`${path}/stars`, { title: free, sectorId }));
      if (made) app.go(`${space.starPath(made.id)}?${title ? 'write' : 'new'}`);
    },
    /** Creates the star of a link that is being typed, and stays where you are. */
    async lightFromLink(target, from) {
      if (await attempt(() => api.post(`${path}/follow`, { target, from }))) toast(tr`“${target}” is a new star.`);
    },
    /** Opens today's star, or the one of this week or this month, and lights it when there is none. */
    openToday: () => space.openPeriod('today'),
    async openPeriod(which) {
      const found = await attempt(() => api.post(`${path}/${which}`));
      if (!found) return;
      app.go(`${space.starPath(found.id)}${found.isNew ? '?write' : ''}`);
      if (found.carried) toast(tr`${found.carried === 1 ? tr`One open task is` : tr`${found.carried} open tasks are`} carried over from the last daily star.`);
    },
    /** Opens the star a [[target]] leads to, and lights it when there is none. */
    async follow(target, from) {
      const found = await attempt(() => api.post(`${path}/follow`, { target, from }));
      if (!found) return;
      app.go(`${space.starPath(found.id)}${found.isNew ? '?write' : ''}`);
      if (found.isNew) toast(tr`“${space.star(found.id).title}” is a new star.`);
    },
    /** Returns the id of the new sector. */
    async addSector(parentId) {
      const name = freeName('New sector', space.sectorsIn(parentId).map((sector) => sector.name));
      return (await attempt(() => api.post(`${path}/sectors`, { name, parentId }))).id;
    },
    /** Keeps the text of a star as it is now. */
    async keepVersion(star) {
      // What you typed just before has to be in it.
      await live.settled(1500);
      const kept = await attempt(() => api.post(`${path}/stars/${star}/versions`));
      if (kept) toast(kept.isNew ? tr`This version is kept in the history.` : tr`The last version in the history is already the same.`);
    },
    changeStar: (star, change) => attempt(() => api.put(`${path}/stars/${star.id}`, { title: star.title, sectorId: star.sectorId, ...change })),
    changeSector: (sector, change) => attempt(() => api.put(`${path}/sectors/${sector.id}`, { name: sector.name, parentId: sector.parentId, ...change })),
    async deleteStar(star) {
      if (!await ask(tr`Delete “${star.title}”?`, tr`It moves to Wreckage, where editors can restore it for 30 days.`, tr`Delete star`)) return;
      // What was typed a moment ago goes along to Wreckage.
      await live.settled(1500);
      if (!await attempt(() => api.del(`${path}/stars/${star.id}`))) return;
      toast(tr`“${star.title}” is in Wreckage.`);
    },
    async deleteSector(sector) {
      const inside = space.stars.filter((star) => space.above(star.sectorId).includes(sector.id)).length;
      const stars = plural(inside, 'star', 'stars');
      const isSure = inside
        ? await ask(tr`Delete “${sector.name}” and ${stars}?`, tr`They move to Wreckage, where editors can restore them for 30 days.`, tr`Delete sector and ${stars}`)
        : await ask(tr`Delete “${sector.name}”?`, tr`There are no stars in it. It moves to Wreckage, where editors can restore it for 30 days.`, tr`Delete sector`);
      if (!isSure) return;
      await live.settled(1500);
      if (!await attempt(() => api.del(`${path}/sectors/${sector.id}`))) return;
      toast(tr`“${sector.name}” is in Wreckage.`);
    },
  });

  /* Pinned stars: yours only. A pinned star in Wreckage is not shown, and comes back with a restore. */

  const pins = new Set((await api.get(`${path}/pins`).catch(() => ({ pins: [] }))).pins);
  async function setPin(star, isPinned) {
    try {
      await (isPinned ? api.put : api.del)(`${path}/pins/${star}`);
      if (isPinned) pins.add(star);
      else pins.delete(star);
      emit('pins');
    } catch (error) {
      toast(error.message);
    }
  }
  Object.assign(space, {
    isPinned: (star) => pins.has(star),
    pinned: () => [...pins].map((star) => space.star(star)).filter(Boolean),
    pin: (star) => setPin(star, true),
    unpin: (star) => setPin(star, false),
  });

  /* Read-only links, made by owners. */

  Object.assign(space, {
    async share(target, name) {
      try {
        const { link } = await api.post(`${path}/public-links`, target);
        await navigator.clipboard.writeText(publicAddress(link.token));
        toast(tr`Read-only link to “${name}” copied. Anybody who has it can read it, without an account. Galaxy settings lists your links.`);
      } catch (error) {
        if (error instanceof ApiError) return toast(error.message);
        // The browser did not allow copying: the link is on the settings page.
        space.app.go(`${space.base}/settings`);
        toast(tr`The read-only link is in the list under “Read-only links”.`);
      }
    },
  });

  /* Since you were last here: the server keeps when you arrive and leave. A break of an hour starts a new visit. */

  let news = 0;
  async function arrive() {
    try {
      ({ count: news } = await api.post(`${path}/visit`));
      emit('news');
    } catch {
      // Without a connection it is tried again on the next return to the tab.
    }
  }
  const leave = () => fetch(`/api${path}/visit/left`, { method: 'POST', keepalive: true }).catch(() => {});
  const onVisible = () => (document.hidden ? leave() : arrive());
  document.addEventListener('visibilitychange', onVisible);
  addEventListener('pagehide', leave);
  arrive();
  Object.assign(space, {
    news: () => news,
    async seenAll() {
      await api.post(`${path}/visit/done`);
      news = 0;
      emit('news');
    },
  });

  /* What was opened lately, and the tags. Both help when typing. */

  const recentKey = `helios.recent.${id}`;
  // Stars that were lit here without a connection, and the number the server gave them since.
  const moved = new Map();
  const recentIds = () => JSON.parse(localStorage.getItem(recentKey) ?? '[]').map((star) => moved.get(star) ?? star);
  let tags = null;
  Object.assign(space, {
    /** Without the star on screen: you are there already. */
    recent: () => recentIds().filter((star) => star !== space.currentStar()?.id).map((star) => space.stars.find((one) => one.id === star)).filter(Boolean),
    tags: () => {
      tags ??= api.get(`${path}/tags`).then((found) => found.tags, () => { tags = null; return []; });
      return tags;
    },
  });

  /* The live connection */

  // When this device keeps the galaxy, its notes open from here too.
  const device = app.device?.keeps(id) ? app.device : null;
  const live = connect(id, device?.copiesOf(id, (star) => space.star(star)?.title));
  space.live = live;
  space.texts = starTexts(space);
  galaxyTemplates(space);
  galaxyStyles(space);
  galaxyPlugins(space);
  let drawn = null;
  // What this device answered can be old.
  let wasOffline = Boolean(first.isHere);
  const offs = [];
  if (device) {
    const sync = () => device.sync(id).catch((error) => { if (!(error instanceof ApiError)) console.warn(error); });
    let syncTimer = null;
    live.on('state', () => device.connected(live.isOnline));
    live.on('welcome', sync);
    live.on('text', ({ star }) => device.changed(id, star));
    live.on('tree', () => {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(sync, SYNC_AFTER);
    });
    offs.push(
      () => {
        clearTimeout(syncTimer);
        device.connected(false);
      },
      device.on('moved', ({ galaxy, from, to }) => {
        if (galaxy !== id) return;
        moved.set(from, to);
        live.rename(from, to);
        space.refresh().catch(() => {});
      }),
      device.on('aside', ({ galaxy, star, title }) => {
        if (galaxy !== id) return;
        live.forget(star);
        toast(tr`HELIOS could not take what you wrote in “${title}”. It is kept on this device: you find it under Your galaxies.`);
        if (space.currentStar()?.id === star) app.reload();
      }),
    );
  }
  /** The number of a star now, when it was lit on this device and has got another one since. Or null. */
  space.movedTo = async (star) => moved.get(star) ?? await app.device?.movedTo(id, star) ?? null;
  space.hasMovedTo = (star) => moved.get(star) ?? null;
  live.on('tree', () => space.refresh().catch(() => {}));
  live.on('links', () => { tags = null; });
  live.on('crew', () => emit('crew'));
  // A mention or a reply for you, from this galaxy or another one you have open.
  live.on('inbox', refreshInbox);

  // Follow mode: you go where somebody goes, until you go somewhere yourself.
  /** Text in a field that is not sent yet, like a comment being written. The note itself is always sent. */
  const isTyping = () => {
    const field = document.activeElement;
    const isField = field?.matches?.('textarea, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"])') && !field.closest('.cm-editor');
    return Boolean(isField && field.value.trim()) || hasUnsavedWork();
  };
  const follow = follower({
    others: () => othersOnline(space),
    go: (star) => {
      if (!space.star(star)) return false;
      app.go(space.starPath(star));
      return true;
    },
    isBusy: isTyping,
    held: (star, person) => toast(tr`${person.name} went to “${space.star(star)?.title ?? tr`another star`}”. You follow when you are done typing.`),
    stopped: (why, person) => {
      emit('follow');
      if (why === 'yourself') toast(tr`You went your own way, so you stopped following ${person.name}.`);
      if (why === 'left') toast(tr`${person.name} left the galaxy, so you stopped following.`);
    },
  });
  live.on('people', () => {
    follow.peopleChanged();
    emit('follow');
  });
  // A star they just lit arrives with the tree; a field you leave may have been holding you back.
  space.on('tree', () => follow.retry());
  const onFieldLeft = () => setTimeout(() => follow.retry());
  document.addEventListener('focusout', onFieldLeft);
  // Where they write in the star you are both in, their cursor stays in sight: see editor-cursors.js.
  /** The person you follow, or null. */
  Object.defineProperty(space, 'following', { get: () => follow.person });
  // Not "follow": that name lights the star of a [[link]].
  Object.assign(space, {
    followPerson(userId) {
      if (follow.start(userId, space.currentStar()?.id ?? null, space.current)) emit('follow');
      else toast(tr`They are not here any more.`);
    },
    unfollowPerson: () => follow.stop(),
  });
  space.on('tree', () => space.drawName());
  live.on('role', ({ role }) => {
    if (role === space.galaxy.role) return;
    space.galaxy.role = role;
    toast(role === 'viewer' ? tr`You can now only read this galaxy.` : tr`You are now ${role} of this galaxy.`);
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
    const line = document.querySelector('.offline-note');
    if (line) line.textContent = live.isOnline ? '' : tr`Offline, reconnecting…`;
  });
  live.on('ended', async (reason) => {
    if (reason === 'signed-out') {
      // A new password gives this browser a new session. Its other tabs carry on with it.
      if (await app.isStillSignedIn() && live.resume()) return;
      return app.sessionEnded();
    }
    // Whoever left or deleted it here already hears about that.
    if (space.isLeaving) return;
    const { name } = space.galaxy;
    app.leaveGalaxy();
    app.go('/', { replace: true });
    toast(tr`“${name}” is closed: it was deleted, or you are no longer in its crew.`);
  });

  /* Pages and the frame around them */

  function setDrawer(isOpen) {
    document.body.classList.toggle('drawer-open', isOpen);
    document.getElementById('main').inert = isOpen;
    document.querySelector('.drawer-button')?.setAttribute('aria-expanded', String(isOpen));
  }
  const toggleDrawer = () => setDrawer(!document.body.classList.contains('drawer-open'));
  function onKey(event) {
    if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      return warp(space);
    }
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
        title: tr`Not found`,
        content: h('div', { class: 'narrow' }, emptyPage(tr`There is nothing at this address`, tr`The link may be old or mistyped.`, h('a', { class: 'button', href: space.base }, tr`Go to the galaxy`))),
      };
    },

    drawFrame(bar, side, brand, rest) {
      space.current = rest;
      const star = space.currentStar();
      live.look(star?.id ?? null);
      if (star) localStorage.setItem(recentKey, JSON.stringify([star.id, ...recentIds().filter((one) => one !== star.id)].slice(0, 8)));
      if (!drawn || drawn !== bar.firstChild) {
        bar.replaceChildren(dome(app.user, { isStill: true }), header(space, brand, toggleDrawer));
        side.replaceChildren(sidebar(space));
        drawn = bar.firstChild;
      }
      setDrawer(false);
      space.drawName();
      for (const link of side.querySelectorAll('nav a')) {
        const href = link.getAttribute('href').slice(space.base.length);
        if (href === (rest === '/' ? '' : rest) || (href && rest.startsWith(`${href}/`))) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
      emit('page');
      follow.pageShown(star?.id ?? null, rest);
    },

    drawName() {
      const name = document.querySelector(`.galaxy-name[href="${space.base}"]`);
      if (!name) return;
      name.replaceChildren(space.galaxy.name);
      // The galaxy can have gone into a cluster, or out of one, since the header was made.
      const was = name.previousElementSibling?.classList.contains('galaxy-cluster') ? name.previousElementSibling : null;
      const now = space.galaxy.cluster && clusterName(space.galaxy.cluster, { class: 'galaxy-name galaxy-cluster' });
      if (was && now && was.isEqualNode(now)) return;
      was?.remove();
      if (now) name.before(now);
    },
    /** Resolves once everything typed has reached the server, or after a moment. */
    settled: () => live.settled(1500),
    kept: live.kept,
    hasUnsent: live.hasUnsent,
    /** Resolves when the server knows that you left. Nobody has to wait for that, except to sign out. */
    close() {
      offs.forEach((off) => off());
      space.closeStyles();
      space.plugins.close();
      follow.stop();
      const left = leave();
      document.removeEventListener('visibilitychange', onVisible);
      removeEventListener('pagehide', leave);
      live.stop();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress);
      document.removeEventListener('focusout', onFieldLeft);
      setDrawer(false);
      return left;
    },
  });
}

const header = (space, brand, toggleDrawer) => h('header', { class: 'bar' },
  h('button', { type: 'button', class: 'button text square drawer-button', 'aria-label': tr`Stars and sectors`, 'aria-expanded': 'false', onclick: toggleDrawer }, icon('menu')),
  brand(),
  space.galaxy.cluster && clusterName(space.galaxy.cluster, { class: 'galaxy-name galaxy-cluster' }),
  h('a', { class: 'galaxy-name', href: space.base }, space.galaxy.name),
  h('p', { class: 'offline-note', role: 'status' }),
  presenceBar(space),
  followNote(space),
  h('div', { class: 'account' },
    inboxLink(),
    accountMenu(space.app)));

const navLink = (space, href, label, name) => h('a', { href: space.base + href }, icon(name, 18), label);

/** "Since you were last here", with how many stars others changed. Only there when there is something. */
function newsLink(space) {
  const count = h('span', { class: 'nav-count' });
  const link = h('a', { href: `${space.base}/since`, class: 'news-link' }, icon('news', 18), h('span', {}, tr`Since your last visit`), count);
  const draw = () => {
    const news = space.news();
    // The page itself stays reachable while it is open.
    link.hidden = !news && space.current !== '/since';
    count.textContent = news ? String(news) : '';
    link.setAttribute('aria-label', news ? tr`Since your last visit, ${news === 1 ? tr`1 star` : tr`${news} stars`}` : tr`Since your last visit`);
  };
  space.on('news', draw);
  space.on('page', draw);
  draw();
  return link;
}

const sidebar = (space) => h('div', { class: 'sidebar' },
  h('button', { type: 'button', class: 'warp-button', onclick: () => warp(space) }, icon('search', 16), h('span', {}, tr`Warp to…`), h('kbd', {}, navigator.platform.startsWith('Mac') ? '⌘ K' : tr`Ctrl K`)),
  h('nav', { 'aria-label': tr`Galaxy` },
    navLink(space, '', tr`Star Map`, 'map'),
    newsLink(space),
    h('button', { type: 'button', onclick: space.openToday }, icon('today', 18), tr`Today’s star`),
    navLink(space, '/daily', tr`Daily stars`, 'calendar'),
    navLink(space, '/tasks', tr`Tasks`, 'task'),
    navLink(space, '/tags', tr`Tags`, 'tag'),
    navLink(space, '/properties', tr`Properties`, 'table'),
    navLink(space, '/search', tr`Search`, 'search')),
  shelfView(space),
  treeView(space),
  h('nav', { class: 'side-foot', 'aria-label': tr`Crew and settings` },
    navLink(space, '/crew', tr`Crew`, 'crew'),
    navLink(space, '/settings', tr`Settings`, 'settings'),
    space.mayEdit && navLink(space, '/wreckage', tr`Wreckage`, 'wreckage'),
    space.mayEdit && navLink(space, '/backups', tr`Backups`, 'backup')));
