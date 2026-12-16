import WebSocket from 'ws';
import * as Y from 'yjs';
import { ANSWER, ASK, CHANGE, frame, readFrame } from '../src/shared/frames.js';

/** A tab in a test: one live connection with its own copy of the documents it opens. */
export async function connect(base, user, galaxy, { origin = base } = {}) {
  const socket = new WebSocket(`${base.replace('http', 'ws')}/api/galaxies/${galaxy}/live`, { headers: { cookie: user.cookie }, origin });
  const docs = new Map();
  const messages = [];
  const waiting = new Set();
  let closeCode = null;
  const check = () => waiting.forEach((one) => one());
  /** Resolves with the first truthy result of test(). */
  const until = (test, what = 'that') => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(one); reject(new Error(`Waited too long for ${what}`)); }, 3000);
    function one() {
      const result = test();
      if (!result) return;
      clearTimeout(timer);
      waiting.delete(one);
      resolve(result);
    }
    waiting.add(one);
    one();
  });
  socket.on('message', (data, isBinary) => {
    if (isBinary) {
      const { starId, type, bytes } = readFrame(data);
      const entry = docs.get(starId);
      if (type === ASK) socket.send(frame(starId, ANSWER, Y.encodeStateAsUpdate(entry.doc, bytes)));
      else {
        Y.applyUpdate(entry.doc, bytes, 'server');
        if (type === ANSWER) entry.isSynced = true;
      }
    } else messages.push(JSON.parse(data));
    check();
  });
  socket.on('close', (code) => { closeCode = code; check(); });
  await new Promise((resolve, reject) => {
    socket.on('open', resolve);
    socket.on('unexpected-response', (req, res) => reject(Object.assign(new Error(`Refused: ${res.statusCode}`), { status: res.statusCode })));
    socket.on('error', reject);
  });
  const say = (message) => socket.send(JSON.stringify(message));
  return {
    socket,
    messages,
    until,
    say,
    last: (type) => messages.findLast((message) => message.type === type),
    closed: () => until(() => closeCode, 'the connection to close'),
    async open(star) {
      const doc = new Y.Doc();
      const entry = { doc, isSynced: false };
      docs.set(star, entry);
      doc.on('update', (update, from) => { if (from !== 'server') socket.send(frame(star, CHANGE, update)); check(); });
      say({ type: 'open', star });
      socket.send(frame(star, ASK, Y.encodeStateVector(doc)));
      const text = doc.getText('body');
      await until(() => entry.isSynced, 'the document');
      return { doc, text, says: (expected) => until(() => text.toString() === expected, `the text “${expected}”, it is “${text}”`) };
    },
    close: () => socket.close(),
  };
}
