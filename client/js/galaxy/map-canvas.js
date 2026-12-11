import { h } from '../dom.js';
import { EDGE, isStill, isWave } from '../sun-show.js';
import { angleOf, radiusFor, SUN, TURN } from './map-layout.js';

// Draws the Star Map and handles moving around in it. It only draws when something changes: while the
// orbits turn, stars glide to their place, the view moves or a star pulses.

const NEBULA = 256; // pixels of the small picture that becomes a cloud
const CLOUD = 120; // how far a cloud reaches around its star
const CALM = 30; // milliseconds between two pictures when the orbits only turn, which is slow
const FADE = 0.25; // seconds in which a name appears or goes
const CLICK = 5; // a press that moves further than this is a drag
const INK = '#f3f6ff';
const INK_2 = '#bcc8ea';
const SPACE = '#03050c';
const GOLD = '#ffbe3d';
/** From this many stars on, small ones are drawn as dots without their glow, which is slow to draw ten thousand times. */
const MANY = 2000;

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);
const withAlpha = (hex, alpha) => `${hex}${Math.round(clamp(alpha, 0, 1) * 255).toString(16).padStart(2, '0')}`;

function painted(size, paint) {
  const canvas = h('canvas', { width: size, height: size });
  const c = canvas.getContext('2d');
  c.translate(size / 2, size / 2);
  paint(c, size / 2);
  return canvas;
}

/** A star of this colour with its glow. The star itself is an eighth of the picture. */
const starSprite = (color, hasRays) => painted(128, (c, half) => {
  const glow = c.createRadialGradient(0, 0, 0, 0, 0, half);
  glow.addColorStop(0, withAlpha(color, 0.75));
  glow.addColorStop(0.16, withAlpha(color, 0.32));
  glow.addColorStop(0.45, withAlpha(color, 0.08));
  glow.addColorStop(1, withAlpha(color, 0));
  c.fillStyle = glow;
  c.fillRect(-half, -half, half * 2, half * 2);
  if (hasRays) {
    c.fillStyle = withAlpha(color, 0.85);
    c.beginPath();
    for (let i = 0; i < 4; i += 1) {
      const angle = (i * Math.PI) / 2;
      c.lineTo(Math.cos(angle) * half * 0.46, Math.sin(angle) * half * 0.46);
      c.lineTo(Math.cos(angle + Math.PI / 4) * half * 0.09, Math.sin(angle + Math.PI / 4) * half * 0.09);
    }
    c.fill();
  }
  const core = c.createRadialGradient(0, 0, 0, 0, 0, half / 8);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.45, withAlpha(color, 1));
  core.addColorStop(1, withAlpha(color, 1));
  c.fillStyle = core;
  c.beginPath();
  c.arc(0, 0, half / 8, 0, 7);
  c.fill();
});
const cloudSprite = (color) => painted(96, (c, half) => {
  const cloud = c.createRadialGradient(0, 0, 0, 0, 0, half);
  cloud.addColorStop(0, withAlpha(color, 0.1));
  cloud.addColorStop(0.5, withAlpha(color, 0.045));
  cloud.addColorStop(1, withAlpha(color, 0));
  c.fillStyle = cloud;
  c.fillRect(-half, -half, half * 2, half * 2);
});

const SPRITES = { star: (color) => starSprite(color, false), bright: (color) => starSprite(color, true), cloud: cloudSprite };

/** Far stars behind the map. They move along a little, which gives it depth. */
const dust = Array.from({ length: 260 }, (_, i) => {
  const random = (n) => { const value = Math.sin((i + 1) * n) * 43_758.5453; return value - Math.floor(value); };
  return { x: random(12.9898), y: random(78.233), size: 0.4 + random(37.719) ** 3 * 1.1, alpha: 0.15 + random(94.673) * 0.4, depth: 0.04 + random(5.171) * 0.1 };
});

