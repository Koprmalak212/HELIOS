import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { MAX_MANUAL } from '../src/server/backups.js';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

const DAY = 86_400_000;

/** A crew with a clock the test can move, and three stars. */
async function started(t, options = {}) {
  const clock = { at: Date.parse('2026-12-17T09:00:00Z') };
  const crew = await crewed(t, { now: () => new Date(clock.at), ...options });
  const idOf = (name) => crew.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);
  const stars = crew.tree.addAll(crew.galaxy, idOf('editor'), [
    { path: ['Moons'], title: 'Titan', body: 'A moon of [[Saturn]]' }, { path: [], title: 'Saturn', body: 'Has #rings' }, { path: [], title: 'Empty', body: '' },
  ]);
  const list = async (user = crew.editor) => (await user.get(`${crew.at}/backups`)).body.backups;
  const write = (star, text) => crew.editor.put(`${crew.at}/stars/${star}/text`, text, { 'Content-Type': 'text/markdown' });
  const pieces = (galaxy = crew.galaxy) => crew.db.prepare('SELECT count(*) FROM backup_pieces WHERE galaxy_id = ?').pluck().get(galaxy);
  return { ...crew, clock, idOf, stars, list, write, pieces };
}

test('a backup made by hand says what it is called, who made it and how much is in it', async (t) => {
  const { editor, viewer, outsider, owner, at, list, clock } = await started(t);
  const made = await editor.post(`${at}/backups`, { name: '  Before the   big tidy ' });
  assert.equal(made.status, 201);
  const at17 = new Date(clock.at).toISOString();
  assert.deepEqual(made.body.backup, { id: made.body.backup.id, kind: 'manual', name: 'Before the big tidy', reason: null, stars: 3, madeAt: at17, seenAt: at17, madeBy: 'editor' });
  assert.deepEqual(await list(), [made.body.backup]);
  assert.equal((await editor.post(`${at}/backups`, {})).body.backup.name, null);
  assert.equal((await editor.post(`${at}/backups`, { name: 'x'.repeat(81) })).status, 400);
  assert.ok((await owner.get(`${at}/backups`)).body.bytes > 0);

  for (const [person, status] of [[viewer, 403], [outsider, 404]]) {
    assert.equal((await person.get(`${at}/backups`)).status, status);
    assert.equal((await person.post(`${at}/backups`, {})).status, status);
    assert.equal((await person.del(`${at}/backups/${made.body.backup.id}`)).status, status);
  }
  assert.equal((await editor.del(`${at}/backups/${made.body.backup.id}`)).status, 403);
  assert.equal((await owner.del(`${at}/backups/${made.body.backup.id}`)).status, 204);
  assert.equal((await owner.del(`${at}/backups/${made.body.backup.id}`)).status, 404);
  assert.equal((await list()).length, 1);
});

test('each galaxy with stars gets one backup a day, and none when nothing changed', async (t) => {
  const { makeBackups, clock, list, write, stars, pieces, elsewhere, db } = await started(t);
  assert.equal(await makeBackups(), 1);
  assert.equal(db.prepare('SELECT count(*) FROM backups WHERE galaxy_id = ?').pluck().get(elsewhere), 0, 'an empty galaxy needs none');
  const [first] = await list();
  assert.deepEqual([first.kind, first.name, first.madeBy, first.stars], ['auto', null, null, 3]);
  assert.equal(await makeBackups(), 0, 'one a day');
  await write(stars[1], 'Has many #rings');
  clock.at += 3 * 3_600_000;
  assert.equal(await makeBackups(), 0, 'also when something changed');

  clock.at += DAY;
  const before = pieces();
  assert.equal(await makeBackups(), 1);
  // The new text, the version of before, its shelf and the contents. Not the other stars.
  assert.ok(pieces() - before <= 4, `${pieces() - before} new pieces`);
  clock.at += DAY;
  assert.equal(await makeBackups(), 0);
  const after = await list();
  assert.equal(after.length, 2);
  assert.equal(after[0].seenAt, new Date(clock.at).toISOString(), 'nothing changed until now');
  assert.equal(after[0].madeAt, new Date(clock.at - DAY).toISOString());
});

