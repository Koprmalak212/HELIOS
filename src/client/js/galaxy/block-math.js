import 'katex/dist/katex.min.css';
import { mathProblem, mathTree } from '../../../shared/math.js';
import { h } from '../dom.js';
import { copyButton, problem } from './blocks.js';
import { tr } from '../../../shared/i18n.js';

// The letters of KaTeX. The content policy of HELIOS takes fonts from Google Fonts only, and that stays so: these are
// read as files and handed to the browser, which needs no address. vite.config.js takes them out of KaTeX's own styles.
const FONTS = import.meta.glob('../../../../node_modules/katex/dist/fonts/*.woff2', { query: '?url&no-inline', import: 'default', eager: true });
async function addFonts() {
  await Promise.all(Object.entries(FONTS).map(async ([path, address]) => {
    const [, family, style] = /(KaTeX_\w+)-(\w+)\.woff2$/.exec(path);
    const response = await fetch(address);
    if (!response.ok) return;
    const font = new FontFace(family, await response.arrayBuffer(), { weight: /Bold/.test(style) ? '700' : '400', style: /Italic/.test(style) ? 'italic' : 'normal' });
    document.fonts.add(await font.load());
  }));
}
addFonts().catch(() => {}); // Then the equations have the letters of the note.

/**
 * KaTeX puts the width of some drawings, such as the arrow of \vec, in a style attribute. The content policy refuses
 * those, and then the arrow is not there. A style that is set on the element itself is fine.
 */
function elementOf(tree) {
  const styles = [];
  const look = (node) => {
    if (node.attributes?.style) {
      const { style, ...others } = node.attributes;
      styles.push(style);
      node.attributes = { ...others, 'data-style': '' };
    }
    node.children?.forEach(look);
  };
  look(tree);
  const element = tree.toNode();
  element.querySelectorAll('[data-style]').forEach((one, i) => {
    one.removeAttribute('data-style');
    one.style.cssText = styles[i];
  });
  return element;
}

/** An equation as text that can be selected, with its MathML for screen readers and a button for its LaTeX. */
export function draw(node, { tex, isBlock }, { isInline }) {
  node.classList.toggle('wide', isBlock);
  let equation;
  try {
    equation = elementOf(mathTree(tex, isBlock, 'htmlAndMathml'));
  } catch (error) {
    const message = mathProblem(error);
    if (isInline) node.replaceChildren(h('code', { class: 'drawn-wrong', title: message }, tex), h('span', { class: 'drawn-why' }, ` ${message}`));
    else node.replaceChildren(problem('math', tex, message));
    return;
  }
  node.replaceChildren(isBlock ? h('span', { class: 'math-box', tabindex: 0, role: 'group', 'aria-label': tr`Equation` }, equation) : equation,
    copyButton(tr`Copy LaTeX`, tex, tr`LaTeX copied.`));
}
