// The web clipper. A bookmark takes the selected text of a page, or its article, and opens /clip in HELIOS with it. The
// page is signed in as yourself, so there is no token in the bookmark, and nothing is kept before you press the button.
// What was clipped is after the # of the address: browsers do not send that part to any server.

/** Characters of HTML that go along at most. Browsers do not take an address of any length. */
const MOST_HTML = 200_000;

/** What the bookmark does on the page you are on. It runs there, so it uses nothing of HELIOS but its address. */
export const bookmarklet = (origin) => `javascript:${encodeURIComponent(`(()=>{const d=document,s=getSelection(),b=d.createElement('div');
if(s&&!s.isCollapsed)for(let i=0;i<s.rangeCount;i++)b.append(s.getRangeAt(i).cloneContents());
else b.append((d.querySelector('article')||d.querySelector('main,[role=main]')||d.body).cloneNode(true));
b.querySelectorAll('script,style,noscript,template,svg,canvas,iframe,button,input,select,textarea,nav,footer,aside,[hidden],[aria-hidden=true]').forEach(e=>e.remove());
b.querySelectorAll('*').forEach(e=>e.getAttributeNames().forEach(n=>{if(!(/^(href|src|alt)$/.test(n)||(n=='class'&&/^(CODE|PRE)$/.test(e.tagName)))||e.getAttribute(n).length>2000)e.removeAttribute(n)}));
const h=b.innerHTML,u='${origin}/clip#'+new URLSearchParams({url:location.href,title:d.title,html:h.slice(0,${MOST_HTML}),...(h.length>${MOST_HTML}&&{cut:1})});
if(!open(u,'_blank','width=640,height=820'))location.href=u})()`.replaceAll('\n', ''))}`;

