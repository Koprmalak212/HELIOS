import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

const DAY = 86_400_000;

/**
 * A crew with a clock the test can move, and a small galaxy:
 *   Saturn (links to Titan), Moons/Titan, Moons/Enceladus, Moons/Far/Iapetus
 */
async function started(t, options = {}) {
  const clock = { at: Date.parse('2026-12-17T09:00:00Z') };
  const crew = await crewed(t, { now: () => new Date(clock.at), ...options });
  const { db, editor, owner, at, galaxy } = crew;
  const idOf = (name) => db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(`${name}@example.com`);
  const add = (stars) => crew.tree.addAll(galaxy, idOf('editor'), stars);
  const [saturn, titan, enceladus, iapetus] = add([
    { path: [], title: 'Saturn', body: 'See [[Titan]]' },
    { path: ['Moons'], title: 'Titan', body: 'Orange haze' },
    { path: ['Moons'], title: 'Enceladus', body: 'Ice' },
    { path: ['Moons', 'Far'], title: 'Iapetus', body: 'Two-faced' },
  ]);
  const sectorId = (name) => db.prepare('SELECT id FROM sectors WHERE galaxy_id = ? AND name = ?').pluck().get(galaxy, name);
  const backup = async (name = 'A') => (await owner.post(`${at}/backups`, { name })).body.backup.id;
  const differences = async (id) => (await editor.get(`${at}/backups/${id}`)).body;
  const restore = (id, what, user = owner) => user.post(`${at}/backups/${id}/restore`, what);
  const write = (star, text) => editor.put(`${at}/stars/${star}/text`, text, { 'Content-Type': 'text/markdown' });
  const move = (star, title, sector = null) => editor.put(`${at}/stars/${star}`, { title, sectorId: sector });
  const text = (star) => db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(star);
  const versions = async (star) => (await editor.get(`${at}/stars/${star}/versions`)).body.versions;
  /** Every star with the names above it, its text and where its links lead. Nothing about numbers. */
  const picture = () => {
    const sectors = new Map(db.prepare('SELECT id, parent_id AS parent, name FROM sectors WHERE galaxy_id = ?').all(galaxy).map((one) => [one.id, one]));
    const path = (id) => (id === null ? '' : `${path(sectors.get(id).parent)}${sectors.get(id).name}/`);
    const stars = db.prepare('SELECT id, sector_id AS sector, title, body FROM stars WHERE galaxy_id = ?').all(galaxy);
    const named = new Map(stars.map((one) => [one.id, { ...one, name: path(one.sector) + one.title }]));
    const links = db.prepare('SELECT target, to_id AS at FROM star_links WHERE from_id = ? ORDER BY target');
    return {
      sectors: [...sectors.keys()].map(path).sort(),
      stars: [...named.values()].map(({ id, name, body }) => [name, body, links.all(id).map((link) => `${link.target} → ${named.get(link.at)?.name ?? 'nothing'}`)]).sort(),
    };
  };
  return { ...crew, clock, add, saturn, titan, enceladus, iapetus, sectorId, backup, differences, restore, write, move, text, versions, picture };
}
const brief = ({ stars }) => stars.map((star) => [star.title, star.kinds.join(' ')]).sort();

