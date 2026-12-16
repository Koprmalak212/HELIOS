import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchReminders } from '../src/server/reminders.js';
import { dueChange, dueOf, withDue } from '../src/shared/tasks.js';
import { crewed } from './helpers.js';

const started = async (t, day = '2026-12-16') => {
  const clock = { at: Date.parse(`${day}T09:00:00Z`) };
  const crew = await crewed(t, { now: () => new Date(clock.at += 1) });
  const make = async (title, text) => (await crew.editor.post(`${crew.at}/stars`, { title, text })).body.id;
  return { ...crew, make, goTo: (date) => { clock.at = Date.parse(`${date}T09:00:00Z`); } };
};
const inbox = async (person) => (await person.get('/api/inbox')).body;
const shown = (body) => body.reminders.map(({ words, due, read }) => [words, due, read]);

test('a task gets a day, another one, or none, in the notation it has', () => {
  for (const [text, due, after] of [
    ['Call Mia', '2026-12-20', 'Call Mia 📅 2026-12-20'],
    ['Call Mia ^call-1', '2026-12-20', 'Call Mia 📅 2026-12-20 ^call-1'],
    ['Call Mia 📅 2026-12-20', '2027-01-02', 'Call Mia 📅 2027-01-02'],
    ['Call [due:: 2026-12-20] Mia', '2027-01-02', 'Call [due:: 2027-01-02] Mia'],
    ['Call Mia due 2026-12-20 #work', null, 'Call Mia #work'],
    ['Call Mia due 2026-13-40', '2026-12-20', 'Call Mia due 2026-12-20'],
    ['Call Mia', null, 'Call Mia'],
  ]) {
    assert.equal(withDue(text, due), after);
    if (text !== 'Call Mia' || due) assert.equal(dueOf(after).due, due);
  }
  const body = '# Plan\n- [ ] a\n  - [x]  b due 2026-12-20\n';
  const { text, edits: [{ from, to, insert }] } = dueChange(body, { line: 2, text: 'b due 2026-12-20' }, '2026-12-21');
  assert.equal(body.slice(0, from) + insert + body.slice(to), '# Plan\n- [ ] a\n  - [x]  b due 2026-12-21\n');
  assert.equal(text, 'b due 2026-12-21');
  assert.equal(dueChange(body, { line: 2, text: 'c' }, null), null);
  assert.deepEqual(dueChange('- [ ] due 2026-12-20', { line: 0, text: 'due 2026-12-20' }, null).edits, [], 'a task needs words');
});

test('a reminder finds its task again: by its words, and by its place when some words changed', () => {
  const task = (star, line, words, title = 'Plan') => ({ star, line, words, title });
  const one = (star, line, words, title = 'Plan') => ({ star, line, words, title, before: 0 });
  const found = (reminder, tasks) => matchReminders([reminder], tasks).get(reminder);
  const [a, b, c] = [task(1, 0, 'Call Mia'), task(1, 4, 'Call Mia'), task(2, 0, 'Call Mia')];
  assert.equal(found(one(1, 4, 'Call Mia'), [a, b, c]), b);
  assert.equal(found(one(1, 9, 'Call Mia'), [a, c]), a, 'it moved');
  assert.equal(found(one(3, 0, 'Call Mia'), [a, c]), undefined, 'another star');
  assert.equal(found(one(1, 0, 'Cal Mia back'), [a]), undefined, 'one of three words');
  assert.equal(found(one(1, 0, 'Call Mia back'), [a]), a);
  assert.equal(found(one(1, 1, 'Call Mia back'), [a]), undefined);
  const next = task(8, 2, 'Call Mia', '2026-12-17');
  assert.equal(found(one(7, 2, 'Call Mia', '2026-12-16'), [next]), next, 'carried over to the next daily star');
});

