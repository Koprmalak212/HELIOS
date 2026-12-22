// Formatting in the editor: the commands of the toolbar, the keys and the / menu. Each change is worked out from the
// state alone, so it can be tested without a page.
import { startCompletion } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { EditorSelection } from '@codemirror/state';
import { dayIn, isTaskLine, QUICK_DAYS, repeatIn } from '../../../shared/tasks.js';
import { tr } from '../../../shared/i18n.js';

/* Marks around words: **bold**, *italic*, ~~strikethrough~~, `code` */

const RUN = 3;
function runBefore(state, pos, character) {
  let n = 0;
  while (n < RUN && pos - n > 0 && state.sliceDoc(pos - n - 1, pos - n) === character) n += 1;
  return n;
}
function runAfter(state, pos, character) {
  let n = 0;
  while (n < RUN && state.sliceDoc(pos + n, pos + n + 1) === character) n += 1;
  return n;
}
const runStart = (text, character) => text.slice(0, RUN).match(new RegExp(`^\\${character}*`))[0].length;
const runEnd = (text, character) => text.slice(-RUN).match(new RegExp(`\\${character}*$`))[0].length;

/** One * is italic and two are bold, so ***word*** is both. */
const isMarked = (before, after, mark) => (mark === '*' ? before % 2 === 1 && after % 2 === 1 : before >= mark.length && after >= mark.length);

/** Puts the mark around each selection, or takes it away when it is there. A cursor in a word takes the word. */
export function toggleWrap(state, mark) {
  const n = mark.length;
  const [character] = mark;
  return state.changeByRange((range) => {
    let { from, to } = range;
    if (range.empty) {
      const word = state.wordAt(from);
      if (word) ({ from, to } = word);
    }
    const moved = (shift) => (range.empty ? EditorSelection.cursor(range.from + shift) : EditorSelection.range(from + shift, to + shift));
    if (isMarked(runBefore(state, from, character), runAfter(state, to, character), mark)) {
      return { changes: [{ from: from - n, to: from }, { from: to, to: to + n }], range: moved(-n) };
    }
    const inside = state.sliceDoc(from, to);
    if (!range.empty && inside.length > 2 * n && isMarked(runStart(inside, character), runEnd(inside, character), mark)) {
      return { changes: [{ from, to: from + n }, { from: to - n, to }], range: EditorSelection.range(from, to - 2 * n) };
    }
    return { changes: [{ from, insert: mark }, { from: to, insert: mark }], range: moved(n) };
  });
}

/* Marks before lines: headings, lists, tasks and quotes */

