import { h } from './dom.js';
import { tr } from '../../shared/i18n.js';

// Whether the sun, the sky, the maps and moving profile pictures may move.

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const PAUSED = 'helios.paused';
let paused = false;
try {
  paused = localStorage.getItem(PAUSED) === 'yes';
} catch {
  // Storage can be turned off. Pausing then lasts until the next reload.
}

/** Whether nothing may move: the reader paused it, or their system asks for less motion. */
export const isStill = () => paused || REDUCED.matches;

const listeners = new Set();
/** For what does not draw itself again all the time, and so would not notice. */
export const onStill = (listener) => listeners.add(listener);
const changed = () => listeners.forEach((listener) => listener());
REDUCED.addEventListener('change', changed);

/** Stops and starts everything that moves. With reduced motion there is nothing to stop. */
export function pauseButton() {
  const label = () => (paused ? tr`Play animation` : tr`Pause animation`);
  const button = h('button', { type: 'button', class: 'button text', hidden: REDUCED.matches, onclick: () => {
    paused = !paused;
    button.textContent = label();
    try {
      localStorage.setItem(PAUSED, paused ? 'yes' : 'no');
    } catch {
      // See above.
    }
    changed();
  } }, label());
  return button;
}