test('editors give tasks a day from the list; viewers cannot', async (t) => {
  const { editor, viewer, outsider, at, make } = await started(t);
  const star = await make('Plan', 'x\n- [ ] Call Mia\n- [ ] Pay');
  const url = `${at}/stars/${star}/tasks/due`;
  const input = { line: 1, text: 'Call Mia', due: '2026-12-20' };
  assert.equal((await viewer.put(url, input)).status, 403);
  assert.equal((await outsider.put(url, input)).status, 404);
  assert.deepEqual((await editor.put(url, input)).body, { line: 1, text: 'Call Mia 📅 2026-12-20' });
  assert.equal((await editor.get(`${at}/stars/${star}/text`)).body.body, 'x\n- [ ] Call Mia 📅 2026-12-20\n- [ ] Pay');
  assert.equal((await editor.put(url, input)).status, 409, 'the words are others now');
  assert.equal((await editor.put(url, { ...input, due: '2026-02-30' })).status, 400);
  assert.equal((await editor.put(url, { line: 1, text: 'Call Mia 📅 2026-12-20', due: null })).body.text, 'Call Mia');
});

test('a reminder comes on its day, for the one who set it, until the task is done', async (t) => {
  const { editor, viewer, owner, outsider, at, make, goTo } = await started(t);
  const star = await make('Plan', '- [ ] Call Mia 📅 2026-12-20\n- [ ] Pay\n- [ ] Ship due 2026-12-25');
  const set = (person, line, text, before) => person.put(`${at}/stars/${star}/tasks/reminder`, { line, text, before });
  assert.equal((await set(outsider, 0, 'Call Mia 📅 2026-12-20', 0)).status, 404);
  assert.equal((await set(viewer, 1, 'Pay', 0)).status, 400, 'no day');
  assert.equal((await set(viewer, 0, 'Call Mia', 0)).status, 409);
  assert.equal((await set(viewer, 0, 'Call Mia 📅 2026-12-20', 3)).status, 400);
  assert.equal((await set(viewer, 0, 'Call Mia 📅 2026-12-20', 0)).status, 204);
  assert.equal((await set(viewer, 2, 'Ship due 2026-12-25', 7)).status, 204);

  const list = (await viewer.get(`${at}/tasks`)).body;
  assert.equal(list.remindAll, false);
  assert.deepEqual(list.tasks.map(({ words, remind }) => [words, remind]), [['Call Mia', 0], ['Pay', undefined], ['Ship', 7]]);
  assert.ok((await owner.get(`${at}/tasks`)).body.tasks.every((task) => !('remind' in task)), 'they are personal');
  assert.deepEqual(shown(await inbox(viewer)), []);

  goTo('2026-12-18');
  assert.deepEqual(shown(await inbox(viewer)), [['Ship', '2026-12-25', false]]);
  goTo('2026-12-20');
  const body = await inbox(viewer);
  assert.deepEqual(shown(body), [['Call Mia', '2026-12-20', false], ['Ship', '2026-12-25', false]]);
  assert.equal(body.unread, 2);
  assert.deepEqual([body.reminders[0].mayEdit, body.reminders[0].star.title, body.reminders[0].line], [false, 'Plan', 0]);
  assert.equal((await viewer.get('/api/inbox/count')).body.unread, 2);
  assert.equal((await inbox(owner)).unread, 0);

  // Read, one and then all. It stays in the list.
  await viewer.post('/api/inbox/read', { reminders: [{ star, words: 'Call Mia', due: '2026-12-20' }] });
  assert.deepEqual(shown(await inbox(viewer)), [['Call Mia', '2026-12-20', true], ['Ship', '2026-12-25', false]]);
  await viewer.post('/api/inbox/read', { all: true });
  assert.equal((await viewer.get('/api/inbox/count')).body.unread, 0);

  // Another day makes it a new one, on that day.
  await editor.put(`${at}/stars/${star}/tasks/due`, { line: 0, text: 'Call Mia 📅 2026-12-20', due: '2026-12-21' });
  assert.deepEqual(shown(await inbox(viewer)), [['Ship', '2026-12-25', true]]);
  goTo('2026-12-21');
  assert.deepEqual(shown(await inbox(viewer)), [['Call Mia', '2026-12-21', false], ['Ship', '2026-12-25', true]]);

  // Done in the star by somebody else, and taken away by yourself.
  await editor.put(`${at}/stars/${star}/tasks`, { line: 0, text: 'Call Mia 📅 2026-12-21', isDone: true });
  assert.equal((await set(viewer, 2, 'Ship due 2026-12-25', null)).status, 204);
  assert.deepEqual(shown(await inbox(viewer)), []);
});

