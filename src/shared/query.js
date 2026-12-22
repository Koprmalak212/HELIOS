// Lists of stars by a question, in the language of the Dataview plugin: "TABLE status FROM #moon WHERE size > 10 SORT
// size DESC LIMIT 5". The part of it that most vaults use: TABLE and LIST, with FROM, WHERE, SORT, GROUP BY and LIMIT.
// Nothing is run as code: a query is read into a tree of known steps, and what is not known says so.
import { formatted } from './templates.js';
import { dayAfter, lastDayOf, mondayOf, monthAfter, monthOf, weekdayOf } from './periods.js';
import { SourceError } from './formula.js';
import { nameKey } from './syntax.js';
import { tr } from './i18n.js';

const MAX_QUERY = 4000;
const MAX_DEEP = 40;
const fail = (message) => { throw new SourceError(message); };

/* Values: text, numbers, true and false, null, lists, { date, time } and { star, title } for a link. */

const isDate = (value) => value !== null && typeof value === 'object' && 'date' in value;
const isLink = (value) => value !== null && typeof value === 'object' && 'title' in value;
const isSpan = (value) => value !== null && typeof value === 'object' && 'months' in value;
const DATE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** A property as the value it looks like. */
function typed(value) {
  if (Array.isArray(value)) return value.map(typed);
  if (typeof value !== 'string') return value ?? null;
  if (value === '') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  if (/^(?:true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  return dateOf(value) ?? value;
}
function dateOf(text) {
  const match = DATE.exec(text);
  return match && !Number.isNaN(Date.parse(`${match[1]}T00:00:00Z`)) ? { date: match[1], time: match[2] ?? null } : null;
}

const isTrue = (value) => (Array.isArray(value) ? value.length > 0 : value !== null && value !== false && value !== 0 && value !== '');
/** A value as text, the way it is compared and joined. */
export function asText(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(asText).join(', ');
  if (isDate(value)) return value.time ? `${value.date} ${value.time}` : value.date;
  if (isLink(value)) return value.title;
  if (isSpan(value)) return [value.months && tr`${value.months} months`, value.days && tr`${value.days} days`].filter(Boolean).join(', ');
  return String(value);
}
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Nothing comes before everything, as Dataview has it. */
function compare(a, b) {
  if (a === null || b === null) return (a === null ? 0 : 1) - (b === null ? 0 : 1);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (isDate(a) && isDate(b)) return `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`);
  return collator.compare(asText(a), asText(b));
}
function isEqual(a, b) {
  if (a === null || b === null) return a === b;
  // [[Titan]] in a property is text here, and a link to Titan in the query too.
  if (typeof a === typeof b || isLink(a) || isLink(b)) return isDate(a) && isDate(b) ? compare(a, b) === 0 : asText(a) === asText(b);
  return false;
}

/* Reading a query */

const TOKEN = /\s+|"((?:[^"\\]|\\.)*)"|(\[\[[^[\]\n]+\]\])|(#[\p{L}\p{N}\p{M}_/-]+)|(\d+(?:\.\d+)?)|([\p{L}_][\p{L}\p{N}\p{M}_]*(?:-[\p{L}\p{N}\p{M}_]+)*)|(!=|<=|>=|[=<>&|!()+\-*/.,[\]])/yu;

function tokensOf(source) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const from = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (!match) fail(tr`HELIOS does not understand it near “${source.slice(from, from + 24).split('\n')[0]}”.`);
    const [all, text, link, tag, number, word, mark] = match;
    const kind = text !== undefined ? 'text' : link ? 'link' : tag ? 'tag' : number ? 'number' : word ? 'word' : mark ? 'mark' : null;
    if (kind) tokens.push({ kind, value: text !== undefined ? text.replace(/\\(.)/g, '$1') : all, from, to: from + all.length });
  }
  return tokens;
}

