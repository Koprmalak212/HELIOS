import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { HttpError } from './validate.js';

// Webhooks: HELIOS tells an owner's address when stars change. Only to addresses on the internet, unless whoever
// runs the server allows local ones (HELIOS_LOCAL_WEBHOOKS=1), so nobody can use HELIOS to reach the computer it
// runs on or its network.

export const MAX_WEBHOOKS = 5;
export const MAX_URL = 500;
export const TIMEOUT = 10_000;
/** Events wait this long for others, so a burst is one delivery. */
export const BATCH_AFTER = 2_000;
export const BATCH_SIZE = 100;
/** Events kept per webhook while it cannot keep up; more are counted as dropped. */
export const MAX_QUEUE = 1_000;
/** Waits before the second and the third attempt. */
export const RETRIES = [10_000, 60_000];
/** Failed deliveries in a row after which a webhook turns itself off. */
export const MAX_FAILURES = 20;

const LOCAL_V4 = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]];
// ::/96 and ::ffff:0:0/96 hold IPv4 addresses, 64:ff9b::/96 and 2002::/16 lead to them.
const LOCAL_V6 = [['::', 96], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32],
  ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]];
// Two lists: one list with both kinds also counts every IPv4 address as in ::ffff:0:0/96.
const localV4 = new net.BlockList();
const localV6 = new net.BlockList();
for (const [address, prefix] of LOCAL_V4) localV4.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of LOCAL_V6) localV6.addSubnet(address, prefix, 'ipv6');

const LOCAL_REFUSED = 'The address leads to this computer or a local network, where HELIOS does not send.';
const stripBrackets = (host) => host.replace(/^\[(.*)\]$/, '$1');

/** Whether an address is on this computer, a local network or otherwise not on the internet. Anything else counts too. */
export function isLocalAddress(address) {
  const type = net.isIP(address);
  if (!type) return true;
  return type === 4 ? localV4.check(address, 'ipv4') : localV6.check(address, 'ipv6');
}

/** A webhook's address, cleaned, or a 400 that says what is wrong with it. */
export function checkUrl(raw, { allowLocal = false } = {}) {
  const wrong = (message) => new HttpError(400, message, { url: message });
  const given = typeof raw === 'string' ? raw.trim() : '';
  if (!given) throw wrong('Fill in the address HELIOS sends to.');
  if (given.length > MAX_URL) throw wrong(`Keep the address under ${MAX_URL} characters.`);
  if (!URL.canParse(given)) throw wrong('That is not a web address. It starts with https://');
  const url = new URL(given);
  if (!['https:', 'http:'].includes(url.protocol)) throw wrong('That is not a web address. It starts with https://');
  const host = stripBrackets(url.hostname);
  const isLocalName = host === 'localhost' || host.endsWith('.localhost') || (!host.includes('.') && !net.isIP(host));
  if (!allowLocal && (net.isIP(host) ? isLocalAddress(host) : isLocalName)) {
    throw wrong(`${LOCAL_REFUSED} Whoever runs HELIOS can allow that with HELIOS_LOCAL_WEBHOOKS=1.`);
  }
  if (url.protocol !== 'https:' && !allowLocal) throw wrong('HELIOS only sends over https://, so nobody can read along.');
  if (url.username || url.password) throw wrong('Leave the user name and password out of the address. Check the signature instead.');
  if (url.href.length > MAX_URL) throw wrong(`Keep the address under ${MAX_URL} characters.`);
  return url.href;
}

/**
 * dns.lookup that refuses names with a local address among their addresses. The connection goes to the address
 * that was checked, so a name cannot change its answer in between. Node asks with and without { all: true }.
 */
export function safeLookup({ allowLocal = false, resolve = dns.lookup } = {}) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') [callback, options] = [options, {}];
    resolve(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error);
      if (!addresses?.length || (!allowLocal && addresses.some(({ address }) => isLocalAddress(address)))) {
        return callback(Object.assign(new Error(LOCAL_REFUSED), { code: 'HELIOS_LOCAL' }));
      }
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

function problemOf(error) {
  if (error.code === 'HELIOS_LOCAL') return LOCAL_REFUSED;
  if (error.code === 'HELIOS_TIMEOUT') return `It did not answer within ${TIMEOUT / 1000} seconds.`;
  if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') return 'The address could not be found.';
  if (error.code === 'ECONNREFUSED') return 'Nothing answered at the address.';
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(error.code ?? '')) return 'Its HTTPS certificate is not valid.';
  return 'The connection failed.';
}