test('comparing says what was added, deleted, changed, renamed and moved', async (t) => {
  const { editor, viewer, outsider, at, backup, differences, write, move, add, saturn, titan, enceladus, iapetus, sectorId } = await started(t);
  const id = await backup();
  assert.deepEqual(await differences(id).then(({ stars, sectors, parts, counts, total }) => ({ stars, sectors, parts, counts, total })), {
    stars: [], sectors: [], parts: [], total: 0, counts: { changed: 0, renamed: 0, moved: 0, deleted: 0, added: 0 },
  });
  await write(saturn, 'Other text');
  await move(titan, 'Titan VI', null);
  await editor.del(`${at}/stars/${enceladus}`);
  add([{ path: ['New'], title: 'Rhea', body: '' }]);
  // Its sector gets another name. The star itself did not move.
  await editor.put(`${at}/sectors/${sectorId('Far')}`, { name: 'Far away', parentId: sectorId('Moons') });

  const found = await differences(id);
  assert.deepEqual(brief(found), [['Enceladus', 'deleted'], ['Rhea', 'added'], ['Saturn', 'changed'], ['Titan', 'renamed moved']]);
  assert.deepEqual(found.counts, { changed: 1, renamed: 1, moved: 1, deleted: 1, added: 1 });
  const moved = (await editor.get(`${at}/backups/${id}?kind=moved`)).body;
  assert.deepEqual([brief(moved), moved.counts, moved.total], [[['Titan', 'renamed moved']], found.counts, 4]);
  assert.equal((await editor.get(`${at}/backups/${id}?kind=other`)).status, 400);
  assert.deepEqual(found.stars.find((star) => star.title === 'Titan'), {
    id: titan, kinds: ['renamed', 'moved'], title: 'Titan', sector: sectorId('Moons'), path: ['Moons'], now: { id: titan, title: 'Titan VI', path: [] },
  });
  assert.deepEqual(found.sectors.map((sector) => [sector.path.join('/'), sector.kinds.join(), sector.now?.path.join('/')]).sort(), [
    ['Moons/Far', 'renamed', 'Moons/Far away'], ['New', 'added', 'New'],
  ]);

  const one = (await editor.get(`${at}/backups/${id}/stars/${saturn}`)).body;
  assert.equal(one.star.text, 'See [[Titan]]');
  assert.equal(one.star.updatedBy, 'editor');
  assert.deepEqual(one.now, { id: saturn, title: 'Saturn', path: [], text: 'Other text' });
  assert.equal((await editor.get(`${at}/backups/${id}/stars/${enceladus}`)).body.now, null);
  assert.equal((await editor.get(`${at}/backups/${id}/stars/${iapetus + 99}`)).status, 404);
  assert.equal((await editor.get(`${at}/backups/${id + 99}`)).status, 404);
  for (const [person, status] of [[viewer, 403], [outsider, 404]]) {
    assert.equal((await person.get(`${at}/backups/${id}`)).status, status);
    assert.equal((await person.get(`${at}/backups/${id}/stars/${saturn}`)).status, status);
    assert.equal((await person.post(`${at}/backups/${id}/restore`, { star: saturn })).status, status);
  }
});

test('one star gets its text, name and place back, for who has it open too, and its history has what it was', async (t) => {
  const { base, editor, owner, galaxy, at, backup, restore, write, move, titan, saturn, versions, picture, text } = await started(t);
  const id = await backup();
  const then = picture();
  await write(titan, 'Everything gone');
  await move(titan, 'Titan VI', null);
  assert.equal(text(saturn), 'See [[Titan VI]]', 'the link followed the new name');
  const tab = await connect(base, owner, galaxy);
  const open = await tab.open(titan);
  (await (await connect(base, editor, galaxy)).open(titan)).text.insert(0, 'Typed just now. ');
  await tab.until(() => open.text.toString().startsWith('Typed just now.'), 'the typing');

  const done = await restore(id, { star: titan }, editor);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([done.body.star, done.body.stars], [titan, 1]);
  await tab.until(() => open.text.toString() === 'Orange haze', 'the text of the backup');
  assert.deepEqual(picture(), then);
  const list = await versions(titan);
  const kept = list.find((version) => version.reason === 'restore');
  assert.equal(kept.title, 'Titan VI');
  assert.equal((await editor.get(`${at}/stars/${titan}/versions/${kept.id}`)).body.version.body, 'Typed just now. Everything gone');

  const again = await restore(id, { star: titan }, editor);
  assert.deepEqual([again.body.isChanged, again.body.before], [false, null]);
});

test('putting back can be undone with the backup that was made first', async (t) => {
  const { owner, at, backup, restore, write, move, titan, picture, editor, saturn } = await started(t);
  const id = await backup();
  await write(titan, 'Better text');
  await move(titan, 'Titan VI', null);
  await editor.del(`${at}/stars/${saturn}`);
  const before = picture();
  for (const what of [{ star: titan }, { everything: true }]) {
    const { body } = await restore(id, what);
    assert.notDeepEqual(picture(), before);
    const made = (await owner.get(`${at}/backups`)).body.backups.find((one) => one.id === body.before);
    assert.deepEqual([made.kind, made.name, made.madeBy], ['before', what.star ? 'Titan' : null, 'owner']);
    assert.equal((await restore(body.before, { everything: true })).status, 200);
    assert.deepEqual(picture(), before);
  }
});

