import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { setAccountType } from '../src/server/accounts.js';
import { openDb } from '../src/server/db.js';
import { KEEP_SERVER_BACKUPS, serverBackups } from '../src/server/server-backups.js';
import { signUp, startApp } from './helpers.js';

test('an admiral backs up all of HELIOS on the server: the database and the pictures, the last few kept', async (t) => {
  const app = await startApp(t);
  const { base, db, picturesDir, serverBackupsDir } = app;
  const [boss, admin] = await Promise.all(['boss', 'admin'].map((name) => signUp(base, name)));
  setAccountType({ db, email: 'boss@example.com', type: 'superadmin' });
  setAccountType({ db, email: 'admin@example.com', type: 'admin' });
  await boss.post('/api/galaxies', { name: 'Moons' });
  fs.mkdirSync(path.join(picturesDir, '1'), { recursive: true });
  fs.writeFileSync(path.join(picturesDir, '1', 'titan.webp'), 'a picture');

  assert.equal((await admin.get('/api/admin/server-backups')).status, 403);
  assert.equal((await admin.post('/api/admin/server-backups')).status, 403);
  assert.deepEqual((await boss.get('/api/admin/server-backups')).body, { backups: [], isRunning: false, keep: KEEP_SERVER_BACKUPS });

  const made = await boss.post('/api/admin/server-backups');
  assert.equal(made.status, 201);
  const { name, accounts, galaxies, size } = made.body.backup;
  assert.deepEqual([accounts, galaxies], [2, 1]);
  assert.ok(size > 0);
  const folder = path.join(serverBackupsDir, name);
  assert.equal(fs.readFileSync(path.join(folder, 'pictures', '1', 'titan.webp'), 'utf8'), 'a picture');
  const copy = new Database(path.join(folder, 'helios.db'), { readonly: true });
  assert.deepEqual(copy.prepare('SELECT email FROM users ORDER BY email').pluck().all(), ['admin@example.com', 'boss@example.com']);
  assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok');
  copy.close();

  // Only the last few stay.
  for (let n = 0; n < KEEP_SERVER_BACKUPS; n += 1) assert.equal((await boss.post('/api/admin/server-backups')).status, 201);
  const { backups } = (await boss.get('/api/admin/server-backups')).body;
  assert.equal(backups.length, KEEP_SERVER_BACKUPS);
  assert.ok(!backups.some((one) => one.name === name));
  assert.ok(!fs.existsSync(folder));

  // A name is only one of the backups, never a path.
  assert.equal((await boss.del('/api/admin/server-backups/..')).status, 404);
  assert.equal((await boss.del(`/api/admin/server-backups/${encodeURIComponent('../helios-2026-01-01-000000')}`)).status, 404);
  assert.equal((await admin.del(`/api/admin/server-backups/${backups[0].name}`)).status, 403);
  assert.equal((await boss.del(`/api/admin/server-backups/${backups[0].name}`)).status, 204);
  assert.equal((await boss.del(`/api/admin/server-backups/${backups[0].name}`)).status, 404);
  assert.equal((await boss.get('/api/admin/server-backups')).body.backups.length, KEEP_SERVER_BACKUPS - 1);

  const { entries } = (await boss.get('/api/admin/log')).body;
  assert.deepEqual(entries.map((one) => one.action).filter((action) => action.startsWith('backup')),
    ['backup-delete', ...Array(KEEP_SERVER_BACKUPS + 1).fill('backup')]);
});

test('one server backup at a time, and one cut short is never listed and is cleared away', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-server-backups-'));
  const picturesDir = path.join(dir, 'no pictures yet');
  const db = openDb(':memory:');
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(dir, 'helios-2026-01-01-000000.partial'));
  fs.mkdirSync(path.join(dir, 'helios-2026-01-02-000000'));

  const backups = serverBackups({ db, dir, picturesDir });
  const [first, second] = await Promise.allSettled([backups.make(), backups.make()]);
  assert.equal(first.status, 'fulfilled');
  assert.deepEqual([second.status, second.reason.status], ['rejected', 409]);
  assert.equal(backups.isRunning, false);
  // Without pictures there is only the database.
  assert.deepEqual(fs.readdirSync(path.join(dir, first.value.name)).sort(), ['about.json', 'helios.db']);
  assert.deepEqual((await backups.list()).map((one) => one.name), [first.value.name]);
  assert.ok(!fs.existsSync(path.join(dir, 'helios-2026-01-01-000000.partial')));
});
