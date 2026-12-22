import { GROUP_COLORS } from '../../shared/colors.js';
import { clusterLayout, drawnPairs } from './cluster-layout.js';
import { h } from './dom.js';
import { drawStreaks, farLayers, gasFor, glintSprite, milkyWay, painted, seeded, twinklers, withAlpha } from './galaxy/map-sky.js';
import { isStill } from './motion.js';
import { themeColors } from './theme.js';
import { tr } from '../../shared/i18n.js';

/* The Cluster Map: the galaxies of a cluster as they hang together in space. Every galaxy is a link with its name, and
   a canvas behind the links draws the galaxies, the light between them and the sky. */

const TILT = 0.58; // how flat a galaxy lies
const TURN = 110; // seconds for one turn of a galaxy
const OPENING = 1100;
const WARP = 520;
/** How much of the flight is seen before the page of the galaxy takes over. */
const FLIGHT_SEEN = 240;
const MOST_DOTS = 1100;

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const easeOut = (share) => 1 - (1 - clamp(share, 0, 1)) ** 3;

/** The colour of the sector with most stars, which is what a galaxy looks like from far away. */
function colorOf(sectors, picture) {
  const counts = new Map();
  for (const { sectorId } of picture) if (sectorId) counts.set(sectorId, (counts.get(sectorId) ?? 0) + 1);
  const most = [...counts].sort((a, b) => b[1] - a[1])[0];
  return most ? GROUP_COLORS[sectors.indexOf(most[0]) % GROUP_COLORS.length] : '#b9c9ff';
}

/**
 * A galaxy from above: two arms of its own stars in the colours of their sectors, as in the list of galaxies, with the
 * light of the stars that are too small to see along the arms, and a warm heart.
 */