test('a deleted star comes out of Wreckage as the same star', async (t) => {
  const { editor, viewer, at, backup, restore, titan, picture, versions, saturn, text, db } = await started(t);
  await viewer.put(`${at}/pins/${titan}`);
  await editor.post(`${at}/stars/${titan}/comments`, { body: 'Why orange?' });
  await editor.post(`${at}/stars/${titan}/versions`);
  const id = await backup();
  const then = picture();
  const pins = db.prepare('SELECT star_id FROM pins').pluck();
  await editor.del(`${at}/stars/${titan}`);
  assert.equal((await restore(id, { star: titan }, editor)).body.star, titan);
  assert.deepEqual(picture(), then);
  assert.equal((await versions(titan)).length, 1);
  assert.equal((await editor.get(`${at}/stars/${titan}/comments`)).body.threads.length, 1);
  assert.deepEqual(pins.all(), [titan]);
  assert.deepEqual((await editor.get(`${at}/wreckage`)).body.wrecks, []);
  assert.equal(text(saturn), 'See [[Titan]]');
  assert.equal(db.prepare('SELECT count(*) FROM wreck_versions').pluck().get(), 0);
});

test('one star out of a deleted sector leaves the rest of it in Wreckage, which can still come back', async (t) => {
  const { editor, at, backup, restore, titan, enceladus, iapetus, sectorId, picture, db } = await started(t);
  const id = await backup();
  const then = picture();
  await editor.del(`${at}/sectors/${sectorId('Moons')}`);
  assert.equal((await restore(id, { star: titan }, editor)).status, 200);
  const [wreck] = (await editor.get(`${at}/wreckage`)).body.wrecks;
  assert.deepEqual([wreck.name, wreck.stars], ['Moons', 2]);
  assert.deepEqual(picture().stars.map(([name]) => name), ['Moons/Titan', 'Saturn']);
  const back = await editor.post(`${at}/wreckage/${wreck.id}/restore`);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual([enceladus, iapetus].map((star) => db.prepare('SELECT count(*) FROM stars WHERE id = ?').pluck().get(star)), [1, 1]);
  // And all of it as it was, from the backup. The second sector goes to Wreckage, empty.
  assert.equal((await restore(id, { everything: true })).status, 200);
  assert.deepEqual(picture(), then);
  assert.equal(db.prepare('SELECT count(*) FROM stars').pluck().get(), 4);
});

test('a star that is gone for good gets a new number, its history and its comments, and constellations follow', async (t) => {
  const { editor, owner, viewer, at, backup, restore, differences, titan, saturn, write, versions, picture, clock, purgeWreckage } = await started(t);
  const thread = (await editor.post(`${at}/stars/${titan}/comments`, { body: 'Why orange?' })).body.comment;
  const reply = await owner.post(`${at}/stars/${titan}/comments`, { body: 'Tholins', parentId: thread.id });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  await editor.post(`${at}/stars/${titan}/versions`);
  await write(titan, 'Orange haze, and lakes');
  const saved = (await versions(titan)).length;
  await editor.post(`${at}/constellations`, { name: 'Pair', stars: [saturn, titan] });
  const id = await backup();
  const then = picture();
  await editor.del(`${at}/stars/${titan}`);
  clock.at += 31 * DAY;
  assert.equal(purgeWreckage(), 1);

  const { body } = await restore(id, { star: titan }, editor);
  assert.ok(body.star > titan);
  assert.deepEqual(picture(), then);
  assert.equal((await versions(body.star)).length, saved);
  const { threads } = (await viewer.get(`${at}/stars/${body.star}/comments`)).body;
  assert.equal(threads.length, 1);
  assert.deepEqual([threads[0].body, threads[0].author.name, threads[0].replies[0].body, threads[0].replies[0].author.name], ['Why orange?', 'editor', 'Tholins', 'owner']);
  assert.deepEqual((await viewer.get(`${at}/constellations`)).body.constellations[0].stars, [saturn, body.star]);

  // The backup knows it again by its place and name.
  assert.deepEqual(brief(await differences(id)), []);
  const twice = (await restore(id, { star: titan }, editor)).body;
  assert.deepEqual([twice.star, twice.isChanged], [body.star, false]);
  assert.equal((await restore(id, { everything: true })).body.isChanged, false);
});