const KINDS = {
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [`h${level}`, { prefix: `${'#'.repeat(level)} `, is: new RegExp(`^#{${level}} `) }])),
  bullet: { prefix: '- ', is: /^[-*+]\s+(?!\[[ xX]\]\s)/ },
  number: { prefix: (i) => `${i + 1}. `, is: /^\d+[.)]\s/ },
  task: { prefix: '- [ ] ', is: /^[-*+]\s+\[[ xX]\]\s/ },
  quote: { prefix: '> ', is: /^>/ },
};
const START = /^(\s*)(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

/** The lines with text in the selection. A line where a selection only starts does not count. */
function linesOf(state) {
  const { doc } = state;
  const numbers = new Set();
  for (const range of state.selection.ranges) {
    const first = doc.lineAt(range.from).number;
    let last = doc.lineAt(range.to).number;
    if (last > first && range.to === doc.line(last).from) last -= 1;
    for (let n = first; n <= last; n += 1) if (doc.line(n).text.trim()) numbers.add(n);
  }
  return numbers.size ? [...numbers].sort((a, b) => a - b).map((n) => doc.line(n)) : [doc.lineAt(state.selection.main.head)];
}

/** Gives the lines this start, in place of the one they have. When all of them have it, it comes off. */
export function toggleLines(state, kind) {
  const { prefix, is } = KINDS[kind];
  const lines = linesOf(state).map((line) => {
    const [, indent, old = ''] = START.exec(line.text);
    return { at: line.from + indent.length, old };
  });
  const isAll = lines.every(({ old }) => is.test(old));
  const changes = state.changes(lines.map(({ at, old }, i) => ({ from: at, to: at + old.length, insert: isAll ? '' : typeof prefix === 'function' ? prefix(i) : prefix })));
  // A selection keeps the whole of its lines, with their new starts.
  const ranges = state.selection.ranges.map((range) => {
    if (range.empty) return EditorSelection.cursor(changes.mapPos(range.head, 1));
    const isForward = range.anchor < range.head;
    return EditorSelection.range(changes.mapPos(range.anchor, isForward ? -1 : 1), changes.mapPos(range.head, isForward ? 1 : -1));
  });
  return { changes, selection: EditorSelection.create(ranges, state.selection.mainIndex) };
}

/** H1, H2, H3, and then no heading again, as from H4 to H6. */
export function nextHeading(state) {
  const line = state.doc.lineAt(state.selection.main.head);
  const level = /^\s*(#{1,6})\s/.exec(line.text)?.[1].length ?? 0;
  return toggleLines(state, level >= 3 ? `h${level}` : `h${level + 1}`);
}

/** Gives the task on this line a day, or another one. A line that is no task yet becomes one. */
export function setDue(state, due) {
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  const day = dayIn(line.text);
  const [, indent, old = ''] = START.exec(line.text);
  const start = line.from + indent.length;
  const box = isTaskLine(line.text) ? old : KINDS.task.prefix;
  const changes = box === old ? [] : [{ from: start, to: start + old.length, insert: box }];
  const shift = box.length - old.length;
  if (day) {
    const at = line.from + line.text.indexOf(day.due, day.from);
    return { changes: [...changes, { from: at, to: at + due.length, insert: due }], selection: EditorSelection.cursor(Math.max(start, head) + shift) };
  }
  // The cursor stays after the words, so that you can go on with them.
  const end = Math.max(line.from + line.text.trimEnd().length, start + old.length);
  return { changes: [...changes, { from: end, to: line.to, insert: ` 📅 ${due}` }], selection: EditorSelection.cursor(end + shift) };
}

/** Makes the task on this line come back. What it says about that is selected, to change it: "every week". */
export function setRepeat(state) {
  const { doc, selection: { main } } = state;
  const line = doc.lineAt(main.head);
  const has = repeatIn(line.text);
  const select = (at, rule) => EditorSelection.range(at, at + rule.length);
  if (has) return { selection: select(line.from + has.to - has.rule.length, has.rule) };
  const [, indent, old = ''] = START.exec(line.text);
  const start = line.from + indent.length;
  const box = isTaskLine(line.text) ? old : KINDS.task.prefix;
  // The day goes last, as the Tasks plugin wants it.
  const day = dayIn(line.text);
  const at = day ? line.from + day.from : Math.max(line.from + line.text.trimEnd().length, start + old.length);
  const changes = [...(box === old ? [] : [{ from: start, to: start + old.length, insert: box }]), { from: at, insert: ' 🔁 every week' }];
  return { changes, selection: select(at + box.length - old.length + ' 🔁 '.length, 'every week') };
}

/* Blocks on lines of their own */

const BLOCKS = {
  divider: { text: '---' },
  code: { text: '```\n\n```', caret: 4 },
  table: { text: '| Column | Column |\n| --- | --- |\n|  |  |', select: [2, 8] },
  callout: { text: '> [!note] Title\n> Text', select: [10, 15] },
  math: { text: '$$\n\n$$', caret: 3 },
  diagram: { text: '```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```', select: [28, 33] },
  graph: { text: 'graph: y = sin(x), x from -10 to 10', select: [11, 17] },
  sum: { text: '2 + 3 * 4 =', select: [0, 9] },
  chart: { text: '```chart\ntype: bar\ntitle: Title\nJan, 12\nFeb, 30\nMar, 22\n```', select: [26, 31] },
  query: { text: '```dataview\nTABLE file.mtime AS "Changed"\nSORT file.mtime DESC\nLIMIT 10\n```', select: [18, 28] },
};

/** A block below the line with the cursor, or in its place when it is empty, with an empty line around it. */
export function insertBlock(state, kind) {
  const { doc, selection: { main } } = state;
  if (kind === 'code' && !main.empty) {
    const open = main.from === doc.lineAt(main.from).from ? '```\n' : '\n```\n';
    const close = main.to === doc.lineAt(main.to).to ? '\n```' : '\n```\n';
    return {
      changes: [{ from: main.from, insert: open }, { from: main.to, insert: close }],
      selection: EditorSelection.range(main.from + open.length, main.to + open.length),
    };
  }
  const block = BLOCKS[kind];
  const line = doc.lineAt(main.head);
  const isEmpty = !line.text.trim();
  const above = line.number > 1 ? doc.line(line.number - 1) : null;
  const below = line.number < doc.lines ? doc.line(line.number + 1) : null;
  // "---" right under a line of text would make that line a heading.
  const before = isEmpty ? (above?.text.trim() ? '\n' : '') : '\n\n';
  const after = !below || below.text.trim() ? '\n' : '';
  const from = isEmpty ? line.from : line.to;
  const insert = before + block.text + after;
  const start = from + before.length;
  let selection;
  if (block.select) selection = EditorSelection.range(start + block.select[0], start + block.select[1]);
  else selection = EditorSelection.cursor(block.caret === undefined ? from + insert.length : start + block.caret);
  return { changes: { from, to: isEmpty ? line.to : from, insert }, selection };
}

/** Text in place of the selection. */
export const insertText = (state, text) => state.replaceSelection(text);

/** [[ and ]] around the selection, or empty ones to type a title in. */
export function wrapLink(state) {
  const { main } = state.selection;
  const words = state.sliceDoc(main.from, main.to);
  if (main.empty || words.includes('\n')) return { changes: { from: main.head, insert: '[[]]' }, selection: EditorSelection.cursor(main.head + 2) };
  return { changes: { from: main.from, to: main.to, insert: `[[${words}]]` }, selection: EditorSelection.cursor(main.from + words.length + 4) };
}

/* Commands for the toolbar, the keys and the menu. view.focus() keeps the cursor in the text. */

const change = (make) => (view) => {
  view.dispatch(make(view.state), { scrollIntoView: true, userEvent: 'input.format' });
  view.focus();
  return true;
};

export const commands = {
  bold: change((state) => toggleWrap(state, '**')),
  italic: change((state) => toggleWrap(state, '*')),
  strike: change((state) => toggleWrap(state, '~~')),
  code: change((state) => toggleWrap(state, '`')),
  heading: change(nextHeading),
  ...Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, change((state) => toggleLines(state, kind))])),
  codeBlock: change((state) => insertBlock(state, 'code')),
  divider: change((state) => insertBlock(state, 'divider')),
  table: change((state) => insertBlock(state, 'table')),
  ...Object.fromEntries(['callout', 'math', 'diagram', 'graph', 'sum', 'chart', 'query'].map((kind) => [kind, change((state) => insertBlock(state, kind))])),
  link(view) {
    const isEmpty = view.state.selection.main.empty;
    change(wrapLink)(view);
    if (isEmpty) startCompletion(view);
    return true;
  },
  embed(view) {
    const { head } = view.state.selection.main;
    change(() => ({ changes: { from: head, insert: '![[]]' }, selection: EditorSelection.cursor(head + 3) }))(view);
    startCompletion(view);
    return true;
  },
};

