import { h } from './dom.js';
import { isStill } from './motion.js';
import { cool, EDGE, findSun, NOISE, painter, sunNow, usePhoto } from './sun-show.js';
import { tr } from '../../shared/i18n.js';

// The way in of a super admin, instead of the solar wave. A black hole opens next to the sun, bends its light, and tears
// it into a stream that winds into it, hotter the closer it gets. The page falls in after it, the hole grows over the
// window, and in the dark HELIOS says who came in. Then the hole evaporates in the middle of the next page.
// Like the wave, a key or a click skips it. Without WebGL, or when nothing may move, the dark and the words fade in and out.

const HOLE = `${NOISE}
uniform sampler2D photo;
uniform vec2 size, centre, hole;
uniform float radius, shadow, lens, fall, spin, time, heat, dusk, ring, flash;
void main() {
  // Distances are in sun radii from here on, measured from the hole.
  vec2 q = (at * size - hole) / radius;
  float d = length(q);
  float rs = shadow / radius, re = lens / radius, px = 1. / radius;
  // Light bends around the hole: this point shows what is at \`seen\`, as behind a lens.
  vec2 seen = q * (1. - re * re / max(d * d, 1e-6));
  // Where that gas was before it fell. What is closer falls faster and circles faster, so the sun is drawn out
  // into a stream (r dr = -ds, dθ = spin r^-1.5 ds), which close to the hole winds into rings of its own.
  float r = length(seen);
  float r0 = sqrt(r * r + fall);
  float wound = spin * (sqrt(r0) - sqrt(r)) + 1.4 * (inversesqrt(r + .05) - inversesqrt(r0 + .05));
  float a = atan(seen.y, seen.x) - wound;
  vec2 was = (hole - centre) / radius + r0 * vec2(cos(a), sin(a));
  vec2 from = .5 + was * ${EDGE.toFixed(4)};
  float inside = step(0., min(from.x, from.y)) * step(max(from.x, from.y), 1.);
  vec4 c = texture(photo, clamp(from, 0., 1.)) * inside;
  // What comes close to the hole is gone.
  c *= smoothstep(rs * .45, rs * .9, r);
  // Gas that is squeezed together heats up, from the sun's gold to almost white.
  float squeezed = smoothstep(1.5, .05, r) * smoothstep(0., .15, fall);
  float churn = noise(vec3(seen * 7. + 20.3, time * .9)) - .5;
  float own = heatOf(c.rgb / max(c.a, .01));
  vec4 gas = vec4(glow(own + heat * .22 + squeezed * (.6 + churn * .5)) * c.a, c.a);

  // Space darkens around the hole, and everywhere while it swallows the window.
  float dim = max(dusk, clamp(re * re / max(d * d, 1e-6) * .55, 0., .85) * smoothstep(0., .02, rs));
  vec4 paint = gas + vec4(0, 0, 0, dim) * (1. - gas.a);
  // The ring of light just outside the shadow, and the glow it throws.
  float edge = d - rs * 1.03;
  float light = ring * (exp(-edge * edge / pow(rs * .03 + px * 1.2, 2.)) + .3 * exp(-max(0., d - rs) / (rs * .3 + px)));
  paint.rgb += glow(.88 + .1 * churn) * light * smoothstep(0., .01, rs);
  // The hole itself, with a sharp edge.
  paint = mix(paint, vec4(0, 0, 0, 1), smoothstep(rs + px, rs - px, d));
  // What is left when it is gone: a spark of light, as the hole gives back the last of the sun.
  paint.rgb += glow(.97) * flash * (1.3 * exp(-d * d / (.0001 + .003 * flash)) + .3 * exp(-d * d / (.002 + .04 * flash)));
  color = paint;
}`;

/* Timing, in milliseconds */
const APPEAR = 700; // the hole opens
const FEED = [250, 3000]; // the sun falls in
const PULL = [1300, 3400]; // the page follows it
const SWALLOW = [2650, 3500]; // the hole grows over the window
const WORDS = 2700; // in the dark
const UNLOCKED = 2150; // after the words appear, when the bar is full
const GONE = 1000; // the hole evaporates
const FLASH = 380;
const WORDS_GO = 320; // the words fade before it evaporates: .black-hole-message in app.css

