import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import sharp from 'sharp';
import { crewed, signUp, startApp } from './helpers.js';

const CSS = { 'Content-Type': 'text/css' };
const MARKDOWN = { 'Content-Type': 'text/markdown' };
const PLUGIN = { 'Content-Type': 'application/vnd.helios.plugin' };

/** A galaxy with something of everything in it. */
async function started(t, options = {}) {
  const crew = await crewed(t, options);
  const { base, db, owner, editor, at, galaxy } = crew;
  const idOf = (name) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);
  const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#f80' } }).png().toBuffer();
  const sent = await fetch(`${base}${at}/pictures?name=a.png`, { method: 'POST', headers: { 'Content-Type': 'image/png', cookie: editor.cookie }, body: bytes });
  const { name: picture } = await sent.json();
  const [saturn, titan, empty] = crew.tree.addAll(galaxy, idOf('editor'), [
    { path: [], title: 'Saturn', body: `See [[Moons/Titan]] #ringed\n\n![a](pictures/${picture})` },
    { path: ['Moons'], title: 'Titan', body: 'Orange haze' },
    { path: ['Moons', 'Señal 日本'], title: 'Ünïque — 星', body: '' },
  ]);
  await editor.post(`${at}/stars/${titan}/versions`);
  await owner.put(`${at}/stars/${titan}/text`, 'Orange haze, and lakes', MARKDOWN);
  await owner.post(`${at}/stars/${titan}/versions`);
  const thread = (await editor.post(`${at}/stars/${titan}/comments`, { body: 'Why orange?', quote: 'Orange haze' })).body.comment;
  await owner.post(`${at}/stars/${titan}/comments`, { body: 'Tholins', parentId: thread.id });
  await editor.post(`${at}/templates`, { name: 'Meeting', body: '# Meeting' });
  await editor.put(`${at}/templates/week`, { template: '# Week' });
  await editor.put(`${at}/daily/settings`, { template: '# Day', carryOver: true });
  await editor.post(`${at}/constellations`, { name: 'Pair', stars: [saturn, titan] });
  await owner.put(`${at}/theme`, { theme: 'mars' });
  await owner.post(`${at}/styles?kind=snippet&name=Wide`, 'p { color: red }', CSS);
  const plugin = { manifest: JSON.stringify({ id: 'counter', name: 'Counter', version: '1.0.0', author: 'Ada', description: 'Counts.' }), code: 'one()', permissions: ['read'] };
  const { plugins } = (await owner.post(`${at}/plugins`, JSON.stringify(plugin), PLUGIN)).body;
  await owner.put(`${at}/plugins/${plugins[0].id}/settings`, { settings: { key: 'secret-of-a-site' } });
  return { ...crew, idOf, saturn, titan, empty, picture };
}

