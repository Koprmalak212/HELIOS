// Every node in the app is built here. Text always becomes a text node and there is no
// way to pass in HTML, so nothing a user typed can turn into markup.

const SVG = 'http://www.w3.org/2000/svg';
const PROPERTIES = new Set(['value', 'checked', 'disabled', 'selected', 'hidden']);

function build(node, props, children) {
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (PROPERTIES.has(name) && name in node) continue;
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
  // After the children, because a <select> can only take a value once its options exist.
  for (const name of PROPERTIES) {
    if (props && name in props && name in node && props[name] !== undefined) node[name] = props[name] ?? '';
  }
  return node;
}

export const h = (tag, props, ...children) => build(document.createElement(tag), props, children);
export const s = (tag, props, ...children) => build(document.createElementNS(SVG, tag), props, children);

/** Redraws an SVG at its real pixel width, so labels stay the same size on every screen. */
export function drawn(className, draw) {
  const box = h('div', { class: className });
  let width = 0;
  new ResizeObserver(([entry]) => {
    const next = Math.round(entry.contentRect.width);
    if (!next || next === width) return;
    width = next;
    box.replaceChildren(draw(width));
  }).observe(box);
  return box;
}
