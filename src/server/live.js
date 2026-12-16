import { ServerResponse } from 'node:http';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import { ANSWER, ASK, CHANGE, frame, NOT_IN_CREW, readFrame, SIGNED_OUT } from '../shared/frames.js';
import { mayEdit } from './access.js';
import { MAX_TEXT } from './docs.js';
import { pictureOf } from './profile-pictures.js';

// A change can be a whole star pasted at once: up to 3 bytes for each character of the text.
const MAX_MESSAGE = MAX_TEXT * 3 + 1024 * 1024;
const MAX_TABS = 50;
const MAX_OPEN = 20;
const HEARTBEAT = 30_000;
const EDITING_FOR = 12_000;

const isPosition = (value) => typeof value === 'string' && /^[\w+/=-]{1,200}$/.test(value);

/** The live connections: one WebSocket per tab, for one galaxy. src/shared/frames.js describes the messages. */
export function liveGalaxies({ db, server, sessions, access, docs, isSameOrigin }) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  const connections = new Set();
  const announcing = new Set();
  let lastId = 0;
  const userById = db.prepare(`SELECT id, display_name AS name, color, ${pictureOf('users')} AS picture FROM users WHERE id = ?`);
  const sessionLives = db.prepare('SELECT 1 FROM sessions WHERE sid = ? AND expires > ?').pluck();
  const starsOf = db.prepare('SELECT id FROM stars WHERE galaxy_id = ?').pluck();
  const madeAt = db.prepare('SELECT created_at FROM stars WHERE id = ?').pluck();

  const inGalaxy = (galaxyId) => [...connections].filter((one) => one.galaxyId === galaxyId);
  const send = (connection, message) => {
    if (connection.socket.readyState === 1) connection.socket.send(message instanceof Uint8Array ? message : JSON.stringify(message));
  };
  const tell = (galaxyId, message) => inGalaxy(galaxyId).forEach((one) => send(one, message));

  function end(connection, code) {
    if (!connections.delete(connection)) return;
    clearTimeout(connection.editingTimer);
    for (const room of connection.rooms.values()) {
      room.members.delete(connection);
      docs.close(room);
    }
    connection.rooms.clear();
    if (code) connection.socket.close(code);
    announce(connection.galaxyId);
  }
  const endWhere = (code, test) => [...connections].filter(test).forEach((one) => end(one, code));

  /** Tells everybody in a galaxy who is there and where. Changes at the same moment go out together. */
  function announce(galaxyId) {
    if (announcing.has(galaxyId)) return;
    announcing.add(galaxyId);
    setImmediate(() => {
      announcing.delete(galaxyId);
      const people = inGalaxy(galaxyId).map(({ id, user, star, isEditing }) => ({ id, userId: user.id, name: user.name, color: user.color, picture: user.picture, star, isEditing }));
      tell(galaxyId, { type: 'people', people });
    });
  }

  /** The role this connection has right now. Ends the connection when it should not be here any more. */
  function roleOf(connection) {
    if (!sessionLives.get(connection.sid, Date.now())) return void end(connection, SIGNED_OUT);
    return access.galaxyFor(connection.galaxyId, connection.user.id)?.role ?? void end(connection, NOT_IN_CREW);
  }

  function open(connection, starId) {
    const room = docs.open(starId);
    room.members.add(connection);
    connection.rooms.set(starId, room);
    send(connection, {
      type: 'cursors',
      star: starId,
      cursors: [...room.members].filter((one) => one !== connection && one.cursor?.star === starId).map((one) => ({ id: one.id, ...one.cursor })),
    });
  }

  function leave(connection, starId) {
    const room = connection.rooms.get(starId);
    if (!room) return;
    shareCursor(connection, starId, null);
    connection.rooms.delete(starId);
    room.members.delete(connection);
    docs.close(room);
  }

  /**
   * A change that is not accepted. Everything the browser sends later builds on it, so its document is
   * of no use any more and it has to open the star again.
   */
  function refuse(connection, starId, reason) {
    leave(connection, starId);
    send(connection, { type: 'refused', star: starId, reason });
  }

  function shareCursor(connection, star, cursor) {
    connection.cursor = cursor && { star, anchor: cursor.anchor, head: cursor.head };
    for (const other of connection.rooms.get(star)?.members ?? []) {
      if (other !== connection) send(other, { type: 'cursor', star, id: connection.id, ...(cursor ? { anchor: cursor.anchor, head: cursor.head } : {}) });
    }
  }

  function onText(connection, { type, star, cursor, made }) {
    // Every message about a star has to be about one in this galaxy.
    if (star !== null && !(Number.isSafeInteger(star) && access.isStarIn(star, connection.galaxyId))) return send(connection, { type: 'gone', star });
    // A device has a copy of the star that had this number before the database was put back from a backup.
    if (type === 'open' && made && madeAt.get(star) !== made) return send(connection, { type: 'gone', star });
    if (type === 'open' && star !== null && !connection.rooms.has(star) && connection.rooms.size < MAX_OPEN) open(connection, star);
    else if (type === 'close') leave(connection, star);
    else if (type === 'look') {
      connection.star = star;
      announce(connection.galaxyId);
    } else if (type === 'cursor' && star !== null && (cursor === null || (isPosition(cursor?.anchor) && isPosition(cursor.head)))) shareCursor(connection, star, cursor);
  }

  function markEditing(connection) {
    clearTimeout(connection.editingTimer);
    connection.editingTimer = setTimeout(() => {
      connection.isEditing = false;
      announce(connection.galaxyId);
    }, EDITING_FOR).unref();
    if (connection.isEditing) return;
    connection.isEditing = true;
    announce(connection.galaxyId);
  }

  function onDocument(connection, role, data) {
    const { starId, type, bytes } = readFrame(data);
    if (!access.isStarIn(starId, connection.galaxyId)) return send(connection, { type: 'gone', star: starId });
    const room = connection.rooms.get(starId);
    if (!room) return;
    if (type === ASK) {
      send(connection, frame(starId, ANSWER, Y.encodeStateAsUpdate(room.doc, bytes)));
      // Whoever may write can have changes from before the connection dropped.
      if (mayEdit(role)) send(connection, frame(starId, ASK, Y.encodeStateVector(room.doc)));
      return;
    }
    if (type !== ANSWER && type !== CHANGE) return;
    // Nothing is missing here. Viewers answer this too.
    if (type === ANSWER && bytes.length <= 2) return;
    if (!mayEdit(role)) return refuse(connection, starId, 'role');
    if (!docs.hasRoomFor(room, bytes)) return refuse(connection, starId, 'full');
    connection.received.set(starId, (connection.received.get(starId) ?? 0) + 1);
    const before = room.changes;
    docs.credit(room, connection.user.id, () => Y.applyUpdate(room.doc, bytes, connection));
    if (room.changes !== before) markEditing(connection);
    // Nothing new, so there will be no save to report.
    else if (room.timer === null) send(connection, { type: 'saved', star: starId, received: connection.received.get(starId) });
  }

  docs.events.on('update', (room, update, origin) => {
    const message = frame(room.starId, CHANGE, update);
    for (const member of room.members) if (member !== origin) send(member, message);
  });
  docs.events.on('saved', ({ starId, galaxyId, room, isIndexed, isChanged }) => {
    const by = userById.get(room.lastEditor)?.name;
    for (const member of room.members) send(member, { type: 'saved', star: starId, received: member.received.get(starId) ?? 0, by });
    if (isIndexed) tell(galaxyId, { type: 'links', star: starId });
    // For pages that show the text of other stars: the tasks, a star inside a star.
    if (isChanged) tell(galaxyId, { type: 'text', star: starId });
  });
  docs.events.on('versions', (starId, galaxyId) => tell(galaxyId, { type: 'versions', star: starId }));

  function accept(socket, { user, sid, galaxyId, role }) {
    const connection = {
      id: lastId += 1, socket, user, sid, galaxyId, rooms: new Map(), received: new Map(), star: null, cursor: null, isEditing: false, isAlive: true,
    };
    connections.add(connection);
    socket.on('pong', () => { connection.isAlive = true; });
    socket.on('close', () => end(connection));
    socket.on('error', () => socket.terminate());
    socket.on('message', (data, isBinary) => {
      if (!connections.has(connection)) return;
      const current = roleOf(connection);
      if (!current) return;
      try {
        if (isBinary) onDocument(connection, current, data);
        else onText(connection, JSON.parse(data));
      } catch {
        // Not something the app would send.
        end(connection, 1007);
      }
    });
    send(connection, { type: 'welcome', id: connection.id, role });
    announce(galaxyId);
  }

  server.on('upgrade', (req, socket, head) => {
    const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    socket.on('error', () => socket.destroy());
    const galaxyId = Number(/^\/api\/galaxies\/(\d{1,15})\/live$/.exec(req.url)?.[1]);
    if (!galaxyId) return refuse('404 Not Found');
    // The browser sends the cookie along for any site, so the origin decides.
    if (!isSameOrigin(req)) return refuse('403 Forbidden');
    sessions(req, new ServerResponse(req), () => {
      const user = req.session?.userId && userById.get(req.session.userId);
      if (!user) return refuse('401 Unauthorized');
      const galaxy = access.galaxyFor(galaxyId, user.id);
      if (!galaxy) return refuse('404 Not Found');
      if ([...connections].filter((one) => one.user.id === user.id).length >= MAX_TABS) return refuse('429 Too Many Requests');
      sockets.handleUpgrade(req, socket, head, (opened) => accept(opened, { user, sid: req.sessionID, galaxyId, role: galaxy.role }));
    });
  });

  const heartbeat = setInterval(() => {
    for (const connection of connections) {
      if (!connection.isAlive) {
        connection.socket.terminate();
        continue;
      }
      connection.isAlive = false;
      connection.socket.ping();
      // Also for somebody who only reads along.
      roleOf(connection);
    }
  }, HEARTBEAT).unref();

  return {
    tell,
    /** To every tab of one person, in any galaxy: for their inbox. */
    tellUser: (userId, message) => [...connections].filter((one) => one.user.id === userId).forEach((one) => send(one, message)),
    /** The stars are gone, so nobody can have them open. */
    starsRemoved: (galaxyId, starIds) => {
      for (const connection of inGalaxy(galaxyId)) {
        for (const starId of starIds) connection.rooms.delete(starId);
      }
      starIds.forEach((star) => tell(galaxyId, { type: 'gone', star }));
    },
    endGalaxy(galaxyId) {
      docs.forget(starsOf.all(galaxyId));
      endWhere(NOT_IN_CREW, (one) => one.galaxyId === galaxyId);
    },
    endSession: (sid) => endWhere(SIGNED_OUT, (one) => one.sid === sid),
    removeMember: (galaxyId, userId) => endWhere(NOT_IN_CREW, (one) => one.galaxyId === galaxyId && one.user.id === userId),
    /** Who may still be here, and as what, after the crew or the cluster of a galaxy changed. */
    recheck(galaxyId) {
      for (const connection of inGalaxy(galaxyId)) {
        const role = roleOf(connection);
        if (role) send(connection, { type: 'role', role });
      }
    },
    roleChanged(galaxyId, userId) {
      const role = access.galaxyFor(galaxyId, userId)?.role;
      inGalaxy(galaxyId).filter((one) => one.user.id === userId).forEach((one) => send(one, { type: 'role', role }));
    },
    profileChanged(userId) {
      const user = userById.get(userId);
      for (const connection of connections) {
        if (connection.user.id !== userId) continue;
        connection.user = user;
        announce(connection.galaxyId);
      }
    },
    close() {
      clearInterval(heartbeat);
      for (const connection of [...connections]) {
        end(connection);
        connection.socket.terminate();
      }
      docs.flush();
    },
  };
}