/**
 * `scene` is what to show: { mode, nodes, links, neighbours } and
 * - for the galaxy: { name, orbits, clouds }, with the orbits from arrange() and a cloud { body, name, color } for each sector
 * - for the orbit of one star: { center, rings }
 * and in both, constellations: [{ name, nodes }], lines through stars in order.
 * open(node, event) and menu(node, {x, y}) are called for the star under the pointer, and insets() tells
 * how much of the edges is covered.
 */
export function mapCanvas({ open, menu, insets }) {
  const canvas = h('canvas', { tabindex: 0, role: 'application' });
  // Where the sun is, for the wave when signing out.
  const marker = h('i', { class: 'map-sun', 'data-sun': 0.5, hidden: true });
  const c = canvas.getContext('2d');
  const sprites = new Map();
  const sprite = (kind, color) => {
    const key = kind + color;
    if (!sprites.has(key)) sprites.set(key, SPRITES[kind](color));
    return sprites.get(key);
  };
  const widths = new Map();
  let scene = null;
  let size = { width: 0, height: 0 };
  let ratio = 1;
  const view = { x: 0, y: 0, zoom: 1 };
  let goal = { x: 0, y: 0, zoom: 1 };
  let drift = null;
  let hovered = null;
  let pulses = new Map(); // node → { color, isEditing }
  let turned = 0;
  let speed = 0;
  let grown = 1; // from 0 to 1 while the rings spread from the centre
  let frame = 0;
  let isStepping = false; // a step that moves the view must not ask for a second frame
  let last = 0;
  let drawn = 0;
  let isDirty = true;
  let isGliding = false;
  let isFading = false;
  let fitZoom = 1;
  let stretch = [1, 1]; // of the orbits in the galaxy view, to the form of the window
  let labels = new Map(); // the names of the last picture
  let hasMoved = false; // by the reader, after which the map does not fit itself any more
  let sun = null;

  /* Places */

  const flat = () => clamp(size.height / size.width, 0.5, 1.6);
  /** The middle of a sector, or a star without one. Sectors keep upright, so that their names stay where they are. */
  const middleOf = (body) => ({ x: Math.cos(angleOf(body)) * body.nowDistance * stretch[0], y: Math.sin(angleOf(body)) * body.nowDistance * stretch[1] });
  const place = (node) => {
    if (scene.mode === 'galaxy') {
      const { x, y } = middleOf(node.body);
      return { x: x + node.nowX, y: y + node.nowY };
    }
    const { angle, distance } = node.orbit;
    const now = angle + turned;
    const reach = distance * (1 - (1 - grown) ** 4);
    return { x: Math.cos(now) * reach, y: Math.sin(now) * reach * flat() };
  };
  const toScreen = ({ x, y }) => [(x - view.x) * view.zoom + size.width / 2, (y - view.y) * view.zoom + size.height / 2];
  const toWorld = (px, py, from = view) => [(px - size.width / 2) / from.zoom + from.x, (py - size.height / 2) / from.zoom + from.y];
  /** Stars grow slower than the map does, so that zooming in makes room. */
  const drawnRadius = (node) => (node === scene.center ? 30 * view.zoom ** 0.8 : radiusFor(node.links) * view.zoom ** 0.55);
  const sunRadius = () => SUN * view.zoom ** 0.8;

  /** How far the stars get from the sun, across and down. */
  function reach() {
    if (scene?.mode === 'orbit') return [scene.rings.at(-1), scene.rings.at(-1) * flat()];
    return stretch.map((factor) => Math.max(2 * SUN, ...(scene?.orbits ?? []).map(({ distance, edge }) => distance * factor + edge - distance)));
  }
  /** The part of the canvas that no control covers. */
  function room() {
    const { top, bottom, side } = insets();
    return { width: Math.max(80, size.width - 2 * side), height: Math.max(80, size.height - top - bottom), lower: (top - bottom) / 2 };
  }
  /** In a wide window the orbits are wide. They only get further apart, so nothing can touch. */
  function shape() {
    const outer = scene?.orbits?.at(-1);
    if (!outer || !size.width) return;
    const { width, height } = room();
    const longer = (Math.max(width / height, height / width) * outer.edge - (outer.edge - outer.distance)) / outer.distance;
    const factor = clamp(longer, 1, 2);
    stretch = width > height ? [factor, 1] : [1, factor];
  }

  /* Moving */

  const wake = () => {
    if (frame || isStepping || !canvas.isConnected) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  };
  const redraw = () => {
    isDirty = true;
    wake();
  };
  function moveTo(next, { isInstant = false } = {}) {
    // There is always something to see.
    const zoom = clamp(next.zoom, 0.08, 5);
    const [across, down] = reach();
    const [w, hi] = [across + size.width / zoom / 3, down + size.height / zoom / 3];
    goal = { x: clamp(next.x, -w, w), y: clamp(next.y, -hi, hi), zoom };
    if (isInstant || matchMedia('(prefers-reduced-motion: reduce)').matches) Object.assign(view, goal);
    redraw();
  }
  /** Shows all stars, wherever they get on their way around. */
  function fit(options) {
    if (!scene || !size.width) return;
    const [across, down] = reach();
    const { width, height, lower } = room();
    fitZoom = clamp(Math.min(width / across, height / down) / 2, 0.08, 1.6);
    moveTo({ x: 0, y: -lower / fitZoom, zoom: fitZoom }, options);
  }
  function zoomBy(factor, px = size.width / 2, py = size.height / 2) {
    hasMoved = true;
    drift = null;
    const zoom = clamp(goal.zoom * factor, 0.08, 5);
    // The point under the pointer stays there.
    const [x, y] = toWorld(px, py, goal);
    moveTo({ x: x - (px - size.width / 2) / zoom, y: y - (py - size.height / 2) / zoom, zoom });
  }

  /** Moves stars and sectors towards their place. */
  function glide(passed) {
    const share = isStill() ? 1 : 1 - Math.exp(-passed * 4.5);
    let furthest = 0;
    const move = (thing, now, wanted, size = 1) => {
      const rest = wanted - thing[now];
      thing[now] += rest * share;
      furthest = Math.max(furthest, Math.abs(rest * size));
    };
    for (const node of scene.nodes) {
      move(node, 'nowX', node.x);
      move(node, 'nowY', node.y);
    }
    for (const body of scene.orbits.flatMap((orbit) => orbit.bodies)) {
      move(body, 'nowDistance', body.distance);
      move(body, 'nowSlot', body.slot, body.distance);
    }
    isGliding = share < 1 && furthest > 0.1;
  }

  function step(now) {
    frame = 0;
    // The time of a frame can be before the moment it was asked for, when the browser was busy.
    const passed = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    if (!canvas.isConnected || !scene) return;
    let isBusy = false;
    isStepping = true;

    if (isGliding) {
      glide(passed);
      isBusy = true;
    }
    if (drift) {
      moveTo({ x: goal.x + drift.x * passed, y: goal.y + drift.y * passed, zoom: goal.zoom }, { isInstant: true });
      const slower = Math.exp(-passed * 5);
      drift = Math.hypot(drift.x, drift.y) * view.zoom > 8 ? { x: drift.x * slower, y: drift.y * slower } : null;
      isBusy = true;
    }
    const share = 1 - Math.exp(-passed * 14);
    const away = Math.abs(goal.x - view.x) * view.zoom + Math.abs(goal.y - view.y) * view.zoom + Math.abs(Math.log(goal.zoom / view.zoom)) * 200;
    if (away > 0.1) {
      view.x += (goal.x - view.x) * share;
      view.y += (goal.y - view.y) * share;
      view.zoom *= (goal.zoom / view.zoom) ** share;
      isBusy = true;
    }
    if (scene.mode === 'orbit' && grown < 1) {
      grown = Math.min(1, grown + passed / 0.7);
      isBusy = true;
    }
    // Holds still while you point at a star, so that you can click it, and when you are so close that stars
    // would leave the window.
    const wanted = isStill() || hovered ? 0 : clamp(2 - view.zoom / fitZoom, 0, 1);
    speed += (wanted - speed) * (1 - Math.exp(-passed * 5));
    if (wanted < 0.01 && speed < 0.01) speed = 0;
    const way = passed * speed * 2 * Math.PI;
    turned += way / TURN;
    for (const orbit of scene.orbits ?? []) orbit.phase += way / orbit.period;
    if (isFading || (!isStill() && [...pulses.values()].some((pulse) => pulse.isEditing))) isBusy = true;

    if ((isBusy || isDirty || now - drawn > CALM) && !isWave()) draw(now);
    isDirty = false;
    isStepping = false;
    if (isBusy || isFading || speed || wanted) frame = requestAnimationFrame(step);
  }

  /* Drawing */

  function paintCloud({ body, color }) {
    const far = Math.max(...body.nodes.map((node) => Math.hypot(node.x, node.y))) + CLOUD;
    const scale = NEBULA / 2 / far;
    const picture = painted(NEBULA, (n) => {
      for (const { x, y } of body.nodes) n.drawImage(sprite('cloud', color), (x - CLOUD) * scale, (y - CLOUD) * scale, 2 * CLOUD * scale, 2 * CLOUD * scale);
    });
    return { picture, far };
  }
  function drawClouds() {
    c.imageSmoothingQuality = 'high';
    for (const cloud of scene.clouds) {
      cloud.painted ??= paintCloud(cloud);
      const [x, y] = toScreen(middleOf(cloud.body));
      const half = cloud.painted.far * view.zoom * Math.min(1, cloud.body.nowDistance / cloud.body.distance);
      c.drawImage(cloud.painted.picture, x - half, y - half, half * 2, half * 2);
    }
  }

  function drawRings() {
    const [x, y] = toScreen({ x: 0, y: 0 });
    const isGalaxy = scene.mode === 'galaxy';
    const [across, down] = isGalaxy ? stretch : [1, flat()];
    c.strokeStyle = 'rgb(140 170 255 / 0.34)';
    c.lineWidth = 1;
    for (const ring of isGalaxy ? scene.orbits.map((orbit) => orbit.bodies[0].nowDistance) : scene.rings) {
      c.beginPath();
      c.ellipse(x, y, ring * view.zoom * across, ring * view.zoom * down, 0, 0, 7);
      c.stroke();
    }
  }

  function drawLinks(spots) {
    const line = (links, color, width) => {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      for (const { source, target } of links) {
        const [ax, ay] = spots.get(source);
        const [bx, by] = spots.get(target);
        c.moveTo(ax, ay);
        c.lineTo(bx, by);
      }
      c.stroke();
    };
    const chosen = hovered ?? scene.center;
    if (!chosen) return line(scene.links, `rgb(150 178 255 / ${clamp(0.16 + 0.12 * view.zoom, 0.16, 0.34)})`, 1);
    line(scene.links, `rgb(150 178 255 / ${hovered ? 0.09 : 0.14})`, 1);
    line(scene.links.filter(({ source, target }) => source === chosen || target === chosen), `rgb(255 214 133 / ${hovered ? 0.85 : 0.5})`, 1.25);
  }

  function drawSun([x, y], radius) {
    c.globalAlpha = 1;
    c.drawImage(sprite('star', GOLD), x - radius * 3.4, y - radius * 3.4, radius * 6.8, radius * 6.8);
    c.save();
    c.beginPath();
    c.arc(x, y, radius, 0, 7);
    c.fillStyle = GOLD;
    c.fill();
    c.clip();
    if (sun) {
      const part = sun.width * EDGE;
      c.drawImage(sun, sun.width / 2 - part, sun.height / 2 - part, part * 2, part * 2, x - radius, y - radius, radius * 2, radius * 2);
    }
    c.restore();
  }

  function drawStars(spots, now) {
    const near = hovered && scene.neighbours.get(hovered);
    // In a large galaxy seen from far away, the small stars are dots, painted per colour in one go.
    const dots = scene.nodes.length >= MANY ? new Map() : null;
    for (const node of scene.nodes) {
      const [x, y] = spots.get(node);
      const radius = drawnRadius(node);
      if (x < -60 || y < -60 || x > size.width + 60 || y > size.height + 60) continue;
      if (dots && radius < 2.2 && node.links < 8 && !pulses.has(node) && node !== scene.center && node !== hovered) {
        const key = !hovered || near?.has(node) ? node.color : `${node.color}dim`;
        if (!dots.has(key)) dots.set(key, []);
        dots.get(key).push(x, y, Math.max(0.8, radius * 0.9));
        continue;
      }
      const pulse = pulses.get(node);
      if (pulse) {
        const beat = pulse.isEditing && !isStill() ? 0.5 + 0.5 * Math.sin(now / 420) : 0.5;
        const reach = pulse.isEditing ? radius * 4 + 10 + beat * 12 : radius * 2 + 8;
        c.globalAlpha = pulse.isEditing ? 0.55 + beat * 0.45 : 0.5;
        c.drawImage(sprite('star', pulse.color), x - reach, y - reach, reach * 2, reach * 2);
        c.strokeStyle = pulse.color;
        c.lineWidth = 1.75;
        c.beginPath();
        c.arc(x, y, radius + 4 + (pulse.isEditing ? beat * 4 : 0), 0, 7);
        c.stroke();
      }
      if (node === scene.center) {
        drawSun([x, y], radius);
        continue;
      }
      c.globalAlpha = !hovered || node === hovered || near?.has(node) ? 1 : 0.28;
      const reach = radius * 8;
      c.drawImage(sprite(node.links >= 8 ? 'bright' : 'star', node.color), x - reach, y - reach, reach * 2, reach * 2);
    }
    for (const [key, list] of dots ?? []) {
      const isDim = key.endsWith('dim');
      c.globalAlpha = isDim ? 0.28 : 0.95;
      c.fillStyle = isDim ? key.slice(0, -3) : key;
      c.beginPath();
      for (let i = 0; i < list.length; i += 3) c.rect(list[i] - list[i + 2], list[i + 1] - list[i + 2], list[i + 2] * 2, list[i + 2] * 2);
      c.fill();
    }
    c.globalAlpha = 1;
  }

  /** The constellations whose line has two stars or more on the map, with the places of those stars. */
  const constellationsShown = (spots) => (scene.constellations ?? [])
    .map(({ name, nodes }) => ({ name, points: nodes.filter((node) => spots.has(node)).map((node) => spots.get(node)) }))
    .filter(({ points }) => points.length >= 2);

  /** Constellations: a dashed gold line through their stars. Their names are written with the other names. */
  function drawConstellations(spots) {
    const shown = constellationsShown(spots);
    if (!shown.length) return;
    c.save();
    c.strokeStyle = withAlpha(GOLD, hovered ? 0.3 : 0.62);
    c.lineWidth = 1.5;
    c.setLineDash([6, 5]);
    for (const { points } of shown) {
      c.beginPath();
      points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.stroke();
    }
    c.restore();
  }

  const widthOf = (text, font) => {
    const key = `${font}${text}`;
    if (!widths.has(key)) {
      c.font = font;
      widths.set(key, c.measureText(text).width);
    }
    return widths.get(key);
  };
  function write(text, x, y, font, color) {
    c.font = font;
    c.lineWidth = 4;
    c.strokeStyle = withAlpha(SPACE, 0.85);
    c.strokeText(text, x, y);
    c.fillStyle = color;
    c.fillText(text, x, y);
  }

  function drawNames(spots, passed) {
    c.textAlign = 'center';
    c.lineJoin = 'round';
    const taken = [];
    const before = labels;
    labels = new Map();
    isFading = false;

    /**
     * Writes a name on the first of these lines where it fits. As the orbits turn, names get in each other's way:
     * then one fades, and it only changes lines while nobody sees it.
     */
    function put(key, text, x, lines, { font, color, body, alpha = 1, rise = 12, isSure = false, isBlocked = () => false }) {
      const label = before.get(key) ?? { line: 0, isOn: false, shown: null };
      labels.set(key, label);
      // On its way out from the sun, it has no name yet.
      if (body && body.nowDistance < body.distance * 0.92) {
        label.shown = 0;
        return;
      }
      const half = widthOf(text, font) / 2 + 3;
      const isFree = (line) => {
        // What is there stays until it is really in the way. Otherwise it would blink.
        const slack = label.isOn ? -2 : 3;
        const box = [x - half - slack, lines[line] - rise - slack, x + half + slack, lines[line] + 4 + slack];
        return !isBlocked(box) && !taken.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);
      };
      const choices = label.shown ? [label.line] : [...lines.keys()];
      const found = isSure ? 0 : choices.find((line) => line < lines.length && isFree(line));
      label.isOn = found !== undefined;
      if (label.isOn) {
        label.line = found;
        taken.push([x - half, lines[found] - rise, x + half, lines[found] + 4]);
      }
      const goal = label.isOn ? 1 : 0;
      if (label.shown === null || isStill()) label.shown = goal;
      else label.shown = clamp(label.shown + (label.isOn ? passed : -passed) / FADE, 0, 1);
      isFading ||= label.shown !== goal;
      if (!label.shown) return;
      c.globalAlpha = alpha * label.shown;
      write(text, x, lines[Math.min(label.line, lines.length - 1)], font, color);
    }
    const short = (text, most) => (text.length > most ? `${text.slice(0, most - 2).trimEnd()}…` : text);

    if (scene.mode === 'galaxy') {
      c.letterSpacing = '0.02em';
      const [x, y] = toScreen({ x: 0, y: 0 });
      put('sun', short(scene.name, 34), x, [y + sunRadius() + 24], { font: '600 18px Sora, sans-serif', color: INK, rise: 18, isSure: true });
      // The names of the sectors make way when you come closer.
      const alpha = clamp(2 - view.zoom / Math.max(1, fitZoom), 0, 1) * (hovered ? 0.4 : 1);
      for (const { body, name } of alpha > 0.05 ? scene.clouds : []) {
        const middle = sum(body.nodes, (node) => spots.get(node)[0]) / body.nodes.length;
        const highest = Math.min(...body.nodes.map((node) => spots.get(node)[1]));
        const lowest = Math.max(...body.nodes.map((node) => spots.get(node)[1]));
        put(body, name, middle, [highest - 30, lowest + 46], { font: '600 15px Sora, sans-serif', color: INK, body, alpha, rise: 16 });
      }
      c.letterSpacing = '0px';
    }

    // The name of a constellation goes above its highest star, or below it when that place is taken.
    for (const { name, points } of constellationsShown(spots)) {
      const [x, y] = points.reduce((top, point) => (point[1] < top[1] ? point : top));
      put(`constellation ${name}`, name, x, [y - 24, y + 32], { font: 'italic 600 13px Sora, sans-serif', color: GOLD, alpha: hovered ? 0.4 : 0.95, rise: 13 });
    }

    const near = hovered && scene.neighbours.get(hovered);
    // Closer by there is room for more names. The stars with most links go first.
    const least = scene.mode === 'orbit' || view.zoom > 1.1 ? 0 : 9 * (1 - view.zoom / 1.1);
    // A name does not cover a star either. In an orbit, where stars are on one line, there would be few names left.
    const cores = scene.mode === 'orbit' ? [] : [...spots].filter(([, [x, y]]) => x > 0 && y > 0 && x < size.width && y < size.height);
    for (const node of new Set([hovered, scene.center, ...scene.byLinks].filter(Boolean))) {
      const isChosen = node === hovered;
      if (!isChosen && hovered && !near.has(node) && node !== scene.center) continue;
      if (!isChosen && !hovered && node.links < least) break;
      const [x, y] = spots.get(node);
      if (x < -80 || y < -20 || x > size.width + 80 || y > size.height + 20) continue;
      const radius = drawnRadius(node);
      if (isChosen) {
        const font = '600 14px Inter, sans-serif';
        const half = widthOf(node.title, font) / 2 + 9;
        put('chosen', node.title, clamp(x, half, Math.max(half, size.width - half)), [y + radius + 18], { font, color: INK, isSure: true });
        continue;
      }
      put(node, short(node.title, 34), x, scene.mode === 'orbit' ? [y + radius + 15] : [y + radius + 15, y - radius - 8], {
        font: '500 12.5px Inter, sans-serif',
        color: INK_2,
        body: scene.mode === 'galaxy' && node.body,
        isBlocked: (box) => cores.some(([other, [ox, oy]]) => other !== node && ox > box[0] - 3 && ox < box[2] + 3 && oy > box[1] - 3 && oy < box[3] + 3),
      });
    }
    c.globalAlpha = 1;
  }

  /** Keeps the marker on the sun, as long as that is on the canvas. */
  function mark(x, y, radius) {
    const isOn = x > 0 && y > 0 && x < size.width && y < size.height;
    const place = isOn ? [x - radius, y - radius, radius * 2].map((value) => value.toFixed(1)).join() : '';
    if (place === marker.dataset.place) return;
    marker.dataset.place = place;
    marker.hidden = !isOn;
    Object.assign(marker.style, { left: `${x - radius}px`, top: `${y - radius}px`, width: `${radius * 2}px`, height: `${radius * 2}px` });
  }

  function draw(now) {
    const passed = clamp((now - drawn) / 1000, 0, 0.05);
    drawn = now;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.fillStyle = SPACE;
    c.fillRect(0, 0, size.width, size.height);
    c.fillStyle = '#cdd8f6';
    for (const one of dust) {
      const x = (((one.x * size.width - view.x * one.depth) % size.width) + size.width) % size.width;
      const y = (((one.y * size.height - view.y * one.depth) % size.height) + size.height) % size.height;
      c.globalAlpha = one.alpha;
      c.fillRect(x, y, one.size * 1.6, one.size * 1.6);
    }
    c.globalAlpha = 1;
    if (scene.mode === 'galaxy') drawClouds();
    drawRings();
    const spots = new Map(scene.nodes.map((node) => [node, toScreen(place(node))]));
    scene.spots = spots;
    drawLinks(spots);
    drawConstellations(spots);
    const middle = toScreen({ x: 0, y: 0 });
    if (scene.mode === 'galaxy') drawSun(middle, sunRadius());
    drawStars(spots, now);
    drawNames(spots, passed);
    mark(...middle, scene.center ? drawnRadius(scene.center) : sunRadius());
  }

  /* Pointer and keys */

  /** The star at this point. The one that is lit up counts from further away, because it moves on a little before it stops. */
  function starAt(px, py, reach) {
    const gapTo = (node, [x, y]) => Math.hypot(px - x, py - y) - drawnRadius(node);
    let best = null;
    let nearest = Infinity;
    for (const [node, at] of scene?.spots ?? []) {
      const gap = gapTo(node, at);
      if (gap < reach && gap < nearest) [best, nearest] = [node, gap];
    }
    const lit = scene?.spots?.get(hovered);
    return best ?? (lit && gapTo(hovered, lit) < reach * 2 ? hovered : null);
  }
  function point(node) {
    if (node === hovered) return;
    hovered = node;
    canvas.style.cursor = node ? 'pointer' : '';
    redraw();
  }
  const spot = (event) => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  const pressed = new Map();
  let press = null;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    canvas.setPointerCapture(event.pointerId);
    pressed.set(event.pointerId, spot(event));
    drift = null;
    Object.assign(goal, view);
    press = pressed.size === 1 ? { at: spot(event), moved: 0, track: [] } : { moved: Infinity, track: [] };
  });
  canvas.addEventListener('pointermove', (event) => {
    const now = spot(event);
    const before = pressed.get(event.pointerId);
    if (!before) {
      if (event.pointerType === 'mouse') point(starAt(...now, 8));
      return;
    }
    if (pressed.size === 2) {
      const other = [...pressed].find(([id]) => id !== event.pointerId)[1];
      const factor = Math.hypot(now[0] - other[0], now[1] - other[1]) / Math.max(1, Math.hypot(before[0] - other[0], before[1] - other[1]));
      pressed.set(event.pointerId, now);
      const [x, y] = toWorld((before[0] + other[0]) / 2, (before[1] + other[1]) / 2);
      const zoom = clamp(view.zoom * factor, 0.08, 5);
      hasMoved = true;
      moveTo({ x: x - ((now[0] + other[0]) / 2 - size.width / 2) / zoom, y: y - ((now[1] + other[1]) / 2 - size.height / 2) / zoom, zoom }, { isInstant: true });
      return;
    }
    press.moved = Math.max(press.moved, press.at ? Math.hypot(now[0] - press.at[0], now[1] - press.at[1]) : 0);
    pressed.set(event.pointerId, now);
    if (press.moved < CLICK) return;
    hasMoved = true;
    canvas.classList.add('dragging');
    point(null);
    press.track.push({ at: now, time: event.timeStamp });
    if (press.track.length > 6) press.track.shift();
    moveTo({ x: view.x - (now[0] - before[0]) / view.zoom, y: view.y - (now[1] - before[1]) / view.zoom, zoom: view.zoom }, { isInstant: true });
  });
  const release = (event) => {
    if (!pressed.delete(event.pointerId) || pressed.size || !press) return;
    canvas.classList.remove('dragging');
    const [from, to] = [press.track[0], press.track.at(-1)];
    if (event.type === 'pointerup' && press.moved < CLICK) {
      const node = starAt(...spot(event), event.pointerType === 'mouse' ? 8 : 18);
      if (node) open(node, event);
    } else if (from && to.time > from.time && event.timeStamp - to.time < 60 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Glides on after you let go.
      const seconds = (to.time - from.time) / 1000;
      drift = { x: -(to.at[0] - from.at[0]) / seconds / view.zoom, y: -(to.at[1] - from.at[1]) / seconds / view.zoom };
      redraw();
    }
    press = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { if (!pressed.size) point(null); });
  canvas.addEventListener('contextmenu', (event) => {
    const node = starAt(...spot(event), 12);
    if (!node) return;
    event.preventDefault();
    pressed.clear();
    press = null;
    menu(node, { x: event.clientX, y: event.clientY });
  });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 400 : 1);
    zoomBy(Math.exp(-clamp(pixels, -240, 240) * (event.ctrlKey ? 0.01 : 0.0022)), ...spot(event));
  }, { passive: false });
  canvas.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (move) {
      hasMoved = true;
      moveTo({ x: goal.x + (move[0] * 90) / goal.zoom, y: goal.y + (move[1] * 90) / goal.zoom, zoom: goal.zoom });
    } else if (event.key === '+' || event.key === '=') zoomBy(1.3);
    else if (event.key === '-') zoomBy(1 / 1.3);
    else if (event.key === '0') fit();
    else return;
    event.preventDefault();
  });

  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    const isFirst = !size.width;
    size = { width, height };
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    shape();
    if (!hasMoved) fit({ isInstant: isFirst });
    // Resizing clears a canvas, and waiting for the next frame would flash.
    if (scene) draw(performance.now());
    redraw();
  });
  resize.observe(canvas);
  document.fonts.ready.then(() => { widths.clear(); redraw(); });

  return {
    canvas,
    marker,
    zoomBy,
    fit: () => {
      hasMoved = false;
      fit();
    },
    /** Where the view is, to save it, and going back there. */
    getView: () => ({ x: goal.x, y: goal.y, zoom: goal.zoom }),
    setView(next) {
      hasMoved = true;
      drift = null;
      moveTo(next);
    },
    /** Shows something else. With isNew the map fits it in the window. */
    show(next, { isNew = false } = {}) {
      const isFirst = !scene;
      scene = { ...next, byLinks: next.nodes.toSorted((a, b) => b.links - a.links || a.id - b.id) };
      isGliding = false;
      if (scene.mode === 'galaxy') {
        glide(0);
        shape();
      }
      if (hovered && !next.nodes.includes(hovered)) point(null);
      if (isNew) {
        hasMoved = false;
        grown = isStill() ? 1 : 0;
        fit({ isInstant: isFirst });
      }
      redraw();
    },
    setPulses(next) {
      pulses = next;
      redraw();
    },
    setSun(image) {
      sun = image;
      redraw();
    },
    redraw,
    stop() {
      resize.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
