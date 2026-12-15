import { GROUP_COLORS, NO_GROUP_COLOR } from '../../../shared/colors.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { moment, plainDate, plural } from '../format.js';
import { isStill, pauseButton, sunPhoto } from '../sun-show.js';
import { confirmButton, icon, menuButton, openDialog, openMenu, toast } from '../ui.js';
import { mapCanvas } from './map-canvas.js';
import { pathBetween, starsByTag, suggestionsFor } from './map-links.js';
import { arrange, formSectors, formSectorsSoon, orbitLayout } from './map-layout.js';

const COLOR_BY = 'helios.map-color';
const DEPTH = 'helios.orbit-depth';
const SHOW_CONSTELLATIONS = 'helios.map-constellations';
/** From this many stars on, the galaxy takes form a little at a time. */
const LARGE = 2000;
/** Steps of the timelapse, and how long each one shows. */
const TIMELAPSE_STEPS = 60;
const TIMELAPSE_STEP = 200;
/** The clouds when colours stand for tags, because a cloud is always a sector. */
const PLAIN_CLOUD = '#5f78c8';

/** How much of the flight to a star is seen before its page takes over, in ms. */
const FLIGHT_SEEN = 200;

/**
 * The Star Map. /g/1 shows the whole galaxy, /g/1?orbit=12 the stars around star 12, and /g/1?from=12&to=34 the way
 * between two stars.
 */