const CLAUSES = new Set(['from', 'where', 'sort', 'limit', 'group', 'flatten']);
const NOT_HERE = { flatten: 'FLATTEN', calendar: 'CALENDAR' };
const COMPARES = new Set(['=', '!=', '<', '>', '<=', '>=']);

/**
 * Reads a query: { kind: 'table' or 'list', withStar, columns: [{ name, of }], source, where, sort, limit, group }. `of` and
 * the others are trees for valueOf() and comesFrom(). What comes after GROUP BY is about the groups: it is in `group`, as
 * { name, of, where, sort, limit }. Throws a SourceError with words for the page.
 */
export function readQuery(source) {
  if (source.length > MAX_QUERY) fail(tr`This query is too long.`);
  const text = source.replace(/^[ \t]*\/\/.*$/gm, (line) => ' '.repeat(line.length));
  const tokens = tokensOf(text);
  let at = 0;
  let deep = 0;
  const here = () => tokens[at];
  const near = () => (here() ? tr`near “${text.slice(here().from, here().from + 24).split('\n')[0]}”` : tr`at the end`);
  const isWord = (word, token = here()) => token?.kind === 'word' && token.value.toLowerCase() === word;
  const isMark = (mark, token = here()) => token?.kind === 'mark' && token.value === mark;
  const isClause = () => here()?.kind === 'word' && CLAUSES.has(here().value.toLowerCase());
  const takeWord = (word) => isWord(word) && Boolean(at += 1);
  const takeMark = (mark) => isMark(mark) && Boolean(at += 1);
  const need = (mark) => takeMark(mark) || fail(tr`There should be a “${mark}” ${near()}.`);
  /** Brackets in brackets in brackets end somewhere. */
  function inside(read) {
    deep += 1;
    if (deep > MAX_DEEP) fail(tr`This query has too many brackets in each other.`);
    const found = read();
    deep -= 1;
    return found;
  }

  /* Values: OR, AND, !, comparisons, sums, and single values */

  function chain(next, marks) {
    let left = next();
    for (;;) {
      const found = Object.entries(marks).find(([mark]) => (/\p{L}/u.test(mark) ? isWord(mark) : isMark(mark)));
      if (!found) return left;
      at += 1;
      left = { is: found[1], left, right: next() };
    }
  }
  const either = () => chain(both, { or: 'or', '|': 'or' });
  const both = () => chain(not, { and: 'and', '&': 'and' });
  const not = () => (takeMark('!') ? { is: 'not', of: inside(not) } : compared());
  function compared() {
    const left = sum();
    if (here()?.kind !== 'mark' || !COMPARES.has(here().value)) return left;
    const { value } = tokens[at];
    at += 1;
    return { is: value, left, right: sum() };
  }
  const sum = () => chain(product, { '+': '+', '-': '-' });
  const product = () => chain(single, { '*': '*', '/': '/' });

  function single() {
    const token = here();
    if (!token) fail(tr`The query stops too early.`);
    at += 1;
    if (token.kind === 'text') return { is: 'value', value: token.value };
    if (token.kind === 'number') return { is: 'value', value: Number(token.value) };
    if (token.kind === 'tag') return { is: 'value', value: token.value };
    if (token.kind === 'link') return { is: 'value', value: token.value };
    if (isMark('(', token)) {
      const found = inside(either);
      need(')');
      return found;
    }
    if (isMark('[', token)) {
      const items = isMark(']') ? [] : listOf(either);
      need(']');
      return { is: 'list', items };
    }
    if (isMark('-', token)) return { is: '-', left: { is: 'value', value: 0 }, right: inside(single) };
    if (token.kind !== 'word') fail(tr`HELIOS does not understand “${token.value}” there.`);
    const name = token.value.toLowerCase();
    if (takeMark('(')) {
      // date(today), date(2026-12-16) and dur(7 days) hold words, not a value.
      if (name === 'date' || name === 'dur') {
        const from = tokens[at - 1].to;
        const end = text.indexOf(')', from);
        const words = text.slice(from, end < 0 ? undefined : end).trim();
        const isPlain = name === 'dur' || /^(?:\d{4}-|today$|now$|tomorrow$|yesterday$|[se]o[wmy]$|"[^"]*"$)/i.test(words);
        if (end >= 0 && isPlain) {
          while (here() && here().from < end) at += 1;
          need(')');
          return name === 'dur' ? { is: 'value', value: spanOf(words.replace(/^"|"$/g, '')) } : { is: 'day', words: words.replace(/^"|"$/g, '').toLowerCase() };
        }
      }
      const given = isMark(')') ? [] : listOf(either);
      need(')');
      if (!Object.hasOwn(FUNCTIONS, name)) fail(tr`HELIOS does not know the function ${token.value}(). It knows ${Object.keys(FUNCTIONS).join(', ')}.`);
      return { is: 'call', name, given };
    }
    if (name === 'true' || name === 'false') return { is: 'value', value: name === 'true' };
    if (name === 'null') return { is: 'value', value: null };
    // this.status and this.file.name are those of the star that the query is in.
    if (name === 'this' && takeMark('.')) return { is: 'this', of: here()?.kind === 'word' ? inside(single) : fail(tr`After “this.” comes a property, ${near()}.`) };
    if (name === 'rows') return { is: 'rows', of: takeMark('.') ? inside(single) : { is: 'file', part: 'link' } };
    if (name !== 'file' || !takeMark('.')) return { is: 'property', key: name };
    const part = here()?.kind === 'word' ? tokens[at].value.toLowerCase() : '';
    at += 1;
    if (!Object.hasOwn(FILE, part)) fail(tr`HELIOS does not know file.${part}. It knows ${Object.keys(FILE).map((one) => `file.${one}`).join(', ')}.`);
    return { is: 'file', part };
  }
  function listOf(read) {
    const items = [inside(read)];
    while (takeMark(',')) items.push(inside(read));
    return items;
  }

  /* Where the stars come from: "a sector", #tags, and those together */

  const sources = () => chain(sourcesBoth, { or: 'or', '|': 'or' });
  const sourcesBoth = () => chain(sourceOne, { and: 'and', '&': 'and' });
  function sourceOne() {
    const token = here();
    at += 1;
    if (isMark('-', token) || isMark('!', token)) return { is: 'not', of: inside(sourceOne) };
    if (isMark('(', token)) {
      const found = inside(sources);
      need(')');
      return found;
    }
    if (token?.kind === 'text') return { is: 'sector', path: token.value.split('/').map(nameKey).filter(Boolean).join('/') };
    if (token?.kind === 'tag') return { is: 'tag', tag: token.value.slice(1).toLowerCase() };
    if (token?.kind === 'link') return fail(tr`FROM with a link to a star does not work here. Use a “sector” between quotes, or a #tag.`);
    return fail(tr`After FROM comes a “sector” between quotes, or a #tag.`);
  }

  /* The query itself */

  const query = { kind: null, withStar: true, columns: [], source: null, where: [], sort: [], limit: null, group: null };
  let part = query; // what the next WHERE, SORT and LIMIT are for
  const [first] = tokens;
  if (!first) fail(tr`This query is empty. It starts with TABLE or LIST, such as: TABLE status FROM "Moons".`);
  const kind = first.kind === 'word' ? first.value.toLowerCase() : '';
  if (kind === 'task') fail(tr`A query for tasks does not work here. The Tasks page of the galaxy has them all.`);
  if (Object.hasOwn(NOT_HERE, kind)) fail(tr`${NOT_HERE[kind]} does not work here. TABLE and LIST do.`);
  if (kind !== 'table' && kind !== 'list') fail(tr`A query starts with TABLE or LIST, such as: TABLE status FROM "Moons".`);
  query.kind = kind;
  at += 1;
  if (isWord('without') && isWord('id', tokens[at + 1])) {
    query.withStar = false;
    at += 2;
  }
  const column = () => {
    const { from } = here() ?? {};
    const of = either();
    let name = text.slice(from, tokens[at - 1].to).replace(/\s+/g, ' ');
    if (takeWord('as')) {
      if (!['text', 'word'].includes(here()?.kind)) fail(tr`After AS comes a name, ${near()}.`);
      name = tokens[at].value;
      at += 1;
    }
    return { name, of };
  };
  if (here() && !isClause()) query.columns = kind === 'table' ? listOf(column) : [column()];
  while (here()) {
    const clause = isClause() ? tokens[at].value.toLowerCase() : fail(tr`HELIOS does not understand it ${near()}.`);
    if (Object.hasOwn(NOT_HERE, clause)) fail(tr`${NOT_HERE[clause]} does not work here. FROM, WHERE, SORT, GROUP BY and LIMIT do.`);
    at += 1;
    if (clause === 'from') query.source = sources();
    else if (clause === 'where') part.where.push(either());
    else if (clause === 'group') {
      if (query.group) fail(tr`GROUP BY can be there once.`);
      if (!takeWord('by')) fail(tr`After GROUP comes BY, ${near()}.`);
      part = { ...column(), where: [], sort: [], limit: null };
      query.group = part;
    }
    else if (clause === 'sort') {
      part.sort.push(...listOf(() => {
        const of = either();
        const isDown = ['desc', 'descending'].some(takeWord);
        if (!isDown) ['asc', 'ascending'].some(takeWord);
        return { of, isDown };
      }));
    } else {
      if (here()?.kind !== 'number') fail(tr`After LIMIT comes a number, ${near()}.`);
      part.limit = Math.floor(Number(tokens[at].value));
      at += 1;
    }
  }
  if (kind === 'list' && !query.withStar && !query.columns.length) fail(tr`LIST WITHOUT ID needs something to show, such as: LIST WITHOUT ID status.`);
  if (kind === 'table' && !query.withStar && !query.columns.length) fail(tr`TABLE WITHOUT ID needs something to show, such as: TABLE WITHOUT ID file.link, status.`);
  return query;
}