async function download({ base, at }, user, which = 'now', headers = {}) {
  const response = await fetch(`${base}${at}/backups/${which}/file`, { headers: { cookie: user.cookie, ...headers } });
  return { status: response.status, headers: response.headers, zip: new Uint8Array(await response.arrayBuffer()) };
}
async function upload(base, user, zip) {
  const response = await fetch(`${base}/api/galaxies/from-file`, { method: 'POST', headers: { 'Content-Type': 'application/zip', cookie: user.cookie }, body: zip });
  return { status: response.status, body: await response.json() };
}
/** Unpacks a backup, lets `change` at its files and its backup.json, and packs it again. */
function changed(zip, change) {
  const files = unzipSync(zip);
  const details = JSON.parse(strFromU8(files['backup.json']));
  const result = change(details, files) ?? details;
  files['backup.json'] = typeof result === 'string' ? strToU8(result) : strToU8(JSON.stringify(result));
  return zipSync(files, { level: 1 });
}
// A folder of its own: other tests run at the same time, and have files of backups on their way too.
process.env.TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-files-'));
process.env.TMPDIR = process.env.TEMP;
after(() => fs.rmSync(process.env.TEMP, { recursive: true, force: true }));
const temporary = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('helios-backup-'));
const tables = ['galaxies', 'stars', 'sectors', 'comments', 'star_versions', 'pictures', 'crew', 'templates', 'styles', 'plugins'];
const counts = (db) => tables.map((table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get());

/** A galaxy in words that do not depend on its numbers. */
function inWords(db, galaxy) {
  const all = (sql) => db.prepare(sql).raw().all({ galaxy });
  return {
    sectors: all(`WITH RECURSIVE p(id, path) AS (SELECT id, name FROM sectors WHERE galaxy_id = @galaxy AND parent_id IS NULL
      UNION ALL SELECT s.id, p.path || '/' || s.name FROM sectors s JOIN p ON s.parent_id = p.id) SELECT path FROM p ORDER BY path`),
    stars: all('SELECT s.title, c.name, s.body, s.created_at, s.updated_at FROM stars s LEFT JOIN sectors c ON c.id = s.sector_id WHERE s.galaxy_id = @galaxy ORDER BY s.title'),
    links: all('SELECT f.title, l.target, t.title FROM star_links l JOIN stars f ON f.id = l.from_id LEFT JOIN stars t ON t.id = l.to_id WHERE f.galaxy_id = @galaxy ORDER BY 1, 2'),
    versions: all('SELECT s.title, v.title, v.body, v.reason, v.saved_at FROM star_versions v JOIN stars s ON s.id = v.star_id WHERE s.galaxy_id = @galaxy ORDER BY s.title, v.id'),
    comments: all('SELECT s.title, c.body, c.quote, p.body, c.created_at FROM comments c JOIN stars s ON s.id = c.star_id LEFT JOIN comments p ON p.id = c.parent_id WHERE c.galaxy_id = @galaxy ORDER BY c.id'),
    templates: all('SELECT name, body FROM templates WHERE galaxy_id = @galaxy ORDER BY name'),
    periods: all('SELECT period, template FROM period_templates WHERE galaxy_id = @galaxy ORDER BY period'),
    daily: all('SELECT template, carry_over FROM daily_settings WHERE galaxy_id = @galaxy'),
    constellations: all(`SELECT c.name, (SELECT group_concat(s.title) FROM json_each(c.stars) e JOIN stars s ON s.id = e.value) FROM constellations c WHERE c.galaxy_id = @galaxy ORDER BY 1`),
    styles: all('SELECT kind, name, css, hash, is_on FROM styles WHERE galaxy_id = @galaxy ORDER BY name'),
    plugins: all('SELECT key, name, version, author, about, permissions, hosts, manifest, code, hash FROM plugins WHERE galaxy_id = @galaxy ORDER BY key'),
    pictures: all('SELECT name FROM pictures WHERE galaxy_id = @galaxy'),
    theme: all('SELECT theme FROM galaxies WHERE id = @galaxy'),
  };
}

test('a backup goes out as a file and comes in on another server as the same galaxy', async (t) => {
  const crew = await started(t);
  const { status, headers, zip } = await download(crew, crew.editor);
  assert.equal(status, 200);
  assert.match(headers.get('content-disposition'), /Secret galaxy backup \d{4}-\d{2}-\d{2}\.zip/);
  assert.equal(headers.get('content-type'), 'application/zip');

  const files = unzipSync(zip);
  assert.equal(strFromU8(files['notes/Moons/Titan.md']), 'Orange haze, and lakes');
  assert.equal(strFromU8(files['notes/Moons/Señal 日本/Ünïque — 星.md']), '');
  assert.ok(files[`pictures/${crew.picture}`]);
  assert.match(strFromU8(files['READ ME.txt']), /backup of the galaxy "Secret galaxy"[\s\S]*3 stars/);

  const other = await startApp(t);
  const ada = await signUp(other.base, 'ada');
  const { status: made, body } = await upload(other.base, ada, zip);
  assert.equal(made, 201, JSON.stringify(body));
  assert.deepEqual([body.galaxy.name, body.galaxy.role, body.leftOut, body.leftOutCount], ['Secret galaxy', 'owner', [], 0]);
  const words = inWords(crew.db, crew.galaxy);
  for (const [part, rows] of Object.entries(words)) assert.ok(rows.length, `the test has ${part}`);
  assert.deepEqual(inWords(other.db, body.galaxy.id), words);

  const there = `/api/galaxies/${body.galaxy.id}`;
  const titan = (await ada.get(there)).body.stars.find((star) => star.title === 'Titan').id;
  const { threads } = (await ada.get(`${there}/stars/${titan}/comments`)).body;
  assert.deepEqual([threads[0].author.name, threads[0].author.isFromBackup, threads[0].replies[0].author.name], ['editor', true, 'owner']);
  const { versions } = (await ada.get(`${there}/stars/${titan}/versions`)).body;
  assert.ok(versions.some((version) => version.people.includes('editor (from a backup)')));
  assert.deepEqual(other.db.prepare('SELECT is_on, settings FROM plugins').raw().all(), [[0, 'null']]);
  const shown = await fetch(`${other.base}${there}/pictures/${crew.picture}`, { headers: { cookie: ada.cookie } });
  assert.equal((await sharp(Buffer.from(await shown.arrayBuffer())).metadata()).width, 40);
  assert.deepEqual(temporary(), []);
});

test('an older backup can be sent too, for editors and owners only', async (t) => {
  const crew = await started(t);
  const { owner, editor, viewer, outsider, at, titan } = crew;
  const { id } = (await owner.post(`${at}/backups`, { name: 'A' })).body.backup;
  await editor.put(`${at}/stars/${titan}/text`, 'Later', MARKDOWN);
  const { zip } = await download(crew, editor, id);
  assert.equal(strFromU8(unzipSync(zip)['notes/Moons/Titan.md']), 'Orange haze, and lakes');
  for (const which of [id, 'now']) {
    assert.equal((await download(crew, viewer, which)).status, 403);
    assert.equal((await download(crew, outsider, which)).status, 404);
  }
  assert.equal((await download(crew, owner, id + 50)).status, 404);
});

test('nothing in the file lets anybody in or says who somebody is besides their name', async (t) => {
  const crew = await started(t);
  const { owner, at, galaxy } = crew;
  const token = (await owner.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: 90, password: 'correct horse' })).body.secret;
  const invite = (await owner.post(`${at}/invites`, { email: 'guest@example.com', role: 'editor' })).body.invite.token;
  const { zip } = await download(crew, owner);
  const files = Object.entries(unzipSync(zip)).filter(([name]) => !name.startsWith('pictures/')).map(([, bytes]) => strFromU8(bytes)).join('\n');
  for (const secret of ['example.com', 'secret-of-a-site', token, invite, 'author_id', 'viewer']) assert.ok(!files.includes(secret), secret);
  const { stars } = JSON.parse(strFromU8(unzipSync(zip)['backup.json']));
  const people = stars.flatMap((star) => [star.createdBy, star.updatedBy, ...star.comments.map((comment) => comment.author)]);
  assert.ok(people.every((one) => typeof one === 'string'));
});

