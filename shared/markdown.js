import MarkdownIt from 'markdown-it';
import { calloutHead, calloutName } from './callouts.js';
import { sumReader } from './sums.js';
import { beforeTag, cleanTag, frontmatter, MATH_HERE, nameKey, readWiki, TAG_HERE, WIKI_HERE } from './syntax.js';

// Markdown becomes a tree of plain objects, { tag, attrs, children }, with only the elements and
// attributes below. There is no HTML string at any point, so nothing in a note can turn into markup.

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
// Text that happens to be indented is not code here. Fenced code is.
md.disable('code');
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
// Addresses are checked below, where a refused one still shows its text.
md.validateLink = () => true;

md.inline.ruler.before('link', 'wiki', (state, silent) => {
  WIKI_HERE.lastIndex = state.pos;
  const match = WIKI_HERE.exec(state.src);
  if (!match) return false;
  const link = readWiki(match);
  if (!link.target && !link.heading) return false;
  if (!silent) state.push('wiki', '', 0).meta = link;
  state.pos += match[0].length;
  return true;
});
md.inline.ruler.before('wiki', 'tag', (state, silent) => {
  if (state.src[state.pos] !== '#' || !beforeTag(state.src[state.pos - 1]) || state.linkLevel) return false;
  TAG_HERE.lastIndex = state.pos;
  const match = TAG_HERE.exec(state.src);
  const tag = match && cleanTag(match[1]);
  if (!tag) return false;
  if (!silent) Object.assign(state.push('tag', '', 0), { content: match[0], meta: { tag } });
  state.pos += match[0].length;
  return true;
});

// Equations go before everything else, so that \\ and _ in them mean what they mean in LaTeX.
md.inline.ruler.before('escape', 'math', (state, silent) => {
  if (state.src[state.pos] !== '$') return false;
  MATH_HERE.lastIndex = state.pos;
  const match = MATH_HERE.exec(state.src);
  if (!match) return false;
  if (!silent) state.push('math', '', 0).meta = { tex: (match[1] ?? match[2]).trim(), isBlock: match[1] !== undefined };
  state.pos += match[0].length;
  return true;
});
// $$ at the start of a line, and $$ at the end of this line or of a later one. See MATH_BLOCK in syntax.js.
md.block.ruler.before('fence', 'math_block', (state, startLine, endLine, silent) => {
  const lineAt = (line) => state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
  if (!lineAt(startLine).startsWith('$$')) return false;
  const lines = [];
  let line = startLine;
  for (let rest = lineAt(line).slice(2); ; rest = lineAt(line)) {
    const end = rest.indexOf('$$');
    lines.push(end < 0 ? rest : rest.slice(0, end));
    if (end >= 0 && rest.slice(end + 2).trim()) return false;
    if (end >= 0) break;
    line += 1;
    if (line >= endLine || (lineAt(line) && state.sCount[line] < state.blkIndent)) return false;
  }
  const tex = lines.join('\n').trim();
  if (!tex) return false;
  if (silent) return true;
  const token = state.push('math', '', 0);
  token.meta = { tex, isBlock: true };
  token.map = [startLine, line + 1];
  state.line = line + 1;
  return true;
}, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

/** Blocks of code that are drawn. Everything else between ``` stays code. */
const DRAWN = new Map([['mermaid', 'mermaid'], ['graph', 'graph'], ['plot', 'graph'], ['chart', 'chart']]);
/** A formula can also stand on a line of its own: "graph: y = sin(x), x from -10 to 10". */
const GRAPH_LINE = /^graph:\s*(?=(?:y|\p{L}[\p{L}\p{N}_]*\s*\(\s*x\s*\))\s*=)/iu;

/** A picture of the galaxy itself, as HELIOS names them. See src/pictures.js. */
const PICTURE = /^pictures\/([0-9a-f]{16}\.(?:png|jpg|gif|webp))$/;

const TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'em', 'strong', 's',
  'table', 'thead', 'tbody', 'tr', 'th', 'td']);