function galaxySprite({ id, stars, picture }, sectors, pixels) {
  const random = seeded(id * 7919 + 13);
  const inColor = ({ sectorId }) => (sectorId ? GROUP_COLORS[sectors.indexOf(sectorId) % GROUP_COLORS.length] : '#e8f0ff');
  return painted(pixels, (c, half) => {
    const disc = half * 0.94;
    c.globalCompositeOperation = 'lighter';
    const glow = (radius, stops) => {
      const light = c.createRadialGradient(0, 0, 0, 0, 0, radius);
      for (const [at, color] of stops) light.addColorStop(at, color);
      c.fillStyle = light;
      c.fillRect(-radius, -radius, radius * 2, radius * 2);
    };
    glow(half, [[0, 'rgb(150 172 255 / 0.2)'], [0.5, 'rgb(150 172 255 / 0.07)'], [1, 'rgb(150 172 255 / 0)']]);
    const along = (out, arm, scatter) => {
      const angle = out * 5.2 + arm * Math.PI + scatter;
      return [Math.cos(angle) * out * disc, Math.sin(angle) * out * disc];
    };
    if (picture.length) {
      for (let i = 0; i < 150; i += 1) {
        const out = 0.1 + (i / 150) * 0.82;
        const [x, y] = along(out, i % 2, (random() - 0.5) * 0.5);
        const size = disc * (0.1 + random() * 0.12);
        const cloud = c.createRadialGradient(x, y, 0, x, y, size);
        const color = inColor(picture[Math.floor(random() * picture.length)]);
        cloud.addColorStop(0, withAlpha(color, 0.11));
        cloud.addColorStop(1, withAlpha(color, 0));
        c.fillStyle = cloud;
        c.fillRect(x - size, y - size, size * 2, size * 2);
      }
    }
    const dots = picture.length && clamp(stars, picture.length, MOST_DOTS);
    const unit = Math.max(0.5, pixels / 340);
    for (let i = 0; i < dots; i += 1) {
      const star = picture[i % picture.length];
      const isOwn = i < picture.length;
      const out = Math.sqrt((i % picture.length + random()) / picture.length);
      const [x, y] = along(out, i % 2, (random() + random() - 1) * 0.95 * (1.2 - out * 0.5));
      c.globalAlpha = isOwn ? 0.95 : 0.2 + random() * 0.4;
      c.fillStyle = inColor(star);
      c.beginPath();
      c.arc(x, y, unit * (isOwn ? 0.9 + Math.min(1.7, star.links * 0.25) : 0.75), 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;
    glow(half * 0.5, [[0, 'rgb(255 236 196 / 0.95)'], [0.12, 'rgb(255 214 133 / 0.6)'], [0.4, 'rgb(255 190 61 / 0.15)'], [1, 'rgb(255 190 61 / 0)']]);
  });
}

/**
 * The map. `galaxies` are those of the cluster that the reader can open, with their picture, and `pairs` what they
 * share. `nameOf(galaxy)` gives what is under its picture, `about(galaxy)` what its card says, and open(path) goes there.
 */
export function clusterMap({ id, name, galaxies, pairs, caption, about, open }) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const c = canvas.getContext('2d');
  const card = h('div', { class: 'map-card', 'aria-hidden': 'true' });
  const drawn = drawnPairs(pairs);
  const bodies = galaxies.map((galaxy, i) => {
    const sectors = [...new Set(galaxy.picture.map((star) => star.sectorId))].filter(Boolean);
    const body = { galaxy, sectors, color: colorOf(sectors, galaxy.picture), turn: i * 1.9 + galaxy.id, near: new Set(), x: 0, y: 0, r: 0, sprite: null, light: 1 };
    body.link = h('a', {
      href: `/g/${galaxy.id}`,
      class: 'cluster-galaxy',
      onpointerenter: (event) => { if (event.pointerType !== 'touch') point(body); },
      onpointerleave: () => point(null),
      onfocus: () => point(body),
      onblur: () => point(null),
      onclick: (event) => launch(body, event),
    }, h('strong', {}, galaxy.name), h('span', {}, caption(galaxy)));
    return body;
  });
  const bodyOf = new Map(bodies.map((body) => [body.galaxy.id, body]));
  const ways = drawn.map((pair) => ({ ...pair, from: bodyOf.get(pair.a), to: bodyOf.get(pair.b) }));
  for (const { a, b } of pairs) {
    bodyOf.get(a).near.add(bodyOf.get(b));
    bodyOf.get(b).near.add(bodyOf.get(a));
  }
  const most = Math.max(1, ...pairs.map((pair) => pair.total));
  // Stars are light on dark, also when the page is not.
  const node = h('div', { class: 'cluster-map night' }, canvas,
    h('ul', { 'aria-label': tr`Galaxies of ${name}` }, bodies.map((body) => h('li', {}, body.link))), card);

  let size = { width: 0, height: 0, dense: 1 };
  let hovered = null;
  let warp = null; // { body, start }
  let clock = 0; // seconds that things have moved
  let opened = null; // when the map was first drawn
  let isDirty = true;
  let sky = null; // the far stars and the haze, painted once for a size
  let glints = null;
  let colors = null; // of the theme that the sky was painted in
  const haze = () => gasFor(`cluster ${id}`, colors['sky-haze'], () => { sky = null; isDirty = true; });

  function place() {
    const { clientWidth: width, clientHeight: height } = node;
    if (!width || (width === size.width && height === size.height)) return;
    size = { width, height, dense: Math.min(2, devicePixelRatio || 1) };
    [canvas.width, canvas.height] = [width * size.dense, height * size.dense];
    const places = clusterLayout(galaxies, pairs, { width: width - 24, height: height - 24 });
    for (const body of bodies) {
      const { x, y, r } = places.get(body.galaxy.id);
      Object.assign(body, { x: x + 12, y: y + 12, r });
      const pixels = Math.round(r * 2.3 * size.dense);
      if (body.sprite?.width !== pixels) body.sprite = galaxySprite(body.galaxy, body.sectors, pixels);
      // The link covers the galaxy and its name.
      const { style } = body.link;
      const wide = Math.max(r * 2, 136);
      [style.left, style.top, style.width] = [`${body.x - wide / 2}px`, `${body.y - r * 0.8}px`, `${wide}px`];
      style.paddingTop = `${r * 1.6}px`;
    }
    sky = null;
    isDirty = true;
    point(hovered, true);
  }

  /** The gas without the edges of its square. */
  const softly = (gas) => gas && painted(gas.width, (b, half) => {
    b.drawImage(gas, -half, -half);
    b.globalCompositeOperation = 'destination-in';
    const mask = b.createRadialGradient(0, 0, 0, 0, 0, half);
    mask.addColorStop(0, '#fff');
    mask.addColorStop(0.45, 'rgb(255 255 255 / 0.7)');
    mask.addColorStop(1, 'rgb(255 255 255 / 0)');
    b.fillStyle = mask;
    b.fillRect(-half, -half, half * 2, half * 2);
  });

  function paintSky() {
    const { width, height, dense } = size;
    const picture = h('canvas', { width: width * dense, height: height * dense });
    const b = picture.getContext('2d');
    b.scale(dense, dense);
    const band = milkyWay();
    const cover = Math.max(width / band.width, height / band.height) * 1.15;
    b.globalAlpha = 0.32;
    b.drawImage(band, (width - band.width * cover) / 2, (height - band.height * cover) / 2, band.width * cover, band.height * cover);
    b.globalAlpha = 1;
    for (const { tile } of farLayers()) {
      b.fillStyle = b.createPattern(tile, 'repeat');
      b.fillRect(0, 0, width, height);
    }
    // The gas that a cluster is in: one large cloud, thickest around its galaxies.
    const gas = softly(haze());
    if (gas && bodies.length > 1) {
      b.globalCompositeOperation = 'lighter';
      const reach = Math.max(width, height) * 0.62;
      b.globalAlpha = 0.34;
      b.drawImage(gas, width / 2 - reach, height / 2 - reach * 0.6, reach * 2, reach * 1.2);
      b.globalAlpha = 0.3;
      for (const { x, y, r } of bodies) b.drawImage(gas, x - r * 2.6, y - r * 2.2, r * 5.2, r * 4.4);
      b.globalAlpha = 1;
    }
    return picture;
  }

  /** The curve from one galaxy to another, from edge to edge. */
  function curve({ from, to }) {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const far = Math.hypot(dx, dy) || 1;
    const edge = (body) => {
      const angle = Math.atan2(dy / TILT, dx);
      return Math.hypot(Math.cos(angle), Math.sin(angle) * TILT) * body.r * 0.92;
    };
    const [a, b] = [edge(from) / far, 1 - edge(to) / far];
    const bow = Math.min(46, far * 0.13) * ((from.galaxy.id + to.galaxy.id) % 2 ? 1 : -1);
    return {
      a: [from.x + dx * a, from.y + dy * a],
      b: [from.x + dx * b, from.y + dy * b],
      middle: [from.x + dx * 0.5 - (dy / far) * bow, from.y + dy * 0.5 + (dx / far) * bow],
    };
  }
  const alongCurve = ({ a, b, middle }, t) => [0, 1].map((i) => (1 - t) ** 2 * a[i] + 2 * t * (1 - t) * middle[i] + t ** 2 * b[i]);

  function draw(now, passed) {
    const { width, height, dense } = size;
    if (colors !== themeColors(node)) {
      colors = themeColors(node);
      sky = null;
      glints = null;
    }
    sky ??= paintSky();
    const still = isStill();
    const since = opened === null ? 0 : now - opened;
    opened ??= now;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.scale(dense, dense);
    const flight = warp ? clamp((now - warp.start) / WARP, 0, 1) : 0;
    c.save();
    if (warp) {
      // Into the galaxy: slowly at first, then faster and faster.
      const zoom = 1 + 7 * flight ** 2.4;
      c.translate(warp.body.x, warp.body.y);
      c.scale(zoom, zoom);
      c.translate(-warp.body.x, -warp.body.y);
    }
    c.drawImage(sky, 0, 0, width, height);
    for (const one of twinklers) {
      c.globalAlpha = one.alpha * (still ? 0.8 : 0.6 + 0.4 * Math.sin(clock * one.speed + one.phase));
      glints ??= { far: glintSprite('#dfe6ff'), way: glintSprite(colors['gold-light']) };
      c.drawImage(glints.far, one.x * width - one.size / 2, one.y * height - one.size / 2, one.size, one.size);
    }
    c.globalAlpha = 1;

    // What is not next to the galaxy you point at steps back.
    for (const body of bodies) {
      const wanted = !hovered || body === hovered || hovered.near.has(body) ? 1 : 0.35;
      const step = still ? 1 : 1 - Math.exp(-passed * 9);
      body.light += (wanted - body.light) * step;
    }

    const shown = still ? 1 : easeOut((since - 350) / 750);
    for (const way of ways) {
      const isOwn = hovered && (way.from === hovered || way.to === hovered);
      const line = curve(way);
      const share = Math.log1p(way.total) / Math.log1p(most);
      const color = c.createLinearGradient(...line.a, ...line.b);
      color.addColorStop(0, isOwn ? colors['gold-light'] : way.from.color);
      color.addColorStop(1, isOwn ? colors['gold-light'] : way.to.color);
      c.strokeStyle = color;
      c.lineCap = 'round';
      for (const [wide, alpha] of [[7 + share * 9, 0.07], [1 + share * 1.8, isOwn ? 0.95 : 0.5]]) {
        c.globalAlpha = alpha * shown * (hovered && !isOwn ? 0.3 : 1);
        c.lineWidth = wide;
        c.beginPath();
        c.moveTo(...line.a);
        c.quadraticCurveTo(...line.middle, ...line.b);
        c.stroke();
      }
      if (still || shown < 1 || (hovered && !isOwn)) continue;
      // Light goes back and forth between them, more often where they share more.
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 1 + Math.round(share * 2); i += 1) {
        const t = (clock * (isOwn ? 0.2 : 0.07) + i * 0.37 + way.a * 0.21) % 1;
        const [x, y] = alongCurve(line, (way.b + i) % 2 ? t : 1 - t);
        const reach = isOwn ? 8 : 5;
        c.globalAlpha = Math.sin(t * Math.PI) * (isOwn ? 0.95 : 0.6);
        c.drawImage(glints.way, x - reach, y - reach, reach * 2, reach * 2);
      }
      c.globalCompositeOperation = 'source-over';
    }

    bodies.forEach((body, i) => {
      // They come out one after the other, the largest first, and spin into place.
      const born = still ? 1 : easeOut((since - i * 60) / OPENING);
      const reach = body.r * 1.15 * (0.4 + 0.6 * born) * (body === hovered ? 1.06 : 1);
      c.save();
      c.globalAlpha = born * body.light;
      c.globalCompositeOperation = 'lighter';
      c.translate(body.x, body.y);
      c.rotate(Math.sin(body.galaxy.id * 1.7) * 0.5);
      c.scale(1, TILT);
      c.rotate(body.turn - (clock * Math.PI * 2) / TURN + (1 - born) * 1.6);
      c.drawImage(body.sprite, -reach, -reach, reach * 2, reach * 2);
      c.restore();
    });
    c.restore();
    if (warp) {
      const share = easeOut(flight);
      c.fillStyle = withAlpha(colors.space, share * 0.5);
      c.fillRect(0, 0, width, height);
      drawStreaks(c, warp.body.x, warp.body.y, size, share);
    }
    return still && !warp;
  }

  let last = 0;
  function frame(now) {
    if (!canvas.isConnected) return;
    requestAnimationFrame(frame);
    if (!size.width || (!isDirty && isStill() && !warp)) return;
    // Thirty times a second is enough, except for the flight.
    if (!warp && !isDirty && now - last < 30) return;
    const passed = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!isStill()) clock += passed;
    isDirty = false;
    draw(now, passed);
  }

  /** Lights up a galaxy and what it shares, and shows its card next to it. */
  function point(body, isMoved = false) {
    if (warp || (body === hovered && !isMoved)) return;
    hovered = body;
    isDirty = true;
    card.classList.toggle('shown', Boolean(body));
    if (!body) return;
    card.replaceChildren(h('strong', { class: 'map-card-title' }, body.galaxy.name), ...about(body.galaxy));
    const { offsetWidth: wide, offsetHeight: high } = card;
    const right = body.x + Math.max(body.r, 68) + 14;
    const x = right + wide < size.width ? right : Math.max(4, body.x - Math.max(body.r, 68) - 14 - wide);
    const y = clamp(body.y - high / 2, 4, Math.max(4, size.height - high - 4));
    card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  /** Flies into the galaxy while its page loads. With Ctrl or Cmd held, or when nothing may move, it just opens. */
  function launch(body, event) {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || isStill()) return;
    event.preventDefault();
    if (warp) return;
    warp = { body, start: performance.now() };
    card.classList.remove('shown');
    node.classList.add('leaving');
    setTimeout(() => open(`/g/${body.galaxy.id}`), FLIGHT_SEEN);
    // When the page does not come, for whatever reason, the map is back.
    setTimeout(() => {
      if (!canvas.isConnected) return;
      warp = null;
      isDirty = true;
      node.classList.remove('leaving');
    }, 4000);
  }

  new ResizeObserver(place).observe(node);
  requestAnimationFrame(frame);
  return node;
}