test('who has the last one hears that nothing changed', async (t) => {
  const crew = await started(t);
  const { editor, owner, at, titan } = crew;
  const tag = (await download(crew, owner)).headers.get('etag');
  assert.ok(tag);
  const again = await download(crew, owner, 'now', { 'If-None-Match': tag });
  assert.deepEqual([again.status, again.zip.length], [304, 0]);
  await editor.put(`${at}/stars/${titan}/text`, 'Other', MARKDOWN);
  const next = await download(crew, owner, 'now', { 'If-None-Match': tag });
  assert.equal(next.status, 200);
  assert.notEqual(next.headers.get('etag'), tag);
});

test('a file that cannot be right is refused in plain words, and nothing of it stays', async (t) => {
  const crew = await started(t);
  const { base, db, owner, picturesDir } = crew;
  const { zip } = await download(crew, owner);
  const before = counts(db);
  const folders = fs.readdirSync(picturesDir);
  const cases = {
    'another zip': [zipSync({ 'a.md': strToU8('Hi') }), /not a backup of HELIOS/],
    'another backup.json': [zipSync({ 'backup.json': strToU8('{"format":"other"}') }), /not a backup of HELIOS/],
    'no zip': [strToU8('Hello, this is text that goes on for a while.'), /not a zip file/],
    'half a zip': [zip.slice(0, zip.length / 2), /not a zip file/],
    'a newer version': [changed(zip, (details) => ({ ...details, version: 2 })), /newer version/],
    'no JSON': [changed(zip, () => '{"format":'), /damaged/],
    'JSON of something else': [changed(zip, () => 'null'), /not a backup of HELIOS/],
    'a star without its note': [changed(zip, (details, files) => { delete files['notes/Moons/Titan.md']; }), /damaged/],
    'a star without history': [changed(zip, (details, files) => { delete files['history/1.json']; }), /damaged|not a zip/],
    'history of another star': [changed(zip, (details, files) => { files['history/1.json'] = strToU8('[{"star":999,"text":"x"}]'); }), /damaged/],
    'a sector in a circle': [changed(zip, (details) => { details.sectors[0].parent = details.sectors[1].id; }), /damaged/],
    'a sector in nothing': [changed(zip, (details) => { details.sectors[0].parent = 999; }), /damaged/],
    'two sectors with one number': [changed(zip, (details) => { details.sectors[1].id = details.sectors[0].id; }), /damaged/],
    'a star in a sector that is not there': [changed(zip, (details) => { details.stars[0].sector = 999; }), /damaged/],
    'two stars with one number': [changed(zip, (details) => { details.stars[1].id = details.stars[0].id; }), /damaged/],
    'a list that is none': [changed(zip, (details) => { details.stars = { length: 1 }; }), /damaged/],
    'a text that is not UTF-8': [changed(zip, (details, files) => { files['notes/Moons/Titan.md'] = new Uint8Array([0xff, 0xfe, 0x41]); }), /damaged/],
    'a path out of the folder': [changed(zip, (details) => { details.stars[0].file = '../../../etc/passwd'; }), /damaged/],
    nothing: [new Uint8Array(), /Choose the file/],
  };
  for (const [what, [bytes, words]] of Object.entries(cases)) {
    const { status, body } = await upload(base, owner, bytes);
    assert.equal(status, 400, `${what}: ${JSON.stringify(body)}`);
    assert.match(body.error, words, what);
    assert.deepEqual(counts(db), before, what);
  }
  assert.deepEqual(fs.readdirSync(picturesDir), folders);
  assert.deepEqual(temporary(), []);
  assert.equal((await upload(base, owner, zip)).status, 201, 'the file itself is fine');
  assert.equal((await fetch(`${base}/api/galaxies/from-file`, { method: 'POST', body: zip })).status, 401);
});

