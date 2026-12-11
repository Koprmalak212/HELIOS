import crypto from 'node:crypto';
import { render } from '../shared/markdown.js';

// The page somebody without an account sees through a read-only link. It is made on the server as plain HTML:
// no script, no live connection, nothing about the crew. Every piece of text is escaped.

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VOID = new Set(['br', 'hr']);
const KEPT = new Set(['href', 'target', 'rel', 'class', 'start']);

const attributes = (attrs = {}) => Object.entries(attrs)
  .filter(([name, value]) => KEPT.has(name) && value !== undefined && value !== null && value !== false)
  .map(([name, value]) => ` ${name}="${escape(value)}"`).join('');

/**
 * HTML for a note. starHref(target) gives the address of a shared star, or null; pictureSrc(name) the address
 * of one of its pictures.
 */
export function noteHtml(text, { starHref, pictureSrc }) {
  const build = (node) => {
    if (typeof node === 'string') return escape(node);
    const { tag, attrs = {}, isTight } = node;
    const inner = (node.children ?? []).map(build).join('');
    if (isTight) return inner;
    if (tag === 'task-box') return `<input type="checkbox" disabled aria-label="Done"${attrs.checked ? ' checked' : ''}>`;
    if (tag === 'tag-link') return `<span class="tag">${inner}</span>`;
    if (tag === 'star-link') {
      const href = starHref(attrs.target);
      return href ? `<a href="${escape(href)}">${inner}</a>` : `<span class="star-link">${inner}</span>`;
    }
    if (tag === 'picture') return `<img src="${escape(pictureSrc(attrs.name))}" alt="${escape(attrs.alt ?? '')}" loading="lazy">`;
    if (tag === 'table') return `<div class="table-box"><table>${inner}</table></div>`;
    if (VOID.has(tag)) return `<${tag}>`;
    return `<${tag}${attributes(attrs)}>${inner}</${tag}>`;
  };
  return render(text).map(build).join('');
}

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
pre, code { font: 0.9em/1.5 ui-monospace, Consolas, monospace; }
pre { overflow: auto; padding: 0.75rem 1rem; border-radius: 6px; background: #0e1428; }
blockquote { margin-left: 0; padding-left: 1rem; border-left: 3px solid var(--line); color: var(--ink-2); }
.table-box { overflow-x: auto; }
table { border-collapse: collapse; }
th, td { padding: 0.35rem 0.75rem; border: 1px solid var(--line); text-align: left; }
.tag { color: #8fb4ff; }
.task { list-style: none; }
ul.stars, ul.stars ul { padding-left: 1.25rem; }
ul.stars > li { margin: 0.25rem 0; }
.sector-name { color: var(--ink-2); font-family: system-ui, sans-serif; }
footer { margin-top: 3rem; padding-top: 1rem; border-top: 1px solid var(--line); color: var(--ink-2); font: 0.8125rem system-ui, sans-serif; }
`;
const STYLE_HASH = crypto.createHash('sha256').update(STYLE).digest('base64');

/** The headers of every answer under /p: never indexed, never framed, no address of it sent elsewhere. */
export const PUBLIC_HEADERS = {
  'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'sha256-${STYLE_HASH}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'private, no-store',
};

/** A whole page. `body` is HTML that was made here. */
export function page({ title, eyebrow, body }) {
  return `<!DOCTYPE html>
<html lang="en">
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
<footer>A read-only page, shared from HELIOS.</footer>
</main>
</body>
</html>
`;
}

export { escape };
