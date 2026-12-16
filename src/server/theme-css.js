// The css of a theme or a snippet, made fit for HELIOS. Themes are written for the windows of Obsidian. Of those only the
// names (--background-primary: …) count for all of HELIOS, and every other rule for the text of a note. So a theme gives
// colours and letters, and cannot break the buttons and pages around them.

const MAX_DEEP = 12;
// Comments, strings, and the marks that rules are made of.
const PIECE = /\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?|\\[\s\S]|[{};()]|[^/"'\\{};()]+|\//g;

/** The rules of a stylesheet: a list of text ("color: red") and { head, rules } for what has { }. Without comments. */
export function readCss(css) {
  const top = { head: '', rules: [] };
  const open = [top];
  let words = '';
  let round = 0; // inside ( ) a ; or { is part of an address
  const end = () => {
    if (words.trim()) open.at(-1).rules.push(words.trim());
    words = '';
    round = 0;
  };
  for (const [piece] of css.matchAll(PIECE)) {
    if (piece.startsWith('/*')) words += ' ';
    else if (piece === '(') { words += piece; round += 1; }
    else if (piece === ')') { words += piece; round = Math.max(0, round - 1); }
    else if (piece === ';' && !round) end();
    else if (piece === '{' && !round) {
      const block = { head: words.trim(), rules: [] };
      words = '';
      open.at(-1).rules.push(block);
      open.push(block);
    } else if (piece === '}' && !round) {
      end();
      if (open.length > 1) open.pop();
    } else words += piece;
  }
  end();
  return top.rules;
}

const AROUND = /^@(?:media|supports|container|layer|scope)\b/i; // has rules in it, as if they stood by themselves
const WHOLE = /^@(?:-webkit-)?keyframes\b/i;
// The policy of the page refuses every address outside HELIOS. Leaving them out here only keeps the console quiet.
const OUTSIDE = /url\((?!\s*["']?\s*(?:data:|#))/i;
const isName = (text) => /^--[\w-]+\s*:/.test(text);
const written = ({ head, rules }) => `${head}{${rules.map((rule) => (typeof rule === 'string' ? `${rule};` : written(rule))).join('')}}`;

/** Only the names that a stylesheet gives a value. */
export function namesOf(rules, deep = 0) {
  if (deep > MAX_DEEP) return [];
  return rules.flatMap((rule) => {
    if (typeof rule === 'string') return isName(rule) && !OUTSIDE.test(rule) ? [rule] : [];
    if (rule.head.startsWith('@') && !AROUND.test(rule.head)) return [];
    const inside = namesOf(rule.rules, deep + 1);
    return inside.length ? [{ head: rule.head, rules: inside }] : [];
  });
}

const ROOT = /(^|[\s,>+~(])(?:(?:html|body|:root)?\.theme-dark|html|body|:root)(?![\w-])/gi;
/**
 * The rules for the text of a note. They go in a block that is around the note, so what a rule says about the whole page
 * (body, .theme-dark) is about that block, here called `around`.
 */
export function rulesOf(rules, around, deep = 0) {
  if (deep > MAX_DEEP) return [];
  return rules.flatMap((rule) => {
    if (typeof rule === 'string') return rule.startsWith('@') || OUTSIDE.test(rule) || !rule.includes(':') ? [] : [rule];
    if (WHOLE.test(rule.head)) return around === '&' ? [] : [rule];
    if (rule.head.startsWith('@') && !AROUND.test(rule.head)) return [];
    const inside = rulesOf(rule.rules, around, deep + 1);
    const about = rule.head.replace(ROOT, `$1${around}`).replace(around === '&' ? /&(?:[\s>]+&)+/g : /:scope(?:[\s>]+:scope)+/g, around);
    return inside.length ? [{ head: rule.head.startsWith('@') ? rule.head : about, rules: inside }] : [];
  });
}

/** The names of Obsidian → those of HELIOS. What a theme does not name stays as it is. */
const BRIDGE = Object.entries({
  '--planet': ['--background-primary', '--color-base-00'],
  '--ground': ['--background-primary-alt', '--color-base-10'],
  '--space': ['--background-secondary', '--color-base-20'],
  '--card': ['--background-secondary-alt', '--color-base-25'],
  '--raised': ['--background-modifier-form-field', '--color-base-30'],
  '--hover': ['--background-modifier-hover'],
  '--line': ['--background-modifier-border'],
  '--ink': ['--text-normal', '--color-base-100'],
  '--ink-2': ['--text-muted', '--color-base-70'],
  '--ink-3': ['--text-faint', '--color-base-50'],
  '--gold': ['--interactive-accent', '--color-accent'],
  '--gold-light': ['--interactive-accent-hover', '--color-accent-1'],
  '--on-gold': ['--text-on-accent'],
  '--air': ['--tag-color'],
  '--danger': ['--text-error', '--color-red'],
  '--code': ['--code-normal'],
  '--font-note': ['--font-text-theme'],
  '--font-ui': ['--font-interface-theme'],
  '--font-code': ['--font-monospace-theme'],
}).map(([name, theirs]) => `${name}:${theirs.reduceRight((rest, one) => `var(${one},${rest})`, 'inherit')};`).join('');

const all = (rules) => rules.map((rule) => (typeof rule === 'string' ? '' : written(rule))).join('\n');

/** What HELIOS serves for a theme: its names for the whole page, and its other rules for notes, below those of HELIOS. */
export const themeCss = (css) => {
  const rules = readCss(css);
  return `body{${BRIDGE}}\n${all(namesOf(rules))}\n@layer theme{@scope (.work){\n${all(rulesOf(rules, ':scope'))}\n}}\n`;
};
/** A snippet is about notes only. The block around it makes its rules count more than those of HELIOS. */
export const snippetCss = (css) => {
  const rules = readCss(css);
  return `${all(rules.filter(({ head }) => head && WHOLE.test(head)))}\n.work.work{color:var(--ink);${BRIDGE}\n${all(rulesOf(rules, '&'))}\n}\n`;
};

/** Whether a file has any rule in it at all. */
export const isCss = (css) => readCss(css).some((rule) => typeof rule !== 'string' && rule.rules.length);
