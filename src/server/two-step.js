import crypto from 'node:crypto';
import { hashToken } from './accounts.js';

/**
 * Two-step sign-in: after the password, a code of six digits from an authenticator app (TOTP, RFC 6238: HMAC-SHA1,
 * 30 seconds, as every such app does), or one of ten recovery codes. Somebody turns it on in Settings; until then the
 * password is enough, as it is for the demo accounts.
 *
 * The secret is kept in the database as it is, since the server needs it to check a code. A code that was accepted is
 * not accepted again, and one from the 30 seconds before or after counts too, for a clock that is a little off.
 * Recovery codes are kept as SHA-256 hashes, and each works once.
 */
export const PERIOD_SECONDS = 30;
export const RECOVERY_CODES = 10;
/** How long somebody who gave the right password has to give the code, and how many tries. */
export const CODE_MINUTES = 5;
export const CODE_TRIES = 5;
const ISSUER = 'HELIOS';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// No letters that look like others, such as l and 1, or o and 0.
const RECOVERY_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

export function toBase32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of text.toUpperCase().replace(/[\s=-]/g, '')) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error(`Not base32: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** 160 random bits, as RFC 4226 advises, in base32 as authenticator apps take them. */
export const newSecret = () => toBase32(crypto.randomBytes(20));

/** The code of one step of 30 seconds. `digits` is 6, as every app shows; the RFC's own examples have 8. */
export function codeAt(secret, step, digits = 6) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  const number = (mac.readUInt32BE(at) & 0x7fffffff) % 10 ** digits;
  return String(number).padStart(digits, '0');
}

export const stepAt = (date) => Math.floor(date.getTime() / 1000 / PERIOD_SECONDS);

/**
 * The step of the right code: of now, or of the 30 seconds before or after. Null for a wrong code, and for one of a step
 * that was accepted already, or of one before it.
 */
export function stepOfCode(secret, code, now, lastStep) {
  const given = Buffer.from(String(code));
  if (!/^\d{6}$/.test(given.toString())) return null;
  const at = stepAt(now);
  let found = null;
  // All three are compared, so the time it takes says nothing about which one was right.
  for (const step of [at - 1, at, at + 1]) {
    const isRight = crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), given);
    if (isRight && step > (lastStep ?? -1) && found === null) found = step;
  }
  return found;
}

/** The address an authenticator app reads from the QR code. */
export function appAddress(secret, account) {
  const label = `${ISSUER}:${account}`;
  return `otpauth://totp/${encodeURIComponent(label)}?${new URLSearchParams({ secret, issuer: ISSUER, algorithm: 'SHA1', digits: '6', period: String(PERIOD_SECONDS) })}`;
}

/** A code of six digits, or a recovery code as somebody might type it: "abcde-fghjk", "ABCDE FGHJK". */
export const isAppCode = (code) => /^\d{6}$/.test(String(code).replace(/\s/g, ''));
export const plainRecovery = (code) => String(code).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Ten codes as "abcde-fghjk", each of 50 random bits. */
export function newRecoveryCodes() {
  return Array.from({ length: RECOVERY_CODES }, () => {
    const letters = Array.from({ length: 10 }, () => RECOVERY_LETTERS[crypto.randomInt(RECOVERY_LETTERS.length)]).join('');
    return `${letters.slice(0, 5)}-${letters.slice(5)}`;
  });
}

/** What the database knows of somebody's two-step sign-in, and the changes to it. */
export function twoStep(db) {
  const secretOf = db.prepare('SELECT two_step_secret AS secret, two_step_step AS lastStep FROM users WHERE id = ?');
  // Only a step after the last one: two requests with the same code cannot both get in.
  const takeStep = db.prepare('UPDATE users SET two_step_step = @step WHERE id = @userId AND (two_step_step IS NULL OR two_step_step < @step)');
  const turnOn = db.prepare('UPDATE users SET two_step_secret = @secret, two_step_step = @step WHERE id = @userId');
  const turnOff = db.prepare('UPDATE users SET two_step_secret = NULL, two_step_step = NULL WHERE id = ?');
  const forgetCodes = db.prepare('DELETE FROM two_step_recovery WHERE user_id = ?');
  const addCode = db.prepare('INSERT INTO two_step_recovery (user_id, code_hash) VALUES (?, ?)');
  const useCode = db.prepare('DELETE FROM two_step_recovery WHERE user_id = ? AND code_hash = ?');
  const codesLeft = db.prepare('SELECT count(*) FROM two_step_recovery WHERE user_id = ?').pluck();

  const newCodes = db.transaction((userId) => {
    const codes = newRecoveryCodes();
    forgetCodes.run(userId);
    for (const code of codes) addCode.run(userId, hashToken(plainRecovery(code)));
    return codes;
  });

  return {
    isOn: (userId) => Boolean(secretOf.get(userId)?.secret),
    codesLeft: (userId) => codesLeft.get(userId),
    /** Turns it on with a secret whose code was just given right, and gives the recovery codes, to be shown once. */
    turnOn: db.transaction((userId, secret, step) => {
      turnOn.run({ userId, secret, step });
      return newCodes(userId);
    }),
    turnOff: db.transaction((userId) => {
      turnOff.run(userId);
      forgetCodes.run(userId);
    }),
    newCodes,
    /** Whether the code lets this person in, once: a code from the app, or a recovery code, which is then used up. */
    check(userId, code, now) {
      const { secret, lastStep } = secretOf.get(userId) ?? {};
      if (!secret) return false;
      if (isAppCode(code)) {
        const step = stepOfCode(secret, String(code).replace(/\s/g, ''), now, lastStep);
        return step !== null && takeStep.run({ userId, step }).changes === 1;
      }
      const plain = plainRecovery(code);
      return plain.length === 10 && useCode.run(userId, hashToken(plain)).changes === 1;
    },
  };
}
