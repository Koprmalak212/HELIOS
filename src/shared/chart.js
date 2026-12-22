// Charts in a note: what a chart block says, and the numbers in it. They come from CSV or JSON in the block itself,
// from a table in the same note, or from what the stars of the galaxy have in common. chart-draw.js draws them.
import { SourceError } from './formula.js';
import { numberText, SERIES } from './plot.js';
import { tr } from './i18n.js';

export const TYPES = ['bar', 'line', 'scatter', 'pie'];
const MOST_SERIES = SERIES.length;
const MOST_ROWS = 2000;
export const MOST_BARS = 60;
/** Groups in a chart of the galaxy. The smaller ones together are one more. */
const MOST_GROUPS = 12;
const fail = (message) => { throw new SourceError(message); };

/* Reading the source */

const OPTIONS = ['type', 'title', 'x', 'y', 'data', 'by', 'tag', 'sector'];
const OPTION = new RegExp(`^\\s*(${OPTIONS.join('|')})\\s*:\\s*(.*?)\\s*$`, 'i');

/** A number as people write it: "1,234.5", "1.234,5", "€ 12", "45%". Null when it is not one. */
export function readNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let text = String(raw ?? '').replace(/[\s  ]|[€$£¥%]/g, '').replace(/−/g, '-');
  const [comma, dot] = [text.lastIndexOf(','), text.lastIndexOf('.')];
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  else if (comma >= 0) text = /^[+-]?\d{1,3}(,\d{3})+$/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.');
  return /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(text) ? Number(text) : null;
}

/** Rows of cells from CSV, with commas, semicolons or tabs between them. A cell in "quotes" can have those in it. */
export function readCsv(text) {
  const first = text.split('\n', 1)[0].replace(/"[^"]*"/g, '');
  const mark = ['\t', ';', ','].find((one) => first.includes(one)) ?? ',';
  const rows = [['']];
  let isQuoted = false;
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at];
    const row = rows.at(-1);
    if (isQuoted) {
      if (letter === '"' && text[at + 1] === '"') {
        row[row.length - 1] += '"';
        at += 1;
      } else if (letter === '"') isQuoted = false;
      else row[row.length - 1] += letter;
    } else if (letter === '"' && !row.at(-1).trim()) {
      isQuoted = true;
      row[row.length - 1] = '';
    } else if (letter === mark) row.push('');
    else if (letter === '\n') rows.push(['']);
    else row[row.length - 1] += letter;
  }
  return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

/** The same from JSON: [{ month: "Jan", sales: 3 }], [["Jan", 3]], { Jan: 3 } or { labels, series }. */
function readJson(text, options) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    fail(tr`The JSON is not right: ${error.message.replace(/^JSON\.parse: /, '')}.`);
  }
  if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
    // { "type": "pie", "data": […] }: options and numbers in one. { "x": 3, "y": 4 } is only numbers.
    for (const name of OPTIONS) if (typeof data[name] === 'string') options[name] ??= data[name];
    if (Array.isArray(data.labels) && Array.isArray(data.series)) {
      return [['', ...data.series.map((one, i) => String(one?.name ?? tr`Series ${i + 1}`))],
        ...data.labels.map((name, i) => [name, ...data.series.map((one) => (one?.values ?? one?.data)?.[i])])];
    }
    data = data.data ?? Object.entries(data).filter(([, value]) => typeof value === 'number');
    if (!Array.isArray(data) && data !== null && typeof data === 'object') data = Object.entries(data);
  }
  if (!Array.isArray(data) || !data.length) return fail(tr`The JSON should be a list, such as [{"month": "Jan", "sales": 3}].`);
  if (Array.isArray(data[0])) return data.map((row) => (Array.isArray(row) ? row : [row]));
  if (typeof data[0] === 'object' && data[0] !== null) {
    const names = [...new Set(data.flatMap((row) => Object.keys(row ?? {})))];
    return [names, ...data.map((row) => names.map((name) => row?.[name]))];
  }
  return data.map((value, i) => [String(i + 1), value]);
}

