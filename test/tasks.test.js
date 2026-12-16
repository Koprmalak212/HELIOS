import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dueOf, lineOf, nextTask, repeatIn, tasksOf, tickEdits } from '../src/shared/tasks.js';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

test('tasks are found where the page shows a box, and nowhere else', () => {
  const body = '---\nstatus: "- [ ] no"\n---\n# Plan\n- [ ] one\n  * [x] two\n1. [ ] three\n> - [ ] four\n```\n- [ ] an example\n```\n## Later ##\n- [X] five [[Titan]]\n- [ ]\n- [ ]six\ntext [ ] seven';
  assert.deepEqual(tasksOf(body), [
    { line: 4, text: 'one', isDone: false, heading: 'Plan' },
    { line: 5, text: 'two', isDone: true, heading: 'Plan' },
    { line: 6, text: 'three', isDone: false, heading: 'Plan' },
    { line: 7, text: 'four', isDone: false, heading: 'Plan' },
    { line: 12, text: 'five [[Titan]]', isDone: true, heading: 'Later' },
  ]);
  assert.deepEqual(tasksOf('no tasks here'), []);
});

test('the day a task is due is read as other apps write it', () => {
  for (const [text, words, due] of [
    ['Call Mia due 2026-12-20', 'Call Mia', '2026-12-20'],
    ['Call Mia 📅 2026-12-20', 'Call Mia', '2026-12-20'],
    ['Call [due:: 2026-12-20] Mia', 'Call Mia', '2026-12-20'],
    ['Call Mia due:2026-12-20 #work', 'Call Mia #work', '2026-12-20'],
    ['Due: 2026-12-20 call', 'call', '2026-12-20'],
    ['Residue 2026-12-20', 'Residue 2026-12-20', null],
    ['Read [[2026-12-20]]', 'Read [[2026-12-20]]', null],
    ['Call due 2026-13-40', 'Call due 2026-13-40', null],
  ]) assert.deepEqual(dueOf(text), { words, due }, text);
});

test('a task is found again when lines moved, and not when its words changed', () => {
  assert.equal(lineOf('- [ ] a\n- [ ] b', { line: 1, text: 'b' }), 1);
  assert.equal(lineOf('new\n\n- [ ] a\n- [x] b', { line: 1, text: 'b' }), 3);
  assert.equal(lineOf('- [ ] a', { line: 0, text: 'b' }), null);
  assert.equal(lineOf('x\n- [ ] b\n- [ ] b', { line: 0, text: 'b' }), null, 'which one is not clear');
});

test('a task that comes back has its next day by the rule of the Tasks plugin', () => {
  // 16 December 2026 is a Wednesday.
  for (const [rule, date, next] of [
    ['every day', '2026-12-31', '2027-01-01'],
    ['every 3 days', '2026-12-16', '2026-12-19'],
    ['every weekday', '2026-12-18', '2026-12-21'],
    ['every week', '2026-12-16', '2026-12-23'],
    ['every 2 weeks', '2026-12-16', '2026-12-30'],
    ['every Monday', '2026-12-16', '2026-12-21'],
    ['every week on Monday, Friday', '2026-12-16', '2026-12-18'],
    ['every 2 weeks on Monday, Friday', '2026-12-18', '2026-12-28'],
    ['every 2 weeks on Monday, Friday', '2026-12-14', '2026-12-18'],
    ['every month', '2027-01-31', '2027-02-28'],
    ['every 3 months', '2026-12-16', '2027-03-16'],
    ['every month on the 1st', '2026-12-16', '2027-01-01'],
    ['every month on the 20th', '2026-12-16', '2026-12-20'],
    ['every month on the last', '2026-12-31', '2027-01-31'],
    ['every year', '2028-02-29', '2029-02-28'],
  ]) assert.equal(repeatIn(`Pay 🔁 ${rule} 📅 ${date}`)?.next(date), next, `${rule} after ${date}`);
  for (const rule of ['every blue moon', 'every 0 days', 'every month on the 2nd Tuesday', 'every week on Caturday', 'daily']) assert.equal(repeatIn(`Pay 🔁 ${rule}`), null, rule);
});

