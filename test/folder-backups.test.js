// Backups as files in a folder of the device: the code of the browser, with a folder in memory.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';

const kept = new Map();
globalThis.localStorage = {
  getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key),
};
const { folderBackups, folderStore } = await import('../src/client/js/device/folder-backups.js');
const { forgetAll, write } = await import('../src/client/js/device/store.js');

const problem = (name) => new DOMException(name, name);

/** A folder as the browser gives one. `files` is what is in it, and `trouble` what goes wrong. */
function folderInMemory(name = 'Backups') {
  const files = new Map();
  const folder = {
    name, files, permission: 'granted', answer: 'granted', asked: 0, isGone: false, isFull: false,
    queryPermission: async () => folder.permission,
    async requestPermission() {
      folder.asked += 1;
      folder.permission = folder.answer;
      return folder.permission;
    },
    async getFileHandle(file, { create = false } = {}) {
      if (folder.isGone || (!files.has(file) && !create)) throw problem('NotFoundError');
      if (!files.has(file)) files.set(file, new Uint8Array());
      return {
        getFile: async () => ({ size: files.get(file).length }),
        async createWritable() {
          const parts = [];
          return {
            async write(part) {
              if (folder.isFull) throw problem('QuotaExceededError');
              parts.push(...part);
            },
            async close() { files.set(file, Uint8Array.from(parts)); },
            async abort() {},
          };
        },
      };
    },
    async removeEntry(file) {
      if (!files.delete(file)) throw problem('NotFoundError');
    },
  };
  return folder;
}

/** Locks as in the browser, between the "tabs" of one test. */
function locksInMemory() {
  const held = new Map();
  return {
    async request(name, { ifAvailable = false }, work) {
      if (ifAvailable && held.has(name)) return work(null);
      while (held.has(name)) await held.get(name);
      const running = work({ name });
      held.set(name, Promise.resolve(running).catch(() => {}));
      try {
        return await running;
      } finally {
        held.delete(name);
      }
    },
  };
}

const memoryStore = () => {
  const rows = new Map();
  return {
    get: async (user, galaxy) => structuredCloneOf(rows.get(`${user} ${galaxy}`)),
    put: async (row) => { rows.set(`${row.user} ${row.galaxy}`, structuredCloneOf(row)); },
    remove: async (user, galaxy) => { rows.delete(`${user} ${galaxy}`); },
    all: async (user) => [...rows.values()].filter((row) => user === undefined || row.user === user).map(structuredCloneOf),
  };
};
// The folder itself cannot be cloned here, as the browser can.
const structuredCloneOf = (row) => row && { ...row, files: row.files.map((file) => ({ ...file })) };

const END = [0x50, 0x4b, 5, 6, ...Array(18).fill(0)];
/** A zip as far as this code looks: something, and the end of a zip. */
const zipOf = (text) => Uint8Array.from([...new TextEncoder().encode(text), ...END]);

/** One person in one browser, and a server that gives what is in `server`. */
function started() {
  const server = { text: 'one', day: '2026-12-17', name: 'The Solar System', status: 200, sent: [], cutAfter: null, isDown: false };
  const clock = { at: Date.parse('2026-12-17T09:00:00Z') };
  const here = { user: 1, folder: folderInMemory(), store: memoryStore(), locks: locksInMemory() };
  const fetch = async (path, { headers = {} } = {}) => {
    if (server.isDown) throw new TypeError('Failed to fetch');
    server.sent.push(path);
    if (server.status !== 200) return new Response(null, { status: server.status });
    const tag = `"1-${server.text}"`;
    if (headers['If-None-Match'] === tag) return new Response(null, { status: 304 });
    const bytes = zipOf(server.text);
    const body = new ReadableStream({
      start(stream) {
        stream.enqueue(bytes.slice(0, 5));
        if (server.cutAfter === 'error') return stream.error(new TypeError('network error'));
        if (server.cutAfter !== 'quiet') stream.enqueue(bytes.slice(5));
        stream.close();
      },
    });
    const called = encodeURIComponent(`${server.name} backup ${server.day}.zip`);
    return new Response(body, { headers: { ETag: tag, 'Content-Disposition': `attachment; filename="x.zip"; filename*=UTF-8''${called}` } });
  };
  const tab = () => folderBackups({ store: here.store, fetch, locks: here.locks, now: () => clock.at, pick: async () => here.folder, person: () => here.user });
  /** Another day, with or without something new in the galaxy. */
  const nextDay = (text) => {
    clock.at += 86_400_000;
    server.day = new Date(clock.at).toISOString().slice(0, 10);
    if (text) server.text = text;
  };
  return { server, clock, here, tab, nextDay, backups: tab(), names: () => [...here.folder.files.keys()] };
}

