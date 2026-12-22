import { h } from '../dom.js';
import { isStill } from '../motion.js';
import { EDGE, isWave } from '../sun-show.js';
import { onTheme, themeColors } from '../theme.js';
import { angleOf, radiusFor, SUN, TURN } from './map-layout.js';
import { drawCorona, drawLimb, drawStreaks, farLayers, gasFor, gasSettled, glintSprite, maskSprite, milkyWay, painted, starSprite, twinklers, withAlpha } from './map-sky.js';
import { tr } from '../../../shared/i18n.js';

// Draws the Star Map and handles moving around in it. It only draws when something changes: while the
// orbits turn, stars glide to their place, the view moves, a star pulses, gas condenses or light runs
// along the links of the star you point at. The look of it all is in map-sky.js.

const NEBULA = 256; // pixels of the picture that becomes the gas of a sector
const CLOUD = 120; // how far the gas reaches around its star
const CALM = 30; // milliseconds between two pictures when the orbits only turn, which is slow
const FADE = 0.25; // seconds in which a name appears or goes
const CLICK = 5; // a press that moves further than this is a drag
// The sun is the sun in every theme.
const SUN_GOLD = '#ffbe3d';
const SUN_EDGE = '#ffd685';
/** From this many stars on, small ones are drawn as dots without their glow, which is slow to draw ten thousand times. */
const MANY = 2000;
/**
 * Links bow a little, all to the same side of the way from one star to the other, up to this many links.
 * More curves than that cost a slow graphics card half its frames.
 */
const BOW = 0.13;
const CURVED_MOST = 2000;
/**
 * In a galaxy with more links than this, as a whole wiki has, an even share of them is drawn: all of them would be one
 * white glare, and slow. The links of the star you point at are all there.
 */
const LINKS_DRAWN = 6000;
/** As far out as the map goes, for a galaxy as large as a whole wiki. */
const MIN_ZOOM = 0.02;
/**
 * Rays are for the stars with eight links or more, and in a galaxy where most stars have that many, for the stars with
 * most links. Glow is for this many stars at most; the others are dots, as small stars are in any large galaxy.
 */
const RAYS_MOST = 400;
const GLOW_MOST = 1500;
/** Square pixels of map for each sector name. */
const SECTOR_NAME_ROOM = 30_000;
/** Names tried in one frame, the stars with most links first. Where the map is full, the rest would not fit anyway. */
const NAMES_TRIED = 700;
/** Cells of this many pixels hold the stars on the screen, so a name finds the stars under it quickly. */
const CELL = 32;
/** Seconds for light to run from the star you point at to the end of its links. */
const PULSE = 1.6;
/** Up to this many stars, that light is drawn in every frame. */
const LIVELY_MOST = 1000;
/** Milliseconds of the warp into a star that is opened. It plays while the star loads, and never delays it. */
const WARP = 520;
/** How bright the gas of a sector is, and the plain cloud that stands in for it while it is made. */
const GAS_LIGHT = 0.62;
const FLAT_LIGHT = 0.22;
/** Only the largest sectors get gas. More than this many are more than a window shows. */
const GAS_MOST = 80;
/** Milliseconds in which a galaxy comes out of its sun, the first time it is seen. */
const OPENING = 1300;
/** Milliseconds in which a star that was just born flares, in the timelapse. Its links reach out in the first part. */
const FLARE = 900;
const REACH = 0.55;
const SUN_CREDIT = tr`Sun image: NASA/SDO and the AIA, EVE, and HMI science teams.`;

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);

const SPRITES = { star: (color) => starSprite(color, false), bright: (color) => starSprite(color, true), mask: maskSprite, glint: glintSprite };

/**
 * `scene` is what to show: { mode, nodes, links, neighbours } and
 * - for the galaxy: { name, orbits, clouds }, with the orbits from arrange() and a cloud { body, name, color } for each sector
 * - for the orbit of one star: { center, rings }
 * and in both, constellations: [{ name, nodes }], lines through stars in order; path: the stars of a way through the
 * galaxy, in order; and hints: stars that could be linked to the one in the centre.
 * open(node, event) and menu(node, {x, y}) are called for the star under the pointer, insets() tells
 * how much of the edges is covered, and covered() where the controls over the map are, as boxes
 * [left, top, right, bottom] on the canvas. describe(node) gives what the card next to the star you
 * point at says, or nothing for no card.
 */
