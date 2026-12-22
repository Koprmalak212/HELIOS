// Galaxies that are kept on this device, so that they open and can be written in without a connection. Only loaded for
// somebody who asked for that on the settings page of a galaxy: see mark.js.
import * as Y from 'yjs';
import { answerThrough, ApiError, request } from '../api.js';
import { emitter } from '../emitter.js';
import { aboutNewStar, aheadOf, answerHere, keptAnswer, starHere, textIn, withNewStars, WORTH_KEEPING } from './answers.js';
import { isLocal, mark, newLocalId, setMark } from './mark.js';
import { allOf, forgetAll, got, read, write } from './store.js';
import { tr } from '../../../shared/i18n.js';

/** How long the server may take to answer before this device answers, as long as there is no live connection. */
const PATIENCE = 4000;
/** After a request that did not arrive, the next ones are not tried for this long. */
const REST = 4000;
const LOOK_AGAIN = 15_000;
const AT_ONCE = 500;
/** When no star changed, the lists of a galaxy are fetched again after this long: a title or a sector can have changed. */
const LISTS_FOR = 10 * 60_000;
const PULL_AFTER = 5000;
/** Answers that say this text will never be taken, however often it is sent. */
const REFUSED = { 400: 'other', 403: 'role', 404: 'gone', 409: 'other', 413: 'full', 415: 'other' };

/** One tab at a time. */
const alone = (name, work) => (globalThis.navigator?.locks ? navigator.locks.request(`helios-${name}`, work) : work());
const bytesOf = (base64) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
const unsentIn = (stars) => stars.filter((star) => !star.stuck);

