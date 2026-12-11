import MarkdownIt from 'markdown-it';
import { beforeTag, cleanTag, frontmatter, nameKey, readWiki, TAG_HERE, WIKI_HERE } from './syntax.js';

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

/** A picture of the galaxy itself, as HELIOS names them. See src/pictures.js. */
const PICTURE = /^pictures\/([0-9a-f]{16}\.(?:png|jpg|gif|webp))$/;

const TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'em', 'strong', 's',
  'table', 'thead', 'tbody', 'tr', 'th', 'td']);

const textOf = (nodes) => nodes.map((node) => (typeof node === 'string' ? node : textOf(node.children ?? []))).join('');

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

function inline(tokens) {
  const root = [];
  const open = [{ children: root }];
  const add = (node) => open.at(-1).children.push(node);
  for (const token of tokens ?? []) {
    if (token.type === 'text' || token.type === 'text_special' || token.type === 'html_inline') add(token.content);
    else if (token.type === 'softbreak' || token.type === 'hardbreak') add({ tag: 'br' });
    else if (token.type === 'code_inline') add({ tag: 'code', children: [token.content] });
    else if (token.type === 'tag') add({ tag: 'tag-link', attrs: { tag: token.meta.tag }, children: [token.content] });
    else if (token.type === 'wiki') {
      const { target, heading, alias } = token.meta;
      add({ tag: 'star-link', attrs: { target, heading }, children: [alias || [target, heading].filter(Boolean).join(' › ')] });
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

/** The tree for a note. */
export function render(text) {
  const root = [];
  const open = [{ children: root }];
  const add = (node) => open.at(-1).children.push(node);
  const { length } = frontmatter(text);
  const firstLine = text.slice(0, length).split('\n').length - 1;
  for (const token of md.parse(text.slice(length), {})) {
    if (token.type === 'inline') open.at(-1).children.push(...inline(token.children));
    else if (token.type === 'fence') add({ tag: 'pre', children: [{ tag: 'code', children: [token.content.replace(/\n$/, '')] }] });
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
      add(node);
    }
  }
  return root;
}
