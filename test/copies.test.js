import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { crewed, signUp } from './helpers.js';
import { connect } from './live-client.js';

const BYTES = { 'Content-Type': 'application/octet-stream' };
const docOf = (star) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(star.state, 'base64'));
  return doc;
};
const textOf = (doc) => doc.getText('body').toString();
/** What a device sends: the whole document as it has it. */
const send = (user, base, path, doc) => fetch(`${base}${path}`, {
  method: 'POST', headers: { ...BYTES, cookie: user.cookie, origin: base }, body: Y.encodeStateAsUpdate(doc),
}).then(async (response) => ({ status: response.status, body: await response.json() }));
const textAt = async (user, at, id) => (await user.get(`${at}/stars/${id}/text`)).body.body;

test('a device hears which stars changed and gets their documents', async (t) => {
  const { base, editor, viewer, at } = await crewed(t);
  const one = (await editor.post(`${at}/stars`, { title: 'One', sectorId: null, text: 'First' })).body.id;
  const two = (await editor.post(`${at}/stars`, { title: 'Two', sectorId: null, text: 'Second' })).body.id;

  const list = (await viewer.get(`${at}/copies`)).body;
  assert.deepEqual(list.stars.map(([id]) => id), [one, two]);
  assert.ok(list.bytes > 10);
  const { stars, left } = (await viewer.post(`${at}/copies`, { ids: [two, one, 999] })).body;
  assert.deepEqual(stars.map((star) => [star.id, textOf(docOf(star)), star.updatedBy]), [[two, 'Second', 'editor'], [one, 'First', 'editor']]);
  assert.deepEqual(left, []);
  assert.equal(stars[0].updatedAt, list.stars[1][1]);

  await new Promise((done) => { setTimeout(done, 5); });
  await editor.put(`${at}/stars/${one}/text`, 'First, changed', { 'Content-Type': 'text/plain' });
  const after = (await viewer.get(`${at}/copies`)).body.stars;
  assert.notEqual(after[0][1], list.stars[0][1]);
  assert.equal(after[1][1], list.stars[1][1]);

  const stranger = await signUp(base, 'stranger');
  assert.deepEqual((await viewer.get(`${at}/copies/size`)).body.stars, 2);
  assert.ok((await viewer.get(`${at}/copies/size`)).body.bytes > 10);
  assert.equal((await stranger.get(`${at}/copies/size`)).status, 404);
  assert.equal((await stranger.get(`${at}/copies`)).status, 404);
  assert.equal((await stranger.post(`${at}/copies`, { ids: [one] })).status, 404);
  assert.equal((await viewer.post(`${at}/copies`, { ids: Array(501).fill(1) })).status, 400);
});

test('an answer with many large stars says which ones are left', async (t) => {
  const { editor, at } = await crewed(t);
  const ids = [];
  for (let n = 0; n < 4; n += 1) ids.push((await editor.post(`${at}/stars`, { title: `Large ${n}`, sectorId: null })).body.id);
  for (const id of ids) await editor.put(`${at}/stars/${id}/text`, 'x'.repeat(1_700_000), { 'Content-Type': 'text/plain' });
  const first = (await editor.post(`${at}/copies`, { ids })).body;
  assert.equal(first.stars.length + first.left.length, 4);
  assert.ok(first.left.length > 0);
  const rest = (await editor.post(`${at}/copies`, { ids: first.left })).body;
  assert.deepEqual([...first.stars, ...rest.stars].map((star) => star.id), ids);
});

test('what was written without a connection merges with what others wrote, and arrives once', async (t) => {
  const { base, editor, owner, at, galaxy } = await crewed(t);
  const id = (await editor.post(`${at}/stars`, { title: 'Titan', sectorId: null, text: 'Titan is a moon.' })).body.id;
  const copy = (await editor.post(`${at}/copies`, { ids: [id] })).body.stars[0];
  const device = docOf(copy);
  device.getText('body').insert(0, 'Offline. ');
  // Meanwhile somebody has it open, and somebody writes in it.
  const tab = await connect(base, owner, galaxy);
  const note = await tab.open(id);
  await owner.post(`${at}/stars/${id}/text`, 'Online.', { 'Content-Type': 'text/plain' });

  const sent = await send(editor, base, `${at}/copies/${id}?made=${encodeURIComponent(copy.createdAt)}`, device);
  assert.equal(sent.status, 200);
  const merged = 'Offline. Titan is a moon.\nOnline.';
  assert.equal(textOf(docOf(sent.body.star)), merged);
  assert.equal(await textAt(owner, at, id), merged);
  await tab.until(() => note.doc.getText('body').toString() === merged, 'the change in an open tab');

  // Sent again, because the answer was lost: nothing is there twice, and nothing changes.
  const again = await send(editor, base, `${at}/copies/${id}`, device);
  assert.equal(textOf(docOf(again.body.star)), merged);
  // What the device writes later goes on from there.
  Y.applyUpdate(device, Buffer.from(sent.body.star.state, 'base64'));
  device.getText('body').insert(0, 'Later. ');
  await send(editor, base, `${at}/copies/${id}`, device);
  assert.equal(await textAt(owner, at, id), `Later. ${merged}`);
  // Who wrote it is known, and there is a version of it.
  const { versions } = (await owner.get(`${at}/stars/${id}/versions`)).body;
  assert.ok(versions.length);
  tab.socket.close();
});

