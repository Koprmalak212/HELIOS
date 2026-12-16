import { api } from '../api.js';
import { h } from '../dom.js';
import { emitter } from '../emitter.js';
import { moment } from '../format.js';
import { confirmButton, field, form, toast } from '../ui.js';

/* Themes and css snippets that the owners gave a galaxy. The server goes over the css, see src/server/theme-css.js. */

const PLAIN = 'helios.plain';
/** Whether this device shows galaxies as HELIOS made them, whatever their owners chose. */
const isPlain = () => localStorage.getItem(PLAIN) === 'yes';

/** Puts the styles that are on in the page, and takes them out when you leave the galaxy or open its settings. */
export function galaxyStyles(space) {
  let styles = [];
  let isShown = false; // the frame of this galaxy is on screen
  const links = new Map(); // address → <link>
  const changed = emitter();

  function draw() {
    // Galaxy settings always look the way HELIOS does, so a theme that went wrong can be turned off there.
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
  async function load() {
    styles = (await api.get(`${space.path}/styles`)).styles;
    draw();
    return styles;
  }
  space.on('page', () => {
    isShown = true;
    draw();
  });
  space.live.on('styles', () => load().catch(() => {}));
  // Without an answer the galaxy looks the way HELIOS does.
  load().catch(() => {});
  Object.assign(space, {
    /** Calls back when other styles are on. */
    onStyles: (call) => changed.on('styles', call),
    loadStyles: load,
    hasStyles: () => links.size > 0,
    stylesChanged(found) {
      styles = found;
      draw();
    },
    plainStyles(isOn) {
      localStorage.setItem(PLAIN, isOn ? 'yes' : 'no');
      draw();
    },
    closeStyles() {
      isShown = false;
      draw();
    },
  });
}

const KINDS = { theme: 'Theme', snippet: 'Snippet' };

/** On the settings page: for owners to add, turn on and remove them, and for everybody to do without. */
export function stylesCard(space) {
  const heading = h('h2', { id: 'styles-title', tabindex: -1 }, 'Themes and snippets');
  const list = h('ul', { class: 'sessions' });
  const adding = h('div', { class: 'styles-add' });
  const card = h('section', { class: 'card', 'aria-labelledby': 'styles-title', hidden: !space.isOwner },
    heading,
    h('p', {}, 'CSS that gives this galaxy a look of its own, for everybody in it. A theme made for Obsidian works: HELIOS takes over its colours and letters, and its rules for the text of a note. A snippet is only about the text. This page never uses them.'),
    list,
    h('label', { class: 'check styles-plain' },
      h('input', { type: 'checkbox', checked: !isPlain(), onchange: (event) => space.plainStyles(!event.target.checked) }), 'Use the themes and snippets of galaxies on this device'),
    adding);

  const input = h('input', { type: 'file', accept: '.css,text/css', hidden: true, onchange: () => {
    const [file] = input.files;
    input.value = '';
    if (file) askAbout(file).catch((error) => toast(error.message));
  } });
  const addButton = h('button', { type: 'button', class: 'button', onclick: () => input.click() }, 'Add a CSS file…');
  const showButton = () => adding.replaceChildren(addButton, input);

  /** Every theme of Obsidian is in a file called theme.css, so that one has to be given a name. */
  async function askAbout(file) {
    const css = await file.text();
    const base = file.name.replace(/\.css$/i, '');
    const isTheme = /^theme$/i.test(base) || /\.theme-dark\b/.test(css);
    const kind = (value, label, about) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'kind', value, checked: (value === 'theme') === isTheme }), h('span', {}, label, ' ', h('span', { class: 'quiet' }, about)));
    const name = h('input', { name: 'name', value: /^theme$/i.test(base) ? '' : base, maxlength: 80, autocomplete: 'off' });
    adding.replaceChildren(form({
      action: 'Add it',
      busy: 'Adding…',
      extra: h('button', { type: 'button', class: 'button text', onclick: () => { showButton(); addButton.focus(); } }, 'Cancel'),
      submit: async (values) => {
        const { styles } = await api.post(`${space.path}/styles?${new URLSearchParams({ kind: values.kind, name: values.name })}`, css, 'text/css');
        draw(styles);
        showButton();
        heading.focus();
        toast(`“${values.name.trim()}” is on for everybody in this galaxy.`);
      },
    },
    field('Name', name, { hint: 'The same name as one you have replaces it.' }),
    h('fieldset', { class: 'choice' }, h('legend', {}, 'What it is'), kind('theme', 'A theme.', 'Colours and letters for the whole galaxy, one at a time.'), kind('snippet', 'A snippet.', 'A change to how notes look.'))));
    name.focus();
  }

  function draw(styles) {
    space.stylesChanged(styles);
    card.hidden = !space.isOwner && !styles.length;
    list.replaceChildren(...(styles.length ? styles.map((style) => h('li', {},
      h('span', { class: 'session-text' }, h('strong', {}, style.name),
        h('span', { class: 'quiet' }, `${KINDS[style.kind]}, ${style.isOn ? 'on' : 'off'}. Added ${moment(style.addedAt)}${style.addedBy ? ` by ${style.addedBy}` : ''}.`)),
      space.isOwner && h('span', { class: 'webhook-actions' },
        h('button', { type: 'button', class: 'button text', 'aria-label': `${style.isOn ? 'Turn off' : 'Turn on'} ${style.name}`, onclick: async (event) => {
          event.currentTarget.disabled = true;
          try {
            draw((await api.put(`${space.path}/styles/${style.id}`, { isOn: !style.isOn })).styles);
            toast(style.isOn ? `“${style.name}” is off.` : `“${style.name}” is on for everybody in this galaxy.`);
            heading.focus();
          } catch (error) {
            toast(error.message);
          }
        } }, style.isOn ? 'Turn off' : 'Turn on'),
        confirmButton('Remove', `Remove “${style.name}”?`, async () => {
          draw((await api.del(`${space.path}/styles/${style.id}`)).styles);
          toast(`“${style.name}” is removed.`);
          heading.focus();
        })))) : [h('li', { class: 'quiet' }, 'None yet.')]));
  }
  if (space.isOwner) showButton();
  space.loadStyles().then(draw).catch((error) => toast(error.message));
  return card;
}
