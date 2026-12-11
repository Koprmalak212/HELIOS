import * as Y from 'yjs';
import { ANSWER, ASK, CHANGE, frame, NOT_IN_CREW, readFrame, SIGNED_OUT } from '../../../shared/frames.js';
import { api } from '../api.js';
import { emitter } from '../emitter.js';

const PATIENCE = 10_000;
const isEmpty = (update) => update.length <= 2;

/**
 * The live connection of a galaxy, and the documents that are open in this tab. It reconnects by itself,
 * and what was typed in between is sent then.
 *
 * Events: every JSON message of the server by its type, 'state' when a note or the connection changes,
 * and 'ended' ('signed-out' or 'removed') when there is nothing to reconnect to.
 */
export function connect(galaxy) {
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
    say({ type: 'open', star: note.id });
    socket.send(frame(note.id, ASK, Y.encodeStateVector(note.doc)));
  }

  function forget(note) {
    notes.delete(note.id);
    live.cursors.delete(note.id);
    note.isOver = true;
  }

  /** Lets go of a note that no page shows, once everything in it has been saved. */
  function release(note) {
    if (note.uses || !isSaved(note) || !notes.has(note.id)) return;
    say({ type: 'close', star: note.id });
    forget(note);
    note.doc.destroy();
  }

  function open(id) {
    let note = notes.get(id);
    if (!note) {
      const doc = new Y.Doc();
      note = { id, doc, text: doc.getText('body'), isSynced: false, isOver: false, isAhead: false, uses: 0, sent: 0, saved: 0, waitingSince: null };
      note.ready = new Promise((resolve) => { note.markReady = resolve; });
      doc.on('update', (update, origin) => {
        if (origin === live || note.isOver) return;
        if (live.isOnline) sendBytes(note, CHANGE, update);
        else note.isAhead = true;
        emit('state', note);
      });
      notes.set(id, note);
      if (live.isOnline) begin(note);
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
    } else {
      Y.applyUpdate(note.doc, bytes, live);
      if (type === ANSWER && !note.isSynced) {
        note.isSynced = true;
        note.markReady();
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
      emit('state', note);
      release(note);
    },
    cursors({ star, cursors }) { live.cursors.set(star, new Map(cursors.map((cursor) => [cursor.id, cursor]))); },
    cursor({ star, id, anchor, head }) {
      const cursors = live.cursors.get(star);
      if (anchor) cursors?.set(id, { id, anchor, head });
      else cursors?.delete(id);
    },
    gone({ star }) { if (notes.has(star)) forget(notes.get(star)); },
    refused({ star }) { if (notes.has(star)) forget(notes.get(star)); },
  };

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
      say({ type: 'look', star: place });
      notes.forEach(begin);
      emit('state');
    };
    current.onmessage = ({ data }) => {
      heardAt = Date.now();
      if (typeof data !== 'string') return onBytes(data);
      const message = JSON.parse(data);
      handlers[message.type]?.(message);
      emit(message.type, message);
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
  function drop() {
    const dead = socket;
    dead.onmessage = null;
    dead.close();
    dead.onclose({});
  }
  const watch = setInterval(() => {
    if (live.isOnline && [...notes.values()].some((note) => note.waitingSince && Date.now() - note.waitingSince > PATIENCE)) drop();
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
    say({ type: 'look', star: place });
    setTimeout(() => { if (socket === current && live.isOnline && heardAt < asked) drop(); }, 5000);
  }
  const onOffline = () => { if (live.isOnline) drop(); };
  // A browser can keep a page that you left, to go back to. Nobody is there any more.
  function onHide() {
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
      say({ type: 'look', star });
    },
    point: (star, cursor) => say({ type: 'cursor', star, cursor }),
    hasUnsent: () => [...notes.values()].some((note) => note.isAhead),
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
