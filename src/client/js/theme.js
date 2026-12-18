import { DEFAULT_THEME, isLightTheme, THEMES } from '../../shared/themes.js';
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
const colorsOf = new Map(); // a theme → its colours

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
  document.documentElement.dataset.theme = key;
  localStorage.setItem(LAST, key);
  loadFonts(key);
  changed.emit('theme');
  // The bar of the browser on a phone, and of HELIOS installed as an app.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColors().space);
}

/**
 * Whether the theme on the page is light, so that no stars can be seen in its sky. What shows the night sky anyway, such
 * as the Star Map, has the class "night" and keeps the colours of HELIOS: see the top of app.css.
 */
export const isDaylight = () => isLightTheme(document.documentElement.dataset.theme);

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

// On paper, and in a PDF, a page is ink on white whatever the theme: Daylight, until the printing is done.
const PRINTED = 'daylight';
let beforePrinting = null;
/** Turns the colours for printing on or off. Printing from the menu of the browser does it as well. */
export function printing(isOn) {
  if (isOn === (beforePrinting !== null)) return;
  const root = document.documentElement;
  if (isOn) {
    beforePrinting = root.dataset.theme ?? DEFAULT_THEME;
    root.dataset.theme = PRINTED;
  } else {
    root.dataset.theme = beforePrinting;
    beforePrinting = null;
  }
  changed.emit('theme');
}
addEventListener('beforeprint', () => printing(true));
addEventListener('afterprint', () => printing(false));
export const onPlain = (call) => changed.on('plain', call);

const NAMES = ['space', 'planet', 'card', 'raised', 'ink', 'ink-2', 'ink-3', 'gold', 'gold-light', 'limb', 'limb-night', 'limb-edge', 'sky-ink', 'sky-ink-2', 'sky-ink-3', 'sky-haze'];
/**
 * The colours of the theme on the page, or of the one that a node is in, as #rrggbb, for a canvas. Those of HELIOS's own
 * themes only: what an owner's css file says is about the page, and not about the sky.
 */
export function themeColors(node = document.documentElement) {
  const key = (isDaylight() && node.closest('.night') && DEFAULT_THEME)
    || (node.closest('[data-theme]')?.dataset.theme ?? document.documentElement.dataset.theme ?? DEFAULT_THEME);
  if (colorsOf.has(key)) return colorsOf.get(key);
  // Measured on a node of its own, which is on the page also when the one asked about is not there yet.
  const probe = h('i', { 'data-theme': key, hidden: true });
  document.body.append(probe);
  const style = getComputedStyle(probe);
  // A canvas gives a colour back in full, also when the build made it shorter.
  const c = document.createElement('canvas').getContext('2d');
  const colors = Object.fromEntries(NAMES.map((name) => {
    c.fillStyle = style.getPropertyValue(`--${name}`).trim();
    return [name, c.fillStyle];
  }));
  // Three numbers, for rgb(… / how much).
  colors['sky-light'] = style.getPropertyValue('--sky-light').trim();
  // Before the css is there, nothing is kept.
  if (style.getPropertyValue('--space').trim()) colorsOf.set(key, colors);
  probe.remove();
  return colors;
}
