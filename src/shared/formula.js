import { tr } from './i18n.js';
// Formulas for graphs and sums, such as "2x sin(x) + 1". A formula is read into small functions that call each other:
// nothing typed in a note is ever run as code.

const CONSTANTS = { pi: Math.PI, 'π': Math.PI, tau: 2 * Math.PI, e: Math.E };
/** sin(pi) is 0, and not the 1e-16 that a computer makes of it. */
const exact = (run) => (x) => {
  const value = run(x);
  return Math.abs(value) < 1e-15 ? 0 : value;
};
const FUNCTIONS = {
  sin: exact(Math.sin), cos: exact(Math.cos), tan: exact(Math.tan), asin: Math.asin, acos: Math.acos, atan: Math.atan, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10,
  log2: Math.log2, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign, min: Math.min, max: Math.max,
};
const NAMES = [...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS)].sort((a, b) => b.length - a.length);
/** Whether HELIOS gave this name a meaning already. */
export const isTaken = (name) => Object.hasOwn(FUNCTIONS, name) || Object.hasOwn(CONSTANTS, name);
const MANY = new Set(['min', 'max']);
const MAX_DEPTH = 60;
/** Functions of a note can use each other, so a few short lines could ask for billions of steps. */
const MAX_STEPS = 2000;
export const MAX_FORMULA = 500;

/** What is wrong with a graph or a chart, in words that can be shown. */
export class SourceError extends Error {
  constructor(message) {
    // Every line of a note with = in it is tried as a formula, and looking up where an error came from takes long.
    const { stackTraceLimit } = Error;
    Error.stackTraceLimit = 0;
    super(message);
    Error.stackTraceLimit = stackTraceLimit;
  }
}
const fail = (message) => { throw new SourceError(message); };

/** Numbers as people write them: 1.5 and 1,5 and 1,234.5. In max(1,2) a comma is between two numbers. */
const NUMBER = /^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/i;
const THOUSANDS = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?(?![\d,])/;
const DECIMAL_COMMA = /^\d+,\d+(?![\d,.])/;
function numberIn(text, isList) {
  const written = (!isList && (THOUSANDS.exec(text) ?? DECIMAL_COMMA.exec(text)) || NUMBER.exec(text))?.[0];
  return written && { text: written, value: Number(THOUSANDS.test(written) ? written.replaceAll(',', '') : written.replace(',', '.')) };
}

const SIGNS = { '×': '*', '·': '*', '÷': '/', '−': '-', '–': '-', '²': '^2', '³': '^3' };

/**
 * The parts of a formula. `names` are the names that the note gave a meaning, `params` the ones that stand for what goes
 * into the function, and guess(letter) may give a letter without a meaning one.
 */
function tokensOf(text, { names, params, guess }) {
  const tokens = [];
  const lists = []; // for each open (, whether it has the numbers for a function of more than one
  for (let at = 0; at < text.length;) {
    const rest = text.slice(at);
    const last = tokens.at(-1);
    const space = /^\s+/.exec(rest)?.[0];
    const number = numberIn(rest, lists.includes(true));
    if (space) at += space.length;
    else if (number) {
      tokens.push({ type: 'number', ...number });
      at += number.text.length;
    } else if (/^\p{L}/u.test(rest)) {
      const whole = /^\p{L}[\p{L}\p{N}_]*/u.exec(rest)[0];
      if (whole === 'of' && last?.text === '%') tokens.push({ type: 'sign', text: '*' });
      else if (params.includes(whole) || names.has(whole)) tokens.push({ type: params.includes(whole) ? 'param' : 'own', text: whole });
      else tokens.push(...wordsIn(whole, { names, params, guess }));
      at += whole.length;
    } else {
      const sign = SIGNS[rest[0]] ?? rest[0];
      if (sign.length > 1) tokens.push({ type: 'sign', text: '^' }, { type: 'number', value: Number(sign[1]), text: sign[1] });
      else if (rest.startsWith('**')) {
        tokens.push({ type: 'sign', text: '^' });
        at += 1;
      } else if (sign === '√') tokens.push({ type: 'name', text: 'sqrt' });
      else if ('+-*/^(),|!%°'.includes(sign)) tokens.push({ type: 'sign', text: sign });
      else fail(tr`“${rest[0]}” cannot be in a formula.`);
      if (sign === '(') lists.push(last?.type === 'name' ? MANY.has(last.text) : last?.type === 'own' && names.get(last.text).params?.length > 1);
      if (sign === ')') lists.pop();
      at += 1;
    }
  }
  return tokens;
}