/** Only addresses of pages. */
export function pageAddress(value, base) {
  try {
    const url = new URL(String(value ?? '').trim(), base);
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** What came along in the address: from the bookmark after the #, or from the share menu of a phone after the ?. */
export function readClip({ hash = '', search = '' }) {
  const given = new URLSearchParams(hash.length > 1 ? hash.slice(1) : search);
  let text = given.get('text') ?? '';
  let url = pageAddress(given.get('url'));
  if (!url) {
    // Android puts the address at the end of the text.
    const last = /(?:^|\s)(https?:\/\/\S+)\s*$/.exec(text);
    url = last && pageAddress(last[1]);
    if (url) text = text.slice(0, last.index).trim();
  }
  return { url, title: (given.get('title') ?? '').replace(/\s+/g, ' ').trim(), text, html: given.get('html') ?? '', isCut: given.has('cut') };
}

/* HTML to markdown. `node` is a part of a document that is only read: its scripts do not run and nothing in it loads. */

const BLOCKS = new Set('ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY CENTER DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL'.split(' '));
const SKIPPED = new Set('SCRIPT STYLE NOSCRIPT TEMPLATE HEAD TITLE IFRAME OBJECT SVG CANVAS BUTTON INPUT SELECT TEXTAREA'.split(' '));
const TEXT = 3;
const ELEMENT = 1;
const nameOf = (node) => node.nodeName.toUpperCase();
const isBlock = (node) => node.nodeType === ELEMENT && BLOCKS.has(nameOf(node));
const hasBlock = (node) => [...node.childNodes].some((child) => isBlock(child) || (child.nodeType === ELEMENT && hasBlock(child)));

/** Text of a page is text here too: nothing in it becomes a tag, a link to a star, an equation or bold by accident. */
const plain = (text) => text.replace(/[\\*`]/g, '\\$&').replace(/\$(?=\S)/g, '\\$').replace(/\[(?=\[)|(?<=\])\(/g, '\\$&')
  .replace(/(?<![\p{L}\p{N}])_(?=\S)|(?<=\S)_(?![\p{L}\p{N}])/gu, '\\_').replace(/(?<![\p{L}\p{N}&/])#(?=[\p{L}\p{N}])/gu, '\\#');
/** The start of a line that would make it something else than a paragraph. */
const lineStart = (text) => text.replace(/^(#{1,6}|[-+]|>|=+|-{2,})(?=\s|$|>)/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s)/, '$1\\$2');
const address = (url) => url.replace(/[()<>\s]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
const fileName = (url) => decodeURIComponent(new URL(url).pathname.split('/').at(-1).replace(/%(?![\da-f]{2})/gi, '%25')) || 'picture';

/** Puts marks around words, with the spaces at the ends outside of them: "** bold**" is not bold. */
function marked(mark, text) {
  const [, before, words, after] = /^(\s*)([^]*?)(\s*)$/.exec(text);
  return words ? `${before}${mark}${words}${mark}${after}` : text;
}

function inline(node, base) {
  if (node.nodeType === TEXT) return plain(node.nodeValue.replace(/\s+/g, ' '));
  if (node.nodeType !== ELEMENT || SKIPPED.has(nameOf(node))) return '';
  const inside = () => [...node.childNodes].map((child) => inline(child, base)).join(isBlock(node) ? ' ' : '');
  switch (nameOf(node)) {
    case 'BR': return '\n';
    case 'B': case 'STRONG': return marked('**', inside());
    case 'I': case 'EM': case 'CITE': return marked('*', inside());
    case 'S': case 'DEL': case 'STRIKE': return marked('~~', inside());
    case 'CODE': case 'KBD': case 'SAMP': case 'TT': {
      const code = node.textContent.replace(/\s+/g, ' ').trim();
      const ticks = '`'.repeat(Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length)) + 1);
      const space = code.includes('`') ? ' ' : '';
      return code && `${ticks}${space}${code}${space}${ticks}`;
    }
    case 'IMG': {
      const src = node.getAttribute('src') ? pageAddress(node.getAttribute('src'), base) : null;
      if (!src) return '';
      return `![${plain((node.getAttribute('alt') || fileName(src)).replace(/\s+/g, ' ').replace(/[[\]]/g, ''))}](${address(src)})`;
    }
    case 'A': {
      const words = inside().replace(/\s+/g, ' ');
      const url = node.getAttribute('href') && !node.getAttribute('href').startsWith('#') ? pageAddress(node.getAttribute('href'), base) : null;
      // A picture that links to itself in large, or an icon without words.
      if (!url || !words.trim() || words.includes('](')) return words;
      const [, before, label, after] = /^(\s*)([^]*?)(\s*)$/.exec(words);
      return `${before}[${label.replace(/[[\]]/g, '\\$&').replace(/\\\\(?=[[\]])/g, '\\')}](${address(url)})${after}`;
    }
    default: return inside();
  }
}

const tidy = (text) => text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();
const indented = (text, by) => text.split('\n').map((line, i) => (i && line ? ' '.repeat(by) + line : line)).join('\n');

function listOf(node, base) {
  const isNumbered = nameOf(node) === 'OL';
  let number = Number(node.getAttribute('start')) || 1;
  return [...node.childNodes].filter((child) => child.nodeType === ELEMENT && !SKIPPED.has(nameOf(child))).map((item) => {
    const parts = blocksOf(item, base);
    if (!parts.length) return null;
    const mark = isNumbered ? `${number}. ` : '- ';
    number += 1;
    // A list in an item goes right under its words; other parts keep an empty line.
    const text = parts.reduce((all, part) => `${all}${/^(?:- |\d+\. )/.test(part) ? '\n' : '\n\n'}${part}`);
    return mark + indented(text, mark.length);
  }).filter(Boolean).join('\n');
}

function rowsOf(node) {
  return [...node.childNodes].filter((child) => child.nodeType === ELEMENT)
    .flatMap((child) => (nameOf(child) === 'TR' ? [[...child.childNodes].filter((cell) => ['TD', 'TH'].includes(cell.nodeName.toUpperCase()))] : ['THEAD', 'TBODY', 'TFOOT'].includes(nameOf(child)) ? rowsOf(child) : []))
    .filter((row) => row.length);
}
function tableOf(node, base) {
  const rows = rowsOf(node);
  const width = Math.max(0, ...rows.map((row) => row.length));
  // A table that only puts things in their place, as old pages do.
  const isLayout = width < 2 || rows.some((row) => row.some((cell) => cell.textContent.length > 600 || [...cell.childNodes].some((child) => nameOf(child) === 'TABLE')));
  if (isLayout) return rows.flat().flatMap((cell) => blocksOf(cell, base));
  const line = (cells) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const [head, ...body] = rows.map((row) => row.map((cell) => tidy(inline(cell, base)).replace(/\n/g, ' ').replace(/\|/g, '\\|')));
  return [[line(head), line(Array(width).fill('---')), ...body.map(line)].join('\n')];
}

/** The blocks of a part of a page, each as markdown. */
function blocksOf(node, base) {
  const found = [];
  let run = '';
  const flush = () => {
    const text = tidy(run);
    run = '';
    if (text) found.push(text.split('\n').map(lineStart).join('  \n'));
  };
  for (const child of node.childNodes) {
    if (child.nodeType === ELEMENT && SKIPPED.has(nameOf(child))) continue;
    // A link or a span around whole blocks, as cards have.
    const isInline = !isBlock(child) && !(child.nodeType === ELEMENT && hasBlock(child));
    if (isInline) {
      run += inline(child, base);
      continue;
    }
    flush();
    const name = nameOf(child);
    if (/^H[1-6]$/.test(name)) {
      const words = tidy(inline(child, base)).replace(/\n/g, ' ');
      if (words) found.push(`${'#'.repeat(Number(name[1]))} ${words}`);
    } else if (name === 'PRE') {
      const code = child.textContent.replace(/\r\n?/g, '\n').replace(/^\n|\s+$/g, '');
      const inner = [...child.childNodes].find((one) => one.nodeType === ELEMENT);
      const [, language = ''] = /(?:^|\s)lang(?:uage)?-([\w+#.-]+)/.exec(`${child.getAttribute('class') ?? ''} ${inner?.getAttribute('class') ?? ''}`) ?? [];
      const fence = '`'.repeat(Math.max(2, ...(code.match(/`+/g) ?? []).map((ticks) => ticks.length)) + 1);
      if (code) found.push(`${fence}${language}\n${code}\n${fence}`);
    } else if (name === 'BLOCKQUOTE') {
      const inside = blocksOf(child, base).join('\n\n');
      if (inside) found.push(inside.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n'));
    } else if (name === 'UL' || name === 'OL') {
      const list = listOf(child, base);
      if (list) found.push(list);
    } else if (name === 'TABLE') found.push(...tableOf(child, base));
    else if (name === 'HR') found.push('---');
    else found.push(...blocksOf(child, base));
  }
  flush();
  return found;
}

const same = (text) => text.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/** The title of a page without the name of its site, when the page shows that title itself: "The moon | Example News". */
export function titleOf(title, shown) {
  const own = (shown ?? '').replace(/\s+/g, ' ').trim();
  return same(own) && same(title).startsWith(same(own)) ? own : title;
}

/** A part of a web page as markdown. `base` is the address of that page, for the links in it. */
export function markdownOf(node, base, title = '') {
  const blocks = blocksOf(node, base);
  // The title is the title of the star already.
  const [first = ''] = blocks;
  if (/^# /.test(first) && same(first) && same(title).startsWith(same(first))) blocks.shift();
  return blocks.join('\n\n');
}

/** The text of the new star: where it came from and when, as properties, and then what was clipped. */
export function clippedText({ url, text, date }) {
  const properties = [url && `source: ${url}`, `clipped: ${date}`].filter(Boolean);
  return `---\n${properties.join('\n')}\n---\n\n${text.trim()}\n`;
}
