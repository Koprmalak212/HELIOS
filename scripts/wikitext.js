// Turns the offline copy of the Minecraft Wiki, MediaWiki markup with one page after another, into stars:
// a title, the sectors it sits in, and markdown that HELIOS can show. Good enough to read, not a whole
// MediaWiki: templates it does not know and all pictures are left out.

import { MAX_NAME, nameKey, nameProblem } from '../src/shared/syntax.js';

/** Sectors can be at most this deep, as in the tree. */
const MAX_DEPTH = 12;

/** The pages of the dump: "# Title", the text of the page, and "---" between pages. */
export function wikiPages(dump) {
  return dump.split(/\n---\n\n(?=# )/).slice(1).map((page) => {
    const end = page.indexOf('\n');
    return { title: page.slice(2, end === -1 ? undefined : end).trim(), text: end === -1 ? '' : page.slice(end + 1) };
  });
}

/** A part of a wiki title as the name of a star or a sector. Names cannot hold \ / : * ? " < > | # ^ [ or ], so a ? becomes the wide ？. */
export function cleanName(raw) {
  let name = raw.normalize('NFC').replace(/_/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/:\s+/g, ' - ').replace(/[:*\\<>|#^]/g, '-').replace(/\?/g, '\uff1f').replace(/"/g, '\'')
    .replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();
  // A name cannot start or end with a dot, so ".minecraft" gets a dot that is no full stop: "․minecraft".
  name = name.slice(0, MAX_NAME).trim().replace(/^\.+|\.+$/g, (dots) => '\u2024'.repeat(dots.length));
  // What can still be wrong are the names that Windows keeps for itself, like "Con".
  return name && nameProblem(name) ? `${name} page` : name;
}

/** "Advancement/Conditions/block" is the star "block" in the sector Conditions, inside Advancement. */
export function titlePath(title) {
  const names = title.split('/').map(cleanName).filter(Boolean);
  return names.length > MAX_DEPTH + 1 ? [...names.slice(0, MAX_DEPTH), names.slice(MAX_DEPTH).join(' - ')] : names;
}

const EDITIONS = {
  je: 'Java Edition', java: 'Java Edition', be: 'Bedrock Edition', bedrock: 'Bedrock Edition', pe: 'Pocket Edition',
  pocket: 'Pocket Edition', lce: 'Legacy Console Edition', console: 'Legacy Console Edition', edu: 'Education Edition',
  education: 'Education Edition', ee: 'Education Edition', xb360: 'Xbox 360 Edition', 'xbox 360': 'Xbox 360 Edition',
  xbone: 'Xbox One Edition', 'xbox one': 'Xbox One Edition', ps3: 'PlayStation 3 Edition', ps4: 'PlayStation 4 Edition',
  psvita: 'PlayStation Vita Edition', 'wii u': 'Wii U Edition', switch: 'Nintendo Switch Edition', '3ds': 'New Nintendo 3DS Edition',
  'new 3ds': 'New Nintendo 3DS Edition', pi: 'Pi Edition', earth: 'Minecraft Earth', dungeons: 'Minecraft Dungeons',
  legends: 'Minecraft Legends', 'java classic': 'Java Edition Classic', 'java indev': 'Java Edition Indev',
  'java infdev': 'Java Edition Infdev', 'java alpha': 'Java Edition Alpha', 'java beta': 'Java Edition Beta',
};
const edition = (raw = '') => {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return EDITIONS[key] ?? raw.trim().replace(/(^|\s)(\p{Ll})/gu, (all, space, letter) => space + letter.toUpperCase());
};
/** Templates for the name of a game, film or series. With words, as in {{MCD|Jungle Awakens}}, they show only those. */
const WORKS = {
  mc: 'Minecraft', mcd: 'Minecraft Dungeons', mcd2: 'Minecraft Dungeons II', mce: 'Minecraft Earth', mcl: 'Minecraft Legends',
  mcsm: 'Minecraft: Story Mode', amcm: 'A Minecraft Movie',
};
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');

/** Splits at a separator that is not inside a [[link]]. */
function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.startsWith('[[', i)) {
      depth += 1;
      i += 1;
    } else if (depth && text.startsWith(']]', i)) {
      depth -= 1;
      i += 1;
    } else if (!depth && text.startsWith(separator, i)) {
      parts.push(text.slice(start, i));
      start = i + separator.length;
      i += separator.length - 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** One page: its stars text, and the tags that its categories become. */
function convertPage({ title, text }) {
  const kept = [];
  const keep = (value) => `\u0000${kept.push(value) - 1}\u0000`;
  const code = (raw) => {
    const value = raw.replace(/\[\[(?:[^[\]|]*\|)?([^[\]]*)\]\]/g, '$1').replace(HTML, '').replace(/'{2,}/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, '\'').replace(/&amp;/g, '&').replace(/\u0003/g, ' ').replace(/\s+/g, ' ').trim();
    if (!value) return '';
    return keep(value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``);
  };
  const names = title.split('/');
  const tags = new Set();

  // Comments, footnotes and galleries are left out. Code is kept as it is written.
  text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<nowiki>([\s\S]*?)<\/nowiki>/gi, (all, inner) => keep(inner))
    .replace(/<(pre|syntaxhighlight|source)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (all, tag, attributes, inner) => {
      const language = /\blang="?([\w+-]+)/i.exec(attributes)?.[1] ?? '';
      return `\n\n${keep(`\`\`\`${language}\n${inner.replace(/^\n+|\s+$/g, '')}\n\`\`\``)}\n\n`;
    })
    .replace(/<ref\b[^>]*?\/>/gi, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<references\b[^>]*?\/>|<references\b[^>]*>[\s\S]*?<\/references>/gi, '')
    .replace(/<(gallery|includeonly|imagemap|templatestyles|indicator)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\u0003')
    .replace(/\{\{\{[^{}]*\}\}\}/g, '');

  // Templates, the innermost first.
  const INNER = /\{\{((?:[^{}]|\{(?!\{)|\}(?!\}))*)\}\}/g;
  for (let round = 0; round < 40; round += 1) {
    const next = text.replace(INNER, (all, inner) => template(inner, names, code));
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\{\{|\}\}/g, '');

  text = withoutPictures(text).replace(/__[A-Z]+__/g, '');
  text = text.replace(/\[\[([^[\]\n]*)\]\]([a-z]*)/g, (all, inner, letters) => {
    const made = link(inner, names, tags);
    // [[stone]]s is a link with the word "stones".
    if (!letters || !made.endsWith(']]')) return made + letters;
    return made.includes('|') ? `${made.slice(0, -2)}${letters}]]` : `${made.slice(0, -2)}|${made.slice(2, -2)}${letters}]]`;
  });
  text = text.replace(/\[((?:https?:|ftp:)?\/\/[^\s\]]+)(?:[ \t]+([^\]\n]*))?\]/gi, (all, url, label) => {
    const address = url.startsWith('//') ? `https:${url}` : url;
    return label?.trim() ? `[${label.trim()}](<${address}>)` : `<${address}>`;
  });
  text = text.replace(/<(code|tt|kbd|samp)\b[^>]*>([\s\S]*?)<\/\1>/gi, (all, tag, inner) => (inner.includes('\n') ? inner : code(inner)));
  text = tables(text);
  text = text.replace(/\u0003(?=[ \t]*(?:\n|$))/g, '').replace(/\u0003/g, '\n');
  text = lines(text);
  text = text.split('\n').map(emphasis).join('\n');
  text = text.replace(HTML, (all, tag) => (/^hr$/i.test(tag) ? '\n***\n' : ''));
  // What was left out, like a picture before a sentence, leaves its spaces behind.
  text = text.replace(/(\S)[ \t]{2,}/g, '$1 ');

  // A # in the text, as in a colour like #00ff00, is no tag. Only the categories of the page are.
  text = text.replace(/(^|[\s([{"'“‘,;>*~])#(?=[\p{L}\p{N}\p{M}_/-])/gmu, '$1\\#');

  // List items with nothing left in them. A lone - would also make a heading of the line above it.
  text = text.replace(/^[ \t]*(?:-|1\.)[ \t]*\n/gm, '').replace(/\n[ \t]*(?:-|1\.)[ \t]*$/, '');

  text = withoutEmptySections(text);

  // Put back what was kept. A | in a table cell has to be written as \|.
  text = text.split('\n').map((line) => {
    const isRow = line.startsWith('|');
    let back = line;
    for (let round = 0; round < 5 && back.includes('\u0000'); round += 1) {
      back = back.replace(/\u0000(\d+)\u0000/g, (all, n) => (isRow ? kept[n].replace(/\n/g, ' ').replace(/\|/g, '\\|') : kept[n]));
    }
    return back.replace(/[ \t]+$/, '');
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();

  const tagLine = [...tags].sort().map((tag) => `#${tag}`).join(' ');
  return tagLine ? `${text}\n\n${tagLine}`.trimStart() : text;
}

