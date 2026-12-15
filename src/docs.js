import { EventEmitter } from 'node:events';
import * as Y from 'yjs';
import { retarget, targetKey } from '../shared/syntax.js';

// The Yjs documents of the stars. The document is the only source of a star's text: every change goes
// through here, whether it is typed, imported, restored or made by renaming another star.

// About 2 MB of text: room for long reference notes, while the whole text still fits in the editor and in one
// message of the live connection.
export const MAX_TEXT = 2_000_000;
/** The most bytes of a document, with everything that was ever typed and removed in it. */
export const MAX_STATE = 16 * 1024 * 1024;
const SAVE_AFTER = 400;
const SNAPSHOT_EVERY = 5 * 60_000;
const KEEP_SNAPSHOTS = 100;

export const textOf = (doc) => doc.getText('body');

/** How many characters an update adds. Deleting is always possible, also in a star that is full. */
const addedBy = (update) => Y.decodeUpdate(update).structs.reduce((sum, { content }) => sum + (content?.str?.length ?? 0), 0);

function docWith(text) {
  const doc = new Y.Doc();
  if (text) textOf(doc).insert(0, text);
  return doc;
}

/** Editors use \n only, and a stray control character would show up as a box. */
export const cleanText = (text) => text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');

/** The smallest single replacement that turns one text into another, so cursors elsewhere stay put. */
function difference(from, to) {
  let start = 0;
  const most = Math.min(from.length, to.length);
  while (start < most && from[start] === to[start]) start += 1;
  let end = 0;
  while (end < most - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end += 1;
  // Never between the two halves of one emoji.
  if (start && /[\ud800-\udbff]/.test(from[start - 1])) start -= 1;
  if (end && /[\udc00-\udfff]/.test(from[from.length - end])) end -= 1;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/**
 * Events: 'update' (room, update, origin) for every change, 'saved' ({ starId, galaxyId, room, isIndexed, isChanged })
 * after a save (isChanged: the text is not what was saved before), and 'versions' (starId, galaxyId) when there is a new version.
 */
export function starDocs({ db, index, now }) {
  const events = new EventEmitter();
  const rooms = new Map();
  const load = db.prepare('SELECT id, galaxy_id, doc, body, updated_at, updated_by FROM stars WHERE id = ?');
  const store = db.prepare('UPDATE stars SET doc = @doc, body = @body, updated_at = @at, updated_by = coalesce((SELECT id FROM users WHERE id = @by), updated_by) WHERE id = @id');
  const lastVersion = db.prepare('SELECT id, body, reason, saved_at FROM star_versions WHERE star_id = ? ORDER BY id DESC LIMIT 1');
  const addVersion = db.prepare(`INSERT INTO star_versions (star_id, title, body, reason, edited_by, saved_at)
    SELECT id, title, @body, @reason, @editedBy, @at FROM stars WHERE id = @id`);
  const keepForGood = db.prepare("UPDATE star_versions SET reason = 'manual' WHERE id = ?");
  const trimVersions = db.prepare(`DELETE FROM star_versions WHERE star_id = @id AND reason = 'auto' AND id NOT IN
    (SELECT id FROM star_versions WHERE star_id = @id AND reason = 'auto' ORDER BY id DESC LIMIT ${KEEP_SNAPSHOTS})`);

  /** The open document of a star. Everyone who has the star open shares it. */
  function open(starId) {
    if (rooms.has(starId)) return rooms.get(starId);
    const star = load.get(starId);
    if (!star) return null;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, star.doc);
    const room = {
      starId, galaxyId: star.galaxy_id, doc, saved: star.body, members: new Set(), editors: new Set(), lastEditor: null, timer: null,
      changes: 0, bytes: star.doc.length,
      // How it was before anybody changes it now.
      before: { body: star.body, at: star.updated_at, editedBy: JSON.stringify(star.updated_by ? [star.updated_by] : []) },
    };
    doc.on('update', (update, origin) => {
      room.changes += 1;
      room.bytes += update.length;
      room.timer ??= setTimeout(() => save(room), SAVE_AFTER).unref();
      events.emit('update', room, update, origin);
    });
    rooms.set(starId, room);
    return room;
  }

  function snapshot(room, reason) {
    const body = textOf(room.doc).toString();
    const last = lastVersion.get(room.starId);
    if (last?.body === body) {
      // Somebody wants to keep it, so it may not go when there are many newer ones.
      if (reason === 'manual' && last.reason === 'auto') return Boolean(keepForGood.run(last.id).changes);
      return false;
    }
    addVersion.run({ id: room.starId, body, reason, editedBy: JSON.stringify([...room.editors]), at: now().toISOString() });
    trimVersions.run({ id: room.starId });
    room.editors.clear();
    events.emit('versions', room.starId, room.galaxyId);
    return true;
  }

  /** An imported star has no version yet, and its text must not be lost with the first change. */
  function keepBefore(room) {
    const { before } = room;
    room.before = null;
    if (!before?.body || lastVersion.get(room.starId)?.body === before.body) return;
    addVersion.run({ id: room.starId, reason: 'auto', ...before });
    events.emit('versions', room.starId, room.galaxyId);
  }

  function save(room, { isClosing = false } = {}) {
    clearTimeout(room.timer);
    const wasWaiting = room.timer !== null;
    room.timer = null;
    if (!rooms.has(room.starId)) return;
    let isIndexed = false;
    let isChanged = false;
    db.transaction(() => {
      const body = textOf(room.doc).toString();
      if (wasWaiting) {
        const state = Y.encodeStateAsUpdate(room.doc);
        room.bytes = state.length;
        store.run({ id: room.starId, doc: state, body, at: now().toISOString(), by: room.lastEditor });
        if (body !== room.saved) {
          isChanged = true;
          isIndexed = index.read(room.starId);
          keepBefore(room);
        }
        room.saved = body;
      }
      const last = lastVersion.get(room.starId);
      if (room.editors.size && (isClosing || !last || now() - new Date(last.saved_at) >= SNAPSHOT_EVERY)) snapshot(room, 'auto');
    })();
    if (wasWaiting) events.emit('saved', { starId: room.starId, galaxyId: room.galaxyId, room, isIndexed, isChanged });
  }

  /** Saves and forgets a document that nobody has open. */
  function close(room) {
    if (room.members.size || !rooms.has(room.starId)) return;
    save(room, { isClosing: true });
    rooms.delete(room.starId);
    room.doc.destroy();
  }

  /** Runs a change, and remembers who made it if it was one. */
  function credit(room, userId, change) {
    const before = room.changes;
    change();
    if (room.changes === before) return;
    room.lastEditor = userId;
    room.editors.add(userId);
  }

  /** Whether a change still fits in a star. */
  const hasRoomFor = (room, update) => textOf(room.doc).length + addedBy(update) <= MAX_TEXT && room.bytes + update.length <= MAX_STATE;

  /** Takes in a whole document, as somebody has it who wrote without a connection. False when it does not fit. */
  function receive(starId, userId, state) {
    const room = open(starId);
    try {
      const news = Y.diffUpdate(state, Y.encodeStateVector(room.doc));
      if (!hasRoomFor(room, news)) return false;
      credit(room, userId, () => Y.applyUpdate(room.doc, news));
      return true;
    } finally {
      if (room.members.size) save(room);
      else close(room);
    }
  }

  /** Changes a star's text. edits(text) returns replacements that do not overlap, in order. */
  function edit(starId, userId, edits) {
    const room = open(starId);
    const text = textOf(room.doc);
    const changes = edits(text.toString());
    if (changes.length) {
      credit(room, userId, () => room.doc.transact(() => {
        for (const { from, to, insert } of changes.toReversed()) {
          text.delete(from, to - from);
          text.insert(from, insert);
        }
      }));
    }
    save(room);
    if (!room.members.size) {
      rooms.delete(starId);
      room.doc.destroy();
    }
  }

  return {
    events,
    open,
    close,
    credit,
    edit,
    hasRoomFor,
    receive,
    /** The columns for a new star with this text. */
    newDoc: (text) => ({ body: text, doc: Buffer.from(Y.encodeStateAsUpdate(docWith(text))) }),
    /** Applies the result of noteIndex.keepLinks() in that galaxy. */
    rewriteLinks(galaxyId, rewrites, userId) {
      index.sameNames(galaxyId, () => {
        for (const [starId, targets] of rewrites) {
          edit(starId, userId, (text) => retarget(text, (target) => targets.get(targetKey(target))));
          // The text can be the same, as when a star with a shared title was moved. Its links are not.
          index.read(starId);
        }
      });
    },
    /** Saves the current text as a version. Returns false when the last version is the same. */
    keepVersion(starId, userId, reason) {
      const room = open(starId);
      save(room);
      if (!room.editors.size) room.editors.add(userId);
      const isNew = snapshot(room, reason);
      close(room);
      return isNew;
    },
    replaceText: (starId, userId, text) => edit(starId, userId, (old) => (old === text ? [] : [difference(old, text)])),
    /** Deleted stars: their documents must not be saved again. */
    forget(starIds) {
      for (const starId of starIds) {
        const room = rooms.get(starId);
        if (!room) continue;
        clearTimeout(room.timer);
        rooms.delete(starId);
        room.doc.destroy();
      }
    },
    /** Saves what was typed in the last moment in this galaxy. */
    settle(galaxyId) {
      for (const room of rooms.values()) if (room.galaxyId === galaxyId && room.timer !== null) save(room);
    },
    /** Saves everything, before the server stops. */
    flush() {
      for (const room of rooms.values()) save(room, { isClosing: true });
    },
  };
}