/* Days */

function spanOf(words) {
  const span = { months: 0, days: 0 };
  const parts = [...words.matchAll(/(\d+)\s*(years?|yrs?|months?|mo|weeks?|wks?|days?|[dwy])\b/gi)];
  if (!parts.length) fail(tr`“dur(${words})” is not a time HELIOS knows. Use days, weeks, months or years, such as dur(7 days).`);
  for (const [, count, unit] of parts) {
    if (/^y/i.test(unit)) span.months += Number(count) * 12;
    else if (/^mo/i.test(unit)) span.months += Number(count);
    else span.days += Number(count) * (/^w/i.test(unit) ? 7 : 1);
  }
  return span;
}
function moved(value, { months, days }, way) {
  let { date } = value;
  if (months) {
    const month = monthAfter(monthOf(date), months * way);
    const last = lastDayOf(month);
    date = `${month}-${date.slice(8)}` > last ? last : `${month}-${date.slice(8)}`;
  }
  return { date: dayAfter(date, days * way), time: value.time };
}
function dayNamed(words, { today, time }) {
  const month = monthOf(today);
  const known = {
    today, now: today, tomorrow: () => dayAfter(today, 1), yesterday: () => dayAfter(today, -1),
    sow: () => mondayOf(today), eow: () => dayAfter(mondayOf(today), 6), som: `${month}-01`, eom: () => lastDayOf(month), soy: `${today.slice(0, 4)}-01-01`, eoy: `${today.slice(0, 4)}-12-31`,
  };
  if (!Object.hasOwn(known, words)) return dateOf(words) ?? fail(tr`“${words}” is not a day HELIOS knows. Use date(today), or a date as 2026-12-16.`);
  return { date: typeof known[words] === 'function' ? known[words]() : known[words], time: words === 'now' ? time : null };
}