export function openDevice() {
  const { on, emit } = emitter();
  const channel = new BroadcastChannel('helios-device');
  channel.onmessage = ({ data: { type, detail } }) => emit(type, detail);
  /** To this tab and to the others. */
  const tell = (type, detail) => {
    emit(type, detail);
    channel.postMessage({ type, detail });
  };

  let user = mark().user;
  let name = null;
  // Whether this tab has a live connection. Then the server is there, however long it takes to answer.
  let isConnected = false;
  let failedAt = -Infinity;
  let watching = null;

  const keeps = (galaxy) => {
    const marked = mark();
    return user !== null && marked.user === user && marked.galaxies.includes(galaxy);
  };
  const key = (galaxy, star) => [user, galaxy, star];

  /** Writes down who has text here that was not sent yet, so that it is looked for after they sign in again. */
  async function markUnsent() {
    const keys = await read(({ stars }) => got(stars.index('ahead').getAllKeys()));
    setMark({ unsent: [...new Set(keys.map(([owner]) => owner))] });
    if (mark().user === null && !mark().unsent.length) await forgetAll();
  }

  /* Answering for the server */

  async function remember(galaxy, path, data) {
    if (user === null || mark().user !== user) return;
    await write(async ({ answers, galaxies }) => {
      if (!galaxy || await got(galaxies.get([user, galaxy]))) await got(answers.put({ user, galaxy, path, data }));
    }).catch(() => {});
  }

  /** Asks the server whether it is there again, for pages without a live connection. */
  async function look() {
    try {
      const { user: found } = await request('GET', '/me');
      if (!watching) return;
      stopWatching();
      failedAt = -Infinity;
      await arrived(found);
      emit('back', found);
    } catch {
      // Not yet.
    }
  }
  function watch() {
    if (watching) return;
    watching = setInterval(look, LOOK_AGAIN);
    addEventListener('online', look);
  }
  function stopWatching() {
    clearInterval(watching);
    removeEventListener('online', look);
    watching = null;
  }

  /** The answer of the server, or of this device when the server cannot be reached: { data, isHere }. */
  async function either(send, here, mayOvertake) {
    const fromHere = async () => {
      const data = await here();
      if (data === undefined) return null;
      if (!isConnected) watch();
      return { data, isHere: true };
    };
    if (!isConnected && performance.now() - failedAt < REST) {
      const found = await fromHere();
      if (found) return found;
    }
    const asked = send().then((data) => {
      failedAt = -Infinity;
      return { data, isHere: false };
    }, async (error) => {
      if (error.status !== 0) throw error;
      failedAt = performance.now();
      const found = await fromHere();
      if (found) return found;
      throw error;
    });
    if (isConnected || !mayOvertake) return asked;
    let timer;
    const late = new Promise((done) => { timer = setTimeout(() => done(fromHere().then((found) => found ?? asked)), PATIENCE); });
    try {
      return await Promise.race([asked, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function general(path, send) {
    const owner = mark().user;
    const here = async () => {
      if (owner === null) return undefined;
      const kept = await keptAnswer(owner, 0, path);
      if (path === '/clusters') return { clusters: [], isHere: true };
      if (path === '/galaxies') return kept && { galaxies: kept.galaxies.filter((galaxy) => keeps(galaxy.id)), isHere: true };
      if (kept) await arrived(kept.user, true);
      return kept;
    };
    const { data, isHere } = await either(send, here, true);
    if (isHere) return data;
    if (path === '/me') await arrived(data.user);
    else if (path === '/galaxies' && user !== null) {
      remember(0, path, data);
      for (const galaxy of mark().galaxies) if (keeps(galaxy) && !data.galaxies.some((one) => one.id === galaxy)) await lost(galaxy);
    }
    return data;
  }

  answerThrough(async ({ method, path, body }, send) => {
    const [address, search = ''] = path.split('?');
    const inGalaxy = /^\/galaxies\/(\d+)(\/.*)?$/.exec(address);
    if (!inGalaxy) return method === 'GET' && ['/me', '/galaxies', '/clusters'].includes(path) ? general(path, send) : send();
    const galaxy = Number(inGalaxy[1]);
    const rest = inGalaxy[2] ?? '';
    const local = /^\/(stars|pins)\/(\d+)(.*)$/.exec(rest);
    if (local && isLocal(Number(local[2]))) {
      const star = await settledStar(galaxy, Number(local[2]));
      if (star?.moved) return send(`/galaxies/${galaxy}/${local[1]}/${star.moved}${local[3]}${search && `?${search}`}`);
      if (local[1] === 'pins') throw new ApiError(0, tr`This star has not reached HELIOS yet. Pinning it needs a connection.`);
      return aboutNewStar(method, user, galaxy, star, local[3], body);
    }
    if (!keeps(galaxy)) return send();
    let sent = body;
    if (isLocal(body?.from)) sent = { ...body, from: (await settledStar(galaxy, body.from))?.moved ?? null };
    const isAnswered = method === 'GET' || (method === 'POST' && ['/stars', '/follow', '/today'].includes(rest));
    if (!isAnswered) return send(path, sent);
    const { data, isHere } = await either(() => send(path, sent), () => answerHere(method, user, galaxy, rest, new URLSearchParams(search), body), method === 'GET');
    if (method !== 'GET') return data;
    if (isHere) return rest ? data : { ...data, isHere };
    const full = rest + (search && `?${search}`);
    if (WORTH_KEEPING.test(full)) remember(galaxy, full, data);
    return rest ? data : withNewStars(user, galaxy, data);
  });

  /** A star that was lit here. With a connection it gets its place on the server first. */
  async function settledStar(galaxy, id) {
    const star = await starHere(user, galaxy, id);
    if (!star?.key || !isConnected) return star;
    await push(galaxy).catch(() => {});
    return starHere(user, galaxy, id);
  }

  /* Sending what was written here */

  /**
   * Text that HELIOS will not take: the star is gone or full, or you may only read by now. It is put apart, to be
   * downloaded, and the star itself goes on with what the server has.
   */
  async function setAside(galaxy, id, reason) {
    const had = await starHere(user, galaxy, id);
    if (!had?.ahead || had.stuck) return false;
    const tree = await keptAnswer(user, galaxy, '');
    const star = await write(async ({ stars, galaxies }) => {
      const now = await got(stars.get(key(galaxy, id)));
      if (!now?.ahead || now.stuck) return null;
      const title = now.title ?? now.called ?? tree?.stars.find((one) => one.id === id)?.title ?? 'Untitled';
      await got(stars.delete(key(galaxy, id)));
      await got(stars.put({ user, galaxy, id: newLocalId(), state: now.state, ahead: user, stuck: reason, title, galaxyName: tree?.galaxy.name ?? '', at: new Date().toISOString() }));
      const held = await got(galaxies.get([user, galaxy]));
      if (held?.versions[id]) {
        delete held.versions[id];
        await got(galaxies.put(held));
      }
      return { galaxy, star: id, title, reason };
    });
    if (!star) return false;
    await markUnsent();
    tell('aside', star);
    return true;
  }

  /** The fields of a star as the server gave it. */
  const recordOf = (galaxy, { id, createdAt, updatedAt, updatedBy, state }) => ({ user, galaxy, id, createdAt, updatedAt, updatedBy, state: bytesOf(state), rev: crypto.randomUUID() });

  /** Gives a star that was lit here its place on the server. Returns its id there. */
  async function settle(galaxy, star) {
    const { id } = await request('POST', `/galaxies/${galaxy}/copies/new`, { key: star.key, title: star.title, sectorId: star.sectorId });
    const now = await write(async ({ stars }) => {
      const found = await got(stars.get(key(galaxy, star.id)));
      if (!found) return null;
      const { key: _, title, sectorId, createdAt, ...rest } = found;
      await got(stars.put({ ...rest, id, called: title }));
      await got(stars.put({ user, galaxy, id: star.id, moved: id }));
      return found;
    });
    if (!now) {
      // It was deleted here while it was being made there.
      await request('DELETE', `/galaxies/${galaxy}/stars/${id}`).catch(() => {});
      return null;
    }
    if (now.title !== star.title || now.sectorId !== star.sectorId) await request('PUT', `/galaxies/${galaxy}/stars/${id}`, { title: now.title, sectorId: now.sectorId }).catch(() => {});
    tell('moved', { galaxy, from: star.id, to: id });
    return id;
  }

  async function pushStar(galaxy, id) {
    let star = await starHere(user, galaxy, id);
    if (!star?.ahead || star.stuck) return;
    if (star.key) {
      const made = await settle(galaxy, star);
      if (made === null) return;
      id = made;
      star = await starHere(user, galaxy, id);
    }
    // Somebody can be typing in it, in this tab or another. Then it is sent once more.
    for (let n = 0; n < 5 && star?.ahead; n += 1) {
      const sent = star;
      const made = sent.createdAt ? `?made=${encodeURIComponent(sent.createdAt)}` : '';
      const { star: answer } = await request('POST', `/galaxies/${galaxy}/copies/${id}${made}`, sent.state, 'application/octet-stream');
      star = await write(async ({ stars, galaxies }) => {
        const now = await got(stars.get(key(galaxy, id)));
        if (!now) return null;
        const held = await got(galaxies.get([user, galaxy]));
        const fresh = recordOf(galaxy, answer);
        const isSent = now.rev === sent.rev;
        const next = isSent ? fresh : { ...fresh, state: Y.mergeUpdates([now.state, fresh.state]), ahead: user, called: now.called };
        if (isSent && !held) await got(stars.delete(key(galaxy, id)));
        else await got(stars.put(next));
        if (held) {
          held.versions[id] = answer.updatedAt;
          await got(galaxies.put(held));
        }
        return next;
      });
    }
  }

  /** Sends everything that was written here in a galaxy without a connection. */
  const push = (galaxy) => alone(`push-${galaxy}`, async () => {
    if (user === null) return;
    const waiting = unsentIn(await aheadOf(user, galaxy)).map((star) => star.id);
    let wrong = null;
    for (const id of waiting) {
      try {
        await pushStar(galaxy, id);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (REFUSED[error.status]) await setAside(galaxy, id, REFUSED[error.status]);
        // One star that goes wrong on the server does not keep the others here.
        else if (error.status >= 500) wrong = error;
        else throw error;
      }
    }
    if (waiting.length) await markUnsent();
    if (wrong) throw wrong;
  });

  /* Keeping up with the server */

  /** Puts the documents of these stars here. Returns false when the galaxy is no longer kept. */
  async function fetchStars(galaxy, ids, onProgress = () => {}) {
    const total = ids.length;
    let queue = ids;
    while (queue.length) {
      if (!keeps(galaxy)) return false;
      const asked = queue.slice(0, AT_ONCE);
      const before = await read(({ stars }) => Promise.all(asked.map((id) => got(stars.get(key(galaxy, id))).then((star) => star?.rev))));
      const { stars: fresh, left } = await request('POST', `/galaxies/${galaxy}/copies`, { ids: asked });
      if (!keeps(galaxy)) return false;
      const revs = new Map(asked.map((id, i) => [id, before[i]]));
      const isKept = await write(async ({ stars, galaxies }) => {
        const held = await got(galaxies.get([user, galaxy]));
        if (!held) return false;
        for (const one of fresh) {
          const now = await got(stars.get(key(galaxy, one.id)));
          const next = recordOf(galaxy, one);
          if (now && (now.ahead || now.rev !== revs.get(one.id))) {
            // Text that was not sent yet, or that another tab kept a moment ago. Never in another star with this id.
            if (now.createdAt && now.createdAt !== one.createdAt && now.ahead) continue;
            if (!now.createdAt || now.createdAt === one.createdAt) Object.assign(next, { state: Y.mergeUpdates([now.state, next.state]) }, now.ahead && { ahead: now.ahead, called: now.called });
          }
          await got(stars.put(next));
          held.versions[one.id] = one.updatedAt;
        }
        await got(galaxies.put(held));
        return true;
      });
      if (!isKept) return false;
      queue = [...left, ...queue.slice(AT_ONCE)];
      onProgress(total - queue.length, total);
    }
    return true;
  }

  /** Returns whether the lists of the galaxy have to be fetched too. */
  async function pull(galaxy, onProgress) {
    let list;
    try {
      list = await request('GET', `/galaxies/${galaxy}/copies`);
    } catch (error) {
      if (error.status === 404) await lost(galaxy);
      throw error;
    }
    if (!keeps(galaxy)) return false;
    const held = await read(({ galaxies }) => got(galaxies.get([user, galaxy])));
    if (!held) return false;
    const there = new Set(list.stars.map(([id]) => id));
    const gone = Object.keys(held.versions).map(Number).filter((id) => !there.has(id));
    if (gone.length) {
      await write(async ({ stars, galaxies }) => {
        const now = await got(galaxies.get([user, galaxy]));
        if (!now) return;
        for (const id of gone) {
          if (!(await got(stars.get(key(galaxy, id))))?.ahead) await got(stars.delete(key(galaxy, id)));
          delete now.versions[id];
        }
        await got(galaxies.put(now));
      });
    }
    const changed = list.stars.filter(([id, at]) => held.versions[id] !== at).map(([id]) => id);
    if (!await fetchStars(galaxy, changed, onProgress)) return false;
    await write(async ({ galaxies }) => {
      const now = await got(galaxies.get([user, galaxy]));
      if (now) await got(galaxies.put({ ...now, bytes: list.bytes, syncedAt: new Date().toISOString() }));
    });
    return gone.length > 0 || changed.length > 0 || !(Date.now() - held.listedAt < LISTS_FOR);
  }

  /** The lists of the galaxy, for its pages: the tree, the map, the tags and so on. */
  async function fetchAnswers(galaxy) {
    const month = new Date().toLocaleDateString('en-CA').slice(0, 7);
    for (const rest of ['', '/pins', '/map', '/tags', '/properties', '/templates', '/tasks', '/constellations', '/map-views', '/property-views', `/daily?month=${month}`]) {
      await remember(galaxy, rest, await request('GET', `/galaxies/${galaxy}${rest}`));
    }
    await remember(0, '/galaxies', await request('GET', '/galaxies'));
    await write(async ({ galaxies }) => {
      const now = await got(galaxies.get([user, galaxy]));
      if (now) await got(galaxies.put({ ...now, listedAt: Date.now() }));
    });
  }

  /** Sends what was written here, then gets what changed there. Once at a time: who asks meanwhile gets the same. */
  const syncing = new Map();
  function sync(galaxy, onProgress) {
    if (!keeps(galaxy)) return push(galaxy);
    if (!syncing.has(galaxy)) {
      syncing.set(galaxy, (async () => {
        try {
          await push(galaxy);
          const isNew = await alone(`pull-${galaxy}`, () => pull(galaxy, onProgress));
          if (isNew && keeps(galaxy)) await fetchAnswers(galaxy);
          tell('synced', { galaxy });
        } finally {
          syncing.delete(galaxy);
        }
      })());
    }
    return syncing.get(galaxy);
  }

  /** Somebody changed these stars. Their texts are fetched together, a moment later. */
  const changedIn = new Map();
  let pulling = null;
  function changed(galaxy, star) {
    if (!keeps(galaxy)) return;
    if (!changedIn.has(galaxy)) changedIn.set(galaxy, new Set());
    changedIn.get(galaxy).add(star);
    pulling ??= setTimeout(async () => {
      pulling = null;
      const work = [...changedIn];
      changedIn.clear();
      for (const [id, stars] of work) await alone(`pull-${id}`, () => fetchStars(id, [...stars].filter((one) => !isLocal(one)))).catch(() => {});
    }, PULL_AFTER);
  }

  /** Sends what is left of every galaxy, also of those that are not kept here any more. */
  async function deliver() {
    if (user === null) return;
    const galaxies = new Set(unsentIn(await aheadOf(user)).map((star) => star.galaxy));
    for (const galaxy of galaxies) await push(galaxy);
  }

  /* Coming, going and letting go */

  /** Removes everything of one person, or of one galaxy. What was never sent stays when `keepUnsent` says so. */
  async function wipe(first, keepUnsent) {
    const range = allOf(...first);
    await write(async ({ answers, galaxies, stars }) => {
      const kept = (await got(stars.index('ahead').getAll(first[0]))).filter((star) => (first.length === 1 || star.galaxy === first[1]) && keepUnsent(star));
      await Promise.all([got(answers.delete(range)), got(galaxies.delete(range)), got(stars.delete(range))]);
      for (const star of kept) await got(stars.put(star));
    });
  }

  /**
   * Who uses HELIOS in this browser now, or null. Somebody else, or nobody: then what was kept goes, except for text
   * that never reached the server. That waits until the same person signs in again.
   */
  async function arrived(found, isHere = false) {
    const { user: owner } = mark();
    if (owner !== null && owner !== found?.id) {
      setMark({ user: null, galaxies: [] });
      await wipe([owner], () => true);
      await markUnsent();
      tell('changed');
    }
    user = found?.id ?? null;
    name = found?.displayName ?? null;
    if (!isHere && user !== null && mark().user === user) remember(0, '/me', { user: found });
  }

  /** You are not in this galaxy any more, or it was deleted. */
  async function lost(galaxy) {
    for (const star of unsentIn(await aheadOf(user, galaxy))) await setAside(galaxy, star.id, 'galaxy');
    await letGo(galaxy);
  }
  async function letGo(galaxy) {
    const galaxies = mark().galaxies.filter((one) => one !== galaxy);
    setMark({ galaxies, user: galaxies.length ? user : null });
    if (galaxies.length) await wipe([user, galaxy], (star) => star.stuck);
    else await wipe([user], (star) => star.stuck || star.galaxy !== galaxy);
    await markUnsent();
    tell('changed');
  }

  return {
    on,
    keeps,
    sync,
    push,
    changed,
    deliver,
    arrived,
    /** Says whether this tab has a live connection. */
    connected(is) {
      isConnected = is;
      if (!is) return;
      failedAt = -Infinity;
      stopWatching();
    },
    get isConnected() { return isConnected; },

    /** Keeps a galaxy from now on, and gets all of it. `me` is the user as /me gives it. */
    async switchOn(galaxy, me, onProgress) {
      await arrived(me);
      await write(({ galaxies }) => got(galaxies.put({ user, galaxy, versions: {}, bytes: 0, syncedAt: null })));
      setMark({ user, galaxies: [...new Set([...mark().galaxies, galaxy])] });
      await remember(0, '/me', { user: me });
      // Without this the browser may throw it away when it needs the room.
      globalThis.navigator?.storage?.persist?.().catch(() => {});
      try {
        await sync(galaxy, onProgress);
      } catch (error) {
        // There is no room for it, or something else went wrong here. A connection that fell away only makes it wait.
        if (!(error instanceof ApiError)) await letGo(galaxy);
        throw error;
      }
      tell('changed');
    },
    letGo,
    /** { syncedAt, bytes, stars } of a galaxy that is kept here. */
    async about(galaxy) {
      const held = await read(({ galaxies }) => got(galaxies.get([user, galaxy])));
      return held && { syncedAt: held.syncedAt, bytes: held.bytes, stars: Object.keys(held.versions).length };
    },

    /** What has not reached the server: { waiting, stuck }, in one galaxy or in all. */
    async unsent(galaxy) {
      if (user === null) return { waiting: [], stuck: [] };
      const found = await aheadOf(user, galaxy);
      return { waiting: unsentIn(found), stuck: found.filter((star) => star.stuck).map((star) => ({ ...star, text: textIn(star.state) })) };
    },
    async discard({ galaxy, id }) {
      await write(({ stars }) => got(stars.delete(key(galaxy, id))));
      await markUnsent();
      tell('changed');
    },

    /** Signing out: nothing stays. */
    async signOut() {
      if (user === null) return;
      const owner = user;
      user = null;
      stopWatching();
      setMark(mark().user === owner ? { user: null, galaxies: [] } : {});
      await wipe([owner], () => false);
      await markUnsent();
      tell('changed');
    },

    /** The number that the server gave to a star that was lit here, or null. */
    movedTo: async (galaxy, star) => (await starHere(user, galaxy, star))?.moved ?? null,

    /** For the live connection: the documents of the stars that are open. See galaxy/live.js. */
    copiesOf: (galaxy, titleOf) => ({
      async load(id) {
        const star = await starHere(user, galaxy, id);
        return star?.state ? { state: star.state, rev: star.rev, isAhead: Boolean(star.ahead), createdAt: star.createdAt } : null;
      },
      /**
       * Keeps a document as it is now. `isAhead()` says whether it has something that the server has not confirmed.
       * Returns { rev, others }: others is what another tab kept in the meantime. Null when this star is not kept here.
       */
      async keep(note, isAhead) {
        if (user === null) return null;
        const rev = crypto.randomUUID();
        let was = false;
        let is = false;
        const result = await write(async ({ stars, galaxies }) => {
          const had = await got(stars.get(key(galaxy, note.id)));
          if (had ? !had.state : isLocal(note.id) || !await got(galaxies.get([user, galaxy]))) return null;
          const isMine = !had || had.rev === note.rev;
          const state = Y.encodeStateAsUpdate(note.doc);
          const { ahead, ...rest } = had ?? { user, galaxy, id: note.id };
          const isUnsent = isAhead() || (!isMine && Boolean(ahead)) || isLocal(note.id);
          [was, is] = [Boolean(ahead), isUnsent];
          await got(stars.put({
            ...rest,
            state: isMine ? state : Y.mergeUpdates([had.state, state]),
            rev,
            ...isUnsent && { ahead: user, updatedAt: new Date().toISOString(), updatedBy: name, called: titleOf(note.id) ?? had?.called },
          }));
          return { rev, others: isMine ? null : had.state };
        });
        if (is && !mark().unsent.includes(user)) setMark({ unsent: [...mark().unsent, user] });
        else if (was && !is) await markUnsent();
        return result;
      },
      /** The star is gone, or does not take what was written. Resolves to whether there was something to put apart. */
      async drop(id, reason) {
        if (await setAside(galaxy, id, reason)) return true;
        await write(({ stars }) => got(stars.delete(key(galaxy, id))));
        return false;
      },
    }),
  };
}
