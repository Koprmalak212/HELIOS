import { accountMenu } from './account.js';
import { api } from './api.js';
import { h } from './dom.js';
import { hasFolders, isMarked } from './device/mark.js';
import { dome } from './dome.js';
import { placesReady, rememberTimezone } from './places.js';
import { band } from './sky.js';
import { burst, gather, prepareSun } from './sun-show.js';
import { inboxLink, refreshInbox } from './inbox.js';
import { forgetPush, keepExtras, keepShell } from './offline.js';
import { keepLanguage } from './language.js';
import { setMine, setPlace } from './theme.js';
import { ask, emptyPage, forgetUnsavedWork, hasUnsavedWork, icon } from './ui.js';
import { adminView } from './views/admin.js';
import { loginView, registerView } from './views/auth.js';
import { clipView } from './views/clip.js';
import { clusterJoinView, clustersView, clusterView } from './views/clusters.js';
import { galaxiesView } from './views/galaxies.js';
import { inboxView } from './views/inbox.js';
import { joinView } from './views/join.js';
import { resetView } from './views/reset.js';
import { settingsView } from './views/settings.js';
import { language, tr } from '../../shared/i18n.js';

const ROUTES = [
  [/^\/login$/, loginView, { open: true }],
  [/^\/register$/, registerView, { open: true }],
  // Also for somebody signed in to another account in this browser.
  [/^\/reset\/([\w-]+)$/, resetView, { open: true, signedInToo: true }],
  [/^\/$/, galaxiesView, { nav: '/', sky: dome }],
  [/^\/clusters$/, clustersView, { nav: '/clusters' }],
  [/^\/clusters\/(\d+)(\/map|\/members|\/settings)?$/, clusterView, { nav: '/clusters' }],
  [/^\/join-cluster\/([\w-]+)$/, clusterJoinView, {}],
  [/^\/settings$/, settingsView, { nav: '/settings' }],
  [/^\/admin$/, adminView, { nav: '/admin' }],
  [/^\/inbox$/, inboxView, {}],
  [/^\/clip$/, clipView, {}],
  [/^\/join\/([\w-]+)$/, joinView, {}],
  [/^\/g\/(\d+)(\/.*)?$/, galaxyView, { isGalaxy: true }],
];

const main = document.getElementById('main');
const bar = document.getElementById('nav');
const side = document.getElementById('side');
const app = {
  user: null, go, visit: (path) => { if (mayLeave(path)) go(path); }, reload: () => show({ keepScroll: true }), signedIn, signOut, sessionEnded, isStillSignedIn, leaveGalaxy,
  /** What this device keeps, for somebody who asked for that. Null for everybody else: see device/mark.js. */
  device: null,
  openDevice,
  openFolders,
};
// Backups in folders of this device, for somebody who chose one: see device/folder-backups.js.
let folders = null;
// A sign-out that did not reach the server, because there was no connection. It is done at the next start.
const SIGN_OUT = 'helios.sign-out';
let visit = 0;
let shownPath;
// The galaxy that is open. It keeps its tree and its live connection while you go from star to star.
let workspace = null;
// What the page on screen has to do before it goes.
let leave;

function leaveGalaxy() {
  const left = workspace?.close();
  workspace = null;
  return left;
}

async function openDevice() {
  if (app.device) return app.device;
  const { openDevice: open } = await import('./device/device.js');
  if (app.device) return app.device;
  app.device = open();
  // The server is there again. A galaxy that is open has noticed that by itself.
  app.device.on('back', (user) => {
    if (!user) return app.user && sessionEnded();
    app.user = user;
    deliver();
    if (!workspace) show({ keepScroll: true });
  });
  if (import.meta.env.PROD) keepExtras();
  return app.device;
}
async function openFolders() {
  folders ??= import('./device/folder-backups.js').then(({ openFolders: open }) => open(() => app.user?.id));
  folders.catch(() => { folders = null; });
  return folders;
}

