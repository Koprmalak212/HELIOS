import { Router } from 'express';
import { periodOf } from '../../shared/periods.js';
import { dueChange, dueOf, lineOf, tickEdits } from '../../shared/tasks.js';
import { needs } from '../access.js';
import { DAYS_BEFORE } from '../reminders.js';
import { localDate } from '../time.js';
import { check, HttpError, id, number } from '../validate.js';

/** Tasks in one answer. The oldest stars go without when there are more, and the page says so. */
export const MAX_TASKS = 2000;
const CHANGED = 'This task has changed in its star. The list is loaded again.';

const refuse = (message) => { throw new HttpError(400, message); };
const line = number({ min: 0, max: 10_000_000, integer: true, message: 'That line is not valid.' });
/** The words as the list gave them: not cleaned, or they would not be found again. */
const words = (value) => (typeof value === 'string' && value ? value : refuse('Say which task.'));
const flag = (message) => (value) => (typeof value === 'boolean' ? value : refuse(message));
const day = (value) => (value === null || periodOf(value) === 'day' ? value : refuse('Choose a day, as YYYY-MM-DD, or none.'));
const before = (value) => (value === null || DAYS_BEFORE.includes(value) ? value : refuse('Choose when to be reminded.'));

/** The tasks in all stars of a galaxy, and ticking one, giving it a day or a reminder without opening its star. */
export function taskRoutes({ docs, tree, tasks: known, reminders, now }) {
  const router = Router({ mergeParams: true });

  // ?done=1 also gives the ones that are ticked. The last changed star comes first.
  router.get('/tasks', (req, res) => {
    docs.settle(req.galaxy.id);
    const withDone = req.query.done === '1';
    const tasks = [];
    let hasMore = false;
    const stars = known.tasksIn(req.galaxy.id);
    const carried = known.carriedOn(stars);
    for (const [star, entry] of stars) {
      for (const task of entry.found) {
        if ((task.isDone && !withDone) || carried.has(task)) continue;
        if (tasks.length === MAX_TASKS) hasMore = true;
        else tasks.push({ star, ...task });
      }
      if (hasMore) break;
    }
    const mine = reminders.inGalaxy(req.user.id, req.galaxy.id, known.open(req.galaxy.id));
    const keyOf = (task) => `${task.star} ${task.line}`;
    const remind = new Map([...mine.before].map(([task, days]) => [keyOf(task), days]));
    for (const task of tasks) if (remind.has(keyOf(task))) task.remind = remind.get(keyOf(task));
    res.json({ today: localDate(now(), req.user.timezone), tasks, hasMore, remindAll: mine.isAll });
  });

  // `line` and `text` say which task, as the list gave them. Other people may have typed since.
  router.put('/stars/:id/tasks', needs('editor'), (req, res) => {
    const { id: starId } = check(req.params, { id });
    const input = check(req.body, { line, text: words, isDone: flag('Choose whether the task is done.') });
    tree.getStar(req.galaxy.id, starId);
    let isFound = false;
    docs.edit(starId, req.user.id, (body) => {
      const at = lineOf(body, input);
      isFound = at !== null;
      return isFound ? tickEdits(body, at, input.isDone, localDate(now(), req.user.timezone)) : [];
    });
    if (!isFound) throw new HttpError(409, CHANGED);
    res.status(204).end();
  });

  /** The day it is due, or null for none. Answers with the text of the task as it is then. */
  router.put('/stars/:id/tasks/due', needs('editor'), (req, res) => {
    const { id: starId } = check(req.params, { id });
    const input = check(req.body, { line, text: words, due: day });
    tree.getStar(req.galaxy.id, starId);
    let change = null;
    docs.edit(starId, req.user.id, (body) => {
      change = dueChange(body, input, input.due);
      return change?.edits ?? [];
    });
    if (!change) throw new HttpError(409, CHANGED);
    res.json({ line: change.line, text: change.text });
  });

  /** When this person is reminded of it: 0, 1, 2 or 7 days before its day, or null for not at all. */
  router.put('/stars/:id/tasks/reminder', (req, res) => {
    const { id: starId } = check(req.params, { id });
    const input = check(req.body, { line, text: words, before });
    tree.getStar(req.galaxy.id, starId);
    docs.settle(req.galaxy.id);
    const task = known.open(req.galaxy.id).filter((one) => one.star === starId && one.text === input.text)
      .sort((a, b) => Math.abs(a.line - input.line) - Math.abs(b.line - input.line))[0];
    if (!task && input.before !== null) throw new HttpError(409, CHANGED);
    if (task && !task.due && input.before !== null) throw new HttpError(400, 'Give the task a day first. A reminder comes on that day, or before it.');
    reminders.set(req.user.id, req.galaxy.id, task ?? { star: starId, line: input.line, words: dueOf(input.text).words }, input.before);
    res.status(204).end();
  });

  /** Whether this person is reminded of every task with a day in this galaxy. */
  router.put('/tasks/reminders', (req, res) => {
    reminders.setAll(req.user, req.galaxy.id, check(req.body, { all: flag('Choose whether to be reminded of every task.') }).all);
    res.status(204).end();
  });

  return router;
}