/* The / menu */

const ITEMS = [
  { label: tr`Heading 1`, hint: '#', keys: ['h1', 'title'], run: commands.h1 },
  { label: tr`Heading 2`, hint: '##', keys: ['h2', 'subtitle'], run: commands.h2 },
  { label: tr`Heading 3`, hint: '###', keys: ['h3'], run: commands.h3 },
  { label: tr`Bulleted list`, hint: '-', keys: ['bullet', 'unordered', 'ul'], run: commands.bullet },
  { label: tr`Numbered list`, hint: '1.', keys: ['ordered', 'ol'], run: commands.number },
  { label: tr`Task`, hint: '- [ ]', keys: ['checkbox', 'to-do'], run: commands.task },
  { label: tr`Due day…`, hint: '📅', keys: ['due', 'deadline', 'reminder'], run: (view, tools) => tools.chooseDay((due) => change((state) => setDue(state, due))(view)) },
  ...QUICK_DAYS.map(([, dayOf, label]) => ({ label, hint: '📅', keys: ['next'], isExtra: true, run: (view, tools) => change((state) => setDue(state, dayOf(tools.today())))(view) })),
  { label: tr`Repeat`, hint: tr`🔁 every week`, keys: ['recurring', 'recurrence', 'every', 'again'], run: change(setRepeat) },
  { label: tr`Quote`, hint: '>', keys: ['blockquote', 'citation'], run: commands.quote },
  { label: tr`Code block`, hint: '```', keys: ['fence', 'snippet'], run: commands.codeBlock },
  { label: tr`Divider`, hint: '---', keys: ['line', 'rule', 'hr', 'separator'], run: commands.divider },
  { label: tr`Table`, hint: '| |', keys: ['grid', 'columns'], run: commands.table },
  { label: tr`Callout`, hint: '> [!note]', keys: ['note', 'tip', 'warning', 'info', 'admonition'], run: commands.callout },
  { label: tr`Math`, hint: '$$', keys: ['equation', 'latex', 'tex', 'katex', 'chemistry'], run: commands.math },
  { label: tr`Diagram`, hint: 'mermaid', keys: ['mermaid', 'flowchart', 'sequence', 'mindmap', 'gantt', 'timeline'], run: commands.diagram },
  { label: tr`Graph`, hint: 'y = f(x)', keys: ['function', 'plot', 'formula'], run: commands.graph },
  { label: tr`Calculation`, hint: '2 + 3 =', keys: ['sum', 'calculator', 'answer'], run: commands.sum },
  { label: tr`Chart`, hint: tr`bar, line, pie`, keys: ['bar', 'line', 'pie', 'scatter', 'data', 'csv'], run: commands.chart },
  { label: tr`List of stars`, hint: 'dataview', keys: ['dataview', 'query', 'table', 'stars'], run: commands.query },
  { label: tr`Link to a star`, hint: '[[ ]]', keys: ['wiki', 'star'], run: commands.link },
  { label: tr`Embed a star`, hint: '![[ ]]', keys: ['star', 'transclude', 'include', 'show'], run: commands.embed },
  { label: tr`Today’s date`, hint: 'YYYY-MM-DD', keys: ['date', 'day'], run: (view, tools) => change((state) => insertText(state, tools.today()))(view) },
  { label: tr`Template…`, hint: tr`from this galaxy`, keys: ['template', 'snippet'], run: (view, tools) => tools.chooseTemplate() },
  { label: tr`Picture or file`, hint: tr`from your device`, keys: ['image', 'photo', 'upload', 'file', 'pdf', 'attachment', 'audio', 'sound', 'document'], run: (view, tools) => tools.choosePictures(), needsPictures: true },
];

