// Dates arrive as 'YYYY-MM-DD' in the user's timezone. Formatting them as UTC keeps the
// browser's own timezone from moving them to the day before or after.

const formatDate = (options) => {
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
  return (date) => formatter.format(new Date(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`)).replaceAll(',', '');
};

export const longDate = formatDate({ weekday: 'long', day: 'numeric', month: 'long' });
export const fullDate = formatDate({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const shortDate = formatDate({ weekday: 'short', day: 'numeric', month: 'short' });
export const plainDate = formatDate({ day: 'numeric', month: 'long', year: 'numeric' });
export const monthName = formatDate({ month: 'long', year: 'numeric' });

export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function addMonths(month, count) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + count, 1)).toISOString().slice(0, 7);
}

/** Minutes since midnight as a time. Below 0 and above 1440 it is the day before or after. */
export function clock(minutes) {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function duration(minutes) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export const plural = (count, one, many = `${one}s`) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

export const KIND = { morning: 'Morning check-in', evening: 'Evening wrap-up' };
export const MOOD = ['Rough', 'Low', 'Okay', 'Good', 'Great'];
export const ENERGY = ['Drained', 'Low', 'Steady', 'Lively', 'Full'];
export const RATING = ['Rough', 'Meh', 'Fine', 'Good', 'Great'];