test('a star that could not get its name back is known again, and putting it back twice makes no second one', async (t) => {
  const { db, editor, at, backup, restore, differences, titan, enceladus, sectorId, move, text, clock, purgeWreckage } = await started(t);
  const id = await backup();
  await editor.del(`${at}/stars/${titan}`);
  clock.at += 31 * DAY;
  assert.equal(purgeWreckage(), 1);
  // Another star of the backup has its name now.
  await move(enceladus, 'Titan', sectorId('Moons'));
  const first = (await restore(id, { star: titan }, editor)).body;
  assert.equal(first.renamedTo, 'Titan 2');
  for (let i = 0; i < 2; i += 1) assert.equal((await restore(id, { star: titan }, editor)).body.star, first.star);
  assert.equal(db.prepare('SELECT count(*) FROM stars').pluck().get(), 4);
  assert.deepEqual(brief(await differences(id)), [['Enceladus', 'renamed'], ['Titan', 'renamed']]);

  // Also after it went somewhere else, and through Wreckage.
  await move(first.star, 'Elsewhere');
  await editor.del(`${at}/stars/${first.star}`);
  const [wreck] = (await editor.get(`${at}/wreckage`)).body.wrecks;
  await editor.post(`${at}/wreckage/${wreck.id}/restore`);
  assert.deepEqual(brief(await differences(id)), [['Enceladus', 'renamed'], ['Titan', 'renamed moved']]);
  assert.equal((await restore(id, { everything: true })).body.isChanged, true);
  assert.deepEqual(brief(await differences(id)), []);
  assert.equal(text(first.star), 'Orange haze');
});

test('comments come back on a star that was made again, while the old one waits in Wreckage', async (t) => {
  const { db, editor, owner, viewer, at, galaxy, backup, restore, differences, titan, add } = await started(t);
  const threadsOf = async (star) => (await viewer.get(`${at}/stars/${star}/comments`)).body.threads.map(({ body, replies }) => [body, replies.map((reply) => reply.body)]);
  const thread = (await editor.post(`${at}/stars/${titan}/comments`, { body: 'Why orange?' })).body.comment;
  const reply = (await owner.post(`${at}/stars/${titan}/comments`, { body: 'Tholins', parentId: thread.id })).body.comment;
  await editor.post(`${at}/stars/${titan}/comments`, { body: 'Nice' });
  const id = await backup();
  // The reply is gone for good, the threads wait with the star.
  await owner.del(`${at}/comments/${reply.id}`);
  await editor.del(`${at}/stars/${titan}`);
  const [again] = add([{ path: ['Moons'], title: 'Titan', body: 'Orange haze' }]);
  assert.deepEqual((await differences(id)).parts, ['comments']);

  assert.equal((await restore(id, { everything: true })).body.isChanged, true);
  const all = [['Why orange?', ['Tholins']], ['Nice', []]];
  assert.deepEqual((await threadsOf(again)).sort(), all.toSorted());
  assert.deepEqual((await differences(id)).parts, []);
  assert.equal((await restore(id, { everything: true })).body.isChanged, false, 'and not once more');
  // The old star still has its own.
  const [wreck] = (await editor.get(`${at}/wreckage`)).body.wrecks;
  assert.equal((await editor.post(`${at}/wreckage/${wreck.id}/restore`)).status, 200);
  assert.deepEqual((await threadsOf(titan)).sort(), [['Why orange?', []], ['Nice', []]].toSorted());
  assert.equal(db.prepare('SELECT count(*) FROM comments c JOIN comments p ON p.id = c.parent_id WHERE c.galaxy_id = ? AND c.star_id <> p.star_id').pluck().get(galaxy), 0);
});

