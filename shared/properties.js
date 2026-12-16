import { frontmatter, nameKey, PROPERTY, shorten, unquote } from './syntax.js';

/* Changing one property at the top of a note, with the rest of the note as it was. Reading them is in syntax.js. */

/** Whether a note can have a property with this name. Tags have their own place. */
export const isPropertyName = (name) => PROPERTY.exec(`${name}:`)?.[1] === name && !/^tags?$/i.test(name);

/** A value the way YAML reads it: with quotes only where it needs them. */
function written(value, isInList = false) {
  const isPlain = /^[\p{L}\p{N}]/u.test(value) && !/:(?:\s|$)|\s#/.test(value) && !(isInList && /[,[\]{}]/.test(value));
  if (isPlain) return value;
  return value.includes('"') ? `'${value}'` : `"${value}"`;
}

/** A list in one line. A value with a comma in it asks for a line of its own. */
const listed = (key, values) => (values.some((value) => value.includes(','))
  ? [`${key}:`, ...values.map((value) => `  - ${written(value)}`)]
  : [`${key}: [${values.map((value) => written(value, true)).join(', ')}]`]);

/**
 * What to change in a text so that the property goes from one value to another, as edits { from, to, insert }. An empty
 * `to` takes the value away, and with the last one the property. In a list only that value changes. Null when the note
 * does not say `from` any more; an empty `from` stands for a note without a value.
 */
export function propertyChange(text, key, from, to) {
  const { length, source } = frontmatter(text);
  if (!length) return from ? null : to ? [{ from: 0, to: 0, insert: `---\n${key}: ${written(to)}\n---\n` }] : [];
  const start = text.indexOf('\n') + 1;
  const lines = source.split('\n');
  const startOf = (index) => lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, start);

  /** Other lines in place of these. */
  function replace(index, count, next) {
    const isAll = lines.every((line, at) => (at >= index && at < index + count) || !line.trim());
    if (!next.length && isAll) return [{ from: 0, to: length, insert: '' }];
    const begin = startOf(index);
    const end = startOf(index + count) - 1;
    if (next.length) return [{ from: begin, to: end, insert: next.join('\n') }];
    return index + count < lines.length ? [{ from: begin, to: end + 1, insert: '' }] : [{ from: begin - 1, to: end, insert: '' }];
  }

  const at = lines.findIndex((line) => PROPERTY.exec(line.trimEnd())?.[1].toLowerCase() === key.toLowerCase());
  if (at < 0) {
    const end = start + source.length;
    return from ? null : to ? [{ from: end, to: end, insert: `${source ? '\n' : ''}${key}: ${written(to)}${source ? '' : '\n'}` }] : [];
  }
  const [, name, raw = ''] = PROPERTY.exec(lines[at].trimEnd());

  /** The list with the new value in the place of the old one, or null. A value is not in a list twice. */
  function changed(values) {
    const index = values.findIndex((value) => shorten(value) === from);
    if (from && index < 0) return null;
    if (!from) return values.length ? null : [to];
    return values.map((value, i) => (i === index ? to : value)).filter((value, i) => value && (i === index ? !values.some((one, j) => j !== i && nameKey(one) === nameKey(to)) : true));
  }

  if (/^\[.*\]$/.test(raw)) {
    const values = changed(raw.slice(1, -1).split(',').map((one) => unquote(one.trim())).filter(Boolean));
    return values && (from || to ? replace(at, 1, values.length ? listed(name, values) : []) : []);
  }
  if (raw) {
    if (shorten(unquote(raw)) !== from) return null;
    return replace(at, 1, to ? [`${name}: ${written(to)}`] : []);
  }
  let count = 1;
  while (/^\s+-\s+/.test(lines[at + count] ?? '')) count += 1;
  if (count === 1) return from ? null : to ? replace(at, 1, [`${name}: ${written(to)}`]) : [];
  const items = lines.slice(at + 1, at + count).map((line) => /^(\s+-\s+)(.*)$/.exec(line.trimEnd()));
  const values = changed(items.map((item) => unquote(item[2])));
  if (!values) return null;
  return replace(at, count, values.length ? [`${name}:`, ...values.map((value) => `${items[0][1]}${written(value)}`)] : []);
}


/* The board: stars in columns by the value of one property. */

export const MAX_LANES = 40;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

/** Compares two values: numbers as numbers, the rest as text. Empty ones go last either way. */
export function compareValues(a, b) {
  const [x, y] = [a, b].map((value) => (Array.isArray(value) ? value.join(', ') : value ?? ''));
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
  if (NUMBER.test(x) && NUMBER.test(y)) return Number(x) - Number(y);
  return x.localeCompare(y, 'en', { numeric: true, sensitivity: 'base' });
}

/** The values a star has for a property: none, one, or those of a list. */
export const valuesOf = (star, key) => [star.properties[key] ?? ''].flat().filter(Boolean);

/**
 * The columns of a board. Every value any star has is one, also when the filter leaves nothing in it, and so is every
 * name in `order`, which come first. "Done" and "done" are one column, with the name that is used most. A star with a
 * list is in the column of each of its values. `more` is how many values have no column, when there are too many.
 */
export function lanesOf(stars, key, { order = [], shown = stars } = {}) {
  const found = new Map(); // the value without minding capitals → { count, names }
  for (const star of stars) {
    for (const value of new Set(valuesOf(star, key))) {
      const id = nameKey(value);
      if (!found.has(id)) found.set(id, { count: 0, names: new Map() });
      const lane = found.get(id);
      lane.count += 1;
      lane.names.set(value, (lane.names.get(value) ?? 0) + 1);
    }
  }
  const label = (id) => [...found.get(id).names].sort((a, b) => b[1] - a[1])[0][0];
  const first = new Map(order.map((name) => [nameKey(name), name]));
  const rest = [...found.keys()].filter((id) => !first.has(id)).sort((a, b) => found.get(b).count - found.get(a).count);
  const kept = rest.slice(0, Math.max(0, MAX_LANES - first.size)).map((id) => [id, label(id)]).sort((a, b) => compareValues(a[1], b[1]));
  const lanes = [...[...first].map(([id, name]) => [id, found.has(id) ? label(id) : name]), ...kept]
    .map(([id, name]) => ({ id, name, total: found.get(id)?.count ?? 0, stars: [] }));
  const byId = new Map(lanes.map((lane) => [lane.id, lane]));
  const without = [];
  for (const star of shown) {
    const values = valuesOf(star, key);
    if (!values.length) without.push(star);
    for (const id of new Set(values.map(nameKey))) byId.get(id)?.stars.push(star);
  }
  return { lanes, without, more: rest.length - kept.length };
}
