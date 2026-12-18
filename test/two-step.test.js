import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeResetLink, setAccountType } from '../src/server/accounts.js';
import { codeAt, fromBase32, newRecoveryCodes, stepAt, stepOfCode, toBase32 } from '../src/server/two-step.js';
import { client, signUp, startApp } from './helpers.js';

const PASSWORD = 'correct horse';
const login = (base, name, password = PASSWORD) => {
  const browser = client(base);
  return browser.post('/api/login', { email: `${name}@example.com`, password }).then((answer) => ({ browser, answer }));
};
/** The code an app shows, `ahead` steps of 30 seconds from now. */
const codeNow = (secret, ahead = 0) => codeAt(secret, stepAt(new Date()) + ahead);

test('the codes are those of RFC 6238, and one is accepted once, with 30 seconds either way', () => {
  const secret = toBase32(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(fromBase32(secret).toString(), '12345678901234567890');
  for (const [seconds, code] of [[59, '94287082'], [1111111109, '07081804'], [1234567890, '89005924'], [20000000000, '65353130']]) {
    assert.equal(codeAt(secret, Math.floor(seconds / 30), 8), code);
  }
  const at = new Date(1111111109_000);
  const step = Math.floor(1111111109 / 30);
  assert.equal(stepOfCode(secret, '081804', at, null), step);
  assert.equal(stepOfCode(secret, codeAt(secret, step - 1), at, null), step - 1);
  assert.equal(stepOfCode(secret, codeAt(secret, step + 1), at, null), step + 1);
  assert.equal(stepOfCode(secret, codeAt(secret, step + 2), at, null), null);
  assert.equal(stepOfCode(secret, '081804', at, step), null);
  assert.equal(stepOfCode(secret, '81804', at, null), null);
  const codes = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.ok(codes.every((code) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(code)));
});

test('somebody turns on two-step sign-in, and then signs in with a code from the app or a recovery code', async (t) => {
  const { base, db } = await startApp(t);
  const alice = await signUp(base, 'alice');
  assert.deepEqual((await alice.get('/api/account/two-step')).body, { isOn: false, codesLeft: 0 });
  assert.equal((await alice.post('/api/account/two-step/start', { password: 'wrong one' })).status, 400);
  // A code before there is a secret to check it against.
  assert.equal((await alice.post('/api/account/two-step', { code: '123456' })).status, 409);

  const { secret, address } = (await alice.post('/api/account/two-step/start', { password: PASSWORD })).body;
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(address, `otpauth://totp/HELIOS%3Aalice%40example.com?secret=${secret}&issuer=HELIOS&algorithm=SHA1&digits=6&period=30`);
  assert.equal((await alice.post('/api/account/two-step', { code: '000000' === codeNow(secret) ? '111111' : '000000' })).status, 400);
  const turnedOn = await alice.post('/api/account/two-step', { code: codeNow(secret) });
  assert.equal(turnedOn.status, 201);
  const { recoveryCodes } = turnedOn.body;
  assert.equal(recoveryCodes.length, 10);
  assert.deepEqual((await alice.get('/api/account/two-step')).body, { isOn: true, codesLeft: 10 });
  // Only hashes are kept of the recovery codes.
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM two_step_recovery').all()), new RegExp(recoveryCodes[0].replace('-', '')));
  // Signed in browsers stay signed in.
  assert.equal((await alice.get('/api/galaxies')).status, 200);

  // The password alone is not enough any more.
  const first = await login(base, 'alice');
  assert.deepEqual([first.answer.status, first.answer.body], [200, { needsCode: true }]);
  assert.equal((await first.browser.get('/api/me')).body.user, null);
  assert.equal((await first.browser.get('/api/galaxies')).status, 401);
  // The code that turned it on was used, and the code goes to the browser that gave the password, not another.
  assert.equal((await first.browser.post('/api/login/code', { code: codeNow(secret) })).status, 400);
  assert.equal((await client(base).post('/api/login/code', { code: codeNow(secret, 1) })).status, 401);
  const signedIn = await first.browser.post('/api/login/code', { code: codeNow(secret, 1) });
  assert.deepEqual([signedIn.status, signedIn.body.user.email], [200, 'alice@example.com']);
  // The session that waited for the code was kept for minutes, the one that is signed in for as long as any.
  const expires = (answer) => Date.parse(/Expires=([^;]+)/.exec(answer.setCookie)[1]) - Date.now();
  assert.ok(expires(first.answer) <= 5 * 60_000);
  assert.ok(expires(signedIn) > 24 * 3600_000);
  assert.equal((await first.browser.get('/api/galaxies')).status, 200);

  // A recovery code works once, typed as it may be.
  const second = await login(base, 'alice');
  assert.equal((await second.browser.post('/api/login/code', { code: ` ${recoveryCodes[3].toUpperCase().replace('-', ' ')} ` })).status, 200);
  const third = await login(base, 'alice');
  assert.equal((await third.browser.post('/api/login/code', { code: recoveryCodes[3] })).status, 400);
  assert.equal((await alice.get('/api/account/two-step')).body.codesLeft, 9);

  // After five wrong codes (the used recovery code was the first), the password has to be given again.
  for (let n = 0; n < 3; n += 1) assert.equal((await third.browser.post('/api/login/code', { code: 'abcde-abcde' })).status, 400);
  const lastTry = await third.browser.post('/api/login/code', { code: 'abcde-abcde' });
  assert.deepEqual([lastTry.status, lastTry.body.error], [401, 'That was the wrong code too often. Sign in again.']);
  assert.equal((await third.browser.post('/api/login/code', { code: recoveryCodes[4] })).status, 401);

  // New recovery codes replace the old ones.
  assert.equal((await alice.post('/api/account/two-step/recovery', { password: 'wrong one' })).status, 400);
  const renewed = (await alice.post('/api/account/two-step/recovery', { password: PASSWORD })).body.recoveryCodes;
  const fourth = await login(base, 'alice');
  assert.equal((await fourth.browser.post('/api/login/code', { code: recoveryCodes[5] })).status, 400);
  assert.equal((await fourth.browser.post('/api/login/code', { code: renewed[0] })).status, 200);

  // Off again, with the password: the password is enough again.
  assert.equal((await alice.post('/api/account/two-step/off', { password: 'wrong one' })).status, 400);
  assert.equal((await alice.post('/api/account/two-step/off', { password: PASSWORD })).status, 204);
  assert.deepEqual((await alice.get('/api/account/two-step')).body, { isOn: false, codesLeft: 0 });
  assert.equal((await login(base, 'alice')).answer.body.user.email, 'alice@example.com');
});

test('a reset link and a lock do not get around the code, and an admiral turns it off for somebody', async (t) => {
  const { base, db } = await startApp(t);
  const [boss, admin, alice] = await Promise.all(['boss', 'admin', 'alice'].map((name) => signUp(base, name)));
  setAccountType({ db, email: 'boss@example.com', type: 'superadmin' });
  setAccountType({ db, email: 'admin@example.com', type: 'admin' });
  const { secret } = (await alice.post('/api/account/two-step/start', { password: PASSWORD })).body;
  await alice.post('/api/account/two-step', { code: codeNow(secret) });
  const aliceId = db.prepare("SELECT id FROM users WHERE email = 'alice@example.com'").pluck().get();
  const row = (await boss.get('/api/admin/accounts')).body.accounts.find((one) => one.id === aliceId);
  assert.equal(row.twoStep, true);
  assert.ok(!JSON.stringify(row).includes(secret));

  // A new password from a reset link still asks for the code.
  const { token } = makeResetLink({ db, email: 'alice@example.com' });
  const browser = client(base);
  assert.deepEqual((await browser.post(`/api/reset/${token}`, { password: 'battery staple' })).body, { needsCode: true });
  assert.equal((await browser.get('/api/me')).body.user, null);
  assert.equal((await browser.post('/api/login/code', { code: codeNow(secret, 1) })).status, 200);

  // A lock while the code is asked for keeps the account shut.
  const waiting = await login(base, 'alice', 'battery staple');
  await admin.put(`/api/admin/accounts/${aliceId}/lock`, { isLocked: true });
  assert.equal((await waiting.browser.post('/api/login/code', { code: codeNow(secret, -1) })).status, 403);
  await admin.put(`/api/admin/accounts/${aliceId}/lock`, { isLocked: false });

  // Only an admiral turns it off, with their own password.
  const at = `/api/admin/accounts/${aliceId}/two-step-off`;
  assert.equal((await admin.post(at, { password: PASSWORD })).status, 403);
  assert.equal((await boss.post(at, { password: 'wrong one' })).status, 400);
  const off = await boss.post(at, { password: PASSWORD });
  assert.deepEqual([off.status, off.body.account.twoStep], [200, false]);
  assert.equal((await boss.post(at, { password: PASSWORD })).status, 409);
  assert.equal((await login(base, 'alice', 'battery staple')).answer.body.user.email, 'alice@example.com');
  const { entries } = (await boss.get('/api/admin/log')).body;
  assert.deepEqual(entries.filter((one) => one.action === 'two-step-off').map((one) => [one.actor.name, one.target.name]), [['boss', 'alice']]);
});