/** "xsin", "pix" and "2ab" have more than one name in a word. The longest name that fits goes first. */
function wordsIn(word, { names, params, guess }) {
  const tokens = [];
  const unknown = () => fail(tr`“${word}” is not a function or a number HELIOS knows. A line above it can give it a value: ${word} = 2`);
  let hasGuess = false;
  for (let rest = word; rest;) {
    const digits = /^\d+/.exec(rest)?.[0];
    const name = NAMES.find((one) => rest.toLowerCase().startsWith(one));
    const isAfterFunction = tokens.at(-1)?.type === 'name' && Object.hasOwn(FUNCTIONS, tokens.at(-1).text);
    const param = params.find((one) => one === rest[0] || (one === 'x' && rest[0] === 'X'));
    let token;
    if (digits) token = { type: 'number', value: Number(digits), text: digits };
    else if (name && (name.length > 1 || !names.has(rest[0]))) token = { type: 'name', text: name };
    else if (param) token = { type: 'param', text: param };
    // "cost" without a meaning is a word, and not the cosine of t.
    else if (isAfterFunction) unknown();
    else if (names.has(rest[0])) token = { type: 'own', text: rest[0] };
    else if (guess && !hasGuess && /^\p{L}/u.test(rest) && rest[0] !== 'y' && word.length <= 6) {
      hasGuess = true;
      guess(rest[0]);
      token = { type: 'own', text: rest[0] };
    } else unknown();
    tokens.push(token);
    rest = rest.slice(digits?.length ?? (token.type === 'name' ? token.text.length : 1));
  }
  return tokens;
}

/** 5! is 1 · 2 · 3 · 4 · 5. */
function factorial(n) {
  if (!Number.isInteger(n) || n < 0) return NaN;
  let result = 1;
  for (let i = 2; i <= n && result < Infinity; i += 1) result *= i;
  return result;
}

/**
 * Reads a formula. Options: `params`, the names of what goes into it; `names`, a Map of what the note gave a meaning:
 * { value } for a number, or { params, run, steps } for a function; and guess(letter), which may add a letter to `names`.
 * Returns { at(numbers), uses, steps }: at() gives the value for a list of numbers, `uses` has the names and params that
 * are in it, and `steps` is how much work it is. Throws a SourceError that says what is wrong.
 */
