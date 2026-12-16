import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { ANSWER, ASK, CHANGE, frame, NOT_IN_CREW, SIGNED_OUT } from '../src/shared/frames.js';
import { MAX_TEXT } from '../src/server/docs.js';
import { client, crewed } from './helpers.js';
import { connect } from './live-client.js';

/** A crew with one star, “Io”, that says “Hello”. */
async function started(t, options) {
  const crew = await crewed(t, options);
  const star = (await crew.editor.post(`${crew.at}/stars`, { title: 'Io', sectorId: null })).body.id;
  const tab = await connect(crew.base, crew.editor, crew.galaxy);
  const note = await tab.open(star);
  note.text.insert(0, 'Hello');
  await tab.until(() => tab.last('saved'), 'the save');
  const body = () => crew.db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(star);
  const id = (email) => crew.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${email}@example.com`);
  return { ...crew, star, tab, note, body, id };
}
/** An update as somebody would send it who writes in a document of their own. */
const update = (text, body = '') => {
  const doc = new Y.Doc();
  if (body) Y.applyUpdate(doc, body);
  doc.getText('body').insert(0, text);
  return Y.encodeStateAsUpdate(doc);
};
const settle = () => new Promise((resolve) => { setTimeout(resolve, 600); });

test('only the crew can connect, and only from HELIOS itself', async (t) => {
  const { base, editor, viewer, outsider, galaxy, elsewhere } = await started(t);
  await assert.rejects(connect(base, outsider, galaxy), { status: 404 });
  await assert.rejects(connect(base, outsider, 999), { status: 404 });
  await assert.rejects(connect(base, client(base), galaxy), { status: 401 });
  await assert.rejects(connect(base, editor, elsewhere), { status: 404 });
  await assert.rejects(connect(base, editor, galaxy, { origin: 'https://evil.example' }), { status: 403 });
  await assert.rejects(connect(base, editor, galaxy, { origin: null }), { status: 403 });
  (await connect(base, viewer, galaxy)).close();
});

test('two people write in the same star at the same time', async (t) => {
  const { base, owner, galaxy, star, note, body } = await started(t);
  const other = await connect(base, owner, galaxy);
  const theirs = await other.open(star);
  assert.equal(theirs.text.toString(), 'Hello');
  // Both before either change has arrived at the other.
  note.text.insert(5, ' there');
  theirs.text.insert(0, 'Oh! ');
  await note.says('Oh! Hello there');
  await theirs.says('Oh! Hello there');
  await other.until(() => other.last('saved'));
  assert.equal(body(), 'Oh! Hello there');
});

test('a viewer sees every change, and cannot make one', async (t) => {
  const { base, viewer, galaxy, star, note, body } = await started(t);
  const reader = await connect(base, viewer, galaxy);
  const theirs = await reader.open(star);
  note.text.insert(5, '!');
  await theirs.says('Hello!');
  for (const type of [CHANGE, ANSWER]) {
    const again = await connect(base, viewer, galaxy);
    await again.open(star);
    again.socket.send(frame(star, type, update('Hacked ')));
    assert.equal((await again.until(() => again.last('refused'))).reason, 'role');
  }
  await settle();
  assert.equal(body(), 'Hello!');
  assert.equal(note.text.toString(), 'Hello!');
});

test('a connection reaches no star of another galaxy', async (t) => {
  const { base, outsider, elsewhere, star, body, db } = await started(t);
  const tab = await connect(base, outsider, elsewhere);
  tab.say({ type: 'open', star });
  assert.deepEqual(await tab.until(() => tab.last('gone')), { type: 'gone', star });
  for (const type of [ASK, ANSWER, CHANGE]) tab.socket.send(frame(star, type, type === ASK ? Y.encodeStateVector(new Y.Doc()) : update('Hacked ')));
  for (const message of [{ type: 'look', star }, { type: 'cursor', star, cursor: { anchor: 'AA', head: 'AA' } }, { type: 'close', star }]) tab.say(message);
  await tab.until(() => tab.messages.filter((message) => message.type === 'gone').length === 7);
  assert.ok(tab.messages.every((message) => ['welcome', 'people', 'gone'].includes(message.type)));
  assert.ok(tab.messages.filter((message) => message.type === 'people').every(({ people }) => people.length === 1 && people[0].star === null));
  assert.equal(body(), 'Hello');
  assert.equal(db.prepare('SELECT count(*) FROM stars').pluck().get(), 1);
});

test('a role that changes counts at once, also for an open connection', async (t) => {
  const { owner, at, id, tab, note, star, body } = await started(t);
  assert.equal((await owner.put(`${at}/crew/${id('editor')}`, { role: 'viewer' })).status, 200);
  assert.equal((await tab.until(() => tab.last('role'))).role, 'viewer');
  note.text.insert(0, 'Still me: ');
  assert.deepEqual(await tab.until(() => tab.last('refused')), { type: 'refused', star, reason: 'role' });
  await settle();
  assert.equal(body(), 'Hello');
});

test('leaving the crew, signing out and deleting the galaxy end the connection', async (t) => {
  const { base, owner, editor, viewer, at, galaxy, id, tab, star, note, body } = await started(t);
  const reader = await connect(base, viewer, galaxy);
  await reader.open(star);
  await owner.del(`${at}/crew/${id('editor')}`);
  assert.equal(await tab.closed(), NOT_IN_CREW);
  note.text.insert(0, 'Too late ');
  await assert.rejects(connect(base, editor, galaxy), { status: 404 });
  await viewer.post('/api/logout');
  assert.equal(await reader.closed(), SIGNED_OUT);
  const last = await connect(base, owner, galaxy);
  await last.open(star);
  assert.equal(body(), 'Hello');
  await owner.del(at);
  assert.equal(await last.closed(), NOT_IN_CREW);
});

test('everybody sees who is there, in which star, and where in the text', async (t) => {
  const { base, viewer, owner, galaxy, at, star, tab } = await started(t);
  const other = (await owner.post(`${at}/stars`, { title: 'Europa', sectorId: null })).body.id;
  const reader = await connect(base, viewer, galaxy);
  const elsewhere = await connect(base, owner, galaxy);
  await reader.open(star);
  await elsewhere.open(other);
  tab.say({ type: 'look', star });
  // Names and colours come from the account, whatever a message says.
  reader.say({ type: 'look', star, name: 'owner', userId: 1 });
  const people = await reader.until(() => { const now = reader.last('people')?.people; return now?.filter((one) => one.star === star).length === 2 && now; });
  assert.deepEqual(people.map((one) => [one.name, one.star]).toSorted(), [['editor', star], ['owner', null], ['viewer', star]]);
  assert.deepEqual(people.map((one) => one.isEditing).toSorted(), [false, false, true]);

  tab.say({ type: 'cursor', star, cursor: { anchor: 'AAEC', head: 'AAED', name: 'x' } });
  const { id } = people.find((one) => one.name === 'editor');
  assert.deepEqual(await reader.until(() => reader.last('cursor')), { type: 'cursor', star, id, anchor: 'AAEC', head: 'AAED' });
  const late = await connect(base, viewer, galaxy);
  await late.open(star);
  assert.deepEqual(late.last('cursors'), { type: 'cursors', star, cursors: [{ id, star, anchor: 'AAEC', head: 'AAED' }] });
  assert.equal(elsewhere.last('cursor'), undefined);
  tab.close();
  await reader.until(() => reader.last('people').people.every((one) => one.name !== 'editor'));
});

test('what was written without a connection arrives with the next one', async (t) => {
  const { base, owner, editor, galaxy, star, tab, note } = await started(t);
  tab.close();
  await tab.closed();
  const other = await connect(base, owner, galaxy);
  const theirs = await other.open(star);
  theirs.text.insert(5, ' world');
  const offline = new Y.Doc();
  Y.applyUpdate(offline, Y.encodeStateAsUpdate(note.doc));
  offline.getText('body').insert(0, 'Back: ');
  const again = await connect(base, editor, galaxy);
  const mine = await again.open(star);
  Y.applyUpdate(mine.doc, Y.encodeStateAsUpdate(offline));
  await theirs.says('Back: Hello world');
  await mine.says('Back: Hello world');
});

test('a star that is deleted or full says so', async (t) => {
  const { owner, at, star, tab, body, note } = await started(t);
  note.text.insert(0, 'x'.repeat(MAX_TEXT));
  assert.equal((await tab.until(() => tab.last('refused'))).reason, 'full');
  await settle();
  assert.equal(body(), 'Hello');
  await owner.del(`${at}/stars/${star}`);
  assert.deepEqual(await tab.until(() => tab.last('gone')), { type: 'gone', star });
});

test('nonsense ends the connection, not the server', async (t) => {
  const { base, editor, galaxy, star, body } = await started(t);
  for (const nonsense of ['{', 'null', '[]', '"x"', Buffer.from([255, 255, 255]), Buffer.alloc(0), Buffer.from(frame(star, CHANGE, new Uint8Array([9, 9, 9, 9])))]) {
    const tab = await connect(base, editor, galaxy);
    await tab.open(star);
    tab.socket.send(nonsense, { binary: typeof nonsense !== 'string' });
    tab.say({ type: 'look', star });
    // Either it is ignored or the connection closes.
    await Promise.race([tab.closed(), tab.until(() => tab.last('people')?.people.some((one) => one.star === star) || tab.last('gone'))]);
    tab.close();
  }
  for (const cursor of [{}, { anchor: 1, head: 2 }, { anchor: 'x'.repeat(500), head: 'x' }, { anchor: '<b>', head: '<b>' }]) {
    const tab = await connect(base, editor, galaxy);
    const reader = await connect(base, editor, galaxy);
    await tab.open(star);
    await reader.open(star);
    tab.say({ type: 'cursor', star, cursor });
    tab.say({ type: 'look', star });
    await reader.until(() => reader.last('people')?.people.some((one) => one.star === star));
    assert.equal(reader.last('cursor'), undefined);
    tab.close();
    reader.close();
  }
  assert.equal(body(), 'Hello');
  assert.equal((await editor.get(`/api/galaxies/${galaxy}`)).status, 200);
});
