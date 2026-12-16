// Reminders for tasks with a day. A task is a line in a note and has no id, so a reminder knows its star and its words.
// Nothing is sent: when somebody opens HELIOS, this works out which of their reminders are there.
import { dayAfter } from '../shared/periods.js';
import { isDaily } from './galaxy-tasks.js';
import { localDate } from './time.js';
import { HttpError } from './validate.js';

/** How many days before its day somebody can be reminded of a task. */
export const DAYS_BEFORE = [0, 1, 2, 7];
/** Reminders of one person in one galaxy. */
export const MAX_REMINDERS = 200;
/** A task stays in the inbox this many days after its day, unless it is done before. */
export const KEEP_DAYS = 30;
/** Reminders in one answer of the inbox. */
const MOST = 200;
/** This much of the words of a task is enough to know it again. */
const keyOf = (words) => words.replace(/\s+/g, ' ').slice(0, 300);

/** What marks a reminder as read. A daily star hands its open tasks on every day: what was read once stays read. */
const readKey = (task) => ({ star: isDaily(task.title) ? 0 : task.star, words: keyOf(task.words), due: task.due });
const joined = ({ star, words, due }) => `${star} ${due} ${words}`;

const wordsIn = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
/** Whether a task is the same one after somebody changed some of its words. */
function isAlike(one, other) {
  const [a, b] = [wordsIn(one), wordsIn(other)];
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared > 0 && shared * 2 >= Math.max(a.size, b.size);
}

/** reminder → its task, as far as they are there. A daily star hands its tasks on to the next one, and the reminder goes along. */
export function matchReminders(reminders, tasks) {
  const found = new Map();
  const taken = new Set();
  const take = (reminder, task) => {
    if (!task) return;
    found.set(reminder, task);
    taken.add(task);
  };
  const byKey = Map.groupBy(tasks, (task) => keyOf(task.words));
  for (const one of reminders) {
    const same = (byKey.get(one.words) ?? []).filter((task) => !taken.has(task));
    take(one, same.find((task) => task.star === one.star && task.line === one.line) ?? same.find((task) => task.star === one.star)
      ?? (one.title && isDaily(one.title) ? same.find((task) => isDaily(task.title)) : undefined));
  }
  for (const one of reminders) {
    if (!found.has(one)) take(one, tasks.find((task) => task.star === one.star && task.line === one.line && !taken.has(task) && isAlike(task.words, one.words)));
  }
  return found;
}