/**
 * What a chart block says: its options, and its rows of cells unless they come from elsewhere. Options are lines such as
 * "type: bar" at the top. Throws a SourceError that says what is wrong.
 */
export function readChart(source) {
  const options = {};
  const lines = source.split('\n');
  while (lines.length) {
    const match = OPTION.exec(lines[0]);
    if (match) options[match[1].toLowerCase()] = match[2];
    else if (lines[0].trim() && !/^\s*-{3,}\s*$/.test(lines[0])) break;
    lines.shift();
  }
  const body = lines.join('\n').trim();
  const rows = !body ? null : /^[[{]/.test(body) ? readJson(body, options) : readCsv(body);
  const type = (options.type || 'bar').toLowerCase().replace(/^(columns?|bars)$/, 'bar').replace(/^(lines|area)$/, 'line').replace(/^(points?|dots)$/, 'scatter').replace(/^(donut|doughnut)$/, 'pie');
  if (!TYPES.includes(type)) fail(tr`“${options.type}” is not a type of chart. Choose bar, line, scatter or pie.`);
  const data = options.data?.toLowerCase() ?? '';
  if (rows && data) fail(tr`This chart has rows of its own and a “data:” line. Keep one of the two.`);
  if (!rows && !data) fail(tr`Write rows such as “Jan, 12” under the options, or “data: table” for the first table in this star.`);
  if (data && !/^(table\b|stars$)/.test(data)) fail(tr`“data: ${options.data}” is not known. Use “data: table” or “data: stars”.`);
  return { ...options, type, rows, from: rows ? 'rows' : data === 'stars' ? 'stars' : 'table' };
}

/** The table that "data: table", "data: table 2" or "data: table Costs" means. `tables` is [{ heading, rows }]. */
export function tableFor(chart, tables) {
  const which = chart.data.replace(/^table\s*/i, '').trim();
  if (!tables?.length) return fail(tr`There is no table in this star.`);
  if (!which) return tables[0].rows;
  if (/^\d+$/.test(which)) return tables[Number(which) - 1]?.rows ?? fail(tr`There is no table ${which} in this star. It has ${tables.length}.`);
  return tables.find((one) => one.heading?.toLowerCase() === which.toLowerCase())?.rows ?? fail(tr`There is no table under a heading “${which}” in this star.`);
}

/**
 * Rows that count stars: per status, per tag, per sector or per value of any other property. `stars` is what
 * GET /properties gives, { sectorId, tags, properties }, and sectorName(id) the name of a sector.
 */
export function starRows(chart, stars, sectorName = () => null) {
  const by = (chart.by || 'status').toLowerCase();
  const tag = chart.tag?.replace(/^#/, '').toLowerCase();
  const counts = new Map(); // what it is called in lower case → { name, count }
  const valuesOf = (star) => {
    if (/^tags?$/.test(by)) return star.tags.map((one) => `#${one}`);
    if (/^sectors?$/.test(by)) return [sectorName(star.sectorId) ?? tr`No sector`];
    const value = Object.entries(star.properties).find(([name]) => name.toLowerCase() === by)?.[1];
    return [value].flat().filter((one) => one !== undefined && one !== null && one !== '').map(String);
  };
  for (const star of stars) {
    if (tag && !star.tags.some((one) => one.toLowerCase() === tag || one.toLowerCase().startsWith(`${tag}/`))) continue;
    if (chart.sector && sectorName(star.sectorId)?.toLowerCase() !== chart.sector.toLowerCase()) continue;
    const own = new Set();
    for (const name of valuesOf(star)) {
      const key = name.toLowerCase();
      if (own.has(key)) continue;
      own.add(key);
      if (!counts.has(key)) counts.set(key, { name, count: 0 });
      counts.get(key).count += 1;
    }
  }
  if (!counts.size) {
    const where = tag || chart.sector ? ' here' : '';
    fail(/^(tags?|sectors?)$/.test(by) ? tr`There are no stars to count${where}.` : tr`No star${where} has the property “${chart.by || 'status'}”. Give stars one, between two lines of --- at the top: “${chart.by || 'status'}: done”.`);
  }
  const sorted = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en', { numeric: true }));
  const rest = sorted.slice(MOST_GROUPS);
  const rows = sorted.slice(0, MOST_GROUPS).map(({ name, count }) => [name, count]);
  if (rest.length) rows.push([tr`${rest.length} others`, rest.reduce((sum, { count }) => sum + count, 0)]);
  return [[chart.by || 'status', tr`Stars`], ...rows];
}

/* From rows to series */

/**
 * The numbers of a chart: { type, title, names, series: [{ name, values }], xs, first }. `names` stand along the axis,
 * `first` says what they are, and `xs` are the places from left to right in a scatter chart, as numbers.
 */
export function seriesOf(chart, rows) {
  if (rows.length > MOST_ROWS) fail(tr`A chart can have ${MOST_ROWS.toLocaleString('en')} rows at most. This one has ${rows.length.toLocaleString('en')}.`);
  const width = Math.max(...rows.map((row) => row.length));
  if (width < 2) fail(tr`Each row needs a name and a number, such as “Jan, 12”.`);
  const isHead = rows.length > 1 && rows[0].length > 1 && rows[0].slice(1).every((cell) => readNumber(cell) === null);
  const head = isHead ? rows[0].map((cell) => String(cell ?? '')) : Array.from({ length: width }, (_, i) => (i ? (width > 2 ? tr`Series ${i}` : chart.title || tr`Value`) : ''));
  while (head.length < width) head.push(tr`Series ${head.length}`);
  const body = rows.slice(isHead ? 1 : 0);
  const column = (name) => {
    const at = head.findIndex((one) => one.trim().toLowerCase() === name.trim().toLowerCase());
    return at >= 0 ? at : fail(tr`There is no column “${name.trim()}”. There are: ${head.filter(Boolean).join(', ')}.`);
  };
  const first = chart.x ? column(chart.x) : 0;
  const isNumeric = (at) => body.some((row) => readNumber(row[at]) !== null);
  const wanted = chart.y ? chart.y.split(',').filter((name) => name.trim()).map(column) : head.map((_, at) => at).filter((at) => at !== first && isNumeric(at));
  if (!wanted.length) fail(tr`There are no numbers in it. Each row needs a name and a number, such as “Jan, 12”.`);
  const wrong = wanted.find((at) => !isNumeric(at));
  if (wrong !== undefined) fail(tr`There are no numbers in the column “${head[wrong]}”.`);
  if (wanted.length > MOST_SERIES) fail(tr`A chart can have ${MOST_SERIES} series at most. Choose them with a line such as “y: ${head[wanted[0]]}, ${head[wanted[1]]}”.`);
  const { type } = chart;
  const series = wanted.slice(0, type === 'pie' ? 1 : MOST_SERIES).map((at) => ({ name: head[at] || tr`Value`, values: body.map((row) => readNumber(row[at])) }));
  const xs = type === 'scatter' ? body.map((row) => readNumber(row[first])) : null;
  if (xs && !xs.some((x) => x !== null)) fail(tr`A scatter chart needs numbers in its first column${head[first] ? `, “${head[first]}”` : ''}.`);
  if (type === 'pie' && series[0].values.some((value) => value < 0)) fail(tr`A pie cannot show numbers below zero. Choose “type: bar”.`);
  if (type === 'pie' && !series[0].values.some((value) => value > 0)) fail(tr`All numbers in this pie are zero.`);
  if (type === 'bar' && body.length > MOST_BARS) fail(tr`Bars for ${body.length} rows are too thin to see. Choose “type: line”.`);
  return { type, title: chart.title ?? '', names: body.map((row) => String(row[first] ?? '')), series, xs, first: head[first] };
}

/** The same as a table, so that no number is only in a picture. */
export const tableOf = ({ names, series, first }) => ({
  head: [first || tr`Name`, ...series.map((one) => one.name)], rows: names.map((name, i) => [name, ...series.map(({ values }) => numberText(values[i]))]),
});
