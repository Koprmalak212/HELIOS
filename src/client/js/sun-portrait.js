import { h } from './dom.js';
import { plainDate } from './format.js';
import { rememberedPlace } from './places.js';
import { pauseButton } from './motion.js';
import { EDGE, liveSun, sunPhoto } from './sun-show.js';
import { tr } from '../../shared/i18n.js';

/** Today's sun, moving, in front of the stars that dome() draws. For the sign-in page and the list of galaxies. */
export async function sunPortrait() {
  const { taken, src } = await sunPhoto();
  const disc = h('div', { class: 'disc' }, h('img', {
    src,
    alt: tr`The Sun in extreme ultraviolet light, with bright loops over its active regions`,
    width: 1400,
    height: 1400,
    'data-sun': EDGE,
  }));
  liveSun(disc, src);
  return h('figure', { class: 'portrait' }, disc,
    h('figcaption', {}, tr`The Sun${taken ? tr` on ${plainDate(taken.slice(0, 10))}` : ''}, in front of the stars over ${rememberedPlace().name}. Sun image: NASA/SDO and the AIA, EVE, and HMI science teams.`, pauseButton()));
}
