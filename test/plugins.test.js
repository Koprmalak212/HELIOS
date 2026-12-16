import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { test } from 'node:test';
import { readHosts, readManifest } from '../src/shared/plugins.js';
import { packageHash, requestFor } from '../src/server/plugins.js';
import { client, crewed } from './helpers.js';

const TYPE = { 'Content-Type': 'application/vnd.helios.plugin' };
const manifest = (more) => JSON.stringify({ id: 'dice', name: 'Dice', version: '1.0.0', author: 'Ada', description: 'Rolls dice.', permissions: ['read', 'ui'], ...more });
const CODE = 'module.exports = class extends require("obsidian").Plugin {};';
const pack = ({ code = CODE, permissions = ['read', 'ui'], hosts, ...more } = {}) => JSON.stringify({ manifest: manifest(more), code, permissions, hosts });

test('a manifest says what a plugin is, and one for Obsidian leaves the permissions to the owner', () => {
  assert.deepEqual(readManifest(manifest()), { key: 'dice', name: 'Dice', version: '1.0.0', author: 'Ada', about: 'Rolls dice.', permissions: ['read', 'ui'], isNamed: true, hosts: [] });
  assert.deepEqual(readManifest('{"id":"Old-One","name":"Old","version":"2"}').permissions, ['read', 'ui']);
  assert.equal(readManifest('{"id":"Old-One","name":"Old","version":"2"}').isNamed, false);
  assert.deepEqual(readManifest(manifest({ permissions: ['read', 'everything'] })).permissions, ['read'], 'only what HELIOS knows');
  for (const wrong of ['', '[]', 'null', '{}', '{"id":"a b","name":"A","version":"1"}', '{"id":"a","name":"A"}']) assert.throws(() => readManifest(wrong), /manifest\.json/);
  assert.deepEqual(readHosts('https://API.example.com/v1, files.example.com  api.example.com'), ['api.example.com', 'files.example.com']);
  for (const wrong of ['localhost', '*.example.com', '10.0.0.1', 'example.com:8080', 'a@example.com']) assert.throws(() => readHosts(wrong), /not the name of a site/, wrong);
});

test('only owners install a plugin, everybody in the galaxy sees which there are, and nobody outside', async (t) => {
  const { owner, editor, viewer, outsider, at } = await crewed(t);
  for (const person of [editor, viewer]) assert.equal((await person.post(`${at}/plugins`, pack(), TYPE)).status, 403);
  assert.equal((await outsider.post(`${at}/plugins`, pack(), TYPE)).status, 404);
  const { status, body } = await owner.post(`${at}/plugins`, pack(), TYPE);
  assert.equal(status, 201);
  const [plugin] = body.plugins;
  assert.deepEqual([plugin.name, plugin.version, plugin.permissions, plugin.hosts, plugin.isOn, plugin.from, plugin.addedBy], ['Dice', '1.0.0', ['read', 'ui'], [], true, 'galaxy', 'owner']);
  assert.equal(plugin.hash, packageHash({ manifest: manifest(), code: CODE }));
  assert.equal('code' in plugin || 'settings' in plugin, false);
  assert.deepEqual((await viewer.get(`${at}/plugins`)).body.plugins, body.plugins);
  assert.deepEqual((await viewer.get(`${at}/plugins/${plugin.id}/code`)).body, { code: CODE, settings: null });
  assert.equal((await outsider.get(`${at}/plugins/${plugin.id}/code`)).status, 404);
  for (const wrong of ['{', '{}', JSON.stringify({ manifest: '{}', code: CODE, permissions: [] }), JSON.stringify({ manifest: manifest(), code: ' ', permissions: [] })]) {
    assert.equal((await owner.post(`${at}/plugins`, wrong, TYPE)).status, 400);
  }
});

test('a plugin gets no more than it asked for and the owner allowed, and keeps its version until an owner installs another', async (t) => {
  const { owner, at } = await crewed(t);
  const install = async (about) => (await owner.post(`${at}/plugins`, pack(about), TYPE)).body.plugins;
  assert.deepEqual((await install({ permissions: ['ui'] }))[0].permissions, ['ui'], 'the owner left one out');
  const { body } = await owner.post(`${at}/plugins`, JSON.stringify({ manifest: manifest({ permissions: ['ui'] }), code: CODE, permissions: ['ui', 'write', 'network'] }), TYPE);
  assert.deepEqual(body.plugins[0].permissions, ['ui'], 'it did not ask for the others');
  await owner.put(`${at}/plugins/${body.plugins[0].id}/settings`, { settings: { sides: 20 } });
  const [next, ...others] = await install({ version: '2.0.0', code: `${CODE} // new` });
  assert.deepEqual([next.version, next.id, others.length], ['2.0.0', body.plugins[0].id, 0]);
  assert.notEqual(next.hash, body.plugins[0].hash);
  assert.deepEqual((await owner.get(`${at}/plugins/${next.id}/code`)).body.settings, { sides: 20 }, 'a new version keeps the settings');
});

