import { h } from './dom.js';

// The moving sun of the sign-in page and the list of galaxies. The photograph itself moves: gas circles
// over its face and streams off its edge. Signing in or out makes the sun burst, and the next page
// appears behind the wave. Without WebGL the photograph stays still and the pages fade over.

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
// The sun's radius as a share of the picture's width, as src/server/sun-photo.js makes it.
export const EDGE = 822 / 2048;
const WAVE = 1440;
// In pixels drawn. Beyond this, a large or dense screen gains nothing but heat.
const MOST = 1_000_000;

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 at;
void main() { at = vec2(corner.x, 1. - corner.y); gl_Position = vec4(corner * 2. - 1., 0., 1.); }`;

const NOISE = `#version 300 es
precision highp float;
in vec2 at;
out vec4 color;
float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * (3. - 2. * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float layers(vec3 p) { return (noise(p) * 4. + noise(p * 2.1 + 7.) * 2. + noise(p * 4.3 + 19.)) / 7.; }
// The colours of src/server/sun-photo.js, from ember to almost white, and back from such a colour to its heat.
// Heating through these keeps the gas golden, where plain brightening would turn it lemon or grey.
vec3 glow(float heat) {
  vec3 c = mix(vec3(.227, .055, 0), vec3(.698, .306, .024), clamp(heat * 4., 0., 1.));
  c = mix(c, vec3(.941, .580, .102), clamp(heat * 4. - 1., 0., 1.));
  c = mix(c, vec3(1, .784, .345), clamp(heat * 4. - 2., 0., 1.));
  return mix(c, vec3(1, .957, .831), clamp(heat * 4. - 3., 0., 1.));
}
float heatOf(vec3 c) {
  return dot(clamp((c.g - vec4(.055, .306, .580, .784)) / vec4(.251, .274, .204, .173), 0., 1.), vec4(.25));
}
`;

const SUN = `${NOISE}
uniform sampler2D photo;
uniform float time, heat, bold;
float swirl(vec2 p) { return noise(vec3(p * 15. + 40.3, time * .12)) + .5 * noise(vec3(p * 34. + 90.3, time * .2)); }
// Loops of gas that rise from the sun's edge, three at a time and each in another place.
float loops(vec2 p) {
  vec2 waver = vec2(noise(vec3(p * 8. + 30.3, time * .6)), noise(vec3(p * 8. + 70.3, time * .6))) - .5;
  float threads = .45 + .75 * noise(vec3(p * 26. + 50.3, time * 1.5));
  float sum = 0.;
  for (float k = 0.; k < 3.; k++) {
    float turn = time / 8. + k / 3.;
    float age = fract(turn);
    float angle = 6.2832 * hash(vec3(floor(turn), k * 7. + 1., 5.));
    vec2 foot = vec2(cos(angle), sin(angle)) * .96;
    float size = .04 + .2 * sqrt(age);
    float off = (length(p - foot + waver * .09) - size) / ((.014 + .022 * age) * bold);
    sum += exp(-off * off) * smoothstep(0., .1, age) * smoothstep(1., .5, age);
  }
  return min(1., sum * threads);
}
void main() {
  vec2 p = at - .5;
  float r = length(p) / ${EDGE.toFixed(4)};
  vec2 outward = normalize(p + 1e-5);
  vec2 circling = vec2(swirl(p + vec2(0, .004)) - swirl(p - vec2(0, .004)), swirl(p - vec2(.004, 0)) - swirl(p + vec2(.004, 0)));
  vec2 drift = mix(circling * .12 * smoothstep(1., .9, r), outward * .075, smoothstep(.995, 1.07, r)) * sqrt(bold);
  // Two copies drift half a round apart. Each starts over while only the other is visible.
  float round_ = time / 4.2 + noise(vec3(p * 6. + 20.3, 3.));
  float one = fract(round_), two = fract(round_ + .5);
  vec2 from = at - outward * heat * .035 * smoothstep(.98, 1.1, r);
  vec4 c = mix(texture(photo, from - drift * (two - .5)), texture(photo, from - drift * (one - .5)), 1. - abs(1. - 2. * one));
  float own = heatOf(c.rgb / max(c.a, .01));
  float flare = own * own * (noise(vec3(p * 12. + 60.3, time * 1.3)) - .45) * .9;
  color = vec4(glow(own + flare + heat * .22) * c.a, c.a);
  if (r > .75 && r < 1.3) {
    float risen = loops(p / ${EDGE.toFixed(4)}) * smoothstep(.78, 1., r) * smoothstep(1.245, 1.12, r);
    color = mix(color, vec4(glow(.5 + .45 * risen), 1), risen);
  }
}`;

const FRONT = `${NOISE}
uniform sampler2D photo;
uniform vec2 size, centre;
uniform float radius, front, opened, lit, time;
void main() {
  // Distances are in sun radii from here on.
  vec2 p = (at * size - centre) / radius;
  float d = length(p);
  float freed = min(1., front - 1.);
  // Billows grow along with the wave.
  vec3 seat = vec3(p / front * 4.5 + 50.3, time * .5);
  vec2 bend = vec2(layers(seat), layers(seat + 31.)) - .5;
  float billow = layers(vec3(p / front * 8. + bend * 4. + 70.3, time * .8));
  float rim = front * (1. + bend.x * .2 * freed);
  float behind = rim - d;
  // Light that is only added, so the photograph's own edge stays bright beneath it.
  vec4 halo = vec4(vec3(1, .42, .16) * .5 * exp(min(0., behind) * 4.), 0);
  float part = (d - opened) / (rim - opened);
  // The gas is the photographed sun itself, growing and churning.
  vec2 from = p / front + bend * .9 * freed;
  from /= max(1., length(from) / .97);
  float heat = heatOf(texture(photo, .5 + from * ${EDGE.toFixed(4)}).rgb) + .12;
  heat += freed * ((billow - .5) * 1.1 - .16 * smoothstep(.6, -.5, part));
  heat += exp(-max(0., behind) * 8.) * .6 + exp(-max(0., behind) * 2.5) * .12;
  // Solid up to where the next page starts, then torn.
  float cover = d > opened ? 1. : smoothstep(billow, billow + .22, 1.15 - (opened - d) / .8);
  color = mix(halo, vec4(glow(heat), 1) * cover, smoothstep(0., .05, behind)) * lit;
}`;

/** A canvas that one shader fills. Returns null where that is impossible or would be slow. */
function painter(shader) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, shader]]) {
    const part = gl.createShader(type);
    gl.shaderSource(part, source);
    gl.compileShader(part);
    gl.attachShader(program, part);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  return {
    canvas,
    gl,
    draw(width, height, values) {
      const scale = Math.min(devicePixelRatio || 1, Math.sqrt(MOST / (width * height)));
      const [w, t] = [Math.round(width * scale), Math.round(height * scale)];
      if (canvas.width !== w || canvas.height !== t) {
        canvas.width = w;
        canvas.height = t;
        gl.viewport(0, 0, w, t);
      }
      for (const [name, value] of Object.entries(values)) {
        const place = gl.getUniformLocation(program, name);
        if (Array.isArray(value)) gl.uniform2f(place, ...value);
        else gl.uniform1f(place, value);
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}

function usePhoto(gl, photo) {
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.deleteTexture(gl.getParameter(gl.TEXTURE_BINDING_2D));
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/* Pausing */

const PAUSED = 'helios.paused';
let paused = false;
try {
  paused = localStorage.getItem(PAUSED) === 'yes';
} catch {
  // Storage can be turned off. Pausing then lasts until the next reload.
}

/** Whether nothing may move: the reader paused it, or their system asks for less motion. */
export const isStill = () => paused || REDUCED.matches;

/** Stops and starts the sun and the sky. With reduced motion there is nothing to stop. */
export function pauseButton() {
  const label = () => (paused ? 'Play animation' : 'Pause animation');
  const button = h('button', { type: 'button', class: 'button text', hidden: REDUCED.matches, onclick: () => {
    paused = !paused;
    button.textContent = label();
    try {
      localStorage.setItem(PAUSED, paused ? 'yes' : 'no');
    } catch {
      // See above.
    }
  } }, label());
  return button;
}

/* The photograph */

/** Today's photograph and when it was taken. With the time in the address, the two always belong together. */
export async function sunPhoto() {
  try {
    const { taken } = await (await fetch('/img/sun.json')).json();
    return { taken, src: `/img/sun.webp?taken=${encodeURIComponent(taken)}` };
  } catch {
    return { taken: null, src: '/img/sun.webp' };
  }
}

// One sun and one wave for as long as the app is open. The pages hand them on, because making them
// takes a moment and browsers allow only a few.
let sun = null;
let wave = null;
let ready = null;
let source;

function lost() {
  sun?.canvas.parentNode?.classList.remove('alive');
  sun?.canvas.remove();
  [sun, wave, ready] = [null, null, null];
}

async function make(src) {
  source = src ?? (await sunPhoto()).src;
  const photo = new Image();
  photo.src = source;
  await photo.decode();
  if (!sun || !wave) {
    [sun, wave] = [painter(SUN), painter(FRONT)];
    if (!sun || !wave) return;
    for (const { canvas } of [sun, wave]) canvas.addEventListener('webglcontextlost', lost);
  }
  usePhoto(sun.gl, photo);
  usePhoto(wave.gl, photo);
  // The first use of a shader takes a moment too.
  wave.draw(8, 8, { size: [8, 8], centre: [0, 0], radius: 1, front: 1, opened: 0, lit: 0, time: 0 });
}

/** Gets the sun and its wave ready, once for every photograph. */
export function prepareSun(src) {
  if (REDUCED.matches) return Promise.resolve();
  if (!ready || (src && src !== source)) {
    source = src;
    ready = make(src).catch(() => {});
  }
  return ready;
}

/* The moving sun */

let time = 0;
let heat = 0;
let wanted = 0;
let last = 0;
let isRunning = false;

/** The sun brightens while the server is busy with signing in or out, and cools down when that fails. */
export function gather(isOn) { wanted = isOn ? 1 : 0; }

/** Whether the solar wave is crossing the window. What is behind it waits until it has passed. */
export const isWave = () => document.documentElement.classList.contains('wave');

function frame(now) {
  const host = sun?.canvas.parentNode;
  isRunning = Boolean(host?.isConnected);
  if (!isRunning) return;
  requestAnimationFrame(frame);
  // Thirty times a second is enough for something this slow.
  if (now - last < 30) return;
  const passed = Math.min(0.1, (now - last) / 1000);
  last = now;
  const { width, height, bottom } = sun.canvas.getBoundingClientRect();
  if (!width || bottom < 0 || ((isStill() || isWave()) && host.classList.contains('alive'))) return;
  time += passed;
  heat += (wanted - heat) * (1 - Math.exp(-passed * 7));
  // On a small sun, details of the same proportions would be too thin to see.
  sun.draw(width, height, { time, heat, bold: Math.min(3, Math.max(1, 130 / (width * EDGE))) });
  host.classList.add('alive');
}

/** Puts the moving sun in `host`, over the photograph that is there, once both are on the page. */
export function liveSun(host, src) {
  const seen = new ResizeObserver(async () => {
    if (!host.isConnected) return;
    seen.disconnect();
    await prepareSun(src);
    if (!sun || !host.isConnected) return;
    sun.canvas.parentNode?.classList.remove('alive');
    host.append(sun.canvas);
    if (isRunning) return;
    isRunning = true;
    requestAnimationFrame(frame);
  });
  seen.observe(host);
}

/* The wave */

/**
 * The sun to burst: the largest in view. Elements with data-sun show one, and its value is the radius
 * as a share of their height. When all are scrolled away, the one in the logo rises at the window's edge.
 */
function findSun() {
  const suns = [...document.querySelectorAll('[data-sun]')].map((node) => {
    const { left, top, width, height } = node.getBoundingClientRect();
    return { centre: [left + width / 2, top + height / 2], radius: height * node.dataset.sun };
  }).filter(({ radius }) => radius).sort((a, b) => b.radius - a.radius);
  const inside = ([x, y], margin) => x > -margin && x < innerWidth + margin && y > -margin && y < innerHeight + margin;
  const found = suns.find(({ centre, radius }) => inside(centre, radius));
  if (found || !suns.length) return found;
  const { centre: [x, y], radius } = suns.at(-1);
  return { centre: [Math.min(innerWidth, Math.max(0, x)), Math.min(innerHeight, Math.max(0, y))], radius };
}

/** Goes to the next page: swap() replaces the page that is there now. */
export async function burst(swap) {
  const from = findSun();
  const change = async () => {
    await swap();
    [wanted, heat] = [0, 0];
  };
  if (!wave || !from || isStill() || document.hidden) {
    if (!document.startViewTransition) return change();
    const fade = document.startViewTransition(change);
    fade.ready.catch(() => {});
    return fade.updateCallbackDone;
  }

  const root = document.documentElement;
  const { canvas } = wave;
  const { centre } = from;
  // A small sun first swells to the size of the one on the sign-in page, ever faster, and bursts then.
  const full = Math.max(from.radius, Math.min(innerWidth, innerHeight) * 0.4);
  const lead = full > from.radius * 1.5 ? 420 : 160;
  const farthest = Math.hypot(Math.max(centre[0], innerWidth - centre[0]), Math.max(centre[1], innerHeight - centre[1])) / full;
  const begin = time;
  const step = (passed) => {
    const radius = from.radius + (full - from.radius) * Math.min(1, passed / lead) ** 2;
    const gone = Math.min(1, Math.max(0, (passed - lead) / WAVE));
    const front = 1 + (farthest + 0.6) * (1 - (1 - gone) ** 1.6);
    // Never quite closed, so the next page is painted before the wave needs it.
    const opened = Math.max(1 / radius, front - 1 + 0.4 * gone);
    root.style.setProperty('--opened', `${opened * radius}px`);
    wave?.draw(innerWidth, innerHeight, {
      size: [innerWidth, innerHeight], centre, radius, front, opened, lit: Math.min(1, passed / 160), time: begin + passed / 1000,
    });
    // Whether the last of the gas has left the window.
    return gone === 1 || opened - 0.65 > farthest;
  };

  let transition;
  let isOver = false;
  const clear = () => {
    if (isOver) return;
    isOver = true;
    canvas.remove();
    root.classList.remove('wave');
    root.removeAttribute('style');
    removeEventListener('pointerdown', skip);
    removeEventListener('keydown', skip);
  };
  // Whoever wants to get on with it does not have to wait.
  const skip = (event) => {
    if (event.repeat) return;
    transition?.skipTransition();
    clear();
  };
  const enter = async () => {
    if (!isOver) {
      canvas.className = 'solar-wave';
      document.body.append(canvas);
      step(0);
    }
    await change();
  };
  const run = () => new Promise((done) => {
    let passed = 0;
    let before = null;
    const next = (now) => {
      // After a slow frame, as the new page's first ones are, the wave goes on where it was.
      passed += Math.min(34, now - (before ?? now));
      before = now;
      if (isOver || step(passed)) done();
      else requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });

  root.classList.add('wave');
  root.style.setProperty('--sun', `${centre[0]}px ${centre[1]}px`);
  addEventListener('pointerdown', skip);
  addEventListener('keydown', skip);
  if (!document.startViewTransition) {
    await enter();
    run().then(clear);
    return;
  }
  transition = document.startViewTransition(enter);
  transition.ready.then(() => {
    // The browser keeps both pages for as long as something on them is animated.
    root.animate({ opacity: [1, 1] }, { duration: WAVE * 3, pseudoElement: '::view-transition-new(root)' });
    return run();
  }).catch(() => {}).finally(() => {
    transition.skipTransition();
    clear();
  });
  await transition.updateCallbackDone;
}
