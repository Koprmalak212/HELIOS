// Follow mode: you go where somebody else goes, from star to star, until you go somewhere yourself. Only the rules
// here, without the page, so that the tests can run them.

/** How long somebody may be gone, as when they reload the page, before following stops. */
export const GONE_FOR = 10_000;

/**
 * others(): the others in the galaxy, one entry per person ({ id, userId, name, star }).
 * go(star): opens a star, and returns false when this browser does not know it yet. stopped(why, person): following
 * ended, because you went somewhere 'yourself', they 'left' or you 'asked'. isBusy(): you are typing something that
 * is not saved, so you are not moved; held(star, person) says so, once for each star.
 */
export function follower({ others, go, stopped, isBusy = () => false, held = () => {}, wait = setTimeout, clear = clearTimeout }) {
  let person = null; // the one you follow, as last seen
  let pending = new Set(); // stars that are on their way because of following
  let here = null; // the star you are in
  let place = null; // the page you are on
  let goneTimer = null;
  let heldAt = null; // the star you were not moved to, because you were typing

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
    if (isBusy()) {
      if (heldAt !== star) held(star, person);
      heldAt = star;
      return;
    }
    heldAt = null;
    // A star that is not known yet is tried again with retry(), when the tree has arrived.
    if (go(star)) pending.add(star);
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

    /** Tries again to go where they are: after the tree changed, or when you stopped typing. */
    retry() {
      if (person) catchUp();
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
        // Pages asked for before this one were left behind on the way.
        pending = new Set();
        return;
      }
      if (star !== person.star || star === null) end('yourself');
    },
  };
}