test('a plugin that is off, or is not what was installed any more, is not handed out', async (t) => {
  const { db, owner, editor, viewer, at } = await crewed(t);
  const [{ id }] = (await owner.post(`${at}/plugins`, pack(), TYPE)).body.plugins;
  for (const person of [editor, viewer]) {
    assert.equal((await person.put(`${at}/plugins/${id}`, { isOn: false })).status, 403);
    assert.equal((await person.put(`${at}/plugins/${id}/settings`, { settings: 1 })).status, 403);
    assert.equal((await person.del(`${at}/plugins/${id}`)).status, 403);
  }
  assert.equal((await owner.put(`${at}/plugins/${id}`, { isOn: false })).body.plugins[0].isOn, false);
  assert.equal((await viewer.get(`${at}/plugins/${id}/code`)).status, 404);
  await owner.put(`${at}/plugins/${id}`, { isOn: true });
  db.prepare("UPDATE plugins SET code = code || ' '").run();
  const changed = await viewer.get(`${at}/plugins/${id}/code`);
  assert.equal(changed.status, 409);
  assert.equal(changed.body.code, undefined);
  assert.deepEqual((await owner.del(`${at}/plugins/${id}`)).body.plugins, []);
});

test('a script with a token has nothing to do with plugins', async (t) => {
  const { base, owner, galaxy, at } = await crewed(t);
  const [{ id }] = (await owner.post(`${at}/plugins`, pack(), TYPE)).body.plugins;
  const { secret } = (await owner.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: 30, password: 'correct horse' })).body;
  const script = client(base);
  const headers = { Authorization: `Bearer ${secret}` };
  assert.equal((await script.get(at, headers)).status, 200, 'the token works');
  assert.equal((await script.get(`${at}/plugins`, headers)).status, 403);
  assert.equal((await script.get(`${at}/plugins/${id}/code`, headers)).status, 403);
  assert.equal((await script.post(`${at}/plugins/${id}/request`, '{}', { ...headers, 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await script.post(`${at}/plugins`, pack(), { ...headers, ...TYPE })).status, 403);
});

test('a plugin of a cluster is in all its galaxies, and only owners of the cluster change it', async (t) => {
  const { owner, viewer, outsider, at } = await crewed(t);
  const cluster = (await owner.post('/api/clusters', { name: 'Team' })).body.cluster.id;
  const of = `/api/clusters/${cluster}`;
  await owner.put(`${at}/cluster`, { cluster, openTo: 'member', clusterRole: 'editor' });
  assert.equal((await outsider.post(`${of}/plugins`, pack(), TYPE)).status, 404);
  const [plugin] = (await owner.post(`${of}/plugins`, pack(), TYPE)).body.plugins;
  assert.deepEqual((await viewer.get(`${at}/plugins`)).body.plugins.map(({ name, from }) => [name, from]), [['Dice', 'cluster']]);
  assert.equal((await viewer.get(`${at}/plugins/${plugin.id}/code`)).body.code, CODE);
  assert.equal((await owner.del(`${at}/plugins/${plugin.id}`)).status, 404, 'not through the galaxy');
  // One of the galaxy itself counts.
  await owner.post(`${at}/plugins`, pack({ version: '3.0.0' }), TYPE);
  assert.deepEqual((await viewer.get(`${at}/plugins`)).body.plugins.map(({ version, from }) => [version, from]), [['3.0.0', 'galaxy']]);
  const elsewhere = (await outsider.get('/api/galaxies')).body.galaxies[0].id;
  assert.equal((await outsider.get(`/api/galaxies/${elsewhere}/plugins/${plugin.id}/code`)).status, 404);
});