test('daily backups stay 30 days, then one a week for a year, and the newest always', async (t) => {
  const { makeBackups, clock, list, write, stars, editor, at } = await started(t);
  await editor.post(`${at}/backups`, { name: 'Stays' });
  const start = clock.at;
  for (let day = 0; day < 60; day += 1) {
    clock.at = start + day * DAY;
    await write(stars[1], `Day ${day}`);
    await makeBackups();
  }
  const auto = async () => (await list()).filter((one) => one.kind === 'auto').map((one) => Math.round((clock.at - Date.parse(one.seenAt)) / DAY));
  const ages = await auto();
  assert.deepEqual(ages.slice(0, 31), Array.from({ length: 31 }, (_, i) => i));
  const weekly = ages.slice(31);
  assert.ok(weekly.length >= 4 && weekly.length <= 5, String(weekly));
  // The first is of a week that is not older than 30 days as a whole yet.
  assert.ok(weekly[1] - weekly[0] <= 7);
  for (let i = 2; i < weekly.length; i += 1) assert.equal(weekly[i] - weekly[i - 1], 7);

  clock.at = start + 59 * DAY + 400 * DAY;
  await makeBackups();
  // Nothing changed all that time, so the newest one is of today, and the others are too old.
  assert.deepEqual(await auto(), [0]);
  assert.equal((await list()).filter((one) => one.name === 'Stays').length, 1);
});

test('removing a backup takes only what no other backup needs', async (t) => {
  const { owner, at, write, stars, pieces, list } = await started(t);
  const make = async (name) => (await owner.post(`${at}/backups`, { name })).body.backup.id;
  const first = await make('First');
  const before = pieces();
  await write(stars[1], 'Only in the second');
  const second = await make('Second');
  assert.ok(pieces() > before);
  await owner.del(`${at}/backups/${second}`);
  assert.equal(pieces(), before);
  assert.equal((await list()).length, 1);
  await owner.del(`${at}/backups/${first}`);
  assert.equal(pieces(), 0);
  assert.equal((await owner.get(`${at}/backups`)).body.bytes, 0);
});

test('a picture stays as long as a backup needs it', async (t) => {
  const { base, db, editor, owner, at, galaxy, write, stars, picturesDir, cleanPictures, clock } = await started(t);
  const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#c33' } }).png().toBuffer();
  const response = await fetch(`${base}${at}/pictures`, { method: 'POST', headers: { cookie: editor.cookie, 'content-type': 'image/png' }, body: png });
  const { name } = await response.json();
  await write(stars[1], `![Red](pictures/${name})`);
  const { id } = (await owner.post(`${at}/backups`, {})).body.backup;
  await write(stars[1], 'No picture any more');
  db.prepare('DELETE FROM star_versions').run();
  clock.at += 3 * DAY;
  await cleanPictures();
  const file = path.join(picturesDir, String(galaxy), name);
  assert.ok(fs.existsSync(file));
  await owner.del(`${at}/backups/${id}`);
  await cleanPictures();
  assert.equal(fs.existsSync(file), false);
});

test('nothing in a backup gives anybody access, and no settings of plugins are in it', async (t) => {
  const { db, owner, editor, viewer, at, galaxy, stars, makeBackups } = await started(t);
  await owner.post(`${at}/invites`, { email: 'late@example.com', role: 'editor' });
  await owner.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: null, password: 'correct horse' });
  await owner.post(`${at}/webhooks`, { url: 'https://example.com/hook-address' });
  await owner.post(`${at}/public-links`, { star: stars[0] });
  await editor.post(`${at}/stars/${stars[0]}/comments`, { body: 'Is this right?' });
  db.prepare(`INSERT INTO plugins (galaxy_id, key, name, version, author, about, permissions, manifest, code, hash, settings, added_at)
    VALUES (?, 'counter', 'Counter', '1.0.0', 'Ada', '', '[]', '{}', 'the code', 'x', '{"key":"secret-of-a-site"}', '2026-12-17')`).run(galaxy);
  await makeBackups();
  const everything = db.prepare('SELECT data FROM backup_pieces').pluck().all().map((data) => zlib.inflateRawSync(data).toString()).join('\n');
  assert.match(everything, /A moon of/);
  assert.match(everything, /Is this right\?/);
  assert.match(everything, /the code/);
  const secrets = [
    ...db.prepare('SELECT token FROM invites UNION ALL SELECT token FROM public_links UNION ALL SELECT secret FROM webhooks UNION ALL SELECT token_hash FROM api_tokens').pluck().all(),
    'secret-of-a-site', 'hook-address', '@example.com', 'Script', 'viewer',
  ];
  assert.equal(secrets.length, 9);
  for (const secret of secrets) assert.equal(everything.includes(secret), false, secret);
  assert.ok(viewer);
});

