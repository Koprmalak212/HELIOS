// Dates arrive as 'YYYY-MM-DD'. Formatting them as UTC keeps the browser's own timezone from moving
// them to the day before or after.

const formatDate = (options) => {
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
  return (date) => formatter.format(new Date(`${date}T00:00:00Z`)).replaceAll(',', '');
};

export const plainDate = formatDate({ day: 'numeric', month: 'long', year: 'numeric' });

/** An instant in words: "just now", "14:05", "yesterday 14:05" or "3 December 14:05". */
export function moment(iso, now = new Date()) {
  const then = new Date(iso);
  if (now - then < 60_000) return 'just now';
  const time = then.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (then >= midnight) return time;
  if (then >= midnight - 86_400_000) return `yesterday ${time}`;
  const isThisYear = then.getFullYear() === now.getFullYear();
  return `${then.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: isThisYear ? undefined : 'numeric' })} ${time}`;
}

/** A moment in the coming days: "Thursday 14:05". */
export const until = (iso) => new Date(iso).toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' }).replace(/,| at/, '');

export const plural = (count, one, many = `${one}s`) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

export const ROLE = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };
export const RANK = { owner: 'Owner', manager: 'Manager', member: 'Member' };
/** Who in its cluster opens a galaxy, and what they may do there. */
export const OPEN_TO = { member: 'Everybody in the cluster', manager: 'Managers and owners', owner: 'Only owners' };
export const CLUSTER_ROLE = { editor: 'Read and write', viewer: 'Only read' };

/** The address of a read-only link. Behind a proxy, this is the address people use to reach HELIOS. */
export const publicAddress = (token) => `${location.origin}/p/${token}`;
