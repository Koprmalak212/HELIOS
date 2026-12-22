import crypto from 'node:crypto';
import net from 'node:net';
import { HttpError } from './validate.js';
import { deliver, isLocalAddress } from './webhooks.js';

// Notifications on a device, through Web Push (RFC 8030) with VAPID (RFC 8292). Somebody turns them on per browser, in
// Settings. A mention or a reply then sends an empty message to the push service of that browser (from Google,
// Mozilla, Apple or Microsoft), which learns only that there is something new for it. The service worker then asks
// HELIOS itself what it is, with the cookie of its session (POST /api/push/news): so what a notification says never
// passes through anybody else, and who may read it is checked when it is shown, not when it was sent.

export const MAX_SUBSCRIPTIONS = 10;
export const MAX_ENDPOINT = 1000;
/** A browser that is off for longer than a day is not told any more: the inbox has it. */
export const TTL = 24 * 60 * 60;
/** The most notifications one message shows. */
export const MOST_NEWS = 5;
/**
 * Push services want an address of whoever runs the server, for when something is wrong. It goes along with every
 * message, so it is a neutral one unless whoever runs HELIOS gives their own in HELIOS_PUSH_SUBJECT.
 */
export const DEFAULT_SUBJECT = 'https://example.com/helios';
const NOT_USABLE = 'This browser gave HELIOS an address for notifications that it cannot use.';

const base64url = (bytes) => Buffer.from(bytes).toString('base64url');

/**
 * The key pair that HELIOS signs with, made once and kept in the database: a restart, or a server backup put back,
 * keeps every browser's subscription working. The public key is the raw point, as browsers take it.
 */
export function pushKeys(db) {
  const read = db.prepare("SELECT value FROM server_settings WHERE key = 'push_keys'").pluck();
  if (!read.get()) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    // Two servers on one database that start together keep the same pair: the first one written.
    db.prepare("INSERT INTO server_settings (key, value) VALUES ('push_keys', ?) ON CONFLICT (key) DO NOTHING")
      .run(JSON.stringify(privateKey.export({ format: 'jwk' })));
  }
  const jwk = JSON.parse(read.get());
  return {
    privateKey: crypto.createPrivateKey({ key: jwk, format: 'jwk' }),
    publicKey: base64url(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])),
  };
}

