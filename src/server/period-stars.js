import { FIRST_TEMPLATES, periodOf, periodWords, weekOf } from '../shared/periods.js';
import { tasksOf } from '../shared/tasks.js';
import { fillTemplate } from '../shared/templates.js';
import { mayEdit } from './access.js';
import { localDate } from './time.js';
import { HttpError } from './validate.js';

/** The sector where a new star of a day, a week or a month goes. */
const HOMES = { day: 'Daily', week: 'Weekly', month: 'Monthly' };

/** The tasks of a note that are not ticked yet, each once, as "- [ ] ..." without its indent. */
export const openTasks = (body) => [...new Set(tasksOf(body).filter((task) => !task.isDone).map((task) => `- [ ] ${task.text}`))];

/** The text of a new daily star: the template with its {{words}} filled in, and the carried tasks. */
export function dailyText(template, { date, tasks = [], from = null }) {
  const list = tasks.length ? `${tasks.join('\n')}\n` : '';
  const { text } = fillTemplate(template, { date, title: date, words: { tasks: list } });
  if (!list || /\{\{\s*tasks\s*\}\}/i.test(template)) return text;
  const carried = `## Carried over from [[${from}]]\n\n${list}`;
  return text.trim() ? `${text.trimEnd()}\n\n${carried}` : carried;
}

/** The stars of days, weeks and months: one for each, that starts with the galaxy's template. */
export function periodStars({ db, docs, index, tree, now }) {
  const daily = db.prepare('SELECT template, carry_over AS carryOver FROM daily_settings WHERE galaxy_id = ?');
  const ofPeriod = db.prepare('SELECT template FROM period_templates WHERE galaxy_id = ? AND period = ?').pluck();
  const lastBefore = db.prepare(`SELECT title, body FROM stars WHERE galaxy_id = ? AND title GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND title < ? ORDER BY title DESC, id LIMIT 1`);

  const today = (user) => localDate(now(), user.timezone);
  const dailySettings = (galaxyId) => {
    const found = daily.get(galaxyId);
    return { template: found?.template ?? '', carryOver: found ? Boolean(found.carryOver) : true };
  };
  const templateOf = (galaxyId, period) => ofPeriod.get(galaxyId, period) ?? FIRST_TEMPLATES[period];

  /** The text of a new one. Only to today's star, open tasks are carried over: a week is not a list of things to do. */
  function textFor(galaxyId, user, name, period) {
    if (period !== 'day') return { body: fillTemplate(templateOf(galaxyId, period), { date: periodWords(name).date, title: name, words: periodWords(name) }).text, carried: 0 };
    const { template, carryOver } = dailySettings(galaxyId);
    if (!carryOver || name !== today(user)) return { body: dailyText(template, { date: name }), carried: 0 };
    // What is typed in yesterday's star right now counts too.
    docs.settle(galaxyId);
    const last = lastBefore.get(galaxyId, name);
    if (!last) return { body: dailyText(template, { date: name }), carried: 0 };
    // The template's own tasks are there already.
    const own = new Set(openTasks(dailyText(template, { date: name })));
    const tasks = openTasks(last.body).filter((task) => !own.has(task));
    return { body: dailyText(template, { date: name, tasks, from: last.title }), carried: tasks.length };
  }

  /** The star of a day, a week or a month: the one there is, or a new one. */
  function light(galaxy, user, name) {
    const found = index.resolverFor(galaxy.id).resolve(name);
    if (found) return { id: found, isNew: false };
    const period = periodOf(name);
    if (!mayEdit(galaxy.role)) throw new HttpError(403, `Nobody has lit a star for this ${period} yet, and you can only read this galaxy.`);
    const { body, carried } = textFor(galaxy.id, user, name, period);
    const [id] = tree.addAll(galaxy.id, user.id, [{ path: [HOMES[period]], title: name, body }]);
    return { id, isNew: true, carried };
  }

  return { light, dailySettings, templateOf, today, thisWeek: (user) => weekOf(today(user)), thisMonth: (user) => today(user).slice(0, 7) };
}