test('a sector comes back with its stars, and what is newer stays', async (t) => {
  const { editor, at, backup, restore, titan, enceladus, saturn, sectorId, write, move, add, picture } = await started(t);
  const id = await backup();
  const moons = sectorId('Moons');
  await write(titan, 'Changed');
  await move(enceladus, 'Enceladus', null);
  await editor.put(`${at}/sectors/${moons}`, { name: 'Satellites', parentId: null });
  await editor.del(`${at}/sectors/${sectorId('Far')}`);
  add([{ path: ['Satellites'], title: 'Rhea', body: 'Newer' }]);
  await write(saturn, 'Not in the sector');

  const { status, body } = await restore(id, { sector: moons }, editor);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(picture().stars.map(([name, text]) => [name, text]), [
    ['Moons/Enceladus', 'Ice'], ['Moons/Far/Iapetus', 'Two-faced'], ['Moons/Rhea', 'Newer'], ['Moons/Titan', 'Orange haze'], ['Saturn', 'Not in the sector'],
  ]);
  assert.deepEqual(picture().sectors, ['Moons/', 'Moons/Far/']);
  assert.deepEqual((await editor.get(`${at}/wreckage`)).body.wrecks, []);
});

test('the whole galaxy is for owners, and everything that is newer goes to Wreckage', async (t) => {
  const { db, editor, owner, viewer, at, backup, restore, titan, saturn, enceladus, sectorId, write, move, add, picture, differences } = await started(t);
  await editor.post(`${at}/templates`, { name: 'Meeting', body: '# Meeting' });
  await editor.put(`${at}/daily/settings`, { template: '# Day', carryOver: false });
  await editor.post(`${at}/constellations`, { name: 'Pair', stars: [saturn, titan] });
  await owner.put(`${at}/theme`, { theme: 'mars' });
  const old = (await editor.post(`${at}/stars/${titan}/comments`, { body: 'Old' })).body.comment.id;
  const id = await backup();
  const then = picture();

  const { templates } = (await editor.get(`${at}/templates`)).body;
  await editor.del(`${at}/templates/${templates[0].id}`);
  await editor.post(`${at}/templates`, { name: 'Other', body: 'Other' });
  await editor.put(`${at}/daily/settings`, { template: '# Changed', carryOver: true });
  await editor.put(`${at}/constellations/1`, { name: 'Three', stars: [saturn, titan, enceladus] });
  await owner.put(`${at}/theme`, { theme: 'europa' });
  await editor.del(`${at}/comments/${old}`);
  await editor.post(`${at}/stars/${titan}/comments`, { body: 'New' });
  await owner.put(at, { name: 'Another name' });
  add([
    { path: ['Fresh', 'Deeper'], title: 'Rhea', body: 'Newer [[Titan]]' },
    { path: ['Moons'], title: 'Dione', body: 'Newer' },
    { path: [], title: 'Mimas', body: 'Newer' },
  ]);
  await move(enceladus, 'Enceladus', sectorId('Deeper'));
  await editor.put(`${at}/sectors/${sectorId('Far')}`, { name: 'Far', parentId: sectorId('Fresh') });
  await write(saturn, 'Changed');
  assert.deepEqual((await differences(id)).parts.sort(), ['comments', 'constellations', 'looks', 'templates']);

  assert.equal((await restore(id, { everything: true }, editor)).status, 403);
  assert.equal((await restore(id, { everything: true }, viewer)).status, 403);
  for (const wrong of [{}, { star: titan, everything: true }, { everything: 'yes' }, { star: 'x' }]) assert.equal((await restore(id, wrong)).status, 400);
  const { status, body } = await restore(id, { everything: true });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.wrecked, 3);
  assert.deepEqual(picture(), then);
  const after = await differences(id);
  assert.deepEqual([after.stars, after.sectors, after.parts], [[], [], []]);

  assert.deepEqual((await editor.get(`${at}/templates`)).body.templates.map(({ name, body: text }) => [name, text]), [['Meeting', '# Meeting']]);
  assert.deepEqual(db.prepare('SELECT template, carry_over FROM daily_settings').raw().all(), [['# Day', 0]]);
  assert.deepEqual((await editor.get(`${at}/constellations`)).body.constellations.map(({ name, stars }) => [name, stars]), [['Pair', [saturn, titan]]]);
  assert.equal((await editor.get(`${at}/styles`)).body.theme, 'mars');
  assert.deepEqual((await editor.get(`${at}/stars/${titan}/comments`)).body.threads.map((thread) => thread.body).sort(), ['New', 'Old']);
  assert.equal((await editor.get(at)).body.galaxy.name, 'Another name');

  const { wrecks } = (await editor.get(`${at}/wreckage`)).body;
  assert.deepEqual(wrecks.map((wreck) => [wreck.kind, wreck.name, wreck.path.join('/'), wreck.stars]).sort(), [['sector', 'Fresh', '', 1], ['star', 'Dione', 'Moons', 1], ['star', 'Mimas', '', 1]]);
  for (const wreck of wrecks) assert.equal((await editor.post(`${at}/wreckage/${wreck.id}/restore`)).status, 200);
  assert.deepEqual(picture().stars.filter(([, text]) => text.startsWith('Newer')), [
    ['Fresh/Deeper/Rhea', 'Newer [[Titan]]', ['titan → Moons/Titan']], ['Mimas', 'Newer', []], ['Moons/Dione', 'Newer', []],
  ]);
});