/** Sends what was written here without a connection, also in galaxies that are not open. */
const deliver = () => app.device?.deliver().catch((error) => { if (error.status === undefined) console.warn(error); });

async function galaxyView(_, { params: [id, rest], query }) {
  const thisVisit = visit;
  const { openWorkspace } = await import('./galaxy/workspace.js');
  if (workspace?.id !== Number(id)) {
    const opened = await openWorkspace(app, Number(id));
    // Another page was opened meanwhile. This galaxy closes again, and the one that page opened stays.
    if (thisVisit !== visit) {
      opened.close();
      return { title: '', content: null };
    }
    leaveGalaxy();
    workspace = opened;
  }
  return workspace.view(rest || '/', query);
}

/** What a control is, so that the same one can have the focus again when the page is drawn anew. */
const keyOf = (node) => [node.tagName, node.getAttribute('aria-label'), node.getAttribute('name'), node.textContent.trim().slice(0, 80),
  node.closest('[aria-labelledby]')?.getAttribute('aria-labelledby')].join('\n');

const brand = () => h('a', { class: 'brand', href: '/' },
  h('img', { src: '/favicon.svg', alt: '', width: 30, height: 30, 'data-sun': 7.5 / 32 }), 'HELIOS');

function drawFrame({ nav, sky = band, isGalaxy } = {}, rest = '/') {
  document.body.classList.toggle('signed-in', Boolean(app.user));
  document.body.classList.toggle('in-galaxy', Boolean(app.user && isGalaxy && workspace));
  if (app.user) rememberTimezone(app.user.timezone);
  if (app.user && isGalaxy && workspace) return workspace.drawFrame(bar, side, brand, rest);
  side.replaceChildren();
  if (!app.user) return bar.replaceChildren(dome());
  bar.replaceChildren(sky(app.user), h('header', { class: 'bar' },
    brand(),
    h('nav', { 'aria-label': tr`Main` }, [
      ['/', tr`Galaxies`, 'star'], ['/clusters', tr`Clusters`, 'cluster'], ['/settings', tr`Settings`, 'settings'], isAdmin(app.user) && ['/admin', tr`Bridge`, 'shield'],
    ].filter(Boolean).map(([href, label, name]) => h('a', {
      href, 'aria-current': href === nav && 'page',
    }, icon(name), h('span', {}, label)))),
    h('div', { class: 'account' },
      inboxLink(),
      accountMenu(app))));
}