export function mapCanvas({ open, menu, insets, covered = () => [], describe = () => null }) {
  // Stars are light on dark, also when the page is not.
  const canvas = h('canvas', { class: 'night', tabindex: 0, role: 'application' });
  // Where the sun is, for the wave when signing out.
  const marker = h('i', { class: 'map-sun', 'data-sun': 0.5, hidden: true });
  // The card is for the eye only: the tree and the page of a star say the same.
  const card = h('div', { class: 'map-card', 'aria-hidden': 'true' });
  const c = canvas.getContext('2d');
  let colors = themeColors(canvas);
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
  let waiting = null; // a view to come back to, once the canvas has a size
  let sun = null;
  let clock = 0; // seconds that the map has moved, for twinkling, the corona and light along links
  let isCondensing = false; // the gas of a sector is fading in
  let warp = null; // { node, start, from, isBack }: a star was opened and the map rushes into it, or the way back out
  let backdrop = null; // { canvas, key }: the far sky as it was last painted, and for which view
  let layers = null; // the far stars, as patterns
  let opening = null; // { start }: the galaxy comes out of its sun
  let isPosing = false; // drawing a picture to save: no controls over it, and nothing halfway
  let cardFor = null; // the star the card is about
  let cardSize = [0, 0];
  const paintedClouds = new WeakMap(); // sector → its cloud, as long as its colour and stars are the same
  let lighting = null; // which stars the legend points at, as a test of a star
  let lit = null; // those stars, and the sectors they are in: { nodes, bodies }
  const flares = new Map(); // star → when it was born, in the timelapse

  /* Places */

  const flat = () => (size.width ? clamp(size.height / size.width, 0.5, 1.6) : 1);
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
  // From far away the sun is larger than the map would make it, so that it stays the heart of the galaxy.
  const sunRadius = () => SUN * view.zoom ** 0.55;

  /** How far the stars get from the sun, across and down. */
  function reach() {
    if (scene?.mode === 'orbit') return [scene.rings.at(-1), scene.rings.at(-1) * flat()];
    return stretch.map((factor) => Math.max(2 * SUN, ...(scene?.orbits ?? []).map(({ distance, edge }) => distance * factor + edge - distance)));
  }
  /** The part of the canvas that no control covers. */
  function room() {
    const { top, bottom, side, right = 0 } = insets();
    return { width: Math.max(80, size.width - 2 * side - right), height: Math.max(80, size.height - top - bottom), lower: (top - bottom) / 2, aside: right / 2 };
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
    const zoom = clamp(next.zoom, Math.min(MIN_ZOOM * 4, fitZoom), 5);
    const [across, down] = reach();
    const [w, hi] = [across + size.width / zoom / 3, down + size.height / zoom / 3];
    goal = { x: clamp(next.x, -w, w), y: clamp(next.y, -hi, hi), zoom };
    if (isInstant || matchMedia('(prefers-reduced-motion: reduce)').matches) Object.assign(view, goal);
    redraw();
  }
  /** The zoom at which all stars show, wherever they get on their way around. */
  function measure() {
    const [across, down] = reach();
    const { width, height } = room();
    fitZoom = clamp(Math.min(width / across, height / down) / 2, MIN_ZOOM, 1.6);
  }
  /** Shows all stars. */
  function fit(options) {
    if (!scene || !size.width) return;
    measure();
    const { lower, aside } = room();
    moveTo({ x: aside / fitZoom, y: -lower / fitZoom, zoom: fitZoom }, options);
  }
  function zoomBy(factor, px = size.width / 2, py = size.height / 2) {
    hasMoved = true;
    drift = null;
    const zoom = clamp(goal.zoom * factor, Math.min(MIN_ZOOM * 4, fitZoom), 5);
    // The point under the pointer stays there.
    const [x, y] = toWorld(px, py, goal);
    moveTo({ x: x - (px - size.width / 2) / zoom, y: y - (py - size.height / 2) / zoom, zoom });
  }

  /** Moves stars and sectors towards their place. */
  function glide(passed, now = performance.now()) {
    const share = isStill() ? 1 : 1 - Math.exp(-passed * 4.5);
    let furthest = 0;
    const move = (thing, now, wanted, size = 1) => {
      const rest = wanted - thing[now];
      thing[now] += rest * share;
      furthest = Math.max(furthest, Math.abs(rest * size));
    };
    // When a galaxy opens, a sector and its stars wait in the sun until the wave reaches their orbit.
    const waits = (body) => !isStill() && body?.leaves > now;
    for (const node of scene.nodes) {
      if (waits(node.body)) continue;
      move(node, 'nowX', node.x);
      move(node, 'nowY', node.y);
    }
    for (const body of scene.orbits.flatMap((orbit) => orbit.bodies)) {
      if (waits(body)) {
        furthest = Math.max(furthest, 1);
        continue;
      }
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
      glide(passed, now);
      isBusy = true;
    }
    if (opening) isBusy = true;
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
    if (!isStill()) clock += passed;
    // Gas that was just made fades in, and light runs along the links of the star you point at. In a large
    // galaxy that light is drawn as often as the turning orbits, which leaves a slow graphics card some time.
    let isLively = false;
    if (isCondensing) isBusy = true;
    if (hovered && !isStill() && scene.neighbours.get(hovered)?.size) {
      if (scene.nodes.length < LIVELY_MOST) isBusy = true;
      else isLively = true;
    }
    if (warp?.isBack && !warp.from && size.width) beginBack(now);
    if (warp?.from) {
      const t = clamp((now - warp.start) / WARP, 0, 1);
      const share = 1 - (1 - t) ** 3;
      const at = place(warp.node);
      if (warp.isBack) {
        // Out of the star, back to where you were.
        const inside = warp.from.zoom * 3.4;
        Object.assign(view, { x: at.x + (warp.from.x - at.x) * share, y: at.y + (warp.from.y - at.y) * share, zoom: inside * (warp.from.zoom / inside) ** share });
      } else {
        Object.assign(view, { x: warp.from.x + (at.x - warp.from.x) * share, y: warp.from.y + (at.y - warp.from.y) * share, zoom: warp.from.zoom * (1 + 2.4 * share) });
      }
      Object.assign(goal, view);
      if (t < 1) isBusy = true;
      else if (warp.isBack) warp = null;
    } else if (warp) isBusy = true;
    for (const [node, born] of flares) if (now - born > FLARE) flares.delete(node);
    if (flares.size) isBusy = true;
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
    if (isBusy || isLively || isFading || speed || wanted) frame = requestAnimationFrame(step);
  }

  /* Drawing */

  /**
   * The far sky: the band of the Milky Way and three layers of far stars that move along at their own pace,
   * darker towards the edges, which draws the eye to the sun. It only changes when the view moves, so it is
   * painted once for each place and then drawn as one picture.
   */
  function paintBackdrop(key) {
    const { width, height } = size;
    backdrop ??= { canvas: h('canvas', {}) };
    const { canvas: picture } = backdrop;
    if (picture.width !== canvas.width || picture.height !== canvas.height) [picture.width, picture.height] = [canvas.width, canvas.height];
    const b = picture.getContext('2d');
    b.setTransform(ratio, 0, 0, ratio, 0, 0);
    b.fillStyle = colors.space;
    b.fillRect(0, 0, width, height);
    // A little larger than the window, so that moving along never shows its edge.
    const band = milkyWay();
    const cover = Math.max(width / band.width, height / band.height) * 1.25;
    const [bw, bh] = [band.width * cover, band.height * cover];
    const shift = [clamp(-view.x * 0.01, -(bw - width) / 2, (bw - width) / 2), clamp(-view.y * 0.01, -(bh - height) / 2, (bh - height) / 2)];
    b.globalAlpha = 0.55;
    b.drawImage(band, (width - bw) / 2 + shift[0], (height - bh) / 2 + shift[1], bw, bh);
    b.globalAlpha = 1;
    layers ??= farLayers().map(({ tile, depth }) => ({ pattern: b.createPattern(tile, 'repeat'), depth, tile: tile.width }));
    for (const { pattern, depth, tile } of layers) {
      const at = (value) => (((-value * depth) % tile) + tile) % tile;
      pattern.setTransform(new DOMMatrix().translateSelf(at(view.x), at(view.y)));
      b.fillStyle = pattern;
      b.fillRect(0, 0, width, height);
    }
    const far = Math.hypot(width, height) / 2;
    const shade = b.createRadialGradient(width / 2, height / 2, far * 0.35, width / 2, height / 2, far);
    shade.addColorStop(0, withAlpha(colors.space, 0));
    shade.addColorStop(1, withAlpha(colors.space, 0.62));
    b.fillStyle = shade;
    b.fillRect(0, 0, width, height);
    backdrop.key = key;
  }
  /** The far sky, and the brighter far stars that twinkle in front of it. */
  function drawSky() {
    const { width, height } = size;
    // Half a unit of the map moves the nearest far stars less than a twentieth of a pixel.
    const key = `${canvas.width} ${canvas.height} ${Math.round(view.x * 2)} ${Math.round(view.y * 2)}`;
    if (backdrop?.key !== key) paintBackdrop(key);
    c.drawImage(backdrop.canvas, 0, 0, width, height);
    for (const one of twinklers) {
      const x = (((one.x * width - view.x * one.depth) % width) + width) % width;
      const y = (((one.y * height - view.y * one.depth) % height) + height) % height;
      c.globalAlpha = one.alpha * (isStill() ? 0.8 : 0.6 + 0.4 * Math.sin(clock * one.speed + one.phase));
      c.drawImage(sprite('glint', one.color), x - one.size, y - one.size, one.size * 2, one.size * 2);
    }
    c.globalAlpha = 1;
  }

  /**
   * The gas of a sector: its shape is a soft spot around each of its stars, filled with gas that map-sky.js
   * makes once for each sector and colour. Until that is there, the shape is filled with plain colour.
   */
  function paintCloud({ body, color }, hasRoom) {
    const far = Math.max(...body.nodes.map((node) => Math.hypot(node.x, node.y))) + CLOUD;
    const scale = NEBULA / 2 / far;
    const gas = hasRoom ? gasFor(body.key, color, redraw) : null;
    const picture = painted(NEBULA, (n) => {
      n.globalCompositeOperation = 'lighter';
      for (const { x, y } of body.nodes) n.drawImage(sprite('mask', ''), (x - CLOUD) * scale, (y - CLOUD) * scale, 2 * CLOUD * scale, 2 * CLOUD * scale);
      n.globalCompositeOperation = 'source-in';
      if (gas) n.drawImage(gas, -NEBULA / 2, -NEBULA / 2, NEBULA, NEBULA);
      else {
        n.fillStyle = color;
        n.fillRect(-NEBULA / 2, -NEBULA / 2, NEBULA, NEBULA);
      }
    });
    return { picture, far, hasGas: Boolean(gas), light: gas ? GAS_LIGHT : FLAT_LIGHT };
  }
  function drawClouds(now) {
    // Plain smoothing: the gas is soft anyway, and the best smoothing costs a slow graphics card most of a frame.
    c.globalCompositeOperation = 'lighter';
    isCondensing = false;
    scene.clouds.forEach((cloud, i) => {
      const hasRoom = i < GAS_MOST;
      // A new scene has new clouds; a sector whose colour and stars are the same keeps its picture.
      if (!cloud.painted) {
        cloud.sign = `${cloud.color} ${cloud.body.nodes.map((node) => `${node.id}:${Math.round(node.x)},${Math.round(node.y)}`).join(' ')}`;
        if (paintedClouds.get(cloud.body)?.sign === cloud.sign) cloud.painted = paintedClouds.get(cloud.body).painted;
      }
      if (!cloud.painted || (!cloud.painted.hasGas && hasRoom && gasFor(cloud.body.key, cloud.color, redraw))) {
        const before = cloud.painted;
        cloud.painted = paintCloud(cloud, hasRoom);
        paintedClouds.set(cloud.body, { sign: cloud.sign, painted: cloud.painted });
        // Gas that was just made condenses out of the plain cloud.
        if (before && !isStill() && !isPosing) Object.assign(cloud.painted, { before, born: now });
      }
      const { picture, far, before, born } = cloud.painted;
      const light = cloud.painted.light * (lit && !lit.bodies.has(cloud.body) ? 0.3 : 1);
      const [x, y] = toScreen(middleOf(cloud.body));
      const half = far * view.zoom * Math.min(1, cloud.body.nowDistance / cloud.body.distance);
      const share = before ? clamp((now - born) / 1100, 0, 1) : 1;
      if (share < 1) {
        isCondensing = true;
        c.globalAlpha = before.light * (1 - share);
        c.drawImage(before.picture, x - half, y - half, half * 2, half * 2);
      } else cloud.painted.before = null;
      c.globalAlpha = light * share;
      c.drawImage(picture, x - half, y - half, half * 2, half * 2);
    });
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  function drawRings() {
    const [x, y] = toScreen({ x: 0, y: 0 });
    const isGalaxy = scene.mode === 'galaxy';
    const [across, down] = isGalaxy ? stretch : [1, flat()];
    const rings = new Path2D();
    for (const ring of isGalaxy ? scene.orbits.map((orbit) => orbit.bodies[0].nowDistance) : scene.rings) {
      rings.moveTo(x + ring * view.zoom * across, y);
      rings.ellipse(x, y, ring * view.zoom * across, ring * view.zoom * down, 0, 0, 7);
    }
    // A wide faint track with a thin line in it.
    c.strokeStyle = `rgb(${colors['sky-light']} / 0.04)`;
    c.lineWidth = 7;
    c.stroke(rings);
    c.strokeStyle = `rgb(${colors['sky-light']} / 0.2)`;
    c.lineWidth = 1;
    c.stroke(rings);
  }

  /** A link as a curve: its two ends and the point that bends it, all on the screen. */
  function curveOf({ source, target }, spots, bow) {
    const [ax, ay] = spots.get(source);
    const [bx, by] = spots.get(target);
    return [ax, ay, (ax + bx) / 2 - (by - ay) * bow, (ay + by) / 2 + (bx - ax) * bow, bx, by];
  }
  const along = (u, a, b, z) => (1 - u) ** 2 * a + 2 * (1 - u) * u * b + u * u * z;

  /** Each star's own links, and the links to draw: all of them, or an even share in a very large galaxy. */
  function linksAround(links) {
    const linksOf = new Map();
    for (const link of links) {
      for (const end of [link.source, link.target]) {
        if (!linksOf.has(end)) linksOf.set(end, []);
        linksOf.get(end).push(link);
      }
    }
    const every = Math.ceil(links.length / LINKS_DRAWN);
    // The same links every time: they follow from the stars, not from chance.
    const drawn = every > 1 ? links.filter(({ source, target }) => (((source.id * 73_856_093) ^ (target.id * 19_349_663)) >>> 0) % every === 0) : links;
    return { linksOf, drawn };
  }

  /**
   * Links are threads of light in the colours of both their stars, each colour from its star to the middle.
   * Where many cross, they add up. Pointing at a star turns its own links gold and dims the rest.
   */
  function drawLinks(spots) {
    const bow = scene.drawn.length <= CURVED_MOST ? BOW : 0;
    const chosen = hovered ?? scene.center;
    const paths = new Map();
    const pathOf = (color) => {
      if (!paths.has(color)) paths.set(color, new Path2D());
      return paths.get(color);
    };
    const own = chosen ? scene.linksOf.get(chosen) ?? [] : [];
    const reaching = new Set([...flares.keys()].flatMap((node) => scene.linksOf.get(node) ?? []).filter((link) => !own.includes(link)));
    for (const link of scene.drawn) {
      if (chosen && (link.source === chosen || link.target === chosen)) continue;
      if (reaching.has(link)) continue;
      const [ax, ay, cx, cy, bx, by] = curveOf(link, spots, bow);
      const [mx, my] = [(ax + 2 * cx + bx) / 4, (ay + 2 * cy + by) / 4];
      // What the legend does not point at is dim.
      const dim = lit && !(lit.nodes.has(link.source) && lit.nodes.has(link.target)) ? ' dim' : '';
      const first = pathOf(link.source.color + dim);
      first.moveTo(ax, ay);
      first.quadraticCurveTo((ax + cx) / 2, (ay + cy) / 2, mx, my);
      const second = pathOf(link.target.color + dim);
      second.moveTo(mx, my);
      second.quadraticCurveTo((cx + bx) / 2, (cy + by) / 2, bx, by);
    }
    c.globalCompositeOperation = 'lighter';
    c.lineWidth = 1;
    // Where thousands of links cross, each is fainter, so that together they are not one glare.
    const crowd = clamp(Math.sqrt(CURVED_MOST / scene.drawn.length), 0.4, 1);
    const alpha = (!chosen ? clamp(0.16 + 0.1 * view.zoom, 0.16, 0.34) : hovered ? 0.07 : 0.14) * crowd;
    for (const [key, path] of paths) {
      const isDim = key.endsWith(' dim');
      c.globalAlpha = isDim ? 0.05 : alpha;
      c.strokeStyle = isDim ? key.slice(0, -4) : key;
      c.stroke(path);
    }
    if (reaching.size) drawReaching(reaching, spots, bow, alpha);
    c.globalAlpha = 1;
    if (own.length) {
      const path = new Path2D();
      for (const link of own) {
        const [ax, ay, cx, cy, bx, by] = curveOf(link, spots, bow);
        path.moveTo(ax, ay);
        path.quadraticCurveTo(cx, cy, bx, by);
      }
      c.strokeStyle = withAlpha(colors['gold-light'], hovered ? 0.85 : 0.5);
      c.lineWidth = 1.35;
      c.stroke(path);
      if (hovered && !isStill()) drawPulses(own, spots, bow);
    }
    c.globalCompositeOperation = 'source-over';
  }

  /** The links of a star that was just born reach out from it to the stars it links to, with light at their tip. */
  function drawReaching(reaching, spots, bow, alpha) {
    const now = performance.now();
    const glint = sprite('glint', colors['gold-light']);
    for (const link of reaching) {
      const isFromSource = flares.has(link.source);
      const born = flares.get(isFromSource ? link.source : link.target);
      const u = 1 - (1 - clamp((now - born) / (FLARE * REACH), 0, 1)) ** 2;
      let [ax, ay, cx, cy, bx, by] = curveOf(link, spots, bow);
      if (!isFromSource) [ax, ay, bx, by] = [bx, by, ax, ay];
      // The first part of the curve, as far as it has come.
      const [qx, qy] = [ax + (cx - ax) * u, ay + (cy - ay) * u];
      const [tx, ty] = [along(u, ax, cx, bx), along(u, ay, cy, by)];
      c.globalAlpha = Math.max(alpha, 0.5 * (1 - u) + alpha);
      c.strokeStyle = (isFromSource ? link.source : link.target).color;
      c.beginPath();
      c.moveTo(ax, ay);
      c.quadraticCurveTo(qx, qy, tx, ty);
      c.stroke();
      if (u < 1) {
        c.globalAlpha = 0.9;
        c.drawImage(glint, tx - 6, ty - 6, 12, 12);
      }
    }
  }

  /** Light that leaves the star you point at, all at once, and runs to the other end of each of its links. */
  function drawPulses(own, spots, bow) {
    const head = (clock / PULSE) % 1;
    const glint = sprite('glint', colors['gold-light']);
    for (const link of own) {
      const [ax, ay, cx, cy, bx, by] = curveOf(link, spots, bow);
      const isOut = link.source === hovered;
      for (let k = 0; k < 6; k += 1) {
        const at = head - k * 0.028;
        if (at < 0) break;
        const u = isOut ? at : 1 - at;
        const radius = 6.5 * (1 - k * 0.13);
        c.globalAlpha = (1 - k / 6) * Math.min(1, at * 10, (1 - at) * 10);
        c.drawImage(glint, along(u, ax, cx, bx) - radius, along(u, ay, cy, by) - radius, radius * 2, radius * 2);
      }
    }
    c.globalAlpha = 1;
  }

  /** The sun: today's photograph, darker at its edge, in a corona that slowly turns. */
  function drawSun([x, y], radius) {
    c.globalAlpha = 1;
    drawCorona(c, x, y, radius, clock);
    c.save();
    c.beginPath();
    c.arc(x, y, radius, 0, 7);
    c.fillStyle = SUN_GOLD;
    c.fill();
    c.clip();
    if (sun) {
      const part = sun.width * EDGE;
      c.drawImage(sun, sun.width / 2 - part, sun.height / 2 - part, part * 2, part * 2, x - radius, y - radius, radius * 2, radius * 2);
    }
    drawLimb(c, x, y, radius);
    c.restore();
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = withAlpha(SUN_EDGE, 0.5);
    c.lineWidth = 1.25;
    c.beginPath();
    c.arc(x, y, radius, 0, 7);
    c.stroke();
    c.restore();
  }

  /** Opening a star: the map rushes towards it, the far stars stretch into streaks, and it all goes dark. */
  function drawWarp(spots, now) {
    if (!warp.from) return;
    const eased = 1 - (1 - clamp((now - warp.start) / WARP, 0, 1)) ** 3;
    // Coming back, it starts dark and full of streaks, and clears.
    const share = warp.isBack ? 1 - eased : eased;
    const [x, y] = spots.get(warp.node) ?? [size.width / 2, size.height / 2];
    c.fillStyle = withAlpha(colors.space, share * 0.84);
    c.fillRect(0, 0, size.width, size.height);
    drawStreaks(c, x, y, size, share);
  }

  function drawStars(spots, now) {
    const near = hovered && scene.neighbours.get(hovered);
    // In a large galaxy seen from far away, the small stars are dots, painted per colour in one go.
    const dots = scene.nodes.length >= MANY ? new Map() : null;
    for (const node of scene.nodes) {
      const [x, y] = spots.get(node);
      const radius = drawnRadius(node);
      if (x < -60 || y < -60 || x > size.width + 60 || y > size.height + 60) continue;
      const isSmall = (radius < 2.2 && node.links < scene.raysFrom) || !scene.glowing.has(node);
      if (dots && isSmall && !pulses.has(node) && !flares.has(node) && node !== scene.center && node !== hovered && !scene.onWay.has(node)) {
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
      // Each star twinkles at its own pace. The one you point at lights up, spikes and all.
      const twinkle = dots || isStill() ? 1 : 0.86 + 0.14 * Math.sin(clock * (1.1 + (node.id % 7) * 0.21) + node.id * 2.399);
      const isSeen = hovered ? node === hovered || near?.has(node) : !lit || lit.nodes.has(node);
      c.globalAlpha = (isSeen ? 1 : 0.24) * twinkle;
      // A star that was just born flares up, with a ring that spreads and fades.
      const flare = flares.has(node) ? 1 - clamp((now - flares.get(node)) / FLARE, 0, 1) : 0;
      const reach = radius * 8 * (node === hovered ? 1.3 : 1) * (1 + 1.6 * flare ** 2);
      c.drawImage(sprite(node.links >= scene.raysFrom || node === hovered || flare ? 'bright' : 'star', node.color), x - reach, y - reach, reach * 2, reach * 2);
      if (flare) {
        c.globalAlpha = 0.8 * flare ** 2;
        c.strokeStyle = node.color;
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(x, y, radius + 4 + (1 - flare) * 26, 0, 7);
        c.stroke();
      }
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

  /** A ring around the stars that a layer of a plugin marks. Wider for each layer that has the star. */
  function drawMarks(spots) {
    if (!scene.marks?.size) return;
    c.save();
    c.lineWidth = 2;
    for (const node of scene.nodes) {
      const marks = scene.marks.get(node.id);
      if (!marks) continue;
      const [x, y] = spots.get(node);
      c.globalAlpha = !lit || lit.nodes.has(node) ? 0.95 : 0.3;
      marks.forEach(({ color }, i) => {
        c.strokeStyle = color;
        c.beginPath();
        c.arc(x, y, drawnRadius(node) + 5 + i * 4, 0, 7);
        c.stroke();
      });
    }
    c.restore();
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
    c.strokeStyle = withAlpha(colors.gold, hovered ? 0.3 : 0.62);
    c.lineWidth = 1.5;
    c.setLineDash([6, 5]);
    for (const { points } of shown) {
      c.beginPath();
      points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.stroke();
    }
    c.restore();
  }

  /** The way from one star to another: a solid gold line over its links. And dotted lines to stars that could be linked. */
  function drawWay(spots) {
    const way = (scene.path ?? []).filter((node) => spots.has(node));
    const hints = scene.center ? (scene.hints ?? []).filter((node) => spots.has(node)) : [];
    if (way.length < 2 && !hints.length) return;
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (hints.length) {
      const from = spots.get(scene.center);
      c.strokeStyle = withAlpha(colors['sky-ink-2'], 0.75);
      c.lineWidth = 1.75;
      c.setLineDash([0.1, 6]);
      c.beginPath();
      for (const node of hints) {
        c.moveTo(...from);
        c.lineTo(...spots.get(node));
      }
      c.stroke();
      c.setLineDash([]);
    }
    if (way.length > 1) {
      const bow = scene.drawn.length <= CURVED_MOST ? BOW : 0;
      const line = new Path2D();
      way.forEach((node, i) => {
        if (!i) return;
        // Along the link that is there already, so the two are one line.
        const link = (scene.linksOf.get(node) ?? []).find((one) => one.source === way[i - 1] || one.target === way[i - 1]) ?? { source: way[i - 1], target: node };
        const [ax, ay, cx, cy, bx, by] = curveOf(link, spots, bow);
        line.moveTo(ax, ay);
        line.quadraticCurveTo(cx, cy, bx, by);
      });
      c.strokeStyle = withAlpha(colors.gold, 0.22);
      c.lineWidth = 8;
      c.stroke(line);
      c.strokeStyle = colors.gold;
      c.lineWidth = 2.25;
      c.stroke(line);
    }
    c.restore();
  }

  const widthOf = (text, font) => {
    const key = `${c.letterSpacing} ${font}${text}`;
    if (!widths.has(key)) {
      c.font = font;
      widths.set(key, c.measureText(text).width);
    }
    return widths.get(key);
  };
  function write(text, x, y, font, color) {
    c.font = font;
    // A dark edge around the letters keeps them readable over the brightest gas.
    c.lineWidth = 5;
    c.strokeStyle = withAlpha(colors.space, 0.85);
    c.strokeText(text, x, y);
    c.fillStyle = color;
    c.fillText(text, x, y);
  }

  function drawNames(spots, passed, blocked) {
    c.textAlign = 'center';
    c.lineJoin = 'round';
    // The controls over the map count as taken, so that no name hides under them, and so does the card.
    const taken = [...blocked];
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
      if (label.shown === null || isStill() || isPosing) label.shown = goal;
      else label.shown = clamp(label.shown + (label.isOn ? passed : -passed) / FADE, 0, 1);
      isFading ||= label.shown !== goal;
      if (!label.shown) return;
      c.globalAlpha = alpha * label.shown;
      write(text, x, lines[Math.min(label.line, lines.length - 1)], font, color);
    }
    const short = (text, most) => (text.length > most ? `${text.slice(0, most - 2).trimEnd()}…` : text);

    // No name covers the sun.
    const [sunX, sunY] = toScreen({ x: 0, y: 0 });
    const corona = sunRadius() * 1.25;
    const onSun = scene.mode === 'galaxy' ? (box) => box[0] < sunX + corona && box[2] > sunX - corona && box[1] < sunY + corona && box[3] > sunY - corona : () => false;
    if (scene.mode === 'galaxy') {
      // In capitals and spaced out, as the names on a chart of the sky.
      c.letterSpacing = '0.22em';
      const [x, y] = [sunX, sunY];
      put('sun', short(scene.name, 34).toLocaleUpperCase(), x, [y + sunRadius() + 26], { font: '600 15px Sora, sans-serif', color: colors['sky-ink'], rise: 15, isSure: true });
      // The names of the sectors make way when you come closer.
      c.letterSpacing = '0.12em';
      const alpha = clamp(2 - view.zoom / Math.max(1, fitZoom), 0, 1) * (hovered ? 0.4 : 1);
      // The largest sectors first, and no more than the map has room for: on a phone, a few.
      let room = Math.max(4, Math.round((size.width * size.height) / SECTOR_NAME_ROOM));
      for (const { body, name } of alpha > 0.05 ? scene.clouds : []) {
        const middle = sum(body.nodes, (node) => spots.get(node)[0]) / body.nodes.length;
        const highest = Math.min(...body.nodes.map((node) => spots.get(node)[1]));
        const lowest = Math.max(...body.nodes.map((node) => spots.get(node)[1]));
        if (middle < -60 || middle > size.width + 60 || lowest < -40 || highest > size.height + 40) continue;
        if ((room -= 1) < 0) break;
        const shade = lit && !lit.bodies.has(body) ? 0.35 : 1;
        put(body, name.toLocaleUpperCase(), middle, [highest - 26, lowest + 38], { font: '600 11.5px Sora, sans-serif', color: colors['sky-ink'], body, alpha: alpha * shade, rise: 12, isBlocked: onSun });
      }
      c.letterSpacing = '0px';
    }

    // The name of a constellation goes above its highest star, or below it when that place is taken.
    for (const { name, points } of constellationsShown(spots)) {
      const [x, y] = points.reduce((top, point) => (point[1] < top[1] ? point : top));
      put(`constellation ${name}`, name, x, [y - 24, y + 32], { font: 'italic 600 13px Sora, sans-serif', color: colors.gold, alpha: hovered ? 0.4 : 0.95, rise: 13 });
    }

    const near = hovered && scene.neighbours.get(hovered);
    // Closer by there is room for more names. The stars with most links go first.
    const least = scene.mode === 'orbit' || view.zoom > 1.1 ? 0 : 9 * (1 - view.zoom / 1.1);
    // A name does not cover a star either. In an orbit, where stars are on one line, there would be few names left.
    const cells = new Map();
    if (scene.mode !== 'orbit') {
      for (const [node, [x, y]] of spots) {
        if (x < 0 || y < 0 || x > size.width || y > size.height) continue;
        const cell = `${Math.floor(x / CELL)} ${Math.floor(y / CELL)}`;
        if (!cells.has(cell)) cells.set(cell, []);
        cells.get(cell).push([node, x, y]);
      }
    }
    /** Whether a star other than `node` lies in the box, or just next to it. */
    const coversStar = (node, box) => {
      for (let cx = Math.floor((box[0] - 3) / CELL); cx <= Math.floor((box[2] + 3) / CELL); cx += 1) {
        for (let cy = Math.floor((box[1] - 3) / CELL); cy <= Math.floor((box[3] + 3) / CELL); cy += 1) {
          for (const [other, ox, oy] of cells.get(`${cx} ${cy}`) ?? []) {
            if (other !== node && ox > box[0] - 3 && ox < box[2] + 3 && oy > box[1] - 3 && oy < box[3] + 3) return true;
          }
        }
      }
      return false;
    };
    let tried = 0;
    for (const node of new Set([hovered, scene.center, ...scene.onWay, ...scene.byLinks].filter(Boolean))) {
      const isChosen = node === hovered;
      const isFirst = isChosen || node === scene.center || scene.onWay.has(node);
      if (!isFirst && hovered && !near.has(node)) continue;
      if (!isFirst && !hovered && node.links < least) break;
      if (!isFirst && (tried += 1) > NAMES_TRIED) break;
      // In the orbit view the first ring has names. Further out, a star has one when you point at a star it links to.
      if (scene.mode === 'orbit' && !hovered && node.orbit?.ring > 1 && !scene.onWay.has(node)) continue;
      const [x, y] = spots.get(node);
      if (x < -80 || y < -20 || x > size.width + 80 || y > size.height + 20) continue;
      const radius = drawnRadius(node);
      if (isChosen) {
        // The card has its name.
        if (cardFor === node) continue;
        const font = '600 14px Inter, sans-serif';
        const half = widthOf(node.title, font) / 2 + 9;
        put('chosen', node.title, clamp(x, half, Math.max(half, size.width - half)), [y + radius + 18], { font, color: colors['sky-ink'], isSure: true });
        continue;
      }
      put(node, short(node.title, 34), x, scene.mode === 'orbit' ? [y + radius + 15] : [y + radius + 15, y - radius - 8], {
        font: '500 12.5px Inter, sans-serif',
        color: colors['sky-ink-2'],
        body: scene.mode === 'galaxy' && node.body,
        isBlocked: (box) => onSun(box) || coversStar(node, box),
      });
    }
    c.globalAlpha = 1;
  }

  /** The galaxy opens: the sun flares, and a wave runs out over the orbits as the sectors leave it. */
  function drawOpening([x, y], now) {
    const t = clamp((now - opening.start) / OPENING, 0, 1);
    const ease = 1 - (1 - t) ** 3;
    const core = sunRadius();
    c.save();
    c.globalCompositeOperation = 'lighter';
    const glow = core * (3 + 5 * ease);
    const flash = c.createRadialGradient(x, y, core * 0.6, x, y, glow);
    flash.addColorStop(0, withAlpha(colors['gold-light'], 0.5 * (1 - t) ** 2));
    flash.addColorStop(1, withAlpha(colors['gold-light'], 0));
    c.fillStyle = flash;
    c.fillRect(x - glow, y - glow, glow * 2, glow * 2);
    // The wave has the form of the orbits, and passes the outer one as it fades.
    const [across, down] = reach();
    const wave = new Path2D();
    wave.ellipse(x, y, core + ease * across * view.zoom * 1.15, core + ease * down * view.zoom * 1.15, 0, 0, 7);
    c.strokeStyle = withAlpha(colors['gold-light'], 0.1 * (1 - t));
    c.lineWidth = 4 + 22 * (1 - t);
    c.stroke(wave);
    c.strokeStyle = withAlpha(colors['gold-light'], 0.55 * (1 - t) ** 1.5);
    c.lineWidth = 1.5;
    c.stroke(wave);
    c.restore();
    if (t >= 1) opening = null;
  }

  /** Which stars and sectors the legend points at, in the scene that is shown. */
  function light() {
    if (!lighting || !scene) {
      lit = null;
      return;
    }
    const nodes = new Set(scene.nodes.filter(lighting));
    const bodies = new Set(scene.mode === 'galaxy' ? scene.clouds.filter(({ body }) => body.nodes.some((node) => nodes.has(node))).map(({ body }) => body) : []);
    lit = { nodes, bodies };
  }

  /** Fills the card for the star you point at, or takes it away. */
  function fillCard(node) {
    const content = node && !warp ? describe(node) : null;
    cardFor = content ? node : null;
    card.classList.toggle('shown', Boolean(content));
    if (!content) return;
    card.replaceChildren(...[content].flat().filter(Boolean));
    cardSize = [card.offsetWidth, card.offsetHeight];
  }
  /** Puts the card next to its star, on the first side where it is in the map and clear of the controls. Returns where. */
  function placeCard(spots, blocked) {
    if (!cardFor || isPosing || !spots.has(cardFor)) return null;
    const [x, y] = spots.get(cardFor);
    const [w, high] = cardSize;
    const gap = Math.max(16, drawnRadius(cardFor) * 2.5 + 8);
    const fits = ([left, top]) => left >= 8 && top >= 8 && left + w <= size.width - 8 && top + high <= size.height - 8
      && !blocked.some((box) => left < box[2] && left + w > box[0] && top < box[3] && top + high > box[1]);
    const sides = [[x + gap, y - high / 2], [x - gap - w, y - high / 2], [x - w / 2, y + gap], [x - w / 2, y - gap - high]];
    const [left, top] = sides.find(fits) ?? [clamp(sides[0][0], 8, size.width - w - 8), clamp(sides[0][1], 8, size.height - high - 8)];
    const transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    if (card.style.transform !== transform) card.style.transform = transform;
    return [left - 4, top - 4, left + w + 4, top + high + 4];
  }

  /** Along the bottom of a picture: what it shows, and the credit for the photograph of the sun. */
  function drawCaption(caption) {
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.lineJoin = 'round';
    c.letterSpacing = '0px';
    const font = '500 12px Inter, sans-serif';
    c.globalAlpha = 0.9;
    c.textAlign = 'left';
    if (caption) write(caption, 20, size.height - 18, font, colors['sky-ink-2']);
    c.textAlign = 'right';
    if (sun) write(SUN_CREDIT, size.width - 20, size.height - 18, font, colors['sky-ink-3']);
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
    // Before the canvas has a size, places are not numbers yet.
    if (!size.width || !size.height) return;
    const passed = clamp((now - drawn) / 1000, 0, 0.05);
    drawn = now;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawSky();
    if (scene.mode === 'galaxy') drawClouds(now);
    drawRings();
    const spots = new Map(scene.nodes.map((node) => [node, toScreen(place(node))]));
    scene.spots = spots;
    drawLinks(spots);
    drawConstellations(spots);
    drawWay(spots);
    const middle = toScreen({ x: 0, y: 0 });
    if (scene.mode === 'galaxy') drawSun(middle, sunRadius());
    drawStars(spots, now);
    drawMarks(spots);
    if (opening && !isPosing) drawOpening(middle, now);
    const blocked = isPosing ? [] : covered();
    const cardBox = placeCard(spots, blocked);
    drawNames(spots, passed, cardBox ? [...blocked, cardBox] : blocked);
    if (warp) drawWarp(spots, now);
    mark(...middle, scene.center ? drawnRadius(scene.center) : sunRadius());
  }

  /**
   * Opens a star. Unless nothing may move or it opens elsewhere, the map rushes into it while its page loads;
   * that page replaces the map whenever it is ready, so the warp never makes anybody wait.
   */
  function launch(node, event) {
    fillCard(null);
    if (!event.ctrlKey && !event.metaKey && !isStill()) {
      warp = { node, start: performance.now(), from: { ...view } };
      drift = null;
      redraw();
      // When the page does not come, for whatever reason, the map is back.
      setTimeout(() => {
        if (!canvas.isConnected || warp?.node !== node) return;
        warp = null;
        redraw();
      }, 2500);
    }
    open(node, event);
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
    fillCard(node);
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
      const zoom = clamp(view.zoom * factor, Math.min(MIN_ZOOM * 4, fitZoom), 5);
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
      if (node) launch(node, event);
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

  /** The way back starts once the map knows its size, and so where you were: inside the star. */
  function beginBack(now) {
    Object.assign(warp, { from: { ...goal }, start: now });
    const at = place(warp.node);
    Object.assign(view, { x: at.x, y: at.y, zoom: warp.from.zoom * 3.4 });
  }

  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    const isFirst = !size.width;
    size = { width, height };
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    shape();
    // Also when the reader moved the map: how far it zooms out, and how fast the orbits turn, depend on it.
    if (scene) measure();
    if (waiting) {
      moveTo(waiting, { isInstant: true });
      waiting = null;
    } else if (!hasMoved) fit({ isInstant: isFirst });
    if (warp?.isBack && !warp.from) beginBack(performance.now());
    // Resizing clears a canvas, and waiting for the next frame would flash.
    if (scene) draw(performance.now());
    redraw();
  });
  resize.observe(canvas);
  document.fonts.ready.then(() => { widths.clear(); redraw(); });
  const offTheme = onTheme(() => {
    colors = themeColors(canvas);
    if (backdrop) backdrop.key = null;
    redraw();
  });

  return {
    canvas,
    marker,
    card,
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
      const byLinks = next.nodes.toSorted((a, b) => b.links - a.links || a.id - b.id);
      scene = {
        ...next,
        byLinks,
        ...linksAround(next.links),
        raysFrom: Math.max(8, (byLinks[RAYS_MOST]?.links ?? 0) + 1),
        glowing: new Set([...byLinks.slice(0, GLOW_MOST), ...(next.path ?? [])]),
        // These always have their name.
        onWay: new Set([...(next.path ?? []), ...(next.hints ?? [])].filter((node) => next.nodes.includes(node))),
      };
      isGliding = false;
      if (scene.mode === 'galaxy') {
        // The first time a galaxy is seen, everything is still in its sun. It leaves as a wave, the inner orbits first.
        const bodies = scene.orbits.flatMap((orbit) => orbit.bodies);
        if (isNew && !isStill() && bodies.length && bodies.every((body) => body.nowDistance === 0)) {
          opening = { start: performance.now() };
          scene.orbits.forEach((orbit, i) => orbit.bodies.forEach((body) => { body.leaves = opening.start + 120 + i * 55; }));
        }
        glide(0);
        shape();
      }
      if (hovered && !next.nodes.includes(hovered)) point(null);
      light();
      // Stars that were just born in the timelapse flare up.
      if (!isStill()) for (const node of next.fresh ?? []) flares.set(node, performance.now());
      if (isNew) {
        hasMoved = false;
        waiting = null;
        grown = isStill() ? 1 : 0;
        fit({ isInstant: isFirst });
      }
      redraw();
    },
    /** Lights up the stars for which `test(star)` is true and dims the rest, or with null shows all. */
    light(test) {
      lighting = test;
      light();
      redraw();
    },
    /** Flies to the stars for which `test(star)` is true, so that they fill the window. */
    frame(test) {
      const chosen = scene?.nodes.filter(test) ?? [];
      if (!chosen.length || !size.width) return;
      const places = chosen.map(place);
      const [left, right] = [Math.min(...places.map((p) => p.x)), Math.max(...places.map((p) => p.x))];
      const [high, low] = [Math.min(...places.map((p) => p.y)), Math.max(...places.map((p) => p.y))];
      const { width, height, lower, aside } = room();
      const zoom = clamp(Math.min(width / (right - left + 160), height / (low - high + 160)), fitZoom, 3);
      hasMoved = true;
      drift = null;
      moveTo({ x: (left + right) / 2 + aside / zoom, y: (high + low) / 2 - lower / zoom, zoom });
    },
    /** Coming back from the page of a star: the map starts inside it and pulls back out, to `to` or to all of it. */
    returnFrom(id, to) {
      const node = scene?.nodes.find((one) => one.id === id);
      if (to) {
        hasMoved = true;
        // Before the map is on the page it has no size, and where `to` is depends on it.
        if (size.width) moveTo(to, { isInstant: true });
        else waiting = to;
      }
      if (!node || isStill()) return;
      warp = { node, start: performance.now(), from: null, isBack: true };
      redraw();
    },
    isMoved: () => hasMoved,
    setPulses(next) {
      pulses = next;
      redraw();
    },
    setSun(image) {
      sun = image;
      redraw();
    },
    /**
     * A PNG of what the map shows, sharper than the window: `longest` pixels on its longer side, without the
     * controls over it, with every name that fits and the gas of every sector. `caption` goes along the bottom.
     */
    async picture({ longest = 3840, caption = '' } = {}) {
      if (!scene || !size.width) throw new Error(tr`The map is not there yet.`);
      // Drawing asks for the gas of every cloud. Then it is made, one sector at a time.
      draw(performance.now());
      await gasSettled();
      const kept = { hovered, warp, ratio, labels, width: canvas.width, height: canvas.height };
      [hovered, warp, isPosing, ratio] = [null, null, true, Math.min(longest, 8192) / Math.max(size.width, size.height)];
      let copy;
      try {
        canvas.width = Math.round(size.width * ratio);
        canvas.height = Math.round(size.height * ratio);
        draw(performance.now());
        drawCaption(caption);
        copy = h('canvas', { width: canvas.width, height: canvas.height });
        copy.getContext('2d').drawImage(canvas, 0, 0);
      } finally {
        ({ hovered, warp, ratio, labels } = kept);
        isPosing = false;
        canvas.width = kept.width;
        canvas.height = kept.height;
        draw(performance.now());
      }
      return new Promise((done, fail) => copy.toBlob((blob) => (blob ? done(blob) : fail(new Error(tr`The picture could not be made.`))), 'image/png'));
    },
    redraw,
    stop() {
      offTheme();
      resize.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
