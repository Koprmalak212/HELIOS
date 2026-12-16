// Days, weeks and months by the name of their star: "2026-12-16", "2026-W51" and "2026-12". Weeks are ISO weeks: they
// start on Monday, and week 1 is the one with the first Thursday of the year, so 1 January can be in a week of the year
// before. Dates are text here, never moments, so no timezone can move them.

export const FIRST_YEAR = 1900;
export const LAST_YEAR = 2200;
const DAY = 86_400_000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const two = (number) => String(number).padStart(2, '0');
const toDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const msOf = (date) => Date.parse(`${date}T00:00:00Z`);
const inYears = (year) => Number(year) >= FIRST_YEAR && Number(year) <= LAST_YEAR;

export const dayAfter = (date, days) => toDate(msOf(date) + days * DAY);
/** 0 for Sunday to 6 for Saturday. */
export const weekdayOf = (date) => new Date(msOf(date)).getUTCDay();
export const weekdayName = (date) => WEEKDAYS[weekdayOf(date)];
/** The Monday of the week a day is in. */
export const mondayOf = (date) => dayAfter(date, -((weekdayOf(date) + 6) % 7));

/** The week a day is in. */
export function weekOf(date) {
  const thursday = dayAfter(mondayOf(date), 3);
  const year = thursday.slice(0, 4);
  return `${year}-W${two(Math.floor((msOf(thursday) - msOf(`${year}-01-01`)) / (7 * DAY)) + 1)}`;
}
/** The seven days of a week, from Monday. */
export function daysOfWeek(week) {
  // 4 January is always in week 1.
  const monday = dayAfter(mondayOf(`${week.slice(0, 4)}-01-04`), (Number(week.slice(6)) - 1) * 7);
  return Array.from({ length: 7 }, (_, i) => dayAfter(monday, i));
}
export const weekAfter = (week, weeks) => weekOf(dayAfter(daysOfWeek(week)[0], weeks * 7));

export const daysBetween = (from, to) => Math.round((msOf(to) - msOf(from)) / DAY);

export const monthOf = (date) => date.slice(0, 7);
export function monthAfter(month, months) {
  const [year, number] = month.split('-').map(Number);
  return toDate(Date.UTC(year, number - 1 + months, 1)).slice(0, 7);
}
export const monthName = (month) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
export const lastDayOf = (month) => dayAfter(`${monthAfter(month, 1)}-01`, -1);
/** Every week with a day of this month in it. */
export function weeksOfMonth(month) {
  const weeks = [];
  for (let day = mondayOf(`${month}-01`); day <= lastDayOf(month); day = dayAfter(day, 7)) weeks.push(weekOf(day));
  return weeks;
}

/** What a name stands for: 'day', 'week', 'month', or null when it is no date that exists. */
export function periodOf(name) {
  const match = typeof name === 'string' && /^(\d{4})-(?:W(\d{2})|(\d{2})(?:-(\d{2}))?)$/.exec(name);
  if (!match || !inYears(match[1])) return null;
  const [, , week, month, day] = match;
  // Week 53 only exists in some years.
  if (week) return Number(week) >= 1 && Number(week) <= 53 && weekOf(daysOfWeek(name)[0]) === name ? 'week' : null;
  if (Number(month) < 1 || Number(month) > 12) return null;
  if (!day) return 'month';
  return Number(day) >= 1 && name <= lastDayOf(`${match[1]}-${month}`) ? 'day' : null;
}

const links = (names, after = () => '') => names.map((name) => `- [[${name}]]${after(name)}\n`).join('');

/** The words a template can use for the star with this name, besides the ones for any star. See src/shared/templates.js. */
export function periodWords(name) {
  const period = periodOf(name);
  if (period === 'week') {
    const days = daysOfWeek(name);
    return {
      title: name, week: name, weeknumber: String(Number(name.slice(6))), date: days[0], first: days[0], last: days[6], month: monthOf(days[3]), monthname: monthName(monthOf(days[3])),
      previous: weekAfter(name, -1), next: weekAfter(name, 1), days: links(days, (day) => ` ${weekdayName(day)}`),
    };
  }
  if (period === 'month') {
    return {
      title: name, month: name, monthname: monthName(name), date: `${name}-01`, first: `${name}-01`, last: lastDayOf(name),
      previous: monthAfter(name, -1), next: monthAfter(name, 1), weeks: links(weeksOfMonth(name)),
    };
  }
  return {
    title: name, date: name, weekday: weekdayName(name), yesterday: dayAfter(name, -1), tomorrow: dayAfter(name, 1), previous: dayAfter(name, -1), next: dayAfter(name, 1),
    week: weekOf(name), weeknumber: String(Number(weekOf(name).slice(6))), month: monthOf(name), monthname: monthName(monthOf(name)),
  };
}

/** How the star of a week or a month starts when nobody changed its template. */
export const FIRST_TEMPLATES = {
  week: '## Days\n\n{{days}}\n## Looking back\n\n',
  month: '## Weeks\n\n{{weeks}}\n## Looking back\n\n',
};
