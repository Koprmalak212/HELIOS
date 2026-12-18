// Runs in the frame of src/server/diagrams.js: a page of its own, that can reach nothing of HELIOS. It gets the source of a
// diagram, and gives back a picture. Mermaid writes styles into the page, which the content policy of HELIOS itself
// does not allow; here it can, because there is nothing here.
import mermaid from './mermaid.esm.min.mjs';

/** A colour between two others, as #rrggbb. */
const mix = (from, to, share) => `#${[1, 3, 5].map((i) => {
  const [a, b] = [from, to].map((color) => parseInt(color.slice(i, i + 2), 16));
  return Math.round(a + (b - a) * share).toString(16).padStart(2, '0');
}).join('')}`;

/** How light a colour is, from 0 to 1. */
const lightOf = (color) => [1, 3, 5].reduce((sum, i, n) => sum + parseInt(color.slice(i, i + 2), 16) * [0.2126, 0.7152, 0.0722][n], 0) / 255;

/** Fills of their own, for a dark page and for a light one. */
const FILLS = {
  dark: {
    task: '#2c4a78', taskBorder: '#5c86c4', activeTask: '#3c6199', activeTaskBorder: '#7cc2ff', crit: '#7a3b3b', critBorder: '#ffa596', git: '#33406b',
    scale: ['#24406b', '#1f5347', '#5a3a24', '#4a2f5e', '#5a2f3f', '#2d4f63', '#4c4a22', '#33406b'],
  },
  light: {
    task: '#cfe0f7', taskBorder: '#4f7fc0', activeTask: '#b3cdf2', activeTaskBorder: '#175aab', crit: '#f6d3cf', critBorder: '#ad231b', git: '#c9d4f0',
    scale: ['#d3e1f7', '#cdeadf', '#f3dcc6', '#e3d4ef', '#f2d2dc', '#cfe3ec', '#ebe6c4', '#d6dcf2'],
  },
};

/** What Mermaid has to know, in the colours of the page that asks: see src/client/js/theme.js. */
const settings = ({ ink: INK, 'ink-2': INK_2, 'ink-3': LINE, card: GROUND, raised: CARD }, isDark = lightOf(GROUND) < 0.5, fill = FILLS[isDark ? 'dark' : 'light']) => ({
  startOnLoad: false,
  securityLevel: 'strict',
  htmlLabels: false,
  suppressErrorRendering: true,
  maxTextSize: 50_000,
  // What a diagram cannot change from within its own text.
  secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'fontFamily'],
  // A picture has no fonts of a page, so it is measured and drawn in one that every computer has.
  fontFamily: 'system-ui, "Segoe UI", Roboto, sans-serif',
  flowchart: { htmlLabels: false, useMaxWidth: false, curve: 'basis' },
  gantt: { useMaxWidth: false, barHeight: 24, fontSize: 13, sectionFontSize: 13 },
  theme: 'base',
  darkMode: isDark,
  themeVariables: {
    darkMode: isDark,
    background: GROUND,
    fontSize: '15px',
    primaryColor: CARD,
    primaryTextColor: INK,
    primaryBorderColor: LINE,
    secondaryColor: mix(CARD, LINE, 0.1),
    secondaryTextColor: INK,
    secondaryBorderColor: LINE,
    tertiaryColor: GROUND,
    tertiaryTextColor: INK,
    tertiaryBorderColor: LINE,
    lineColor: LINE,
    textColor: INK,
    titleColor: INK,
    noteBkgColor: mix(CARD, LINE, 0.1),
    noteTextColor: INK,
    noteBorderColor: LINE,
    edgeLabelBackground: GROUND,
    clusterBkg: mix(GROUND, CARD, 0.35),
    clusterBorder: mix(CARD, LINE, 0.3),
    actorBkg: CARD,
    actorBorder: LINE,
    actorTextColor: INK,
    signalColor: INK_2,
    signalTextColor: INK,
    labelBoxBkgColor: CARD,
    labelTextColor: INK,
    loopTextColor: INK_2,
    activationBkgColor: mix(CARD, LINE, 0.1),
    sectionBkgColor: mix(GROUND, CARD, 0.6),
    altSectionBkgColor: GROUND,
    gridColor: mix(CARD, LINE, 0.3),
    taskBkgColor: fill.task,
    taskBorderColor: fill.taskBorder,
    taskTextColor: INK,
    taskTextLightColor: INK,
    taskTextDarkColor: INK,
    taskTextOutsideColor: INK_2,
    activeTaskBkgColor: fill.activeTask,
    activeTaskBorderColor: fill.activeTaskBorder,
    doneTaskBkgColor: mix(CARD, LINE, 0.1),
    doneTaskBorderColor: LINE,
    critBkgColor: fill.crit,
    critBorderColor: fill.critBorder,
    todayLineColor: fill.critBorder,
    dropShadow: 'none',
    git0: fill.git,
    gitBranchLabel0: INK,
    // The colours of charts (see src/shared/plot.js), with dark words on them.
    ...Object.fromEntries(['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'].map((color, i) => [`pie${i + 1}`, color])),
    pieSectionTextColor: '#05070f',
    pieStrokeColor: GROUND,
    pieOuterStrokeColor: GROUND,
    pieStrokeWidth: '2px',
    pieOuterStrokeWidth: '0px',
    pieOpacity: '1',
    pieTitleTextSize: '17px',
    pieLegendTextSize: '14px',
    pieSectionTextSize: '14px',
    ...Object.fromEntries(fill.scale.flatMap((color, i) => [[`cScale${i}`, color], [`cScaleLabel${i}`, INK], [`cScalePeer${i}`, LINE]])),
  },
});

