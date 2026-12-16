import { Router } from 'express';
import { periodOf, weeksOfMonth } from '../../shared/periods.js';
import { tasksOf } from '../../shared/tasks.js';
import { MAX_TEMPLATE, MAX_TEMPLATE_NAME, MAX_TEMPLATES } from '../../shared/templates.js';
import { nameKey } from '../../shared/syntax.js';
import { needs } from '../access.js';
import { openTasks } from '../period-stars.js';
import { check, HttpError, id, text } from '../validate.js';

const ASK = { day: 'Choose a day, as YYYY-MM-DD.', week: 'Choose a week, as YYYY-Www.', month: 'Choose a month, as YYYY-MM.' };
const named = (period) => (value) => (periodOf(value) === period ? value : (() => { throw new HttpError(400, ASK[period]); })());
/** A template as it was typed, ends of lines and all. Only characters that cannot be in a note go. */
function templateRule(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'The template should be text.');
  const cleaned = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  if (cleaned.length > MAX_TEMPLATE) throw new HttpError(400, `Keep the template under ${MAX_TEMPLATE.toLocaleString('en')} characters.`);
  return cleaned;
}
const flag = (value) => (typeof value === 'boolean' ? value : (() => { throw new HttpError(400, 'Choose whether tasks are carried over.'); })());
const templateName = text({ max: MAX_TEMPLATE_NAME, required: 'Give the template a name.' });

/** The stars of days, weeks and months: one for each, from a template per galaxy, with a month view. */
export function dailyRoutes({ db, docs, index, periods, live, now }) {
  const router = Router({ mergeParams: true });
  const save = db.prepare(`INSERT INTO daily_settings (galaxy_id, template, carry_over, updated_by, updated_at) VALUES (@galaxy, @template, @carryOver, @by, @at)
    ON CONFLICT (galaxy_id) DO UPDATE SET template = @template, carry_over = @carryOver, updated_by = @by, updated_at = @at`);
  const inMonth = db.prepare(`SELECT id, title, body FROM stars WHERE galaxy_id = ? AND title GLOB ? ORDER BY title, id`);
  const bodyOf = db.prepare('SELECT body FROM stars WHERE id = ?').pluck();
  const counts = (body) => ({ open: openTasks(body).length, done: tasksOf(body).filter((task) => task.isDone).length });

  const answer = (res, found) => res.status(found.isNew ? 201 : 200).json(found);
  /** Today's star, which is created when there is none. The same for this week and this month. */
  router.post('/today', (req, res) => answer(res, periods.light(req.galaxy, req.user, periods.today(req.user))));
  router.post('/this-week', (req, res) => answer(res, periods.light(req.galaxy, req.user, periods.thisWeek(req.user))));
  router.post('/this-month', (req, res) => answer(res, periods.light(req.galaxy, req.user, periods.thisMonth(req.user))));

  router.post('/daily', (req, res) => answer(res, periods.light(req.galaxy, req.user, check(req.body ?? {}, { date: named('day') }).date)));
  router.post('/weekly', (req, res) => answer(res, periods.light(req.galaxy, req.user, check(req.body ?? {}, { week: named('week') }).week)));
  router.post('/monthly', (req, res) => answer(res, periods.light(req.galaxy, req.user, check(req.body ?? {}, { month: named('month') }).month)));

  router.get('/daily', (req, res) => {
    const { month } = check(req.query, { month: named('month') });
    docs.settle(req.galaxy.id);
    const days = inMonth.all(req.galaxy.id, `${month}-[0-9][0-9]`).filter((star) => periodOf(star.title) === 'day')
      .map(({ id: star, title, body }) => ({ date: title, id: star, ...counts(body) }));
    const names = index.resolverFor(req.galaxy.id);
    const starOf = (name) => {
      const star = names.resolve(name);
      return star ? { id: star, ...counts(bodyOf.get(star)) } : null;
    };
    const weeks = weeksOfMonth(month).map((week) => ({ week, ...starOf(week) })).filter((week) => week.id);
    // One star per day: the first, as for a [[link]].
    const seen = new Set();
    res.json({ month, today: periods.today(req.user), days: days.filter((day) => !seen.has(day.date) && seen.add(day.date)), weeks, star: starOf(month) });
  });

  router.get('/daily/settings', (req, res) => res.json(periods.dailySettings(req.galaxy.id)));

  router.put('/daily/settings', needs('editor'), (req, res) => {
    const { template, carryOver } = check(req.body ?? {}, { template: templateRule, carryOver: flag });
    save.run({ galaxy: req.galaxy.id, template, carryOver: carryOver ? 1 : 0, by: req.user.id, at: now().toISOString() });
    live.tell(req.galaxy.id, { type: 'templates' });
    res.json(periods.dailySettings(req.galaxy.id));
  });

  return router;
}

