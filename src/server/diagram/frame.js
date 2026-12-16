// Runs in the frame of src/server/diagrams.js: a page of its own, that can reach nothing of HELIOS. It gets the source of a
// diagram, and gives back a picture. Mermaid writes styles into the page, which the content policy of HELIOS itself
// does not allow; here it can, because there is nothing here.
import mermaid from './mermaid.esm.min.mjs';

const INK = '#eef0f8';
const INK_2 = '#b0b8ce';
const LINE = '#8a93ac';
const CARD = '#191e2c';
const RAISED = '#232a3d';
const GROUND = '#10141f';

mermaid.initialize({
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
  darkMode: true,
  themeVariables: {
    darkMode: true,
    background: GROUND,
    fontSize: '15px',
    primaryColor: CARD,
    primaryTextColor: INK,
    primaryBorderColor: LINE,
    secondaryColor: RAISED,
    secondaryTextColor: INK,
    secondaryBorderColor: LINE,
    tertiaryColor: GROUND,
    tertiaryTextColor: INK,
    tertiaryBorderColor: LINE,
    lineColor: LINE,
    textColor: INK,
    titleColor: INK,
    noteBkgColor: RAISED,
    noteTextColor: INK,
    noteBorderColor: LINE,
    edgeLabelBackground: GROUND,
    clusterBkg: '#131826',
    clusterBorder: '#3a435c',
    actorBkg: CARD,
    actorBorder: LINE,
    actorTextColor: INK,
    signalColor: INK_2,
    signalTextColor: INK,
    labelBoxBkgColor: CARD,
    labelTextColor: INK,
    loopTextColor: INK_2,
    activationBkgColor: RAISED,
    sectionBkgColor: '#151a28',
    altSectionBkgColor: GROUND,
    gridColor: '#3a435c',
    taskBkgColor: '#2c4a78',
    taskBorderColor: '#5c86c4',
    taskTextColor: INK,
    taskTextLightColor: INK,
    taskTextDarkColor: INK,
    taskTextOutsideColor: INK_2,
    activeTaskBkgColor: '#3c6199',
    activeTaskBorderColor: '#7cc2ff',
    doneTaskBkgColor: RAISED,
    doneTaskBorderColor: LINE,
    critBkgColor: '#7a3b3b',
    critBorderColor: '#ffa596',
    todayLineColor: '#ffa596',
    dropShadow: 'none',
    git0: '#33406b',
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
    ...Object.fromEntries(['#24406b', '#1f5347', '#5a3a24', '#4a2f5e', '#5a2f3f', '#2d4f63', '#4c4a22', '#33406b'].flatMap((color, i) => [[`cScale${i}`, color], [`cScaleLabel${i}`, INK], [`cScalePeer${i}`, LINE]])),
  },
});

let count = 0;

/** The picture as a file of its own, with its real size. */
async function draw(source) {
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

addEventListener('message', async ({ source: sender, data }) => {
  if (sender !== parent || typeof data?.source !== 'string') return;
  let answer;
  try {
    answer = await draw(data.source);
  } catch (error) {
    answer = { error: wordsFor(error) };
  }
  parent.postMessage({ id: data.id, ...answer }, '*');
});
parent.postMessage({ isReady: true }, '*');
