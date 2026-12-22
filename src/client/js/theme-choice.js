import { THEMES } from '../../shared/themes.js';
import { h } from './dom.js';
import { isPlain, loadFonts, onPlain, setPlain } from './theme.js';
import { toast, uniqueId } from './ui.js';
import { tr } from '../../shared/i18n.js';

/** Somebody who goes through the list with the arrow keys saves only the one where they stop. */
const REST = 500;

/** A small picture of a theme: its sky, its planet and its letters, in its own colours. */
const sample = (key) => h('span', { class: 'theme-sample', 'data-theme': key, 'aria-hidden': 'true' }, h('i'), h('span', {}, tr`Aa`));

/**
 * The themes to choose from. `none` and `extra` are other choices, as { key, name, about }: before the themes and after
 * them. With `theme`, `none` has the sample of that one. `show` is called at once, so you see what you choose, and `save`
 * when you stop choosing. `undo` goes back to what is saved.
 */
export function themeChoice({ label, value, none, extra = [], show, save, undo }) {
  const name = uniqueId('theme');
  let saved = value;
  let chosen = value;
  let timer = null;
  let offered = { none, extra };
  const node = h('fieldset', { class: 'themes' }, h('legend', { class: 'unseen' }, label));

  function mark() {
    for (const input of node.querySelectorAll('input')) input.checked = input.value === chosen;
  }
  async function keep() {
    timer = null;
    const key = chosen;
    if (key === saved) return undo();
    try {
      await save(key);
      saved = key;
    } catch (error) {
      toast(error.message);
      if (chosen !== key) return;
      chosen = saved;
      mark();
      undo();
    }
  }
  function choose(key) {
    chosen = key;
    show(key);
    clearTimeout(timer);
    timer = setTimeout(keep, REST);
  }
  const option = ({ key, name: title, about }, picture) => h('label', { class: 'theme' },
    h('input', { type: 'radio', name, value: key, checked: key === chosen, onchange: () => choose(key) }),
    picture,
    h('span', { class: 'theme-text' }, h('strong', {}, title), h('span', { class: 'quiet' }, about)));

  function draw() {
    node.replaceChildren(node.firstChild,
      ...(offered.none ? [option(offered.none, offered.none.theme ? sample(offered.none.theme) : h('span', { class: 'theme-sample none', 'aria-hidden': 'true' }))] : []),
      ...THEMES.map((theme) => option(theme, sample(theme.key))),
      ...offered.extra.map((one) => option(one, h('span', { class: 'theme-sample none', 'aria-hidden': 'true' }, h('span', {}, 'css')))));
  }
  draw();
  // The names in the samples are in the letters of each theme.
  for (const { key } of THEMES) loadFonts(key);
  return {
    node,
    /** Another choice was made somewhere else, or there is something else to choose from. Not while somebody is choosing. */
    update(key, now) {
      if (timer !== null) return;
      [saved, chosen] = [key, key];
      if (JSON.stringify(now) === JSON.stringify(offered)) return mark();
      offered = now;
      draw();
    },
  };
}

/** For whoever wants their own theme everywhere, whatever owners chose. It is about this browser only. */
export function ownLooks() {
  const input = h('input', { type: 'checkbox', checked: !isPlain(), onchange: () => setPlain(!input.checked) });
  const off = onPlain(() => {
    if (input.isConnected) input.checked = !isPlain();
    else off();
  });
  return h('label', { class: 'check styles-plain' }, input, tr`Use the themes and snippets of galaxies and clusters on this device`);
}