test('the first file is in the folder at once, under the name of the galaxy and the day', async () => {
  const { backups, here, names } = started();
  assert.equal(await backups.of(7), null);
  assert.deepEqual(await backups.choose(7), { isSaved: true, problem: null });
  assert.deepEqual(names(), ['The Solar System backup 2026-12-17.zip']);
  assert.deepEqual(here.folder.files.get(names()[0]), zipOf('one'));
  const about = await backups.of(7);
  assert.deepEqual([about.folder, about.savedAt, about.bytes, about.files, about.problem], ['Backups', '2026-12-17T09:00:00.000Z', zipOf('one').length, 1, null]);
});

test('nothing is written when nothing changed, and there is one file a day', async () => {
  const { backups, here, names, server, clock, nextDay } = started();
  await backups.choose(7);
  clock.at += 1_800_000;
  await backups.runAll();
  assert.equal(server.sent.length, 2);
  assert.equal((await backups.of(7)).savedAt, '2026-12-17T09:00:00.000Z');
  assert.equal((await backups.of(7)).checkedAt, '2026-12-17T09:30:00.000Z');
  server.text = 'two';
  clock.at += 1_800_000;
  await backups.runAll();
  assert.deepEqual(names(), ['The Solar System backup 2026-12-17.zip']);
  assert.deepEqual(here.folder.files.get(names()[0]), zipOf('two'));
  nextDay();
  await backups.runAll();
  assert.equal(names().length, 1, 'a day without changes has no file');
  nextDay('three');
  await backups.runAll();
  assert.deepEqual(names(), ['The Solar System backup 2026-12-17.zip', 'The Solar System backup 2026-12-19.zip']);
});

test('the last five stay, and a file of somebody else is never removed or replaced', async () => {
  const { backups, here, names, nextDay } = started();
  const own = Uint8Array.from([1, 2, 3]);
  here.folder.files.set('holiday.jpg', own);
  here.folder.files.set('The Solar System backup 2026-12-17.zip', own);
  await backups.choose(7);
  assert.deepEqual(here.folder.files.get('The Solar System backup 2026-12-17 (2).zip'), zipOf('one'));
  nextDay('two');
  await backups.runAll();
  // Somebody put another file in the place of one that HELIOS made.
  here.folder.files.set('The Solar System backup 2026-12-18.zip', own);
  for (const text of ['three', 'four', 'five', 'six', 'seven', 'eight']) {
    nextDay(text);
    await backups.runAll();
  }
  assert.deepEqual(names().sort(), [
    ...['17', '18', '20', '21', '22', '23', '24'].map((day) => `The Solar System backup 2026-12-${day}.zip`), 'holiday.jpg',
  ]);
  assert.deepEqual(here.folder.files.get('The Solar System backup 2026-12-17.zip'), own);
  assert.deepEqual(here.folder.files.get('The Solar System backup 2026-12-18.zip'), own);
});

test('a file of today that somebody changed stays, and costs no older day', async () => {
  const { backups, here, names, nextDay, server } = started();
  await backups.choose(7);
  for (const text of ['two', 'three', 'four', 'five']) {
    nextDay(text);
    await backups.runAll();
  }
  const own = Uint8Array.from([1, 2, 3]);
  here.folder.files.set('The Solar System backup 2026-12-21.zip', own);
  for (const text of ['six', 'seven', 'eight']) {
    server.text = text;
    await backups.runAll();
  }
  assert.deepEqual(names().sort(), ['17', '18', '19', '20', '21 (2)', '21'].map((day) => `The Solar System backup 2026-12-${day}.zip`));
  assert.deepEqual(here.folder.files.get('The Solar System backup 2026-12-21 (2).zip'), zipOf('eight'));
  assert.deepEqual(here.folder.files.get('The Solar System backup 2026-12-21.zip'), own);
});

