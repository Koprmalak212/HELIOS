// Follow mode: you go where somebody else goes, from star to star, until you go somewhere yourself. Only the rules
// here, without the page, so that the tests can run them.

/** How long somebody may be gone, as when they reload the page, before following stops. */
export const GONE_FOR = 10_000;

/**
 * others(): the others in the galaxy, one entry per person ({ id, userId, name, star }).
 * go(star): opens a star. stopped(why, person): following ended, because you went somewhere 'yourself', they 'left'
 * or you 'asked'.
 */
export function follower({ others, go, stopped, wait = setTimeout, clear = clearTimeout }) {
  let person = null; // the one you follow, as last seen
  let pending = new Set(); // stars that are on their way because of following
  let here = null; // the star you are in
  let place = null; // the page you are on
  let goneTimer = null;

  const find = (userId) => others().find((one) => one.userId === userId) ?? null;
  function end(why) {
    const was = person;
    person = null;
    pending = new Set();
    clear(goneTimer);
    goneTimer = null;
    stopped(why, was);
  }
  function catchUp() {
    const star = person.star;
    if (star === null || star === here || pending.has(star)) return;
    pending.add(star);
    go(star);
  }

  return {
    get userId() { return person?.userId ?? null; },
    get person() { return person; },

    /** Starts following. `current` is the star you are in, `page` the page. Returns false when that person is not here. */
    start(userId, current, page = current) {
      const found = find(userId);
      if (!found) return false;
      if (person) end('asked');
      person = found;
      here = current;
      place = page;
      catchUp();
      return true;
    },

    stop() {
      if (person) end('asked');
    },

    /** The others changed: where they are, or who is here. */
    peopleChanged() {
      if (!person) return;
      const found = find(person.userId);
      if (!found) {
        goneTimer ??= wait(() => {
          goneTimer = null;
          if (person && !find(person.userId)) end('left');
        }, GONE_FOR);
        return;
      }
      clear(goneTimer);
      goneTimer = null;
      person = found;
      catchUp();
    },

    /** A page was shown: the star it is about or null, and its address. Another page that following did not ask for ends it. */
    pageShown(star, page = star) {
      const isSame = page === place;
      here = star;
      place = page;
      if (!person || isSame) return;
      if (pending.has(star)) {
        pending.delete(star);
        return;
      }
      if (star !== person.star || star === null) end('yourself');
    },
  };
}
