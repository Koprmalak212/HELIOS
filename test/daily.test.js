import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';

// Noon in Amsterdam, where the people of the tests live: Friday 11 December 2026.
const NOON = new Date('2026-12-11T11:00:00Z');
const bodyOf = (crew, id) => crew.db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(id);
const ownerOf = (crew) => crew.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();

test('editors set the template of the daily star; viewers only read it', async (t) => {
  const { editor, viewer, outsider, at } = await crewed(t, { now: () => NOON });
  assert.deepEqual((await viewer.get(`${at}/daily/settings`)).body, { template: '', carryOver: true });
  assert.equal((await viewer.put(`${at}/daily/settings`, { template: 'x', carryOver: true })).status, 403);
  assert.equal((await outsider.get(`${at}/daily/settings`)).status, 404);
  const template = '# {{weekday}} {{date}}\n\nBack to [[{{yesterday}}]], on to [[{{tomorrow}}]].\n\n## Tasks\n{{tasks}}\n## Notes\n';
  assert.equal((await editor.put(`${at}/daily/settings`, { template, carryOver: false })).status, 200);
  assert.deepEqual((await viewer.get(`${at}/daily/settings`)).body, { template, carryOver: false });
  for (const wrong of [{ template: 'x'.repeat(20_001), carryOver: true }, { template: 'x', carryOver: 'yes' }, { template: 7, carryOver: true }, { carryOver: true }]) {
    assert.equal((await editor.put(`${at}/daily/settings`, wrong)).status, 400, JSON.stringify(wrong).slice(0, 60));
  }
  assert.equal((await editor.put(`${at}/daily/settings`, { template: '', carryOver: true })).status, 200, 'an empty template is no template');
});

test("today's star starts from the template, with the unticked tasks of the last daily star", async (t) => {
  const crew = await crewed(t, { now: () => NOON });
  const { editor, at } = crew;
  crew.tree.addAll(crew.galaxy, ownerOf(crew), [
    { path: ['Daily'], title: '2026-12-07', body: '- [ ] very old' },
    { path: ['Daily'], title: '2026-12-09', body: '# Wednesday\n\n- [ ] call Sam\n- [x] water the plants\n  - [ ] buy soil\n* [X] done too\n- [ ]\n\nNot a task: [ ] here' },
    { path: ['Daily'], title: '2026-12-20', body: '- [ ] from the future' },
  ]);
  await editor.put(`${at}/daily/settings`, { template: '# {{weekday}} {{date}}\n\nBack to [[{{yesterday}}]], on to [[{{tomorrow}}]].\n\n## Tasks\n{{tasks}}\n## Notes\n', carryOver: true });
  const made = await editor.post(`${at}/today`);
  assert.equal(made.status, 201);
  assert.equal(made.body.carried, 2);
  assert.equal(bodyOf(crew, made.body.id), '# Friday 2026-12-11\n\nBack to [[2026-12-10]], on to [[2026-12-12]].\n\n## Tasks\n- [ ] call Sam\n- [ ] buy soil\n\n## Notes\n');
  // The tasks stay where they were.
  assert.match(bodyOf(crew, crew.db.prepare("SELECT id FROM stars WHERE title = '2026-12-09'").pluck().get()), /- \[ \] call Sam/);
});

test('without a place for them in the template, carried tasks come at the end, and carrying over can be off', async (t) => {
  let clock = NOON;
  const crew = await crewed(t, { now: () => clock });
  const { editor, at } = crew;
  crew.tree.addAll(crew.galaxy, ownerOf(crew), [{ path: ['Daily'], title: '2026-12-10', body: '- [ ] one\n- [ ] two' }]);
  const plain = await editor.post(`${at}/today`);
  assert.equal(bodyOf(crew, plain.body.id), '## Carried over from [[2026-12-10]]\n\n- [ ] one\n- [ ] two\n');
  // The next day, with a template without {{tasks}}, and then with carrying over off.
  clock = new Date('2026-12-12T11:00:00Z');
  await editor.put(`${at}/daily/settings`, { template: 'Saturday.', carryOver: true });
  const next = await editor.post(`${at}/today`);
  assert.equal(bodyOf(crew, next.body.id), 'Saturday.\n\n## Carried over from [[2026-12-11]]\n\n- [ ] one\n- [ ] two\n');
  clock = new Date('2026-12-13T11:00:00Z');
  await editor.put(`${at}/daily/settings`, { template: 'Sunday.', carryOver: false });
  const off = await editor.post(`${at}/today`);
  assert.equal(off.body.carried, 0);
  assert.equal(bodyOf(crew, off.body.id), 'Sunday.');
});

