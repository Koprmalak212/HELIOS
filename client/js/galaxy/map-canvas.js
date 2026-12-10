import { h } from '../dom.js';
import { EDGE, isStill, isWave } from '../sun-show.js';
import { radiusFor } from './map-layout.js';

// Draws the Star Map and handles moving around in it. It only draws when something changes: while the
// layout settles, the view moves, a star pulses or the orbits turn.

const NEBULA = 420; // pixels of the small picture that becomes the clouds
const CLOUD = 120; // how far a cloud reaches around its star
const TURN = 240; // seconds for one orbit
const CLICK = 5; // a press that moves further than this is a drag
const INK = '#f3f6ff';
const INK_2 = '#bcc8ea';
const SPACE = '#03050c';
const GOLD = '#ffbe3d';

// The clouds are small and drawn anew while the galaxy forms. Copying each time from the graphics card is slow.
const ON_PROCESSOR = { willReadFrequently: true };

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const withAlpha = (hex, alpha) => `${hex}${Math.round(clamp(alpha, 0, 1) * 255).toString(16).padStart(2, '0')}`;

function painted(size, paint, options) {
  const canvas = h('canvas', { width: size, height: size });
  const c = canvas.getContext('2d', options);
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
}, ON_PROCESSOR);

const SPRITES = { star: (color) => starSprite(color, false), bright: (color) => starSprite(color, true), cloud: cloudSprite };

/** Far stars behind the map. They move along a little, which gives it depth. */
const dust = Array.from({ length: 260 }, (_, i) => {
  const random = (n) => { const value = Math.sin((i + 1) * n) * 43_758.5453; return value - Math.floor(value); };
  return { x: random(12.9898), y: random(78.233), size: 0.4 + random(37.719) ** 3 * 1.1, alpha: 0.15 + random(94.673) * 0.4, depth: 0.04 + random(5.171) * 0.1 };
});

/**
 * `scene` is what to show: { mode, nodes, links, neighbours, clouds, cloudColors, center, rings, simulation }.
 * open(node, event) and menu(node, {x, y}) are called for the star under the pointer, and insets() tells
 * how much of the edges is covered.
 */