test('a plugin reaches only the sites an owner allowed, through HELIOS', async (t) => {
  const asked = [];
  const { owner, viewer, at } = await crewed(t, { pluginRequest: async (about, hosts) => { asked.push([about.url, hosts]); return { status: 200, type: 'text/plain', text: 'hi' }; } });
  assert.equal((await owner.post(`${at}/plugins`, JSON.stringify({ manifest: manifest({ permissions: ['network'] }), code: CODE, permissions: ['network'] }), TYPE)).status, 400, 'without a site');
  const [without] = (await owner.post(`${at}/plugins`, pack({ id: 'quiet' }), TYPE)).body.plugins;
  assert.equal((await viewer.post(`${at}/plugins/${without.id}/request`, { url: 'https://api.example.com/' })).status, 403);
  const sent = JSON.stringify({ manifest: manifest({ permissions: ['network'], hosts: ['api.example.com'] }), code: CODE, permissions: ['network'], hosts: 'other.example.com' });
  const plugin = (await owner.post(`${at}/plugins`, sent, TYPE)).body.plugins.find(({ key }) => key === 'dice');
  assert.deepEqual(plugin.hosts, ['api.example.com'], 'those of its manifest');
  assert.deepEqual((await viewer.post(`${at}/plugins/${plugin.id}/request`, { url: 'https://api.example.com/x' })).body, { status: 200, type: 'text/plain', text: 'hi' });
  assert.deepEqual(asked, [['https://api.example.com/x', ['api.example.com']]]);
  let last;
  for (let i = 0; i < 61; i += 1) last = await viewer.post(`${at}/plugins/${plugin.id}/request`, { url: 'https://api.example.com/x' });
  assert.equal(last.status, 429);
});

test('a request of a plugin stays on the sites it has, over https, and never on a local network', async (t) => {
  const refused = (about, hosts, pattern, options) => assert.rejects(async () => requestFor(about, hosts, options), pattern);
  await refused({ url: 'https://evil.example.com/' }, ['api.example.com'], /may not reach evil\.example\.com/);
  await refused({ url: 'http://api.example.com/' }, ['api.example.com'], /over https/);
  await refused({ url: 'https://api.example.com:8443/' }, ['api.example.com'], /usual port/);
  await refused({ url: 'https://a:b@api.example.com/' }, ['api.example.com'], /user name/);
  await refused({ url: 'https://api.example.com/', method: 'CONNECT' }, ['api.example.com'], /can use GET/);
  await refused({ url: 'nothing' }, ['api.example.com'], /not a web address/);
  // A name that leads to this computer.
  const lookup = (await import('../src/server/webhooks.js')).safeLookup({ resolve: (host, options, done) => done(null, [{ address: '127.0.0.1', family: 4 }]) });
  await refused({ url: 'https://api.example.com/' }, ['api.example.com'], /local network/, { lookup });

  const heard = [];
  const server = http.createServer((req, res) => {
    heard.push([req.method, req.headers.cookie, req.headers['x-key']]);
    if (req.url === '/large') return res.end('x'.repeat(1_100_000));
    if (req.url === '/away') return res.writeHead(302, { location: '/' }).end();
    if (req.url === '/slow') return undefined;
    return res.writeHead(200, { 'content-type': 'text/plain' }).end('hello');
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const to = (path) => `http://127.0.0.1:${server.address().port}${path}`;
  const local = { allowLocal: true, timeout: 300 };
  assert.deepEqual(await requestFor({ url: to('/'), method: 'post', headers: { Cookie: 'a=b', 'X-Key': 'k' }, body: 'x' }, ['127.0.0.1'], local), { status: 200, type: 'text/plain', text: 'hello' });
  assert.deepEqual(heard[0], ['POST', undefined, 'k']);
  assert.equal((await requestFor({ url: to('/away') }, ['127.0.0.1'], local)).status, 302, 'a redirect is not followed');
  await refused({ url: to('/large') }, ['127.0.0.1'], /too large/, local);
  await refused({ url: to('/slow') }, ['127.0.0.1'], /did not answer/, local);
});

test('the frame of plugins is a page without a site, and may load nothing at all', async (t) => {
  const { base } = await crewed(t);
  const answer = await fetch(`${base}/plugin-frame`);
  const rules = answer.headers.get('content-security-policy');
  assert.match(rules, /^default-src 'none'; script-src 'sha256-[\w+/=]+' blob:; worker-src blob:;.*frame-ancestors 'self'; sandbox allow-scripts$/);
  assert.equal(rules.includes('allow-same-origin') || /script-src[^;]*'self'/.test(rules), false);
  assert.match(await answer.text(), /<script type="text\/plain" id="runtime">/);
});

test('the example plugin can be installed as it is', async (t) => {
  const { owner, at } = await crewed(t);
  const read = (name) => fs.readFileSync(new URL(`../docs/examples/plugins/reading-time/${name}`, import.meta.url), 'utf8');
  const about = readManifest(read('manifest.json'));
  const { status, body } = await owner.post(`${at}/plugins`, JSON.stringify({ manifest: read('manifest.json'), code: read('main.js'), permissions: about.permissions }), TYPE);
  assert.equal(status, 201);
  assert.deepEqual(body.plugins[0].permissions, ['read', 'write', 'ui']);
});
