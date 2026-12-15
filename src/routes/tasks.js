import { Router } from 'express';
import { boxOf, dueOf, tasksOf } from '../../shared/tasks.js';
import { needs } from '../access.js';
import { localDate } from '../time.js';
import { check, HttpError, id, number } from '../validate.js';

/** Tasks in one answer. The oldest stars go without when there are more, and the page says so. */
export const MAX_TASKS = 2000;
const KNOWN_GALAXIES = 20;
const DAILY = /^\d{4}-\d{2}-\d{2}$/;

/** The words as the list gave them: not cleaned, or they would not be found again. */
const words = (value) => (typeof value === 'string' && value ? value : (() => { throw new HttpError(400, 'Say which task.'); })());
const flag = (value) => (typeof value === 'boolean' ? value : (() => { throw new HttpError(400, 'Choose whether the task is done.'); })());

/** The tasks in all stars of a galaxy, and ticking one without opening its star. */
export function taskRoutes({ db, docs, tree, now }) {
  const router = Router({ mergeParams: true });
  const when = db.prepare('SELECT id, updated_at, title FROM stars WHERE galaxy_id = ? ORDER BY updated_at DESC, id DESC').raw();
  const bodyOf = db.prepare("SELECT CASE WHEN instr(body, '[ ]') OR instr(body, '[x]') OR instr(body, '[X]') THEN body ELSE '' END FROM stars WHERE id = ?").pluck();

  // What was read before, per galaxy: star → { at, title, tasks }. Reading every text of a large galaxy takes a third of a
  // second, so only the stars that changed since are read again.
  const known = new Map();
  function tasksIn(galaxyId) {
    const before = known.get(galaxyId) ?? new Map();
    const fresh = new Map();
    for (const [starId, at, title] of when.iterate(galaxyId)) {
      const had = before.get(starId);
      fresh.set(starId, { at, title, tasks: had?.at === at ? had.tasks : null });
    }
    // Not inside iterate(): the connection is busy until that is done.
    for (const [starId, entry] of fresh) entry.tasks ??= tasksOf(bodyOf.get(starId));
    known.delete(galaxyId);
    known.set(galaxyId, fresh);
    if (known.size > KNOWN_GALAXIES) known.delete(known.keys().next().value);
    return fresh;
  }

  /**
   * A daily star takes the open tasks of the one before along, so the same task can be in many of them. Only the one in
   * the last star counts: whether it is done is written there.
   */
  function carriedOn(stars) {
    const seen = new Set();
    const carried = new Set();
    for (const { tasks } of [...stars.values()].filter((star) => star.tasks.length && DAILY.test(star.title)).sort((a, b) => b.title.localeCompare(a.title))) {
      for (const task of tasks) if (seen.has(task.text)) carried.add(task);
      for (const task of tasks) seen.add(task.text);
    }
    return carried;
  }

  // ?done=1 also gives the ones that are ticked. The last changed star comes first.
  router.get('/tasks', (req, res) => {
    docs.settle(req.galaxy.id);
    const withDone = req.query.done === '1';
    const tasks = [];
    let hasMore = false;
    const stars = tasksIn(req.galaxy.id);
    const carried = carriedOn(stars);
    for (const [star, entry] of stars) {
      for (const task of entry.tasks) {
        if ((task.isDone && !withDone) || carried.has(task)) continue;
        if (tasks.length === MAX_TASKS) hasMore = true;
        else tasks.push({ star, ...task, ...dueOf(task.text) });
      }
      if (hasMore) break;
    }
    res.json({ today: localDate(now(), req.user.timezone), tasks, hasMore });
  });

  // `line` and `text` say which task, as the list gave them. Other people may have typed since.
  router.put('/stars/:id/tasks', needs('editor'), (req, res) => {
    const { id: starId } = check(req.params, { id });
    const input = check(req.body, {
      line: number({ min: 0, max: 10_000_000, integer: true, message: 'That line is not valid.' }),
      text: words,
      isDone: flag,
    });
    tree.getStar(req.galaxy.id, starId);
    let isFound = false;
    docs.edit(starId, req.user.id, (body) => {
      const box = boxOf(body, input);
      isFound = Boolean(box);
      return box && box.isDone !== input.isDone ? [{ from: box.at, to: box.at + 1, insert: input.isDone ? 'x' : ' ' }] : [];
    });
    if (!isFound) throw new HttpError(409, 'This task has changed in its star. The list is loaded again.');
    res.status(204).end();
  });

  return router;
}
