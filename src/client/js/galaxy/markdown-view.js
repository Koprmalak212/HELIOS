import { CALLOUT_ICONS, toneOf } from '../../../shared/callouts.js';
import { embedState, render, renderWords, sectionOf } from '../../../shared/markdown.js';
import { AUDIO_KINDS, KIND_NAMES } from '../../../shared/picture-files.js';
import { nameKey, tagPath } from '../../../shared/syntax.js';
import { h, s } from '../dom.js';
import { dueChip } from '../due.js';
import { todayIn } from '../format.js';
import { icon } from '../ui.js';
import { drawnBlock } from './blocks.js';
import { tr } from '../../../shared/i18n.js';

/** Stars shown inside one page at most. The rest are links. */
const MOST_EMBEDS = 50;

function starLink(space, star, { target, heading }, children) {
  // [[#Heading]] is a place in the note itself.
  const id = target ? space.names.resolve(target, star.sectorId) : star.id;
  if (id) return h('a', { class: 'star-link internal-link', href: `${space.starPath(id)}${heading ? `#${encodeURIComponent(heading)}` : ''}` }, children);
  if (!space.mayEdit) return h('span', { class: 'star-link missing', title: tr`This star does not exist yet` }, children);
  return h('button', {
    type: 'button', class: 'star-link missing', title: tr`This star does not exist yet. Click to light it.`, onclick: () => space.follow(target, star.id),
  }, children);
}

/** The answer of a sum, after the line it is of. Nothing for a line that has no answer, such as "a = 2". */
export const answerNode = ({ attrs: { isExtra }, children }) => (children.length ? [' ', h('span', { class: `answer${isExtra ? ' extra' : ''}` }, isExtra && '= ', children)] : []);

const calloutIcon = (tone) => s('svg', {
  class: 'icon', viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, CALLOUT_ICONS[tone].map((d) => s('path', { d })));

/**
 * What a page keeps while it is drawn again: which callouts are open, and the diagrams and charts that stayed the same,
 * with how far somebody zoomed in. Call begin() before each drawing.
 */
/**
 * A file in a note: its name opens a PDF or a sound in the browser, and saves a Word, Excel or PowerPoint document; the
 * arrow saves any of them under that name. Sound also plays right here.
 */
function fileCard(space, { name, kind, label }) {
  const src = `/api${space.path}/pictures/${name}`;
  const isSound = AUDIO_KINDS.includes(kind);
  const save = { href: `${src}?download=1`, download: label };
  return h('span', { class: 'file-card' },
    h('span', { class: 'file-row' },
      icon(isSound ? 'sound' : 'file', 20),
      h('span', { class: 'file-text' },
        h('a', { class: 'file-name', ...kind === 'pdf' || isSound ? { href: src, target: '_blank', rel: 'noopener' } : save }, label),
        h('span', { class: 'file-kind' }, isSound ? tr`${KIND_NAMES[kind]} sound` : kind === 'pdf' ? tr`PDF · opens in a new tab` : tr`${KIND_NAMES[kind]} · saved to your device`)),
      h('a', { class: 'button text square', ...save, title: tr`Save`, 'aria-label': tr`Save “${label}”` }, icon('download', 18))),
    isSound && h('audio', { controls: true, preload: 'metadata', src, 'aria-label': label }));
}

export function pageMemory() {
  let before = new Map();
  let now = new Map();
  const folds = new Map();
  let seen = new Map();
  return {
    begin() {
      [before, now, seen] = [now, new Map(), new Map()];
    },
    /** The node that was made for `key` in the last drawing, or a new one. */
    keep(key, make) {
      const node = before.get(key)?.shift() ?? make();
      if (!now.has(key)) now.set(key, []);
      now.get(key).push(node);
      return node;
    },
    /** Whether a callout is open, and what to call when that changes. */
    fold(key, isOpen) {
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      const own = `${key} ${count}`;
      return { isOpen: folds.get(own) ?? isOpen, set: (value) => folds.set(own, value) };
    },
  };
}

/** Turns the nodes of a note into elements. See showMarkdown(). */
function builder(space, star, { toggle, setNumber, memory = pageMemory(), own = null, inside = null, isPlain = false } = {}) {
  // The stars around this text, from the page inwards.
  const chain = inside?.chain ?? [`${star.id}#`];
  const budget = inside?.budget ?? { left: MOST_EMBEDS };

  /** ![[Star]]: the star itself, to read, with a link to it. */
  function embed(attrs, children) {
    const { target, heading } = attrs;
    const id = target ? space.names.resolve(target, star.sectorId) : star.id;
    const link = () => starLink(space, star, attrs, children);
    if (!id) return h('p', {}, link());
    const key = `${id}#${nameKey(heading)}`;
    const state = embedState(chain, key);
    if (state === 'around') return h('p', { class: 'embed-stop' }, link(), h('span', { class: 'quiet' }, tr` is around this text already, so it is not shown again.`));
    if (state === 'deep' || budget.left < 1) return h('p', {}, link());
    budget.left -= 1;

    const shown = space.star(id);
    const words = h('div', { class: 'embed-text' });
    const fill = (text) => {
      const nodes = render(text);
      const part = heading ? sectionOf(nodes, heading) : nodes;
      if (!part) words.replaceChildren(h('p', { class: 'quiet' }, tr`There is no heading “${heading.replace(/^\^/, '')}” in this star.`));
      else if (!part.length) words.replaceChildren(h('p', { class: 'quiet' }, tr`There is no text in this star yet.`));
      else words.replaceChildren(...part.map(builder(space, shown, { memory, own, isPlain, inside: { chain: [...chain, key], budget } })).flat(Infinity));
    };
    const here = own?.id === id ? own.text : space.texts.get(id);
    if (here !== null) fill(here);
    else {
      words.append(h('p', { class: 'quiet' }, tr`Loading…`));
      space.texts.load(id).then(fill, (error) => words.replaceChildren(h('p', { class: 'quiet' }, error.message)));
    }
    const name = [shown.title, heading.replace(/^\^.*/, '')].filter(Boolean).join(' › ');
    return h('section', { class: 'embed', 'aria-label': name },
      h('p', { class: 'embed-title' }, h('a', { href: `${space.starPath(id)}${heading ? `#${encodeURIComponent(heading)}` : ''}` }, name)), words);
  }

  function callout({ attrs, title, children }) {
    const tone = toneOf(attrs.kind);
    const head = [calloutIcon(tone), h('span', {}, title.map(build))];
    const body = children.length > 0 && h('div', { class: 'callout-text callout-content' }, children.map(build));
    if (!attrs.fold) return h('div', { class: 'callout', 'data-tone': tone, 'data-callout': attrs.kind }, h('p', { class: 'callout-title' }, head), body);
    const fold = memory.fold(`${attrs.kind} ${JSON.stringify(title)}`, attrs.fold === 'open');
    return h('details', { class: 'callout', 'data-tone': tone, 'data-callout': attrs.kind, open: fold.isOpen, ontoggle: (event) => fold.set(event.currentTarget.open) },
      h('summary', { class: 'callout-title' }, head), body);
  }

  /** A board of the Kanban plugin: its lanes next to each other, and the archive folded away below. */
  function board({ children }) {
    const lane = ({ children: [head, ...rest] }) => h('section', { class: 'kanban-lane' },
      h('header', {}, build(head), h('span', { class: 'quiet' }, String(rest.filter(({ tag }) => tag === 'ul').reduce((sum, { children: cards }) => sum + cards.length, 0)))), rest.map(build));
    const [lanes, archive] = [false, true].map((isArchive) => children.filter(({ attrs }) => attrs.isArchive === isArchive));
    return [h('div', { class: 'kanban', tabindex: 0, role: 'group', 'aria-label': tr`Board` }, lanes.map(lane)),
      archive.length > 0 && h('details', { class: 'kanban-archive' }, h('summary', {}, tr`Archive`), archive.map((one) => one.children.slice(1).map(build)))].filter(Boolean);
  }

  function build(node) {
    if (typeof node === 'string') return node;
    const { tag, attrs = {}, isTight } = node;
    if (tag === 'callout') return callout(node);
    if (['math', 'mermaid', 'graph', 'chart', 'query'].includes(tag)) return drawnBlock(tag, attrs, { space, star, memory, setNumber: inside ? null : setNumber });
    if (tag === 'answer') return answerNode(node);
    // A plugin can draw blocks of code in a language of its own. Not in what a plugin shows, see plugin-host.js.
    const drawn = tag === 'pre' && node.language && !isPlain && space.plugins?.drawBlock(node.language, node.children[0].children[0] ?? '', star, memory);
    if (drawn) return drawn;
    if (tag === 'board') return board(node);
    const children = (node.children ?? []).map(build);
    if (isTight) return children;
    if (tag === 'embed') return embed(attrs, children);
    if (tag === 'task-box') return h('input', { type: 'checkbox', checked: attrs.checked, disabled: !toggle, 'aria-label': tr`Done`, 'data-line': inside ? null : attrs.line, onchange: () => toggle(attrs.line) });
    if (tag === 'due') return h('span', { class: 'day' }, icon('calendar', 14), dueChip(attrs.due, todayIn(space.app?.user?.timezone), attrs.isDone));
    if (tag === 'field') return h('span', { class: 'note-field', title: attrs.isHidden ? attrs.key : null }, !attrs.isHidden && [h('span', { class: 'note-field-key' }, attrs.key), ' '], children);
    if (tag === 'drawing') {
      return h('section', { class: 'drawing' }, h('p', {}, h('strong', {}, tr`A drawing made in Excalidraw. `), tr`HELIOS keeps it as it is, and shows only the words in it.`),
        children.length > 0 && h('ul', {}, children.map((words) => h('li', {}, words))));
    }
    if (tag === 'repeat') return h('span', { class: 'day' }, icon('repeat', 14), h('span', { class: 'task-due' }, children));
    if (tag === 'tag-link') return h('a', { class: 'tag', href: space.base + tagPath(attrs.tag) }, children);
    if (tag === 'star-link') return starLink(space, star, attrs, children);
    if (tag === 'picture') {
      return h('img', {
        class: 'picture', src: `/api${space.path}/pictures/${attrs.name}`, alt: attrs.alt, loading: 'lazy', decoding: 'async',
        onerror: (event) => event.currentTarget.replaceWith(h('span', { class: 'picture-gone' }, tr`Picture${attrs.alt ? ` “${attrs.alt}”` : ''} ${space.live.isOnline ? tr`is not there any more` : tr`needs a connection`}`)),
      });
    }
    if (tag === 'attachment') return fileCard(space, attrs);
    if (tag === 'file-link') {
      const isShown = attrs.kind === 'pdf' || AUDIO_KINDS.includes(attrs.kind);
      return h('a', { class: 'file-link', href: `/api${space.path}/pictures/${attrs.name}`, ...isShown ? { target: '_blank', rel: 'noopener' } : { download: '' } }, children);
    }
    // A wide table scrolls by itself.
    if (tag === 'table') return h('div', { class: 'table-box', tabindex: 0, role: 'group', 'aria-label': tr`Table` }, h('table', {}, children));
    if (tag === 'a') return h('a', { ...attrs, class: 'external-link' }, children);
    // A link to a heading leads to the one of the star itself, not to one in a star it shows.
    return h(tag, inside ? { ...attrs, 'data-heading': null } : attrs, children);
  }
  return build;
}

/**
 * Builds the page for a note's text. `star` is the note it is in. Options: toggle(line) ticks a task, setNumber() writes
 * the number of a slider in the text (see star.js), `memory` is the pageMemory() of a page that is drawn more than once,
 * and `own` is { id, text } of the star that is open, so that a part of itself shows what was typed just now.
 * `isPlain` leaves plugins out.
 */
export const showMarkdown = (space, star, text, options) => showNodes(space, star, render(text), options);

/** The same for nodes that src/shared/markdown.js made already. */
export const showNodes = (space, star, nodes, options) => nodes.map(builder(space, star, options)).flat(Infinity);

/** A few words on one line, with their links, tags and marks. */
export const showWords = (space, star, text) => renderWords(text).map(builder(space, star));