/* What a query can ask of a star */

const FILE = {
  name: (star) => star.title,
  link: (star) => ({ star: star.id, title: star.title }),
  folder: (star) => star.path.join('/'),
  path: (star) => `${[...star.path, star.title].join('/')}.md`,
  tags: (star) => star.tags.map((tag) => `#${tag}`),
  etags: (star) => star.tags.map((tag) => `#${tag}`),
  mtime: (star, { local }) => dateOf(local(star.updatedAt)),
  mday: (star, { local }) => ({ date: local(star.updatedAt).slice(0, 10), time: null }),
  ctime: (star, { local }) => (star.createdAt ? dateOf(local(star.createdAt)) : null),
  cday: (star, { local }) => (star.createdAt ? { date: local(star.createdAt).slice(0, 10), time: null } : null),
  day: (star) => dateOf(star.title.slice(0, 10)),
};

const has = (within, wanted, isAlike) => (Array.isArray(within) ? within.some((one) => (typeof one === 'string' && typeof wanted === 'string' ? isAlike(one, wanted) : isEqual(one, wanted))) : typeof within === 'string' && isAlike(within, asText(wanted)));
const low = (text) => text.toLowerCase();
const FUNCTIONS = {
  contains: (within, wanted) => has(within, wanted, (one, part) => one.includes(part)),
  icontains: (within, wanted) => has(within, wanted, (one, part) => low(one).includes(low(part))),
  econtains: (within, wanted) => (Array.isArray(within) ? within.some((one) => isEqual(one, wanted)) : has(within, wanted, (one, part) => one.includes(part))),
  startswith: (value, start) => asText(value).startsWith(asText(start)),
  endswith: (value, end) => asText(value).endsWith(asText(end)),
  length: (value) => (value === null ? 0 : Array.isArray(value) ? value.length : asText(value).length),
  lower: (value) => low(asText(value)),
  upper: (value) => asText(value).toUpperCase(),
  default: (value, other) => (value === null ? other : value),
  choice: (test, yes, no) => (isTrue(test) ? yes : no),
  join: (value, between) => [value].flat().map(asText).join(between === undefined || between === null ? ', ' : asText(between)),
  round: (value, digits) => (typeof value === 'number' ? Number(value.toFixed(Math.min(10, Math.max(0, Number(digits) || 0)))) : null),
  number: (value) => (typeof value === 'number' ? value : Number(/-?\d+(?:\.\d+)?/.exec(asText(value))?.[0] ?? NaN) || null),
  string: (value) => asText(value),
  date: (value) => (isDate(value) ? value : dateOf(asText(value))),
  // Dataview writes the day of the month as "dd", and the templates of Obsidian as "DD".
  dateformat: (value, format) => (isDate(value) ? formatted(asText(format).replace(/yyyy/g, 'YYYY').replace(/yy/g, 'YY').replace(/d/g, 'D').replace(/c{3,}|E{3,}/g, 'dddd'), value.date, value.time ?? '00:00') : null),
  weekday: (value) => (isDate(value) ? weekdayOf(value.date) : null),
};

