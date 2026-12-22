// Tasks in the text of a note: "- [ ] something", as the page shows them with a box to tick.
import { dayAfter, daysBetween, lastDayOf, mondayOf, monthAfter, monthOf, weekdayOf } from './periods.js';
import { withoutBlocks } from './syntax.js';
import { tr } from './i18n.js';

const TASK = /^([\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(?:[-*+]|\d+[.)])\s+\[)([ xX])\](?:[ \t]+(.*))?$/;
const HEADING = /^#{1,6}\s+(.*?)\s*#*$/;
// How other apps write the day a task is due: Obsidian's Tasks, Dataview, Kanban, and plain words.
const DAY = '(\\d{4}-\\d{2}-\\d{2})';
const DUE = new RegExp(`\\s*(?:(?:📅|📆|🗓️?)\\s*${DAY}|[[(]due::?\\s*${DAY}[\\])]|@\\{${DAY}\\}|(?<![\\p{L}\\p{N}])due:{0,2}\\s+${DAY}|(?<![\\p{L}\\p{N}])due:${DAY})`, 'iu');

/** Days to choose at once, each counted from today. */
export const QUICK_DAYS = [
  [tr`Today`, (today) => today, tr`Due today`],
  [tr`Tomorrow`, (today) => dayAfter(today, 1), tr`Due tomorrow`],
  [tr`Monday`, (today) => dayAfter(today, (8 - weekdayOf(today)) % 7 || 7), tr`Due Monday`],
  [tr`In a week`, (today) => dayAfter(today, 7), tr`Due in a week`],
];

const isDay = (date) => !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);

/** Whether a line has a box to tick, also before there are words after it. */
export const isTaskLine = (line) => TASK.test(line);

/** Where the day a task is due stands in a text: { from, to, due }. Null without one. */
export function dayIn(text) {
  const match = DUE.exec(text);
  const due = match?.slice(1).find(Boolean);
  return due && isDay(due) ? { from: match.index, to: match.index + match[0].length, due } : null;
}

/** The words of a task without the day it is due, and that day: "Call Mia due 2026-12-20". */
export function dueOf(text) {
  const day = dayIn(text);
  return day ? { words: (text.slice(0, day.from) + text.slice(day.to)).trim(), due: day.due } : { words: text, due: null };
}

/**
 * The text of a task with another day, or with none. A day that is there keeps its notation. A new one is written as the
 * Tasks plugin of Obsidian does, at the end, but before the ^id of a block.
 */
export function withDue(text, due) {
  const match = DUE.exec(text);
  const old = match?.slice(1).find(Boolean);
  if (old && due) {
    const at = match.index + match[0].lastIndexOf(old);
    return text.slice(0, at) + due + text.slice(at + old.length);
  }
  if (old) return (text.slice(0, match.index) + text.slice(match.index + match[0].length)).trim();
  if (!due) return text;
  const end = /\s+\^[\w-]+$/.exec(text)?.index ?? text.length;
  return `${text.slice(0, end)} 📅 ${due}${text.slice(end)}`;
}

/* Tasks that come back, as the Tasks plugin writes them: "🔁 every week". A rule that is not known here stays text. */

const REPEAT = /\s*🔁\s*(every\s[\p{L}\p{N} ,]*[\p{L}\p{N}])/iu;
const OTHER_DAYS = /(⏳|🛫)\s*(\d{4}-\d{2}-\d{2})/gu;
/** What says when a task was finished. The next one is not finished yet. */
const FINISHED = /\s*(?:[✅❌]\s*\d{4}-\d{2}-\d{2}|\[completion::[^\]]*\])/gu;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The weekdays in "monday, friday", as 0 for Sunday to 6, or null when there is something else in it. */
function weekdaysIn(words) {
  const days = words.split(/,\s*| and | /).filter(Boolean).map((word) => WEEKDAYS.findIndex((day) => day === word || day.slice(0, 3) === word));
  return days.length && !days.includes(-1) ? days : null;
}

/** The same day so many months later, or the last of that month when it is shorter. */
function dayInMonths(date, months, day = Number(date.slice(8))) {
  const month = monthAfter(monthOf(date), months);
  const last = lastDayOf(month);
  return day >= Number(last.slice(8)) ? last : `${month}-${String(day).padStart(2, '0')}`;
}

/**
 * How a task comes back: { from, to, rule, isAfterDone, next(date) }, with its place in the text. Null without a rule, and
 * for one that is not known.
 */
