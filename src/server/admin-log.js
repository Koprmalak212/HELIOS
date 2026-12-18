/**
 * What captains and admirals did to accounts, and admirals to HELIOS itself, as the Bridge shows it. An entry keeps the
 * names as they were, so it still says who it was about once an account is renamed or gone. It never holds a password,
 * a code or a link. Entries go after a year.
 */
export const LOG_DAYS = 365;
const PAGE = 50;

/** The actions there are, with what `detail` holds for each. */
export const ACTIONS = {
  type: 'user or admin: what the account is now',
  lock: '',
  unlock: '',
  'sign-out': '',
  create: 'user or admin',
  edit: 'what changed, of name, sign-in and password, with commas',
  delete: '',
  signups: 'open, invited or closed: who can create an account now',
  'reset-link': '',
  backup: 'when the backup of the server was made',
  'backup-delete': 'when the backup of the server that was deleted had been made',
  'two-step-off': '',
};

export function adminLog(db, now = () => new Date()) {
  const insert = db.prepare(`INSERT INTO admin_log (at, actor_id, actor_name, action, target_id, target_name, detail)
    VALUES (@at, @actorId, @actorName, @action, @targetId, @targetName, @detail)`);
  const prune = db.prepare('DELETE FROM admin_log WHERE at < ?');
  const page = db.prepare('SELECT * FROM admin_log WHERE id < ? ORDER BY id DESC LIMIT ?');
  return {
    /**
     * `actor` and `target` are rows of users, with id and display_name. Without an actor it was done on the server, with
     * a script. A target that is gone already is given as { display_name } alone.
     */
    add({ actor = null, action, target = null, detail = null }) {
      if (!(action in ACTIONS)) throw new Error(`Not an action of the log: ${action}`);
      const at = now();
      insert.run({
        at: at.toISOString(),
        actorId: actor?.id ?? null,
        actorName: actor?.display_name ?? '',
        action,
        targetId: target?.id ?? null,
        targetName: target?.display_name ?? null,
        detail,
      });
      prune.run(new Date(at.getTime() - LOG_DAYS * 86_400_000).toISOString());
    },
    /** The newest entries before the entry `before`, and whether there are older ones. */
    list(before = Number.MAX_SAFE_INTEGER) {
      const rows = page.all(before, PAGE + 1);
      return {
        entries: rows.slice(0, PAGE).map((row) => ({
          id: row.id,
          at: row.at,
          actor: row.actor_name ? { id: row.actor_id, name: row.actor_name } : null,
          action: row.action,
          target: row.target_name === null ? null : { id: row.target_id, name: row.target_name },
          detail: row.detail,
        })),
        hasMore: rows.length > PAGE,
      };
    },
  };
}