test('an empty file that was left when the browser closed while saving goes the next time', async () => {
  const { backups, here, names, nextDay, tab } = started();
  await backups.choose(7);
  nextDay('two');
  // From here on nothing of this browser runs any more: the file is made, and what goes in it never comes.
  const { getFileHandle } = here.folder;
  here.folder.getFileHandle = async (file, options) => {
    const handle = await getFileHandle(file, options);
    return options?.create ? { ...handle, createWritable: () => new Promise(() => {}) } : handle;
  };
  backups.run(7);
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(here.folder.files.get('The Solar System backup 2026-12-18.zip').length, 0);
  here.folder.getFileHandle = getFileHandle;
  here.locks = locksInMemory();
  nextDay('three');
  here.folder.files.set('empty.txt', new Uint8Array());
  await tab().run(7);
  assert.deepEqual(names().sort(), ['The Solar System backup 2026-12-17.zip', 'The Solar System backup 2026-12-19.zip', 'empty.txt']);
});

test('a file that was removed from the folder is made again, also when nothing changed', async () => {
  const { backups, here, names } = started();
  await backups.choose(7);
  here.folder.files.clear();
  await backups.runAll();
  assert.equal(names().length, 1);
});

test('a download that breaks leaves the file that was there, and no half one', async () => {
  const { backups, here, names, server, nextDay } = started();
  await backups.choose(7);
  for (const how of ['error', 'quiet']) {
    server.cutAfter = how;
    server.text = 'two';
    assert.deepEqual(await backups.run(7, { isAsked: true }), { isSaved: false, problem: 'connection' });
    assert.deepEqual(here.folder.files.get(names()[0]), zipOf('one'));
  }
  nextDay('three');
  await backups.runAll();
  assert.equal(names().length, 1, 'nothing empty is left for the new day');
  server.isDown = true;
  assert.deepEqual(await backups.run(7, { isAsked: true }), { isSaved: false, problem: 'connection' });
  assert.equal((await backups.of(7)).problem, null, 'it comes by itself when the connection is back');
  Object.assign(server, { isDown: false, cutAfter: null });
  await backups.runAll();
  assert.equal(names().length, 2);
});

test('without permission it waits, and asks again only when somebody presses', async () => {
  const { backups, here, names, server } = started();
  await backups.choose(7);
  here.folder.permission = 'prompt';
  server.text = 'two';
  await backups.runAll();
  assert.equal(here.folder.asked, 0);
  assert.deepEqual(await backups.waiting(), [{ galaxy: 7, folder: 'Backups', problem: 'permission' }]);
  assert.equal((await backups.of(7)).problem, 'permission');
  here.folder.answer = 'denied';
  assert.equal(await backups.allow(), false);
  assert.equal(here.folder.asked, 1);
  here.folder.answer = 'granted';
  assert.equal(await backups.allow(), true);
  assert.deepEqual(await backups.waiting(), []);
  assert.deepEqual(here.folder.files.get(names()[0]), zipOf('two'));
});

test('a folder that is gone and a full disk are said, and go over by themselves', async () => {
  const { backups, here, names, server } = started();
  await backups.choose(7);
  server.text = 'two';
  here.folder.isGone = true;
  await backups.runAll();
  assert.deepEqual(await backups.waiting(), [{ galaxy: 7, folder: 'Backups', problem: 'folder' }]);
  here.folder.isGone = false;
  here.folder.isFull = true;
  await backups.runAll();
  assert.equal((await backups.of(7)).problem, 'full');
  assert.deepEqual(here.folder.files.get(names()[0]), zipOf('one'));
  here.folder.isFull = false;
  await backups.runAll();
  assert.deepEqual([(await backups.of(7)).problem, (await backups.waiting()).length], [null, 0]);
  assert.deepEqual(here.folder.files.get(names()[0]), zipOf('two'));
});

test('a galaxy that is gone keeps its files, and goes on when it comes back', async () => {
  const { backups, names, server } = started();
  await backups.choose(7);
  for (const status of [404, 403]) {
    server.status = status;
    await backups.runAll();
    assert.equal(names().length, 1);
    assert.equal((await backups.of(7)).problem, 'closed');
    assert.deepEqual(await backups.waiting(), [], 'there is nothing to press');
  }
  Object.assign(server, { status: 200, text: 'two' });
  await backups.runAll();
  assert.equal((await backups.of(7)).problem, null);
  server.status = 401;
  await backups.runAll();
  assert.equal((await backups.of(7)).problem, null, 'signed out is not a problem of the backup');
});