test('a galaxy keeps at most 50 backups made by hand', async (t) => {
  const { db, owner, at, galaxy } = await started(t);
  const { id } = (await owner.post(`${at}/backups`, {})).body.backup;
  const copy = db.prepare("INSERT INTO backups (galaxy_id, kind, contents, stars, made_at, seen_at) SELECT galaxy_id, 'manual', contents, stars, made_at, seen_at FROM backups WHERE id = ?");
  for (let i = 1; i < MAX_MANUAL; i += 1) copy.run(id);
  const refused = await owner.post(`${at}/backups`, {});
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /at most 50/);
  await owner.del(`${at}/backups/${id}`);
  assert.equal((await owner.post(`${at}/backups`, {})).status, 201);
  assert.ok(galaxy);
});

test('a backup has what was typed a moment ago', async (t) => {
  const { base, db, editor, owner, galaxy, at, stars } = await started(t);
  const [tab, other] = [await connect(base, editor, galaxy), await connect(base, owner, galaxy)];
  const there = await other.open(stars[1]);
  (await tab.open(stars[1])).text.insert(0, 'Typed just now. ');
  await other.until(() => there.text.toString().startsWith('Typed'), 'the typing');
  await owner.post(`${at}/backups`, {});
  const texts = db.prepare('SELECT data FROM backup_pieces').pluck().all().map((data) => zlib.inflateRawSync(data).toString());
  assert.ok(texts.includes('Typed just now. Has #rings'));
});

test('when one galaxy cannot be backed up, the next one still is', async (t) => {
  const { db, makeBackups, tree, elsewhere, idOf, galaxy } = await started(t);
  t.mock.method(console, 'warn', () => {});
  tree.addAll(elsewhere, idOf('outsider'), [{ path: [], title: 'Fine', body: 'Fine' }]);
  // Something is wrong in the first one: its last backup names a piece that is not there.
  db.prepare("INSERT INTO backups (galaxy_id, kind, contents, stars, made_at, seen_at) VALUES (?, 'manual', 'gone', 1, '2026-12-01', '2026-12-01')").run(galaxy);
  assert.equal(await makeBackups(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM backups WHERE galaxy_id = ? AND kind = 'auto'").pluck().get(elsewhere), 1);
  assert.equal(console.warn.mock.callCount(), 1);
});

test('two backups at once wait for each other, and a deleted galaxy gets none', async (t) => {
  const { owner, editor, at, list, makeBackups, db } = await started(t);
  const made = await Promise.all([owner.post(`${at}/backups`, { name: 'One' }), editor.post(`${at}/backups`, { name: 'Two' }), makeBackups(), makeBackups()]);
  assert.deepEqual(made.map((one) => one.status ?? one), [201, 201, 1, 1]);
  assert.equal((await list()).length, 3);
  await owner.del(at);
  assert.equal(await makeBackups(), 0);
  assert.equal(db.prepare('SELECT count(*) FROM backups').pluck().get(), 3, 'they wait with the galaxy');
});

test('every change is in the next backup: text, history, name, place, comments and a star that goes', async (t) => {
  const { db, owner, editor, at, stars, galaxy } = await started(t);
  const contents = async () => {
    const { id } = (await owner.post(`${at}/backups`, {})).body.backup;
    return db.prepare('SELECT contents FROM backups WHERE id = ?').pluck().get(id);
  };
  const seen = [await contents()];
  assert.equal(await contents(), seen[0], 'nothing changed');
  const changes = {
    text: () => editor.put(`${at}/stars/${stars[1]}/text`, 'New', { 'Content-Type': 'text/markdown' }),
    version: () => editor.post(`${at}/stars/${stars[0]}/versions`),
    title: () => editor.put(`${at}/stars/${stars[1]}`, { title: 'Saturnus', sectorId: null }),
    comment: () => editor.post(`${at}/stars/${stars[2]}/comments`, { body: 'Empty?' }),
    resolve: () => editor.post(`${at}/comments/1/resolve`),
    sector: () => editor.post(`${at}/sectors`, { name: 'New place', parentId: null }),
    template: () => editor.post(`${at}/templates`, { name: 'Meeting', body: '# Meeting' }),
    daily: () => editor.put(`${at}/daily/settings`, { template: '# Today', carryOver: false }),
    week: () => editor.put(`${at}/templates/week`, { template: '# Week' }),
    constellation: () => editor.post(`${at}/constellations`, { name: 'Pair', stars: [stars[0], stars[1]] }),
    theme: () => owner.put(`${at}/theme`, { theme: 'aurora' }),
    star: () => editor.del(`${at}/stars/${stars[2]}`),
  };
  for (const [what, change] of Object.entries(changes)) {
    const { status, body } = await change();
    assert.ok(status < 300, `${what}: ${status} ${JSON.stringify(body)}`);
    seen.push(await contents());
    assert.equal(new Set(seen).size, seen.length, what);
  }
  assert.ok(galaxy);
});