/** Draws the page for the current address. `through` can put a transition around the change. */
async function show({ keepScroll = false, through } = {}) {
  const thisVisit = visit += 1;
  const { pathname, search, hash } = location;
  shownPath = pathname + search;
  const route = ROUTES.find(([pattern]) => pattern.test(pathname));
  const [pattern, view, options] = route ?? [];

  if (!app.user && !options?.open) {
    const next = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}${hash}`;
    return go(`/login${next}`, { replace: true });
  }
  if (app.user && options?.open && !options.signedInToo) return go('/', { replace: true, through });

  // Dims the page while it waits. Before the solar wave, the sun brightens instead.
  if (!through) main.setAttribute('aria-busy', 'true');
  let frame = options;
  let content;
  let title = tr`Not found`;
  let shown;
  let leaveNew;
  let theme = null; // of what the page is about, as a cluster. A galaxy puts its own on.
  try {
    if (view) {
      ({ title, content, shown, theme, leave: leaveNew } = await view(app, { params: pathname.match(pattern).slice(1), query: new URLSearchParams(search) }));
    } else {
      content = emptyPage(tr`There is nothing at this address`, tr`The link may be old or mistyped.`,
        h('a', { class: 'button', href: '/' }, tr`Go to your galaxies`));
    }
  } catch (error) {
    if (error.status === 401) {
      if (thisVisit === visit) sessionEnded();
      return;
    }
    if (error.status === undefined) console.error(error);
    title = tr`Could not load`;
    content = h('div', { class: 'narrow' }, emptyPage(error.status === 404 ? tr`This could not be found` : tr`This page could not be loaded`,
      error.status === undefined ? tr`Something went wrong.` : error.message,
      error.status === 404
        ? h('a', { class: 'button', href: '/' }, tr`Go to your galaxies`)
        : h('button', { type: 'button', class: 'button', onclick: () => show() }, tr`Try again`)));
    // A galaxy that could not be opened has no frame of its own.
    if (frame?.isGalaxy && workspace?.id !== Number(pathname.split('/')[2])) frame = {};
  }
  const swap = () => {
    // Another page was opened while this one was loading.
    if (thisVisit !== visit) return leaveNew?.();

    // Drawn anew in place, after a change made on the page: where the focus was, so that it can stay there.
    const had = keepScroll && (document.activeElement === document.body || main.contains(document.activeElement)) ? document.activeElement : null;
    const hadKey = had && had !== document.body && keyOf(had);
    leave?.();
    leave = leaveNew;
    forgetUnsavedWork();
    if (!frame?.isGalaxy) {
      leaveGalaxy();
      setPlace(theme);
    }
    setMine(app.user?.theme);
    drawFrame(frame, pathname.replace(/^\/g\/\d+/, '') || '/');
    document.title = tr`${title} · HELIOS`;
    main.removeAttribute('aria-busy');
    main.replaceChildren(content);
    if (app.user) refreshInbox();
    shown?.();
    if (keepScroll) {
      if (had && (!document.activeElement || document.activeElement === document.body)) {
        const same = hadKey ? [...main.querySelectorAll(had.tagName)].filter((node) => keyOf(node) === hadKey) : [];
        (same.length === 1 ? same[0] : main).focus({ preventScroll: true });
      }
      return;
    }
    const target = hash && document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView();
    else {
      scrollTo(0, 0);
      main.scrollTo(0, 0);
    }
    // On the sign-in page you can start typing at once.
    if (!main.contains(document.activeElement) || document.activeElement === main) (target || main.querySelector('[autofocus]') || main).focus({ preventScroll: true });
  };
  await (through ? through(swap) : swap());
}

function go(path, { replace = false, through } = {}) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  return show({ through });
}

/** Whether somebody may open the admin page: see ACCOUNT_TYPES in src/server/accounts.js. */
const isAdmin = (user) => user.accountType === 'admin' || user.accountType === 'superadmin';

/** At the start: the account speaks another language than this page, so the page starts again in it. */
function inOwnLanguage(user) {
  if (!user || !keepLanguage(user.language, language())) return false;
  location.reload();
  return true;
}

async function signedIn(user, through, home = '/') {
  app.user = user;
  localStorage.removeItem(SIGN_OUT);
  // An account that speaks another language than this page comes in as anybody does, and then the page starts again in it.
  const isOtherLanguage = keepLanguage(user.language, language());
  if (isMarked()) {
    try {
      await (await openDevice()).arrived(user);
      deliver();
    } catch (error) {
      console.warn(error);
    }
  }
  const next = new URLSearchParams(location.search).get('next');
  // Only paths inside the app: "//example.com" would be another site.
  await go(next && /^\/(?![/\\])/.test(next) ? next + location.hash : home, { replace: true, through });
  if (isOtherLanguage) location.reload();
}

/** Whether it is all right to go to that address, as far as unsaved text is concerned. */
function mayLeave(path = '/') {
  if (hasUnsavedWork() && !confirm(tr`You have not saved what you wrote. Leave anyway?`)) return false;
  const isInside = workspace && `${path}/`.startsWith(`/g/${workspace.id}/`);
  return isInside || !workspace?.hasUnsent() || confirm(tr`You are offline, and your last changes have not reached HELIOS yet. Leave and lose them?`);
}

/** Whether the cookie of this browser still belongs to a session. */
async function isStillSignedIn() {
  return Boolean((await api.get('/me').catch(() => ({ user: null }))).user);
}

/** The session ended somewhere else, as when signing out in another tab. */
function sessionEnded() {
  app.user = null;
  // What this device kept goes too, except for text that nobody else has.
  app.device?.arrived(null).catch((error) => console.warn(error));
  leaveGalaxy();
  show();
}

let isLeaving = false;

/** Signing out removes what this device kept. Asks first when something in it never reached HELIOS. */
async function mayForget() {
  if (!app.device) return true;
  await workspace?.settled();
  await workspace?.kept();
  await Promise.race([deliver(), new Promise((done) => { setTimeout(done, 3000); })]);
  const { waiting, stuck } = await app.device.unsent();
  const count = waiting.length + stuck.length;
  return !count || ask(tr`Sign out and lose your changes?`,
    tr`${count === 1 ? tr`One star has` : tr`${count} stars have`} text that is only on this device, because HELIOS ${waiting.length ? tr`cannot be reached` : tr`could not take it`}. Signing out removes it.`, tr`Sign out and lose it`);
}

async function signOut() {
  if (isLeaving || !mayLeave()) return;
  isLeaving = true;
  if (!await mayForget().catch(() => true)) {
    isLeaving = false;
    return;
  }
  gather(true);
  // What was typed in the last moment has to arrive before the session ends.
  await workspace?.settled();
  // From here on nothing is kept on this device any more.
  if (app.device) await leaveGalaxy();
  // Right after opening the app the wave may not be ready yet. Nobody has to wait long for it.
  await Promise.all([
    forgetPush(),
    api.post('/logout').catch(({ status }) => { if (status === 0) localStorage.setItem(SIGN_OUT, '1'); }),
    Promise.race([prepareSun(), new Promise((done) => { setTimeout(done, 600); })]),
  ]);
  await app.device?.signOut().catch((error) => console.warn(error));
  app.user = null;
  isLeaving = false;
  await go('/login', { through: burst });
}

addEventListener('popstate', () => {
  if (location.pathname + location.search === shownPath) return;
  if (mayLeave(location.pathname)) show();
  else history.pushState(null, '', shownPath);
});

// A click on a notification: the service worker asks this page to go to it. See src/server/offline.js.
navigator.serviceWorker?.addEventListener('message', (event) => {
  const path = event.data?.type === 'open' ? event.data.path : null;
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return;
  if (mayLeave(new URL(path, location.origin).pathname)) go(path);
});

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || link.hasAttribute('download')) return;
  if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
  event.preventDefault();
  if (mayLeave(url.pathname)) go(url.pathname + url.search + url.hash);
});

try {
  if (localStorage.getItem(SIGN_OUT)) await api.post('/logout').then(() => localStorage.removeItem(SIGN_OUT), () => {});
  if (isMarked()) await openDevice().catch((error) => console.warn(error));
  [{ user: app.user }] = await Promise.all([api.get('/me'), placesReady]);
  if (inOwnLanguage(app.user)) await new Promise(() => {});
  deliver();
  await show();
  // For the wave when signing out, which is possible on every page. Later, because it takes a moment
  // and would hold up the page itself.
  setTimeout(() => prepareSun(), 2500);
  if (hasFolders()) openFolders().catch((error) => console.warn(error));
} catch (error) {
  const isOffline = error.status === 0;
  main.replaceChildren(isOffline
    ? emptyPage(tr`You are offline`, tr`Your galaxies are kept on the server, so HELIOS needs a connection to show them. They open as soon as the server can be reached again. In the settings of a galaxy you can choose to keep it on this device.`,
      h('button', { type: 'button', class: 'button', onclick: () => location.reload() }, tr`Try again`))
    : emptyPage(tr`HELIOS could not start`, error.message, h('button', { type: 'button', class: 'button', onclick: () => location.reload() }, tr`Try again`)));
  if (isOffline) {
    // Any answer at all means the server is back.
    const retry = () => fetch('/api/me').then(() => location.reload(), () => {});
    addEventListener('online', retry);
    setInterval(retry, 15_000);
  }
}
if (import.meta.env.PROD) keepShell();