/**
 * Sends one POST. Resolves to { ok, status, error } and never throws. Redirects are not followed, and whatever the
 * address answers is not read: only its status counts.
 */
export function deliver(url, { body, headers, allowLocal = false, lookup = safeLookup({ allowLocal }), timeout = TIMEOUT }) {
  return new Promise((resolve) => {
    let timer = null;
    let isDone = false;
    const done = (result) => {
      if (isDone) return;
      isDone = true;
      clearTimeout(timer);
      resolve(result);
    };
    const failed = (error) => done({ ok: false, status: null, error });
    if (!URL.canParse(url)) return failed('That is not a web address.');
    const target = new URL(url);
    const host = stripBrackets(target.hostname);
    // Node does not look up an address that is written as one.
    if (net.isIP(host) && !allowLocal && isLocalAddress(host)) return failed(LOCAL_REFUSED);
    if (target.protocol !== 'https:' && !(allowLocal && target.protocol === 'http:')) return failed('HELIOS only sends over https://.');
    const request = (target.protocol === 'https:' ? https : http).request(target, {
      method: 'POST',
      headers: { ...headers, 'content-length': Buffer.byteLength(body) },
      lookup,
      agent: false,
      timeout,
    }, (response) => {
      const status = response.statusCode;
      response.destroy();
      request.destroy();
      if (status >= 200 && status < 300) return done({ ok: true, status, error: null });
      done({ ok: false, status, error: status >= 300 && status < 400 ? 'It answered with a redirect, which HELIOS does not follow.' : `It answered ${status}.` });
    });
    // Also when it keeps the connection open and says nothing.
    timer = setTimeout(() => request.destroy(Object.assign(new Error('timeout'), { code: 'HELIOS_TIMEOUT' })), timeout).unref();
    request.on('timeout', () => request.destroy(Object.assign(new Error('timeout'), { code: 'HELIOS_TIMEOUT' })));
    request.on('error', (error) => failed(problemOf(error)));
    request.end(body);
  });
}

export const newSecret = () => `whsec_${crypto.randomBytes(32).toString('base64url')}`;

/** The headers of a delivery: what it is, when, and a signature over both the time and the body. */
function signed(secret, body, delivery, at) {
  const timestamp = String(Math.floor(at.getTime() / 1000));
  return {
    'content-type': 'application/json',
    'user-agent': 'HELIOS-Webhooks/1',
    'x-helios-delivery': delivery,
    'x-helios-timestamp': timestamp,
    'x-helios-signature': `sha256=${crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`,
  };
}

/**
 * The webhooks of all galaxies. note() collects what changed; a little later each webhook of that galaxy gets it
 * in one signed POST. One delivery at a time per webhook, so events arrive in order.
 */