test('what is only wrong in part is repaired or left out, and that is said', async (t) => {
  const crew = await started(t);
  const { base, db, owner, saturn, titan, picture } = crew;
  const { zip } = await download(crew, owner);
  const { status, body } = await upload(base, owner, changed(zip, (details, files) => {
    details.name = '  Nice\u0000   name ';
    details.theme = 'sun';
    details.stars.find((star) => star.id === saturn).title = 'CON';
    details.stars.find((star) => star.id === titan).createdAt = '2999-01-01T00:00:00Z';
    details.stars.find((star) => star.id === titan).updatedAt = 'yesterday';
    Object.assign(details.stars.find((star) => star.id === titan).comments[0], { author: 'x'.repeat(500), body: `${'y'.repeat(5000)}` });
    details.constellations.push({ name: 'Broken', stars: [saturn, 12345] }, { name: 'PAIR', stars: [saturn, titan] });
    details.styles.push({ kind: 'theme', name: 'No CSS', css: 'nothing', isOn: true });
    details.plugins.push({ manifest: '{"id":"../x"}', code: 'x', permissions: [], hosts: [] });
    details.plugins[0].permissions = ['read', 'root'];
    details.pictures.push('0123456789abcdef.png', '../../helios.db');
    files['pictures/0123456789abcdef.png'] = strToU8('not a picture');
  }));
  assert.equal(status, 201, JSON.stringify(body));
  assert.equal(body.galaxy.name, 'Nice name');
  assert.deepEqual(body.leftOut.sort(), ['the picture 0123456789abcdef.png', 'the plugin 2', 'the theme “No CSS”'].sort());
  const { id } = body.galaxy;
  const words = inWords(db, id);
  assert.ok(words.stars.some(([title]) => title === 'CON note'));
  const [, , , createdAt, updatedAt] = words.stars.find(([title]) => title === 'Titan');
  assert.ok(createdAt <= new Date().toISOString() && updatedAt <= new Date().toISOString());
  assert.deepEqual(words.constellations, [['Pair', 'CON note,Titan']]);
  assert.deepEqual(words.theme, [[null]]);
  assert.deepEqual(words.pictures, [[picture]]);
  assert.equal(words.comments[0][1].length, 4000);
  assert.equal(db.prepare('SELECT max(length(author_name)) FROM comments WHERE galaxy_id = ?').pluck().get(id), 80);
  assert.deepEqual(db.prepare('SELECT permissions FROM plugins WHERE galaxy_id = ?').pluck().all(id), ['["read"]']);
});

test('a file that was unpacked and packed again with its folder still works', async (t) => {
  const crew = await started(t);
  const { zip } = await download(crew, crew.owner);
  const again = zipSync(Object.fromEntries(Object.entries(unzipSync(zip)).map(([name, bytes]) => [`My backup/${name}`, bytes])));
  const { status, body } = await upload(crew.base, crew.owner, again);
  assert.equal(status, 201, JSON.stringify(body));
  assert.deepEqual(inWords(crew.db, body.galaxy.id), inWords(crew.db, crew.galaxy));
});