/** Templates: the ones of weeks and months, and any others by name, to start a star with or to put in one. */
export function templateRoutes({ db, periods, live, now }) {
  const router = Router({ mergeParams: true });
  const savePeriod = db.prepare(`INSERT INTO period_templates (galaxy_id, period, template, updated_by, updated_at) VALUES (@galaxy, @period, @template, @by, @at)
    ON CONFLICT (galaxy_id, period) DO UPDATE SET template = @template, updated_by = @by, updated_at = @at`);
  const list = db.prepare('SELECT id, name, body FROM templates WHERE galaxy_id = ? ORDER BY name COLLATE NOCASE, id');
  const taken = db.prepare('SELECT id FROM templates WHERE galaxy_id = ? AND name_key = ? AND id <> ?').pluck();
  const count = db.prepare('SELECT count(*) FROM templates WHERE galaxy_id = ?').pluck();
  const add = db.prepare('INSERT INTO templates (galaxy_id, name, name_key, body, updated_by, updated_at) VALUES (@galaxy, @name, @key, @body, @by, @at)');
  const change = db.prepare('UPDATE templates SET name = @name, name_key = @key, body = @body, updated_by = @by, updated_at = @at WHERE id = @id AND galaxy_id = @galaxy');
  const remove = db.prepare('DELETE FROM templates WHERE id = ? AND galaxy_id = ?');

  const told = (req) => live.tell(req.galaxy.id, { type: 'templates' });
  const gone = () => new HttpError(404, 'This template is not there any more.');
  const stamp = (req) => ({ galaxy: req.galaxy.id, by: req.user.id, at: now().toISOString() });
  function input(req, except = 0) {
    const { name, body } = check(req.body, { name: templateName, body: templateRule });
    const key = nameKey(name);
    if (taken.get(req.galaxy.id, key, except)) throw new HttpError(409, 'There is a template with this name already.', { name: 'Choose another name.' });
    return { ...stamp(req), name, key, body };
  }

  router.get('/templates', (req, res) => res.json({
    templates: list.all(req.galaxy.id), week: periods.templateOf(req.galaxy.id, 'week'), month: periods.templateOf(req.galaxy.id, 'month'),
  }));

  for (const period of ['week', 'month']) {
    router.put(`/templates/${period}`, needs('editor'), (req, res) => {
      const { template } = check(req.body, { template: templateRule });
      savePeriod.run({ ...stamp(req), period, template });
      told(req);
      res.status(204).end();
    });
  }

  router.post('/templates', needs('editor'), (req, res) => {
    const row = input(req);
    if (count.get(req.galaxy.id) >= MAX_TEMPLATES) throw new HttpError(400, `A galaxy can have at most ${MAX_TEMPLATES} templates. Delete one first.`);
    const made = Number(add.run(row).lastInsertRowid);
    told(req);
    res.status(201).json({ id: made });
  });
  router.put('/templates/:template', needs('editor'), (req, res) => {
    const { template } = check(req.params, { template: id });
    if (!list.all(req.galaxy.id).some((one) => one.id === template)) throw gone();
    change.run({ ...input(req, template), id: template });
    told(req);
    res.status(204).end();
  });
  router.delete('/templates/:template', needs('editor'), (req, res) => {
    const { template } = check(req.params, { template: id });
    if (!remove.run(template, req.galaxy.id).changes) throw gone();
    told(req);
    res.status(204).end();
  });

  return router;
}
