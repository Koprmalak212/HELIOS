import { api } from '../api.js';
import { h } from '../dom.js';
import { emitter } from '../emitter.js';
import { moment } from '../format.js';
import { isPlain, onPlain, setPlace } from '../theme.js';
import { ownLooks, themeChoice } from '../theme-choice.js';
import { confirmButton, field, form, toast } from '../ui.js';
import { THEMES } from '../../../shared/themes.js';
import { tr } from '../../../shared/i18n.js';

/* The look that the owners gave a galaxy: one of the themes of HELIOS, or css files of their own. The server goes over the
   css, see src/server/theme-css.js. */

const themeOf = (key) => THEMES.find((theme) => theme.key === key);

/** Puts the styles that are on in the page, and takes them out when you leave the galaxy or open its settings. */
export function galaxyStyles(space) {
  let styles = [];
  let isShown = false; // the frame of this galaxy is on screen
  const links = new Map(); // address → <link>
  const changed = emitter();
  let trying; // what an owner is choosing right now, before it is saved

  /** A css file is written over the look of HELIOS itself. Without one the galaxy has a theme, or its cluster, or nobody. */
  const ownTheme = () => (styles.some((style) => style.kind === 'theme' && style.isOn) ? 'helios' : space.galaxy.theme ?? space.galaxy.cluster?.theme);

  function draw() {
    if (isShown) setPlace(trying === undefined ? ownTheme() : trying);
    // Galaxy settings never use a css file, so one that went wrong can be turned off there.
    const wanted = isShown && !isPlain() && space.current !== '/settings' ? styles.filter((style) => style.isOn) : [];
    const addresses = new Set(wanted.map((style) => `/api${space.path}/styles/${style.id}/css?v=${style.hash}`));
    // This is called for every page, and a <link> that is moved is loaded again.
    if ([...links.keys()].join() === [...addresses.keys()].join()) return;
    for (const link of links.values()) link.remove();
    links.clear();
    // The theme comes first, as a snippet can change what it does.
    for (const address of addresses.keys()) {
      links.set(address, h('link', { rel: 'stylesheet', href: address }));
      document.head.append(links.get(address));
    }
    // What a theme for Obsidian asks for.
    document.body.classList.toggle('theme-dark', addresses.size > 0);
    changed.emit('styles');
  }
  function take({ styles: found, theme, clusterTheme }) {
    styles = found;
    space.galaxy.theme = theme;
    if (space.galaxy.cluster) space.galaxy.cluster.theme = clusterTheme;
    draw();
    changed.emit('look', styles);
  }
  const load = async () => take(await api.get(`${space.path}/styles`));
  space.on('page', () => {
    isShown = true;
    draw();
  });
  // It can have gone into a cluster, or out of one.
  space.on('tree', draw);
  space.live.on('styles', () => load().catch(() => {}));
  const off = onPlain(draw);
  // Without an answer the galaxy has no css files.
  load().catch(() => {});
  Object.assign(space, {
    /** Calls back when other styles are on. */
    onStyles: (call) => changed.on('styles', call),
    /** Calls back with the css files after any change to the look of the galaxy. */
    onLook: (call) => changed.on('look', call),
    loadStyles: load,
    hasStyles: () => links.size > 0,
    stylesChanged: take,
    /** Shows a theme before it is saved. Without one it is what is saved again. */
    tryTheme(key) {
      trying = key;
      draw();
    },
    closeStyles() {
      off();
      isShown = false;
      draw();
    },
  });
}

const KINDS = { theme: tr`Theme`, snippet: tr`Snippet` };

/**
 * On the settings page: for owners to choose a theme and add css files, and for everybody to do without. Gives the card,
 * and what to call when the page goes.
 */
