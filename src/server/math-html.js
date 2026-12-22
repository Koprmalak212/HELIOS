// Equations on a read-only page. That page has no scripts and no fonts of its own, so they are MathML, which browsers
// draw themselves. KaTeX makes the tree; it is written here, with only the elements and attributes below.
import { mathProblem, mathTree } from '../shared/math.js';
import { tr } from '../shared/i18n.js';

const ELEMENTS = new Set(['math', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'mfrac', 'msqrt', 'mroot', 'msub', 'msup', 'msubsup',
  'munder', 'mover', 'munderover', 'mmultiscripts', 'mprescripts', 'none', 'mtable', 'mtr', 'mtd', 'mlabeledtr', 'mstyle', 'mpadded', 'mphantom', 'menclose', 'semantics']);
const PLAIN = /^[\w .,%+#-]{0,80}$/;
const ATTRIBUTES = new Set(['display', 'stretchy', 'fence', 'separator', 'accent', 'accentunder', 'movablelimits', 'largeop', 'symmetric', 'lspace', 'rspace',
  'minsize', 'maxsize', 'linethickness', 'width', 'height', 'depth', 'voffset', 'mathcolor', 'mathbackground', 'mathsize', 'scriptlevel', 'displaystyle',
  'notation', 'columnalign', 'rowalign', 'columnspacing', 'rowspacing', 'columnlines', 'rowlines', 'frame', 'side', 'form']);

/* Letters in bold, script and so on. Browsers only do this from the letter itself, not from mathvariant. */

// Where A, a, the Greek capital, the Greek small letter and 0 are in each alphabet, and the letters that Unicode had before.
const STYLES = {
  bold: { A: 0x1d400, a: 0x1d41a, Α: 0x1d6a8, α: 0x1d6c2, 0: 0x1d7ce },
  italic: { A: 0x1d434, a: 0x1d44e, Α: 0x1d6e2, α: 0x1d6fc, had: { h: 'ℎ' } },
  'bold-italic': { A: 0x1d468, a: 0x1d482, Α: 0x1d71c, α: 0x1d736 },
  script: { A: 0x1d49c, a: 0x1d4b6, had: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' } },
  'bold-script': { A: 0x1d4d0, a: 0x1d4ea },
  fraktur: { A: 0x1d504, a: 0x1d51e, had: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' } },
  'bold-fraktur': { A: 0x1d56c, a: 0x1d586 },
  'double-struck': { A: 0x1d538, a: 0x1d552, 0: 0x1d7d8, had: { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' } },
  'sans-serif': { A: 0x1d5a0, a: 0x1d5ba, 0: 0x1d7e2 },
  'bold-sans-serif': { A: 0x1d5d4, a: 0x1d5ee, 0: 0x1d7ec },
  'sans-serif-italic': { A: 0x1d608, a: 0x1d622 },
  monospace: { A: 0x1d670, a: 0x1d68a, 0: 0x1d7f6 },
};
const SPANS = [['A', 26], ['a', 26], ['Α', 25], ['α', 25], ['0', 10]];

/** The same letters in another alphabet: letters('R', 'double-struck') is ℝ. What it does not have stays as it was. */
export function letters(text, variant) {
  const style = STYLES[variant];
  if (!style) return text;
  return [...text].map((letter) => {
    if (style.had?.[letter]) return style.had[letter];
    for (const [first, count] of SPANS) {
      const at = letter.codePointAt(0) - first.codePointAt(0);
      if (style[first] && at >= 0 && at < count) return String.fromCodePoint(style[first] + at);
    }
    return letter;
  }).join('');
}

/** MathML for an equation, or the source with what is wrong in it. `escape` makes text safe to stand in HTML. */
export function mathHtml(tex, isBlock, escape) {
  const build = (node, variant) => {
    if (node.text !== undefined && !node.type) return escape(letters(node.text, variant));
    // \quad, \, and the space around some signs.
    if (!node.type && typeof node.width === 'number') return `<mspace width="${Math.round(node.width * 1000) / 1000}em"></mspace>`;
    const own = node.attributes?.mathvariant ?? variant;
    const inner = () => (node.children ?? []).map((child) => build(child, own)).join('');
    // The source in LaTeX, which some programs copy along.
    if (node.type === 'annotation') return `<annotation encoding="application/x-tex">${escape(tex)}</annotation>`;
    if (!ELEMENTS.has(node.type)) return inner();
    const attributes = Object.entries(node.attributes ?? {})
      .filter(([name, value]) => ATTRIBUTES.has(name) && PLAIN.test(String(value)))
      .map(([name, value]) => ` ${name}="${escape(String(value))}"`).join('');
    // One upright letter. For every other alphabet the letter itself is another one.
    const upright = node.type === 'mi' && own === 'normal' ? ' mathvariant="normal"' : '';
    return `<${node.type}${attributes}${upright}>${inner()}</${node.type}>`;
  };
  try {
    return build(mathTree(tex, isBlock, 'mathml'));
  } catch (error) {
    return `<code>${escape(tex)}</code> <em>${escape(tr`This equation cannot be shown: ${mathProblem(error)}`)}</em>`;
  }
}
