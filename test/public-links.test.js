import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { crewed } from './helpers.js';

const png = (background = '#0af') => sharp({ create: { width: 20, height: 10, channels: 3, background } }).png().toBuffer();

/** A galaxy with Moons (Io, Europa, and Small with Phobos) and Earth at the top, all written by the owner. */
async function started(t, options) {
  const crew = await crewed(t, options);
  const ownerId = crew.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get('owner@example.com');
  const [io, europa, phobos, earth] = crew.tree.addAll(crew.galaxy, ownerId, [
    { path: ['Moons'], title: 'Io', body: '# Io\n\nThe most volcanic world, pulled by [[Europa]] and [[Earth]]. #moon\n\n<script>alert(1)</script>' },
    { path: ['Moons'], title: 'Europa', body: 'Ice over an ocean. Back to [[Io]].' },
    { path: ['Moons', 'Small'], title: 'Phobos', body: 'Tiny.' },
    { path: [], title: 'Earth', body: 'Home.' },
  ]);
  const moons = crew.db.prepare("SELECT id FROM sectors WHERE galaxy_id = ? AND name = 'Moons'").pluck().get(crew.galaxy);
  const share = (user, target) => user.post(`${crew.at}/public-links`, target);
  /** A visitor without an account. */
  const visit = async (address) => {
    const response = await fetch(crew.base + address);
    return { status: response.status, headers: response.headers, html: await response.text() };
  };
  return { ...crew, io, europa, phobos, earth, moons, share, visit };
}

test('only an owner makes a read-only link, for one star or one sector, and can stop it', async (t) => {
  const { at, owner, editor, viewer, outsider, io, moons, share, visit, db, elsewhere } = await started(t);
  assert.equal((await share(editor, { star: io })).status, 403);
  assert.equal((await share(viewer, { star: io })).status, 403);
  assert.equal((await share(outsider, { star: io })).status, 404);
  assert.equal((await share(owner, {})).status, 400);
  assert.equal((await share(owner, { star: io, sector: moons })).status, 400);
  assert.equal((await share(owner, { star: 99_999 })).status, 404);
  const theirs = db.prepare('SELECT id FROM sectors WHERE galaxy_id = ?').pluck().get(elsewhere);
  if (theirs) assert.equal((await share(owner, { sector: theirs })).status, 404);

  const made = await share(owner, { star: io });
  assert.equal(made.status, 201);
  assert.match(made.body.link.token, /^[\w-]{32}$/);
  // The same star has one link.
  const again = await share(owner, { star: io });
  assert.equal(again.status, 200);
  assert.equal(again.body.link.token, made.body.link.token);
  assert.equal((await share(owner, { sector: moons })).status, 201);

  const listed = await owner.get(`${at}/public-links`);
  assert.deepEqual(listed.body.links.map(({ kind, name }) => ({ kind, name })), [{ kind: 'sector', name: 'Moons' }, { kind: 'star', name: 'Io' }]);
  assert.equal((await editor.get(`${at}/public-links`)).status, 403);

  assert.equal((await visit(`/p/${made.body.link.token}`)).status, 200);
  assert.equal((await editor.del(`${at}/public-links/${made.body.link.id}`)).status, 403);
  assert.equal((await owner.del(`${at}/public-links/${made.body.link.id}`)).status, 204);
  const stopped = await visit(`/p/${made.body.link.token}`);
  assert.equal(stopped.status, 404);
  assert.match(stopped.html, /does not work/);
});

