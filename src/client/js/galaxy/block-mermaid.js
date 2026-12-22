import { h } from '../dom.js';
import { onTheme, themeColors } from '../theme.js';
import { copyButton, problem } from './blocks.js';
import { tr } from '../../../shared/i18n.js';

/** Longer than any sensible diagram takes. One that goes on for ever is stopped with its frame. */
const PATIENCE = 20_000;
const KEPT = 60;

const KINDS = [
  [/^(graph|flowchart)/, tr`Flowchart`], [/^sequenceDiagram/, tr`Sequence diagram`], [/^classDiagram/, tr`Class diagram`], [/^stateDiagram/, tr`State diagram`],
  [/^erDiagram/, tr`Entity relationship diagram`], [/^gantt/, tr`Gantt chart`], [/^mindmap/, tr`Mind map`], [/^timeline/, tr`Timeline`], [/^pie/, tr`Pie chart`],
  [/^journey/, tr`User journey`], [/^gitGraph/, tr`Git graph`],
];

/** What kind of diagram it is, with its title when it has one. */
export function nameOf(source) {
  const lines = source.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('%%'));
  const kind = KINDS.find(([test]) => test.test(lines[0] ?? ''))?.[1] ?? tr`Diagram`;
  const title = /^\s*(?:accTitle\s*:|title\s*:?)\s+(.+)$/m.exec(source)?.[1];
  return title ? `${kind}: ${title.trim()}` : kind;
}

/* The frame that draws. There is one for the whole app, made when the first diagram needs it. */

let frame = null;
function start() {
  const node = h('iframe', { src: '/diagram/', class: 'diagram-frame', sandbox: 'allow-scripts', title: tr`Draws diagrams`, 'aria-hidden': 'true', tabindex: -1 });
  const waiting = new Map();
  const made = { node, waiting, isReady: false };
  made.onMessage = ({ source, data }) => {
    if (source !== node.contentWindow) return;
    if (data.isReady) {
      made.isReady = true;
      for (const [id, one] of waiting) node.contentWindow.postMessage({ id, source: one.source, colors: one.colors }, '*');
      return;
    }
    waiting.get(data.id)?.done(data);
  };
  addEventListener('message', made.onMessage);
  document.body.append(node);
  return made;
}
function stop() {
  if (!frame) return;
  removeEventListener('message', frame.onMessage);
  frame.node.remove();
  frame = null;
}

const UNREACHABLE = tr`The part of HELIOS that draws it could not be loaded. Check your connection and open the star again.`;
const fail = (message, isPassing) => Object.assign(new Error(message), { isPassing });

let count = 0;
async function ask(source, colors) {
  // Without a connection the frame would stay empty, and nobody would know until the time is up.
  if (!frame && !await fetch('/diagram/', { method: 'HEAD' }).then(({ ok }) => ok, () => false)) throw fail(UNREACHABLE, true);
  frame ??= start();
  const { node, waiting, isReady } = frame;
  const id = count += 1;
  return new Promise((done, failed) => {
    const timer = setTimeout(() => {
      // The others that wait are asked again in a new frame, by whoever asked first.
      const others = [...waiting.values()].filter((one) => one.source !== source);
      const wasReady = frame?.isReady;
      stop();
      failed(fail(wasReady ? tr`It takes too long to draw. Try a smaller diagram.` : UNREACHABLE, !wasReady));
      for (const other of others) other.again();
    }, PATIENCE);
    waiting.set(id, {
      source,
      colors,
      done(answer) {
        clearTimeout(timer);
        waiting.delete(id);
        if (answer.error) failed(new Error(answer.error));
        else done(answer);
      },
      again() {
        clearTimeout(timer);
        ask(source, colors).then(done, failed);
      },
    });
    if (isReady) node.contentWindow.postMessage({ id, source, colors }, '*');
  });
}

const drawn = new Map(); // the colours and the source → the picture, or a promise of it
function pictureOf(source) {
  const colors = themeColors();
  const key = `${colors.card} ${colors.ink} ${source}`;
  if (!drawn.has(key)) {
    const asked = ask(source, colors).then(({ svg, width, height }) => {
      const picture = { address: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width, height };
      drawn.set(key, picture);
      return picture;
    });
    asked.catch((error) => { if (error.isPassing) drawn.delete(key); });
    drawn.set(key, asked);
    if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value);
  }
  return drawn.get(key);
}

function show(node, source, { address, width, height }) {
  const image = h('img', { src: address, width, height, alt: nameOf(source) });
  const box = h('div', { class: 'drawn-box', tabindex: 0, role: 'group', 'aria-label': nameOf(source) }, image);
  const size = h('button', { type: 'button', class: 'button text', 'aria-pressed': 'false', onclick: () => {
    size.setAttribute('aria-pressed', String(node.classList.toggle('full')));
  } }, tr`Full size`);
  node.replaceChildren(box, h('div', { class: 'drawn-tools' },
    h('details', {}, h('summary', {}, tr`Source`), h('pre', {}, h('code', {}, source))), size, copyButton(tr`Copy the source`, source, tr`Diagram copied.`)));
  // Only when the page is too narrow for it.
  const seen = new ResizeObserver(() => {
    if (!node.isConnected) return seen.disconnect();
    size.hidden = !node.classList.contains('full') && box.clientWidth >= width;
  });
  seen.observe(box);
}

const sources = new WeakMap(); // the element of a diagram → its source
const wanted = new WeakMap(); // and the picture that was asked for last
/** Shows a picture, unless another one was asked for while it was made. */
async function put(node, source, found, failed) {
  wanted.set(node, found);
  try {
    const picture = await found;
    if (wanted.get(node) === found) show(node, source, picture);
  } catch (error) {
    if (wanted.get(node) === found) failed(error);
  }
}
// In the colours of another theme. A page that opens is put in the document right after its theme.
onTheme(() => setTimeout(() => {
  for (const node of document.querySelectorAll('.drawn.mermaid')) {
    const source = sources.get(node);
    // What is there stays until the other one is made.
    if (source) put(node, source, pictureOf(source), () => {});
  }
}));

/** For when every diagram in a part of the page is there, in the colours of the theme now. */
export async function drawnIn(root) {
  // After the diagrams that a change of theme draws again have been asked for, just above.
  await new Promise((done) => { setTimeout(done); });
  await Promise.allSettled([...root.querySelectorAll('.drawn.mermaid')].map((node) => wanted.get(node)));
}

/** Gives a promise for when the picture is there. */
export function draw(node, { source }) {
  sources.set(node, source);
  const found = pictureOf(source);
  if (!(found instanceof Promise)) {
    wanted.set(node, found);
    show(node, source, found);
    return null;
  }
  node.replaceChildren(h('p', { class: 'quiet' }, tr`Drawing the diagram…`));
  return put(node, source, found, (error) => node.replaceChildren(problem('mermaid', source, error.message)));
}
