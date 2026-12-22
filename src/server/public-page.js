import crypto from 'node:crypto';
import { CALLOUT_ICONS, toneOf } from '../shared/callouts.js';
import { readChart, seriesOf, tableFor, tableOf } from '../shared/chart.js';
import { drawChart } from '../shared/chart-draw.js';
import { SourceError } from '../shared/formula.js';
import { graphSvg, heightFor, pointsOf, readGraph } from '../shared/graph.js';
import { embedState, render, sectionOf } from '../shared/markdown.js';
import { AUDIO_KINDS, KIND_NAMES } from '../shared/picture-files.js';
import { el, numberText, SERIES, toHtml } from '../shared/plot.js';
import { language, tr } from '../shared/i18n.js';
import { nameKey } from '../shared/syntax.js';
import { mathHtml } from './math-html.js';

// The page somebody without an account sees through a read-only link. It is made on the server as plain HTML:
// no script, no live connection, nothing about the crew. Every piece of text is escaped. It is in the language of the
// browser that asks for it: see pageIn() in speech.js.

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VOID = new Set(['br', 'hr']);
const KEPT = new Set(['href', 'target', 'rel', 'class', 'start']);

const attributes = (attrs = {}) => Object.entries(attrs)
  .filter(([name, value]) => KEPT.has(name) && value !== undefined && value !== null && value !== false)
  .map(([name, value]) => ` ${name}="${escape(value)}"`).join('');

/** On one page at most. The stars after that are links, and the equations are LaTeX. */
const MOST_EMBEDS = 50;
const MOST_EQUATIONS = 1000;
const MOST_DRAWINGS = 60;

/* Graphs and charts. Without scripts they cannot be as wide as the page is, so each is there twice, and the styles show
   the one that fits. */

const WIDTHS = { wide: 640, narrow: 320 };
const bothWidths = (draw) => Object.entries(WIDTHS).map(([name, width]) => `<div class="${name}">${toHtml(draw(width))}</div>`).join('');
const tableHtml = ({ head, rows }) => `<details><summary>Numbers</summary><table><thead><tr>${head.map((cell) => `<th scope="col">${escape(cell)}</th>`).join('')}</tr></thead><tbody>${rows
  .map((row) => `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
const legendHtml = (items) => (items.length ? `<p class="legend">${items.map(({ name, mark }) => `<span>${toHtml(mark)} ${escape(name)}</span>`).join(' ')}</p>` : '');
const titleHtml = (title) => (title ? `<p class="drawn-title">${escape(title)}</p>` : '');

function graphHtml({ source, first, given }) {
  const graph = readGraph(source, { first, given });
  const view = { x: graph.x, y: heightFor(graph, graph.x) };
  const key = (i) => el('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': 'true' }, el('path', { d: 'M1 7h12', stroke: SERIES[i], 'stroke-width': 2, 'stroke-linecap': 'round' }));
  const numbers = graph.sliders.map(({ name, value }) => `${name} = ${numberText(value)}`).join(', ');
  return titleHtml(graph.title) + legendHtml(graph.functions.map(({ name }, i) => ({ name, mark: key(i) }))) + bothWidths((width) => graphSvg(graph, view, width, 320))
    + (numbers && `<p class="quiet">${escape(tr`With ${numbers}.`)}</p>`) + tableHtml({ head: ['x', ...graph.functions.map((one) => one.name)], rows: pointsOf(graph, view.x).map((row) => row.map(numberText)) });
}
function chartHtml(source, tables) {
  const chart = readChart(source);
  // What the galaxy has is for its crew.
  if (chart.from === 'stars') return `${titleHtml(chart.title)}<p class="quiet">${escape(tr`This chart counts the stars of the galaxy, so only its crew can see it.`)}</p>`;
  const data = seriesOf(chart, chart.rows ?? tableFor(chart, tables));
  return titleHtml(data.title) + legendHtml(drawChart(data, WIDTHS.wide).legend) + bothWidths((width) => drawChart(data, width).svg) + tableHtml(tableOf(data));
}
/** A block that is drawn from its source. A diagram stays its source: Mermaid needs a page with scripts. */
function drawnHtml(tag, attrs, budget) {
  const { source, tables } = attrs;
  // What the galaxy has is for its crew.
  if (tag === 'query') return `<p class="quiet">${escape(tr`This list is made from the stars of the galaxy, so only its crew can see it.`)}</p>`;
  budget.drawings -= 1;
  const code = `<pre><code>${escape(source)}</code></pre>`;
  if (tag === 'mermaid' || budget.drawings < 0) return code;
  try {
    return `<div class="drawn">${tag === 'graph' ? graphHtml(attrs) : chartHtml(source, tables)}</div>`;
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    return `<p class="quiet">${escape(tag === 'graph' ? tr`This graph cannot be shown. ${error.message}` : tr`This chart cannot be shown. ${error.message}`)}</p>${code}`;
  }
}