/** The Authorization header for one push service: a token signed with ES256, for 12 hours, and the public key. */
export function vapidHeader(endpoint, { privateKey, publicKey }, subject, at = Date.now()) {
  const header = base64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = base64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(at / 1000) + 12 * 60 * 60, sub: subject }));
  // Push services take the signature as r and s side by side, not as the DER that Node makes by default.
  const signature = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${base64url(signature)}, k=${publicKey}`;
}

/**
 * The address a browser gave, as HELIOS keeps it, or a 400. HELIOS sends to it, so it has to be a push service on the
 * internet: https, and not this computer or the local network, unless whoever runs HELIOS allows that (for tests).
 */
export function checkEndpoint(raw, { allowLocal = false } = {}) {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_ENDPOINT || !URL.canParse(raw)) throw new HttpError(400, NOT_USABLE);
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isLocal = net.isIP(host) ? isLocalAddress(host) : host === 'localhost' || host.endsWith('.localhost') || !host.includes('.');
  const isFine = url.protocol === 'https:' || (allowLocal && url.protocol === 'http:');
  if (!isFine || (isLocal && !allowLocal) || url.username || url.password || url.href.length > MAX_ENDPOINT) throw new HttpError(400, NOT_USABLE);
  return url.href;
}

export function pushNotifications({ db, now = () => new Date(), subject = process.env.HELIOS_PUSH_SUBJECT || DEFAULT_SUBJECT, allowLocal = false, send = deliver, lookup }) {
  let keys = null;
  // Made the first time they are needed, so a HELIOS where nobody turns notifications on never has them.
  const keysOf = () => (keys ??= pushKeys(db));

  const put = db.prepare(`INSERT INTO push_subscriptions (endpoint, user_id, sid, created_at, shown_through)
    VALUES (@endpoint, @user, @sid, @at, (SELECT coalesce(max(id), 0) FROM notifications WHERE user_id = @user))
    ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, sid = excluded.sid, created_at = excluded.created_at,
      shown_through = excluded.shown_through, test_at = NULL`);
  const keepNewest = db.prepare(`DELETE FROM push_subscriptions WHERE user_id = @user AND endpoint NOT IN
    (SELECT endpoint FROM push_subscriptions WHERE user_id = @user ORDER BY created_at DESC, rowid DESC LIMIT ${MAX_SUBSCRIPTIONS})`);
  const ofSession = db.prepare('SELECT endpoint FROM push_subscriptions WHERE sid = ?').pluck();
  const forgetSession = db.prepare('DELETE FROM push_subscriptions WHERE sid = ?');
  const moveSession = db.prepare('UPDATE push_subscriptions SET sid = ? WHERE sid = ?');
  const forget = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
  // Only browsers whose session is still there, of an account that is not locked: signing out, "Sign out everywhere
  // else", a new password and locking all end the session, and with it the notifications.
  const reachable = db.prepare(`SELECT p.endpoint FROM push_subscriptions p
    JOIN sessions s ON s.sid = p.sid AND s.expires > @now AND json_extract(s.data, '$.userId') = p.user_id
    JOIN users u ON u.id = p.user_id AND u.locked_at IS NULL
    WHERE p.user_id = @user AND (@sid IS NULL OR p.sid = @sid)`).pluck();
  const orphans = db.prepare(`DELETE FROM push_subscriptions WHERE NOT EXISTS
    (SELECT 1 FROM sessions s WHERE s.sid = push_subscriptions.sid AND s.expires > ?)`);
  const testing = db.prepare('UPDATE push_subscriptions SET test_at = ? WHERE sid = ?');
  const subscription = db.prepare('SELECT shown_through AS through, test_at AS testAt FROM push_subscriptions WHERE endpoint = ? AND user_id = ?');
  const newest = db.prepare('SELECT coalesce(max(id), 0) FROM notifications WHERE user_id = ?').pluck();
  const shown = db.prepare('UPDATE push_subscriptions SET shown_through = max(shown_through, ?), test_at = NULL WHERE endpoint = ?');
  // As the inbox: unread, and from a galaxy that this person can still open.
  const news = db.prepare(`SELECT n.id, n.kind, a.display_name AS actor, g.id AS galaxyId, g.name AS galaxyName,
      s.id AS starId, s.title AS starTitle, c.id AS commentId, c.body
    FROM notifications n
    JOIN galaxies g ON g.id = n.galaxy_id
    JOIN comments c ON c.id = n.comment_id
    LEFT JOIN stars s ON s.id = c.star_id AND s.galaxy_id = c.galaxy_id
    LEFT JOIN users a ON a.id = n.actor_id
    WHERE n.user_id = @user AND n.id > @through AND n.read_at IS NULL
      AND EXISTS (SELECT 1 FROM reach r WHERE r.galaxy_id = n.galaxy_id AND r.user_id = n.user_id)
    ORDER BY n.id DESC LIMIT ${MOST_NEWS}`);

  /** Sends the empty message. A push service that says the subscription is gone (404 or 410) is not asked again. */
  async function push(endpoint) {
    const result = await send(endpoint, {
      body: '',
      headers: { authorization: vapidHeader(endpoint, keysOf(), subject), ttl: String(TTL), urgency: 'normal' },
      allowLocal,
      lookup,
    });
    if (result.status === 404 || result.status === 410) forget.run(endpoint);
    return result;
  }

  /** What one notification says, in the language of whoever reads it, and where clicking it goes. */
  function told(row, say) {
    const who = row.actor ?? say('A former member');
    const excerpt = row.body.length > 200 ? `${row.body.slice(0, 199)}…` : row.body;
    let title;
    if (row.kind === 'mention') title = row.starId === null ? say(`${who} mentioned you`) : say(`${who} mentioned you in “${row.starTitle}”`);
    else title = row.starId === null ? say(`${who} answered your comment`) : say(`${who} answered your comment in “${row.starTitle}”`);
    return {
      tag: `helios-${row.id}`,
      title,
      body: `${row.galaxyName}: ${excerpt}`,
      url: row.starId === null ? '/inbox' : `/g/${row.galaxyId}/star/${row.starId}?comment=${row.commentId}`,
    };
  }

  /** Tells every browser of this person, or only those of one session. Resolves when all have answered; nobody has to wait for it. */
  const tell = (userId, sid = null) => Promise.all(reachable.all({ user: userId, sid, now: Date.now() }).map(push));

  return {
    key: () => keysOf().publicKey,
    endpointsOf: (sid) => ofSession.all(sid),
    subscribe: db.transaction(({ endpoint, user, sid }) => {
      const kept = checkEndpoint(endpoint, { allowLocal });
      put.run({ endpoint: kept, user, sid, at: now().toISOString() });
      keepNewest.run({ user });
      return kept;
    }),
    /** This browser stops: when it is turned off, and when it signs out. */
    unsubscribe: (sid) => forgetSession.run(sid).changes,
    /** This browser carries on with a new session id, after a new password: its notifications go along. */
    move: (from, to) => moveSession.run(to, from).changes,
    tell,
    test(userId, sid) {
      if (!testing.run(now().toISOString(), sid).changes) throw new HttpError(409, 'Notifications are off in this browser.');
      return tell(userId, sid);
    },
    /** What a browser shows, once: after this it only hears of what is newer. */
    news: db.transaction((userId, endpoint, say = (text) => text) => {
      const kept = URL.canParse(endpoint ?? '') ? new URL(endpoint).href : '';
      const mine = subscription.get(kept, userId);
      if (!mine) return [];
      const found = news.all({ user: userId, through: mine.through }).map((row) => told(row, say));
      if (mine.testAt) found.unshift({ tag: 'helios-test', title: say('Notifications work'), body: say('This is how HELIOS tells you about a mention or an answer.'), url: '/settings' });
      shown.run(newest.get(userId), kept);
      return found;
    }),
    /** Browsers whose session ended. They were not sent to any more; now they are gone too. */
    tidy: () => orphans.run(Date.now()).changes,
  };
}
