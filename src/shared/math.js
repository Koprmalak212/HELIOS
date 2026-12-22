// Equations in LaTeX, as KaTeX reads them, with chemistry and units: \ce{H2O} and \pu{9.8 m/s^2}.
// Loaded only when a note has an equation: by the app, and by the server for a read-only page.
import katex from 'katex';
import 'katex/contrib/mhchem';
import { tr } from './i18n.js';

export const MAX_TEX = 5000;

/** Nothing in an equation may become a link, a picture or a style, and none may go on for ever or fill the page. */
const settings = (isBlock, output) => ({ displayMode: isBlock, output, throwOnError: true, trust: false, strict: 'ignore', maxSize: 20, maxExpand: 500 });

/** Why an equation cannot be shown, in words, or null when it can. */
export function mathProblem(error) {
  const raw = (error.rawMessage ?? error.message).replace(/^KaTeX parse error: /, '').replace(/\.$/, '');
  const missing = /^Expected '(.+)', got 'EOF'$/.exec(raw) ?? /^Unexpected end of input in a macro argument, expected '(.+)'$/.exec(raw);
  const what = missing ? tr`A “${missing[1]}” is missing at the end` : raw.replace(/'([^']+)'/g, '“$1”');
  const at = Number.isInteger(error.position) && !missing ? tr`, at character ${error.position + 1}` : '';
  return `${what}${at}.`;
}

/** KaTeX's own tree for an equation: 'mathml', or 'htmlAndMathml' for its own letters with MathML beside them. */
export function mathTree(tex, isBlock, output) {
  if (tex.length > MAX_TEX) throw new Error(tr`An equation can have ${MAX_TEX.toLocaleString('en')} characters at most`);
  return katex.__renderToDomTree(tex, settings(isBlock, output));
}
