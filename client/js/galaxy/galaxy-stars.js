import { api } from '../api.js';

/* The stars of the galaxy with their tags and properties, for what a note draws from them: charts and tables. One answer
   of the server does for everything on the page, and it is asked again when somebody writes. */

const PATIENCE = 4000;
const shared = new WeakMap(); // galaxy → { stars, asked, drawn, timer }

function starsOf(space) {
  if (!shared.has(space)) {
    const all = { stars: null, asked: null, drawn: new Set(), timer: null };
    shared.set(space, all);
    // Somebody wrote in a star, or stars were added or moved: what is drawn follows, though not at every letter.
    const later = () => {
      for (const one of all.drawn) if (!one.node.isConnected) all.drawn.delete(one);
      if (!all.drawn.size) all.stars = null;
      else all.timer ??= setTimeout(refresh, PATIENCE);
    };
    const refresh = async () => {
      all.timer = null;
      try {
        all.stars = (await api.get(`${space.path}/properties`)).stars;
        for (const one of all.drawn) one.draw(all.stars);
      } catch { /* It stays as it was. The next change asks again. */ }
    };
    space.live.on('text', later);
    space.on('tree', later);
  }
  return shared.get(space);
}

/**
 * Calls draw(stars) now when they are here, and again after a change, for as long as `node` is on the page. Otherwise
 * gives a promise for when it was called, and calls waiting() before that. failed(error) is for when they cannot be read.
 */
export function drawFromStars(space, node, { draw, waiting, failed }) {
  const all = starsOf(space);
  all.drawn.add({ node, draw });
  if (all.stars) {
    draw(all.stars);
    return null;
  }
  waiting();
  all.asked ??= api.get(`${space.path}/properties`).then(({ stars }) => { all.stars = stars; }).finally(() => { all.asked = null; });
  return all.asked.then(() => draw(all.stars), failed);
}
