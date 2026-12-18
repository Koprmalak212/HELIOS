import { h } from './dom.js';
import { isStill as mayNotMove } from './motion.js';
import { rememberedPlace } from './places.js';
import { clearOf, dimAround, lookUp, textBoxes } from './sky.js';
import { drawTwinkling, isLoaded, loaded, paintSky, showSky } from './stars.js';
import { isWave } from './sun-show.js';
import { isDaylight, onTheme, themeColors } from './theme.js';

// The sky behind the sun on the sign-in page and the list of galaxies, and in the bar of a galaxy: the real one over the
// reader's timezone at the moment that HELIOS was opened, looking at where the Milky Way is at its best. It stands still,
// and its brightest stars twinkle. Signed in, the constellations are drawn too.

// The same sky for as long as HELIOS is open, also when going from one page to another.
const opened = Date.now();
// The stars come out once. After that the sky is there at once.
let isDark = true;

/** With isStill nothing twinkles and the light is softer, for the space around a galaxy's pages. */
export function dome(user, { isStill = false } = {}) {
  const place = rememberedPlace();
  const [far, near] = [h('canvas', {}), h('canvas', {})];
  const box = h('div', { class: 'band whole', 'aria-hidden': 'true' }, far, near);
  let [width, height, ratio] = [0, 0, 1];
  let sky = null;
  let clock = 0;

  const start = (canvas) => {
    const size = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== size[0] || canvas.height !== size[1]) [canvas.width, canvas.height] = size;
    const c = canvas.getContext('2d');
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, width, height);
    return c;
  };
  const twinkle = () => drawTwinkling(start(near), sky, clock || undefined);

  /** Puts the sky on the page, darker around the texts where they are now. */
  function show() {
    const c = start(far);
    // By day the sky is blue air, and no star can be seen in it.
    if (isDaylight()) return start(near);
    const texts = textBoxes();
    const dim = dimAround(texts);
    showSky(c, sky, { clear: clearOf(texts), dim: isStill ? (x, y) => 0.65 * dim(x, y) : dim });
    // Darker towards the corners, as on the Star Map.
    const reach = Math.hypot(width, height) / 2;
    const shade = c.createRadialGradient(width / 2, height / 2, reach * 0.45, width / 2, height / 2, reach);
    const { space } = themeColors();
    shade.addColorStop(0, `${space}00`);
    shade.addColorStop(1, `${space}99`);
    c.fillStyle = shade;
    c.fillRect(0, 0, width, height);
    twinkle();
  }

  // Once for everything that changes at the same time.
  let isWaiting = false;
  let isOld = false;
  function soon() {
    if (isWaiting) return;
    isWaiting = true;
    requestAnimationFrame(() => {
      isWaiting = false;
      if (!box.isConnected || !width) return;
      if ((isOld || !sky) && !isDaylight()) {
        ratio = Math.min(devicePixelRatio || 1, 2);
        sky = paintSky(lookUp(place, opened, width, height), { ratio, hasLines: Boolean(user) && !isStill, changed: paintAgain });
        isOld = false;
      }
      show();
      if (!isDark || !isLoaded()) return;
      isDark = false;
      if (!mayNotMove()) for (const canvas of [far, near]) canvas.animate({ opacity: [0, 1] }, { duration: 1100, easing: 'ease-out' });
    });
  }
  function paintAgain() {
    isOld = true;
    soon();
  }

  let list = null;
  const sizes = new ResizeObserver(() => {
    // A form that opens on the list of galaxies moves its headings, and the sky has to clear them again.
    if (!list) {
      list = document.querySelector('.home-list');
      if (list) sizes.observe(list);
    }
    const { clientWidth, clientHeight } = box;
    if (clientWidth === width && clientHeight === height) return soon();
    [width, height] = [clientWidth, clientHeight];
    paintAgain();
  });
  sizes.observe(box);
  if (!isLoaded()) loaded.then(paintAgain);
  const off = onTheme(() => (box.isConnected ? paintAgain() : off()));
  // The texts move over a sky that stays where it is.
  if (!isStill) addEventListener('scroll', function scrolled() { if (box.isConnected) soon(); else removeEventListener('scroll', scrolled); }, { passive: true });

  let last = performance.now();
  function next(now) {
    if (!box.isConnected) return;
    requestAnimationFrame(next);
    // Thirty times a second is enough for something this slow.
    if (now - last < 30) return;
    const passed = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (isWave() || mayNotMove() || !sky || isDaylight()) return;
    clock += passed;
    twinkle();
  }
  if (!isStill) requestAnimationFrame(next);
  return box;
}
