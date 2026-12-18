import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { render } from '../src/shared/markdown.js';
import { fileKindOf } from '../src/server/pictures.js';
import { crewed, signUp, startApp } from './helpers.js';

// PDF, sound and Office documents in notes, next to pictures: see src/server/pictures.js.

const pdf = (words = 'Minutes') => Buffer.from(`%PDF-1.4\n1 0 obj << /Title (${words}) >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`);
const wav = () => {
  const bytes = Buffer.alloc(48);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(40, 4);
  bytes.write('WAVEfmt ', 8, 'latin1');
  return bytes;
};
const mp3 = () => Buffer.concat([Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'latin1'), Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(32)]);
const bareMp3 = () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(32)]);
const ogg = () => Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(40)]);
const m4a = () => Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A \u0000\u0000\u0000\u0000M4A isom', 'latin1'), Buffer.alloc(16)]);
const office = (inside) => Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), [inside]: strToU8('<x/>') }));

async function upload({ base, at }, user, bytes, type, name) {
  const response = await fetch(`${base}${at}/pictures?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': type, cookie: user.cookie }, body: bytes });
  return { status: response.status, body: await response.json() };
}

async function fetchFile({ base, at }, user, name, query = '') {
  const response = await fetch(`${base}${at}/pictures/${name}${query}`, { headers: { cookie: user.cookie } });
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
}

const idOf = (db, name) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);

test('what a file is, its first bytes say: a page or a drawing with a script is never one of them', () => {
  assert.equal(fileKindOf(pdf()), 'pdf');
  assert.equal(fileKindOf(wav()), 'wav');
  assert.equal(fileKindOf(mp3()), 'mp3');
  assert.equal(fileKindOf(bareMp3()), 'mp3');
  assert.equal(fileKindOf(ogg()), 'ogg');
  assert.equal(fileKindOf(m4a()), 'm4a');
  assert.equal(fileKindOf(office('word/document.xml')), 'docx');
  assert.equal(fileKindOf(office('xl/workbook.xml')), 'xlsx');
  assert.equal(fileKindOf(office('ppt/presentation.xml')), 'pptx');
  assert.equal(fileKindOf(Buffer.from(zipSync({ 'notes.txt': strToU8('a plain zip') }))), null);
  assert.equal(fileKindOf(Buffer.from('<!doctype html><script>alert(1)</script> %PDF-1.4')), null);
  assert.equal(fileKindOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  // A JPEG also starts with 0xff, and is not a sound.
  assert.equal(fileKindOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), null);
});

test('an editor adds a PDF, a sound and a Word document, and the crew opens or saves them', async (t) => {
  const crew = await crewed(t);
  const { editor, viewer, outsider } = crew;
  const minutes = await upload(crew, editor, pdf(), 'application/pdf', 'Minutes May.pdf');
  assert.equal(minutes.status, 201, JSON.stringify(minutes.body));
  assert.match(minutes.body.name, /^[0-9a-f]{16}\.pdf$/);
  assert.equal(minutes.body.markdown, `![Minutes May.pdf](pictures/${minutes.body.name})`);

  const shown = await fetchFile(crew, viewer, minutes.body.name);
  assert.equal(shown.status, 200);
  assert.deepEqual(shown.bytes, pdf(), 'kept as it is');
  assert.equal(shown.headers.get('content-type'), 'application/pdf');
  assert.equal(shown.headers.get('x-content-type-options'), 'nosniff');
  assert.match(shown.headers.get('content-disposition'), /^inline/);
  assert.match(shown.headers.get('content-security-policy'), /default-src 'none'/);
  const saved = await fetchFile(crew, viewer, minutes.body.name, '?download=1');
  assert.equal(saved.headers.get('content-disposition'), 'attachment');

  // What the browser says it is does not count.
  const sound = await upload(crew, editor, wav(), 'application/octet-stream', 'Interview.wav');
  assert.match(sound.body.name, /\.wav$/);
  const played = await fetchFile(crew, viewer, sound.body.name);
  assert.equal(played.headers.get('content-type'), 'audio/wav');
  assert.match(played.headers.get('content-disposition'), /^inline/);
  assert.match(played.headers.get('content-security-policy'), /sandbox/);

  const word = await upload(crew, editor, office('word/document.xml'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Plan.docx');
  assert.match(word.body.name, /\.docx$/);
  const document = await fetchFile(crew, viewer, word.body.name);
  assert.equal(document.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(document.headers.get('content-disposition'), 'attachment', 'never opened in the browser');

  assert.equal((await fetchFile(crew, outsider, minutes.body.name)).status, 404);
  assert.equal((await upload(crew, viewer, pdf('x'), 'application/pdf', 'x.pdf')).status, 403);
  // The same file again is kept once.
  assert.equal((await upload(crew, crew.owner, pdf(), 'application/pdf', 'Copy.pdf')).body.name, minutes.body.name);
});

test('only those kinds are taken, a file up to 20 MB and a picture up to 5 MB', async (t) => {
  const crew = await crewed(t);
  const { editor } = crew;
  for (const [bytes, type] of [
    [Buffer.from('<!doctype html><script>alert(1)</script>'), 'application/pdf'],
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml'],
    [Buffer.from(zipSync({ 'evil.html': strToU8('<script>alert(1)</script>') })), 'application/zip'],
    [Buffer.from('MZ\u0090\u0000 a program'), 'application/octet-stream'],
  ]) {
    const refused = await upload(crew, editor, bytes, type, 'file');
    assert.equal(refused.status, 400, type);
    assert.match(refused.body.error, /PDF, Word, Excel, PowerPoint, MP3, M4A, Ogg or WAV/);
  }
  const large = Buffer.concat([pdf(), Buffer.alloc(6 * 1024 * 1024)]);
  assert.equal((await upload(crew, editor, large, 'application/pdf', 'Large.pdf')).status, 201, 'larger than a picture may be');
  const tooLarge = await upload(crew, editor, Buffer.concat([pdf(), Buffer.alloc(20 * 1024 * 1024)]), 'application/pdf', 'Huge.pdf');
  assert.equal(tooLarge.status, 413);
  assert.equal((await upload(crew, editor, Buffer.alloc(5 * 1024 * 1024 + 1, 1), 'image/png', 'big.png')).status, 413);
});

test('a file in use is kept, also when only the history has it, and an unused one goes after a day', async (t) => {
  let clock = new Date('2026-12-01T10:00:00Z');
  const crew = await crewed(t, { now: () => clock });
  const { owner, editor, at, db } = crew;
  const [inText, inVersion, unused] = await Promise.all([pdf('a'), pdf('b'), pdf('c')].map(async (bytes, i) => (await upload(crew, editor, bytes, 'application/pdf', `${i}.pdf`)).body.name));
  const [, versioned] = crew.tree.addAll(crew.galaxy, idOf(db, 'owner'), [
    { path: [], title: 'Kept', body: `![a.pdf](pictures/${inText})` },
    { path: [], title: 'Versioned', body: `See [the minutes](pictures/${inVersion})` },
  ]);
  await owner.post(`${at}/stars/${versioned}/versions`);
  db.prepare('UPDATE stars SET body = ? WHERE id = ?').run('No file any more', versioned);

  clock = new Date('2026-12-02T11:00:00Z');
  assert.equal(await crew.cleanPictures(), 1);
  assert.deepEqual(db.prepare('SELECT name FROM pictures ORDER BY name').pluck().all(), [inText, inVersion].sort());
  assert.equal((await fetchFile(crew, editor, unused)).status, 404);
});

test('files go along in backups, in a backup file, in an export, and come in from an Obsidian vault', async (t) => {
  const crew = await crewed(t);
  const { owner, editor, at, base, db } = crew;
  const minutes = (await upload(crew, editor, pdf(), 'application/pdf', 'Minutes.pdf')).body.name;
  const talk = (await upload(crew, editor, ogg(), 'audio/ogg', 'Talk.ogg')).body.name;
  crew.tree.addAll(crew.galaxy, idOf(db, 'owner'), [{ path: ['Meetings'], title: 'May', body: `![Minutes.pdf](pictures/${minutes})\n\n![Talk.ogg](pictures/${talk})` }]);

  // A backup needs them, and a galaxy opened from it has them.
  const backup = (await owner.post(`${at}/backups`, { name: 'Before' })).body.backup.id;
  const opened = await owner.post(`${at}/backups/${backup}/galaxy`, { name: 'From the backup' });
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  assert.equal((await fetchFile({ base, at: `/api/galaxies/${opened.body.galaxy.id}` }, owner, minutes)).status, 200);

  // A backup file brings them to another server, where they are checked again.
  const file = new Uint8Array(await (await fetch(`${base}${at}/backups/now/file`, { headers: { cookie: owner.cookie } })).arrayBuffer());
  assert.ok(unzipSync(file)[`pictures/${talk}`]);
  const other = await startApp(t);
  const ada = await signUp(other.base, 'ada');
  const made = await (await fetch(`${other.base}/api/galaxies/from-file`, { method: 'POST', headers: { 'Content-Type': 'application/zip', cookie: ada.cookie }, body: file })).json();
  assert.deepEqual(made.leftOut, []);
  const there = await fetchFile({ base: other.base, at: `/api/galaxies/${made.galaxy.id}` }, ada, talk);
  assert.deepEqual([there.status, there.headers.get('content-type')], [200, 'audio/ogg']);
  // One that is something else than its name says stays out, and that is said.
  const swapped = unzipSync(file);
  swapped[`pictures/${minutes}`] = strToU8('<!doctype html><script>alert(1)</script>');
  const refused = await (await fetch(`${other.base}/api/galaxies/from-file`, { method: 'POST', headers: { 'Content-Type': 'application/zip', cookie: ada.cookie }, body: zipSync(swapped) })).json();
  assert.deepEqual(refused.leftOut, [`the file ${minutes}`]);

  const exported = unzipSync(new Uint8Array(await (await fetch(`${base}${at}/export`, { headers: { cookie: owner.cookie } })).arrayBuffer()));
  assert.ok(exported[`pictures/${minutes}`]);
  assert.match(strFromU8(exported['Meetings/May.md']), new RegExp(`pictures/${minutes}`));

  // Obsidian shows a file with ![[...]] and links to one with [[...]].
  const sound = mp3();
  const vault = zipSync({
    'Vault/Notes/Call.md': strToU8('Listen: ![[Call 12 May.mp3]]. Read [[Plan.docx|the plan]] and [the minutes](../Minutes%20May.pdf). Not [[Plan]].'),
    'Vault/attachments/Call 12 May.mp3': new Uint8Array(sound),
    'Vault/Notes/Plan.docx': new Uint8Array(office('word/document.xml')),
    'Vault/Minutes May.pdf': new Uint8Array(pdf('May')),
    'Vault/Unused.pdf': new Uint8Array(pdf('Unused')),
  });
  const imported = await (await fetch(`${base}${at}/import?name=Vault`, { method: 'POST', headers: { 'Content-Type': 'application/zip', cookie: editor.cookie }, body: vault })).json();
  assert.deepEqual([imported.added, imported.pictures, imported.files, imported.others], [1, 0, 3, 1]);
  const body = db.prepare("SELECT body FROM stars WHERE title = 'Call'").pluck().get();
  assert.match(body, /^Listen: !\[Call 12 May\.mp3\]\(pictures\/[0-9a-f]{16}\.mp3\)\. Read \[the plan\]\(pictures\/[0-9a-f]{16}\.docx\) and \[the minutes\]\(pictures\/[0-9a-f]{16}\.pdf\)\. Not \[\[Plan\]\]\.$/);
});

test('a read-only link serves a file only when the star it shares uses it', async (t) => {
  const crew = await crewed(t);
  const { owner, editor, at, base, db } = crew;
  const minutes = (await upload(crew, editor, pdf(), 'application/pdf', 'Minutes.pdf')).body.name;
  const secret = (await upload(crew, editor, pdf('Secret'), 'application/pdf', 'Secret.pdf')).body.name;
  const [shared] = crew.tree.addAll(crew.galaxy, idOf(db, 'owner'), [
    { path: [], title: 'Shared', body: `![Minutes.pdf](pictures/${minutes})` },
    { path: [], title: 'Private', body: `![Secret.pdf](pictures/${secret})` },
  ]);
  const { token } = (await owner.post(`${at}/public-links`, { star: shared })).body.link;
  const page = await (await fetch(`${base}/p/${token}`)).text();
  assert.match(page, new RegExp(`href="/p/${token}/star/${shared}/pictures/${minutes}"[^>]*>Minutes\\.pdf</a>`));
  const served = await fetch(`${base}/p/${token}/star/${shared}/pictures/${minutes}`);
  assert.deepEqual([served.status, served.headers.get('content-type'), served.headers.get('x-content-type-options')], [200, 'application/pdf', 'nosniff']);
  assert.equal((await fetch(`${base}/p/${token}/star/${shared}/pictures/${secret}`)).status, 404);
});

test('a file in a note is a card, a link to one is a link, and a picture stays a picture', () => {
  const [paragraph] = render('![Minutes.pdf](pictures/0123456789abcdef.pdf) ![](pictures/0123456789abcdef.mp3) [the plan](pictures/0123456789abcdef.docx) ![x](pictures/0123456789abcdef.png) ![y](pictures/0123456789abcdef.html)');
  const nodes = paragraph.children.filter((node) => typeof node !== 'string');
  assert.deepEqual(nodes.map(({ tag, attrs }) => [tag, attrs?.kind ?? null, attrs?.label ?? null]), [
    ['attachment', 'pdf', 'Minutes.pdf'],
    ['attachment', 'mp3', '0123456789abcdef.mp3'],
    ['file-link', 'docx', null],
    ['picture', null, null],
    // A kind HELIOS does not keep is no file of the galaxy: only words.
    ['span', null, null],
  ]);
});