test('every task of a galaxy, from the day you ask for it, and not after you left', async (t) => {
  const { editor, owner, viewer, at, make, goTo, db } = await started(t);
  const star = await make('Plan', '- [ ] Old 📅 2026-12-01\n- [ ] Now 📅 2026-12-16\n- [ ] Later 📅 2026-12-17\n- [x] Done 📅 2026-12-16');
  assert.equal((await viewer.put(`${at}/tasks/reminders`, { all: 'yes' })).status, 400);
  assert.equal((await viewer.put(`${at}/tasks/reminders`, { all: true })).status, 204);
  assert.equal((await viewer.get(`${at}/tasks`)).body.remindAll, true);
  assert.deepEqual(shown(await inbox(viewer)), [['Now', '2026-12-16', false]]);
  // One of them earlier than the rest.
  await viewer.put(`${at}/stars/${star}/tasks/reminder`, { line: 2, text: 'Later 📅 2026-12-17', before: 1 });
  assert.deepEqual(shown(await inbox(viewer)), [['Now', '2026-12-16', false], ['Later', '2026-12-17', false]]);

  // Another title is there at once.
  await editor.put(`${at}/stars/${star}`, { title: 'Plan B', sectorId: null });
  assert.equal((await inbox(viewer)).reminders[0].star.title, 'Plan B');

  // A star in Wreckage says nothing. It says it again when it comes back.
  await editor.del(`${at}/stars/${star}`);
  assert.deepEqual(shown(await inbox(viewer)), []);
  const [{ id: wreck }] = (await owner.get(`${at}/wreckage`)).body.wrecks;
  assert.equal((await owner.post(`${at}/wreckage/${wreck}/restore`)).status, 200);
  assert.equal(shown(await inbox(viewer)).length, 2);

  goTo('2027-01-20');
  assert.deepEqual(shown(await inbox(viewer)), [], 'a month later it is old news');
  goTo('2026-12-17');
  const me = db.prepare("SELECT id FROM users WHERE email = 'viewer@example.com'").pluck().get();
  await owner.del(`${at}/crew/${me}`);
  assert.deepEqual(shown(await inbox(viewer)), []);
  assert.equal((await viewer.get('/api/inbox/count')).body.unread, 0);
});

test('a task that daily stars hand on stays one reminder, read once', async (t) => {
  const { editor, at, goTo } = await started(t);
  const { body: { id } } = await editor.post(`${at}/today`);
  await editor.post(`${at}/stars/${id}/text`, '- [ ] Call Mia 📅 2026-12-16', { 'Content-Type': 'text/plain' });
  const { tasks: [task] } = (await editor.get(`${at}/tasks`)).body;
  assert.equal((await editor.put(`${at}/stars/${id}/tasks/reminder`, { line: task.line, text: task.text, before: 0 })).status, 204);
  await editor.post('/api/inbox/read', { all: true });
  goTo('2026-12-17');
  const next = (await editor.post(`${at}/today`)).body.id;
  assert.notEqual(next, id);
  const { reminders } = await inbox(editor);
  assert.deepEqual(reminders.map(({ star, words, read }) => [star.id, words, read]), [[next, 'Call Mia', true]]);
});
