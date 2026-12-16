import assert from 'node:assert/strict';
import { test } from 'node:test';
import WebSocket from 'ws';
import { makeResetLink } from '../src/server/accounts.js';
import { MAX_TEXT } from '../src/server/docs.js';
import { client, crewed } from './helpers.js';
import { connect } from './live-client.js';

const PASSWORD = 'correct horse';
const bearer = (secret) => ({ authorization: `Bearer ${secret}` });

/** A token of this person, for their galaxy, and a client that sends nothing but that token. */
async function tokenFor(crew, person, options = {}) {
  const made = await person.post('/api/tokens', { name: 'Backup script', galaxyId: crew.galaxy, access: 'write', expiresInDays: 90, password: PASSWORD, ...options });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const script = client(crew.base);
  const send = (method) => (path, ...rest) => script[method](path, ...(method === 'get' || method === 'del' ? [{ ...bearer(made.body.secret), ...rest[0] }] : [rest[0], { ...bearer(made.body.secret), ...rest[1] }]));
  return { made: made.body, secret: made.body.secret, get: send('get'), post: send('post'), put: send('put'), del: send('del'), script };
}

test('a token is made with the password, shown once, and kept only as a hash', async (t) => {
  const crew = await crewed(t);
  const { editor, viewer, outsider, galaxy, elsewhere, db } = crew;
  const base = { name: 'Backup script', galaxyId: galaxy, access: 'read', expiresInDays: 30 };
  assert.equal((await editor.post('/api/tokens', { ...base, password: 'wrong password' })).status, 400);
  assert.equal((await editor.post('/api/tokens', { ...base, galaxyId: elsewhere, password: PASSWORD })).status, 404, 'not their galaxy');
  assert.equal((await viewer.post('/api/tokens', { ...base, access: 'write', password: PASSWORD })).status, 400, 'a viewer can only make a token that reads');
  for (const wrong of [{ name: '' }, { name: 'x'.repeat(61) }, { access: 'owner' }, { expiresInDays: 7 }, { galaxyId: 'one' }]) {
    assert.equal((await editor.post('/api/tokens', { ...base, ...wrong, password: PASSWORD })).status, 400, JSON.stringify(wrong));
  }
  const made = await editor.post('/api/tokens', { ...base, password: PASSWORD });
  assert.equal(made.status, 201);
  assert.match(made.body.secret, /^helios_[A-Za-z0-9_-]{43}$/);
  assert.equal(made.body.token.name, 'Backup script');
  assert.deepEqual(made.body.token.galaxy, { id: galaxy, name: 'Secret galaxy' });
  assert.equal(made.body.token.access, 'read');
  assert.equal(Math.round((Date.parse(made.body.token.expiresAt) - Date.parse(made.body.token.createdAt)) / 86_400_000), 30);
  const stored = db.prepare('SELECT * FROM api_tokens').get();
  assert.ok(!JSON.stringify(stored).includes(made.body.secret.slice(7)), 'the token itself is not kept');
  const listed = await editor.get('/api/tokens');
  assert.equal(listed.body.tokens.length, 1);
  assert.ok(!JSON.stringify(listed.body).includes(made.body.secret), 'never shown again');
  assert.deepEqual((await outsider.get('/api/tokens')).body.tokens, [], 'each their own');
  assert.equal((await outsider.del(`/api/tokens/${made.body.token.id}`)).status, 404);
  assert.equal((await editor.del(`/api/tokens/${made.body.token.id}`)).status, 204);
  assert.deepEqual((await editor.get('/api/tokens')).body.tokens, []);
});