test('ticking a task that comes back lights the next one above it, and taking the tick away takes it back', () => {
  const tick = (body, line, isDone = true, today = '2026-12-16') => tickEdits(body, line, isDone, today).reduceRight((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), body);
  const body = '# Home\n  - [ ] Water #plants 🔁 every week 🛫 2026-12-12 📅 2026-12-14 ^water\nrest';
  const ticked = tick(body, 1);
  assert.equal(ticked, '# Home\n  - [ ] Water #plants 🔁 every week 🛫 2026-12-19 📅 2026-12-21\n  - [x] Water #plants 🔁 every week 🛫 2026-12-12 📅 2026-12-14 ^water\nrest');
  assert.equal(tick(ticked, 2, false), body);
  assert.equal(tick(ticked.replace('Water', 'Drown'), 2, false).split('\n').length, 4, 'a next one that somebody changed stays');
  assert.equal(nextTask('Dust 🔁 every week when done 📅 2026-12-01', '2026-12-16'), 'Dust 🔁 every week when done 📅 2026-12-23');
  assert.equal(nextTask('Dust 🔁 every week [due:: 2026-12-01]', '2026-12-16'), 'Dust 🔁 every week [due:: 2026-12-08]');
  assert.equal(nextTask('Dust 🔁 every day', '2026-12-16'), 'Dust 🔁 every day 📅 2026-12-17');
  assert.equal(nextTask('Dust 🔁 every day ✅ 2026-12-15 📅 2026-12-15', '2026-12-16'), 'Dust 🔁 every day 📅 2026-12-16');
  // Nothing more than the tick for the rest.
  assert.equal(tick('- [ ] Pay 🔁 every blue moon', 0), '- [x] Pay 🔁 every blue moon');
  assert.equal(tick('- [ ] Pay', 0), '- [x] Pay');
  assert.deepEqual(tickEdits('- [x] Pay', 0, true, '2026-12-16'), []);
  assert.deepEqual(tickEdits('text', 0, true, '2026-12-16'), []);
});

test('a task that comes back does so from the list too, once', async (t) => {
  const { editor, at } = await crewed(t);
  const make = async (title, text) => (await editor.post(`${at}/stars`, { title, text })).body.id;
  const text = 'Bins 🔁 every week 📅 2026-12-01';
  // The daily star of the day before has the same task, carried over.
  await make('2026-12-01', `- [ ] ${text}`);
  const star = await make('2026-12-02', `- [ ] ${text}`);
  const open = async () => (await editor.get(`${at}/tasks`)).body.tasks.map((task) => task.text);
  assert.deepEqual(await open(), [text]);
  const tick = (isDone) => editor.put(`${at}/stars/${star}/tasks`, { line: 0, text, isDone });
  await tick(true);
  await tick(true);
  assert.deepEqual(await open(), ['Bins 🔁 every week 📅 2026-12-08']);
  await tick(false);
  assert.deepEqual(await open(), [text]);
});

test('the tasks of a galaxy come together, and can be ticked from the list', async (t) => {
  const { base, editor, viewer, outsider, owner, galaxy, at } = await crewed(t);
  const make = async (title, text) => (await editor.post(`${at}/stars`, { title, text })).body.id;
  const plan = await make('Plan', '- [ ] build a  ship due 2026-12-20\n- [x] find a crew');
  await make('No tasks', 'just text');
  const { body } = await viewer.get(`${at}/tasks`);
  assert.match(body.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(body.tasks, [{ star: plan, line: 0, text: 'build a  ship due 2026-12-20', words: 'build a  ship', due: '2026-12-20', isDone: false, heading: null }]);
  assert.equal((await viewer.get(`${at}/tasks?done=1`)).body.tasks.length, 2);

  // Somebody who has the star open sees the tick, and everybody in the galaxy hears that the text changed.
  const tab = await connect(base, owner, galaxy);
  t.after(tab.close);
  const open = await tab.open(plan);
  const task = { line: 0, text: 'build a  ship due 2026-12-20', isDone: true };
  assert.equal((await viewer.put(`${at}/stars/${plan}/tasks`, task)).status, 403);
  assert.equal((await outsider.get(`${at}/tasks`)).status, 404);
  assert.equal((await editor.put(`${at}/stars/${plan}/tasks`, task)).status, 204);
  await open.says('- [x] build a  ship due 2026-12-20\n- [x] find a crew');
  await tab.until(() => tab.last('text')?.star === plan, 'the news');
  assert.deepEqual((await editor.get(`${at}/tasks`)).body.tasks, []);
  // Again is fine, and back is too.
  assert.equal((await editor.put(`${at}/stars/${plan}/tasks`, task)).status, 204);
  assert.equal((await editor.put(`${at}/stars/${plan}/tasks`, { ...task, isDone: false })).status, 204);
  assert.equal((await editor.get(`${at}/tasks`)).body.tasks.length, 1);
  assert.equal((await editor.put(`${at}/stars/${plan}/tasks`, { ...task, text: 'sink a ship' })).status, 409);
  assert.equal((await editor.put(`${at}/stars/${plan}/tasks`, { line: 0, text: '', isDone: 'yes' })).status, 400);
});

test('a task that was carried over counts once, as it is in the last daily star', async (t) => {
  const { editor, at } = await crewed(t);
  const make = async (title, text) => (await editor.post(`${at}/stars`, { title, text })).body.id;
  await make('2026-12-01', '- [ ] water the plants\n- [ ] only here');
  const last = await make('2026-12-02', '- [ ] water the plants\n- [x] only later');
  await make('Garden', '- [ ] water the plants');
  const list = async () => (await editor.get(`${at}/tasks`)).body.tasks.map((task) => task.text).sort();
  assert.deepEqual(await list(), ['only here', 'water the plants', 'water the plants']);
  await editor.put(`${at}/stars/${last}/tasks`, { line: 0, text: 'water the plants', isDone: true });
  assert.deepEqual(await list(), ['only here', 'water the plants'], 'only the one in Garden is left');
});