export function repeatIn(text) {
  const match = REPEAT.exec(text);
  if (!match) return null;
  const rule = match[1].replace(/\s+/g, ' ');
  const words = rule.toLowerCase().replace(/ when done$/, '');
  const found = { from: match.index, to: match.index + match[0].length, rule, isAfterDone: words.length < rule.length };
  const [, count = '1', unit, on] = /^every (?:(\d{1,3}) )?(day|weekday|week|month|year)s?(?: on (?:the )?(.+))?$/.exec(words) ?? [];
  const times = Number(count);
  if (!times) return null;
  if (!unit) {
    const days = weekdaysIn(words.slice(6));
    return days && { ...found, next: (date) => nextOf(date, days, 1) };
  }
  if (unit === 'week' && on) {
    const days = weekdaysIn(on);
    return days && { ...found, next: (date) => nextOf(date, days, times) };
  }
  if (unit === 'month' && on) {
    const day = on === 'last' || on === 'last day' ? 31 : Number(/^(\d{1,2})(?:st|nd|rd|th)$/.exec(on)?.[1]);
    if (!(day >= 1 && day <= 31)) return null;
    return { ...found, next: (date) => (dayInMonths(date, 0, day) > date ? dayInMonths(date, 0, day) : dayInMonths(date, times, day)) };
  }
  if (on || (unit === 'weekday' && times > 1)) return null;
  const next = {
    day: (date) => dayAfter(date, times),
    weekday: (date) => nextOf(date, [1, 2, 3, 4, 5], 1),
    week: (date) => dayAfter(date, times * 7),
    month: (date) => dayInMonths(date, times),
    year: (date) => dayInMonths(date, times * 12),
  }[unit];
  return { ...found, next };
}
/** The first of these weekdays after a date. With more than one week between them, the weeks in between are skipped. */
function nextOf(date, days, weeks) {
  const after = (from) => Array.from({ length: 7 }, (_, i) => dayAfter(from, i)).find((day) => days.includes(weekdayOf(day)));
  const next = after(dayAfter(date, 1));
  return weeks === 1 || mondayOf(next) === mondayOf(date) ? next : after(dayAfter(mondayOf(date), weeks * 7));
}

/**
 * The words of a task the next time, for one that comes back: every day in it moves along. One without a day gets the
 * day it is due next, counted from today. Null for a task that does not come back.
 */
export function nextTask(text, today) {
  const repeat = repeatIn(text);
  if (!repeat) return null;
  const { due } = dueOf(text);
  const others = [...text.matchAll(OTHER_DAYS)].filter((match) => isDay(match[2]));
  const day = due ?? (others.find((match) => match[1] === '⏳') ?? others[0])?.[2] ?? null;
  const next = repeat.next(day && !repeat.isAfterDone ? day : today);
  const fresh = text.replace(FINISHED, '').replace(/\s+\^[\w-]+$/, '');
  if (!day) return withDue(fresh, next);
  const days = daysBetween(day, next);
  const moved = fresh.replace(OTHER_DAYS, (all, mark, date) => (isDay(date) ? `${mark} ${dayAfter(date, days)}` : all));
  return due ? withDue(moved, dayAfter(due, days)) : moved;
}

/**
 * The edits that tick the task on a line, or take its tick away. A task that comes back is there again, open, on the
 * line above: the next one. Taking the tick away removes that one, as long as nothing in it changed.
 */
export function tickEdits(body, line, isDone, today) {
  const lines = body.split('\n');
  const task = TASK.exec(lines[line] ?? '');
  if (!task || (task[2] !== ' ') === isDone) return [];
  const start = lines.slice(0, line).reduce((sum, one) => sum + one.length + 1, 0);
  const box = { from: start + task[1].length, to: start + task[1].length + 1, insert: isDone ? 'x' : ' ' };
  const next = nextTask(task[3]?.trim() ?? '', today);
  const again = next && `${task[1]} ] ${next}`;
  if (isDone) return again ? [{ from: start, to: start, insert: `${again}\n` }, box] : [box];
  return again && lines[line - 1] === again ? [{ from: start - again.length - 1, to: start, insert: '' }, box] : [box];
}

/**
 * The tasks of a note, in order: { line, text, isDone, heading }. `line` counts from 0, and `heading` is the heading
 * above it. Blocks of code can show tasks as examples, so those do not count, and neither does a box without words.
 */
export function tasksOf(body) {
  if (!/\[[ xX]\]/.test(body)) return [];
  const found = [];
  let heading = null;
  withoutBlocks(body).split('\n').forEach((line, at) => {
    const title = HEADING.exec(line);
    if (title) heading = title[1] || null;
    const task = TASK.exec(line);
    const text = task?.[3]?.trim();
    if (text) found.push({ line: at, text, isDone: task[2] !== ' ', heading });
  });
  return found;
}

/** The task on that line with those words, or the only one with them when lines moved: { task, start, source }, its line. */
function findTask(body, { line, text }) {
  const same = tasksOf(body).filter((task) => task.text === text);
  const task = same.find((one) => one.line === line) ?? (same.length === 1 ? same[0] : null);
  if (!task) return null;
  const lines = body.split('\n');
  return { task, start: lines.slice(0, task.line).reduce((sum, one) => sum + one.length + 1, 0), source: lines[task.line] };
}

/** The line a task is on now, or null when it is not there any more. */
export const lineOf = (body, wanted) => findTask(body, wanted)?.task.line ?? null;

/** The change that gives a task another day: { line, text, edits }, with the text it has then. Null when it is not there. */
export function dueChange(body, wanted, due) {
  const found = findTask(body, wanted);
  if (!found) return null;
  const { task, start, source } = found;
  const text = withDue(task.text, due);
  const at = start + source.indexOf(task.text, TASK.exec(source)[1].length + 2);
  // Only a day, with nothing else in the task, cannot go: a box without words is no task.
  if (!text || text === task.text) return { line: task.line, text: task.text, edits: [] };
  return { line: task.line, text, edits: [{ from: at, to: at + task.text.length, insert: text }] };
}
