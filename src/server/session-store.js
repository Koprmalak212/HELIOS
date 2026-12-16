import session from 'express-session';

const DAY = 24 * 60 * 60 * 1000;

/** Keeps sessions in SQLite, so restarting the server does not sign everyone out. */
export class SqliteStore extends session.Store {
  constructor(db) {
    super();
    this.selectOne = db.prepare('SELECT data FROM sessions WHERE sid = ? AND expires > ?');
    this.upsert = db.prepare(`INSERT INTO sessions (sid, data, expires) VALUES (?, ?, ?)
      ON CONFLICT (sid) DO UPDATE SET data = excluded.data, expires = excluded.expires`);
    this.renew = db.prepare('UPDATE sessions SET data = ?, expires = ? WHERE sid = ?');
    this.remove = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.prune = db.prepare('DELETE FROM sessions WHERE expires <= ?');
  }

  get(sid, done) {
    this.run(done, () => {
      const row = this.selectOne.get(sid, Date.now());
      return row ? JSON.parse(row.data) : null;
    });
  }

  set(sid, data, done) {
    this.run(done, () => {
      const expires = data.cookie?.expires ? new Date(data.cookie.expires).getTime() : Date.now() + DAY;
      this.prune.run(Date.now());
      this.upsert.run(sid, JSON.stringify(data), expires);
    });
  }

  /**
   * Runs at the end of every request. It only renews a session that is still there: a request that was running
   * while the session was ended (by a new password, or "Sign out everywhere else") must not bring it back.
   */
  touch(sid, data, done) {
    this.run(done, () => {
      const expires = data.cookie?.expires ? new Date(data.cookie.expires).getTime() : Date.now() + DAY;
      this.renew.run(JSON.stringify(data), expires, sid);
    });
  }

  destroy(sid, done) {
    this.run(done, () => { this.remove.run(sid); });
  }

  run(done = () => {}, work) {
    let result;
    try {
      result = work();
    } catch (error) {
      return done(error);
    }
    done(null, result);
  }
}
