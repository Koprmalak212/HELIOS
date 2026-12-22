// What a note can calculate with: "price = 100" gives a number a name, "area(r) = pi r^2" makes a function, and after
// both "area(price) =" has an answer. Each line knows the lines above it, as on paper.
import { compile, isTaken, SourceError } from './formula.js';
import { tr } from './i18n.js';

const fail = (message) => { throw new SourceError(message); };
const NAME = String.raw`\p{L}[\p{L}\p{N}_]*`;
const MEANING = new RegExp(String.raw`^(${NAME})\s*(?:\(\s*(${NAME}(?:\s*,\s*${NAME})*)\s*\))?\s*=\s*(?!=)(.*\S)\s*$`, 'u');
const WRITTEN = String.raw`[+\-−]?\s*(?:\d+(?:[.,]\d+)*|\.\d+)(?:[eE][+-]?\d+)?`;
const IS_NUMBER = new RegExp(`^${WRITTEN}$`);
/** More names than this in one note are not kept. */
const MOST_NAMES = 500;

/** "a = 2" as { name, params: null, text: '2' }, and "f(x) = 2x" with params: ['x']. Null for anything else. */
export function readMeaning(text) {
  const [, name, params, formula] = MEANING.exec(text.trim()) ?? [];
  return name ? { name, params: params?.split(',').map((one) => one.trim()) ?? null, text: formula } : null;
}

/** Names with their meanings, on top of others that stay as they are: a note can have many lines, so nothing is copied. */
class Names {
  constructor(above) {
    this.above = above;
    this.own = new Map();
  }

  get size() { return this.own.size + (this.above?.size ?? 0); }

  has(name) { return this.own.has(name) || Boolean(this.above?.has(name)); }

  get(name) { return this.own.get(name) ?? this.above?.get(name); }

  set(name, meaning) { this.own.set(name, meaning); }
}

/**
 * The names that have a meaning, up to some place in a note. `source` of each is its line as a formula, and `isNumber`
 * says that it is a plain number: one that a slider can change.
 */
export function calculator(above = null) {
  const names = new Names(above?.names);
  return {
    names,
    /** One that knows the same, and can learn more without this one knowing. */
    copy() { return calculator(this); },
    /** Takes over what `other`, a copy of this one, learned since. */
    take(other) { for (const [name, meaning] of other.names.own) names.set(name, meaning); },

    /**
     * Gives a name its meaning. `line` is where it stands, and `value` a number in place of the one in the text.
     * `isLoose` lets a name be no number, as 1/a is when a slider puts a at 0.
     */
    learn({ name, params, text }, { line = null, value = null, isLoose = false } = {}) {
      if (isTaken(name)) fail(tr`“${name}” has a meaning already.`);
      if (names.size >= MOST_NAMES && !names.has(name)) fail(tr`This note has too many names.`);
      const { at, uses, steps } = compile(text, { params: params ?? [], names });
      const meaning = {
        name, params, run: at, steps, line, source: `${name}${params ? `(${params.join(', ')})` : ''} = ${text}`, isNumber: !params && IS_NUMBER.test(text),
        from: [...uses].filter((one) => !params?.includes(one)).map((one) => names.get(one)),
      };
      if (!params) {
        meaning.value = value ?? at();
        if (!isLoose && !Number.isFinite(meaning.value)) fail(tr`“${text}” is not a number.`);
      }
      names.set(name, meaning);
      return meaning;
    },
  };
}

/** These meanings and everything they were made from, in the order of the note, as plain data for a drawing. */
export function behind(meanings) {
  const all = new Set();
  const add = (meaning) => {
    if (all.has(meaning)) return;
    meaning.from.forEach(add);
    all.add(meaning);
  };
  [...meanings].forEach(add);
  return [...all].map(({ source, line, isNumber }) => ({ source, line, ...(isNumber && { isNumber }) }));
}

/** The answer of a sum, with as many digits as it needs and ten at most. */
export function answerText(value) {
  if (!Number.isFinite(value)) return tr`no answer`;
  const rounded = Number(value.toPrecision(10));
  if (rounded !== 0 && (Math.abs(rounded) >= 1e15 || Math.abs(rounded) < 1e-6)) return String(rounded).replace('e+', 'e');
  return rounded.toLocaleString('en', { maximumFractionDigits: 15 });
}

/** Where the number of "name = 2" is in a line of text: { from, to, text }, or null. */
export function numberAt(line, name) {
  const match = new RegExp(String.raw`(?:^|[^\p{L}\p{N}_])${name}\s*=\s*(${WRITTEN})(?=\s*(?:[,;]\s|$))`, 'u').exec(line);
  return match && { from: match.index + match[0].length - match[1].length, to: match.index + match[0].length, text: match[1] };
}

const NUMBERS = new RegExp(String.raw`(^|[\n,;][^\S\n]*)((?![yY]\s*=)${NAME}[^\S\n]*=[^\S\n]*)${WRITTEN}(?=[^\S\n]*(?:[,;]\s|\n|$))`, 'gu');
/** The source of a graph without the numbers of its own names: a slider changes only those. */
export const withoutNumbers = (source) => source.replace(NUMBERS, '$1$2?');

/** What to do with a line of text to give `name` another number: { from, to, insert }, or null. */
export function changeNumber(line, name, value) {
  const now = numberAt(line, name);
  return now && { from: now.from, to: now.to, insert: numberFor(value, now.text) };
}

/** A number as it goes into the text, with the same comma or point as the one it replaces. */
export function numberFor(value, before = '') {
  const text = String(Number(value.toPrecision(10)));
  return /^\D*\d+,\d+$/.test(before) && !/,\d{3}$/.test(before) ? text.replace('.', ',') : text;
}
