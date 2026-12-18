/**
 * Choices for HELIOS as a whole, which admirals make on the Bridge. Until one is made, each has its default.
 *
 * signups: who can create an account on the sign-in page. "open" is anybody who can open HELIOS, "invited" only somebody
 * with an invite link to a galaxy or a cluster that still works, and "closed" nobody: then admirals add the accounts.
 */
export const SIGNUPS = ['open', 'invited', 'closed'];
const DEFAULTS = { signups: 'open' };

export function serverSettings(db) {
  const get = db.prepare('SELECT value FROM server_settings WHERE key = ?').pluck();
  const set = db.prepare('INSERT INTO server_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
  return {
    signups: () => get.get('signups') ?? DEFAULTS.signups,
    setSignups(mode) {
      if (!SIGNUPS.includes(mode)) throw new Error(`Sign-ups are one of: ${SIGNUPS.join(', ')}.`);
      set.run('signups', mode);
    },
  };
}