const ease = { in: (u) => u * u * u, out: (u) => 1 - (1 - u) ** 3, inOut: (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2) };
const part = (t, [start, end]) => Math.min(1, Math.max(0, (t - start) / (end - start)));

let hole = null;
let photoOf = null;

/** The painter and the photograph, once. Null where there is no WebGL that is fast enough. */
async function prepare() {
  const { source } = sunNow();
  if (!source) return null;
  hole ??= painter(HOLE);
  if (!hole) return null;
  if (photoOf !== source) {
    const photo = new Image();
    photo.src = source;
    await photo.decode();
    usePhoto(hole.gl, photo);
    photoOf = source;
  }
  return hole;
}

/** What is said in the dark. The bar fills while access is unlocked, and then the words say so. */
function message() {
  const line = h('span', {}, tr`Unlocking full access`);
  const node = h('div', { class: 'black-hole-message', role: 'status' },
    h('p', { class: 'black-hole-title' }, tr`Admiral on the bridge`),
    h('p', { class: 'black-hole-line' }, line, h('span', { class: 'black-hole-bar' }, h('span'))));
  const timer = setTimeout(() => {
    line.textContent = tr`Full access unlocked`;
    node.classList.add('is-unlocked');
  }, UNLOCKED);
  return { node, stop: () => clearTimeout(timer) };
}
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** The same words without the hole: the dark fades in, and out again over the next page. */
async function quietly(change) {
  const veil = h('div', { class: 'black-hole-veil' });
  document.body.append(veil);
  const fade = (node, from, to, duration) => node.animate({ opacity: [from, to] }, { duration, fill: 'forwards', easing: 'ease-out' }).finished.catch(() => {});
  await fade(veil, 0, 1, 320);
  const words = message();
  words.node.classList.add('is-still');
  document.body.append(words.node);
  await change();
  await pause(WORDS);
  await fade(words.node, 1, 0, 300);
  await fade(veil, 1, 0, 420);
  veil.remove();
  words.node.remove();
}

/**
 * What of the sign-in page falls into the hole after the sun: the sky and the form. They turn into it, and fade from the
 * outside in, so that no edge of them is ever seen. The caption of the photograph is no part of that, and goes first.
 */
function fallIn(at) {
  const pulled = [...document.querySelectorAll('#nav > *, .welcome-side')].flatMap((node, i) => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    const [x, y] = [at[0] - left, at[1] - top];
    node.style.transformOrigin = `${x}px ${y}px`;
    node.style.setProperty('--hole-x', `${x}px`);
    node.style.setProperty('--hole-y', `${y}px`);
    node.classList.add('is-pulled');
    const reach = Math.hypot(Math.max(x, right - at[0]), Math.max(y, bottom - at[1]));
    const isSky = node.parentNode.id === 'nav';
    const timing = { duration: PULL[1] - PULL[0], delay: PULL[0] + i * 60 };
    return [
      node.animate([
        { transform: 'none', filter: 'blur(0)' },
        { transform: `rotate(${isSky ? 40 : 140}deg) scale(${isSky ? 0.2 : 0.02})`, filter: `blur(${isSky ? 0 : 8}px)` },
      ], { ...timing, easing: 'cubic-bezier(0.55, 0, 0.9, 0.35)', fill: 'forwards' }),
      node.animate([{ '--reach': `${reach}px` }, { '--reach': '0px' }], { ...timing, easing: 'cubic-bezier(0.3, 0, 0.6, 1)', fill: 'both' }),
    ];
  });
  const caption = document.querySelector('.portrait figcaption');
  if (caption) pulled.push(caption.animate({ opacity: [1, 0] }, { duration: 300, delay: PULL[0] - 400, easing: 'ease-out', fill: 'forwards' }));
  return pulled;
}

