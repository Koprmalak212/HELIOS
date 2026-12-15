import * as Y from 'yjs';
import { ANSWER, ASK, CHANGE, frame, NOT_IN_CREW, readFrame, SIGNED_OUT } from '../../../shared/frames.js';
import { api } from '../api.js';
import { isLocal } from '../device/mark.js';
import { emitter } from '../emitter.js';

const PATIENCE = 10_000;
const KEEP_AFTER = 300;
const isEmpty = (update) => update.length <= 2;

/**
 * The live connection of a galaxy, and the documents that are open in this tab. It reconnects by itself,
 * and what was typed in between is sent then.
 *
 * Events: every JSON message of the server by its type, 'state' when a note or the connection changes,
 * and 'ended' ('signed-out' or 'removed') when there is nothing to reconnect to.
 *
 * `copies` is there when this device keeps the galaxy, see device/device.js. Then a note opens from its copy, also
 * without a connection, and every change is kept at once.
 */
export function connect(galaxy, copies = null) {
  const { on, emit } = emitter();
  const notes = new Map();
  let socket;
  let tries = 0;
  let retry;
  let isStopped = false;
  let place = null;
  let heardAt = 0;

  const live = { id: null, isOnline: false, people: [], cursors: new Map(), on };
  const say = (message) => { if (live.isOnline) socket.send(JSON.stringify(message)); };
  // The server does not know a star that was lit here and did not get its place yet.
  const look = () => say({ type: 'look', star: isLocal(place) ? null : place });

  /* Documents */

  const isSaved = (note) => !note.isAhead && note.sent === note.saved;

  function sendBytes(note, type, bytes) {
    note.sent += 1;
    note.waitingSince ??= Date.now();
    socket.send(frame(note.id, type, bytes));
  }

  function begin(note) {
    note.sent = 0;
    note.saved = 0;
    note.waitingSince = null;
    // A star that was lit here has no place on the server yet. And a copy that is being read comes first.
    if (isLocal(note.id) || note.isLoading) return;
    say({ type: 'open', star: note.id, ...note.createdAt && { made: note.createdAt } });
    socket.send(frame(note.id, ASK, Y.encodeStateVector(note.doc)));
  }

  function forget(note) {
    notes.delete(note.id);
    live.cursors.delete(note.id);
    note.isOver = true;
  }

  /** Lets go of a note that no page shows, once everything in it has been saved, or kept here while there is no connection. */
  function release(note) {
    const isDone = () => isSaved(note) || (!live.isOnline && note.isKept);
    if (note.uses || !notes.has(note.id) || (!note.isDirty && !isDone())) return;
    if (note.isDirty) return void keep(note).then(() => { if (!note.isDirty) release(note); });
    say({ type: 'close', star: note.id });
    forget(note);
    note.doc.destroy();
  }

  /* The copy on this device */

  function makeSynced(note) {
    if (note.isSynced) return;
    note.isSynced = true;
    note.markReady();
  }
  async function load(note) {
    try {
      const copy = await copies.load(note.id);
      if (copy && !note.isOver) {
        Object.assign(note, { rev: copy.rev, createdAt: copy.createdAt, isAhead: copy.isAhead, isKept: true });
        Y.applyUpdate(note.doc, copy.state, live);
        makeSynced(note);
      }
    } catch {
      // Without its copy the note comes from the server.
    }
    note.isLoading = false;
    if (live.isOnline && notes.get(note.id) === note) begin(note);
    emit('state', note);
  }
  function keepSoon(note) {
    // Before the document is here, there is nothing worth keeping.
    if (!copies || !note.isSynced) return;
    note.isDirty = true;
    note.keepTimer ??= setTimeout(() => keep(note), KEEP_AFTER);
  }
  /** Writes the note to this device. One write at a time, with everything up to that moment. */
  function keep(note) {
    clearTimeout(note.keepTimer);
    note.keepTimer = null;
    note.keeping = (note.keeping ?? Promise.resolve()).then(async () => {
      if (!note.isDirty) return;
      note.isDirty = false;
      let kept = null;
      try {
        kept = await copies.keep(note, () => !isSaved(note));
      } catch (error) {
        // The disk is full, say. Then the note is as safe as without a copy: in this tab, until it is sent.
        console.warn(error);
      }
      note.isKept = Boolean(kept);
      if (kept) note.rev = kept.rev;
      if (kept?.others && !note.isOver) {
        // Another tab wrote in it too. What is new in that goes to the server like something typed here.
        Y.applyUpdate(note.doc, kept.others, copies);
        keepSoon(note);
      }
      emit('state', note);
    });
    return note.keeping;
  }

  function open(id) {
    let note = notes.get(id);
    if (!note) {
      const doc = new Y.Doc();
      note = {
        id, doc, text: doc.getText('body'), isSynced: false, isOver: false, isAhead: false, uses: 0, sent: 0, saved: 0, waitingSince: null,
        isLoading: Boolean(copies), isKept: false, isDirty: false,
      };
      note.ready = new Promise((resolve) => { note.markReady = resolve; });
      doc.on('update', (update, origin) => {
        if (note.isOver) return;
        if (origin !== live) {
          if (live.isOnline && !isLocal(note.id) && !note.isLoading) sendBytes(note, CHANGE, update);
          else note.isAhead = true;
        }
        keepSoon(note);
        if (origin !== live) emit('state', note);
      });
      notes.set(id, note);
      if (copies) load(note);
      else if (live.isOnline) begin(note);
    }
    note.uses += 1;
    return note;
  }

  function close(note) {
    note.uses -= 1;
    release(note);
  }

  function onBytes(data) {
    const { starId, type, bytes } = readFrame(data);
    const note = notes.get(starId);
    if (!note) return;
    if (type === ASK) {
      const missing = Y.encodeStateAsUpdate(note.doc, bytes);
      if (!isEmpty(missing)) sendBytes(note, ANSWER, missing);
      note.isAhead = false;
      if (note.isKept && isSaved(note)) keepSoon(note);
    } else {
      Y.applyUpdate(note.doc, bytes, live);
      if (type === ANSWER && !note.isSynced) {
        makeSynced(note);
        keepSoon(note);
      }
    }
    emit('state', note);
  }

  /* Messages */

  const handlers = {
    welcome({ id }) { live.id = id; },
    people({ people }) {
      live.people = people;
      // Whoever left does not take their cursor along.
      for (const cursors of live.cursors.values()) {
        for (const id of cursors.keys()) if (!people.some((one) => one.id === id)) cursors.delete(id);
      }
    },
    saved({ star, received, by }) {
      const note = notes.get(star);
      if (!note) return;
      note.saved = received;
      note.savedAt = new Date().toISOString();
      if (by) note.savedBy = by;
      note.waitingSince = isSaved(note) ? null : Date.now();
      // Now this device knows that it arrived.
      if (isSaved(note)) keepSoon(note);
      emit('state', note);
      release(note);
    },
    cursors({ star, cursors }) { live.cursors.set(star, new Map(cursors.map((cursor) => [cursor.id, cursor]))); },
    cursor({ star, id, anchor, head }) {
      const cursors = live.cursors.get(star);
      if (anchor) cursors?.set(id, { id, anchor, head });
      else cursors?.delete(id);
    },
    gone: ({ star }) => drop(star, 'gone'),
    refused: ({ star, reason }) => drop(star, reason),
  };
  /** What was typed in it goes nowhere any more. With a copy it is put apart on this device first. */
  function drop(star, reason) {
    const note = notes.get(star);
    if (!note) return undefined;
    forget(note);
    if (!copies) return undefined;
    return (async () => {
      clearTimeout(note.keepTimer);
      await note.keeping;
      if (note.isDirty && !isSaved(note)) await copies.keep(note, () => true).catch(() => {});
      await copies.drop(star, reason).catch(() => {});
    })();
  }

  /* Connection */

  function start() {
    clearTimeout(retry);
    const current = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/galaxies/${galaxy}/live`);
    current.binaryType = 'arraybuffer';
    socket = current;
    let wasOpen = false;
    current.onopen = () => {
      wasOpen = true;
      tries = 0;
      live.isOnline = true;
      heardAt = Date.now();
      look();
      notes.forEach(begin);
      emit('state');
    };
    current.onmessage = ({ data }) => {
      heardAt = Date.now();
      if (typeof data !== 'string') return onBytes(data);
      const message = JSON.parse(data);
      const work = handlers[message.type]?.(message);
      if (work) work.then(() => emit(message.type, message));
      else emit(message.type, message);
    };
    current.onclose = ({ code }) => {
      if (socket !== current) return;
      live.isOnline = false;
      live.people = [];
      live.cursors.clear();
      // Sent, but nobody confirmed that it arrived. The next connection compares both sides.
      for (const note of notes.values()) if (note.sent !== note.saved) note.isAhead = true;
      if (isStopped) return;
      if (code === SIGNED_OUT) return emit('ended', 'signed-out');
      if (code === NOT_IN_CREW) return emit('ended', 'removed');
      emit('people', { people: [] });
      emit('state');
      retry = setTimeout(start, Math.min(15_000, 500 * 2 ** tries) * (0.75 + Math.random() / 2));
      tries += 1;
      if (!wasOpen) whyNot();
    };
  }

  /** A browser does not say why a connection was refused, but the API does. */
  async function whyNot() {
    try {
      await api.get(`/galaxies/${galaxy}`);
    } catch ({ status }) {
      if (isStopped || (status !== 401 && status !== 404)) return;
      stop();
      emit('ended', status === 401 ? 'signed-out' : 'removed');
    }
  }

  /** A connection can be dead without the browser noticing. */
  function cut() {
    const dead = socket;
    dead.onmessage = null;
    dead.close();
    dead.onclose({});
  }
  const watch = setInterval(() => {
    if (live.isOnline && [...notes.values()].some((note) => note.waitingSince && Date.now() - note.waitingSince > PATIENCE)) cut();
  }, 2000);
  function wake() {
    if (document.hidden || isStopped) return;
    if (!live.isOnline) {
      if (socket.readyState !== WebSocket.CONNECTING) start();
      return;
    }
    // The server answers this with who is there.
    const asked = Date.now();
    const current = socket;
    look();
    setTimeout(() => { if (socket === current && live.isOnline && heardAt < asked) cut(); }, 5000);
  }
  const onOffline = () => { if (live.isOnline) cut(); };
  // A browser can keep a page that you left, to go back to. Nobody is there any more.
  function onHide() {
    for (const note of notes.values()) if (note.isDirty) keep(note);
    onOffline();
    clearTimeout(retry);
  }
  const onShow = ({ persisted }) => { if (persisted) wake(); };
  document.addEventListener('visibilitychange', wake);
  addEventListener('online', wake);
  addEventListener('offline', onOffline);
  addEventListener('pagehide', onHide);
  addEventListener('pageshow', onShow);

  function stop() {
    isStopped = true;
    clearTimeout(retry);
    clearInterval(watch);
    document.removeEventListener('visibilitychange', wake);
    removeEventListener('online', wake);
    removeEventListener('offline', onOffline);
    removeEventListener('pagehide', onHide);
    removeEventListener('pageshow', onShow);
    for (const note of notes.values()) if (note.isDirty) keep(note);
    socket.close();
  }

  start();
  return Object.assign(live, {
    open,
    close,
    isSaved,
    stop,
    /** Connects again after the server ended the session, when this browser has a new one. */
    resume() {
      if (isStopped) return false;
      start();
      return true;
    },
    look(star) {
      place = star;
      look();
    },
    point: (star, cursor) => { if (!isLocal(star)) say({ type: 'cursor', star, cursor }); },
    /** Whether something would be lost with this tab: not sent, and not kept on this device. */
    hasUnsent: () => [...notes.values()].some((note) => note.isAhead && !note.isKept),
    /** A star that was lit on this device got its place on the server. */
    rename(from, to) {
      const note = notes.get(from);
      if (!note) return;
      notes.delete(from);
      note.id = to;
      // Its copy has moved as well, and is read again before it is written. The server says when it was made.
      note.rev = null;
      note.createdAt = null;
      notes.set(to, note);
      if (live.isOnline) begin(note);
      keepSoon(note);
    },
    /** Opens what is there under this number anew the next time. */
    forget: (star) => { if (notes.has(star)) forget(notes.get(star)); },
    /** Resolves once everything is on this device, when the galaxy is kept here. */
    kept: () => Promise.all([...notes.values()].map((note) => (note.isDirty ? keep(note) : note.keeping))),
    /** Resolves once everything typed has been saved, or after that many milliseconds. */
    settled: (most) => new Promise((resolve) => {
      const check = () => {
        if (![...notes.values()].every(isSaved)) return;
        off();
        resolve();
      };
      const off = on('state', check);
      setTimeout(() => { off(); resolve(); }, most);
      check();
    }),
  });
}
