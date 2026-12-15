// What graphs and charts are drawn with: scales, ticks and SVG as a tree of plain objects, { tag, attrs, children }.
// The app makes elements of the tree and the server HTML for a read-only page, so both show the same picture.
import { GROUP_COLORS } from './colors.js';

/** The colours of series, always in this order. Neighbours can be told apart with every kind of colour vision. */
export const SERIES = GROUP_COLORS.slice(0, 8);
export const INK = '#eef0f8';
export const INK_2 = '#b0b8ce';
export const INK_3 = '#8a93ac';
export const GRID = '#1d2233';
export const AXIS = '#4a5370';
/** Behind a drawing. Marks that touch are kept apart by a gap in this colour. */
export const SURFACE = '#090c16';
export const FONT = 12;

export const el = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat().filter((one) => one !== null && one !== false && one !== undefined) });
/** Two decimals are finer than any screen, and keep the picture small. */
export const px = (value) => Math.round(value * 100) / 100;
/** About how wide a text is. There is no page to measure it on when the server draws. */
export const widthOf = (text, size = FONT) => [...String(text)].reduce((sum, one) => sum + (/[ilj.,:;'|! ]/.test(one) ? 0.3 : /[mwMW@%]/.test(one) ? 0.88 : /[A-Z\d]/.test(one) ? 0.64 : 0.55), 0) * size;
export const shorten = (text, most, size = FONT) => {
  if (widthOf(text, size) <= most) return text;
  const letters = [...text];
  while (letters.length > 1 && widthOf(`${letters.join('')}…`, size) > most) letters.pop();
  return `${letters.join('').trimEnd()}…`;
};
export const label = (text, x, y, attrs = {}) => el('text', { x: px(x), y: px(y), fill: INK_2, 'font-size': FONT, ...attrs }, text);

const STEPS = [1, 2, 2.5, 5, 10];
/** Round numbers from `from` to `to`, about `count` of them. */
export function ticksFor(from, to, count) {
  const rough = (to - from) / Math.max(1, count);
  if (!(rough > 0) || !Number.isFinite(rough)) return { step: 1, ticks: [from] };
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * STEPS.find((one) => one * power >= rough * 0.999);
  const ticks = [];
  for (let i = Math.ceil(from / step - 1e-9); i * step <= to + step * 1e-9 && ticks.length < 100; i += 1) ticks.push(i * step || 0);
  return { step, ticks };
}

/**
 * A number as it stands at a tick: as many decimals as the step needs, and short when it is very large or small.
 * `largest` is the largest number on the axis, so that all of them are written the same way.
 */
export function tickText(value, step, largest = Math.abs(value)) {
  const size = Math.max(largest, step);
  if (size !== 0 && (size >= 1e15 || step < 1e-6)) return value.toExponential(2).replace('e+', 'e');
  if (size >= 10_000) return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
  const decimals = Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9), step / 10 ** Math.floor(Math.log10(step) + 1e-9) === 2.5 ? 1 - Math.floor(Math.log10(step) + 1e-9) : 0));
  return value.toLocaleString('en', { minimumFractionDigits: 0, maximumFractionDigits: decimals });
}
export const numberText = (value) => (value === null ? '' : Math.abs(value) >= 1e15 || (value !== 0 && Math.abs(value) < 1e-4) ? value.toExponential(3) : value.toLocaleString('en', { maximumFractionDigits: 4 }));

/** The picture itself, `width` by `height`. `name` is what a screen reader says. */
export const svg = (width, height, name, ...children) => el('svg', { viewBox: `0 0 ${px(width)} ${px(height)}`, width: px(width), height: px(height), role: 'img', 'aria-label': name }, ...children);

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** The tree as HTML. Every name in it comes from this code, and every value and text is escaped. */
export const toHtml = (node) => (typeof node === 'object'
  ? `<${node.tag}${Object.entries(node.attrs).filter(([, value]) => value !== undefined && value !== null).map(([name, value]) => ` ${name}="${escape(value)}"`).join('')}>${node.children.map(toHtml).join('')}</${node.tag}>`
  : escape(node));
