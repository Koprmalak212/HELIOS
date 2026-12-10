// Dates are 'YYYY-MM-DD' and times 'HH:MM', always in the user's timezone.
// Instants are Date objects, stored as ISO strings in UTC.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const formatters = new Map();

function formatter(timezone) {
  if (!formatters.has(timezone)) {
    formatters.set(timezone, new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatters.get(timezone);
}

function wallClock(instant, timezone) {
  const parts = {};
  for (const { type, value } of formatter(timezone).formatToParts(instant)) parts[type] = value;
  return parts;
}

export function isTimezone(name) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** True for a real calendar date between 1900 and 2100. */
export function isDate(text) {
  if (typeof text !== 'string' || !/^(19|20)\d\d-\d\d-\d\d$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

export function localDate(instant, timezone) {
  const p = wallClock(instant, timezone);
  return `${p.year.padStart(4, '0')}-${p.month}-${p.day}`;
}

export function localTime(instant, timezone) {
  const p = wallClock(instant, timezone);
  return `${p.hour}:${p.minute}`;
}

/** Minutes the timezone is ahead of UTC at that instant. */
export function utcOffset(instant, timezone) {
  const p = wallClock(instant, timezone);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / MINUTE);
}

/** The instant at which clocks in the timezone show this date and time. */
export function toInstant(date, time, timezone) {
  const asUtc = Date.parse(`${date}T${time}:00Z`);
  const first = asUtc - utcOffset(new Date(asUtc), timezone) * MINUTE;
  return new Date(asUtc - utcOffset(new Date(first), timezone) * MINUTE);
}

export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

/** 0 is Monday, 6 is Sunday. */
export function weekday(date) {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Clock minutes since midnight of `date`. Past 1440 on the following day, negative before. */
export function clockMinutes(instant, date, timezone) {
  const p = wallClock(instant, timezone);
  const day = daysBetween(date, `${p.year.padStart(4, '0')}-${p.month}-${p.day}`);
  return day * 1440 + Number(p.hour) * 60 + Number(p.minute) + Number(p.second) / 60;
}