test('somebody else in this browser does not see it, and signing out does not forget it', async () => {
  const { backups, here, server } = started();
  await backups.choose(7);
  server.sent.length = 0;
  here.user = 2;
  assert.equal(await backups.of(7), null);
  await backups.runAll();
  here.user = null;
  await backups.runAll();
  assert.deepEqual([server.sent.length, await backups.waiting()], [0, []]);
  here.user = 1;
  assert.equal((await backups.of(7)).folder, 'Backups');
});

test('stopping leaves the files, also while one is being written', async () => {
  const { backups, names, server } = started();
  await backups.choose(7);
  server.text = 'two';
  const running = backups.run(7, { isAsked: true });
  await backups.stop(7);
  await running;
  assert.equal(await backups.of(7), null);
  assert.equal(names().length, 1);
});

test('another folder starts anew, and the same one goes on with its files', async () => {
  const { backups, here, names, server } = started();
  await backups.choose(7);
  const first = here.folder;
  first.isSameEntry = async (other) => other === first;
  server.text = 'two';
  await backups.choose(7);
  assert.equal(names().length, 1, 'the file of today is replaced');
  here.folder = folderInMemory('Elsewhere');
  await backups.choose(7);
  assert.equal((await backups.of(7)).folder, 'Elsewhere');
  assert.equal(names().length, 1);
  assert.equal(first.files.size, 1);
});

test('closing the window of the browser changes nothing', async () => {
  const { here, server } = started();
  const backups = folderBackups({ ...here, locks: here.locks, fetch: () => { throw new Error('nothing is sent'); }, now: Date.now, person: () => 1, pick: async () => { throw problem('AbortError'); } });
  assert.equal(await backups.choose(7), null);
  assert.equal(await backups.of(7), null);
  assert.equal(server.sent.length, 0);
});

test('two tabs write one file, and a large one is not written again and again', async () => {
  const { backups, tab, names, server, here, clock } = started();
  await backups.choose(7);
  server.text = 'two';
  server.sent.length = 0;
  await Promise.all([backups.runAll(), tab().runAll()]);
  assert.deepEqual([server.sent.length, names().length], [1, 1]);
  // 60 MB is sent at most once an hour.
  const row = await here.store.get(1, 7);
  const size = 60_000_000;
  const { getFileHandle } = here.folder;
  here.folder.getFileHandle = async (...args) => ({ ...await getFileHandle(...args), getFile: async () => ({ size }) });
  row.files.at(-1).bytes = size;
  await here.store.put(row);
  server.text = 'three';
  clock.at += 1_800_000;
  await backups.runAll();
  assert.equal(server.sent.length, 1);
  clock.at += 1_800_000;
  await backups.runAll();
  assert.equal(server.sent.length, 2);
});

test('the database of the folders is its own, and stays when the rest of the device is emptied', async () => {
  const store = folderStore();
  const row = { user: 1, galaxy: 7, chosenAt: 1, handle: { name: 'Backups' }, files: [] };
  await store.put(row);
  await store.put({ ...row, user: 2 });
  await write(() => {});
  await forgetAll();
  assert.deepEqual(await store.get(1, 7), row);
  assert.equal((await store.all(1)).length, 1);
  assert.equal((await store.all()).length, 2);
  await store.remove(1, 7);
  assert.equal(await store.get(1, 7), undefined);
});

test('what a real server sends can be opened as a new galaxy', async (t) => {
  const { base, owner, at, galaxy } = await crewed(t);
  await owner.post(`${at}/stars`, { title: 'Saturn', sectorId: null });
  const here = { store: memoryStore(), locks: locksInMemory(), folder: folderInMemory() };
  const backups = folderBackups({
    ...here, now: Date.now, person: () => 1, pick: async () => here.folder,
    fetch: (path, options) => fetch(`${base}${path}`, { ...options, headers: { ...options.headers, cookie: owner.cookie } }),
  });
  assert.deepEqual(await backups.choose(galaxy), { isSaved: true, problem: null });
  assert.deepEqual(await backups.run(galaxy, { isAsked: true }), { isSaved: false, problem: null });
  const [[name, bytes]] = here.folder.files;
  assert.match(name, / backup \d{4}-\d\d-\d\d\.zip$/);
  const opened = await fetch(`${base}/api/galaxies/from-file`, { method: 'POST', headers: { 'Content-Type': 'application/zip', cookie: owner.cookie }, body: bytes });
  assert.equal(opened.status, 201);
});
