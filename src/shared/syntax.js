import { tr } from './i18n.js';
// The grammar of [[links]], #tags and titles. The server and the browser both use this file, so
// what the page shows as a link is exactly what the server stored as one.

const WIKI = /(!?)\[\[([^[\]\n|#]*)(#[^[\]\n|]*)?(?:\|([^[\]\n]*))?\]\]/;
const MD_LINK = /\[([^[\]\n]*)\]\(([^()\s<>]+?\.md)(#[^()\s<>]*)?\)/;
const TAG = /#([\p{L}\p{N}\p{M}_/-]{1,60})/u;

/* Equations, as Obsidian and Pandoc write them: $x$ in a line and $$x$$ as a block. "$5 and $10" is no equation: there is
   no space just inside the marks, and no digit after the last one. An equation in a line stays on that line. */
const MATH = /(?<!\\)(?:\$\$(?!\$)((?:\\[^\n]|[^\\$\n])+)\$\$|\$(?![\s$])(?!(?<=[\p{L}\p{N}]\$)\d)((?:\\[^\n]|[^\\$\n])+)(?<!\s)\$(?!\d))/gu;
// The marks are looked for first and the start of the line after that, so a long line costs no more than its length.
const MATH_BLOCK = /\$\$(?<=^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*\$\$)(?:(?!\$\$)[\s\S])+\$\$(?=[ \t]*$)/gm;

/** For the markdown parser: these only match at lastIndex. */
export const MATH_HERE = new RegExp(MATH.source, 'yu');
export const WIKI_HERE = new RegExp(WIKI.source, 'y');
export const TAG_HERE = new RegExp(TAG.source, 'yu');
/** What may stand directly before a tag. "page#part" and "/#part" are no tags. */
export const beforeTag = (character) => character === undefined || /[\s([{"'“‘,;>*~]/.test(character);

/** The page of a tag, within its galaxy. A tag can contain slashes, as in #moon/ice. */
export const tagPath = (tag) => `/tags/${tag.split('/').map(encodeURIComponent).join('/')}`;

/** A tag needs something other than digits, so "#1" stays text. */
export function cleanTag(raw) {
  const tag = raw.normalize('NFC').toLowerCase().replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
  return /[^\p{N}/_-]/u.test(tag) ? tag : null;
}

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The parts of a [[link]] match. */
export function readWiki([raw, embed, target, heading, alias]) {
  return {
    raw,
    isEmbed: Boolean(embed),
    // In a table the | has to be written as \|, which leaves a backslash at the end.
    target: target.replace(/\\$/, '').trim(),
    heading: heading ? heading.slice(1).replace(/\\$/, '').trim() : '',
    alias: alias?.trim() ?? '',
  };
}

/* Places where nothing counts as a link or a tag. */

const FRONTMATTER = /^---[ \t]*\n([\s\S]*?)(?:\n|^)---[ \t]*(?:\n|$)/;

/** The block of properties that Obsidian keeps at the top of a file. */
export function frontmatter(text) {
  const match = FRONTMATTER.exec(text);
  return match ? { length: match[0].length, source: match[1] } : { length: 0, source: '' };
}

/* Properties */

export const MAX_PROPERTIES = 30;
export const MAX_PROPERTY_VALUE = 300;
// Matched on a line without its trailing spaces, so a long line of spaces costs no more than its length.
export const PROPERTY = /^([\p{L}\p{N}_][\p{L}\p{N}_ .-]{0,59}?)\s*:(?:\s+(.*))?$/u;
export const unquote = (value) => value.replace(/^"(.*)"$|^'(.*)'$/, (all, double, single) => double ?? single);
export const shorten = (value) => (value.length > MAX_PROPERTY_VALUE ? `${value.slice(0, MAX_PROPERTY_VALUE - 1)}…` : value);

/**
 * The properties in the block at the top of a note, as Obsidian writes them: "key: value", "key: [a, b]", or "key:"
 * with "- item" lines under it. Values are text or lists of text. Tags are not here: tagsOf() has them. A key that
 * comes again, also with other capitals, is left out.
 */
export function propertiesOf(text) {
  const found = {};
  const seen = new Set();
  let listKey = null; // the key whose "- item" lines may follow
  for (const line of frontmatter(text).source.split('\n').map((one) => one.trimEnd())) {
    const item = listKey && /^\s+-\s+(.*)$/.exec(line);
    if (item) {
      found[listKey] = [...(Array.isArray(found[listKey]) ? found[listKey] : []), shorten(unquote(item[1]))];
      continue;
    }
    listKey = null;
    const match = PROPERTY.exec(line);
    if (!match || seen.has(match[1].toLowerCase()) || seen.size >= MAX_PROPERTIES) continue;
    const [, key, raw = ''] = match;
    seen.add(key.toLowerCase());
    if (/^tags?$/i.test(key)) continue;
    if (/^\[.*\]$/.test(raw)) found[key] = raw.slice(1, -1).split(',').map((one) => shorten(unquote(one.trim()))).filter(Boolean);
    else if (raw) found[key] = shorten(unquote(raw));
    else {
      found[key] = '';
      listKey = key;
    }
  }
  return found;
}

/** The names after "cssclasses:" at the top of a note. */
export function cssClassesOf(text) {
  const found = Object.entries(propertiesOf(text)).filter(([key]) => /^cssclass(?:es)?$/i.test(key)).flatMap(([, value]) => [value].flat());
  return [...new Set(found.flatMap((value) => value.split(/[\s,]+/)).filter((name) => /^[\p{L}_-][\p{L}\p{N}_-]{0,59}$/u.test(name)))].slice(0, 10);
}

const blank = (text) => text.replace(/[^\n]/g, ' ');

/* Fields in the text, as the Dataview plugin writes them: "key:: value" on a line of its own or in an item of a list, and
   [key:: value] or (key:: value) between other words. The last one shows only its value. A value has an end, so that a
   long line costs no more than its length. */
const FIELD_KEY = '[\\p{L}\\p{N}_][\\p{L}\\p{N}_ .-]{0,59}?';
const SQUARE_FIELD = `\\[(${FIELD_KEY})\\s*::[ \\t]*((?:\\[\\[[^[\\]\\n]{0,200}\\]\\]|[^[\\]\\n]){0,400})\\]`;
const ROUND_FIELD = `\\((${FIELD_KEY})\\s*::[ \\t]*((?:\\([^()\\n]{0,200}\\)|[^()\\n]){0,400})\\)`;
/** For the markdown parser: these only match at lastIndex, with the key and the value. */
export const FIELD_HERE = new RegExp(SQUARE_FIELD, 'yu');
export const ROUND_FIELD_HERE = new RegExp(ROUND_FIELD, 'yu');
/** Before the :: of a field between ( ). */
export const ROUND_FIELD_START = new RegExp(`\\(${FIELD_KEY}\\s*$`, 'u');
/** A line that starts with a key. The value is what comes after it. */
export const FIELD_LINE = new RegExp(`^(${FIELD_KEY})\\s*::(?:[ \\t]+|$)`, 'u');
const ANY_FIELD = new RegExp(`${SQUARE_FIELD}|${ROUND_FIELD}`, 'gu');
const ITEM = /^[\s>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?/;

/**
 * The fields in a text, like propertiesOf(): key → value, with a list for a key that is there more than once. Those in a
 * task say something about the task, not about the note, so they do not count.
 */
export function fieldsOf(text) {
  const found = {};
  if (!text.includes('::')) return found;
  const keys = new Map(); // in lower case → as it was written first
  const add = (key, raw) => {
    const value = shorten(unquote(raw.trim()));
    const id = key.toLowerCase();
    if (!value || /^tags?$/.test(id)) return;
    if (!keys.has(id)) {
      if (keys.size >= MAX_PROPERTIES) return;
      keys.set(id, key);
    }
    const name = keys.get(id);
    found[name] = Object.hasOwn(found, name) ? [found[name], value].flat() : value;
  };
  const lines = text.split('\n');
  withoutCode(text).split('\n').forEach((line, i) => {
    if (!line.includes('::')) return;
    const [start] = ITEM.exec(line);
    const words = line.slice(start.length);
    if (/^\[.\]\s/.test(words)) return;
    // **Key**:: value is one too.
    const marks = /^(\*\*|__|\*|_)(?=\S)/.exec(words)?.[1] ?? '';
    const bare = marks ? words.slice(marks.length).replace(marks, '') : words;
    // What is blank here can be code in the text itself, and then the key is not the start of the line.
    const own = lines[i].startsWith(start) && FIELD_LINE.exec(bare);
    if (own) return add(own[1], lines[i].slice(start.length + 2 * marks.length + own[0].length));
    for (const match of line.matchAll(ANY_FIELD)) add(match[1] ?? match[3], match[2] ?? match[4]);
  });
  return found;
}

/** The text with its properties and blocks of code replaced by spaces, so all positions stay the same. */
export function withoutBlocks(text) {
  const { length } = frontmatter(text);
  let fence = null;
  return (blank(text.slice(0, length)) + text.slice(length)).split('\n').map((line) => {
    const mark = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      return blank(line);
    }
    if (!mark || (mark[1][0] === '`' && mark[2].includes('`'))) return line;
    [, fence] = mark;
    return blank(line);
  }).join('\n');
}

/** The same, also without code in a line, equations and addresses. */
const withoutCode = (text) => withoutBlocks(text)
  .replace(/(?<![`\\])(`+)(?!`)((?:(?!\n\s*\n)[\s\S])*?[^`])\1(?!`)/g, blank)
  .replace(MATH_BLOCK, blank)
  .replace(MATH, blank)
  .replace(/\bhttps?:\/\/[^\s<>[\]]+/g, blank);

/* Links */

/** Every link to a star in a text, in order, with its place. */
export function findLinks(text) {
  const visible = withoutCode(text);
  const found = [];
  for (const match of visible.matchAll(new RegExp(WIKI.source, 'g'))) {
    const link = readWiki(match);
    if (visible[match.index - 1] === '\\' || !link.target) continue;
    found.push({ ...link, from: match.index, to: match.index + match[0].length });
  }
  for (const match of visible.matchAll(new RegExp(MD_LINK.source, 'g'))) {
    if (visible[match.index - 1] === '\\' || /^[a-z][a-z\d+.-]*:|^\/\//i.test(match[2])) continue;
    found.push({
      raw: match[0], isMarkdown: true, target: decode(match[2]), heading: decode(match[3] ?? '').slice(1), alias: match[1],
      from: match.index, to: match.index + match[0].length,
    });
  }
  return found.sort((a, b) => a.from - b.from);
}

/* Mentions */

const escaped = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[ \\t\\u00a0]+');

/**
 * Where names are written as plain words: not in a link, code, an address or the properties, and not as a #tag.
 * Capitals may differ. Where names overlap, the longest counts. Each one: { from, to, text, name }.
 */
export function findMentions(text, names) {
  const usable = [...new Set(names.map((name) => String(name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ')))]
    .filter((name) => [...name].length > 1 && /[\p{L}\p{N}]/u.test(name))
    .sort((a, b) => b.length - a.length);
  if (!usable.length) return [];
  const visible = withoutCode(text)
    .replace(new RegExp(WIKI.source, 'g'), blank)
    .replace(/\[[^[\]\n]*\]\([^()\n]*\)/g, blank);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_#])(?:${usable.map((name) => `(${escaped(name)})`).join('|')})(?![\\p{L}\\p{N}\\p{M}_])`, 'giu');
  return [...visible.matchAll(pattern)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
    text: match[0],
    name: usable[match.slice(1).findIndex((group) => group !== undefined)],
  }));
}

/** Gives links another target. change(target) returns the new one, or nothing to leave it. */
export function retarget(text, change) {
  const edits = [];
  for (const link of findLinks(text)) {
    const target = change(link.target);
    if (!target || target === link.target) continue;
    const at = link.isMarkdown ? link.from + link.raw.lastIndexOf('](') + 2 : link.from + link.raw.indexOf('[[') + 2;
    const old = link.isMarkdown ? /^[^()\s<>]+?\.md/.exec(text.slice(at))[0] : /^[^[\]\n|#\\]*/.exec(text.slice(at))[0];
    edits.push({ from: at, to: at + old.length, insert: link.isMarkdown ? `${encodeURI(target)}.md` : target });
  }
  return edits;
}

/* Tags */

function propertyTags(source) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => /^tags?:/i.test(line));
  if (start < 0) return [];
  const own = lines[start].replace(/^tags?:/i, '').trim();
  if (own) return own.replace(/^\[|\]$/g, '').split(/[,\s]+/);
  const items = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (!item) break;
    items.push(item[1]);
  }
  return items;
}

/** The tags of a text without their #, each once, in order. */
export function tagsOf(text) {
  const tags = new Set();
  for (const raw of propertyTags(frontmatter(text).source)) {
    const name = /^[\p{L}\p{N}\p{M}_/-]{1,60}$/u.exec(raw.replace(/^["']|["']$/g, '').replace(/^#/, ''));
    const tag = name && cleanTag(name[0]);
    if (tag) tags.add(tag);
  }
  // Nothing inside a link is a tag: not [[Star#heading]] and not [text](#place).
  const visible = withoutCode(text).replace(new RegExp(WIKI.source, 'g'), blank).replace(/\]\([^()\n]*\)/g, blank);
  for (const match of visible.matchAll(new RegExp(TAG.source, 'gu'))) {
    if (!beforeTag(visible[match.index - 1])) continue;
    const tag = cleanTag(match[1]);
    if (tag) tags.add(tag);
  }
  return [...tags];
}

/* Names */

/** Two names are the same when their keys are, whatever their capitals and spacing. */
export const nameKey = (name) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** The key of a link's target, which can be a path: "Moons/Titan" or "Titan.md". */
export const targetKey = (target) => target.replace(/\.md$/i, '').split('/').map(nameKey).filter((part) => part && part !== '.').join('/');

export const MAX_NAME = 120;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Why a name cannot be used, or null. Stars and sectors become files and folders in an export. */
export function nameProblem(name) {
  if (/[\\/:*?"<>|#^[\]]/.test(name)) return tr`Leave out \\ / : * ? " < > | # ^ [ and ]. They do not work in links or file names.`;
  if (/^\.|\.$/.test(name)) return tr`A name cannot start or end with a dot.`;
  if (RESERVED.test(name)) return tr`Windows does not allow this as a file name. Choose another one.`;
  return null;
}

// A word is letters or digits, also with an apostrophe, a dash, a dot or an underscore inside: "don't", "e-mail", "3.14".
const WORD = /[\p{L}\p{N}]+(?:['’._-][\p{L}\p{N}]+)*/gu;
const PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;

/** How many words and characters a text has, as a writer counts them: line ends are not characters, an emoji is one. */
export function countText(text) {
  let words = 0;
  for (const _ of text.matchAll(WORD)) words += 1;
  const breaks = text.match(/[\r\n]/g)?.length ?? 0;
  const pairs = text.match(PAIR)?.length ?? 0;
  return { words, characters: text.length - breaks - pairs };
}

/** A heading as it reads: "The [[Saturn|planet]] **rings**" is "The planet rings". */
export const plainHeading = (text) => text
  .replace(/!?\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (all, target, alias) => alias ?? target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/(\*\*|__|==|~~|\*|_|`)(.+?)\1/g, '$2')
  .trim();

/** The headings of a note that start with #, in order, with the line they are on (from 0). Not those in code. */
export function headingsOf(text) {
  const found = [];
  withoutBlocks(text).split('\n').forEach((line, at) => {
    const match = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (!match?.[2]) return;
    const shown = plainHeading(match[2]);
    // As the page knows it: see data-heading in markdown.js.
    found.push({ level: match[1].length, text: shown, key: nameKey(shown), line: at });
  });
  return found;
}