test('two stars, or two sectors, that swapped names each get their own back', async (t) => {
  const { editor, at, backup, restore, titan, enceladus, sectorId, move, add, picture, text } = await started(t);
  add([{ path: ['Planets'], title: 'Mars', body: 'Red' }]);
  const id = await backup();
  const then = picture();
  const [moons, planets] = [sectorId('Moons'), sectorId('Planets')];
  const swap = async () => {
    await move(titan, 'Temporary', moons);
    await move(enceladus, 'Titan', moons);
    await move(titan, 'Enceladus', moons);
    for (const [sector, name] of [[moons, 'Temporary'], [planets, 'Moons'], [moons, 'Planets']]) {
      assert.equal((await editor.put(`${at}/sectors/${sector}`, { name, parentId: null })).status, 204);
    }
  };
  await swap();
  assert.equal((await restore(id, { everything: true })).status, 200);
  assert.deepEqual(picture(), then);
  assert.deepEqual([text(titan), text(enceladus)], ['Orange haze', 'Ice']);

  // One of the two alone finds its name taken by the other.
  await swap();
  assert.equal((await restore(id, { star: titan }, editor)).body.renamedTo, 'Titan 2');
  assert.equal((await restore(id, { sector: moons }, editor)).body.renamedTo, 'Moons 2');
  assert.deepEqual(picture().stars.map(([name]) => name).filter((name) => name.startsWith('Moons')), [
    'Moons 2/Enceladus', 'Moons 2/Far/Iapetus', 'Moons 2/Titan', 'Moons/Mars',
  ]);
});

test('a name that is taken gets a number, also a long one, and links keep their star', async (t) => {
  const { editor, at, backup, restore, add, move, sectorId, enceladus, saturn, write, text, picture } = await started(t);
  const long = 'L'.repeat(120);
  const [first] = add([{ path: ['Moons'], title: long, body: 'First' }]);
  const id = await backup();
  await editor.del(`${at}/stars/${first}`);
  assert.ok((await move(enceladus, long, sectorId('Moons'))).status < 300);
  await write(saturn, `See [[${long}]]`);
  const { body } = await restore(id, { star: first }, editor);
  assert.equal(body.star, first);
  assert.equal(body.renamedTo, `${'L'.repeat(114)} 2`);
  assert.equal(text(enceladus), 'Ice');
  assert.ok(picture().stars.find(([name]) => name === 'Saturn')[2][0].endsWith(`Moons/${long}`));
});