export async function mapView(space, { query }) {
  let data = await api.get(`${space.path}/map`);
  let changed = new Map(data.changed); // star → when it last changed, in milliseconds
  let nodes = [];
  let links = [];
  let neighbours = new Map();
  let byTag = new Map();
  let titles = new Map(); // how many stars have each title
  let colors = new Map();
  let colorBy = localStorage.getItem(COLOR_BY) === 'tag' ? 'tag' : 'sector';
  const filter = { tag: '', sector: '', isLinked: false };
  let center = space.star(Number(query.get('orbit')))?.id ?? null;
  let depth = Math.min(3, Math.max(1, Number(localStorage.getItem(DEPTH)) || 2));
  // What is open next to the map: the way between two stars (ids, and the stars once it is found) or suggested links.
  let aside = query.has('from') || query.has('to') ? { kind: 'path', from: Number(query.get('from')), to: Number(query.get('to')), stars: null } : null;
  let constellations = [];
  let isShowingConstellations = localStorage.getItem(SHOW_CONSTELLATIONS) !== 'off';
  let timelapse = null; // { born: Map(id → ms), from, to, step, timer, until }
  let stopForming = () => {};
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
    byTag = starsByTag(nodes);
    titles = new Map();
    for (const { title } of nodes) titles.set(title, (titles.get(title) ?? 0) + 1);

    // Kept, so that everything is where you left it when you come back to the map.
    space.mapBodies ??= new Map();
    stopForming();
    if (nodes.length < LARGE) formSectors(nodes, links, space.mapBodies);
    else stopForming = formSectorsSoon(nodes, links, space.mapBodies, { done: () => { if (!isLeft) draw(); } });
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
  let centerStars = null; // the list the choices were made from
  const depthOutput = h('output', {});
  const depthInput = h('input', {
    type: 'range', min: 1, max: 3, step: 1, value: depth, 'aria-label': 'Steps from the centre',
    oninput: () => {
      depth = Number(depthInput.value);
      localStorage.setItem(DEPTH, String(depth));
      draw({ isNew: true });
    },
  });
  const depthBox = h('label', { class: 'map-depth' }, 'Steps', depthInput, depthOutput);
  const constellationsBox = h('input', { type: 'checkbox', checked: isShowingConstellations, onchange: () => {
    isShowingConstellations = constellationsBox.checked;
    localStorage.setItem(SHOW_CONSTELLATIONS, isShowingConstellations ? 'on' : 'off');
    draw();
  } });
  const linkedBox = h('input', { type: 'checkbox', onchange: () => { filter.isLinked = linkedBox.checked; draw({ isNew: true }); } });
  const modes = h('div', { class: 'modes', role: 'group', 'aria-label': 'Star Map' },
    h('button', { type: 'button', onclick: () => showOrbit(null) }, 'Galaxy'),
    h('button', { type: 'button', onclick: () => showOrbit(center ?? space.recent()[0]?.id ?? nodes.toSorted((a, b) => b.links - a.links)[0].id) }, 'Orbit'));
  const filters = h('div', { class: 'map-filters' }, tagSelect, sectorSelect, h('label', { class: 'check' }, linkedBox, 'Hide orphan stars'),
    h('label', { class: 'check' }, constellationsBox, 'Constellations'));
  // Only on small screens, where the filters and colours are behind it.
  const optionsButton = h('button', { type: 'button', class: 'button map-options', 'aria-expanded': 'false', onclick: () => {
    optionsButton.setAttribute('aria-expanded', String(top.classList.toggle('open')));
  } });
  const legend = h('ul', { class: 'legend', 'aria-label': 'Colours' });
  const count = h('p', { class: 'map-count', role: 'status' });
  const message = h('div', { class: 'map-message', hidden: true });
  const pause = pauseButton();
  const tool = (label, name, action) => h('button', { type: 'button', class: 'button text square', 'aria-label': label, title: label, onclick: action }, icon(name));

  const suggestButton = h('button', { type: 'button', class: 'button map-suggest', 'aria-expanded': 'false', onclick: () => (aside?.kind === 'links' ? closeAside() : openAside({ kind: 'links' })) }, 'Suggested links');
  const panel = h('section', { class: 'map-panel', hidden: true });
  const top = h('div', { class: 'map-top' }, modes, centerSelect, depthBox, suggestButton, optionsButton, filters, colorSelect);
  const more = menuButton({ class: 'button text square', 'aria-label': 'More for the map', title: 'More' }, icon('more'), () => [
    ['Saved views…', () => viewsDialog()],
    ['Constellations…', () => constellationsDialog()],
    center === null && [timelapse ? 'Stop the timelapse' : 'Timelapse', () => (timelapse ? stopTimelapse() : startTimelapse())],
    ['Save as picture', () => savePicture()],
  ]);
  const timeBar = h('div', { class: 'map-time', hidden: true, role: 'group', 'aria-label': 'Timelapse' });
  const about = h('div', { class: 'map-about' }, count, legend);
  const tools = h('div', { class: 'map-tools' }, more, tool('Find a path', 'path', () => (aside?.kind === 'path' ? closeAside() : openAside({ kind: 'path', from: center, to: null, stars: null }))), pause,
    tool('Zoom out', 'minus', () => map.zoomBy(1 / 1.4)), tool('Zoom in', 'plus', () => map.zoomBy(1.4)), tool('Show everything', 'fit', () => map.fit()));
  const bottom = h('div', { class: 'map-bottom' }, about, tools);
  // The timelapse goes just above the count and the colours, however many rows they take.
  const bottomSize = new ResizeObserver(() => timeBar.style.setProperty('--below', `${bottom.offsetHeight}px`));
  bottomSize.observe(bottom);

  const starPath = (node) => space.starPath(node.id);
  const map = mapCanvas({
    open(node, event) {
      if (event.ctrlKey || event.metaKey) return window.open(starPath(node), '_blank', 'noopener');
      // Coming back from this star, the map pulls out of it to where you were.
      space.mapReturn = { id: node.id, view: map.isMoved() ? map.getView() : null, center };
      const path = starPath(node);
      const isWarp = !isStill();
      // The page is made while the map flies, and takes over once the flight is well under way. A page that is
      // ready at once would otherwise cut the flight off before anybody saw it.
      const until = performance.now() + FLIGHT_SEEN;
      const through = (swap) => new Promise((done) => { setTimeout(done, until - performance.now()); }).then(swap);
      space.app.go(path, isWarp ? { through } : {}).then(() => {
        // The page comes out of the warp. It is there before the browser draws, so this is its first picture.
        const page = document.getElementById('main')?.firstElementChild;
        if (isWarp && page && location.pathname === path) page.animate([{ opacity: 0.15, transform: 'scale(0.985)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)' });
      });
    },
    menu: (node, at) => openMenu(at, [
      ['Open', () => space.app.go(starPath(node))],
      node.id !== center && [center ? 'Put in the centre' : 'See its orbit', () => showOrbit(node.id)],
      // With one end chosen, the next star is the other one.
      aside?.kind === 'path' && aside.from && aside.from !== node.id
        ? ['Find the path to here', () => openAside({ ...aside, to: node.id, stars: null })]
        : ['Find a path from here…', () => openAside({ kind: 'path', from: node.id, to: null, stars: null })],
    ], { back: map.canvas }),
    // The orbits of sectors have room for their names already.
    insets() {
      const isBeside = !panel.hidden && panel.offsetWidth < map.canvas.clientWidth * 0.6;
      return {
        top: top.offsetHeight + (center ? 72 : 28),
        bottom: Math.max(bottom.offsetHeight, panel.hidden || isBeside ? 0 : panel.offsetHeight) + (center ? 44 : 20),
        side: Math.min(80, map.canvas.clientWidth * 0.1),
        right: isBeside ? panel.offsetWidth : 0,
      };
    },
    covered() {
      const { left, top: above } = map.canvas.getBoundingClientRect();
      return [...top.children, about, tools, timeBar, message, panel].map((part) => part.getBoundingClientRect())
        .filter(({ width, height }) => width && height)
        .map((box) => [box.left - left - 4, box.top - above - 4, box.right - left + 4, box.bottom - above + 4]);
    },
    describe(node) {
      const star = space.star(node.id);
      if (!star) return null;
      const place = space.names.pathOf(star.sectorId).join(' / ');
      const at = changed.get(node.id);
      // The colour goes with what it stands for: the sector, or the first tag.
      const dot = h('i', {});
      dot.style.backgroundColor = node.color;
      const tags = node.tags.slice(0, 4).map((tag) => `#${tag}`).join(' ');
      return [
        h('strong', { class: 'map-card-title' }, star.title),
        h('span', { class: 'map-card-place' }, colorBy === 'sector' && dot, place || 'No sector'),
        h('span', { class: 'map-card-facts' }, [plural(node.links, 'link'), at && `last change ${moment(new Date(at).toISOString())}`].filter(Boolean).join(' · ')),
        tags && h('span', { class: 'map-card-tags' }, colorBy === 'tag' && dot, tags),
      ];
    },
  });

  /** Saves what the map shows as a picture, sharper than the window and without the controls. */
  async function savePicture() {
    const what = center === null ? space.galaxy.name : `${space.star(center)?.title ?? ''} · ${space.galaxy.name}`;
    try {
      const blob = await map.picture({ caption: `${what} · ${plainDate(new Date().toISOString().slice(0, 10))} · ${count.textContent}` });
      const link = h('a', { href: URL.createObjectURL(blob), download: `${what.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Star Map'}.png` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch (error) {
      toast(error.message);
    }
  }

  function drawControls() {
    const isOrbit = center !== null;
    [...modes.children].forEach((button, i) => button.setAttribute('aria-pressed', String(isOrbit === Boolean(i))));
    filters.hidden = isOrbit;
    centerSelect.hidden = !isOrbit;
    depthBox.hidden = !isOrbit;
    suggestButton.hidden = !isOrbit;
    suggestButton.setAttribute('aria-expanded', String(aside?.kind === 'links'));
    depthInput.value = depth;
    depthOutput.textContent = String(depth);
    depthInput.setAttribute('aria-valuetext', plural(depth, 'step'));
    const allTags = new Set(nodes.flatMap((node) => node.tags.flatMap((tag) => tag.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/')))));
    if (!allTags.has(filter.tag)) filter.tag = '';
    if (filter.sector && !space.sector(Number(filter.sector))) filter.sector = '';
    tagSelect.replaceChildren(option('', 'All tags'), ...[...allTags].sort().map((tag) => option(tag, `#${tag}`)));
    tagSelect.value = filter.tag;
    const sectors = space.sectors.map((sector) => [sector.id, space.names.pathOf(sector.id).join(' / ')]).sort((a, b) => a[1].localeCompare(b[1]));
    sectorSelect.replaceChildren(option('', 'All sectors'), ...sectors.map(([id, label]) => option(id, label)));
    sectorSelect.value = filter.sector;
    // Ten thousand choices take a while, so only when the stars changed.
    if (isOrbit && centerStars !== space.stars) {
      centerSelect.replaceChildren(...space.stars.map((star) => option(star.id, star.title)));
      centerStars = space.stars;
    }
    centerSelect.value = center ?? '';
    const active = isOrbit ? 0 : [filter.tag, filter.sector, filter.isLinked].filter(Boolean).length;
    optionsButton.textContent = active ? `Options (${active})` : 'Options';
  }

  /**
   * The colours and what they stand for. Pointing at one lights up its stars, and choosing it flies to them.
   * A colour belongs to one group only, so its stars are the stars of that colour.
   */
  function drawLegend(shown) {
    const present = new Set(shown.map(groupOf));
    const rest = [...present].some((group) => group !== null && !colors.has(group)) ? 'Other' : colorBy === 'tag' ? 'No tag' : 'No sector';
    const entries = [...colors].filter(([group]) => present.has(group)).map(([group, color]) => [nameOf(group), color]);
    if (shown.some((node) => node.color === NO_GROUP_COLOR)) entries.push([rest, NO_GROUP_COLOR]);
    // The map is drawn again often, as five times a second in the timelapse. The colour the keyboard is on stays so.
    const focused = legend.contains(document.activeElement) ? document.activeElement.dataset.color : null;
    dim();
    legend.replaceChildren(...entries.map(([name, color]) => {
      const dot = h('i', {});
      dot.style.backgroundColor = color;
      const isOfIt = (node) => node.color === color;
      const on = () => map.light(isOfIt);
      const off = dim;
      return h('li', {}, h('button', {
        type: 'button', class: 'legend-item', 'aria-label': `${name}: show its stars`, 'data-color': color,
        onpointerenter: on, onpointerleave: off, onfocus: on, onblur: off, onclick: () => map.frame(isOfIt),
      }, dot, name));
    }));
    if (focused) [...legend.querySelectorAll('button')].find((button) => button.dataset.color === focused)?.focus({ preventScroll: true });
  }

  /** With a path on the map, the stars that are not on it are dim. */
  const dim = () => map.light(aside?.stars ? (node) => aside.stars.includes(node) : null);

  function say(...content) {
    message.hidden = !content.length;
    message.replaceChildren(...content);
  }

  /* Drawing */

  function draw({ isNew = false } = {}) {
    // The list of stars is of the galaxy now; the map is loaded again a moment after a star comes or goes.
    if (center !== null && (!space.star(center) || !nodes.some((node) => node.id === center))) center = null;
    if (center === null && aside?.kind === 'links') aside = null;
    const { path = null, hints = [] } = drawAside();
    drawControls();
    if (center !== null) {
      const middle = nodes.find((node) => node.id === center);
      const { rings, nodes: shown } = orbitLayout(middle, neighbours, depth);
      const near = new Set(shown);
      map.show({
        mode: 'orbit', nodes: shown, links: links.filter(({ source, target }) => near.has(source) && near.has(target)), neighbours, center: middle, rings,
        constellations: shownConstellations(near),
        path,
        hints,
      }, { isNew });
      const first = middle.links;
      count.textContent = `${plural(first, 'linked star')}${shown.length > first + 1 ? `, ${shown.length - first - 1} further out` : ''}`;
      map.canvas.setAttribute('aria-label', `The stars around ${middle.title}: ${count.textContent}. Its page has a list of its links. Arrow keys move, plus and minus zoom.`);
      if (first) say();
      else say(h('p', {}, `No links to or from “${middle.title}” yet.`), h('a', { class: 'button', href: starPath(middle) }, 'Open the star'));
      drawLegend(shown);
    } else {
      const until = timelapse && timelapse.from + ((timelapse.to - timelapse.from) * timelapse.step) / TIMELAPSE_STEPS;
      // Only one step forward is a birth. A jump of the slider shows what is there.
      const since = timelapse?.until;
      const isStep = timelapse && since !== undefined && until > since && until - since <= (timelapse.to - timelapse.from) / TIMELAPSE_STEPS + 1;
      if (timelapse) timelapse.until = until;
      const shown = nodes.filter((node) => (!timelapse || (timelapse.born.get(node.id) ?? Infinity) <= until)
        && (path?.includes(node) || ((!filter.isLinked || node.links)
          && (!filter.tag || node.tags.some((tag) => tag === filter.tag || tag.startsWith(`${filter.tag}/`)))
          && (!filter.sector || node.sectors.includes(Number(filter.sector))))));
      const isShown = new Set(shown);
      const lines = links.filter(({ source, target }) => isShown.has(source) && isShown.has(target));
      const orbits = arrange(shown, lines, space.mapBodies);
      const sectors = orbits.flatMap((orbit) => orbit.bodies).filter((body) => body.isSector).sort((a, b) => b.nodes.length - a.nodes.length);
      map.show({
        mode: 'galaxy',
        name: space.galaxy.name,
        nodes: shown,
        links: lines,
        neighbours,
        orbits,
        // A sector someone just removed is still here until the map is loaded again.
        clouds: sectors.map((body) => ({ body, name: space.sector(body.key)?.name ?? '', color: (colorBy === 'sector' && colors.get(body.key)) || PLAIN_CLOUD })),
        constellations: shownConstellations(isShown),
        path,
        fresh: isStep ? shown.filter((node) => timelapse.born.get(node.id) > since) : [],
      }, { isNew });
      if (timelapse) drawTimeBar(until);
      count.textContent = `${shown.length < nodes.length ? `${shown.length} of ` : ''}${plural(nodes.length, 'star')}, ${plural(lines.length, 'link')}`;
      map.canvas.setAttribute('aria-label', `Map of ${space.galaxy.name}: ${count.textContent}, around a sun with the name of the galaxy. The sidebar has a list of all stars. Arrow keys move, plus and minus zoom.`);
      if (shown.length || timelapse) say();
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
    pause.hidden = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /** The constellations, as lines through the stars that are shown. */
  function shownConstellations(isShown) {
    if (!isShowingConstellations) return [];
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return constellations.map(({ name, stars }) => ({ name, nodes: stars.map((id) => byId.get(id)).filter((node) => node && isShown.has(node)) }));
  }
  async function loadConstellations() {
    try {
      ({ constellations } = await api.get(`${space.path}/constellations`));
      if (!isLeft) draw();
    } catch {
      // Without them the map is still the map.
    }
  }

  /* The timelapse: the galaxy as it grew, star by star. A link shows once both its stars are there. */

  async function startTimelapse() {
    if (aside) closeAside();
    let stars;
    try {
      ({ stars } = await api.get(`${space.path}/map/timeline`));
    } catch (error) {
      return toast(error.message);
    }
    if (isLeft || !stars.length) return;
    timelapse = { born: new Map(stars), from: stars[0][1], to: stars.at(-1)[1], step: 0, timer: null };
    timeBar.hidden = false;
    timeBar.replaceChildren(playButton, timeInput, timeLabel, h('button', { type: 'button', class: 'button text', onclick: stopTimelapse }, 'Close'));
    draw();
    // Somebody who asked for less motion starts it themselves.
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play();
    playButton.focus();
  }
  const timeLabel = h('span', { class: 'map-time-date', 'aria-live': 'off' });
  const timeInput = h('input', {
    type: 'range', min: 0, max: TIMELAPSE_STEPS, step: 1, value: 0, 'aria-label': 'Moment',
    oninput: () => {
      pauseTimelapse();
      timelapse.step = Number(timeInput.value);
      draw();
    },
  });
  const playButton = h('button', { type: 'button', class: 'button', onclick: () => (timelapse?.timer ? pauseTimelapse() : play()) }, 'Play');
  function play() {
    if (timelapse.step >= TIMELAPSE_STEPS) timelapse.step = 0;
    playButton.textContent = 'Pause';
    timelapse.timer = setInterval(() => {
      timelapse.step += 1;
      draw();
      if (timelapse.step >= TIMELAPSE_STEPS) pauseTimelapse();
    }, TIMELAPSE_STEP);
  }
  function pauseTimelapse() {
    if (!timelapse) return;
    clearInterval(timelapse.timer);
    timelapse.timer = null;
    playButton.textContent = 'Play';
  }
  function drawTimeBar(until) {
    timeInput.value = timelapse.step;
    const date = plainDate(new Date(until).toISOString().slice(0, 10));
    timeLabel.textContent = date;
    timeInput.setAttribute('aria-valuetext', date);
  }
  function stopTimelapse() {
    pauseTimelapse();
    timelapse = null;
    timeBar.hidden = true;
    draw();
    more.focus();
  }

  /* Next to the map: the way between two stars, and links that could be made. */

  function openAside(next) {
    if (timelapse) stopTimelapse();
    const isOther = aside?.kind !== next.kind;
    aside = next;
    // A path goes through the whole galaxy, so that is what shows.
    if (next.kind === 'path' && next.from && next.to) center = null;
    if (isOther) panel.replaceChildren();
    keepAddress();
    draw({ isNew: !map.isMoved() });
    if (aside?.stars) map.frame((node) => aside.stars.includes(node));
    if (isOther || !next.to) (panel.querySelector('input:placeholder-shown') ?? panel.querySelector('h2'))?.focus({ preventScroll: true });
  }
  function closeAside() {
    const { kind } = aside;
    aside = null;
    keepAddress();
    draw({ isNew: !map.isMoved() });
    if (kind === 'links') suggestButton.focus();
    else tools.querySelector('[aria-label="Find a path"]').focus();
  }
  const keepAddress = () => {
    const ends = aside?.kind === 'path' ? Object.entries({ from: aside.from, to: aside.to }).filter(([, id]) => id) : [];
    const address = new URLSearchParams(ends.length ? ends : center === null ? [] : [['orbit', center]]);
    history.replaceState(null, '', address.size ? `${space.base}?${address}` : space.base);
  };
  const panelHead = (title) => h('div', { class: 'map-panel-head' }, h('h2', { tabindex: -1 }, title),
    h('button', { type: 'button', class: 'button text square', 'aria-label': 'Close', title: 'Close', onclick: closeAside }, icon('close')));
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeAside();
  });

  /** Fills the panel, and gives what of it is on the map: { path } or { hints }. */
  function drawAside() {
    panel.hidden = !aside;
    if (!aside) {
      panel.replaceChildren();
      return {};
    }
    panel.setAttribute('aria-label', aside.kind === 'path' ? 'Find a path' : 'Suggested links');
    return aside.kind === 'path' ? drawPath() : drawSuggestions();
  }

  /** The link to a star in the panel, with its sector when another star has the same name. */
  const starLink = (node) => h('a', { href: starPath(node) }, node.title,
    (titles.get(node.title) ?? 0) > 1 && h('span', { class: 'quiet' }, ` ${space.names.pathOf(space.star(node.id)?.sectorId ?? null).join(' / ') || 'No sector'}`));

  /** A field to choose a star by its name. `star()` gives the one that is in it. */
  const labelOf = (star) => [star.title, space.names.pathOf(star.sectorId).join(' / ')].filter(Boolean).join(' · ');
  function starField(props) {
    const list = h('datalist', { id: `${props.id}-options` });
    let from = null;
    let byLabel;
    const read = () => {
      if (from === space.stars) return;
      from = space.stars;
      byLabel = new Map(from.map((star) => [labelOf(star).toLowerCase(), star]));
      list.replaceChildren(...from.map((star) => h('option', { value: labelOf(star) })));
    };
    const input = h('input', { list: list.id, autocomplete: 'off', placeholder: 'Name of a star', ...props });
    const star = () => {
      read();
      const typed = input.value.trim().toLowerCase();
      return byLabel.get(typed) ?? from.find((one) => one.title.toLowerCase() === typed) ?? null;
    };
    read();
    return { input, list, star };
  }

  let ends = null;
  let found = null;
  function drawPath() {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    if (!panel.querySelector('form')) {
      const find = () => {
        const [from, to] = [ends.from.star(), ends.to.star()];
        openAside({ kind: 'path', from: from?.id ?? null, to: to?.id ?? null, stars: null });
      };
      ends = { from: starField({ id: 'path-from', onchange: find }), to: starField({ id: 'path-to', onchange: find }) };
      found = h('div', { class: 'map-found', role: 'status' });
      panel.replaceChildren(panelHead('Find a path'),
        h('form', { onsubmit: (event) => { event.preventDefault(); find(); } },
          h('div', { class: 'field' }, h('label', { for: 'path-from' }, 'From'), ends.from.input, ends.from.list),
          h('div', { class: 'field' }, h('label', { for: 'path-to' }, 'To'), ends.to.input, ends.to.list),
          h('button', { class: 'button primary' }, 'Find path')),
        found);
    }
    for (const end of ['from', 'to']) {
      const star = space.star(aside[end]);
      if (star && ends[end].star() !== star) ends[end].input.value = labelOf(star);
    }
    const [from, to] = [byId.get(aside.from), byId.get(aside.to)];
    aside.stars = null;
    if (!from || !to) {
      const typed = ['from', 'to'].find((end) => ends[end].input.value.trim() && !ends[end].star());
      found.replaceChildren(h('p', { class: 'quiet' }, typed ? `No star is called “${ends[typed].input.value.trim()}”. Choose one from the list.` : 'Choose two stars to see how links lead from one to the other.'));
      return {};
    }
    if (from === to) {
      found.replaceChildren(h('p', { class: 'quiet' }, 'Choose two different stars.'));
      return {};
    }
    const path = pathBetween(from, to, neighbours);
    if (!path) {
      found.replaceChildren(h('p', {}, `No links lead from “${from.title}” to “${to.title}”.`),
        h('p', { class: 'quiet' }, 'See the orbit of one of them, and its suggested links.'),
        h('button', { type: 'button', class: 'button', onclick: () => { aside = { kind: 'links' }; panel.replaceChildren(); showOrbit(from.id); } }, 'See suggested links'));
      return {};
    }
    aside.stars = path;
    found.replaceChildren(
      h('p', {}, path.length === 2 ? 'These two are linked.' : `${plural(path.length - 1, 'link')}, through ${plural(path.length - 2, 'star')}`),
      h('ol', { class: 'map-way' }, path.map((node) => h('li', {}, starLink(node)))));
    return { path };
  }

  function drawSuggestions() {
    const middle = nodes.find((node) => node.id === center);
    const suggestions = suggestionsFor(middle, neighbours, byTag);
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.star ?? 'head' : isLinking ? 'head' : null;
    const why = ({ through, tags }) => [
      through.length && `Both linked to ${through.slice(0, 2).map((node) => node.title).join(through.length === 2 ? ' and ' : ', ')}${through.length > 2 ? ` and ${through.length - 2} more` : ''}`,
      tags.length && `${through.length ? 'both' : 'Both'} have ${tags.slice(0, 2).map((tag) => `#${tag}`).join(' and ')}`,
    ].filter(Boolean).join(', ');
    panel.replaceChildren(...[
      panelHead('Suggested links'),
      suggestions.length
        ? h('p', { class: 'quiet' }, `Not linked to “${middle.title}” yet, but close to it.`)
        : h('p', { class: 'quiet' }, middle.links || middle.tags.length ? `No other star shares links or tags with “${middle.title}”.` : `Give “${middle.title}” a link or a tag first. Suggestions come from what stars have in common.`),
      suggestions.length > 0 && h('ul', { class: 'map-suggestions' }, suggestions.map((one) => {
        // Pointing at one shows what connects the two.
        const group = new Set([one.node, middle, ...one.through]);
        const on = () => map.light((node) => group.has(node));
        return h('li', { onpointerenter: on, onpointerleave: dim, onfocusin: on, onfocusout: dim },
          h('div', {}, starLink(one.node), h('span', { class: 'quiet' }, why(one))),
          space.mayEdit && h('button', { type: 'button', class: 'button', 'data-star': one.node.id, 'aria-label': `Link to ${one.node.title}`, onclick: (event) => link(middle, one.node, event.currentTarget) }, 'Link'));
      })),
    ].filter(Boolean));
    if (focused) ([...panel.querySelectorAll('[data-star]')].find((button) => button.dataset.star === focused) ?? panel.querySelector('h2')).focus({ preventScroll: true });
    return { hints: suggestions.map((one) => one.node) };
  }

  /** Writes the link at the end of the star. The map hears of it as of any other link. */
  let isLinking = false;
  async function link(from, to, button) {
    // A button that is off loses the focus. It goes to the top of the list once the link is there.
    isLinking = true;
    button.disabled = true;
    try {
      await api.post(`${space.path}/stars/${from.id}/links`, { to: to.id });
      toast(`A link to “${to.title}” is at the end of “${from.title}”.`);
      await reload();
    } catch (error) {
      toast(error.message);
      button.disabled = false;
      button.focus();
    }
    isLinking = false;
  }

  /* Saved views: yours only. */

  const stateNow = () => ({
    mode: center === null ? 'galaxy' : 'orbit',
    center,
    depth,
    tag: filter.tag || null,
    sector: filter.sector ? Number(filter.sector) : null,
    isLinked: filter.isLinked,
    colorBy,
    ...map.getView(),
  });
  function apply(state) {
    // The dialog can outlive the map, as when another page was opened meanwhile.
    if (isLeft) return;
    if (timelapse) stopTimelapse();
    aside = null;
    center = state.mode === 'orbit' && space.star(state.center) ? state.center : null;
    depth = state.depth;
    Object.assign(filter, { tag: state.tag ?? '', sector: state.sector && space.sector(state.sector) ? String(state.sector) : '', isLinked: state.isLinked });
    linkedBox.checked = state.isLinked;
    colorBy = state.colorBy;
    colorSelect.value = colorBy;
    paint();
    history.replaceState(null, '', center === null ? space.base : `${space.base}?orbit=${center}`);
    draw({ isNew: true });
    map.setView(state);
    map.canvas.focus();
  }
  async function viewsDialog() {
    let views;
    try {
      ({ views } = await api.get(`${space.path}/map-views`));
    } catch (error) {
      return toast(error.message);
    }
    const list = h('ul', { class: 'map-views' });
    const name = h('input', { id: 'view-name', maxlength: 60, autocomplete: 'off', required: true });
    const { dialog } = openDialog({ class: 'ask', 'aria-labelledby': 'views-title' },
      h('h2', { id: 'views-title' }, 'Saved views'),
      list,
      h('form', {
        class: 'map-view-form',
        onsubmit: async (event) => {
          event.preventDefault();
          try {
            const { view } = await api.post(`${space.path}/map-views`, { name: name.value, state: stateNow() });
            views = [...views.filter((one) => one.id !== view.id), view].sort((a, b) => a.name.localeCompare(b.name));
            name.value = '';
            drawList();
            toast(`“${view.name}” is saved.`);
          } catch (error) {
            toast(error.message);
          }
        },
      },
      h('div', { class: 'field' }, h('label', { for: 'view-name' }, 'Save what you see now as'), name),
      h('div', { class: 'form-actions' },
        h('button', { class: 'button primary' }, 'Save view'),
        h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Close'))));
    function drawList() {
      list.replaceChildren(...views.length ? views.map((view) => h('li', {},
        h('button', { type: 'button', class: 'button text', onclick: () => { dialog.close(); apply(view.state); } }, view.name),
        confirmButton('Delete', 'Delete it?', async () => {
          await api.del(`${space.path}/map-views/${view.id}`);
          views = views.filter((one) => one.id !== view.id);
          drawList();
          name.focus();
        }))) : [h('li', { class: 'quiet' }, 'None yet. A view keeps the filters, the star in the centre and where you look.')]);
    }
    drawList();
    name.focus();
  }

  /* Constellations: for the whole crew; editors make them. */

  async function constellationsDialog() {
    const list = h('ul', { class: 'map-views' });
    const chosen = [];
    const picked = h('ol', { class: 'constellation-stars' });
    const name = h('input', { id: 'constellation-name', maxlength: 60, autocomplete: 'off', required: true });
    const { input: starInput, list: options, star: typedStar } = starField({ id: 'constellation-star', placeholder: '' });
    function drawPicked() {
      picked.replaceChildren(...chosen.map((star, i) => h('li', {}, star.title, h('button', {
        type: 'button', class: 'button text square', 'aria-label': `Take out “${star.title}”`, title: 'Take out',
        onclick: () => { chosen.splice(i, 1); drawPicked(); starInput.focus(); },
      }, icon('close', 16)))));
    }
    function addStar() {
      const star = typedStar();
      if (!star) return toast('Choose a star from the list.');
      if (chosen.includes(star)) return toast(`“${star.title}” is in it already.`);
      chosen.push(star);
      starInput.value = '';
      drawPicked();
      starInput.focus();
    }
    const { dialog } = openDialog({ class: 'ask wide', 'aria-labelledby': 'constellations-title' },
      h('h2', { id: 'constellations-title' }, 'Constellations'),
      h('p', {}, 'A constellation is a named line through stars, drawn on the map for the whole crew.'),
      list,
      space.mayEdit && h('form', {
        class: 'map-view-form',
        onsubmit: async (event) => {
          event.preventDefault();
          try {
            await api.post(`${space.path}/constellations`, { name: name.value, stars: chosen.map((star) => star.id) });
            toast(`“${name.value.trim()}” is on the map.`);
            name.value = '';
            chosen.length = 0;
            drawPicked();
            await loadConstellations();
            drawList();
          } catch (error) {
            toast(error.message);
          }
        },
      },
      h('h3', {}, 'A new constellation'),
      h('div', { class: 'field' }, h('label', { for: 'constellation-name' }, 'Name'), name),
      h('div', { class: 'field' }, h('label', { for: 'constellation-star' }, 'Stars, in the order of the line'),
        h('div', { class: 'in-line' }, starInput, h('button', { type: 'button', class: 'button', onclick: addStar }, 'Add star')), options),
      picked,
      h('div', { class: 'form-actions' }, h('button', { class: 'button primary' }, 'Save constellation'))),
      h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, 'Close')));
    starInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      addStar();
    });
    function drawList() {
      list.replaceChildren(...constellations.length ? constellations.map((one) => h('li', {},
        h('span', { class: 'crew-name' }, h('strong', {}, one.name),
          h('span', { class: 'quiet' }, one.stars.map((id) => space.star(id)?.title).filter(Boolean).join(' → ') || 'Its stars are in Wreckage')),
        space.mayEdit && confirmButton('Delete', 'Delete it?', async () => {
          await api.del(`${space.path}/constellations/${one.id}`);
          await loadConstellations();
          drawList();
          dialog.querySelector('h2').focus();
        }))) : [h('li', { class: 'quiet' }, space.mayEdit ? 'None yet. Make one below.' : 'None yet.')]);
    }
    dialog.querySelector('h2').tabIndex = -1;
    drawList();
    (space.mayEdit ? name : dialog.querySelector('h2')).focus();
  }

  function showOrbit(id) {
    // The timelapse is of the galaxy. Drawn just below; focus stays where the reader is.
    if (id !== null && timelapse) {
      pauseTimelapse();
      timelapse = null;
      timeBar.hidden = true;
    }
    center = id;
    // An orbit and a path do not go together.
    if (aside?.kind === 'path') aside = null;
    keepAddress();
    draw({ isNew: true });
  }

  async function reload() {
    try {
      const fresh = await api.get(`${space.path}/map`);
      if (isLeft) return;
      data = fresh;
      changed = new Map(data.changed);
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
  if (aside?.stars) map.frame((node) => aside.stars.includes(node));
  // Back from the page of the star that was opened here, the map pulls out of it.
  const back = space.mapReturn;
  space.mapReturn = null;
  if (back && space.current === `/star/${back.id}`) map.returnFrom(back.id, back.center === center ? back.view : null);
  loadConstellations();
  const offs = [
    space.live.on('links', reloadSoon), space.on('tree', reloadSoon), space.live.on('people', drawPeople), space.live.on('constellations', loadConstellations),
  ];
  pause.addEventListener('click', map.redraw);
  sunPhoto().then(async ({ src }) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    map.setSun(image);
  }).catch(() => {}); // Then the centre is a plain golden sun.

  return {
    title: `Star Map · ${space.galaxy.name}`,
    content: h('div', { class: 'map' }, h('h1', { class: 'unseen' }, 'Star Map'), map.canvas, map.marker, map.card, top, timeBar, bottom, message, panel),
    shown: () => map.redraw(),
    leave() {
      isLeft = true;
      clearTimeout(timer);
      stopForming();
      pauseTimelapse();
      bottomSize.disconnect();
      offs.forEach((off) => off());
      map.stop();
    },
  };
}