const HTML_TAGS = 'div|span|small|big|sup|sub|center|u|s|strike|del|ins|abbr|font|p|blockquote|poem|section|onlyinclude|noinclude|includeonly'
  + '|b|i|em|strong|cite|q|var|dfn|mark|time|data|ruby|rt|rp|bdi|bdo|table|tr|td|th|ul|ol|li|dl|dt|dd|h[1-6]|caption|tbody|thead'
  + '|nowiki|ref|references|math|chem|score|inputbox|categorytree|dynamicpagelist|youtube|translate|languages|tabber|tab|hr|wbr|br|code|tt|kbd|samp|pre';
const HTML = new RegExp(`</?(${HTML_TAGS})\\b[^<>]*>`, 'gi');

/** [[File:…]] can hold links in its caption, so it ends at the ]] that matches. */
function withoutPictures(text) {
  const start = /\[\[\s*(?:file|image|media)\s*:/gi;
  let out = '';
  let from = 0;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    out += text.slice(from, match.index);
    let depth = 0;
    let i = match.index;
    for (; i < text.length; i += 1) {
      if (text.startsWith('[[', i)) {
        depth += 1;
        i += 1;
      } else if (text.startsWith(']]', i)) {
        depth -= 1;
        i += 1;
        if (!depth) break;
      }
    }
    from = i + 1;
    start.lastIndex = from;
  }
  return out + text.slice(from);
}

function template(inner, names, code) {
  const [head, ...rest] = splitTop(inner, '|');
  const name = head.trim();
  const key = name.toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
  const args = [];
  const named = {};
  for (const part of rest) {
    const match = /^\s*([\w-]{1,40})\s*=([\s\S]*)$/.exec(part);
    // {{command|1=tick}} is {{command|tick}}, for a text with a = in it.
    if (match && /^[1-9]$/.test(match[1])) args[match[1] - 1] = match[2].trim();
    else if (match) named[match[1].toLowerCase()] = match[2].trim();
    else args.push(part.trim());
  }
  const [first = '', second = ''] = args;

  if (key.startsWith('#')) return '';
  if (key.includes(':')) {
    const [fn, ...value] = name.split(':');
    const text = value.join(':').trim();
    return { lc: text.toLowerCase(), uc: text.toUpperCase(), lcfirst: text, ucfirst: text }[fn.trim().toLowerCase()] ?? '';
  }
  if (key.endsWith('link') && key !== 'loadpage') {
    const target = named.link ?? first;
    const shown = named.text ?? (second || first || target);
    if (!target || target === 'none') return shown;
    return shown && shown !== target ? `[[${target}|${shown}]]` : `[[${target}]]`;
  }
  if (Object.hasOwn(WORKS, key)) return args.filter(Boolean).at(-1) ?? `''${WORKS[key]}''`;
  switch (key) {
    case 'je': return 'Java Edition';
    case 'be': return 'Bedrock Edition';
    case 'lce': return 'Legacy Console Edition';
    case 'edu': return 'Education Edition';
    case 'el': case 'edition': return edition(first);
    case 'editions': return listed(args.map((one) => edition(one)));
    case 'in': return `${name === 'IN' ? 'In' : 'in'} ${edition(first)}`;
    case 'only': return `(${listed(args.map((one) => edition(one)))} only)`;
    case 'cd': case 'code': case 'va': case 'samp': case 'tt': case 'mono': return code(first);
    case 'dcl': case 'packet': case 'argument': return code(first);
    case 'cmd': case 'command': return first && code(first.startsWith('/') ? first : `/${first}`);
    case 'file': return code(second || first);
    case 'nbt': return code(second || first);
    case 'type': case 'control': case 'nowrap': case 'nw': case 'tooltip': case 'abbr': case 'bug': return first;
    case 'tc': return second || first;
    case 'ctrl': case 'jp': return first;
    case 'key': case 'keys': case 'mouse': case 'xbtn': return args.map((one) => `'''${one}'''`).join(' + ');
    case 'hp': case 'health': return `${first} HP`;
    case 'hunger': return `${first} hunger`;
    case 'armor': return `${first} armor`;
    case 'xp': return `${first} experience`;
    case 'convert': return `${first} ${second}`;
    case 'frac': return args.length > 2 ? `${first} ${second}/${args[2]}` : `${first}/${second}`;
    case 'w': case 'wikipedia': case 'wp': case 'lang': return second || first;
    case 'color': case 'colour': return second || first;
    case 'price': return named.coin ? `${named.coin} Minecoins` : first && `$${first}`;
    case 'main': return `\n''Main article: ${args.map((one) => `[[${one}]]`).join(', ')}''\n`;
    case 'see also': case 'seealso': case 'see': return `\n''See also: ${args.map((one) => `[[${one}]]`).join(', ')}''\n`;
    case 'quote': case 'quotation': case 'cquote': return `\n\n> ${first.replace(/\n+/g, ' ')}\n\n`;
    case 'loadpage': {
      const shown = second || first.split('/').at(-1);
      const level = Number(/^h([2-6])$/i.exec(args[2] ?? '')?.[1] ?? 2);
      return `\n\n${'='.repeat(level)} ${shown} ${'='.repeat(level)}\n\nSee [[${first}|${shown}]].\n\n`;
    }
    // An edition starts a new group of lines, apart from the last line of the group before.
    case 'historytable': return `\n\n${args.filter(Boolean).map((one) => (one.startsWith('\'\'\'') ? `\n${one}` : one)).join('\n')}\n\n`;
    case 'historyline': {
      if (!second && args.length <= 1) return `\n\n'''${edition(first)}'''\n`;
      const version = [second, named.dev && `(${named.dev})`].filter(Boolean).join(' ');
      return `\n- ${version}: ${args.slice(2).filter(Boolean).join('; ').replace(/\s+/g, ' ').trim()}`;
    }
    case 'pagename': return names.at(-1);
    case 'fullpagename': return names.join('/');
    case 'rootpagename': return names[0];
    case 'basepagename': return names.slice(0, -1).join('/') || names[0];
    case '=': return '=';
    case '!': return '|';
    case '\'': return '\'';
    default: return '';
  }
}

function link(inner, names, tags) {
  const bar = inner.indexOf('|');
  let target = (bar === -1 ? inner : inner.slice(0, bar)).trim().replace(/_/g, ' ');
  const alias = bar === -1 ? '' : inner.slice(bar + 1).trim();
  const isShown = target.startsWith(':');
  if (isShown) target = target.slice(1).trim();

  const space = /^([^:#/]+):(?!\s)(.*)$/.exec(target);
  if (space) {
    const prefix = space[1].trim().toLowerCase();
    if (prefix === 'category' && !isShown) {
      const tag = space[2].normalize('NFC').toLowerCase().trim().replace(/[^\p{L}\p{N}\p{M}_-]+/gu, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '').slice(0, 60);
      if (/[^\p{N}_-]/u.test(tag)) tags.add(tag);
      return '';
    }
    if (['file', 'image', 'media'].includes(prefix)) return '';
    // Links to the same page in other languages.
    if (/^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(prefix) && !isShown) return '';
    // Help pages, templates and other wikis are not in this galaxy.
    return alias || target;
  }

  if (target.startsWith('../')) {
    let up = names.slice(0, -1);
    while (target.startsWith('../')) {
      target = target.slice(3);
      up = up.slice(0, -1);
    }
    target = [...up, target].join('/');
  } else if (target.startsWith('/')) {
    target = `${names.join('/')}${target}`;
  }
  target = target.replace(/\/+$/, '');
  const hash = target.indexOf('#');
  const page = hash === -1 ? target : target.slice(0, hash);
  const heading = hash === -1 ? '' : target.slice(hash + 1).replace(/[[\]|]/g, '').trim();
  if (!page.trim()) return alias || heading;
  const path = titlePath(page);
  if (!path.length) return alias || target;
  const to = heading ? `${path.join('/')}#${heading}` : path.join('/');
  const shown = alias || (bar === -1 ? inner.trim().replace(/^:/, '').replace(/^\/|\/$/g, '').replace(/_/g, ' ') : '');
  return shown && shown !== to ? `[[${to}|${shown}]]` : `[[${to}]]`;
}

/** {| tables |} become markdown tables. A table inside a table becomes text in its cell. */
function tables(text) {
  const out = [];
  const open = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('{|')) {
      open.push([]);
    } else if (open.length && trimmed.startsWith('|}')) {
      const rows = tableRows(open.pop());
      const after = trimmed.slice(2).trim();
      if (open.length) {
        open.at(-1).push(rows.map((row) => row.filter(Boolean).join(', ')).filter(Boolean).join('; '));
        if (after) open.at(-1).push(after);
      } else {
        out.push('', ...markdownTable(rows), '');
        if (after) out.push(after);
      }
    } else if (open.length) {
      open.at(-1).push(line);
    } else {
      out.push(line);
    }
  }
  // A table that was never closed still shows what it holds.
  while (open.length) out.push('', ...markdownTable(tableRows(open.pop())), '');
  return out.join('\n');
}

function tableRows(lines) {
  const rows = [];
  let row = [];
  let caption = '';
  const cell = (raw) => {
    const parts = splitTop(raw, '|');
    // "style="…" | text": what comes before a single | says how the cell looks.
    return parts.length > 1 && /^\s*[\w-]+\s*=/.test(parts[0]) ? parts.slice(1).join('|') : raw;
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('|+')) {
      caption = trimmed.slice(2).trim();
    } else if (trimmed.startsWith('|-')) {
      if (row.length) rows.push(row);
      row = [];
    } else if (trimmed.startsWith('!')) {
      row.push(...splitTop(trimmed.slice(1), '!!').flatMap((part) => splitTop(part, '||')).map(cell));
    } else if (trimmed.startsWith('|')) {
      row.push(...splitTop(trimmed.slice(1), '||').map(cell));
    } else if (row.length && trimmed) {
      row[row.length - 1] += `\n${trimmed.replace(/^[*#]+\s*/, '• ')}`;
    }
  }
  if (row.length) rows.push(row);
  const clean = rows.map((one) => one.map((value) => value.replace(/\u0003/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim()));
  if (caption) clean.caption = caption;
  return clean;
}

function markdownTable(rows) {
  if (!rows.length) return rows.caption ? [`'''${rows.caption}'''`] : [];
  const width = Math.max(...rows.map((row) => row.length));
  const line = (row) => `| ${Array.from({ length: width }, (unused, i) => (row[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`;
  return [
    ...(rows.caption ? [`'''${rows.caption}'''`, ''] : []),
    line(rows[0]),
    `|${' --- |'.repeat(width)}`,
    ...rows.slice(1).map(line),
  ];
}

/** Headings, lists, indents and lines across the page. */
function lines(text) {
  const out = [];
  let wasList = false;
  for (const line of text.split('\n')) {
    const heading = /^(={1,6})\s*(.+?)\s*\1\s*$/.exec(line);
    const list = /^([*#:;]+)\s*(.*)$/.exec(line);
    if (heading) {
      out.push('', `${'#'.repeat(heading[1].length)} ${heading[2].replace(/=+$/, '').trim()}`, '');
      wasList = false;
    } else if (/^-{4,}\s*$/.test(line)) {
      out.push('', '***', '');
      wasList = false;
    } else if (list && !line.startsWith('|')) {
      const [, marks, content] = list;
      const indent = [...marks.slice(0, -1)].map((mark) => ({ '*': '  ', '#': '   ', ':': '  ' })[mark] ?? '').join('');
      const last = marks.at(-1);
      if (last === ';') {
        const [term, ...definition] = splitTop(content, ':');
        out.push(`${indent}'''${term.trim()}'''${definition.length ? `: ${definition.join(':').trim()}` : ''}`);
      } else if (last === ':') {
        if (!indent && wasList) out.push('');
        out.push(`${indent}${content}`);
      } else {
        out.push(`${indent}${last === '#' ? '1.' : '-'} ${content}`);
      }
      wasList = last !== ':' || Boolean(indent);
    } else {
      // A line right after a list would otherwise join its last item.
      if (wasList && line.trim()) out.push('');
      out.push(line);
      wasList = false;
    }
  }
  return out.join('\n');
}

/** Leaves out the headings with nothing under them, as of a gallery. What is in a section of its own counts for the one around it. */
function withoutEmptySections(text) {
  const out = [];
  let below = 0; // the level of the last heading that was kept, or 7 for text
  for (const line of text.split('\n').reverse()) {
    const level = /^(#{1,6}) /.exec(line)?.[1].length;
    if (!level) {
      if (line.trim()) below = 7;
      out.push(line);
    } else if (below > level) {
      out.push(line);
      below = level;
    }
  }
  return out.reverse().join('\n');
}

/** '''bold''' and ''italic''. */
function emphasis(line) {
  const wrap = (marks) => (all, inner) => (inner.trim() ? `${marks}${inner.trim()}${marks}` : '');
  return line.replace(/'''''(.+?)'''''/g, wrap('***')).replace(/'''(.+?)'''/g, wrap('**')).replace(/''(.+?)''/g, wrap('*'))
    .replace(/'{2,}/g, '');
}

/** Every page as a star, with a key that no other star has. */
export function wikiStars(dump) {
  const taken = new Set();
  const stars = [];
  for (const page of wikiPages(dump)) {
    const names = titlePath(page.title);
    if (!names.length) continue;
    let title = names.at(-1);
    const path = names.slice(0, -1);
    const keyOf = (name) => [...path, name].map(nameKey).join('/');
    for (let n = 2; taken.has(keyOf(title)); n += 1) title = `${names.at(-1).slice(0, MAX_NAME - 6)} ${n}`;
    taken.add(keyOf(title));
    stars.push({ path, title, wikiTitle: page.title, page });
  }
  return stars;
}

/** The markdown of one star from wikiStars. */
export const starText = (star) => convertPage(star.page);
