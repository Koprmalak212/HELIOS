import { dueOf, tasksOf } from '../shared/tasks.js';
import { starReader } from './star-reader.js';

const KNOWN_GALAXIES = 20;
const DAILY = /^\d{4}-\d{2}-\d{2}$/;
export const isDaily = (title) => DAILY.test(title);

/** The tasks in all stars of a galaxy, for the list of tasks and for reminders. */
export function galaxyTasks({ db }) {
  const titleOf = db.prepare('SELECT title FROM stars WHERE id = ?').pluck();
  const read = starReader({ db }, {
    isWorth: "instr(body, '[ ]') OR instr(body, '[x]') OR instr(body, '[X]')",
    read: (body) => tasksOf(body).map((task) => ({ ...task, ...dueOf(task.text) })),
  });
  /** star → { at, title, found: its tasks }, for the stars that have any. A task also has its `words` without the day, and `due`. */
  const tasksIn = (galaxyId) => new Map([...read(galaxyId)].filter(([, { found }]) => found.length).map(([star, entry]) => [star, { ...entry, title: titleOf.get(star) }]));
  const stampOf = db.prepare('SELECT count(*), max(updated_at), max(id) FROM stars WHERE galaxy_id = ?').raw();

  /**
   * A daily star takes the open tasks of the one before along, so the same task can be in many of them. Only the one in
   * the last star counts: whether it is done is written there. This gives the others.
   */
  function carriedOn(stars) {
    const seen = new Set();
    const carried = new Set();
    for (const { found: tasks } of [...stars.values()].filter((star) => isDaily(star.title)).sort((a, b) => b.title.localeCompare(a.title))) {
      for (const task of tasks) if (seen.has(task.text)) carried.add(task);
      for (const task of tasks) seen.add(task.text);
    }
    return carried;
  }

  // The bell asks for these on every page. Going through the stars of a large galaxy takes a tenth of a second, and
  // looking whether one of them changed takes a few milliseconds.
  const lastOpen = new Map(); // galaxy → { stamp, found }

  /** The tasks that are not done, as { star, title, ...task }. */
  function open(galaxyId) {
    const stamp = stampOf.get(galaxyId).join(' ');
    const last = lastOpen.get(galaxyId);
    if (last?.stamp === stamp) return last.found;
    const stars = tasksIn(galaxyId);
    const carried = carriedOn(stars);
    const found = [];
    for (const [star, { title, found: tasks }] of stars) for (const task of tasks) if (!task.isDone && !carried.has(task)) found.push({ star, title, ...task });
    lastOpen.delete(galaxyId);
    lastOpen.set(galaxyId, { stamp, found });
    if (lastOpen.size > KNOWN_GALAXIES) lastOpen.delete(lastOpen.keys().next().value);
    return found;
  }

  return {
    tasksIn,
    carriedOn,
    open,
    /** After a change to the tree: a new title does not count as a change of the star itself. */
    treeChanged: (galaxyId) => lastOpen.delete(galaxyId),
  };
}