export function compile(text, { params = [], names = new Map(), guess = null } = {}) {
  if (text.length > MAX_FORMULA) fail(tr`A formula can have ${MAX_FORMULA} characters at most.`);
  const uses = new Set();
  const tokens = tokensOf(text, { names, params, guess });
  if (!tokens.length) fail(tr`There is no formula after the =.`);
  let steps = 0;
  const addSteps = (more) => { if ((steps += more) > MAX_STEPS) fail(tr`This formula is too much work.`); };
  addSteps(tokens.length);
  let at = 0;
  let depth = 0;
  let bars = 0; // how many |…| are open, so that the next | closes one
  const is = (...signs) => tokens[at]?.type === 'sign' && signs.includes(tokens[at].text);
  const take = (sign) => {
    if (!is(sign)) fail(tokens[at] ? tr`There should be a “${sign}” before “${tokens[at].text}”.` : tr`A “${sign}” is missing at the end.`);
    at += 1;
  };
  const deeper = (read) => {
    if ((depth += 1) > MAX_DEPTH) fail(tr`This formula has too many parts inside each other.`);
    const result = read();
    depth -= 1;
    return result;
  };

  function sum() {
    let left = product();
    while (is('+', '-')) {
      const [a, isPlus] = [left, tokens[at].text === '+'];
      at += 1;
      const b = product();
      // 120 + 21% is 21% more, as on every calculator.
      if (b.isPercent && !a.isPercent) left = isPlus ? (x) => a(x) * (1 + b(x)) : (x) => a(x) * (1 - b(x));
      else left = isPlus ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
    }
    return left;
  }
  const startsValue = () => tokens[at] && (tokens[at].type !== 'sign' || is('(') || (is('|') && !bars));
  function product() {
    let left = signed();
    for (;;) {
      const a = left;
      if (is('*', '/')) {
        const isTimes = tokens[at].text === '*';
        at += 1;
        const b = signed();
        left = isTimes ? (x) => a(x) * b(x) : (x) => a(x) / b(x);
      } else if (startsValue()) {
        // "2x", "x sin(x)" and "2(x + 1)" are products. "10 20" is not: a sign was forgotten.
        if (tokens[at].type === 'number' && tokens[at - 1].type === 'number') fail(tr`There should be a sign between “${tokens[at - 1].text}” and “${tokens[at].text}”.`);
        const b = power();
        left = (x) => a(x) * b(x);
      } else return left;
    }
  }
  function signed() {
    if (!is('+', '-')) return power();
    const isMinus = tokens[at].text === '-';
    at += 1;
    const value = deeper(signed);
    return isMinus ? (x) => -value(x) : value;
  }
  function power() {
    const base = after(value());
    if (!is('^')) return base;
    at += 1;
    const exponent = deeper(signed);
    return (x) => base(x) ** exponent(x);
  }
  /** What can stand after a number: 5!, 21% and 30°. */
  function after(inner) {
    let result = inner;
    while (is('!', '%', '°')) {
      const before = result;
      const sign = tokens[at].text;
      at += 1;
      if (sign === '!') result = (x) => factorial(before(x));
      else if (sign === '°') result = (x) => (before(x) * Math.PI) / 180;
      else result = Object.assign((x) => before(x) / 100, { isPercent: true });
    }
    return result;
  }
  /** The numbers between ( and ). */
  function list() {
    at += 1;
    const inner = [deeper(sum)];
    while (is(',')) {
      at += 1;
      inner.push(deeper(sum));
    }
    take(')');
    return inner;
  }
  function own(name) {
    const { value: number, params: wanted, run } = names.get(name);
    uses.add(name);
    if (!wanted) return () => number;
    if (!is('(')) fail(tr`${name} is a function, so it needs a number: ${name}(${wanted.join(', ')}).`);
    const inner = list();
    if (inner.length !== wanted.length) fail(tr`${name} takes ${wanted.length === 1 ? tr`one number` : tr`${wanted.length} numbers`}.`);
    addSteps(names.get(name).steps);
    return (x) => run(inner.map((one) => one(x)));
  }
  function value() {
    const token = tokens[at];
    if (!token) fail(tr`The formula stops too early.`);
    at += 1;
    if (token.type === 'number') return () => token.value;
    if (token.type === 'param') {
      const place = params.indexOf(token.text);
      uses.add(token.text);
      return (x) => x[place];
    }
    if (token.type === 'own') return own(token.text);
    if (token.type === 'name' && Object.hasOwn(CONSTANTS, token.text)) return () => CONSTANTS[token.text];
    if (token.type === 'name') {
      const run = FUNCTIONS[token.text];
      // "sin x" is sin(x), and "sin^2(x)" the square of it.
      let raised = null;
      if (is('^')) {
        at += 1;
        raised = deeper(value);
      }
      let inner;
      if (is('(')) inner = list();
      else inner = [deeper(power)];
      if (inner.length > 1 && !MANY.has(token.text)) fail(tr`${token.text} takes one number.`);
      const result = (x) => run(...inner.map((one) => one(x)));
      return raised ? (x) => result(x) ** raised(x) : result;
    }
    if (token.text === '(') {
      const inner = deeper(sum);
      take(')');
      return inner;
    }
    if (token.text === '|') {
      bars += 1;
      const inner = deeper(sum);
      bars -= 1;
      take('|');
      return (x) => Math.abs(inner(x));
    }
    return fail(tr`There is something missing before “${token.text}”.`);
  }

  const whole = sum();
  if (at < tokens.length) fail(tr`“${tokens[at].text}” is not in its place.`);
  return { uses, steps, at: (numbers = []) => whole(numbers) };
}

/** A function of x for a formula. */
export function formula(text, options) {
  const { at } = compile(text, { ...options, params: ['x'] });
  return (x) => at([x]);
}

/** A number that may be written as a formula, such as -2pi. */
export function constant(text, options) {
  const value = compile(text, options).at();
  if (!Number.isFinite(value)) fail(tr`“${text.trim()}” is not a number.`);
  return value;
}
