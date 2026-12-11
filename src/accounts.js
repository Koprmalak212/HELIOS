import crypto from 'node:crypto';

export const RESET_MINUTES = 60;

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
  const remove = db.prepare('DELETE FROM sessions WHERE sid = ?');
  return {
    sidsOf: (userId) => sidsOf.all(userId),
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
