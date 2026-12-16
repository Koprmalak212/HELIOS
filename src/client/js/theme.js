import { DEFAULT_THEME, THEMES } from '../../shared/themes.js';
import { h } from './dom.js';
import { emitter } from './emitter.js';

/* Which of the themes of HELIOS is on the page. A galaxy or a cluster that has one goes before the theme of whoever looks,
   unless they asked for their own everywhere. The colours are in css/themes.css. */

const PLAIN = 'helios.plain';
const LAST = 'helios.theme';
/** Whether this device leaves out what the owners of galaxies and clusters chose. */
export const isPlain = () => localStorage.getItem(PLAIN) === 'yes';

const changed = emitter();
const loaded = new Set();
let mine = null; // of the account
let place = null; // of the cluster or the galaxy on screen
let shown = null;
let colors = null;

/** Fetches the letters of a theme, the first time that it is shown. */
export function loadFonts(key) {
  const fonts = THEMES.find((theme) => theme.key === key)?.fonts;
  if (!fonts || loaded.has(key)) return;
  loaded.add(key);
  document.head.append(h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${fonts}&display=swap` }));
}

function draw() {
  const key = (!isPlain() && place) || mine || DEFAULT_THEME;
  if (key === shown) return;
  shown = key;
  colors = null;
  document.documentElement.dataset.theme = key;
  localStorage.setItem(LAST, key);
  loadFonts(key);
  changed.emit('theme');
}

// Until HELIOS knows who is signed in: what was on the last page, so that its colours do not jump.
const last = localStorage.getItem(LAST);
if (THEMES.some(({ key }) => key === last)) document.documentElement.dataset.theme = last;

/** The theme of who is signed in, or null for nobody. */
export function setMine(key) {
  mine = key ?? null;
  draw();
}
/** The theme of the cluster or the galaxy that a page is about, or null. */
export function setPlace(key) {
  place = key ?? null;
  draw();
}
/** Whether galaxies and clusters may show their own look on this device. */
export function setPlain(isOn) {
  localStorage.setItem(PLAIN, isOn ? 'yes' : 'no');
  draw();
  changed.emit('plain');
}
export const onTheme = (call) => changed.on('theme', call);
export const onPlain = (call) => changed.on('plain', call);

const NAMES = ['space', 'planet', 'card', 'raised', 'ink', 'ink-2', 'ink-3', 'gold', 'gold-light', 'limb', 'limb-night', 'limb-edge', 'sky-ink', 'sky-ink-2', 'sky-ink-3', 'sky-haze'];
/**
 * The colours of the theme on the page, as #rrggbb, for a canvas. Those of HELIOS's own themes only: what an owner's css
 * file says is about the page, and not about the sky.
 */
export function themeColors() {
  if (colors) return colors;
  const style = getComputedStyle(document.documentElement);
  // A canvas gives a colour back in full, also when the build made it shorter.
  const c = document.createElement('canvas').getContext('2d');
  colors = Object.fromEntries(NAMES.map((name) => {
    c.fillStyle = style.getPropertyValue(`--${name}`).trim();
    return [name, c.fillStyle];
  }));
  // Three numbers, for rgb(… / how much).
  colors['sky-light'] = style.getPropertyValue('--sky-light').trim();
  return colors;
}
