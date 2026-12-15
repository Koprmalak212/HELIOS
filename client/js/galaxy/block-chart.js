import { readChart, seriesOf, starRows, tableFor, tableOf } from '../../../shared/chart.js';
import { chartName, drawChart, hitAt } from '../../../shared/chart-draw.js';
import { api } from '../api.js';
import { h, s } from '../dom.js';
import { problem } from './blocks.js';
import { legend, nodeOf, numbers, onWidth, readout } from './block-plot.js';

/* Charts of the galaxy: what its stars have in common. One answer of the server does for all charts on the page. */

const PATIENCE = 4000;
const shared = new WeakMap(); // galaxy → { stars, asked, charts, timer }

function starsOf(space) {
  if (!shared.has(space)) {
    const all = { stars: null, asked: null, charts: new Set(), timer: null };
    shared.set(space, all);
    // Somebody wrote in a star, or stars were added or moved: the charts follow, though not at every letter.
    const later = () => {
      for (const chart of all.charts) if (!chart.node.isConnected) all.charts.delete(chart);
      if (!all.charts.size) all.stars = null;
      else all.timer ??= setTimeout(refresh, PATIENCE);
    };
    const refresh = async () => {
      all.timer = null;
      try {
        all.stars = (await api.get(`${space.path}/properties`)).stars;
        for (const chart of all.charts) chart.draw(all.stars);
      } catch { /* The chart stays as it was. The next change asks again. */ }
    };
    space.live.on('text', later);
    space.on('tree', later);
  }
  return shared.get(space);
}

/** The picture with its numbers, for data of seriesOf(). */
function show(node, data) {
  const wasOpen = node.querySelector('details')?.open ?? false;
  let drawn = null;
  let width = 0;
  let at = -1;
  const picture = h('div', { class: 'drawn-picture', 'aria-hidden': 'true' });
  const tip = readout(() => width);
  const box = h('div', { class: 'drawn-plot', tabindex: 0, role: 'group', 'aria-label': `${chartName(data)}. Arrow keys read the numbers.` }, picture, tip.nodes);

  function read(next, options) {
    if (next === at && !options) return;
    at = next;
    picture.querySelector('.drawn-cross')?.remove();
    for (const mark of picture.querySelectorAll('.is-at')) mark.classList.remove('is-at');
    if (at < 0) return tip.hide();
    const hit = drawn.hits[at];
    for (const mark of picture.querySelectorAll(`[data-hit="${at}"]`)) mark.classList.add('is-at');
    if (drawn.hasCross) picture.firstChild.append(s('g', { class: 'drawn-cross' }, s('line', { x1: hit.x, x2: hit.x, y1: hit.box[1], y2: hit.box[1] + hit.box[3] })));
    return tip.show(hit.x, hit.y + (hit.isPoint || hit.slice ? 0 : 30), hit.title, hit.lines, options);
  }
  const placed = (event) => {
    if (!drawn) return;
    const { left, top } = box.getBoundingClientRect();
    read(hitAt(drawn, event.clientX - left, event.clientY - top));
  };
  box.addEventListener('pointermove', placed);
  box.addEventListener('pointerdown', placed);
  box.addEventListener('pointerleave', () => read(-1));
  box.addEventListener('blur', () => read(-1));
  box.addEventListener('keydown', (event) => {
    const last = (drawn?.hits.length ?? 0) - 1;
    const to = { ArrowRight: Math.min(last, at + 1), ArrowDown: Math.min(last, at + 1), ArrowLeft: Math.max(0, at - 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: last, Escape: at < 0 ? undefined : -1 }[event.key];
    if (to === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    read(to, { isSpoken: true });
  });

  const names = h('div', {});
  const table = numbers(tableOf(data));
  node.replaceChildren(...[data.title && h('p', { class: 'drawn-title' }, data.title), names, box, h('div', { class: 'drawn-tools' }, table)].filter(Boolean));
  table.open = wasOpen;
  onWidth(box, (next) => {
    width = next;
    drawn = drawChart(data, width);
    const image = nodeOf(drawn.svg);
    for (const name of ['role', 'aria-label']) image.removeAttribute(name);
    picture.replaceChildren(image);
    names.replaceChildren(...(drawn.legend.length ? [legend(drawn.legend)] : []));
    read(-1, {});
  });
}

export function draw(node, { source, tables }, { space }) {
  const wrong = (error) => node.replaceChildren(problem('chart', source, error.message));
  let chart;
  try {
    chart = readChart(source);
    if (chart.from !== 'stars') show(node, seriesOf(chart, chart.rows ?? tableFor(chart, tables)));
  } catch (error) {
    wrong(error);
    return null;
  }
  if (chart.from !== 'stars') return null;
  const all = starsOf(space);
  let last = null;
  const drawStars = (stars) => {
    try {
      const rows = starRows(chart, stars, (id) => space.sector(id)?.name ?? null);
      if (JSON.stringify(rows) === last) return;
      last = JSON.stringify(rows);
      show(node, seriesOf(chart, rows));
    } catch (error) {
      last = null;
      wrong(error);
    }
  };
  all.charts.add({ node, draw: drawStars });
  if (all.stars) {
    drawStars(all.stars);
    return null;
  }
  node.replaceChildren(h('p', { class: 'quiet' }, 'Counting the stars…'));
  all.asked ??= api.get(`${space.path}/properties`).then(({ stars }) => { all.stars = stars; }).finally(() => { all.asked = null; });
  return all.asked.then(() => drawStars(all.stars), wrong);
}