export function galaxyWebhooks({
  db, now, allowLocal = false, send = deliver, lookup,
  batchAfter = BATCH_AFTER, retries = RETRIES, maxFailures = MAX_FAILURES, wait = setTimeout, clear = clearTimeout,
}) {
  const activeIn = db.prepare('SELECT id FROM webhooks WHERE galaxy_id = ? AND is_active = 1').pluck();
  const galaxiesWithHooks = db.prepare('SELECT DISTINCT galaxy_id FROM webhooks WHERE is_active = 1').pluck();
  const hookById = db.prepare('SELECT id, galaxy_id AS galaxyId, url, secret, is_active AS isActive FROM webhooks WHERE id = ?');
  const galaxyName = db.prepare('SELECT name FROM galaxies WHERE id = ?').pluck();
  const titleOf = db.prepare('SELECT title FROM stars WHERE id = ?').pluck();
  const nameOf = db.prepare('SELECT display_name FROM users WHERE id = ?').pluck();
  const succeeded = db.prepare('UPDATE webhooks SET failures = 0, last_status = @status, last_error = NULL, last_at = @at WHERE id = @id');
  const failedOnce = db.prepare(`UPDATE webhooks SET failures = failures + 1, last_status = @status, last_error = @error, last_at = @at,
    is_active = CASE WHEN failures + 1 >= @most THEN 0 ELSE is_active END WHERE id = @id RETURNING is_active AS isActive`);
  const pinged = db.prepare('UPDATE webhooks SET last_status = @status, last_error = @error, last_at = @at, failures = CASE WHEN @ok THEN 0 ELSE failures END WHERE id = @id');

  const queues = new Map(); // webhook id → { events: Map, dropped, timer, isSending }
  const timers = new Set();
  let withHooks = new Set(galaxiesWithHooks.all());
  let isClosed = false;

  const later = (work, ms) => {
    const timer = wait(() => {
      timers.delete(timer);
      work();
    }, ms);
    timer?.unref?.();
    timers.add(timer);
    return timer;
  };
  const pause = (ms) => new Promise((resolve) => { later(resolve, ms); });

  const payloadOf = (galaxyId, events, dropped) => JSON.stringify({ galaxy: { id: galaxyId, name: galaxyName.get(galaxyId) }, events, dropped });

  async function flush(id) {
    const queue = queues.get(id);
    if (!queue || queue.isSending || isClosed) return;
    queue.timer = null;
    const hook = hookById.get(id);
    if (!hook?.isActive) {
      queues.delete(id);
      return;
    }
    const batch = [...queue.events.values()].slice(0, BATCH_SIZE);
    for (const event of batch) queue.events.delete(`${event.type} ${event.star.id}`);
    const carried = queue.dropped;
    const body = payloadOf(hook.galaxyId, batch, carried);
    queue.dropped = 0;
    queue.isSending = true;
    const delivery = crypto.randomUUID();
    let result = null;
    for (let attempt = 0; ; attempt += 1) {
      // The secret can be new, or the webhook off or gone, by now.
      const current = hookById.get(id);
      if (isClosed || !current?.isActive) break;
      result = await send(current.url, { body, headers: signed(current.secret, body, delivery, now()), allowLocal, lookup });
      if (result.ok || attempt >= retries.length) break;
      await pause(retries[attempt]);
    }
    queue.isSending = false;
    if (isClosed) return;
    if (result) {
      const at = now().toISOString();
      if (result.ok) succeeded.run({ id, status: result.status, at });
      else if (!failedOnce.get({ id, status: result.status, error: result.error, at, most: maxFailures })?.isActive) {
        queues.delete(id);
        withHooks = new Set(galaxiesWithHooks.all());
        return;
      } else {
        // The receiver hears in the next delivery that it missed these.
        queue.dropped += batch.length + carried;
      }
    }
    if (queue.events.size) queue.timer = later(() => flush(id), 0);
    // A count of lost events waits for the next delivery.
    else if (!queue.dropped) queues.delete(id);
  }

  return {
    checkUrl: (raw) => checkUrl(raw, { allowLocal }),

    /**
     * Something happened to stars: type is star.created, star.changed, star.deleted or star.restored, stars are
     * [{ id, title? }]. Several changes of one star in a moment are one event.
     */
    note(galaxyId, type, stars, userId) {
      if (isClosed || !withHooks.has(galaxyId) || !stars.length) return;
      const at = now().toISOString();
      const by = userId ? { id: userId, name: nameOf.get(userId) ?? null } : null;
      const events = stars.map(({ id, title }) => ({ type, star: { id, title: title ?? titleOf.get(id) ?? null }, by, at }));
      for (const id of activeIn.all(galaxyId)) {
        if (!queues.has(id)) queues.set(id, { events: new Map(), dropped: 0, timer: null, isSending: false });
        const queue = queues.get(id);
        for (const event of events) {
          const key = `${event.type} ${event.star.id}`;
          // The newest goes last, so events stay in the order they happened.
          queue.events.delete(key);
          if (queue.events.size >= MAX_QUEUE) queue.dropped += 1;
          else queue.events.set(key, event);
        }
        if (!queue.timer && !queue.isSending) queue.timer = later(() => flush(id), batchAfter);
      }
    },

    /** Sends a ping now, once, and says how it went. */
    async ping(id, userId) {
      const hook = hookById.get(id);
      const at = now();
      const body = payloadOf(hook.galaxyId, [{ type: 'ping', by: { id: userId, name: nameOf.get(userId) ?? null }, at: at.toISOString() }], 0);
      const result = await send(hook.url, { body, headers: signed(hook.secret, body, crypto.randomUUID(), at), allowLocal, lookup });
      pinged.run({ id, status: result.status, error: result.error, at: now().toISOString(), ok: result.ok ? 1 : 0 });
      return result;
    },

    /** After webhooks were added, removed, turned on or off. */
    changed() {
      withHooks = new Set(galaxiesWithHooks.all());
    },

    close() {
      isClosed = true;
      timers.forEach((timer) => clear(timer));
      timers.clear();
      queues.clear();
    },
  };
}