/** The / that opens the menu: at the start of a line or after a space, with letters or digits after it. */
export function slashMatch(before) {
  const match = /(?:^|\s)\/([\p{L}\p{N}]*)$/u.exec(before);
  return match ? { from: match.index + match[0].length - match[1].length - 1, words: match[1].toLowerCase() } : null;
}

/** The menu items that fit what was typed after the /, and then the templates with a name like it. */
export function slashItems(words, { canAddPictures = false, templates = () => [] } = {}) {
  const found = ITEMS.filter((item) => (words || !item.isExtra) && (canAddPictures || !item.needsPictures)
    && (!words || item.label.toLowerCase().includes(words) || item.keys.some((key) => key.startsWith(words))));
  if (!words) return found;
  return [...found, ...templates().filter(({ name }) => name.toLowerCase().includes(words)).map((template) => ({ label: template.name, hint: 'template', run: (view, tools) => tools.addTemplate(template) }))];
}

/** The source of the / menu, for the autocompletion of the editor. */
export function slashMenu(tools) {
  return (context) => {
    const line = context.state.doc.lineAt(context.pos);
    const found = slashMatch(context.state.sliceDoc(line.from, context.pos));
    if (!found || /Code|Comment|Math/.test(syntaxTree(context.state).resolveInner(context.pos, -1).name)) return null;
    const items = slashItems(found.words, tools);
    if (!items.length) return null;
    const from = line.from + found.from;
    return {
      from,
      filter: false,
      options: items.map((item) => ({
        label: item.label,
        detail: item.hint,
        apply(view, completion, start, end) {
          view.dispatch({ changes: { from, to: end }, userEvent: 'delete.menu' });
          item.run(view, tools);
        },
      })),
    };
  };
}
