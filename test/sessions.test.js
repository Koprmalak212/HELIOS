import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { client, crewed, signUp, startApp } from './helpers.js';
import { connect } from './live-client.js';

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function signInAs(base, name, agent) {
  const browser = client(base);
  const signedIn = await browser.post('/api/login', { email: `${name}@example.com`, password: 'correct horse' }, { 'user-agent': agent });
  assert.equal(signedIn.status, 200);
  return browser;
}

test('the list shows where you are signed in, with this browser first', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  await signInAs(base, 'alice', FIREFOX);
  await signInAs(base, 'alice', PHONE);

  const { sessions } = (await alice.get('/api/sessions')).body;
  assert.equal(sessions.length, 3);
  assert.equal(sessions[0].isThis, true);
  assert.deepEqual(sessions.slice(1).map((one) => one.agent).sort(), ['Firefox on Windows', 'Safari on iPhone']);
  for (const one of sessions) {
    assert.match(one.id, /^[0-9a-f]{16}$/);
    assert.ok(!alice.cookie.includes(one.id), 'the list never shows a session cookie');
    assert.ok(Date.parse(one.createdAt) && Date.parse(one.lastUsedAt));
  }
});

test('signing out another session ends it and its live connections', async (t) => {
  const { base, owner, galaxy } = await crewed(t);
  const laptop = await signInAs(base, 'owner', FIREFOX);
  const tab = await connect(base, laptop, galaxy);
  const other = (await owner.get('/api/sessions')).body.sessions.find((one) => !one.isThis);

  assert.equal((await owner.del(`/api/sessions/${other.id}`)).status, 204);
  assert.equal((await laptop.get('/api/galaxies')).status, 401);
  await tab.closed();
  assert.equal((await owner.get('/api/galaxies')).status, 200);
});

test('sign out everywhere else keeps only this browser', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const laptop = await signInAs(base, 'alice', FIREFOX);
  const phone = await signInAs(base, 'alice', PHONE);

  const ended = await alice.post('/api/sessions/end-others');
  assert.equal(ended.status, 200);
  assert.equal(ended.body.ended, 2);
  assert.equal((await laptop.get('/api/galaxies')).status, 401);
  assert.equal((await phone.get('/api/galaxies')).status, 401);
  assert.equal((await alice.get('/api/sessions')).body.sessions.length, 1);
});

test('nobody can end the session of somebody else, and this one ends with Sign out', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const bob = await signUp(base, 'bob');
  const [bobs] = (await bob.get('/api/sessions')).body.sessions;
  const [mine] = (await alice.get('/api/sessions')).body.sessions;

  assert.equal((await alice.del(`/api/sessions/${bobs.id}`)).status, 404);
  assert.equal((await bob.get('/api/galaxies')).status, 200);
  assert.equal((await alice.del(`/api/sessions/${mine.id}`)).status, 400);
  assert.equal((await alice.del('/api/sessions/not-an-id')).status, 404);
});

test('a request that is still running when its session ends does not bring the session back', async (t) => {
  const { base } = await startApp(t);
  const alice = await signUp(base, 'alice');
  const laptop = await signInAs(base, 'alice', FIREFOX);
  const slow = http.request(`${base}/api/galaxies`, { method: 'POST', headers: { cookie: laptop.cookie, 'content-type': 'application/json' } });
  const answered = new Promise((done) => { slow.on('response', (response) => { response.resume(); done(response.statusCode); }); });
  slow.write('{"name":');
  await new Promise((done) => { setTimeout(done, 100); });
  assert.equal((await alice.post('/api/sessions/end-others')).body.ended, 1);
  slow.end('"Late"}');
  await answered;
  assert.equal((await laptop.get('/api/galaxies')).status, 401);
  assert.equal((await alice.get('/api/sessions')).body.sessions.length, 1);
});
