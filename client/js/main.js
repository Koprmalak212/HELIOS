import { api } from './api.js';
import { h } from './dom.js';
import { dome } from './dome.js';
import { placesReady, rememberTimezone } from './places.js';
import { band } from './sky.js';
import { burst, gather, prepareSun } from './sun-show.js';
import { empty, forgetUnsavedWork, hasUnsavedWork, icon } from './ui.js';
import { loginView, registerView } from './views/auth.js';
import { galaxiesView } from './views/galaxies.js';
import { joinView } from './views/join.js';
import { settingsView } from './views/settings.js';

const ROUTES = [
  [/^\/login$/, loginView, { open: true }],
  [/^\/register$/, registerView, { open: true }],
  [/^\/$/, galaxiesView, { nav: '/', sky: dome }],
  [/^\/settings$/, settingsView, { nav: '/settings' }],
  [/^\/join\/([\w-]+)$/, joinView, {}],
  [/^\/g\/(\d+)(\/.*)?$/, galaxyView, { isGalaxy: true }],
];

const main = document.getElementById('main');
const bar = document.getElementById('nav');
const side = document.getElementById('side');
const app = { user: null, go, reload: () => show({ keepScroll: true }), signedIn, signOut, leaveGalaxy };
let visit = 0;
let shownPath;
// The galaxy that is open. It keeps its tree and its live connection while you go from star to star.
let workspace = null;

function leaveGalaxy() {
  workspace?.close();
  workspace = null;
}

async function galaxyView(_, { params: [id, rest], query }) {
  const { openWorkspace } = await import('./galaxy/workspace.js');
  if (workspace?.id !== Number(id)) {
    const opened = await openWorkspace(app, Number(id));
    leaveGalaxy();
    workspace = opened;
  }
  return workspace.view(rest ?? '/', query);
}

const brand = () => h('a', { class: 'brand', href: '/' },
  h('img', { src: '/favicon.svg', alt: '', width: 30, height: 30, 'data-sun': 7.5 / 32 }), 'HELIOS');

function drawFrame({ nav, sky = band, isGalaxy } = {}) {
  document.body.classList.toggle('signed-in', Boolean(app.user));
  document.body.classList.toggle('in-galaxy', Boolean(app.user && isGalaxy && workspace));
  if (app.user) rememberTimezone(app.user.timezone);
  if (app.user && isGalaxy && workspace) return workspace.drawFrame(bar, side, brand);
  side.replaceChildren();
  if (!app.user) return bar.replaceChildren(dome());
  bar.replaceChildren(sky(app.user), h('header', { class: 'bar' },
    brand(),
    h('nav', { 'aria-label': 'Main' }, [['/', 'Galaxies', 'star'], ['/settings', 'Settings', 'settings']].map(([href, label, name]) => h('a', {
      href, 'aria-current': href === nav && 'page',
    }, icon(name), h('span', {}, label)))),
    h('div', { class: 'account' },
      h('span', {}, app.user.displayName),
      h('button', { type: 'button', class: 'button text', onclick: signOut }, 'Sign out'))));
}

/** Draws the page for the current address. `through` can put a transition around the change. */
async function show({ keepScroll = false, through } = {}) {
  const thisVisit = visit += 1;
  const { pathname, search, hash } = location;
  shownPath = pathname + search;
  const route = ROUTES.find(([pattern]) => pattern.test(pathname));
  const [pattern, view, options] = route ?? [];

  if (!app.user && !options?.open) {
    const next = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return go(`/login${next}`, { replace: true });
  }
  if (app.user && options?.open) return go('/', { replace: true, through });

  // Dims the page while it waits. Before the solar wave, the sun brightens instead.
  if (!through) main.setAttribute('aria-busy', 'true');
  let frame = options;
  let content;
  let title = 'Not found';
  let shown;
  try {
    if (view) {
      ({ title, content, shown } = await view(app, { params: pathname.match(pattern).slice(1), query: new URLSearchParams(search) }));
    } else {
      content = empty('There is nothing at this address', 'The link may be old or mistyped.',
        h('a', { class: 'button', href: '/' }, 'Go to your galaxies'));
    }
  } catch (error) {
    if (error.status === 401) {
      app.user = null;
      leaveGalaxy();
      if (thisVisit === visit) return show();
      return;
    }
    if (error.status === undefined) console.error(error);
    title = 'Could not load';
    content = h('div', { class: 'narrow' }, empty(error.status === 404 ? 'This could not be found' : 'This page could not be loaded',
      error.status === undefined ? 'Something went wrong.' : error.message,
      error.status === 404
        ? h('a', { class: 'button', href: '/' }, 'Go to your galaxies')
        : h('button', { type: 'button', class: 'button', onclick: () => show() }, 'Try again')));
    // A galaxy that could not be opened has no frame of its own.
    if (frame?.isGalaxy && workspace?.id !== Number(pathname.split('/')[2])) frame = {};
  }
  const swap = () => {
    // Another page was opened while this one was loading.
    if (thisVisit !== visit) return;

    forgetUnsavedWork();
    if (!frame?.isGalaxy) leaveGalaxy();
    drawFrame(frame);
    document.title = `${title} · HELIOS`;
    main.removeAttribute('aria-busy');
    main.replaceChildren(content);
    shown?.();
    if (keepScroll) return;
    const target = hash && document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView();
    else {
      scrollTo(0, 0);
      main.scrollTo(0, 0);
    }
    // On the sign-in page you can start typing at once.
    (target || main.querySelector('[autofocus]') || main).focus({ preventScroll: true });
  };
  await (through ? through(swap) : swap());
}

function go(path, { replace = false, through } = {}) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  return show({ through });
}

async function signedIn(user, through) {
  app.user = user;
  const next = new URLSearchParams(location.search).get('next');
  // Only paths inside the app: "//example.com" would be another site.
  await go(next && /^\/(?![/\\])/.test(next) ? next : '/', { replace: true, through });
}

const mayLeave = () => !hasUnsavedWork() || confirm('You have not saved what you wrote. Leave anyway?');

let isLeaving = false;

async function signOut() {
  if (isLeaving || !mayLeave()) return;
  isLeaving = true;
  gather(true);
  // What was typed in the last moment has to arrive before the session ends.
  await workspace?.settled();
  // Right after opening the app the wave may not be ready yet. Nobody has to wait long for it.
  await Promise.all([
    api.post('/logout').catch(() => {}),
    Promise.race([prepareSun(), new Promise((done) => { setTimeout(done, 600); })]),
  ]);
  app.user = null;
  isLeaving = false;
  await go('/login', { through: burst });
}

addEventListener('popstate', () => {
  if (location.pathname + location.search === shownPath) return;
  if (mayLeave()) show();
  else history.pushState(null, '', shownPath);
});

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || link.hasAttribute('download')) return;
  if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
  event.preventDefault();
  if (mayLeave()) go(url.pathname + url.search + url.hash);
});

try {
  [{ user: app.user }] = await Promise.all([api.get('/me'), placesReady]);
  await show();
  // For the wave when signing out, which is possible on every page. Later, because it takes a moment
  // and would hold up the page itself.
  setTimeout(() => prepareSun(), 2500);
} catch (error) {
  main.replaceChildren(empty('HELIOS could not start', error.message,
    h('button', { type: 'button', class: 'button', onclick: () => location.reload() }, 'Try again')));
}