test('a device cannot write where its user may not, nor in another star, nor too much', async (t) => {
  const { base, editor, viewer, at } = await crewed(t);
  const id = (await editor.post(`${at}/stars`, { title: 'Io', sectorId: null, text: 'Io' })).body.id;
  const doc = docOf((await editor.post(`${at}/copies`, { ids: [id] })).body.stars[0]);
  doc.getText('body').insert(0, 'Mine ');
  assert.equal((await send(viewer, base, `${at}/copies/${id}`, doc)).status, 403);
  const stranger = await signUp(base, 'stranger');
  assert.equal((await send(stranger, base, `${at}/copies/${id}`, doc)).status, 404);
  // A star from before a backup was put back, with the same id.
  assert.equal((await send(editor, base, `${at}/copies/${id}?made=2020-01-01T00:00:00.000Z`, doc)).status, 404);
  assert.equal((await send(editor, base, `${at}/copies/${id + 1}`, doc)).status, 404);
  doc.getText('body').insert(0, 'y'.repeat(2_000_000));
  assert.equal((await send(editor, base, `${at}/copies/${id}`, doc)).status, 413);
  assert.equal(await textAt(editor, at, id), 'Io');
  const nonsense = await fetch(`${base}${at}/copies/${id}`, { method: 'POST', headers: { ...BYTES, cookie: editor.cookie, origin: base }, body: new Uint8Array([9, 9, 9, 250, 3]) });
  assert.equal(nonsense.status, 400);
  assert.equal(await textAt(editor, at, id), 'Io');
});

test('a star that was lit without a connection is made once, with a title that is free', async (t) => {
  const { base, editor, viewer, at } = await crewed(t);
  await editor.post(`${at}/stars`, { title: 'Untitled', sectorId: null });
  const sector = (await editor.post(`${at}/sectors`, { name: 'Moons', parentId: null })).body.id;
  const first = await editor.post(`${at}/copies/new`, { key: 'device-1', title: 'Untitled', sectorId: null });
  assert.equal(first.status, 201);
  const again = await editor.post(`${at}/copies/new`, { key: 'device-1', title: 'Untitled', sectorId: null });
  assert.deepEqual([again.status, again.body.id], [200, first.body.id]);
  const inSector = (await editor.post(`${at}/copies/new`, { key: 'device-2', title: 'Europa', sectorId: sector })).body.id;
  const lost = (await editor.post(`${at}/copies/new`, { key: 'device-3', title: 'Ganymede', sectorId: 9999 })).body.id;
  const { stars } = (await editor.get(at)).body;
  assert.deepEqual(stars.find((star) => star.id === first.body.id), { id: first.body.id, title: 'Untitled 2', sectorId: null });
  assert.equal(stars.find((star) => star.id === inSector).sectorId, sector);
  assert.equal(stars.find((star) => star.id === lost).sectorId, null);
  assert.equal((await viewer.post(`${at}/copies/new`, { key: 'x', title: 'No', sectorId: null })).status, 403);

  // Its text was written on the device, from nothing.
  const doc = new Y.Doc();
  doc.getText('body').insert(0, 'Written on a train, about [[Europa]]. #trip');
  assert.equal((await send(editor, base, `${at}/copies/${first.body.id}`, doc)).status, 200);
  const { star, links, tags } = (await editor.get(`${at}/stars/${first.body.id}`)).body;
  assert.equal(star.body, 'Written on a train, about [[Europa]]. #trip');
  assert.deepEqual([links[0].star, tags], [inSector, ['trip']]);
});
