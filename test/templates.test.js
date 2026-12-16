import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daysOfWeek, monthAfter, periodOf, weekAfter, weekOf, weeksOfMonth } from '../src/shared/periods.js';
import { fillTemplate, formatted } from '../src/shared/templates.js';
import { crewed } from './helpers.js';

// Noon in Amsterdam, where the people of the tests live: Friday 11 December 2026, in week 50.
const NOON = new Date('2026-12-11T11:00:00Z');
const bodyOf = (crew, id) => crew.db.prepare('SELECT body FROM stars WHERE id = ?').pluck().get(id);
const placeOf = (crew, id) => crew.db.prepare('SELECT c.name FROM stars s JOIN sectors c ON c.id = s.sector_id WHERE s.id = ?').pluck().get(id);
const ownerOf = (crew) => crew.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();

test('weeks are ISO weeks, also around New Year', () => {
  assert.equal(weekOf('2026-12-16'), '2026-W51');
  assert.equal(weekOf('2027-01-01'), '2026-W53', 'a Friday in the last week of the year before');
  assert.equal(weekOf('2027-01-04'), '2027-W01');
  assert.equal(weekOf('2024-12-30'), '2025-W01', 'a Monday in the first week of the year after');
  assert.equal(weekOf('2023-01-01'), '2022-W52', 'a Sunday');
  assert.deepEqual(daysOfWeek('2026-W53'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  for (let day = Date.UTC(2019, 11, 1); day < Date.UTC(2033, 1, 1); day += 86_400_000) {
    const date = new Date(day).toISOString().slice(0, 10);
    assert.ok(daysOfWeek(weekOf(date)).includes(date), date);
  }
  assert.equal(weekAfter('2026-W53', 1), '2027-W01');
  assert.equal(weekAfter('2027-W01', -1), '2026-W53');
  assert.equal(monthAfter('2026-12', 1), '2027-01');
  assert.deepEqual(weeksOfMonth('2027-01'), ['2026-W53', '2027-W01', '2027-W02', '2027-W03', '2027-W04']);
});

test('only dates that exist are the name of a day, a week or a month', () => {
  for (const [name, period] of [['2026-12-16', 'day'], ['2028-02-29', 'day'], ['2026-W51', 'week'], ['2026-W53', 'week'], ['2026-12', 'month']]) assert.equal(periodOf(name), period, name);
  for (const name of ['2026-02-29', '2026-13', '2026-00', '2026-12-00', '2025-W53', '2026-W54', '2026-W00', '2026-w51', '1899-12', '2201-01-01', '2026-1', 'Plans for 2026-12', '2026-12-16 notes', '', null, 2026]) {
    assert.equal(periodOf(name), null, String(name));
  }
});

test('a template is filled in, and what it does not know stays as it is', () => {
  const at = { date: '2026-12-16', time: '14:05', title: 'Stand-up' };
  const fill = (template, more) => fillTemplate(template, { ...at, ...more }).text;
  assert.equal(fill('# {{title}}\n{{ date }} {{weekday}} {{time}}, week [[{{week}}]], {{monthname}}'), '# Stand-up\n2026-12-16 Wednesday 14:05, week [[2026-W51]], December 2026');
  assert.equal(fill('{{unknown}} {{constructor}} {{ }} {{date'), '{{unknown}} {{constructor}} {{ }} {{date');
  assert.deepEqual(fillTemplate('Who: {{cursor}}\nWhat:', at), { text: 'Who: \nWhat:', cursor: 5 });
  assert.equal(fillTemplate('No place', at).cursor, null);
  // As Obsidian and Templater write them.
  assert.equal(fill('{{date:dddd D MMMM YYYY}} at {{time:HH[h]mm}}'), 'Wednesday 16 December 2026 at 14h05');
  assert.equal(fill('<% tp.file.title %> <% tp.date.now("YYYY-MM-DD", -1) %> <%tp.date.tomorrow("DD/MM")%> <%- tp.date.now() -%>'), 'Stand-up 2026-12-15 17/12 2026-12-16');
  assert.equal(fill('<% await tp.system.prompt("Name") %>'), '<% await tp.system.prompt("Name") %>', 'code is never run');
  // Dollar signs in a title are text, not a pattern.
  assert.equal(fill('{{title}}', { title: "$& $1 $'" }), "$& $1 $'");
  assert.equal(formatted('gggg-[W]ww', '2027-01-01'), '2026-W53');
});

test('the star of this week and of this month start from their own templates, in their own sectors', async (t) => {
  const crew = await crewed(t, { now: () => NOON });
  const { editor, viewer, outsider, at } = crew;
  assert.equal((await viewer.post(`${at}/this-week`)).status, 403, 'a viewer cannot light it');
  assert.equal((await outsider.post(`${at}/this-week`)).status, 404);
  const week = await editor.post(`${at}/this-week`);
  assert.equal(week.status, 201);
  assert.equal(placeOf(crew, week.body.id), 'Weekly');
  assert.match(bodyOf(crew, week.body.id), /^## Days\n\n- \[\[2026-12-07\]\] Monday\n[^]*- \[\[2026-12-13\]\] Sunday\n/);
  assert.deepEqual((await viewer.post(`${at}/this-week`)).body, { id: week.body.id, isNew: false }, 'there is one for each week, and a viewer can open it');
  const month = await editor.post(`${at}/this-month`);
  assert.equal(placeOf(crew, month.body.id), 'Monthly');
  assert.match(bodyOf(crew, month.body.id), /^## Weeks\n\n- \[\[2026-W49\]\]\n/);

  // Their own words.
  assert.equal((await viewer.put(`${at}/templates/week`, { template: 'x' })).status, 403);
  assert.equal((await editor.put(`${at}/templates/week`, { template: 'x'.repeat(20_001) })).status, 400);
  assert.equal((await editor.put(`${at}/templates/week`, { template: 'Week {{weeknumber}}, {{first}} to {{last}}. Back to [[{{previous}}]], on to [[{{next}}]], in [[{{month}}]].' })).status, 204);
  const last = await editor.post(`${at}/weekly`, { week: '2026-W53' });
  assert.equal(bodyOf(crew, last.body.id), 'Week 53, 2026-12-28 to 2027-01-03. Back to [[2026-W52]], on to [[2027-W01]], in [[2026-12]].');
  // Emptied is empty, not the first one again.
  await editor.put(`${at}/templates/month`, { template: '' });
  assert.equal(bodyOf(crew, (await editor.post(`${at}/monthly`, { month: '2027-01' })).body.id), '');
  assert.equal((await viewer.get(`${at}/templates`)).body.month, '');
  for (const [route, body] of [['weekly', { week: '2025-W53' }], ['weekly', {}], ['monthly', { month: '2026-13' }], ['daily', { date: '2026-12' }]]) {
    assert.equal((await editor.post(`${at}/${route}`, body)).status, 400, `${route} ${JSON.stringify(body)}`);
  }
});

test('weekly and monthly stars are in the month view, and are no daily stars', async (t) => {
  const crew = await crewed(t, { now: () => NOON });
  const { editor, viewer, at } = crew;
  const [week, month, day] = crew.tree.addAll(crew.galaxy, ownerOf(crew), [
    { path: ['Weekly'], title: '2026-W50', body: '- [ ] look back\n- [x] plan' },
    { path: ['Monthly'], title: '2026-12', body: '- [ ] report' },
    { path: ['Daily'], title: '2026-12-10', body: '- [ ] call Sam' },
    { path: ['Weekly'], title: '2026-W40', body: '' },
  ]);
  const { body } = await viewer.get(`${at}/daily?month=2026-12`);
  assert.deepEqual(body.days, [{ date: '2026-12-10', id: day, open: 1, done: 0 }]);
  assert.deepEqual(body.weeks, [{ week: '2026-W50', id: week, open: 1, done: 1 }]);
  assert.deepEqual(body.star, { id: month, open: 1, done: 0 });
  // The tasks of a week do not go along to today's star; those of yesterday do.
  const today = await editor.post(`${at}/today`);
  assert.equal(today.body.carried, 1);
  assert.equal(bodyOf(crew, today.body.id), '## Carried over from [[2026-12-10]]\n\n- [ ] call Sam\n');
});

test('a link to a day, a week or a month lights that star with its template', async (t) => {
  const crew = await crewed(t, { now: () => NOON });
  const { editor, at } = crew;
  await editor.put(`${at}/daily/settings`, { template: 'It is {{weekday}}.', carryOver: true });
  const [from] = crew.tree.addAll(crew.galaxy, ownerOf(crew), [{ path: ['Plans'], title: 'Plan', body: '[[2026-12-14]] [[2026-W51]] [[2026-12-32]]' }]);
  const day = await editor.post(`${at}/follow`, { target: '2026-12-14', from });
  assert.equal(day.status, 201);
  assert.equal(bodyOf(crew, day.body.id), 'It is Monday.');
  assert.equal(placeOf(crew, day.body.id), 'Daily');
  assert.deepEqual((await editor.post(`${at}/follow`, { target: '2026-12-14', from })).body, { id: day.body.id, isNew: false });
  const other = await editor.post(`${at}/follow`, { target: '2026-12-32', from });
  assert.equal(placeOf(crew, other.body.id), 'Plans', 'no date, so a star like any other');
  const health = (await editor.get(`${at}/link-health`)).body;
  assert.deepEqual(health.broken.links, [], 'a week whose star is still to come is not a broken link');
});

test('templates with a name: editors make, change and delete them, the crew uses them', async (t) => {
  const { editor, viewer, outsider, elsewhere, at } = await crewed(t);
  const made = await editor.post(`${at}/templates`, { name: 'Meeting', body: '# {{title}}\n\nWho:  \n\tWhat:\n' });
  assert.equal(made.status, 201);
  assert.deepEqual((await viewer.get(`${at}/templates`)).body.templates, [{ id: made.body.id, name: 'Meeting', body: '# {{title}}\n\nWho:  \n\tWhat:\n' }], 'the text stays as it was typed');
  assert.equal((await viewer.post(`${at}/templates`, { name: 'Mine', body: '' })).status, 403);
  assert.equal((await outsider.get(`${at}/templates`)).status, 404);
  assert.equal((await editor.post(`${at}/templates`, { name: 'meeting', body: '' })).status, 409);
  for (const wrong of [{ name: '', body: '' }, { name: 'x'.repeat(61), body: '' }, { name: 'Other' }, { name: 'Other', body: 'x'.repeat(20_001) }]) {
    assert.equal((await editor.post(`${at}/templates`, wrong)).status, 400, JSON.stringify(wrong).slice(0, 50));
  }
  assert.equal((await editor.put(`${at}/templates/${made.body.id}`, { name: 'MEETING', body: 'new' })).status, 204);
  assert.deepEqual((await viewer.get(`${at}/templates`)).body.templates, [{ id: made.body.id, name: 'MEETING', body: 'new' }]);
  assert.equal((await viewer.del(`${at}/templates/${made.body.id}`)).status, 403);
  // A template of another galaxy is not there.
  assert.equal((await outsider.del(`/api/galaxies/${elsewhere}/templates/${made.body.id}`)).status, 404);
  assert.equal((await editor.del(`${at}/templates/${made.body.id}`)).status, 204);
  assert.equal((await editor.del(`${at}/templates/${made.body.id}`)).status, 404);
  for (let n = 0; n < 50; n += 1) assert.equal((await editor.post(`${at}/templates`, { name: `T${n}`, body: '' })).status, 201);
  assert.equal((await editor.post(`${at}/templates`, { name: 'One more', body: '' })).status, 400);
});
