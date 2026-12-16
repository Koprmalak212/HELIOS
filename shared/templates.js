// Filling in a template: {{date}}, {{title}} and the like. The way Obsidian and its Templater plugin write them works
// too, for templates that come along with a vault. What is not known stays as it was typed: a template is never code.
import { dayAfter, periodWords, weekdayName, weekOf } from './periods.js';

export const MAX_TEMPLATE = 20_000;
export const MAX_TEMPLATES = 50;
export const MAX_TEMPLATE_NAME = 60;

/** Where the cursor goes. A character that cannot be in a note, so it cannot be mistaken for text. */
const CURSOR = '\u0000';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (number) => String(number).padStart(2, '0');

/** A date and a time ("14:05") written the way Moment does it, which is what Obsidian uses: "dddd D MMMM YYYY". */
export function formatted(format, date, time = '00:00') {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const weekday = weekdayName(date);
  const parts = {
    YYYY: String(year), YY: two(year % 100), MMMM: MONTHS[month - 1], MMM: MONTHS[month - 1].slice(0, 3), MM: two(month), M: String(month),
    DD: two(day), D: String(day), dddd: weekday, ddd: weekday.slice(0, 3), dd: weekday.slice(0, 2),
    gggg: weekOf(date).slice(0, 4), GGGG: weekOf(date).slice(0, 4), ww: weekOf(date).slice(6), WW: weekOf(date).slice(6), w: String(Number(weekOf(date).slice(6))), W: String(Number(weekOf(date).slice(6))),
    HH: two(hour), H: String(hour), hh: two(hour % 12 || 12), h: String(hour % 12 || 12), mm: two(minute), m: String(minute), ss: '00', s: '0', A: hour < 12 ? 'AM' : 'PM', a: hour < 12 ? 'am' : 'pm',
  };
  // Text in [square brackets] stays as it is.
  return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|dd|gggg|GGGG|ww|WW|w|W|HH|H|hh|h|mm|m|ss|s|A|a/g, (token, plain) => plain ?? parts[token]);
}

const FORMAT = '(?:"([^"]*)"|\'([^\']*)\')';
const TEMPLATER = [
  [new RegExp(`^tp\\.date\\.now\\(\\s*(?:${FORMAT}\\s*(?:,\\s*(-?\\d{1,5})\\s*)?)?\\)$`), (match, at) => formatted(match[1] ?? match[2] ?? 'YYYY-MM-DD', dayAfter(at.date, Number(match[3] ?? 0)), at.time)],
  [new RegExp(`^tp\\.date\\.(tomorrow|yesterday)\\(\\s*${FORMAT}?\\s*\\)$`), (match, at) => formatted(match[2] ?? match[3] ?? 'YYYY-MM-DD', dayAfter(at.date, match[1] === 'tomorrow' ? 1 : -1), at.time)],
  [/^tp\.file\.title$/, (match, at) => at.title],
  [/^tp\.file\.cursor\(\s*\d*\s*\)$/, () => CURSOR],
];

/**
 * The text a template makes, and where the cursor goes in it, or null. `words` are the values of {{words}}; the ones
 * of the day come with `date`. `time` is the time where you are, as "14:05".
 */
export function fillTemplate(template, { date, time = '00:00', title = '', words = {} }) {
  const known = { ...periodWords(date), time, title, cursor: CURSOR, ...words };
  const filled = template.replaceAll(CURSOR, '')
    .replace(/\{\{\s*([a-z]+)\s*(?::([^{}]*))?\}\}/gi, (all, name, format) => {
      const word = name.toLowerCase();
      if (format?.trim() && (word === 'date' || word === 'time')) return formatted(format.trim(), known.date, time);
      return Object.hasOwn(known, word) && !format ? known[word] : all;
    })
    .replace(/<%[-_]?\s*(.*?)\s*[-_]?%>/g, (all, code) => {
      for (const [pattern, make] of TEMPLATER) {
        const match = pattern.exec(code);
        if (match) return make(match, { date: known.date, time, title: known.title });
      }
      return all;
    });
  const at = filled.indexOf(CURSOR);
  return { text: filled.replaceAll(CURSOR, ''), cursor: at < 0 ? null : at };
}