test('too large is refused before it is read, and while it is when nobody said how large it is', async (t) => {
  const { base, owner, db } = await started(t, { maxBackup: 100_000 });
  const before = counts(db);
  const { hostname, port } = new URL(base);
  const ask = (headers, body) => new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, path: '/api/galaxies/from-file', method: 'POST', headers: { cookie: owner.cookie, 'Content-Type': 'application/zip', ...headers } }, (response) => {
      let words = '';
      response.on('data', (chunk) => { words += chunk; });
      response.on('end', () => { request.destroy(); resolve({ status: response.statusCode, body: JSON.parse(words) }); });
    });
    request.on('error', (error) => { if (error.code !== 'ECONNRESET' && error.code !== 'EPIPE') reject(error); });
    body(request);
  });
  const said = await ask({ 'Content-Length': 5_000_000_000 }, (request) => request.flushHeaders());
  assert.equal(said.status, 413);
  assert.match(said.body.error, /at most/);
  const unsaid = await ask({}, (request) => { for (let i = 0; i < 20; i += 1) request.write(Buffer.alloc(10_000)); });
  assert.equal(unsaid.status, 413);
  assert.deepEqual(counts(db), before);
  assert.deepEqual(temporary(), []);
});

test('somebody who goes away while sending leaves nothing behind, and can try again', async (t) => {
  const crew = await started(t);
  const { base, db, owner } = crew;
  t.mock.method(console, 'error', () => {});
  const before = counts(db);
  const { hostname, port } = new URL(base);
  await new Promise((resolve) => {
    const request = http.request({ hostname, port, path: '/api/galaxies/from-file', method: 'POST', headers: { cookie: owner.cookie, 'Content-Length': 50_000 } });
    request.on('error', resolve);
    request.write(Buffer.alloc(10_000), () => setTimeout(() => request.destroy(new Error('Gone')), 50));
  });
  const { zip } = await download(crew, owner);
  for (let i = 0; i < 100 && temporary().length; i += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.deepEqual(temporary(), []);
  assert.deepEqual(counts(db), before);
  assert.equal(console.error.mock.callCount(), 0, 'nothing went wrong here');
  assert.equal((await upload(base, owner, zip)).status, 201);
});

/** A backup file with only what has to be in one. */
const fileWith = (details, files = {}) => zipSync({
  'backup.json': strToU8(JSON.stringify({
    format: 'helios-backup', version: 1, name: 'Made by hand', madeAt: '2026-12-17T09:00:00.000Z', theme: null, sectors: [], daily: null, periods: [],
    templates: [], constellations: [], styles: [], plugins: [], history: 0, pictures: [], stars: [], ...details,
  })),
  ...files,
}, { level: 1 });
const starCalled = (title, i) => ({ id: i + 1, sector: null, title, file: 'notes/a.md', createdAt: null, createdBy: null, updatedAt: null, updatedBy: null, comments: [] });

test('a small file made to keep the server busy does not', async (t) => {
  const { base } = await startApp(t);
  const ada = await signUp(base, 'ada');
  let last = performance.now();
  let stop = 0;
  const timer = setInterval(() => { stop = Math.max(stop, performance.now() - last); last = performance.now(); }, 5);
  t.after(() => clearInterval(timer));
  const note = { 'notes/a.md': strToU8('') };

  const sameName = await upload(base, ada, fileWith({ stars: Array.from({ length: 6000 }, (_, i) => starCalled('a', i)) }, note));
  assert.equal(sameName.status, 201, JSON.stringify(sameName.body));
  // The same first 114 letters, which is what stays when a number comes after it.
  const alike = Array.from({ length: 6000 }, (_, i) => starCalled(`${'b'.repeat(114)}${String(i >> 1).padStart(5, '0')}`, i));
  assert.equal((await upload(base, ada, fileWith({ stars: alike }, note))).status, 201);
  // Far more older texts of one star than stay.
  const older = `[${'{"star":1,"title":"a","text":""},'.repeat(150_000).slice(0, -1)}]`;
  const long = await upload(base, ada, fileWith({ history: 1, stars: [starCalled('a', 0)] }, { ...note, 'history/1.json': strToU8(older) }));
  assert.deepEqual([long.status, long.body.leftOut], [201, ['the oldest texts of “a”']]);
  const talked = { ...starCalled('a', 0), comments: Array.from({ length: 100_000 }, () => ({ body: 'x', parent: null })) };
  assert.equal((await upload(base, ada, fileWith({ stars: [talked] }, note))).status, 400);
  assert.ok(stop < 1500, `the server stood still for ${Math.round(stop)} ms`);

  const nested = Array.from({ length: 20_000 }, (_, i) => ({ id: i + 1, parent: i || null, name: 'a' }));
  const deep = await upload(base, ada, fileWith({ sectors: nested }));
  assert.deepEqual([deep.status, /damaged/.test(deep.body.error)], [400, true], JSON.stringify(deep.body));
  // Thousands of times as much memory as the file is large.
  const empties = zipSync({ 'backup.json': strToU8(`{"format":"helios-backup","version":1,"x":[${'{},'.repeat(8_000_000)}{}]}`) }, { level: 1 });
  const bomb = await upload(base, ada, empties);
  assert.deepEqual([bomb.status, /more in it/.test(bomb.body.error)], [400, true], JSON.stringify(bomb.body));
});

test('what HELIOS can hold it can take back: many comments, a very long text and a long history', async (t) => {
  const crew = await started(t);
  const { base, db, owner, galaxy, saturn, titan } = crew;
  const at = '2026-12-01T09:00:00.000Z';
  const comment = db.prepare('INSERT INTO comments (galaxy_id, star_id, body, created_at) VALUES (?, ?, ?, ?)');
  const version = db.prepare("INSERT INTO star_versions (star_id, title, body, reason, edited_by, saved_at) VALUES (?, 'Titan', ?, 'manual', '[]', ?)");
  db.transaction(() => {
    // More than somebody may add, as putting back can leave it.
    for (let i = 0; i < 620; i += 1) comment.run(galaxy, titan, `Comment ${i}`, at);
    for (let i = 0; i < 5200; i += 1) version.run(titan, `Text ${i}`, at);
    // Links that were written again can make a text longer than somebody may type.
    db.prepare('UPDATE stars SET body = body || ? WHERE id = ?').run('é'.repeat(2_100_000), saturn);
    version.run(saturn, 'é'.repeat(2_100_000), at);
  })();
  const { zip } = await download(crew, owner);
  const { status, body } = await upload(base, owner, zip);
  assert.equal(status, 201, JSON.stringify(body));
  assert.deepEqual(body.leftOut, []);
  assert.deepEqual(inWords(db, body.galaxy.id), inWords(db, galaxy));
});

test('a history that is absurd loses its oldest part, and that is said', async (t) => {
  const { base, db } = await startApp(t);
  const ada = await signUp(base, 'ada');
  const history = Array.from({ length: 20_050 }, (_, i) => ({ star: 1, title: 'a', reason: 'manual', savedAt: null, editedBy: [], text: `Text ${i}` }));
  const { status, body } = await upload(base, ada, fileWith({ history: 1, stars: [starCalled('a', 0)] }, { 'notes/a.md': strToU8(''), 'history/1.json': strToU8(JSON.stringify(history)) }));
  assert.equal(status, 201, JSON.stringify(body));
  assert.deepEqual(body.leftOut, ['the oldest texts of “a”']);
  assert.deepEqual(db.prepare('SELECT count(*), min(id), body FROM star_versions').raw().get().toSpliced(1, 1), [20_000, 'Text 50']);
});

test('a file with more stars than fit in a galaxy is refused', async (t) => {
  const crew = await started(t);
  const { zip } = await download(crew, crew.owner);
  const small = await startApp(t, { maxStars: 2 });
  const ada = await signUp(small.base, 'ada');
  const { status, body } = await upload(small.base, ada, zip);
  assert.equal(status, 400);
  assert.match(body.error, /at most 2 stars/);
});

test('when a piece of it is missing the download fails instead of looking complete', async (t) => {
  const crew = await started(t);
  const { db, owner, at, galaxy } = crew;
  const { id } = (await owner.post(`${at}/backups`, {})).body.backup;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  db.prepare('DELETE FROM backup_pieces WHERE galaxy_id = ? AND id = (SELECT min(id) FROM backup_pieces WHERE galaxy_id = ?)').run(galaxy, galaxy);
  await assert.rejects(download(crew, owner, id));
});
