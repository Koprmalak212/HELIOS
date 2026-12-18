// What a device does that keeps a galaxy: the code of the browser against a real server, with the connection cut and
// restored. A "tab" is a live connection with the copies of this device, as galaxy/workspace.js makes it.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import WebSocket from 'ws';
import { crewed } from './helpers.js';

const kept = new Map();
globalThis.localStorage = {
  getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key),
};
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.location = { protocol: 'http:', host: '' };
// The other tabs. It would keep the test running for ever.
globalThis.BroadcastChannel = class extends BroadcastChannel {
  constructor(name) {
    super(name);
    this.unref();
  }
};

/** The network between this device and the server, and whose browser it is. */
const net = { isDown: false, user: null, sockets: new Set(), sent: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = (path, options = {}) => {
  if (!String(path).startsWith('/api')) return realFetch(path, options);
  net.sent.push(`${options.method} ${path}`);
  if (net.isDown) return Promise.reject(new TypeError('Failed to fetch'));
  const broken = net.breaks?.(options.method, path);
  if (broken) return Promise.resolve(new Response(broken.body, { status: broken.status }));
  return realFetch(`http://${location.host}${path}`, { ...options, headers: { ...options.headers, cookie: net.user?.cookie ?? '', origin: `http://${location.host}` } });
};
globalThis.WebSocket = class extends WebSocket {
  constructor(address) {
    super(net.isDown ? 'ws://127.0.0.1:9/' : address, { headers: { cookie: net.user?.cookie ?? '' }, origin: `http://${location.host}` });
    this.on('error', () => {});
    net.sockets.add(this);
    this.on('close', () => net.sockets.delete(this));
  }
};
const cut = () => {
  net.isDown = true;
  for (const socket of net.sockets) socket.terminate();
};
/** The server can be reached again. Without a tab, the device would first answer by itself for some seconds. */
const restore = () => {
  net.isDown = false;
  device.connected(true);
  device.connected(false);
};

const { openDevice } = await import('../src/client/js/device/device.js');
const { mark, isLocal } = await import('../src/client/js/device/mark.js');
const { api } = await import('../src/client/js/api.js');
const { connect } = await import('../src/client/js/galaxy/live.js');
const { got, read } = await import('../src/client/js/device/store.js');
const device = openDevice();

const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
async function until(test, what) {
  for (let n = 0; n < 400; n += 1) {
    const result = await test();
    if (result) return result;
    await pause(25);
  }
  throw new Error(`Waited too long for ${what}`);
}
const everything = () => read(async (stores) => Object.fromEntries(await Promise.all(Object.entries(stores).map(async ([name, store]) => [name, await got(store.getAll())]))));

/** A crew whose editor has this device, with the galaxy kept on it. */
async function started(t, options) {
  restore();
  const all = await crewed(t, options);
  location.host = new URL(all.base).host;
  net.user = all.editor;
  const ids = [];
  for (const [title, text] of [['Titan', 'Titan is a moon of [[Saturn]].'], ['Saturn', 'It has rings. #planet'], ['Io', 'Volcanoes.']]) {
    ids.push((await all.editor.post(`${all.at}/stars`, { title, sectorId: null, text })).body.id);
  }
  const me = (await api.get('/me')).user;
  await device.switchOn(all.galaxy, me);
  const tabs = new Set();
  const tab = () => {
    const live = connect(all.galaxy, device.copiesOf(all.galaxy, () => undefined));
    live.on('state', () => device.connected(live.isOnline));
    live.on('welcome', () => device.sync(all.galaxy).catch(() => {}));
    const off = device.on('moved', ({ from, to }) => live.rename(from, to));
    tabs.add(live);
    return Object.assign(live, {
      async shut() {
        off();
        await live.kept();
        live.stop();
        device.connected(false);
        tabs.delete(live);
      },
    });
  };
  t.after(async () => {
    // What a tab still writes to the device has to land before signing out removes the copies, or the next test,
    // with a galaxy under the same number, would find it there.
    await Promise.all([...tabs].map((live) => Promise.race([live.kept(), pause(1000)])));
    for (const live of tabs) live.stop();
    device.connected(false);
    await pause(50);
    await device.signOut();
  });
  const textAt = async (id) => (await all.owner.get(`${all.at}/stars/${id}/text`)).body.body;
  const opened = async (live, id) => {
    const note = live.open(id);
    await note.ready;
    return note;
  };
  return { ...all, ids, me, tab, textAt, opened, path: `/galaxies/${all.galaxy}` };
}

test('what is written without a connection is there after a reload, and arrives once', async (t) => {
  const { owner, at, galaxy, ids: [titan], tab, textAt, opened } = await started(t);
  const first = tab();
  const note = await opened(first, titan);
  await until(() => first.isOnline && first.isSaved(note), 'the connection');
  cut();
  await until(() => !first.isOnline, 'the end of the connection');
  note.text.insert(0, 'Offline. ');
  await until(() => note.isKept && !note.isDirty, 'the copy');
  assert.equal(first.hasUnsent(), false);
  await first.shut();

  // The page is loaded again, still without a connection.
  const second = tab();
  const again = await opened(second, titan);
  assert.equal(again.text.toString(), 'Offline. Titan is a moon of [[Saturn]].');
  again.text.insert(9, 'Twice. ');
  await second.kept();
  assert.equal((await device.unsent(galaxy)).waiting.length, 1);

  // Meanwhile somebody else wrote in it.
  await owner.post(`${at}/stars/${titan}/text`, 'Online.', { 'Content-Type': 'text/plain' });
  restore();
  const merged = 'Offline. Twice. Titan is a moon of [[Saturn]].\nOnline.';
  await until(async () => await textAt(titan) === merged, 'the text on the server');
  await until(() => again.text.toString() === merged, 'the text here');
  await until(async () => !(await device.unsent(galaxy)).waiting.length, 'the end of waiting');
  await second.shut();
  const third = tab();
  assert.equal((await opened(third, titan)).text.toString(), merged);
});

test('more stars than one connection may open arrive, without opening any of them again', async (t) => {
  const { at, owner, editor, galaxy, tab, textAt, opened } = await started(t);
  const ids = [];
  for (let n = 0; n < 30; n += 1) ids.push((await editor.post(`${at}/stars`, { title: `Note ${n}`, sectorId: null, text: `Text ${n}` })).body.id);
  await device.sync(galaxy);
  cut();
  const live = tab();
  for (const id of ids) {
    const note = await opened(live, id);
    note.text.insert(0, 'Changed. ');
    live.close(note);
  }
  await until(async () => (await device.unsent(galaxy)).waiting.length === 30, 'all copies');
  restore();
  await until(async () => !(await device.unsent(galaxy)).waiting.length, 'the end of waiting');
  for (const [n, id] of ids.entries()) assert.equal(await textAt(id), `Changed. Text ${n}`);
  assert.ok(owner);
});

test('two tabs without a connection keep what both of them wrote', async (t) => {
  const { ids: [titan], galaxy, tab, textAt, opened } = await started(t);
  cut();
  const [left, right] = [tab(), tab()];
  const [here, there] = [await opened(left, titan), await opened(right, titan)];
  here.text.insert(0, 'Left. ');
  there.text.insert(0, 'Right. ');
  await pause(1000);
  await Promise.all([left.shut(), right.shut()]);
  const next = tab();
  const text = (await opened(next, titan)).text.toString();
  assert.ok(text === 'Left. Right. Titan is a moon of [[Saturn]].' || text === 'Right. Left. Titan is a moon of [[Saturn]].', text);
  restore();
  await until(async () => await textAt(titan) === text, 'the text on the server');
  await until(async () => !(await device.unsent(galaxy)).waiting.length, 'the end of waiting');
});

test('the pages of the galaxy come from the device: the tree, a star, its links, search and tags', async (t) => {
  const { ids: [titan, saturn], path, me, galaxy } = await started(t);
  cut();
  assert.equal((await api.get('/me')).user.id, me.id);
  assert.deepEqual((await api.get('/galaxies')).galaxies.map((one) => one.id), [galaxy]);
  const tree = await api.get(path);
  assert.deepEqual([tree.isHere, tree.galaxy.role, tree.stars.length], [true, 'editor', 3]);
  const star = await api.get(`${path}/stars/${saturn}`);
  assert.equal(star.star.body, 'It has rings. #planet');
  assert.deepEqual([star.tags, star.backlinks.map((one) => one.id)], [['planet'], [titan]]);
  assert.deepEqual((await api.get(`${path}/stars/${titan}`)).links, [{ target: 'saturn', star: saturn }]);
  assert.equal((await api.get(`${path}/stars/${titan}/text`)).body, 'Titan is a moon of [[Saturn]].');
  assert.deepEqual((await api.get(`${path}/search?q=ring`)).results.map((one) => one.id), [saturn]);
  assert.deepEqual((await api.get(`${path}/search?q=titan%20moon`)).results.map((one) => one.id), [titan]);
  assert.deepEqual((await api.get(`${path}/search?q=oon`)).results, []);
  assert.deepEqual((await api.get(`${path}/tagged?tag=planet`)).stars, [saturn]);
  assert.equal((await api.get(`${path}/map`)).links.length, 1);
  await assert.rejects(api.get(`${path}/crew`), { status: 0 });
  await assert.rejects(api.put(`${path}/stars/${titan}`, { title: 'X', sectorId: null }), { status: 0 });
});

test('a star that is lit without a connection gets its place later, with its text', async (t) => {
  const { owner, at, path, ids: [titan], galaxy, tab, textAt, opened } = await started(t);
  cut();
  const live = tab();
  const { id } = await api.post(`${path}/stars`, { title: 'Untitled', sectorId: null });
  assert.ok(isLocal(id));
  await assert.rejects(api.post(`${path}/stars`, { title: 'untitled', sectorId: null }), { status: 409 });
  await api.put(`${path}/stars/${id}`, { title: 'On the train', sectorId: null });
  const followed = await api.post(`${path}/follow`, { target: 'Enceladus', from: titan });
  assert.equal(followed.isNew, true);
  assert.deepEqual(await api.post(`${path}/follow`, { target: 'enceladus', from: titan }), { id: followed.id, isNew: false });
  assert.deepEqual((await api.get(path)).stars.map((star) => star.title).sort(), ['Enceladus', 'Io', 'On the train', 'Saturn', 'Titan']);
  const note = await opened(live, id);
  note.text.insert(0, 'Written here, about [[Enceladus]].');
  await live.kept();
  // One that is deleted again never reaches the server.
  const gone = await api.post(`${path}/stars`, { title: 'A mistake', sectorId: null });
  await api.del(`${path}/stars/${gone.id}`);
  // Somebody else takes the title meanwhile.
  await owner.post(`${at}/stars`, { title: 'On the train', sectorId: null });

  restore();
  const to = await until(() => device.movedTo(galaxy, id), 'its number');
  await until(async () => await textAt(to) === 'Written here, about [[Enceladus]].', 'its text');
  assert.equal(note.id, to);
  note.text.insert(0, 'And later. ');
  await until(async () => await textAt(to) === 'And later. Written here, about [[Enceladus]].', 'what came later');
  await until(async () => !(await device.unsent(galaxy)).waiting.length, 'the end of waiting');
  const { stars } = (await owner.get(at)).body;
  assert.deepEqual(stars.map((star) => star.title).sort(), ['Enceladus', 'Io', 'On the train', 'On the train 2', 'Saturn', 'Titan']);
  // The address it had here still leads to it.
  assert.equal((await api.get(`${path}/stars/${id}`)).star.id, to);
  await device.sync(galaxy);
  assert.equal((await api.get(path)).stars.length, 6);
});

test('text that cannot be sent is put apart, and asked about only once', async (t) => {
  const { db, owner, at, ids: [titan, saturn, io], galaxy, tab, textAt, opened } = await started(t);
  cut();
  const live = tab();
  for (const id of [titan, saturn, io]) {
    const note = await opened(live, id);
    note.text.insert(0, id === io ? 'y'.repeat(1_999_995) : 'Lost? ');
    live.close(note);
  }
  await until(async () => (await device.unsent(galaxy)).waiting.length === 3, 'all copies');
  await owner.del(`${at}/stars/${titan}`);
  restore();
  const { stuck } = await until(async () => {
    const found = await device.unsent(galaxy);
    return !found.waiting.length && found.stuck.length && found;
  }, 'the texts that stay');
  assert.deepEqual(stuck.map((star) => star.stuck).sort(), ['full', 'gone']);
  const lost = stuck.find((star) => star.stuck === 'gone');
  assert.equal(lost.text, 'Lost? Titan is a moon of [[Saturn]].');
  assert.equal(await textAt(saturn), 'Lost? It has rings. #planet');
  assert.equal(await textAt(io), 'Volcanoes.');
  // The star itself goes on with what the server has.
  await device.sync(galaxy);
  assert.equal((await opened(live, io)).text.toString(), 'Volcanoes.');
  for (const star of stuck) await device.discard(star);
  assert.deepEqual(await device.unsent(), { waiting: [], stuck: [] });
  assert.ok(db);
});

test('a proxy without HELIOS behind it counts as no connection, and one star that goes wrong does not hold up the others', async (t) => {
  const { ids: [titan, saturn], galaxy, tab, textAt, opened, path } = await started(t);
  t.after(() => { net.breaks = null; });
  cut();
  const live = tab();
  for (const id of [titan, saturn]) live.close(await opened(live, id));
  for (const id of [titan, saturn]) (await opened(live, id)).text.insert(0, 'Later. ');
  await until(async () => (await device.unsent(galaxy)).waiting.length === 2, 'both copies');
  await live.shut();

  net.isDown = false;
  net.breaks = () => ({ status: 502, body: '<h1>Bad gateway</h1>' });
  assert.equal((await api.get(`${path}/stars/${titan}`)).star.body, 'Later. Titan is a moon of [[Saturn]].');
  await assert.rejects(api.get(`${path}/crew`), { status: 0 });
  await assert.rejects(device.push(galaxy), { status: 0 });
  assert.deepEqual((await device.unsent(galaxy)).stuck, []);

  net.breaks = (method, address) => method === 'POST' && address.includes(`/copies/${titan}`) && { status: 500, body: '{"error":"Broken"}' };
  restore();
  await assert.rejects(device.push(galaxy), { status: 500 });
  assert.equal(await textAt(saturn), 'Later. It has rings. #planet');
  assert.deepEqual((await device.unsent(galaxy)).waiting.map((star) => star.id), [titan]);
  net.breaks = null;
  await device.push(galaxy);
  assert.equal(await textAt(titan), 'Later. Titan is a moon of [[Saturn]].');
  assert.deepEqual((await device.unsent()).waiting, []);
});

test('somebody who may only read by now keeps their text, and the galaxy stays readable', async (t) => {
  const { owner, at, me, ids: [titan], galaxy, tab, textAt, opened } = await started(t);
  cut();
  const live = tab();
  const note = await opened(live, titan);
  note.text.insert(0, 'Mine. ');
  await live.kept();
  assert.equal((await owner.put(`${at}/crew/${me.id}`, { role: 'viewer' })).status < 300, true);
  restore();
  const { stuck } = await until(async () => {
    const found = await device.unsent(galaxy);
    return found.stuck.length && found;
  }, 'the text that stays');
  assert.deepEqual([stuck[0].stuck, stuck[0].text], ['role', 'Mine. Titan is a moon of [[Saturn]].']);
  assert.equal(await textAt(titan), 'Titan is a moon of [[Saturn]].');
  assert.equal(device.keeps(galaxy), true);
});

test('out of the crew: the copy goes, and what was never sent stays to be downloaded', async (t) => {
  const { owner, at, me, ids: [titan], galaxy, tab, opened } = await started(t);
  cut();
  const live = tab();
  const note = await opened(live, titan);
  note.text.insert(0, 'Mine. ');
  await live.shut();
  await owner.del(`${at}/crew/${me.id}`);
  restore();
  assert.deepEqual((await api.get('/galaxies')).galaxies, []);
  assert.equal(device.keeps(galaxy), false);
  const { waiting, stuck } = await device.unsent();
  assert.deepEqual([waiting.length, stuck.map((star) => [star.stuck, star.title, star.galaxyName])], [0, [['galaxy', 'Titan', 'Secret galaxy']]]);
  const { answers, galaxies, stars } = await everything();
  assert.deepEqual([answers.length, galaxies.length, stars.length], [0, 0, 1]);
});

test('signing out leaves nothing. A session that ends elsewhere leaves only what was never sent, for the same person', async (t) => {
  const { base, at, owner, me, ids: [titan], galaxy, tab, textAt, opened } = await started(t);
  cut();
  const live = tab();
  const note = await opened(live, titan);
  note.text.insert(0, 'Mine. ');
  await live.shut();
  restore();
  // The session is over.
  const mine = net.user;
  net.user = { cookie: '' };
  assert.equal((await api.get('/me')).user, null);
  const left = await everything();
  assert.deepEqual([left.answers.length, left.galaxies.length, left.stars.length], [0, 0, 1]);
  assert.deepEqual(mark(), { user: null, galaxies: [], unsent: [me.id] });
  // Somebody else in the same browser sees nothing of it.
  net.user = owner;
  await api.get('/me');
  assert.deepEqual(await device.unsent(), { waiting: [], stuck: [] });
  await device.deliver();
  assert.equal(await textAt(titan), 'Titan is a moon of [[Saturn]].');
  // The same person again.
  net.user = mine;
  await api.get('/me');
  assert.equal((await device.unsent()).waiting.length, 1);
  await device.deliver();
  assert.equal(await textAt(titan), 'Mine. Titan is a moon of [[Saturn]].');
  assert.equal(kept.size, 0);

  await device.switchOn(galaxy, me);
  assert.ok((await everything()).stars.length >= 3);
  await device.signOut();
  assert.equal(kept.size, 0);
  assert.deepEqual(await everything(), { answers: [], galaxies: [], stars: [] });
  assert.ok(base && at);
});

test('the copies follow what others do: changes, new stars and deleted ones', async (t) => {
  const { owner, at, ids: [titan, saturn], path, galaxy } = await started(t);
  await owner.post(`${at}/stars/${saturn}/text`, 'And moons.', { 'Content-Type': 'text/plain' });
  const { id } = (await owner.post(`${at}/stars`, { title: 'Rhea', sectorId: null, text: 'A moon.' })).body;
  await owner.del(`${at}/stars/${titan}`);
  net.sent = [];
  await device.sync(galaxy);
  // Only what changed is fetched.
  assert.equal(net.sent.filter((one) => one === `POST /api${path}/copies`).length, 1);
  assert.equal((await device.about(galaxy)).stars, 3);
  cut();
  assert.equal((await api.get(`${path}/stars/${saturn}/text`)).body, 'It has rings. #planet\nAnd moons.');
  assert.equal((await api.get(`${path}/stars/${id}/text`)).body, 'A moon.');
  await assert.rejects(api.get(`${path}/stars/${titan}`), { status: 0 });
});

test('a star with the number of another one, from before a backup was put back, is not mixed with it', async (t) => {
  const { db, ids: [titan], galaxy, tab, textAt, opened } = await started(t);
  cut();
  const live = tab();
  const note = await opened(live, titan);
  note.text.insert(0, 'About Titan. ');
  await live.kept();
  db.prepare('UPDATE stars SET created_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', titan);
  restore();
  const { stuck } = await until(async () => {
    const found = await device.unsent(galaxy);
    return found.stuck.length && found;
  }, 'the text that stays');
  assert.equal(stuck[0].text, 'About Titan. Titan is a moon of [[Saturn]].');
  assert.equal(await textAt(titan), 'Titan is a moon of [[Saturn]].');
});