test('a sector that moved into what was inside it comes back without a loop', async (t) => {
  const { editor, at, backup, restore, sectorId, picture } = await started(t);
  const id = await backup();
  const then = picture();
  const [moons, far] = [sectorId('Moons'), sectorId('Far')];
  const turnAround = async () => {
    assert.equal((await editor.put(`${at}/sectors/${far}`, { name: 'Far', parentId: null })).status, 204);
    assert.equal((await editor.put(`${at}/sectors/${moons}`, { name: 'Moons', parentId: far })).status, 204);
  };
  await turnAround();
  assert.deepEqual(picture().sectors, ['Far/', 'Far/Moons/']);
  assert.equal((await restore(id, { sector: moons }, editor)).status, 200);
  assert.deepEqual(picture(), then);
  await turnAround();
  assert.equal((await restore(id, { everything: true })).status, 200);
  assert.deepEqual(picture(), then);
  // Only the inner one: the sector it was in is inside it now, so it stays at the top.
  await turnAround();
  assert.equal((await restore(id, { sector: far }, editor)).status, 200);
  assert.deepEqual(picture().stars.map(([name]) => name), ['Far/Iapetus', 'Far/Moons/Enceladus', 'Far/Moons/Titan', 'Saturn']);
});

test('a full galaxy is refused, and nothing changes', async (t) => {
  const { editor, at, backup, restore, titan, add, picture, db } = await started(t, { maxStars: 5 });
  const id = await backup();
  await editor.del(`${at}/stars/${titan}`);
  add([{ path: [], title: 'One', body: '' }, { path: [], title: 'Two', body: '' }]);
  const before = picture();
  const count = db.prepare('SELECT count(*) FROM backups').pluck();
  const backups = count.get();
  const full = await restore(id, { star: titan }, editor);
  assert.equal(full.status, 400);
  assert.match(full.body.error, /at most 5 stars/);
  assert.deepEqual(picture(), before);
  assert.equal(count.get(), backups, 'no backup for nothing');
  // Two newer ones go, so there is room.
  assert.equal((await restore(id, { everything: true })).status, 200);
});

test('sectors that would be too deep are refused, and nothing changes', async (t) => {
  const { db, editor, at, galaxy, backup, restore, iapetus, sectorId, add, write, titan, picture, text } = await started(t);
  const id = await backup();
  await editor.del(`${at}/sectors/${sectorId('Far')}`);
  const deep = Array.from({ length: 11 }, (_, i) => `Level ${i}`);
  add([{ path: deep, title: 'Deep', body: '' }]);
  await write(titan, 'Changed');
  const moved = await editor.put(`${at}/sectors/${sectorId('Moons')}`, { name: 'Moons', parentId: sectorId('Level 10') });
  assert.equal(moved.status, 204, JSON.stringify(moved.body));
  const before = picture();
  const count = db.prepare('SELECT count(*) FROM backups WHERE galaxy_id = ?').pluck();
  const backups = count.get(galaxy);
  const refused = await restore(id, { star: iapetus }, editor);
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /at most 12 deep/);
  assert.deepEqual(picture(), before);
  assert.equal(text(titan), 'Changed');
  assert.equal(count.get(galaxy), backups);
});

test('a plugin that was removed comes back turned off and without settings, and one that is there stays as it is', async (t) => {
  const { db, owner, editor, at, galaxy, backup, restore, differences } = await started(t);
  const install = (id, code) => owner.post(`${at}/plugins`, JSON.stringify({
    manifest: JSON.stringify({ id, name: id, version: '1.0.0', author: 'Ada', description: 'Counts.' }, null, 2), code, permissions: ['read'],
  }), { 'Content-Type': 'application/vnd.helios.plugin' });
  for (const key of ['counter', 'stays']) {
    const added = await install(key, 'one()');
    assert.equal(added.status, 201, JSON.stringify(added.body));
  }
  const of = (key) => db.prepare('SELECT id, code, is_on AS isOn, settings FROM plugins WHERE galaxy_id = ? AND key = ?').get(galaxy, key);
  await owner.put(`${at}/plugins/${of('counter').id}`, { isOn: true });
  await owner.put(`${at}/plugins/${of('counter').id}/settings`, { settings: { key: 'secret' } });
  const id = await backup();
  await owner.del(`${at}/plugins/${of('counter').id}`);
  await install('stays', 'two()');
  assert.deepEqual((await differences(id)).parts, ['plugins']);
  assert.equal((await restore(id, { everything: true })).status, 200);
  const { id: pluginId, ...counter } = of('counter');
  assert.deepEqual(counter, { code: 'one()', isOn: 0, settings: 'null' });
  assert.equal(of('stays').code, 'two()');
  assert.equal((await editor.get(`${at}/plugins/${pluginId}/code`)).status, 404);
  await owner.put(`${at}/plugins/${pluginId}`, { isOn: true });
  assert.deepEqual((await editor.get(`${at}/plugins/${pluginId}/code`)).body, { code: 'one()', settings: null }, 'what was installed, to the letter');
});

