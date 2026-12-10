import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO, seed } from '../scripts/seed.js';
import { client, signUp, startApp } from './helpers.js';

test('the demo has two users who share a galaxy of linked stars', async (t) => {
  const { base, db } = await startApp(t);
  const visitor = await signUp(base, 'visitor');
  await visitor.post('/api/galaxies', { name: 'Solar System' });
  assert.ok(seed(db, { bcryptRounds: 4 }) >= 30);
  for (const { email, password, role } of DEMO) {
    const user = client(base);
    assert.equal((await user.post('/api/login', { email, password })).status, 200);
    const [galaxy, ...others] = (await user.get('/api/galaxies')).body.galaxies;
    assert.deepEqual([galaxy.name, galaxy.role, galaxy.crew, others.length], ['Solar System', role, 2, 0]);
  }
  // Only these are missing on purpose: the notes invite you to light them.
  assert.deepEqual(db.prepare('SELECT DISTINCT target FROM star_links WHERE to_id IS NULL ORDER BY target').pluck().all(), ['dragonfly', 'europa clipper']);

  const everything = () => ['users', 'galaxies', 'stars'].map((table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get());
  const before = everything();
  assert.equal(seed(db, { bcryptRounds: 4 }), 0);
  assert.deepEqual(everything(), before);
  assert.ok(seed(db, { bcryptRounds: 4, isReset: true }) >= 30);
  assert.deepEqual(everything(), before);
  assert.equal((await visitor.get('/api/galaxies')).body.galaxies.length, 1);
});