/** "Due day" is written as due-day in a query. */
function propertyOf({ properties }, key) {
  if (Object.hasOwn(properties, key)) return properties[key];
  return key.includes('-') ? Object.entries(properties).find(([name]) => name.replace(/\s+/g, '-') === key)?.[1] : null;
}

function valueOf(tree, star, about) {
  const value = (one) => valueOf(one, star, about);
  switch (tree.is) {
    case 'value': return tree.value;
    case 'list': return tree.items.map(value);
    case 'day': return dayNamed(tree.words, about);
    case 'property':
      // A group has its value and its rows, and nothing else.
      if (star.rows) return tree.key === 'key' || tree.key === star.name ? star.key : null;
      return tree.key === 'tags' ? FILE.tags(star) : typed(propertyOf(star, tree.key));
    case 'rows': return star.rows ? star.rows.map((one) => valueOf(tree.of, one, about)) : null;
    case 'this': return about.self ? valueOf(tree.of, about.self, about) : null;
    case 'file': return star.rows ? null : FILE[tree.part](star, about);
    case 'call': return FUNCTIONS[tree.name](...tree.given.map(value)) ?? null;
    case 'not': return !isTrue(value(tree.of));
    case 'and': return isTrue(value(tree.left)) && isTrue(value(tree.right));
    case 'or': return isTrue(value(tree.left)) || isTrue(value(tree.right));
    default: return calculated(tree.is, value(tree.left), value(tree.right));
  }
}
function calculated(mark, left, right) {
  if (mark === '=') return isEqual(left, right);
  if (mark === '!=') return !isEqual(left, right);
  if (COMPARES.has(mark)) {
    const order = compare(left, right);
    return { '<': order < 0, '>': order > 0, '<=': order <= 0, '>=': order >= 0 }[mark];
  }
  if (isDate(left) && isSpan(right) && (mark === '+' || mark === '-')) return moved(left, right, mark === '+' ? 1 : -1);
  if (mark === '+' && [left, right].some((one) => typeof one === 'string')) return asText(left) + asText(right);
  if (typeof left !== 'number' || typeof right !== 'number') return null;
  const result = { '+': left + right, '-': left - right, '*': left * right, '/': left / right }[mark];
  return Number.isFinite(result) ? result : null;
}

