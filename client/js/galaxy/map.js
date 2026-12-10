import { GROUP_COLORS, NO_GROUP_COLOR } from '../../../shared/colors.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { plural } from '../format.js';
import { isStill, pauseButton, sunPhoto } from '../sun-show.js';
import { icon, openMenu } from '../ui.js';
import { mapCanvas } from './map-canvas.js';
import { galaxyLayout, orbitLayout } from './map-layout.js';

const COLOR_BY = 'helios.map-color';
/** The clouds when colours stand for tags, because a cloud is always a sector. */
const PLAIN_CLOUD = '#5f78c8';

/** The Star Map. /g/1 shows the whole galaxy, and /g/1?orbit=12 the stars around star 12. */
export async function mapView(space, { query }) {
  let data = await api.get(`${space.path}/map`);
  let nodes = [];
  let links = [];
  let neighbours = new Map();
  let colors = new Map();
  let simulation = null;
  let colorBy = localStorage.getItem(COLOR_BY) === 'tag' ? 'tag' : 'sector';
  const filter = { tag: '', sector: '', isLinked: false };
  let center = space.star(Number(query.get('orbit')))?.id ?? null;
  let timer;
  let isLeft = false;

  const tagGroup = (node) => node.tags[0]?.split('/')[0] ?? null;
  const groupOf = (node) => (colorBy === 'tag' ? tagGroup(node) : node.group);
  const nameOf = (group) => (colorBy === 'tag' ? `#${group}` : space.sector(group)?.name);

  /* From notes to stars and lines */

  function build() {
    const known = new Map(nodes.map((node) => [node.id, node]));
    const tags = new Map(data.stars.map((star) => [star.id, star.tags]));
    nodes = space.stars.map((star) => Object.assign(known.get(star.id) ?? { id: star.id, ...space.mapPlaces?.get(star.id) }, {
      title: star.title,
      sectors: space.above(star.sectorId),
      // A cloud is a sector at the top, with everything below it.
      group: space.above(star.sectorId).at(-1) ?? null,
      tags: tags.get(star.id) ?? [],
    }));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    links = data.links.filter(([a, b]) => byId.has(a) && byId.has(b)).map(([a, b]) => ({ source: byId.get(a), target: byId.get(b) }));
    neighbours = new Map(nodes.map((node) => [node, new Set()]));
    for (const { source, target } of links) {
      neighbours.get(source).add(target);
      neighbours.get(target).add(source);
    }
    for (const node of nodes) node.links = neighbours.get(node).size;

    const isTall = innerHeight > innerWidth;
    const signature = JSON.stringify([isTall, nodes.map((node) => [node.id, node.group]), data.links]);
    if (signature === space.mapSignature && nodes.every((node) => Number.isFinite(node.x))) simulation = null;
    else {
      simulation = galaxyLayout(nodes, links, isTall);
      // Without motion it appears as it will be. With motion, the last part can be seen.
      const until = isStill() ? simulation.alphaMin() : 0.45;
      const latest = performance.now() + 1500;
      while (simulation.alpha() > until && performance.now() < latest) simulation.tick();
    }
    space.mapSignature = signature;
    space.mapPlaces = new Map(nodes.map((node) => [node.id, node]));
    paint();
  }

  /** A group keeps its colour whatever the filters show. */
  function paint() {
    const counts = new Map();
    for (const node of nodes) if (groupOf(node) !== null) counts.set(groupOf(node), (counts.get(groupOf(node)) ?? 0) + 1);
    const groups = [...counts.keys()].sort(colorBy === 'tag' ? (a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b) : (a, b) => a - b);
    colors = new Map(groups.slice(0, GROUP_COLORS.length).map((group, i) => [group, GROUP_COLORS[i]]));
    for (const node of nodes) node.color = colors.get(groupOf(node)) ?? NO_GROUP_COLOR;
  }

  /* Controls */

  const option = (value, label) => h('option', { value }, label);
  const choice = (label, change) => h('select', { 'aria-label': label, onchange: (event) => change(event.target.value) });
  const tagSelect = choice('Tag', (value) => { filter.tag = value; draw({ isNew: true }); });
  const sectorSelect = choice('Sector', (value) => { filter.sector = value; draw({ isNew: true }); });
  const colorSelect = choice('Colour', (value) => {
    colorBy = value;
    localStorage.setItem(COLOR_BY, value);
    paint();
    draw();
  });
  colorSelect.append(option('sector', 'Colour by sector'), option('tag', 'Colour by first tag'));
  colorSelect.value = colorBy;
  const centerSelect = choice('Star in the centre', (value) => showOrbit(Number(value)));
  const linkedBox = h('input', { type: 'checkbox', onchange: () => { filter.isLinked = linkedBox.checked; draw({ isNew: true }); } });
  const modes = h('div', { class: 'modes', role: 'group', 'aria-label': 'Star Map' },
    h('button', { type: 'button', onclick: () => showOrbit(null) }, 'Galaxy'),
    h('button', { type: 'button', onclick: () => showOrbit(center ?? space.recent()[0]?.id ?? nodes.toSorted((a, b) => b.links - a.links)[0].id) }, 'Orbit'));
  const filters = h('div', { class: 'map-filters' }, tagSelect, sectorSelect, h('label', { class: 'check' }, linkedBox, 'Hide orphan stars'));
  // Only on small screens, where the filters and colours are behind it.
  const optionsButton = h('button', { type: 'button', class: 'button map-options', 'aria-expanded': 'false', onclick: () => {
    optionsButton.setAttribute('aria-expanded', String(top.classList.toggle('open')));
  } });
  const legend = h('ul', { class: 'legend', 'aria-label': 'Colours' });
  const count = h('p', { class: 'map-count', role: 'status' });
  const message = h('div', { class: 'map-message', hidden: true });
  const pause = pauseButton();
  const tool = (label, name, action) => h('button', { type: 'button', class: 'button text square', 'aria-label': label, title: label, onclick: action }, icon(name));

  const top = h('div', { class: 'map-top' }, modes, centerSelect, optionsButton, filters, colorSelect);
  const bottom = h('div', { class: 'map-bottom' },
    h('div', { class: 'map-about' }, count, legend),
    h('div', { class: 'map-tools' }, pause,
      tool('Zoom out', 'minus', () => map.zoomBy(1 / 1.4)), tool('Zoom in', 'plus', () => map.zoomBy(1.4)), tool('Show everything', 'fit', () => map.fit())));

  const starPath = (node) => space.starPath(node.id);
  const map = mapCanvas({
    open(node, event) {
      if (event.ctrlKey || event.metaKey) window.open(starPath(node), '_blank', 'noopener');
      else space.app.go(starPath(node));
    },
    menu: (node, at) => openMenu(at, [
      ['Open', () => space.app.go(starPath(node))],
      node.id !== center && [center ? 'Put in the centre' : 'See its orbit', () => showOrbit(node.id)],
    ], { back: map.canvas }),
    insets: () => ({ top: top.offsetHeight + 72, bottom: bottom.offsetHeight + 44, side: Math.min(80, map.canvas.clientWidth * 0.1) }),
  });

  function drawControls() {
    const isOrbit = center !== null;
    [...modes.children].forEach((button, i) => button.setAttribute('aria-pressed', String(isOrbit === Boolean(i))));
    filters.hidden = isOrbit;
    centerSelect.hidden = !isOrbit;
    const allTags = new Set(nodes.flatMap((node) => node.tags.flatMap((tag) => tag.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/')))));
    if (!allTags.has(filter.tag)) filter.tag = '';
    if (filter.sector && !space.sector(Number(filter.sector))) filter.sector = '';
    tagSelect.replaceChildren(option('', 'All tags'), ...[...allTags].sort().map((tag) => option(tag, `#${tag}`)));
    tagSelect.value = filter.tag;
    const sectors = space.sectors.map((sector) => [sector.id, space.names.pathOf(sector.id).join(' / ')]).sort((a, b) => a[1].localeCompare(b[1]));
    sectorSelect.replaceChildren(option('', 'All sectors'), ...sectors.map(([id, label]) => option(id, label)));
    sectorSelect.value = filter.sector;
    centerSelect.replaceChildren(...space.stars.map((star) => option(star.id, star.title)));
    centerSelect.value = center ?? '';
    const active = isOrbit ? 0 : [filter.tag, filter.sector, filter.isLinked].filter(Boolean).length;
    optionsButton.textContent = active ? `Options (${active})` : 'Options';
  }

  function drawLegend(shown) {
    const present = new Set(shown.map(groupOf));
    const rest = [...present].some((group) => group !== null && !colors.has(group)) ? 'Other' : colorBy === 'tag' ? 'No tag' : 'No sector';
    const entries = [...colors].filter(([group]) => present.has(group)).map(([group, color]) => [nameOf(group), color]);
    if (shown.some((node) => node.color === NO_GROUP_COLOR)) entries.push([rest, NO_GROUP_COLOR]);
    legend.replaceChildren(...entries.map(([name, color]) => {
      const dot = h('i', {});
      dot.style.backgroundColor = color;
      return h('li', {}, dot, name);
    }));
  }

  function say(...content) {
    message.hidden = !content.length;
    // In an orbit the middle is taken.
    message.classList.toggle('low', center !== null);
    message.replaceChildren(...content);
  }

  /* Drawing */

  function draw({ isNew = false } = {}) {
    if (center !== null && !space.star(center)) center = null;
    drawControls();
    if (center !== null) {
      const middle = nodes.find((node) => node.id === center);
      const { rings, nodes: shown } = orbitLayout(middle, neighbours);
      const near = new Set(shown);
      map.show({
        mode: 'orbit', nodes: shown, links: links.filter(({ source, target }) => near.has(source) && near.has(target)), neighbours, center: middle, rings, clouds: [], sectors: [], cloudColors: new Map(),
      }, { isNew });
      const first = middle.links;
      count.textContent = `${plural(first, 'linked star')}${shown.length > first + 1 ? `, ${shown.length - first - 1} one step further` : ''}`;
      map.canvas.setAttribute('aria-label', `The stars around ${middle.title}: ${count.textContent}. Its page has a list of its links. Arrow keys move, plus and minus zoom.`);
      if (first) say();
      else say(h('p', {}, `No links to or from “${middle.title}” yet.`), h('a', { class: 'button', href: starPath(middle) }, 'Open the star'));
      drawLegend(shown);
    } else {
      const shown = nodes.filter((node) => (!filter.isLinked || node.links)
        && (!filter.tag || node.tags.some((tag) => tag === filter.tag || tag.startsWith(`${filter.tag}/`)))
        && (!filter.sector || node.sectors.includes(Number(filter.sector))));
      const isShown = new Set(shown);
      const lines = links.filter(({ source, target }) => isShown.has(source) && isShown.has(target));
      const groups = Map.groupBy(shown.filter((node) => node.group !== null), (node) => node.group);
      map.show({
        mode: 'galaxy',
        nodes: shown,
        links: lines,
        neighbours,
        center: null,
        rings: [],
        simulation,
        clouds: [...groups.values()].flat(),
        cloudColors: new Map([...groups.keys()].map((group) => [group, colorBy === 'tag' ? PLAIN_CLOUD : colors.get(group) ?? PLAIN_CLOUD])),
        sectors: [...groups].map(([group, members]) => ({ name: space.sector(group).name, nodes: members })).sort((a, b) => b.nodes.length - a.nodes.length),
      }, { isNew });
      count.textContent = `${shown.length < nodes.length ? `${shown.length} of ` : ''}${plural(nodes.length, 'star')}, ${plural(lines.length, 'link')}`;
      map.canvas.setAttribute('aria-label', `Map of ${space.galaxy.name}: ${count.textContent}. The sidebar has a list of all stars. Arrow keys move, plus and minus zoom.`);
      if (shown.length) say();
      else {
        say(h('p', {}, 'No star matches these filters.'), h('button', { type: 'button', class: 'button', onclick: () => {
          Object.assign(filter, { tag: '', sector: '', isLinked: false });
          linkedBox.checked = false;
          draw({ isNew: true });
          map.canvas.focus();
        } }, 'Clear filters'));
      }
      drawLegend(shown);
    }
    drawPeople();
  }

  /** The stars others are in. Where somebody writes, it pulses in their colour. */
  function drawPeople() {
    const pulses = new Map();
    for (const person of space.live.people) {
      const node = person.star && nodes.find((one) => one.id === person.star);
      if (node && !pulses.get(node)?.isEditing) pulses.set(node, { color: person.color, isEditing: person.isEditing });
    }
    map.setPulses(pulses);
    // Only where something keeps moving.
    pause.hidden = matchMedia('(prefers-reduced-motion: reduce)').matches || (center === null && ![...pulses.values()].some((pulse) => pulse.isEditing));
  }

  function showOrbit(id) {
    center = id;
    history.replaceState(null, '', id === null ? space.base : `${space.base}?orbit=${id}`);
    draw({ isNew: true });
  }

  async function reload() {
    try {
      const fresh = await api.get(`${space.path}/map`);
      if (isLeft) return;
      data = fresh;
      build();
      draw();
    } catch {
      // The frame says when there is no connection. The next change tries again.
    }
  }
  const reloadSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (space.stars.length ? reload() : space.app.reload()), 400);
  };

  build();
  draw({ isNew: true });
  const offs = [space.live.on('links', reloadSoon), space.on('tree', reloadSoon), space.live.on('people', drawPeople)];
  pause.addEventListener('click', map.redraw);
  sunPhoto().then(async ({ src }) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    map.setSun(image);
  }).catch(() => {}); // Then the centre is a plain golden sun.

  return {
    title: `Star Map · ${space.galaxy.name}`,
    content: h('div', { class: 'map' }, h('h1', { class: 'unseen' }, 'Star Map'), map.canvas, top, bottom, message),
    shown: () => map.redraw(),
    leave() {
      isLeft = true;
      clearTimeout(timer);
      offs.forEach((off) => off());
      map.stop();
    },
  };
}
