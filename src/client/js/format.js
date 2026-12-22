import { locale, tr } from '../../shared/i18n.js';
// Dates arrive as 'YYYY-MM-DD'. Formatting them as UTC keeps the browser's own timezone from moving
// them to the day before or after.

const formatDate = (options) => {
  const formatter = new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...options });
  return (date) => formatter.format(new Date(`${date}T00:00:00Z`)).replaceAll(',', '');
};

export const plainDate = formatDate({ day: 'numeric', month: 'long', year: 'numeric' });

function partsIn(timezone, options) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, ...options }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat('en-CA', options).format(new Date());
  }
}
/** Today where you are, as 'YYYY-MM-DD', and the time there, as "14:05". */
export const todayIn = (timezone) => partsIn(timezone, { year: 'numeric', month: '2-digit', day: '2-digit' });
export const timeIn = (timezone) => partsIn(timezone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Gives a function that turns an instant into the time where you are: "2026-12-16 14:05". */
export function dateTimeIn(timezone) {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, ...options });
  } catch {
    formatter = new Intl.DateTimeFormat('en-CA', options);
  }
  return (iso) => formatter.format(new Date(iso)).replace(', ', ' ');
}

/** An instant in full, where this browser is: "18 December 2026, 15:44". */
export const fullMoment = (iso) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  .replace(' at ', ', ');

/** An instant in words: "just now", "14:05", "yesterday 14:05" or "3 December 14:05". */
export function moment(iso, now = new Date()) {
  const then = new Date(iso);
  if (now - then < 60_000) return tr`just now`;
  const time = then.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (then >= midnight) return time;
  if (then >= midnight - 86_400_000) return tr`yesterday ${time}`;
  const isThisYear = then.getFullYear() === now.getFullYear();
  return `${then.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: isThisYear ? undefined : 'numeric' })} ${time}`;
}

/** The same within a sentence: "today 14:05", "yesterday 14:05" or "3 December 14:05". */
export function when(iso) {
  const said = moment(iso);
  return /^\d\d:\d\d$/.test(said) ? tr`today ${said}` : said;
}

/** Until something kept for a while goes: "Gone in 12 days." */
export function goneIn(iso) {
  const days = Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
  return days > 1 ? tr`Gone in ${days} days.` : tr`Gone within a day.`;
}

/** A moment in the coming days: "Thursday 14:05". */
export const until = (iso) => new Date(iso).toLocaleString(locale(), { weekday: 'long', hour: '2-digit', minute: '2-digit' }).replace(/,| at/, '');

/** "1 star", "3 stars": both forms are given, so that each can be said in another language. */
export const plural = (count, one, many) => `${count.toLocaleString(locale())} ${count === 1 ? tr(one) : tr(many)}`;

/** "12 KB" or "3.4 MB". */
export const fileSize = (bytes) => (bytes < 1024 * 1024 ? tr`${Math.max(1, Math.round(bytes / 1024)).toLocaleString(locale())} KB`
  : tr`${(bytes / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`);

export const ROLE = { owner: tr`Owner`, editor: tr`Editor`, viewer: tr`Viewer` };
export const RANK = { owner: tr`Owner`, manager: tr`Manager`, member: tr`Member` };
/** Of an account in HELIOS as a whole: see ACCOUNT_TYPES in src/server/accounts.js. */
// The account types, as people see them: ranks from Star Trek. The values themselves (superadmin, admin, user) stay as they are.
export const ACCOUNT_TYPE = { superadmin: tr`Admiral`, admin: tr`Captain`, user: tr`Ensign` };
/** Who in its cluster opens a galaxy, and what they may do there. */
export const OPEN_TO = { member: tr`Everybody in the cluster`, manager: tr`Managers and owners`, owner: tr`Only owners` };
export const CLUSTER_ROLE = { editor: tr`Read and write`, viewer: tr`Only read` };

/** The address of a read-only link. Behind a proxy, this is the address people use to reach HELIOS. */
export const publicAddress = (token) => `${location.origin}/p/${token}`;
