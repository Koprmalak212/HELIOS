import { isDate, isTimezone } from './time.js';

/** An error whose message is safe and useful to show to the user. */
export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

class FieldError extends Error {}
const fail = (message) => { throw new FieldError(message); };
const isBlank = (value) => value === undefined || value === null || value === '';

/**
 * Runs each rule on its field and returns only those fields, cleaned.
 * Anything else in the input is dropped. Throws a 400 that lists every problem.
 */
export function check(input, rules) {
  const source = input !== null && typeof input === 'object' ? input : {};
  const clean = {};
  const problems = {};
  for (const [name, rule] of Object.entries(rules)) {
    try {
      clean[name] = rule(Object.hasOwn(source, name) ? source[name] : undefined);
    } catch (error) {
      if (!(error instanceof FieldError)) throw error;
      problems[name] = error.message;
    }
  }
  const messages = Object.values(problems);
  if (messages.length) {
    throw new HttpError(400, messages.length === 1 ? messages[0] : 'Please check the marked fields.', problems);
  }
  return clean;
}

export const optional = (rule) => (value) => (isBlank(value) ? null : rule(value));

export const text = ({ max, required, multiline = false, without }) => (value) => {
  if (!isBlank(value) && typeof value !== 'string') fail('This should be text.');
  let cleaned = (value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  if (!multiline) cleaned = cleaned.replace(/\s+/g, ' ');
  cleaned = cleaned.trim();
  if (!cleaned) return required ? fail(required) : null;
  if (cleaned.length > max) fail(`Keep this under ${max.toLocaleString('en')} characters.`);
  if (without?.pattern.test(cleaned)) fail(without.message);
  return cleaned;
};

export const number = ({ min, max, message, integer = false }) => (value) => {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  const valid = typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= min && parsed <= max
    && (!integer || Number.isInteger(parsed));
  return valid ? parsed : fail(message);
};

export const score = (message) => number({ min: 1, max: 5, integer: true, message });

export const id = number({
  min: 1, max: Number.MAX_SAFE_INTEGER, integer: true, message: 'That item could not be found.',
});

export const oneOf = (values, message) => (value) => (values.includes(value) ? value : fail(message));

export const date = (value) => (isDate(value) ? value : fail('Enter a valid date.'));

export const time = (value) => (
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fail('Enter a time like 14:30.')
);

export const timezone = (value) => (
  typeof value === 'string' && value.length <= 64 && isTimezone(value) ? value : fail('Choose a timezone from the list.')
);

export const email = (value) => {
  const cleaned = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return cleaned.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)
    ? cleaned : fail('Enter an email address like name@example.com.');
};

export const newPassword = (value) => {
  if (typeof value !== 'string' || value.length < 8) fail('Use at least 8 characters.');
  // bcrypt ignores everything after 72 bytes, so a longer password would be weaker than it looks.
  if (Buffer.byteLength(value) > 72) fail('Use at most 72 characters.');
  return value;
};

export const password = (value) => (
  typeof value === 'string' && value.length > 0 && value.length <= 1000 ? value : fail('Enter your password.')
);
