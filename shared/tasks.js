// Tasks in the text of a note: "- [ ] something", as the page shows them with a box to tick.
import { withoutBlocks } from './syntax.js';

const TASK = /^([\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(?:[-*+]|\d+[.)])\s+\[)([ xX])\](?:[ \t]+(.*))?$/;
const HEADING = /^#{1,6}\s+(.*?)\s*#*$/;
// How other apps write the day a task is due: Obsidian's Tasks, Dataview, and plain words.
const DAY = '(\\d{4}-\\d{2}-\\d{2})';
const DUE = new RegExp(`\\s*(?:(?:📅|📆|🗓️?)\\s*${DAY}|[[(]due::?\\s*${DAY}[\\])]|(?<![\\p{L}\\p{N}])due:{0,2}\\s+${DAY}|(?<![\\p{L}\\p{N}])due:${DAY})`, 'iu');

const isDay = (date) => !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);

/** The words of a task without the day it is due, and that day: "Call Mia due 2026-12-20". */
export function dueOf(text) {
  const match = DUE.exec(text);
  const due = match?.slice(1).find(Boolean);
  if (!due || !isDay(due)) return { words: text, due: null };
  return { words: (text.slice(0, match.index) + text.slice(match.index + match[0].length)).trim(), due };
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

/**
 * Where the box of a task is in the text, so that it can be ticked: the task on that line with those words, or the
 * only one with them when lines moved. Null when it is not there any more.
 */
export function boxOf(body, { line, text }) {
  const same = tasksOf(body).filter((task) => task.text === text);
  const task = same.find((one) => one.line === line) ?? (same.length === 1 ? same[0] : null);
  if (!task) return null;
  const lines = body.split('\n');
  const from = lines.slice(0, task.line).reduce((sum, one) => sum + one.length + 1, 0);
  return { at: from + TASK.exec(lines[task.line])[1].length, isDone: task.isDone };
}