/** Goes to the next page through a black hole: swap() replaces the page that is there now. As burst() in sun-show.js. */
export async function consume(swap) {
  let isSwapped = false;
  const change = async () => {
    if (isSwapped) return;
    isSwapped = true;
    await swap();
    cool();
  };
  const from = findSun();
  const painted = !isStill() && !document.hidden && from ? await prepare().catch(() => null) : null;
  if (!painted || document.hidden) return quietly(change);

  const root = document.documentElement;
  const { canvas } = painted;
  const { centre, radius } = from;
  const { heat } = sunNow();
  const [width, height] = [innerWidth, innerHeight];
  // The hole opens beside the sun, towards the middle of the window, where it can be seen.
  const middle = [width / 2, height / 2];
  const away = Math.hypot(middle[0] - centre[0], middle[1] - centre[1]) || 1;
  const toward = [(middle[0] - centre[0]) / away, (middle[1] - centre[1]) / away - 0.25];
  const margin = Math.min(width, height) * 0.16;
  const at = [
    Math.min(width - margin, Math.max(margin, centre[0] + toward[0] * radius * 1.45)),
    Math.min(height - margin, Math.max(margin, centre[1] + toward[1] * radius * 1.45)),
  ];
  const distance = Math.hypot(at[0] - centre[0], at[1] - centre[1]) / radius;
  // Small next to a sun that fills the window, and never too small to see on a phone.
  const small = Math.max(14, Math.min(radius * 0.15, Math.min(width, height) * 0.07));
  const farthest = (point) => Math.hypot(Math.max(point[0], width - point[0]), Math.max(point[1], height - point[1])) * 1.06;
  const over = farthest(at);
  const evaporate = farthest(middle);
  const dark = SWALLOW[1];
  const open = dark + WORDS;
  const end = open + GONE + FLASH;

  let words = null;
  let pulled = [];
  const step = (t) => {
    const swallowing = ease.in(part(t, SWALLOW));
    const opening = part(t, [open, open + GONE]);
    const isOpen = t >= open;
    let shadow = small * ease.out(part(t, [0, APPEAR])) + (over - small) * swallowing;
    if (isOpen) shadow = evaporate * (1 - opening) ** 0.6;
    painted.draw(width, height, {
      size: [width, height],
      centre,
      hole: isOpen ? middle : at,
      radius,
      shadow,
      lens: shadow * (isOpen ? 1.25 : 2.1),
      // Once it is in the middle, nothing of the sun is left.
      fall: isOpen ? 999 : (distance + 1.3) ** 2 * ease.in(part(t, FEED)) ** 0.7,
      spin: 5.5,
      time: t / 1000,
      heat,
      // Space darkens while the page falls, so that what is behind it is dark too.
      dusk: isOpen ? 0 : Math.max(0.9 * swallowing, 0.75 * ease.inOut(part(t, PULL))),
      ring: isOpen ? 0.55 + 0.9 * opening : 0.35 + 0.65 * part(t, [400, 2600]),
      flash: t > open + GONE ? 1 - ease.out(part(t, [open + GONE, end])) : 0,
    });
    if (t >= dark && !words) {
      words = message();
      document.body.append(words.node);
    }
    // The words are gone before the hole opens again.
    if (t >= open - WORDS_GO) words?.node.classList.add('is-gone');
    return t >= end;
  };

  let isOver = false;
  const clear = () => {
    if (isOver) return;
    isOver = true;
    canvas.remove();
    words?.stop();
    words?.node.remove();
    pulled.forEach((animation) => animation.cancel());
    root.classList.remove('wave', 'black-hole');
    removeEventListener('pointerdown', skip);
    removeEventListener('keydown', skip);
  };
  // Whoever wants to get on with it does not have to wait.
  function skip(event) {
    if (event.repeat) return;
    clear();
    change();
  }

  canvas.className = 'black-hole-canvas';
  document.body.append(canvas);
  step(0);
  // A driver that cannot draw it, after all.
  if (painted.gl.getError()) {
    canvas.remove();
    return quietly(change);
  }
  // In the same frame as the first picture of the hole, so the sun does not blink.
  root.classList.add('wave', 'black-hole');
  pulled = fallIn(at);
  addEventListener('pointerdown', skip);
  addEventListener('keydown', skip);

  await new Promise((done) => {
    let passed = 0;
    let before = null;
    const next = async (now) => {
      // After a slow frame, as the next page's first ones are, it goes on where it was.
      passed += Math.min(50, now - (before ?? now));
      before = now;
      if (isOver) return done();
      if (passed >= dark && !isSwapped) {
        step(dark);
        await change();
        before = null;
      }
      if (step(passed)) done();
      else requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });
  clear();
  await change();
}