export function taskReminders({ db, access, tasks, now }) {
  const listIn = db.prepare(`SELECT r.star_id AS star, r.words, r.line, r.days_before AS before, s.title FROM reminders r
    LEFT JOIN stars s ON s.id = r.star_id AND s.galaxy_id = r.galaxy_id WHERE r.user_id = ? AND r.galaxy_id = ? ORDER BY r.created_at, r.star_id, r.line`);
  const put = db.prepare(`INSERT INTO reminders (user_id, galaxy_id, star_id, words, line, days_before, created_at) VALUES (@user, @galaxy, @star, @words, @line, @before, @at)
    ON CONFLICT (user_id, star_id, words) DO UPDATE SET line = @line, days_before = @before`);
  const move = db.prepare('UPDATE OR REPLACE reminders SET star_id = @star, words = @words, line = @line WHERE user_id = @user AND star_id = @oldStar AND words = @oldWords');
  const remove = db.prepare('DELETE FROM reminders WHERE user_id = ? AND star_id = ? AND words = ?');
  const sinceOf = db.prepare('SELECT since FROM reminder_galaxies WHERE user_id = ? AND galaxy_id = ?').pluck();
  const addAll = db.prepare('INSERT INTO reminder_galaxies (user_id, galaxy_id, since) VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
  const removeAll = db.prepare('DELETE FROM reminder_galaxies WHERE user_id = ? AND galaxy_id = ?');
  const galaxiesOf = db.prepare(`SELECT galaxy_id FROM reminders WHERE user_id = @user UNION SELECT galaxy_id FROM reminder_galaxies WHERE user_id = @user`).pluck();
  const reads = db.prepare('SELECT star_id AS star, words, due FROM reminders_read WHERE user_id = ? AND galaxy_id = ?');
  const markRead = db.prepare('INSERT INTO reminders_read (user_id, galaxy_id, star_id, words, due, read_at) VALUES (@user, @galaxy, @star, @words, @due, @at) ON CONFLICT DO NOTHING');
  const forget = db.prepare('DELETE FROM reminders_read WHERE user_id = ? AND due < ?');

  /** The reminders somebody set in a galaxy: task → days before. A reminder follows its task when that moved. */
  function setIn(userId, galaxyId, open) {
    const mine = listIn.all(userId, galaxyId);
    if (!mine.length) return new Map();
    const found = matchReminders(mine, open);
    const before = new Map();
    for (const [one, task] of found) {
      before.set(task, one.before);
      const words = keyOf(task.words);
      if (one.star !== task.star || one.words !== words || one.line !== task.line) {
        move.run({ user: userId, oldStar: one.star, oldWords: one.words, star: task.star, words, line: task.line });
      }
    }
    return before;
  }

  /** What is in somebody's inbox today, the longest overdue first. */
  function dueFor(user) {
    const today = localDate(now(), user.timezone);
    const found = [];
    for (const galaxyId of galaxiesOf.all({ user: user.id })) {
      // Somebody who left a galaxy hears nothing about it any more.
      const galaxy = access.galaxyFor(galaxyId, user.id);
      if (!galaxy) continue;
      const open = tasks.open(galaxyId);
      const set = setIn(user.id, galaxyId, open);
      const since = sinceOf.get(user.id, galaxyId);
      const read = new Set(reads.all(user.id, galaxyId).map(joined));
      for (const task of open) {
        if (!task.due || task.due < dayAfter(today, -KEEP_DAYS)) continue;
        const before = set.get(task) ?? (since && task.due >= since ? 0 : null);
        if (before === null || today < dayAfter(task.due, -before)) continue;
        found.push({ galaxy, task, isRead: read.has(joined(readKey(task))) });
      }
    }
    return found.sort((a, b) => a.task.due.localeCompare(b.task.due) || a.task.star - b.task.star || a.task.line - b.task.line);
  }

  return {
    dueFor,
    unread: (user) => dueFor(user).filter(({ isRead }) => !isRead).length,
    /** For the list of tasks: whether somebody is reminded of everything in it, and task → days before for the rest. */
    inGalaxy: (userId, galaxyId, open) => ({ isAll: sinceOf.get(userId, galaxyId) !== undefined, before: setIn(userId, galaxyId, open) }),
    list: (user) => {
      const due = dueFor(user);
      return {
        today: localDate(now(), user.timezone),
        unread: due.filter(({ isRead }) => !isRead).length,
        reminders: due.slice(0, MOST).map(({ galaxy, task, isRead }) => ({
          galaxy: { id: galaxy.id, name: galaxy.name }, mayEdit: galaxy.role !== 'viewer', star: { id: task.star, title: task.title },
          line: task.line, text: task.text, words: task.words, due: task.due, read: isRead,
        })),
      };
    },
    /** Marks reminders as read: all that are there, or those with this star, words and day. */
    read: db.transaction((user, wanted = null) => {
      const isWanted = wanted && new Set(wanted.map(({ star, due, words }) => joined({ star, due, words: keyOf(String(words)) })));
      const at = now().toISOString();
      for (const { galaxy, task, isRead } of dueFor(user)) {
        const key = readKey(task);
        if (!isRead && (!isWanted || isWanted.has(joined({ ...key, star: task.star })))) markRead.run({ user: user.id, galaxy: galaxy.id, ...key, at });
      }
      forget.run(user.id, dayAfter(localDate(now(), user.timezone), -KEEP_DAYS - 1));
    }),
    /** Sets a reminder for a task, or takes it away with `before` null. */
    set: db.transaction((userId, galaxyId, task, before) => {
      const open = tasks.open(galaxyId);
      const known = setIn(userId, galaxyId, open);
      const words = keyOf(task.words);
      if (before === null) return remove.run(userId, task.star, words);
      if (!known.has(open.find((one) => one.star === task.star && one.line === task.line)) && listIn.all(userId, galaxyId).length >= MAX_REMINDERS) {
        // Reminders of tasks that are done or gone make room first.
        const gone = listIn.all(userId, galaxyId).filter((one) => !open.some((other) => other.star === one.star && keyOf(other.words) === one.words));
        if (!gone.length) throw new HttpError(400, `You can set at most ${MAX_REMINDERS} reminders in a galaxy. Take one away first, or ask to be reminded of every task.`);
        gone.forEach((one) => remove.run(userId, one.star, one.words));
      }
      return put.run({ user: userId, galaxy: galaxyId, star: task.star, words, line: task.line, before, at: now().toISOString() });
    }),
    /** Every task with a day in a galaxy, from today on: what was overdue before does not come in all at once. */
    setAll: (user, galaxyId, isOn) => (isOn ? addAll.run(user.id, galaxyId, localDate(now(), user.timezone)) : removeAll.run(user.id, galaxyId)),
  };
}