test('other tabs hear about it: the tree, stars that went, comments and templates', async (t) => {
  const { base, editor, viewer, galaxy, at, backup, restore, add, titan } = await started(t);
  const { id: comment } = (await editor.post(`${at}/stars/${titan}/comments`, { body: 'Old' })).body.comment;
  const id = await backup();
  await editor.del(`${at}/comments/${comment}`);
  await editor.post(`${at}/templates`, { name: 'Newer', body: 'x' });
  const [rhea] = add([{ path: [], title: 'Rhea', body: 'Newer' }]);
  const tab = await connect(base, viewer, galaxy);
  await tab.open(rhea);
  const from = tab.messages.length;
  await restore(id, { everything: true });
  await tab.until(() => {
    const said = tab.messages.slice(from).map(({ type, star }) => (star ? `${type} ${star}` : type));
    return [`gone ${rhea}`, 'tree', `comments ${titan}`, 'templates', 'backups'].every((one) => said.includes(one));
  }, 'the messages');
});

/** Numbers that are the same each time, so that a failure can be seen again. */
const dice = (seed) => (sides) => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return Math.floor((seed / 2_147_483_648) * sides);
};

test('whatever happened since, everything comes back as it was, and so does what was undone', async (t) => {
  const { db, editor, at, galaxy, backup, restore, write, add, picture, clock, purgeWreckage } = await started(t);
  const NAMES = ['Titan', 'Rhea', 'Dione', 'Mimas', 'Moons', 'Far'];
  for (let seed = 1; seed <= 12; seed += 1) {
    const roll = dice(seed);
    const one = (list) => list[roll(list.length)];
    const all = (table) => db.prepare(`SELECT id FROM ${table} WHERE galaxy_id = ?`).pluck().all(galaxy);
    const steps = {
      add: () => { try { add([{ path: [[], [one(NAMES)], [one(NAMES), one(NAMES)]][roll(3)], title: one(NAMES), body: `See [[${one(NAMES)}]] ${roll(99)}` }]); } catch { /* The name is taken. */ } },
      write: (star) => star && write(star, `${roll(99)} [[${one(NAMES)}]] and [[${one(NAMES)}/${one(NAMES)}]]`),
      move: (star) => star && editor.put(`${at}/stars/${star}`, { title: one(NAMES), sectorId: one([null, ...all('sectors')]) }),
      remove: (star) => star && editor.del(`${at}/stars/${star}`),
      sector: () => editor.post(`${at}/sectors`, { name: one(NAMES), parentId: one([null, ...all('sectors')]) }),
      turn: (star, sector) => sector && editor.put(`${at}/sectors/${sector}`, { name: one(NAMES), parentId: one([null, ...all('sectors')]) }),
      clear: (star, sector) => sector && roll(2) && editor.del(`${at}/sectors/${sector}`),
      back: async () => {
        const { wrecks } = (await editor.get(`${at}/wreckage`)).body;
        if (wrecks.length) await editor.post(`${at}/wreckage/${one(wrecks).id}/restore`);
      },
      purge: () => { if (!roll(4)) { clock.at += 31 * DAY; purgeWreckage(); } },
    };
    const busy = async (count) => { for (let i = 0; i < count; i += 1) await steps[one(Object.keys(steps))](one(all('stars')), one(all('sectors'))); };
    await busy(20);
    const id = await backup(`Round ${seed}`);
    const then = picture();
    await busy(30);
    const before = picture();
    const done = await restore(id, { everything: true });
    assert.equal(done.status, 200, `seed ${seed}: ${JSON.stringify(done.body)}`);
    assert.deepEqual(picture(), then, `seed ${seed}`);
    if (!done.body.before) continue;
    assert.equal((await restore(done.body.before, { everything: true })).status, 200);
    assert.deepEqual(picture(), before, `seed ${seed}, undone`);
  }
});