const textOf = (nodes) => nodes.map((node) => (typeof node === 'string' ? node : node.tag === 'math' ? node.attrs.tex : textOf(node.children ?? []))).join('');

function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** A link to another site, to a star, or only its text when the address is neither. */
function anchor(href, children) {
  if (/^(https?:\/\/|mailto:|tel:)/i.test(href)) return { tag: 'a', attrs: { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, children };
  const note = /^(?![a-z][a-z\d+.-]*:|\/\/)([^#]+\.md)(#.*)?$/i.exec(href);
  if (note) return { tag: 'star-link', attrs: { target: decode(note[1]), heading: decode(note[2] ?? '').slice(1) }, children };
  return { tag: 'span', children };
}

/**
 * The nodes of one run of text. ![[Star]] is a node of its own only where a block can stand: between the words of a
 * paragraph, but not in a heading, a table or **bold** text. There it is a link.
 */
function inline(tokens, { mayEmbed = false } = {}) {
  const root = [];
  const open = [{ children: root }];
  const add = (node) => open.at(-1).children.push(node);
  for (const token of tokens ?? []) {
    if (token.type === 'text' || token.type === 'text_special' || token.type === 'html_inline') add(token.content);
    else if (token.type === 'softbreak' || token.type === 'hardbreak') add({ tag: 'br' });
    else if (token.type === 'code_inline') add({ tag: 'code', children: [token.content] });
    else if (token.type === 'tag') add({ tag: 'tag-link', attrs: { tag: token.meta.tag }, children: [token.content] });
    else if (token.type === 'wiki') {
      const { target, heading, alias, isEmbed } = token.meta;
      add({ tag: isEmbed && mayEmbed && open.length === 1 ? 'embed' : 'star-link', attrs: { target, heading }, children: [alias || [target, heading].filter(Boolean).join(' › ')] });
    } else if (token.type === 'math') {
      add({ tag: 'math', attrs: token.meta });
    } else if (token.type === 'image' && PICTURE.test(token.attrGet('src'))) {
      add({ tag: 'picture', attrs: { name: PICTURE.exec(token.attrGet('src'))[1], alt: textOf(inline(token.children)) } });
    } else if (token.type === 'image') {
      // Loading a picture from another site would tell that site who reads the note.
      add(anchor(token.attrGet('src'), [`Picture: ${textOf(inline(token.children)) || token.attrGet('src')}`]));
    } else if (token.nesting === 1) open.push({ token, children: [] });
    else if (token.nesting === -1 && open.length > 1) {
      const { token: opener, children } = open.pop();
      if (opener.tag === 'a') add(anchor(opener.attrGet('href') ?? '', children));
      else if (TAGS.has(opener.tag)) add({ tag: opener.tag, children });
      else children.forEach(add);
    }
  }
  return root;
}

/** "- [ ] task" becomes an item with a box, which knows its line in the note. */
function asTask(item, line) {
  const paragraph = item.children[0];
  const first = paragraph?.tag === 'p' ? paragraph.children[0] : undefined;
  const mark = typeof first === 'string' && /^\[([ xX])\](?:\s+|$)/.exec(first);
  if (!mark) return;
  paragraph.children[0] = first.slice(mark[0].length);
  item.attrs = { class: 'task' };
  paragraph.children.unshift({ tag: 'task-box', attrs: { checked: mark[1] !== ' ', line } });
}

/**
 * A paragraph with the lines that calculate: what was typed, with its answer after it, or a graph in its place. `found`
 * is what paragraph() of sums.js gives.
 */
function withSums(children, found, line) {
  const rows = [[]];
  for (const node of children) {
    if (node.tag === 'br') rows.push([]);
    else rows.at(-1).push(node);
  }
  // With marks around several lines it is not clear what belongs to which line.
  if (rows.length !== found.length && found.includes(null)) return children;
  return found.flatMap((one, i) => {
    const before = i ? [{ tag: 'br' }] : [];
    if (!one) return [...before, ...rows[i]];
    if (one.source !== undefined) return found[i - 1] === one ? [] : [...before, { tag: 'graph', attrs: graphAttrs(one.source, one.given, one.line, one.line, one.end) }];
    return [...before, one.text, { tag: 'answer', attrs: { line: line + i, isExtra: one.isExtra }, children: one.answer === null ? [] : [one.answer] }];
  });
}
/** `line` and `end` are the first and the last line of the block, and `first` is the one where its source starts. */
const graphAttrs = (source, given, line, first, end) => ({ source, ...(given?.length && { given }), line, first, end });

/** The blocks that stand in a paragraph: it is the text before, the block, and the text after. */
const IN_TEXT = new Set(['embed', 'graph']);
function aroundBlocks({ children, ...paragraph }) {
  if (!children.some((node) => IN_TEXT.has(node.tag))) return [{ ...paragraph, children }];
  const parts = [[]];
  for (const node of children) {
    if (IN_TEXT.has(node.tag)) parts.push(node, []);
    else parts.at(-1).push(node);
  }
  return parts.flatMap((part) => {
    if (!Array.isArray(part)) return [part];
    const isSpace = (node) => node?.tag === 'br' || (typeof node === 'string' && !node.trim());
    while (isSpace(part[0])) part.shift();
    while (isSpace(part.at(-1))) part.pop();
    return part.length ? [{ ...paragraph, children: part }] : [];
  });
}

/** "> [!note] Title" makes a quote a callout: { tag: 'callout', attrs: { kind, fold }, title, children }. */
function asCallout(quote) {
  const first = quote.children[0];
  const head = first?.tag === 'p' && typeof first.children[0] === 'string' && calloutHead(first.children[0]);
  if (!head) return quote;
  const words = [first.children[0].slice(head.length), ...first.children.slice(1)].filter((node) => node !== '');
  const end = words.findIndex((node) => node.tag === 'br');
  const title = end < 0 ? words : words.slice(0, end);
  const rest = end < 0 ? [] : words.slice(end + 1);
  return {
    tag: 'callout',
    attrs: { kind: head.kind, fold: head.fold },
    title: title.length ? title : [calloutName(head.kind)],
    children: [...(rest.length ? [{ ...first, children: rest }] : []), ...quote.children.slice(1)],
  };
}

/** How many stars deep a page shows other stars: the ones it names, and the ones those name. */
const EMBED_DEPTH = 2;

/**
 * Whether a star shows inside the ones around it. `chain` has a key for the page and for each star that is shown around
 * this place: its id, "#" and the key of the heading. 'around' when it would show itself, 'deep' when it is too far in.
 */
export function embedState(chain, key) {
  if (chain.includes(key)) return 'around';
  return chain.length > EMBED_DEPTH ? 'deep' : 'shown';
}

/** The part of a note that [[Star#Heading]] points at: up to the next heading of that level. Null when it is not there. */
export function sectionOf(nodes, heading) {
  const key = nameKey(heading.split('#').at(-1));
  // [[Star#^id]] is the paragraph or the item that ends with ^id.
  if (key.startsWith('^')) {
    const find = (list) => {
      for (const [i, node] of list.entries()) {
        if (typeof node === 'string') continue;
        const text = textOf([node]).trimEnd();
        if (text === key) return list[i - 1] ?? node;
        const inner = find(node.children ?? []);
        if (inner) return inner.isTight ? node : inner;
        if (text.endsWith(` ${key}`)) return node;
      }
      return null;
    };
    const found = find(nodes);
    return found && [found.tag === 'li' ? { tag: 'ul', children: [found] } : found];
  }
  const from = nodes.findIndex((node) => node.attrs?.['data-heading'] === key);
  if (from < 0) return null;
  const level = Number(nodes[from].tag[1]);
  const end = nodes.findIndex((node, i) => i > from && /^h\d$/.test(node.tag) && Number(node.tag[1]) <= level);
  return nodes.slice(from, end < 0 ? undefined : end);
}

/** The tree for a few words on one line, such as a task. */
export const renderWords = (text) => inline(md.parseInline(text, {})[0]?.children);
/** Those words without their marks. */
export const plainWords = (text) => textOf(renderWords(text));

/** The tables of a note as text, with the heading above each: what "data: table" in a chart can mean. */
function tablesIn(nodes, found = [], above = { heading: null }) {
  for (const node of nodes) {
    if (typeof node === 'string') continue;
    if (/^h\d$/.test(node.tag)) above.heading = textOf(node.children);
    else if (node.tag === 'table') {
      found.push({ heading: above.heading, rows: node.children.flatMap((part) => part.children).map((row) => row.children.map((cell) => textOf(cell.children).trim())) });
    } else tablesIn(node.children ?? [], found, above);
  }
  return found;
}
/** Hands the tables to the charts that ask for one. */
function giveTables(root) {
  const charts = [];
  const look = (nodes) => {
    for (const node of nodes) {
      if (node.tag === 'chart' && /^\s*data\s*:\s*table/im.test(node.attrs.source)) charts.push(node);
      else if (node.children) look(node.children);
    }
  };
  look(root);
  if (!charts.length) return;
  const tables = tablesIn(root);
  for (const chart of charts) chart.attrs.tables = tables;
}

/** The tree for a note. */
export function render(text) {
  const root = [];
  const open = [{ children: root }];
  const add = (node) => open.at(-1).children.push(node);
  const { length } = frontmatter(text);
  const firstLine = text.slice(0, length).split('\n').length - 1;
  const sums = sumReader();
  for (const token of md.parse(text.slice(length), {})) {
    const line = token.map ? firstLine + token.map[0] : null;
    const end = token.map ? firstLine + token.map[1] - 1 : null;
    if (token.type === 'inline') {
      const isParagraph = open.at(-1).token?.tag === 'p';
      if (isParagraph && GRAPH_LINE.test(token.content)) {
        const source = token.content.replace(GRAPH_LINE, '');
        add({ tag: 'graph', attrs: graphAttrs(source, sums.graph(source, line)?.given, line, line, end) });
      } else {
        const children = inline(token.children, { mayEmbed: isParagraph });
        const found = isParagraph && sums.paragraph(token.content, line);
        (found ? withSums(children, found, line) : children).forEach(add);
      }
    } else if (token.type === 'math') add({ tag: 'math', attrs: { ...token.meta, line, end } });
    else if (token.type === 'fence' && DRAWN.has(token.info.trim().split(/\s+/)[0].toLowerCase())) {
      const tag = DRAWN.get(token.info.trim().split(/\s+/)[0].toLowerCase());
      const source = token.content.replace(/\n$/, '');
      add({ tag, attrs: tag === 'graph' ? graphAttrs(source, sums.graph(source, line + 1)?.given, line, line + 1, end) : { source, line, end } });
    } else if (token.type === 'fence') add({ tag: 'pre', children: [{ tag: 'code', children: [token.content.replace(/\n$/, '')] }] });
    else if (token.type === 'hr') add({ tag: 'hr' });
    else if (token.nesting === 1) open.push({ token, children: [] });
    else if (token.nesting === -1 && open.length > 1) {
      const { token: opener, children } = open.pop();
      if (!TAGS.has(opener.tag)) { children.forEach(add); continue; }
      // The paragraph of a tight list item is hidden: only its content counts.
      const node = { tag: opener.tag, children };
      if (/^h\d$/.test(opener.tag)) node.attrs = { 'data-heading': nameKey(textOf(children)) };
      const align = /text-align:(right|center)/.exec(opener.attrGet('style') ?? '');
      if (align) node.attrs = { class: align[1] };
      if (opener.tag === 'ol' && Number(opener.attrGet('start')) > 1) node.attrs = { start: Number(opener.attrGet('start')) };
      if (opener.hidden) node.isTight = true;
      if (opener.tag === 'li') asTask(node, firstLine + opener.map[0]);
      if (opener.tag === 'p') aroundBlocks(node).forEach(add);
      else if (opener.tag === 'blockquote') add(asCallout(node));
      else add(node);
    }
  }
  giveTables(root);
  return root;
}