test('the page of a star shows its text, without anything about the crew, scripts or a way to sign in', async (t) => {
  const { owner, io, share, visit } = await started(t);
  const { body } = await share(owner, { star: io });
  const page = await visit(`/p/${body.link.token}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(page.headers.get('set-cookie'), null);
  assert.match(page.html, /<meta name="robots" content="noindex/);
  assert.match(page.html, /The most volcanic world/);
  assert.match(page.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(page.html, /<script/i);
  assert.doesNotMatch(page.html, /owner|Secret galaxy/);
  // Stars that are not shared are only words.
  assert.doesNotMatch(page.html, /href="[^"]*star/);
  assert.match(page.html, /Europa/);
});

test('a sector link shows the stars in it at any depth, and nothing outside it', async (t) => {
  const { owner, io, europa, phobos, earth, moons, share, visit } = await started(t);
  const { body } = await share(owner, { sector: moons });
  const base = `/p/${body.link.token}`;
  const index = await visit(base);
  assert.equal(index.status, 200);
  for (const [title, id] of [['Io', io], ['Europa', europa], ['Phobos', phobos]]) {
    assert.match(index.html, new RegExp(`href="${base}/star/${id}">${title}<`));
  }
  assert.doesNotMatch(index.html, /Earth/);
  const page = await visit(`${base}/star/${io}`);
  assert.equal(page.status, 200);
  assert.match(page.html, new RegExp(`href="${base}/star/${europa}"`));
  assert.doesNotMatch(page.html, new RegExp(`/star/${earth}`));
  assert.equal((await visit(`${base}/star/${earth}`)).status, 404);
  assert.equal((await visit(`${base}/star/abc`)).status, 404);
  assert.equal((await visit(`/p/${'x'.repeat(32)}`)).status, 404);
});

test('a picture in a shared star can be seen through the link, other pictures cannot', async (t) => {
  const crew = await started(t);
  const { base, at, owner, editor, io, europa, share, visit, db } = crew;
  const add = async (background) => (await (await fetch(`${base}${at}/pictures?name=map.png`, { method: 'POST', headers: { 'Content-Type': 'image/png', cookie: editor.cookie }, body: await png(background) })).json()).name;
  const shown = await add();
  db.prepare('UPDATE stars SET body = ? WHERE id = ?').run(`A map: ![Map](pictures/${shown})`, io);
  const hidden = await add('#f00');
  assert.notEqual(hidden, shown);
  db.prepare('UPDATE stars SET body = ? WHERE id = ?').run(`Secret: ![Other](pictures/${hidden})`, europa);
  const { body } = await share(owner, { star: io });
  const token = body.link.token;
  const page = await visit(`/p/${token}`);
  // A picture's address names the star it is in, so that only that star's text has to be read.
  assert.match(page.html, new RegExp(`<img src="/p/${token}/star/${io}/pictures/${shown}" alt="Map"`));
  const picture = await fetch(`${base}/p/${token}/star/${io}/pictures/${shown}`);
  assert.equal(picture.status, 200);
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/p/${token}/star/${io}/pictures/${hidden}`)).status, 404);
  assert.equal((await fetch(`${base}/p/${token}/star/${europa}/pictures/${hidden}`)).status, 404, 'Europa is not shared');
  assert.equal((await fetch(`${base}/p/${token}/pictures/${shown}`)).status, 404, 'no address without its star');

  // Through a sector, each star shows its own pictures, and not those of the other stars.
  const { body: sectorShare } = await share(owner, { sector: crew.moons });
  const through = `${base}/p/${sectorShare.link.token}/star`;
  assert.equal((await fetch(`${through}/${europa}/pictures/${hidden}`)).status, 200);
  assert.equal((await fetch(`${through}/${io}/pictures/${hidden}`)).status, 404);
  assert.equal((await fetch(`${through}/${crew.earth}/pictures/${shown}`)).status, 404, 'Earth is outside the sector');
});

test('a star in Wreckage is not shown until it is restored, and too many requests are refused', async (t) => {
  const { at, owner, editor, io, share, visit } = await started(t, { publicLimit: 6 });
  const { body } = await share(owner, { star: io });
  const address = `/p/${body.link.token}`;
  assert.equal((await visit(address)).status, 200);
  assert.equal((await editor.del(`${at}/stars/${io}`)).status, 204);
  assert.equal((await visit(address)).status, 404);
  const [wreck] = (await editor.get(`${at}/wreckage`)).body.wrecks;
  assert.equal((await editor.post(`${at}/wreckage/${wreck.id}/restore`)).status, 200);
  assert.equal((await visit(address)).status, 200);
  for (let n = 0; n < 3; n += 1) await visit(address);
  const refused = await visit(address);
  assert.equal(refused.status, 429);
  assert.match(refused.headers.get('x-robots-tag'), /noindex/);
});