export function mapCanvas({ open, menu, insets }) {
  const canvas = h('canvas', { tabindex: 0, role: 'application' });
  const c = canvas.getContext('2d');
  const sprites = new Map();
  const sprite = (kind, color) => {
    const key = kind + color;
    if (!sprites.has(key)) sprites.set(key, SPRITES[kind](color));
    return sprites.get(key);
  };
  const nebula = h('canvas', { width: NEBULA, height: NEBULA });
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
  let isDirty = true;
  let cloudBox = null;
  let cloudAge = 0;
  let hasMoved = false; // by the reader, after which the map does not fit itself any more
  let sun = null;

  /* Places */

  const flat = () => clamp(size.height / size.width, 0.5, 1.6);
  const place = (node) => {
    if (scene.mode !== 'orbit') return node;
    const { angle, distance } = node.orbit;
    const now = angle + turned;
    const reach = distance * (1 - (1 - grown) ** 4);
    return { x: Math.cos(now) * reach, y: Math.sin(now) * reach * flat() };
  };
  const toScreen = ({ x, y }) => [(x - view.x) * view.zoom + size.width / 2, (y - view.y) * view.zoom + size.height / 2];
  const toWorld = (px, py, from = view) => [(px - size.width / 2) / from.zoom + from.x, (py - size.height / 2) / from.zoom + from.y];
  /** Stars grow slower than the map does, so that zooming in makes room. */
  const drawnRadius = (node) => (scene.mode === 'orbit' && node === scene.center ? 30 * view.zoom ** 0.8 : radiusFor(node.links) * view.zoom ** 0.55);

  /** The box around all stars. */
  function bounds() {
    if (!scene?.nodes.length) return { left: 0, right: 0, top: 0, bottom: 0 };
    if (scene.mode === 'orbit') {
      const far = scene.rings.at(-1);
      return { left: -far, right: far, top: -far * flat(), bottom: far * flat() };
    }
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const { x, y } of scene.nodes) {
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
    }
    return box;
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
    const { left, right, top, bottom } = bounds();
    const zoom = clamp(next.zoom, 0.08, 5);
    const [w, hi] = [size.width / zoom / 3, size.height / zoom / 3];
    goal = { x: clamp(next.x, left - w, right + w), y: clamp(next.y, top - hi, bottom + hi), zoom };
    if (isInstant || matchMedia('(prefers-reduced-motion: reduce)').matches) Object.assign(view, goal);
    redraw();
  }
  /** Shows all stars, in the part of the canvas that no control covers. */
  function fit(options) {
    if (!scene?.nodes.length || !size.width) return;
    const box = bounds();
    const { top, bottom, side } = insets();
    const room = { width: size.width - 2 * side, height: size.height - top - bottom };
    const zoom = clamp(Math.min(room.width / Math.max(1, box.right - box.left), room.height / Math.max(1, box.bottom - box.top)), 0.08, 1.6);
    moveTo({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 + (bottom - top) / 2 / zoom, zoom }, options);
  }
  function zoomBy(factor, px = size.width / 2, py = size.height / 2) {
    hasMoved = true;
    drift = null;
    const zoom = clamp(goal.zoom * factor, 0.08, 5);
    // The point under the pointer stays there.
    const [x, y] = toWorld(px, py, goal);
    moveTo({ x: x - (px - size.width / 2) / zoom, y: y - (py - size.height / 2) / zoom, zoom });
  }

  function step(now) {
    frame = 0;
    // The time of a frame can be before the moment it was asked for, when the browser was busy.
    const passed = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    if (!canvas.isConnected || !scene) return;
    let isBusy = false;
    isStepping = true;

    const { simulation } = scene;
    if (simulation && simulation.alpha() > simulation.alphaMin()) {
      // As many steps as fit in part of a frame, so that a large galaxy stays responsive while it forms.
      const end = performance.now() + 7;
      do simulation.tick(); while (simulation.alpha() > simulation.alphaMin() && performance.now() < end);
      // Nobody sees that the clouds follow a few frames later, and they take the most time.
      cloudAge += 1;
      if (cloudAge % 5 === 0 || simulation.alpha() <= simulation.alphaMin()) cloudBox = null;
      isBusy = true;
      if (!hasMoved) fit();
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
    if (scene.mode === 'orbit') {
      grown = Math.min(1, grown + passed / 0.7);
      // Holds still while you point at a star, so that you can click it.
      const wanted = isStill() || hovered ? 0 : 1;
      speed += (wanted - speed) * (1 - Math.exp(-passed * 5));
      turned += (passed * speed * 2 * Math.PI) / TURN;
      isBusy ||= !isStill() || speed > 0.01 || grown < 1;
    }
    if (!isStill() && [...pulses.values()].some((pulse) => pulse.isEditing)) isBusy = true;

    if ((isBusy || isDirty) && !isWave()) draw(now);
    isDirty = false;
    isStepping = false;
    if (isBusy) frame = requestAnimationFrame(step);
  }

  /* Drawing */

  function drawClouds() {
    if (!cloudBox) {
      const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      for (const { x, y } of scene.clouds) {
        box.left = Math.min(box.left, x - CLOUD);
        box.right = Math.max(box.right, x + CLOUD);
        box.top = Math.min(box.top, y - CLOUD);
        box.bottom = Math.max(box.bottom, y + CLOUD);
      }
      cloudBox = box;
      const n = nebula.getContext('2d', ON_PROCESSOR);
      n.clearRect(0, 0, NEBULA, NEBULA);
      const [sx, sy] = [NEBULA / (box.right - box.left), NEBULA / (box.bottom - box.top)];
      for (const node of scene.clouds) {
        n.drawImage(sprite('cloud', scene.cloudColors.get(node.group)), (node.x - CLOUD - box.left) * sx, (node.y - CLOUD - box.top) * sy, 2 * CLOUD * sx, 2 * CLOUD * sy);
      }
    }
    if (!scene.clouds.length) return;
    const [left, top] = toScreen({ x: cloudBox.left, y: cloudBox.top });
    c.imageSmoothingQuality = 'high';
    c.drawImage(nebula, left, top, (cloudBox.right - cloudBox.left) * view.zoom, (cloudBox.bottom - cloudBox.top) * view.zoom);
  }

  function drawRings() {
    const [x, y] = toScreen({ x: 0, y: 0 });
    c.strokeStyle = 'rgb(140 170 255 / 0.32)';
    c.lineWidth = 1;
    for (const ring of scene.rings) {
      c.beginPath();
      c.ellipse(x, y, ring * view.zoom, ring * view.zoom * flat(), 0, 0, 7);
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
    for (const node of scene.nodes) {
      const [x, y] = spots.get(node);
      const radius = drawnRadius(node);
      if (x < -60 || y < -60 || x > size.width + 60 || y > size.height + 60) continue;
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
      if (scene.mode === 'orbit' && node === scene.center) {
        drawSun([x, y], radius);
        continue;
      }
      c.globalAlpha = !hovered || node === hovered || near?.has(node) ? 1 : 0.28;
      const reach = radius * 8;
      c.drawImage(sprite(node.links >= 8 ? 'bright' : 'star', node.color), x - reach, y - reach, reach * 2, reach * 2);
    }
    c.globalAlpha = 1;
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

  function drawNames(spots) {
    c.textAlign = 'center';
    c.lineJoin = 'round';
    const taken = [];
    const isFree = (box) => !taken.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);

    // The names of the sectors, which make way when you come closer.
    if (scene.mode === 'galaxy') {
      c.letterSpacing = '0.02em';
      const alpha = clamp(1.9 - view.zoom, 0, 1) * (hovered ? 0.4 : 1);
      const font = '600 15px Sora, sans-serif';
      for (const { name, nodes } of alpha > 0.05 ? scene.sectors : []) {
        const x = nodes.reduce((sum, node) => sum + spots.get(node)[0], 0) / nodes.length;
        const y = Math.min(...nodes.map((node) => spots.get(node)[1])) - 30;
        const half = widthOf(name, font) / 2 + 6;
        const box = [x - half, y - 16, x + half, y + 6];
        if (!isFree(box)) continue;
        taken.push(box);
        c.globalAlpha = alpha;
        write(name, x, y, font, INK);
      }
      c.letterSpacing = '0px';
    }

    c.globalAlpha = 1;
    const font = '500 12.5px Inter, sans-serif';
    const near = hovered && scene.neighbours.get(hovered);
    // Closer by there is room for more names. The stars with most links go first.
    const least = scene.mode === 'orbit' || view.zoom > 1.1 ? 0 : 9 * (1 - view.zoom / 1.1);
    // A name does not cover a star either. While the orbits turn, names would jump because of that.
    const cores = scene.mode === 'orbit' ? [] : [...spots].filter(([, [x, y]]) => x > 0 && y > 0 && x < size.width && y < size.height);
    const coversStar = (box, self) => cores.some(([node, [x, y]]) => node !== self && x > box[0] - 3 && x < box[2] + 3 && y > box[1] - 3 && y < box[3] + 3);
    for (const node of new Set([hovered, scene.center, ...scene.byLinks].filter(Boolean))) {
      const isChosen = node === hovered;
      if (!isChosen && hovered && !near.has(node) && node !== scene.center) continue;
      if (!isChosen && !hovered && node.links < least) break;
      const [x, y] = spots.get(node);
      if (x < -80 || y < -20 || x > size.width + 80 || y > size.height + 20) continue;
      const title = node.title.length > 34 && !isChosen ? `${node.title.slice(0, 32)}…` : node.title;
      const style = isChosen ? '600 14px Inter, sans-serif' : font;
      const half = widthOf(title, style) / 2 + 3;
      const middle = isChosen ? clamp(x, half + 6, size.width - half - 6) : x;
      const below = y + drawnRadius(node) + (isChosen ? 18 : 15);
      const above = y - drawnRadius(node) - 8;
      for (const line of isChosen || scene.mode === 'orbit' ? [below] : [below, above]) {
        const box = [middle - half, line - 12, middle + half, line + 4];
        if (!isChosen && (!isFree(box) || coversStar(box, node))) continue;
        taken.push(box);
        write(title, middle, line, style, isChosen ? INK : INK_2);
        break;
      }
    }
  }

  function draw(now) {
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
    else drawRings();
    const spots = new Map(scene.nodes.map((node) => [node, toScreen(place(node))]));
    scene.spots = spots;
    drawLinks(spots);
    drawStars(spots, now);
    drawNames(spots);
  }

  /* Pointer and keys */

  function starAt(px, py, reach) {
    let best = null;
    let nearest = Infinity;
    for (const [node, [x, y]] of scene?.spots ?? []) {
      const distance = Math.hypot(px - x, py - y) - drawnRadius(node);
      if (distance < reach && distance < nearest) [best, nearest] = [node, distance];
    }
    return best;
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
    if (!hasMoved) fit({ isInstant: isFirst });
    // Resizing clears a canvas, and waiting for the next frame would flash.
    if (scene) draw(performance.now());
    redraw();
  });
  resize.observe(canvas);
  document.fonts.ready.then(() => { widths.clear(); redraw(); });

  return {
    canvas,
    zoomBy,
    fit: () => {
      hasMoved = false;
      fit();
    },
    /** Shows something else. With isNew the map fits it in the window. */
    show(next, { isNew = false } = {}) {
      const isFirst = !scene;
      scene = { ...next, byLinks: next.nodes.toSorted((a, b) => b.links - a.links || a.id - b.id) };
      cloudBox = null;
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
