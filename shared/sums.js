// Finds what a note calculates: lines such as "3 * 4 =", "a = 2" and "y = a x^2" between its other text. A line that is
// not completely a formula, with only names that have a meaning, is text and stays as it is.
import { answerText, behind, calculator, readMeaning } from './calc.js';
import { compile, MAX_FORMULA, SourceError } from './formula.js';
import { partsOf, RANGE, readGraph } from './graph.js';

const GRAPH = /^(?:graph:\s*)?(?:y|\p{L}[\p{L}\p{N}_]*\s*\(\s*x\s*\))\s*=/iu;
const TITLE = /^title\s*:/i;
/** Words before a sum, as in "Rent and bills: 800 + 120 =". */
const LABEL = /^[^=:*_`~[\]<>$#\\]{1,80}:\s+/;
const TASK = /^\[[ xX]\]\s+/;
const ONLY_NUMBERS = /^[\d\s.,]*$/;
/** A graph of lines under each other ends here. A block of its own can be longer. */
const MOST_LINES = 20;

/** What `read` gives, or null when it finds that something is no formula. */
function attempt(read) {
  try {
    return read();
  } catch (error) {
    if (error instanceof SourceError) return null;
    throw error;
  }
}

/** Reads a note from top to bottom. What one line gives a name is known to the lines after it. */
export function sumReader() {
  const names = calculator();

  /** A graph, and what it uses from the lines above it. Null when it cannot be drawn. */
  function graph(source, first) {
    return attempt(() => {
      const read = readGraph(source, { first, above: names });
      // A letter without a number is a guess of this graph alone.
      if (read.sliders.every((slider) => slider.line !== null)) names.take(read.names);
      return { functions: read.functions, given: behind(read.uses) };
    });
  }
  /** A line is a graph by itself only when all of it is about functions of x. */
  function graphLine(source, first) {
    const isClear = partsOf(source).every(({ text }) => text.includes('=') || RANGE.test(text) || TITLE.test(text));
    const read = isClear && graph(source, first);
    return read && read.functions.every(({ name, hasX }) => hasX || !/^y\s*=/i.test(name)) ? read : null;
  }

  function meanings(text, line) {
    const found = partsOf(text).map((part) => readMeaning(part.text));
    if (!found.length || found.includes(null)) return null;
    const next = names.copy();
    const learned = attempt(() => found.map((one) => next.learn(one, { line })));
    if (learned) names.take(next);
    return learned;
  }

  /** "3 * 4 =" and "total = 3 * 4": { text, answer, isExtra }. The answer of "a = 2" is null: it is there already. */
  function sum(typed, line) {
    const whole = typed.trim();
    const text = whole.replace(TASK, '');
    if (text.endsWith('=')) {
      const body = text.slice(0, -1).replace(LABEL, '').trim();
      if (ONLY_NUMBERS.test(body)) return null;
      const named = readMeaning(body) && meanings(body, line);
      if (named?.length === 1 && !named[0].params) return { text: whole, answer: answerText(named[0].value), isExtra: false };
      const value = attempt(() => compile(body, { names: names.names }).at());
      return value === null ? null : { text: whole, answer: answerText(value), isExtra: false };
    }
    const learned = meanings(text, line);
    if (!learned) return null;
    const [one] = learned;
    return { text: whole, answer: learned.length > 1 || one.params || one.isNumber ? null : answerText(one.value), isExtra: true };
  }

  return {
    graph,
    /**
     * The lines of a paragraph that starts at `line`: for each null when it is text, what sum() gives, or
     * { source, given, line, end } for a graph. Lines with functions right under each other make one graph. Null when all
     * of it is text.
     */
    paragraph(content, line) {
      if (!content.includes('=')) return null;
      const found = [];
      for (const [i, text] of content.split('\n').entries()) {
        const at = line + i;
        const last = found.at(-1);
        const isGraph = GRAPH.test(text.trim());
        const joined = last?.source !== undefined && (isGraph || RANGE.test(text.trim()) || TITLE.test(text)) && text.length <= MAX_FORMULA && at - last.line < MOST_LINES
          && graphLine(`${last.source}\n${text.replace(/^\s*graph:\s*/i, '')}`, last.line);
        if (joined) {
          Object.assign(last, { source: `${last.source}\n${text.replace(/^\s*graph:\s*/i, '')}`, given: joined.given, end: at });
          found.push(last);
        } else if (!text.includes('=') || text.length > MAX_FORMULA) found.push(null);
        else {
          const source = text.trim().replace(/^graph:\s*/i, '');
          const read = isGraph && graphLine(source, at);
          found.push(read ? { source, given: read.given, line: at, end: at } : sum(text, at));
        }
      }
      return found.some(Boolean) ? found : null;
    },
  };
}