test('the month of daily stars, with their open tasks, and lighting the star of another day', async (t) => {
  const crew = await crewed(t, { now: () => NOON });
  const { editor, viewer, outsider, at } = crew;
  const [first, eleventh] = crew.tree.addAll(crew.galaxy, ownerOf(crew), [
    { path: ['Daily'], title: '2026-12-01', body: '- [ ] a\n- [x] b\n- [ ] c' },
    { path: ['Elsewhere'], title: '2026-12-11', body: 'Moved, still a day.' },
    { path: ['Daily'], title: '2026-11-30', body: 'Another month' },
    { path: ['Daily'], title: '2026-12-1', body: 'Not a date' },
    { path: ['Daily'], title: 'Plans for 2026-12', body: '' },
  ]);
  const month = await viewer.get(`${at}/daily?month=2026-12`);
  assert.equal(month.status, 200);
  assert.deepEqual(month.body, {
    month: '2026-12',
    today: '2026-12-11',
    days: [{ date: '2026-12-01', id: first, open: 2, done: 1 }, { date: '2026-12-11', id: eleventh, open: 0, done: 0 }],
    weeks: [],
    star: null,
  });
  for (const wrong of ['2026-13', '2026-1', 'december', '', '1899-12', '2026-12-01']) {
    assert.equal((await viewer.get(`${at}/daily?month=${wrong}`)).status, 400, wrong);
  }
  assert.equal((await outsider.get(`${at}/daily?month=2026-12`)).status, 404);

  // Another day: the template, without carried tasks. A day that has its star gives that one.
  await editor.put(`${at}/daily/settings`, { template: '{{weekday}} {{date}}\n{{tasks}}', carryOver: true });
  assert.equal((await viewer.post(`${at}/daily`, { date: '2026-12-02' })).status, 403);
  const second = await editor.post(`${at}/daily`, { date: '2026-12-02' });
  assert.equal(second.status, 201);
  assert.equal(bodyOf(crew, second.body.id), 'Wednesday 2026-12-02\n');
  assert.deepEqual((await viewer.post(`${at}/daily`, { date: '2026-12-01' })).body, { id: first, isNew: false });
  for (const wrong of ['2026-02-30', '2026-12-1', 'today', '1899-12-31', 20261202, null]) {
    assert.equal((await editor.post(`${at}/daily`, { date: wrong })).status, 400, String(wrong));
  }
  // Today through the month view is today's star, with what it carries.
  const today = await editor.post(`${at}/daily`, { date: '2026-12-11' });
  assert.deepEqual(today.body, { id: eleventh, isNew: false });
});

test('a task the template brings already is not carried again, nor twice, nor out of a code block', async (t) => {
  const crew = await crewed(t, { now: () => NOON });
  const { editor, at } = crew;
  crew.tree.addAll(crew.galaxy, ownerOf(crew), [
    { path: ['Daily'], title: '2026-12-10', body: '## Routine\n- [ ] Standup\n- [ ] Review\n\n## Tasks\n- [ ] call Sam\n- [ ] call Sam\n\n```md\n- [ ] an example\n```\n' },
  ]);
  await editor.put(`${at}/daily/settings`, { template: '## Routine\n- [ ] Standup\n- [ ] Review\n\n## Tasks\n{{tasks}}', carryOver: true });
  const { body } = await editor.post(`${at}/today`);
  assert.equal(body.carried, 1);
  assert.equal(bodyOf(crew, body.id), '## Routine\n- [ ] Standup\n- [ ] Review\n\n## Tasks\n- [ ] call Sam\n');
});
