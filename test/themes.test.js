import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { openDb } from '../src/server/db.js';
import { DEFAULT_THEME, THEME_KEYS, THEMES } from '../src/shared/themes.js';
import { crewed, join, signUp, startApp } from './helpers.js';
import { connect } from './live-client.js';

const css = (file) => fs.readFileSync(new URL(`../src/client/css/${file}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The names and values of each block for a theme. */
function blocksOf(text, selector) {
  return new Map([...text.matchAll(selector)].map(([, key, body]) => [key, Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]))]));
}
const palettes = new Map([
  ...blocksOf(css('app'), /:root, \[data-theme="([\w-]+)"\][^{]*\{([^}]*)\}/g),
  ...blocksOf(css('themes'), /^\[data-theme="([\w-]+)"\] \{([^}]*)\}/gm),
]);

const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
function contrast(one, other) {
  const [most, least] = [light(one), light(other)].sort((a, b) => b - a);
  return (most + 0.05) / (least + 0.05);
}

test('every theme gives a value to all that a theme changes', () => {
  assert.deepEqual([...palettes.keys()], THEME_KEYS);
  // On the maps the others use what they have on a page, see the top of themes.css.
  const names = Object.keys(palettes.get(DEFAULT_THEME)).filter((name) => !name.startsWith('sky-') && !name.startsWith('font-'));
  for (const { key, fonts } of THEMES) {
    const palette = palettes.get(key);
    assert.deepEqual(names.filter((name) => !palette[name]), [], `${key} has every colour`);
    assert.ok(palette['font-heading'] && palette['font-note'], `${key} has its letters`);
    for (const [name, value] of Object.entries(palette)) {
      if (name === 'light' || name === 'sky-light') assert.match(value, /^\d{1,3} \d{1,3} \d{1,3}$/, `${key} ${name}`);
      else if (!name.startsWith('font-')) assert.match(value, /^#[\da-f]{6}$/, `${key} ${name}`);
    }
    // What is loaded is what the css names.
    for (const family of (fonts ?? '').split('&family=').filter(Boolean)) {
      assert.ok(`${palette['font-heading']} ${palette['font-note']}`.includes(`'${family.split(':')[0].replaceAll('+', ' ')}'`), `${key} uses ${family}`);
    }
  }
});

test('everything can be read in every theme', () => {
  for (const [key, palette] of palettes) {
    const least = (name, on, wanted) => {
      const found = contrast(palette[name], palette[on]);
      assert.ok(found >= wanted, `${key}: ${name} on ${on} is ${found.toFixed(2)}, and has to be ${wanted}`);
    };
    for (const on of ['space', 'ground', 'planet', 'card', 'raised']) {
      for (const name of ['ink', 'ink-2', 'ink-3', 'gold', 'gold-light', 'air', 'danger', 'code']) least(name, on, 4.5);
    }
    least('on-gold', 'gold', 4.5);
    least('on-gold', 'gold-light', 4.5);
    least('ink', 'selected', 4.5);
    least('ink', 'match', 4.5);
    least('gold-light', 'match', 4.5);
    // The edge of a field.
    for (const on of ['ground', 'planet', 'card']) least('line-strong', on, 3);
  }
});

test('the theme of an account is yours, on every device', async (t) => {
  const { base } = await startApp(t);
  const [ada, bob] = await Promise.all([signUp(base, 'ada'), signUp(base, 'bob')]);
  assert.equal((await ada.get('/api/me')).body.user.theme, 'helios');
  assert.equal((await ada.put('/api/account/theme', { theme: 'mars' })).body.user.theme, 'mars');
  assert.equal((await ada.get('/api/me')).body.user.theme, 'mars');
  assert.equal((await bob.get('/api/me')).body.user.theme, 'helios');
  for (const theme of ['pluto', '', null, undefined, ['mars'], 'mars"]']) assert.equal((await ada.put('/api/account/theme', { theme })).status, 400, String(theme));
  // Saving your name keeps it.
  const { displayName, color, timezone } = (await ada.get('/api/me')).body.user;
  assert.equal((await ada.put('/api/settings', { displayName, color, timezone })).body.user.theme, 'mars');
  assert.equal((await fetch(`${base}/api/account/theme`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"theme":"mars"}' })).status, 401);
});

test('owners give a galaxy a theme of HELIOS, or one in a css file, and never both', async (t) => {
  const { owner, editor, viewer, outsider, galaxy, at, base } = await crewed(t);
  for (const [person, status] of [[editor, 403], [viewer, 403], [outsider, 404]]) assert.equal((await person.put(`${at}/theme`, { theme: 'europa' })).status, status);
  assert.equal((await owner.put(`${at}/theme`, { theme: 'pluto' })).status, 400);
  const { body: { secret } } = await owner.post('/api/tokens', { name: 'Script', galaxyId: galaxy, access: 'write', expiresInDays: 30, password: 'correct horse' });
  assert.equal((await fetch(`${base}${at}/theme`, { method: 'PUT', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: '{"theme":"mars"}' })).status, 403);

  const live = await connect(base, viewer, galaxy);
  t.after(() => live.close());
  const told = live.until(() => live.messages.some(({ type }) => type === 'styles'), 'the theme');
  const look = (await owner.put(`${at}/theme`, { theme: 'europa' })).body;
  assert.deepEqual([look.theme, look.clusterTheme, look.styles], ['europa', null, []]);
  await told;
  assert.equal((await viewer.get(at)).body.galaxy.theme, 'europa');

  const added = await owner.post(`${at}/styles?kind=theme&name=Night`, '.theme-dark { --background-primary: #123 }', { 'Content-Type': 'text/css' });
  assert.deepEqual([added.body.theme, added.body.styles[0].isOn], [null, true]);
  await owner.post(`${at}/styles?kind=snippet&name=Wide`, 'img { border: 0 }', { 'Content-Type': 'text/css' });
  const back = (await owner.put(`${at}/theme`, { theme: 'moon' })).body;
  assert.deepEqual([back.theme, back.styles.map(({ name, isOn }) => [name, isOn])], ['moon', [['Night', false], ['Wide', true]]]);
  const on = (await owner.put(`${at}/styles/${added.body.styles[0].id}`, { isOn: true })).body;
  assert.deepEqual([on.theme, on.styles[0].isOn], [null, true]);
  // No theme of its own: everybody sees theirs.
  const none = (await owner.put(`${at}/theme`, { theme: null })).body;
  assert.deepEqual([none.theme, none.styles[0].isOn], [null, false]);
});

test('owners of a cluster give it a theme, which its galaxies follow', async (t) => {
  const { base } = await startApp(t);
  const [boss, manager, member, guest, outsider] = await Promise.all(['boss', 'manager', 'member', 'guest', 'outsider'].map((name) => signUp(base, name)));
  const { id } = (await boss.post('/api/clusters', { name: 'Telescope team' })).body.cluster;
  for (const [person, rank] of [[manager, 'manager'], [member, 'member']]) {
    const { body } = await boss.post(`/api/clusters/${id}/invites`, { email: 'guest@example.com', rank });
    assert.equal((await person.post(`/api/cluster-invites/${body.invite.token}/accept`)).status, 200);
  }
  const galaxy = (await boss.post('/api/galaxies', { name: 'Comets', cluster: id, openTo: 'member', clusterRole: 'editor' })).body.galaxy.id;
  assert.equal((await join(boss, galaxy, guest, 'viewer')).status, 200);

  for (const [person, status] of [[manager, 403], [member, 403], [guest, 404], [outsider, 404]]) assert.equal((await person.put(`/api/clusters/${id}/theme`, { theme: 'orion' })).status, status);
  assert.equal((await boss.put(`/api/clusters/${id}/theme`, { theme: 'pluto' })).status, 400);
  const live = await connect(base, member, galaxy);
  t.after(() => live.close());
  const told = live.until(() => live.messages.some(({ type }) => type === 'styles'), 'the theme');
  assert.equal((await boss.put(`/api/clusters/${id}/theme`, { theme: 'orion' })).body.cluster.theme, 'orion');
  await told;
  assert.equal((await member.get(`/api/clusters/${id}`)).body.cluster.theme, 'orion');
  // Also for somebody who is only in the galaxy.
  for (const person of [member, guest]) {
    const { theme, cluster } = (await person.get(`/api/galaxies/${galaxy}`)).body.galaxy;
    assert.deepEqual([theme, cluster.theme], [null, 'orion']);
    assert.equal((await person.get(`/api/galaxies/${galaxy}/styles`)).body.clusterTheme, 'orion');
  }
  // Its name is changed without the theme.
  assert.equal((await boss.put(`/api/clusters/${id}`, { name: 'Telescopes', about: '' })).body.cluster.theme, 'orion');
  assert.equal((await boss.put(`/api/clusters/${id}/theme`, { theme: null })).body.cluster.theme, null);
});

test('a database from before the themes gets them', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-themes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'old.db');
  openDb(file).close();
  const old = new Database(file);
  for (const table of ['users', 'clusters', 'galaxies']) old.exec(`ALTER TABLE ${table} DROP COLUMN theme`);
  old.prepare("INSERT INTO users (email, password_hash, display_name, color, timezone, created_at) VALUES ('ada@example.com', 'x', 'Ada', '#f7a94b', 'UTC', '2026-01-01')").run();
  old.prepare("INSERT INTO galaxies (name, created_at) VALUES ('Old', '2026-01-01')").run();
  old.close();
  const db = openDb(file);
  assert.equal(db.prepare('SELECT theme FROM users').pluck().get(), DEFAULT_THEME);
  assert.equal(db.prepare('SELECT theme FROM galaxies').pluck().get(), null);
  db.close();
});
