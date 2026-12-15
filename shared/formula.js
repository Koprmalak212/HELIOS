// Formulas for graphs, such as "2x sin(x) + 1". A formula is read into small functions that call each other: nothing
// typed in a note is ever run as code.

const CONSTANTS = { pi: Math.PI, 'π': Math.PI, tau: 2 * Math.PI, e: Math.E };
const FUNCTIONS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10,
  log2: Math.log2, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign, min: Math.min, max: Math.max,
};
const NAMES = [...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS), 'x'].sort((a, b) => b.length - a.length);
const MAX_DEPTH = 60;
export const MAX_FORMULA = 500;

/** What is wrong with a graph or a chart, in words that can be shown. */
export class SourceError extends Error {}
const fail = (message) => { throw new SourceError(message); };

function tokensOf(text) {
  const tokens = [];
  for (let at = 0; at < text.length;) {
    const rest = text.slice(at);
    const space = /^\s+/.exec(rest)?.[0];
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/i.exec(rest)?.[0];
    if (space) at += space.length;
    else if (number) {
      tokens.push({ type: 'number', value: Number(number), text: number });
      at += number.length;
    } else if (/^[\p{L}]/u.test(rest)) {
      // "xsin" and "pix" are two names each, so the longest name that fits goes first.
      const word = /^[\p{L}]+\d*/u.exec(rest)[0];
      const name = NAMES.find((one) => word.toLowerCase().startsWith(one));
      if (!name) fail(`“${word}” is not a function or a number HELIOS knows.`);
      tokens.push({ type: 'name', text: name });
      at += name.length;
    } else {
      const sign = { '×': '*', '·': '*', '÷': '/', '−': '-', '²': '^2', '³': '^3' }[rest[0]] ?? rest[0];
      if (sign.length > 1) tokens.push({ type: 'sign', text: '^' }, { type: 'number', value: Number(sign[1]), text: sign[1] });
      else if (rest.startsWith('**')) {
        tokens.push({ type: 'sign', text: '^' });
        at += 1;
      } else if ('+-*/^(),|'.includes(sign)) tokens.push({ type: 'sign', text: sign });
      else fail(`“${rest[0]}” cannot be in a formula.`);
      at += 1;
    }
  }
  return tokens;
}

/** A function of x for a formula. Throws a SourceError that says what is wrong. */
export function formula(text) {
  if (text.length > MAX_FORMULA) fail(`A formula can have ${MAX_FORMULA} characters at most.`);
  const tokens = tokensOf(text);
  if (!tokens.length) fail('There is no formula after the =.');
  let at = 0;
  let depth = 0;
  let bars = 0; // how many |…| are open, so that the next | closes one
  const is = (...signs) => tokens[at]?.type === 'sign' && signs.includes(tokens[at].text);
  const take = (sign) => {
    if (!is(sign)) fail(tokens[at] ? `There should be a “${sign}” before “${tokens[at].text}”.` : `A “${sign}” is missing at the end.`);
    at += 1;
  };
  const deeper = (read) => {
    if ((depth += 1) > MAX_DEPTH) fail('This formula has too many parts inside each other.');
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
      left = isPlus ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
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
        // "2x", "x sin(x)" and "2(x + 1)" are products.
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
    const base = value();
    if (!is('^')) return base;
    at += 1;
    const exponent = deeper(signed);
    return (x) => base(x) ** exponent(x);
  }
  function value() {
    const token = tokens[at];
    if (!token) fail('The formula stops too early.');
    at += 1;
    if (token.type === 'number') return () => token.value;
    if (token.text === 'x') return (x) => x;
    if (token.text in CONSTANTS) return () => CONSTANTS[token.text];
    if (token.type === 'name') {
      const run = FUNCTIONS[token.text];
      // "sin x" is sin(x), and "sin^2(x)" the square of it.
      let raised = null;
      if (is('^')) {
        at += 1;
        raised = deeper(value);
      }
      let inner;
      if (is('(')) {
        at += 1;
        inner = [deeper(sum)];
        while (is(',')) {
          at += 1;
          inner.push(deeper(sum));
        }
        take(')');
      } else inner = [deeper(power)];
      if (inner.length > 1 && !['min', 'max'].includes(token.text)) fail(`${token.text} takes one number.`);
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
    return fail(`There is something missing before “${token.text}”.`);
  }

  const whole = sum();
  if (at < tokens.length) fail(`“${tokens[at].text}” is not in its place.`);
  return whole;
}

/** A number that may be written as a formula, such as -2pi. */
export function constant(text) {
  if (/x/i.test(text.replace(/exp|max/gi, ''))) fail(`“${text.trim()}” should be a number.`);
  const value = formula(text)(0);
  if (!Number.isFinite(value)) fail(`“${text.trim()}” is not a number.`);
  return value;
}