test('a script with a token reads and writes its own galaxy, as far as the token and the role allow', async (t) => {
  const crew = await crewed(t);
  const { editor, viewer, owner, at, base } = crew;
  const writer = await tokenFor(crew, editor);
  const star = await writer.post(`${at}/stars`, { title: 'From a script', text: '# Made by a script\n' });
  assert.equal(star.status, 201);
  assert.equal(star.setCookie, undefined, 'a script gets no session');
  const read = await writer.get(`${at}/stars/${star.body.id}`);
  assert.equal(read.body.star.body, '# Made by a script\n');
  assert.equal(read.body.star.updatedBy, 'editor', 'it acts as the person who made it');
  assert.equal((await writer.get(`${at}/`)).body.stars.length, 1);
  // A token can never do what only owners do, even when an owner made it.
  const ownerToken = await tokenFor(crew, owner);
  assert.equal((await ownerToken.put(`${at}/`, { name: 'Renamed' })).status, 403);
  assert.equal((await ownerToken.post(`${at}/invites`, { email: 'x@example.com', role: 'editor' })).status, 403);
  // A token that reads cannot write.
  const reader = await tokenFor(crew, editor, { access: 'read' });
  assert.equal((await reader.get(`${at}/stars/${star.body.id}`)).status, 200);
  assert.equal((await reader.post(`${at}/stars`, { title: 'Nope' })).status, 403);
  // When the person can do less, so can the token.
  const viewerToken = await tokenFor(crew, viewer, { access: 'read' });
  assert.equal((await viewerToken.post(`${at}/stars`, { title: 'Nope' })).status, 403);
  await owner.put(`${at}/crew/${crew.db.prepare("SELECT id FROM users WHERE email = 'editor@example.com'").pluck().get()}`, { role: 'viewer' });
  assert.equal((await writer.post(`${at}/stars`, { title: 'Nope' })).status, 403);
  void base;
});