export function stylesCard(space) {
  const heading = h('h2', { id: 'styles-title', tabindex: -1 }, tr`Themes and snippets`);
  const yours = h('a', { href: '/settings#theme-title' }, tr`your settings`);
  const card = (...parts) => h('section', { class: 'card styles-card', 'aria-labelledby': 'styles-title' }, heading, ...parts);

  if (!space.isOwner) {
    const says = h('p');
    const tell = (styles) => {
      const css = styles.find((style) => style.kind === 'theme' && style.isOn)?.name;
      const own = css ?? themeOf(space.galaxy.theme)?.name;
      const shared = themeOf(space.galaxy.cluster?.theme)?.name;
      says.replaceChildren(own ? tr`Its owners gave this galaxy the theme ${own}. `
        : shared ? tr`This galaxy has the theme of ${space.galaxy.cluster.name}, ${shared}. ` : tr`This galaxy has no theme of its own, so you see yours. `,
      tr`You choose yours in `, yours, '.');
    };
    tell([]);
    const stop = space.onLook(tell);
    space.loadStyles().catch(() => {});
    return { card: card(says, ownLooks()), stop };
  }

  const list = h('ul', { class: 'sessions' });
  const adding = h('div', { class: 'styles-add' });
  const NONE = 'none';
  const cssKey = (style) => `css ${style.id}`;
  const files = (styles) => styles.filter((style) => style.kind === 'theme').map((style) => ({ key: cssKey(style), name: style.name, about: tr`A CSS file that was added here.` }));
  const keyOf = (styles) => {
    const css = styles.find((style) => style.kind === 'theme' && style.isOn);
    return css ? cssKey(css) : space.galaxy.theme ?? NONE;
  };
  const none = () => {
    const { cluster } = space.galaxy;
    return cluster?.theme
      ? { key: NONE, name: tr`As ${cluster.name}`, about: tr`The theme of the cluster, ${themeOf(cluster.theme)?.name}.`, theme: cluster.theme }
      : { key: NONE, name: tr`No theme of its own`, about: tr`Everybody sees the theme from their own settings.` };
  };
  const themes = themeChoice({
    label: tr`Theme of this galaxy`,
    value: space.galaxy.theme ?? NONE,
    none: none(),
    undo: () => space.tryTheme(undefined),
    show: (key) => space.tryTheme(key === NONE ? space.galaxy.cluster?.theme ?? null : key.startsWith('css ') ? 'helios' : key),
    save: async (key) => {
      const look = key.startsWith('css ')
        ? await api.put(`${space.path}/styles/${key.slice(4)}`, { isOn: true })
        : await api.put(`${space.path}/theme`, { theme: key === NONE ? null : key });
      space.stylesChanged(look);
      space.tryTheme(undefined);
      const name = themeOf(key)?.name ?? look.styles.find((style) => cssKey(style) === key)?.name;
      toast(name ? tr`Everybody in this galaxy sees ${name} now.` : tr`This galaxy has no theme of its own now.`);
    },
  });

  const input = h('input', { type: 'file', accept: '.css,text/css', hidden: true, onchange: () => {
    const [file] = input.files;
    input.value = '';
    if (file) askAbout(file).catch((error) => toast(error.message));
  } });
  const addButton = h('button', { type: 'button', class: 'button', onclick: () => input.click() }, tr`Add a CSS file…`);
  const showButton = () => adding.replaceChildren(addButton, input);

  /** Every theme of Obsidian is in a file called theme.css, so that one has to be given a name. */
  async function askAbout(file) {
    const css = await file.text();
    const base = file.name.replace(/\.css$/i, '');
    const isTheme = /^theme$/i.test(base) || /\.theme-dark\b/.test(css);
    const kind = (value, label, about) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'kind', value, checked: (value === 'theme') === isTheme }), h('span', {}, label, ' ', h('span', { class: 'quiet' }, about)));
    const name = h('input', { name: 'name', value: /^theme$/i.test(base) ? '' : base, maxlength: 80, autocomplete: 'off' });
    adding.replaceChildren(form({
      action: tr`Add it`,
      busy: tr`Adding…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: () => { showButton(); addButton.focus(); } }, tr`Cancel`),
      submit: async (values) => {
        const look = await api.post(`${space.path}/styles?${new URLSearchParams({ kind: values.kind, name: values.name })}`, css, 'text/css');
        space.stylesChanged(look);
        showButton();
        heading.focus();
        toast(tr`“${values.name.trim()}” is on for everybody in this galaxy.`);
      },
    },
    field(tr`Name`, name, { hint: tr`The same name as one you have replaces it.` }),
    h('fieldset', { class: 'choice' }, h('legend', {}, tr`What it is`), kind('theme', tr`A theme.`, tr`Colours and letters for the whole galaxy, one at a time.`), kind('snippet', tr`A snippet.`, tr`A change to how notes look.`))));
    name.focus();
  }

  const change = async (asked, done) => {
    space.stylesChanged(await asked);
    toast(done);
    // The row is made again, so the button that was pressed is gone.
    heading.focus();
  };
  function draw(styles) {
    themes.update(keyOf(styles), { none: none(), extra: files(styles) });
    list.hidden = !styles.length;
    list.replaceChildren(...styles.map((style) => h('li', {},
      h('span', { class: 'session-text' }, h('strong', {}, style.name),
        h('span', { class: 'quiet' }, tr`${KINDS[style.kind]}, ${style.isOn ? tr`on` : tr`off`}. Added ${moment(style.addedAt)}${style.addedBy ? tr` by ${style.addedBy}` : ''}.`)),
      h('span', { class: 'webhook-actions' },
        // A theme is turned on above, where it is one of the themes to choose from.
        style.kind === 'snippet' && h('button', { type: 'button', class: 'button text', 'aria-label': `${style.isOn ? tr`Turn off` : tr`Turn on`} ${style.name}`,
          onclick: ({ currentTarget: button }) => {
            button.disabled = true;
            change(api.put(`${space.path}/styles/${style.id}`, { isOn: !style.isOn }), style.isOn ? tr`“${style.name}” is off.` : tr`“${style.name}” is on for everybody in this galaxy.`)
              .catch((error) => { button.disabled = false; toast(error.message); });
          } }, style.isOn ? tr`Turn off` : tr`Turn on`),
        confirmButton(tr`Remove`, tr`Remove “${style.name}”?`, () => change(api.del(`${space.path}/styles/${style.id}`), tr`“${style.name}” is removed.`))))));
  }
  showButton();
  draw([]);
  const stop = space.onLook(draw);
  space.loadStyles().catch((error) => toast(error.message));
  return { stop, card: card(
    h('p', {}, tr`A theme gives this galaxy its colours and letters, for everybody in it. Your own theme, for everything else, is in `, yours, '.'),
    themes.node,
    h('div', { class: 'styles-files' },
      h('h3', {}, tr`CSS files`),
      h('p', {}, tr`For a look that is not in the list. A theme made for Obsidian works: HELIOS takes over its colours and letters, and its rules for the text of a note. A snippet is only about the text. This page never uses these files.`),
      list,
      adding),
    ownLooks()) };
}