const NAMES = ['ink', 'ink-2', 'ink-3', 'card', 'raised'];
const HELIOS = { ink: '#eef0f8', 'ink-2': '#b0b8ce', 'ink-3': '#8a93ac', card: '#10141f', raised: '#191e2c' };
let used = '';
/** Mermaid draws in one set of colours at a time. */
function dress(colors) {
  const given = NAMES.every((name) => /^#[\da-f]{6}$/i.test(colors?.[name])) ? colors : HELIOS;
  const key = NAMES.map((name) => given[name]).join();
  if (key === used) return;
  used = key;
  mermaid.initialize(settings(given));
}

let count = 0;

/** The picture as a file of its own, with its real size. */
async function draw(source, colors) {
  dress(colors);
  const { svg } = await mermaid.render(`diagram-${count += 1}`, source);
  const image = new DOMParser().parseFromString(svg, 'text/html').querySelector('svg');
  const box = (image.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !(box[2] > 0) || !(box[3] > 0)) throw new Error('There is nothing in it to draw');
  const [width, height] = [Math.ceil(box[2]), Math.ceil(box[3])];
  image.setAttribute('width', width);
  image.setAttribute('height', height);
  image.style.maxWidth = '';
  // Mermaid puts the name of a state at the left of its box.
  for (const label of image.querySelectorAll('.statediagram-state > .label-container + .label')) {
    label.setAttribute('transform', label.getAttribute('transform').replace(/translate\([^,]+,/, 'translate(0,'));
    for (const text of label.querySelectorAll('text, tspan')) text.setAttribute('text-anchor', 'middle');
  }
  return { svg: new XMLSerializer().serializeToString(image), width, height };
}

/** What Mermaid says about a mistake, in a few words: where it stopped understanding the text. */
function wordsFor(error) {
  const text = String(error?.message ?? error);
  if (/No diagram type detected|UnknownDiagram/i.test(text)) return 'The first line should say what kind of diagram it is, such as “flowchart LR” or “sequenceDiagram”.';
  const near = /error on line \d+:?\s*\n(?:\.\.\.)?([^\n]*)/i.exec(text)?.[1].trim();
  return near ? `HELIOS does not understand it near “${near}”.` : `${text.split('\n')[0].slice(0, 300).replace(/\.$/, '')}.`;
}

// One after the other, as the next one can have other colours.
let before = Promise.resolve();
addEventListener('message', ({ source: sender, data }) => {
  if (sender !== parent || typeof data?.source !== 'string') return;
  before = before.then(() => draw(data.source, data.colors)).catch((error) => ({ error: wordsFor(error) }))
    .then((answer) => parent.postMessage({ id: data.id, ...answer }, '*'));
});
parent.postMessage({ isReady: true }, '*');
