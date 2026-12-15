import { api } from '../api.js';
import { emitter } from '../emitter.js';

const MOST = 200;

/**
 * The texts of other stars, for a star that shows them. What was read is shown at once the next time, and read again
 * after it changed. Events: 'change' with the id of a star whose new text is there.
 */
export function starTexts(space) {
  const { on, emit } = emitter();
  const kept = new Map(); // id → { body, isOld, loading }

  function load(id) {
    const one = kept.get(id) ?? { body: null, isOld: true, loading: null };
    kept.delete(id);
    kept.set(id, one);
    if (kept.size > MOST) kept.delete(kept.keys().next().value);
    one.loading ??= (async () => {
      try {
        one.isOld = false;
        const { body } = await api.get(`${space.path}/stars/${id}/text`);
        const hadText = one.body !== null && one.body !== body;
        one.body = body;
        if (hadText) emit('change', id);
      } catch (error) {
        one.isOld = true;
        throw error;
      } finally {
        one.loading = null;
        // It changed again in the meantime.
        if (one.isOld && one.body !== null && kept.has(id)) setTimeout(() => load(id).catch(() => {}), 1000);
      }
      return one.body;
    })();
    return one.loading;
  }

  space.live.on('text', ({ star }) => {
    const one = kept.get(star);
    if (!one) return;
    one.isOld = true;
    if (one.body !== null && !one.loading) load(star).catch(() => {});
  });
  // Without a connection nobody says what changed.
  let wasOnline = true;
  space.live.on('state', () => {
    if (space.live.isOnline && !wasOnline) for (const one of kept.values()) one.isOld = true;
    wasOnline = space.live.isOnline;
  });

  return {
    on,
    /** The text when it is here, or null. An old one is read again meanwhile. */
    get(id) {
      const one = kept.get(id);
      if (one?.body === null || !one) return null;
      if (one.isOld && !one.loading) load(id).catch(() => {});
      return one.body;
    },
    load,
  };
}
