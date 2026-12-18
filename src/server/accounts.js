import crypto from 'node:crypto';

export const RESET_MINUTES = 60;
export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 86_400_000;

/** "Firefox on Windows", from the User-Agent header, for the list of sessions. */
export function describeAgent(agent = '') {
  const browser = [[/Edg\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]
    .find(([pattern]) => pattern.test(agent))?.[1] ?? 'A browser';
  const system = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X|Macintosh/, 'macOS'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']]
    .find(([pattern]) => pattern.test(agent))?.[1];
  return system ? `${browser} on ${system}` : browser;
}

/**
 * What somebody may do in HELIOS as a whole. Admins see every account, and sign out and lock users. Super admins do the
 * same to admins as well, and choose who is admin. Nobody governs a super admin or their own account in the app: the
 * person who runs HELIOS makes super admins with "npm run account-type". None of them opens a galaxy they are not in.
 */
export const ACCOUNT_TYPES = ['user', 'admin', 'superadmin'];
const LEVEL = { user: 0, admin: 1, superadmin: 2 };

export const isAdmin = (user) => LEVEL[user?.account_type] >= LEVEL.admin;

/** Why `actor` may not sign out, lock or unlock `target`, or null when they may. Both are rows of users. */
export function governProblem(actor, target) {
  if (actor.id === target.id) return 'You cannot do this to your own account. Use Settings for that.';
  if (target.account_type === 'superadmin') return 'Nobody can change a super admin here.';
  if (LEVEL[actor.account_type] <= LEVEL[target.account_type]) return 'Only a super admin can do this to an admin.';
  return null;
}

export const LOCKED = 'This account is locked. Ask an admin of HELIOS to unlock it.';

/** Sets the type of an account, for "npm run account-type". Returns the account as it is now. */
export function setAccountType({ db, email, type }) {
  if (!ACCOUNT_TYPES.includes(type)) throw new Error(`An account type is one of: ${ACCOUNT_TYPES.join(', ')}.`);
  const user = db.prepare('UPDATE users SET account_type = ? WHERE email = ? RETURNING email, account_type')
    .get(type, String(email).trim().toLowerCase());
  if (!user) throw new Error(`No account uses the email address ${email}.`);
  return user;
}

/** A name for a session that can be shown: the session id itself is a secret. */
export const sessionName = (sid) => hashToken(sid).slice(0, 16);

export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/**
 * A one-time link to choose a new password, for the person who runs HELIOS to hand on. HELIOS sends no
 * email, and only somebody with access to the server can make one. A new link replaces the old one.
 */
export function makeResetLink({ db, email, now = new Date() }) {
  const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!user) throw new Error(`No account uses the email address ${email}.`);
  const token = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(now.getTime() + RESET_MINUTES * 60_000).toISOString();
  db.transaction(() => {
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(user.id);
    db.prepare('INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(token), user.id, now.toISOString(), expiresAt);
  })();
  return { token, expiresAt, email: user.email };
}

/** The sessions of one person. The user id is only inside the data that express-session keeps. */
export function userSessions(db) {
  const sidsOf = db.prepare("SELECT sid FROM sessions WHERE json_extract(data, '$.userId') = ?").pluck();
  const listOf = db.prepare(`SELECT sid, expires, json_extract(data, '$.createdAt') AS createdAt, json_extract(data, '$.agent') AS agent
    FROM sessions WHERE json_extract(data, '$.userId') = ? AND expires > ?`);
  const remove = db.prepare('DELETE FROM sessions WHERE sid = ?');
  return {
    sidsOf: (userId) => sidsOf.all(userId),
    /** Where somebody is signed in. A session is renewed on every request, so its expiry tells when it was used last. */
    list(userId, currentSid) {
      return listOf.all(userId, Date.now()).map(({ sid, expires, createdAt, agent }) => ({
        id: sessionName(sid),
        sid,
        agent: agent ?? 'A browser',
        createdAt: createdAt ?? null,
        lastUsedAt: new Date(expires - SESSION_MS).toISOString(),
        isThis: sid === currentSid,
      })).sort((a, b) => b.isThis - a.isThis || b.lastUsedAt.localeCompare(a.lastUsedAt));
    },
    end(sid, live) {
      remove.run(sid);
      live.endSession(sid);
    },
    /** Ends every session of this person except `keep`, live connections included. */
    endAll(userId, live, keep) {
      const ended = sidsOf.all(userId).filter((sid) => sid !== keep);
      for (const sid of ended) {
        remove.run(sid);
        live.endSession(sid);
      }
      return ended.length;
    },
  };
}
