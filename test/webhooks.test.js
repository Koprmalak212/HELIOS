import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { checkUrl, deliver, isLocalAddress, safeLookup } from '../src/server/webhooks.js';
import { crewed } from './helpers.js';

/** A place on this computer that a webhook can send to, and what it got. */
async function receiver(t, answer = (req, res) => res.writeHead(204).end()) {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      got.push({ method: req.method, url: req.url, headers: req.headers, body });
      answer(req, res, got.length);
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { got, url: `http://127.0.0.1:${server.address().port}/hook`, port: server.address().port };
}
const until = async (test, what) => {
  for (let i = 0; i < 300; i += 1) {
    const result = test();
    if (result) return result;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error(`Waited too long for ${what}`);
};
const signatureOf = (secret, { headers, body }) => `sha256=${crypto.createHmac('sha256', secret).update(`${headers['x-helios-timestamp']}.${body}`).digest('hex')}`;

test('addresses on this computer and local networks are refused, however they are written', () => {
  for (const local of ['127.0.0.1', '127.8.9.10', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '::', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '224.0.0.1', 'not an address']) {
    assert.equal(isLocalAddress(local), true, local);
  }
  for (const outside of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isLocalAddress(outside), false, outside);

  const refused = (url, options) => assert.throws(() => checkUrl(url, options), /./, url);
  for (const url of ['https://localhost/hook', 'https://app.localhost/', 'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/',
    'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://10.0.0.5:8443/x', 'https://169.254.169.254/latest/meta-data']) refused(url);
  refused('http://example.com/hook', {});
  refused('ftp://example.com/', {});
  refused('https://user:secret@example.com/hook', {});
  refused(`https://example.com/${'x'.repeat(500)}`, {});
  refused('not a url', {});
  assert.equal(checkUrl(' https://example.com/hook?x=1 ', {}), 'https://example.com/hook?x=1');
  // Whoever runs the server can allow them, for scripts on the same computer.
  assert.equal(checkUrl('http://127.0.0.1:9000/hook', { allowLocal: true }), 'http://127.0.0.1:9000/hook');
  assert.equal(checkUrl('https://localhost/hook', { allowLocal: true }), 'https://localhost/hook');
});

test('a name that leads to a local address is refused when the connection is made, so no request goes out', async (t) => {
  const local = await receiver(t);
  const resolveTo = (address, family = 4) => (hostname, options, callback) => callback(null, [{ address, family }]);
  const sent = await deliver(`https://hooks.example.com:${local.port}/hook`, { body: '{}', headers: {}, lookup: safeLookup({ resolve: resolveTo('127.0.0.1') }) });
  assert.equal(sent.ok, false);
  assert.match(sent.error, /local network/);
  const literal = await deliver(`http://127.0.0.1:${local.port}/hook`, { body: '{}', headers: {} });
  assert.equal(literal.ok, false, 'a literal address is checked too');
  assert.equal(local.got.length, 0);
  // The lookup answers in both forms Node asks for.
  const lookup = safeLookup({ resolve: resolveTo('93.184.215.14') });
  await new Promise((resolve) => lookup('example.com', { all: true }, (error, addresses) => { assert.deepEqual(addresses, [{ address: '93.184.215.14', family: 4 }]); resolve(); }));
  await new Promise((resolve) => lookup('example.com', {}, (error, address, family) => { assert.equal(address, '93.184.215.14'); assert.equal(family, 4); resolve(); }));
  const mixed = safeLookup({ resolve: (hostname, options, callback) => callback(null, [{ address: '93.184.215.14', family: 4 }, { address: '::1', family: 6 }]) });
  await new Promise((resolve) => mixed('example.com', { all: true }, (error) => { assert.ok(error); resolve(); }));
});

test('a delivery does not follow redirects, gives up after its time, and reads nothing back', async (t) => {
  const moved = await receiver(t, (req, res) => res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' }).end('secret answer'));
  const sent = await deliver(moved.url, { body: '{"a":1}', headers: { 'content-type': 'application/json' }, allowLocal: true });
  assert.deepEqual(sent, { ok: false, status: 302, error: 'It answered with a redirect, which HELIOS does not follow.' });
  assert.equal(moved.got.length, 1);
  assert.equal(moved.got[0].body, '{"a":1}');
  const silent = await receiver(t, () => {});
  const slow = await deliver(silent.url, { body: '{}', headers: {}, allowLocal: true, timeout: 150 });
  assert.equal(slow.ok, false);
  assert.match(slow.error, /did not answer/);
  const broken = await receiver(t, (req, res) => res.writeHead(500).end());
  assert.deepEqual(await deliver(broken.url, { body: '{}', headers: {}, allowLocal: true }), { ok: false, status: 500, error: 'It answered 500.' });
});

test('owners add webhooks; nobody else sees or changes them, and the secret is shown once', async (t) => {
  const crew = await crewed(t, { webhooks: { allowLocal: true } });
  const { owner, editor, viewer, at } = crew;
  const hook = await receiver(t);
  for (const person of [editor, viewer]) {
    assert.equal((await person.get(`${at}/webhooks`)).status, 403);
    assert.equal((await person.post(`${at}/webhooks`, { url: hook.url })).status, 403);
  }
  const made = await owner.post(`${at}/webhooks`, { url: hook.url });
  assert.equal(made.status, 201);
  assert.match(made.body.secret, /^whsec_[A-Za-z0-9_-]{43}$/);
  assert.equal(made.body.webhook.url, hook.url);
  assert.equal(made.body.webhook.isActive, true);
  const listed = await owner.get(`${at}/webhooks`);
  assert.equal(listed.body.webhooks.length, 1);
  assert.ok(!JSON.stringify(listed.body).includes(made.body.secret), 'the secret is not shown again');
  assert.equal((await owner.post(`${at}/webhooks`, { url: 'ftp://example.com' })).status, 400);
  for (let i = 1; i < 5; i += 1) assert.equal((await owner.post(`${at}/webhooks`, { url: `${hook.url}${i}` })).status, 201);
  assert.equal((await owner.post(`${at}/webhooks`, { url: `${hook.url}6` })).status, 400, 'at most 5');
  const { id } = made.body.webhook;
  assert.equal((await editor.del(`${at}/webhooks/${id}`)).status, 403);
  assert.equal((await owner.del(`${at}/webhooks/${id}`)).status, 204);
  assert.equal((await owner.del(`${at}/webhooks/${id}`)).status, 404);
  // Without the server's permission, local addresses are refused.
  const strict = await crewed(t);
  const refused = await strict.owner.post(`${strict.at}/webhooks`, { url: hook.url });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /HELIOS_LOCAL_WEBHOOKS/);
});

test('changes to stars are sent in signed batches, with titles but never the text of notes', async (t) => {
  const crew = await crewed(t, { webhooks: { allowLocal: true, batchAfter: 30 } });
  const { owner, editor, at } = crew;
  const hook = await receiver(t);
  const { secret } = (await owner.post(`${at}/webhooks`, { url: hook.url })).body;
  const { id } = (await editor.post(`${at}/stars`, { title: 'Titan', text: 'A secret about Titan' })).body;
  for (const line of ['one', 'two', 'three']) await editor.post(`${at}/stars/${id}/text`, line, { 'content-type': 'text/plain' });
  const first = await until(() => hook.got.length >= 1 && hook.got, 'the first delivery');
  await new Promise((resolve) => { setTimeout(resolve, 600); });
  const events = hook.got.flatMap((one) => JSON.parse(one.body).events);
  assert.deepEqual(events.map((event) => [event.type, event.star.id, event.star.title, event.by.name]).slice(0, 2), [
    ['star.created', id, 'Titan', 'editor'],
    ['star.changed', id, 'Titan', 'editor'],
  ]);
  assert.equal(events.filter((event) => event.type === 'star.changed').length, 1, 'changes in one moment are one event');
  const [delivery] = first;
  assert.equal(delivery.method, 'POST');
  assert.equal(delivery.headers['content-type'], 'application/json');
  assert.equal(delivery.headers['x-helios-signature'], signatureOf(secret, delivery));
  assert.match(delivery.headers['x-helios-delivery'], /^[0-9a-f-]{36}$/);
  assert.ok(Math.abs(Number(delivery.headers['x-helios-timestamp']) - Date.now() / 1000) < 60);
  assert.deepEqual(JSON.parse(delivery.body).galaxy, { id: crew.galaxy, name: 'Secret galaxy' });
  assert.ok(hook.got.every((one) => !one.body.includes('secret about') && !one.body.includes('three')), 'no text of a note');

  const before = hook.got.length;
  await editor.put(`${at}/stars/${id}`, { title: 'Titan moon' });
  await editor.del(`${at}/stars/${id}`);
  const wrecks = (await editor.get(`${at}/wreckage`)).body;
  await editor.post(`${at}/wreckage/${wrecks.wrecks[0].id}/restore`);
  await until(() => hook.got.slice(before).flatMap((one) => JSON.parse(one.body).events).some((event) => event.type === 'star.restored'), 'the restore');
  const later = hook.got.slice(before).flatMap((one) => JSON.parse(one.body).events).map((event) => [event.type, event.star.title]);
  assert.deepEqual(later, [['star.changed', 'Titan moon'], ['star.deleted', 'Titan moon'], ['star.restored', 'Titan moon']]);
});

test('failed deliveries are tried again, then counted; after too many the webhook turns itself off', async (t) => {
  const crew = await crewed(t, { webhooks: { allowLocal: true, batchAfter: 10, retries: [20, 20], maxFailures: 2 } });
  const { owner, editor, at } = crew;
  const hook = await receiver(t, (req, res) => res.writeHead(500).end());
  const { webhook } = (await owner.post(`${at}/webhooks`, { url: hook.url })).body;
  await editor.post(`${at}/stars`, { title: 'One' });
  await until(() => hook.got.length === 3, 'three attempts');
  assert.equal(hook.got[0].headers['x-helios-delivery'], hook.got[2].headers['x-helios-delivery'], 'the same delivery, tried again');
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  let shown = (await owner.get(`${at}/webhooks`)).body.webhooks[0];
  assert.equal(shown.failures, 1);
  assert.equal(shown.isActive, true);
  await editor.post(`${at}/stars`, { title: 'Two' });
  await until(() => hook.got.length === 6, 'three more attempts');
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  shown = (await owner.get(`${at}/webhooks`)).body.webhooks[0];
  assert.equal(shown.isActive, false);
  assert.equal(shown.failures, 2);
  assert.equal(shown.lastStatus, 500);
  assert.equal(shown.lastError, 'It answered 500.');
  await editor.post(`${at}/stars`, { title: 'Three' });
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(hook.got.length, 6, 'nothing is sent while it is off');
  // Turning it on again starts counting anew.
  assert.equal((await owner.put(`${at}/webhooks/${webhook.id}`, { isActive: true })).status, 200);
  shown = (await owner.get(`${at}/webhooks`)).body.webhooks[0];
  assert.equal(shown.isActive, true);
  assert.equal(shown.failures, 0);
});

test('a test sends a ping at once and says how it went; a new secret signs from then on', async (t) => {
  const crew = await crewed(t, { webhooks: { allowLocal: true } });
  const { owner, editor, at } = crew;
  let status = 204;
  const hook = await receiver(t, (req, res) => res.writeHead(status).end());
  const { webhook } = (await owner.post(`${at}/webhooks`, { url: hook.url })).body;
  const ping = await owner.post(`${at}/webhooks/${webhook.id}/test`);
  assert.deepEqual(ping.body, { ok: true, status: 204, error: null });
  assert.equal(JSON.parse(hook.got[0].body).events[0].type, 'ping');
  assert.equal((await editor.post(`${at}/webhooks/${webhook.id}/test`)).status, 403);
  const renewed = await owner.post(`${at}/webhooks/${webhook.id}/secret`);
  assert.match(renewed.body.secret, /^whsec_/);
  status = 503;
  const failed = await owner.post(`${at}/webhooks/${webhook.id}/test`);
  assert.deepEqual(failed.body, { ok: false, status: 503, error: 'It answered 503.' });
  assert.equal(hook.got[1].headers['x-helios-signature'], signatureOf(renewed.body.secret, hook.got[1]));
  const shown = (await owner.get(`${at}/webhooks`)).body.webhooks[0];
  assert.equal(shown.lastStatus, 503);
});

test('events lost with a failed delivery are counted as dropped in the next one', async (t) => {
  const crew = await crewed(t, { webhooks: { allowLocal: true, batchAfter: 10, retries: [10, 10] } });
  const { owner, editor, at } = crew;
  let isDown = true;
  const hook = await receiver(t, (req, res) => res.writeHead(isDown ? 500 : 204).end());
  await owner.post(`${at}/webhooks`, { url: hook.url });
  await editor.post(`${at}/stars`, { title: 'One' });
  await editor.post(`${at}/stars`, { title: 'Two' });
  await until(() => hook.got.length === 3, 'three attempts');
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  isDown = false;
  await editor.post(`${at}/stars`, { title: 'Three' });
  await until(() => hook.got.length === 4, 'the next delivery');
  const next = JSON.parse(hook.got[3].body);
  assert.deepEqual(next.events.map((event) => event.star.title), ['Three']);
  assert.equal(next.dropped, 2);
});

test('an owner can send at most 10 tests a minute', async (t) => {
  const crew = await crewed(t, { webhooks: { allowLocal: true } });
  const { owner, at } = crew;
  const hook = await receiver(t);
  const { webhook } = (await owner.post(`${at}/webhooks`, { url: hook.url })).body;
  for (let i = 0; i < 10; i += 1) assert.equal((await owner.post(`${at}/webhooks/${webhook.id}/test`)).status, 200);
  const limited = await owner.post(`${at}/webhooks/${webhook.id}/test`);
  assert.equal(limited.status, 429);
  assert.equal(hook.got.length, 10);
});

test("a webhook goes with the owner who added it, when they leave the galaxy or delete their account", async (t) => {
  const crew = await crewed(t, { webhooks: { allowLocal: true, batchAfter: 10 } });
  const { owner, editor, viewer, at, db } = crew;
  const idOf = (email) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(email);
  const hook = await receiver(t);
  // Two more owners, each with a webhook of their own.
  await owner.put(`${at}/crew/${idOf('editor@example.com')}`, { role: 'owner' });
  await owner.put(`${at}/crew/${idOf('viewer@example.com')}`, { role: 'owner' });
  assert.equal((await editor.post(`${at}/webhooks`, { url: `${hook.url}/editor` })).status, 201);
  assert.equal((await viewer.post(`${at}/webhooks`, { url: `${hook.url}/viewer` })).status, 201);
  assert.equal((await owner.del(`${at}/crew/${idOf('editor@example.com')}`)).status, 204);
  assert.equal((await viewer.post('/api/account/delete', { password: 'correct horse' })).status, 204);
  assert.deepEqual((await owner.get(`${at}/webhooks`)).body.webhooks, []);
  await owner.post(`${at}/stars`, { title: 'After they left' });
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.deepEqual(hook.got, [], 'nothing goes to the addresses of people who are gone');
});