const calloutIcon = (tone) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CALLOUT_ICONS[tone].map((d) => `<path d="${d}"/>`).join('')}</svg>`;

/**
 * HTML for a note. `from` is the star it is in: its id; starHref(target, heading) with the address of a shared star, or
 * null; pictureSrc(name) with the address of one of its pictures; and embed(target), which gives a shared star as
 * { title, text, from }, or null. A star that is not shared is never shown: neither its text nor that it is there.
 */
function nodesHtml(nodes, from, { chain = [`${from.id}#`], budget = { embeds: MOST_EMBEDS, equations: MOST_EQUATIONS, drawings: MOST_DRAWINGS } } = {}) {
  const { starHref, pictureSrc } = from;
  const part = (nodes) => nodes.map(build).join('');

  function embed({ target, heading }, inner) {
    const found = from.embed?.(target);
    const link = `<p>${starLink(target, inner)}</p>`;
    if (!found) return link;
    const key = `${found.from.id}#${nameKey(heading)}`;
    if (budget.embeds < 1 || embedState(chain, key) !== 'shown') return link;
    budget.embeds -= 1;
    const nodes = heading ? sectionOf(render(found.text), heading) : render(found.text);
    const name = [found.title, heading.replace(/^\^.*/, '')].filter(Boolean).join(' › ');
    return `<section class="embed"><p class="embed-title">${starLink(target, escape(name))}</p>${nodes ? nodesHtml(nodes, found.from, { chain: [...chain, key], budget }) : ''}</section>`;
  }

  function callout({ attrs: { kind, fold }, title, children }) {
    const tone = toneOf(kind);
    const head = `${calloutIcon(tone)}<span>${part(title)}</span>`;
    if (!fold) return `<div class="callout ${tone}"><p class="callout-title">${head}</p>${part(children)}</div>`;
    return `<details class="callout ${tone}"${fold === 'open' ? ' open' : ''}><summary class="callout-title">${head}</summary>${part(children)}</details>`;
  }

  /** The archive of a board is what somebody put away, so it is not on a shared page. */
  const board = ({ children }) => `<div class="kanban">${children.filter(({ attrs }) => !attrs.isArchive).map((lane) => `<section>${part(lane.children)}</section>`).join('')}</div>`;

  function math({ tex, isBlock, line }) {
    budget.equations -= 1;
    const equation = budget.equations < 0 ? `<code>${escape(tex)}</code>` : mathHtml(tex, isBlock, escape);
    if (line === undefined) return `<span class="math">${equation}</span>`;
    return `<div class="math">${equation}<details><summary>LaTeX</summary><pre><code>${escape(tex)}</code></pre></details></div>`;
  }

  const starLink = (target, inner) => {
    const href = starHref(target);
    return href ? `<a href="${escape(href)}">${inner}</a>` : `<span class="star-link">${inner}</span>`;
  };

  function build(node) {
    if (typeof node === 'string') return escape(node);
    const { tag, attrs = {}, isTight } = node;
    if (tag === 'callout') return callout(node);
    if (tag === 'math') return math(attrs);
    if (tag === 'board') return board(node);
    if (tag === 'drawing') return `<p class="quiet">${escape(tr`A drawing made in Excalidraw. These are the words in it.`)}</p><ul>${(node.children ?? []).map((words) => `<li>${escape(words)}</li>`).join('')}</ul>`;
    if (attrs.source !== undefined) return drawnHtml(tag, attrs, budget);
    const inner = part(node.children ?? []);
    if (isTight) return inner;
    if (tag === 'answer') return inner && ` <span class="answer${attrs.isExtra ? ' extra' : ''}">${attrs.isExtra ? '= ' : ''}${inner}</span>`;
    if (tag === 'task-box') return `<input type="checkbox" disabled aria-label="${escape(tr`Done`)}"${attrs.checked ? ' checked' : ''}>`;
    if (tag === 'due') return `<time datetime="${attrs.due}">(${new Date(`${attrs.due}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })})</time>`;
    if (tag === 'field') return `<span class="field">${attrs.isHidden ? '' : `<span class="quiet">${escape(attrs.key)}:</span> `}${inner}</span>`;
    if (tag === 'repeat') return `<span class="quiet">(${inner})</span>`;
    if (tag === 'tag-link') return `<span class="tag">${inner}</span>`;
    if (tag === 'star-link') return starLink(attrs.target, inner);
    if (tag === 'embed') return embed(attrs, inner);
    if (tag === 'picture') return `<img src="${escape(pictureSrc(attrs.name))}" alt="${escape(attrs.alt ?? '')}" loading="lazy">`;
    if (tag === 'attachment') {
      const src = escape(pictureSrc(attrs.name));
      const link = `<a href="${src}?download=1" download="${escape(attrs.label)}">${escape(attrs.label)}</a> <span class="quiet">${KIND_NAMES[attrs.kind]}</span>`;
      return AUDIO_KINDS.includes(attrs.kind) ? `<span class="file">${link}<audio controls preload="metadata" src="${src}"></audio></span>`
        : `<span class="file">${attrs.kind === 'pdf' ? `<a href="${src}" target="_blank" rel="noopener">${escape(attrs.label)}</a> <span class="quiet">PDF</span>` : link}</span>`;
    }
    if (tag === 'file-link') return `<a href="${escape(pictureSrc(attrs.name))}"${attrs.kind === 'pdf' || AUDIO_KINDS.includes(attrs.kind) ? ' target="_blank" rel="noopener"' : ' download'}>${inner}</a>`;
    if (tag === 'table') return `<div class="table-box"><table>${inner}</table></div>`;
    if (VOID.has(tag)) return `<${tag}>`;
    return `<${tag}${attributes(attrs)}>${inner}</${tag}>`;
  }
  return part(nodes);
}

/** HTML for the text of a note. See nodesHtml(). */
export const noteHtml = (text, from) => nodesHtml(render(text), from);

const STYLE = `
:root { color-scheme: dark; --ink: #e8ecf8; --ink-2: #aab3cc; --line: #26304d; --gold: #f5c04a; }
* { box-sizing: border-box; }
body { margin: 0; background: #070b18; color: var(--ink); font: 1.0625rem/1.65 Georgia, "Times New Roman", serif; }
main { max-width: 44rem; margin: 0 auto; padding: 3rem 1.25rem 4rem; }
header { margin-bottom: 2rem; padding-bottom: 1rem; border-bottom: 1px solid var(--line); font-family: system-ui, sans-serif; }
header p { margin: 0 0 0.25rem; color: var(--ink-2); font-size: 0.875rem; }
h1, h2, h3, h4, h5, h6 { font-family: system-ui, sans-serif; line-height: 1.25; }
header h1 { margin: 0; font-size: 2rem; }
a { color: var(--gold); }
img { max-width: 100%; height: auto; border-radius: 6px; }
.file { display: block; margin: 0.75rem 0; padding: 0.6rem 0.9rem; border: 1px solid var(--line); border-radius: 8px; font-family: system-ui, sans-serif; font-size: 0.9375rem; }
.file audio { display: block; width: 100%; margin-top: 0.5rem; }
pre, code { font: 0.9em/1.5 ui-monospace, Consolas, monospace; }
pre { overflow: auto; padding: 0.75rem 1rem; border-radius: 6px; background: #0e1428; }
blockquote { margin-left: 0; padding-left: 1rem; border-left: 3px solid var(--line); color: var(--ink-2); }
.table-box { overflow-x: auto; }
table { border-collapse: collapse; }
.embed { margin: 1.25rem 0; padding: 0.25rem 1.25rem 0.5rem; border: 1px solid var(--line); border-radius: 8px; }
.embed .embed { padding-inline: 0; border-width: 1px 0; border-radius: 0; }
.embed-title { font: 600 0.9375rem/1.4 system-ui, sans-serif; }
.callout { --tone: #8fb4ff; margin: 1.25rem 0; padding: 0.75rem 1.25rem; border-radius: 8px; background: #0e1428; }
.callout.tip { --tone: #7fdcb0; }
.callout.warning { --tone: #ffa273; }
.callout.danger { --tone: #ff9a9a; }
.callout.quote { --tone: var(--ink-2); }
.callout > :last-child { margin-bottom: 0; }
.callout-title { display: flex; align-items: flex-start; gap: 0.6rem; margin: 0 0 0.5rem; color: var(--tone); font: 600 1rem/1.4 system-ui, sans-serif; }
.callout-title svg { flex: none; margin-top: 0.05rem; }
summary { cursor: pointer; }
summary.callout-title::after { content: '+'; margin-left: auto; }
[open] > summary.callout-title::after { content: '–'; }
math { font-size: 1.1em; }
div.math { margin: 1.25rem 0; overflow-x: auto; }
div.math details { margin-top: 0.5rem; color: var(--ink-2); font: 0.8125rem system-ui, sans-serif; }
menclose[notation*="box"] { padding: 0.2em 0.3em; border: 1px solid; }
menclose[notation*="strike"] { background: linear-gradient(to top left, transparent calc(50% - 0.6px), currentColor calc(50% - 0.6px), currentColor calc(50% + 0.6px), transparent calc(50% + 0.6px)); }
.drawn { margin: 1.25rem 0; }
.drawn-title { margin: 0; font: 600 1rem/1.4 system-ui, sans-serif; }
.legend { display: flex; flex-wrap: wrap; gap: 0 1.1rem; margin: 0.25rem 0 0.5rem; color: var(--ink-2); font: 0.8125rem/1.5 system-ui, sans-serif; }
.legend svg { vertical-align: -0.15rem; }
.drawn > div > svg { display: block; max-width: 100%; height: auto; font-family: system-ui, sans-serif; }
.drawn > .narrow { display: none; }
@media (max-width: 40rem) { .drawn > .wide { display: none; } .drawn > .narrow { display: block; } }
.drawn details { margin-top: 0.5rem; color: var(--ink-2); font: 0.8125rem/1.5 system-ui, sans-serif; }
.drawn details table { margin-top: 0.5rem; }
.drawn > .quiet { margin: 0.5rem 0 0; font-size: 0.9375rem; }
.answer { color: var(--gold); font-weight: 600; }
.answer.extra { color: var(--ink-2); font-weight: 400; }
.quiet { color: var(--ink-2); font-style: italic; }
th, td { padding: 0.35rem 0.75rem; border: 1px solid var(--line); text-align: left; }
.tag { color: #8fb4ff; }
.task { list-style: none; }
.kanban { display: flex; gap: 1.5rem; overflow-x: auto; }
.kanban section { flex: 1 0 14rem; }
.kanban h2 { font-size: 1.125rem; }
.kanban ul { padding-left: 0; list-style: none; }
.kanban li { margin: 0.5rem 0; }
ul.stars, ul.stars ul { padding-left: 1.25rem; }
ul.stars > li { margin: 0.25rem 0; }
.sector-name { color: var(--ink-2); font-family: system-ui, sans-serif; }
footer { margin-top: 3rem; padding-top: 1rem; border-top: 1px solid var(--line); color: var(--ink-2); font: 0.8125rem system-ui, sans-serif; }
`;
const STYLE_HASH = crypto.createHash('sha256').update(STYLE).digest('base64');

/** The headers of every answer under /p: never indexed, never framed, no address of it sent elsewhere. */
export const PUBLIC_HEADERS = {
  'Content-Security-Policy': `default-src 'none'; img-src 'self'; media-src 'self'; style-src 'sha256-${STYLE_HASH}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'private, no-store',
};

/** A whole page. `body` is HTML that was made here. */
export function page({ title, eyebrow, body }) {
  return `<!DOCTYPE html>
<html lang="${language()}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<title>${escape(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header>${eyebrow ? `<p>${escape(eyebrow)}</p>` : ''}<h1>${escape(title)}</h1></header>
${body}
<footer>${escape(tr`A read-only page, shared from HELIOS.`)}</footer>
</main>
</body>
</html>
`;
}

export { escape };