function comesFrom(tree, star) {
  if (tree.is === 'or') return comesFrom(tree.left, star) || comesFrom(tree.right, star);
  if (tree.is === 'and') return comesFrom(tree.left, star) && comesFrom(tree.right, star);
  if (tree.is === 'not') return !comesFrom(tree.of, star);
  if (tree.is === 'tag') return star.tags.some((tag) => tag === tree.tag || tag.startsWith(`${tree.tag}/`));
  const path = star.path.map(nameKey).join('/');
  // A sector with everything in it, or one star by its path.
  return !tree.path || path === tree.path || path.startsWith(`${tree.path}/`) || [path, nameKey(star.title)].filter(Boolean).join('/') === tree.path.replace(/\.md$/, '');
}

/**
 * The answer to a query: { kind, head, rows: [{ star, cells }] }. `stars` are { id, title, path, tags, properties, createdAt,
 * updatedAt }, with the names of their properties in lower case. `about` has `today` and `time`, and local(iso), which
 * gives a moment as "2026-12-16 14:05" where the reader is. `self` is the star with the query.
 */
export function runQuery(query, stars, about) {
  let found = chosen(query.source ? stars.filter((star) => comesFrom(query.source, star)) : stars, query, about);
  const { group } = query;
  if (group) {
    const groups = new Map();
    for (const star of found) {
      const key = valueOf(group.of, star, about);
      const id = `${key === null ? '' : typeof key} ${asText(key)}`;
      if (!groups.has(id)) groups.set(id, { name: group.of.key, key, rows: [] });
      groups.get(id).rows.push(star);
    }
    found = chosen([...groups.values()].sort((a, b) => compare(a.key, b.key)), group, about);
  }
  return {
    kind: query.kind,
    head: [...(query.withStar ? [group ? group.name : tr`Star`] : []), ...query.columns.map(({ name }) => name)],
    rows: found.map((one) => ({ star: one.id ?? null, cells: [...(query.withStar ? [group ? one.key : FILE.link(one)] : []), ...query.columns.map(({ of }) => valueOf(of, one, about))] })),
  };
}

/** The stars or groups that WHERE leaves, in the order of SORT, as many as LIMIT says. */
function chosen(all, { where, sort, limit }, about) {
  let found = all.filter((one) => where.every((tree) => isTrue(valueOf(tree, one, about))));
  if (sort.length) {
    const keyed = found.map((one) => [one, sort.map(({ of }) => valueOf(of, one, about))]);
    keyed.sort(([, a], [, b]) => {
      for (const [i, { isDown }] of sort.entries()) {
        const order = compare(a[i], b[i]);
        if (order) return isDown ? -order : order;
      }
      return 0;
    });
    found = keyed.map(([one]) => one);
  }
  return limit === null ? found : found.slice(0, limit);
}