test('a token only works inside its own galaxy, never for the account, and never with the session', async (t) => {
  const crew = await crewed(t);
  const { editor, elsewhere, galaxy, at, base } = crew;
  const writer = await tokenFor(crew, editor);
  for (const [method, path, body] of [
    ['get', '/api/me'], ['post', '/api/logout', {}], ['get', '/api/settings'], ['put', '/api/account/password', { current: PASSWORD, password: 'another horse' }],
    ['get', '/api/galaxies'], ['post', '/api/galaxies', { name: 'Mine' }], ['get', '/api/tokens'], ['get', '/api/inbox'], ['get', '/api/sessions'],
    ['get', `/api/galaxies/${elsewhere}/`], ['get', `/api/galaxies/${galaxy}0/`],
  ]) {
    const answer = await writer[method](path, ...(body ? [body] : []));
    assert.ok([403, 404].includes(answer.status), `${method} ${path}: ${answer.status}`);
  }
  const editorId = crew.db.prepare("SELECT id FROM users WHERE email = 'editor@example.com'").pluck().get();
  assert.equal((await writer.del(`${at}/crew/${editorId}`)).status, 403, 'a script cannot make you leave the galaxy');
  // A wrong token never falls back to the cookie.
  assert.equal((await editor.get(`${at}/`, bearer('helios_' + 'x'.repeat(43)))).status, 401);
  assert.equal((await editor.get(`${at}/`, { authorization: 'Bearer nonsense' })).status, 401);
  // A proxy with a password of its own sends Basic: that is not a token, and the session goes on.
  assert.equal((await editor.get(`${at}/`, { authorization: 'Basic YWRtaW46YWRtaW4=' })).status, 200);
  // The live connection needs a session.
  const refused = await new Promise((resolve) => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/api/galaxies/${galaxy}/live`, { headers: bearer(writer.secret), origin: base });
    socket.on('unexpected-response', (req, res) => resolve(res.statusCode));
    socket.on('open', () => { socket.close(); resolve('open'); });
  });
  assert.equal(refused, 401);
});

test('an expired or revoked token stops working, and so does the token of somebody who left', async (t) => {
  let now = new Date('2026-12-11T11:00:00Z');
  const crew = await crewed(t, { now: () => now });
  const { editor, owner, at } = crew;
  const shortLived = await tokenFor(crew, editor, { expiresInDays: 30 });
  const forever = await tokenFor(crew, editor, { expiresInDays: null });
  assert.equal(forever.made.token.expiresAt, null);
  now = new Date('2027-01-11T11:00:00Z');
  assert.equal((await shortLived.get(`${at}/`)).status, 401);
  assert.equal((await forever.get(`${at}/`)).status, 200);
  const listed = (await editor.get('/api/tokens')).body.tokens.find((one) => one.id === forever.made.token.id);
  assert.equal(listed.lastUsedAt, now.toISOString());
  await editor.del(`/api/tokens/${forever.made.token.id}`);
  assert.equal((await forever.get(`${at}/`)).status, 401);
  const again = await tokenFor(crew, editor, { expiresInDays: null });
  const editorId = crew.db.prepare("SELECT id FROM users WHERE email = 'editor@example.com'").pluck().get();
  assert.equal((await owner.del(`${at}/crew/${editorId}`)).status, 204);
  assert.equal((await again.get(`${at}/`)).status, 401, 'removed from the crew: the token is gone');
  assert.equal((await editor.get('/api/tokens')).body.tokens.length, 0);
});

test('scripts replace or add to the text of a star, as one change that open editors see', async (t) => {
  const crew = await crewed(t);
  const { editor, at, viewer } = crew;
  const writer = await tokenFor(crew, editor);
  const { id } = (await writer.post(`${at}/stars`, { title: 'Log' })).body;
  const textOf = async () => (await writer.get(`${at}/stars/${id}`)).body.star.body;
  // Somebody has the star open while the script writes.
  const tab = await connect(crew.base, viewer, crew.galaxy);
  t.after(() => tab.close());
  const open = await tab.open(id);
  assert.equal((await writer.post(`${at}/stars/${id}/text`, 'first line', { 'content-type': 'text/plain' })).status, 204);
  assert.equal((await writer.post(`${at}/stars/${id}/text`, 'second line\r\n', { 'content-type': 'text/plain' })).status, 204);
  assert.equal(await textOf(), 'first line\nsecond line\n', 'each addition starts on a line of its own');
  await open.says('first line\nsecond line\n');
  assert.equal((await writer.put(`${at}/stars/${id}/text`, '# All new\n', { 'content-type': 'text/plain; charset=utf-8' })).status, 204);
  assert.equal(await textOf(), '# All new\n');
  // Long texts fit, up to the limit of a star.
  const long = 'x'.repeat(150_000);
  assert.equal((await writer.put(`${at}/stars/${id}/text`, long, { 'content-type': 'text/plain' })).status, 204);
  assert.equal((await writer.put(`${at}/stars/${id}/text`, 'y'.repeat(MAX_TEXT + 1), { 'content-type': 'text/plain' })).status, 413);
  assert.equal((await writer.post(`${at}/stars/${id}/text`, 'y'.repeat(MAX_TEXT - long.length + 1), { 'content-type': 'text/plain' })).status, 413);
  assert.equal((await writer.put(`${at}/stars/${id}/text`, { text: 'json' })).status, 415, 'the text is sent as text');
  assert.equal((await viewer.put(`${at}/stars/${id}/text`, 'nope', { 'content-type': 'text/plain' })).status, 403);
  assert.equal((await writer.put(`${at}/stars/999999/text`, 'nope', { 'content-type': 'text/plain' })).status, 404);
  // The same for people in the app.
  assert.equal((await editor.put(`${at}/stars/${id}/text`, 'by hand', { 'content-type': 'text/plain' })).status, 204);
  assert.equal(await textOf(), 'by hand');
});

test('a token is limited to 300 requests a minute, and a person to 20 tokens', async (t) => {
  const crew = await crewed(t, { tokenLimit: 3 });
  const { editor, at } = crew;
  const writer = await tokenFor(crew, editor);
  for (let i = 0; i < 3; i += 1) assert.equal((await writer.get(`${at}/`)).status, 200);
  const limited = await writer.get(`${at}/`);
  assert.equal(limited.status, 429);
  assert.match(limited.body.error, /requests/);
  const other = await tokenFor(crew, editor);
  assert.equal((await other.get(`${at}/`)).status, 200, 'each token counts for itself');
  for (let i = 2; i < 20; i += 1) await tokenFor(crew, editor);
  const tooMany = await editor.post('/api/tokens', { name: 'One more', galaxyId: crew.galaxy, access: 'read', expiresInDays: 30, password: PASSWORD });
  assert.equal(tooMany.status, 400);
});

test('a new password, also through a reset link, revokes every token of the account', async (t) => {
  const crew = await crewed(t);
  const { editor, at, db, base } = crew;
  const first = await tokenFor(crew, editor, { expiresInDays: null });
  assert.equal((await editor.put('/api/account/password', { current: PASSWORD, password: 'another horse' })).status, 204);
  assert.equal((await first.get(`${at}/`)).status, 401);
  const second = await tokenFor(crew, editor, { expiresInDays: null, password: 'another horse' });
  const { token } = makeResetLink({ db, email: 'editor@example.com' });
  assert.equal((await client(base).post(`/api/reset/${token}`, { password: 'battery staple' })).status, 200);
  assert.equal((await second.get(`${at}/`)).status, 401);
  assert.equal(db.prepare('SELECT count(*) FROM api_tokens').pluck().get(), 0);
});
