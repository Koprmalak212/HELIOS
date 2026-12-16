import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as othersFirst } from 'node:timers/promises';
import sharp from 'sharp';

// A new photograph of the sun every day, from NASA's Solar Dynamics Observatory. Nothing about the
// user is sent. While a download fails, the last photograph stays, and before the first one the
// copy in src/client/public/img is used.

const SOURCE = 'https://sdo.gsfc.nasa.gov/assets/img/latest/';
const MAX_BYTES = 5 * 1024 * 1024;
const HOUR = 60 * 60 * 1000;

const SIDE = 2048;
// Radius of the bright edge in the source when the sun is at its mean distance. It changes by 3% over a year.
const EDGE = 809.3;
// The same share of the picture in every result, which src/client/js/sun-show.js relies on.
const EDGE_SHARE = 822 / 2048;

const RAMP = [[58, 14, 0], [178, 78, 6], [240, 148, 26], [255, 200, 88], [255, 244, 212]];

const clamp = (value) => Math.min(1, Math.max(0, value));
const smooth = (value) => { const t = clamp(value); return t * t * (3 - 2 * t); };

/** Distance to the sun on a date, where 1 is the mean distance. */
function distance(date) {
  const anomaly = ((357.529 + 0.98560028 * (date / 86_400_000 - 10_957.5)) * Math.PI) / 180;
  return 1.00014 - 0.01671 * Math.cos(anomaly) - 0.00014 * Math.cos(2 * anomaly);
}

/** The colour for a brightness from 0 to 1, from deep ember through gold to almost white. */
function heat(tone) {
  const step = Math.min(RAMP.length - 2, Math.floor(tone * (RAMP.length - 1)));
  const part = tone * (RAMP.length - 1) - step;
  return RAMP[step].map((from, i) => from + (RAMP[step + 1][i] - from) * part);
}
const HEAT = Array.from({ length: 256 }, (_, i) => heat(i / 255));

/**
 * Turns the published picture into ours: recoloured, the background transparent, the caption in
 * the bottom edge gone. Throws when the sun is not properly in view, as when the Earth passes
 * in front of the satellite.
 */
export async function develop(jpeg, taken) {
  const { data, info } = await sharp(jpeg, { limitInputPixels: SIDE * SIDE }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  if (info.width !== SIDE || info.height !== SIDE || info.channels !== 3) throw new Error('the picture has another size than expected');

  const edge = EDGE / distance(taken);
  const centre = (SIDE - 1) / 2;
  const out = Buffer.alloc(SIDE * SIDE * 4);
  const quarters = [0, 0, 0, 0];
  let inside = 0;
  let sky = 0;
  let outside = 0;
  for (let y = 0, i = 0; y < SIDE; y += 1) {
    // Half a second of work in all, so requests get their turn in between.
    if (y % 64 === 0) await othersFirst();
    const aboveCaption = y > 1850 ? smooth((1938 - y) / 88) : 1;
    for (let x = 0; x < SIDE; x += 1, i += 1) {
      const light = Math.max(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]) / 255;
      const r = (Math.hypot(x - centre, y - centre) / edge) * 822;
      if (r < 700) {
        quarters[(x > centre ? 1 : 0) + (y > centre ? 2 : 0)] += light;
        inside += 1;
      } else if (r > 1100 && y < 1900) {
        sky += light;
        outside += 1;
      }
      let tone = clamp((light - 0.12) / 0.88) ** 0.95;
      if (r > 830) tone *= 0.35 + 0.65 * smooth((960 - r) / 130);
      const corona = clamp((light - 0.04) / 0.62) * smooth((985 - r) / 150) * aboveCaption;
      const [red, green, blue] = HEAT[Math.round(tone * 255)];
      out[i * 4] = red;
      out[i * 4 + 1] = green;
      out[i * 4 + 2] = blue;
      out[i * 4 + 3] = Math.max(clamp((822 - r) / 8), corona) * 255;
    }
  }
  if (Math.min(...quarters) / (inside / 4) < 0.15 || sky / outside > 0.15) throw new Error('the sun is not properly in view');

  const side = Math.min(SIDE, 2 * Math.round(edge / EDGE_SHARE / 2));
  const margin = (SIDE - side) / 2;
  const print = (size, quality) => sharp(out, { raw: { width: SIDE, height: SIDE, channels: 4 } })
    .extract({ left: margin, top: margin, width: side, height: side }).resize(size).webp({ quality, effort: 5 }).toBuffer();
  return { 'sun.webp': await print(1400, 72), 'sun-small.webp': await print(176, 82) };
}

async function download(name, type) {
  const response = await fetch(SOURCE + name, {
    signal: AbortSignal.timeout(60_000), redirect: 'error', headers: { 'User-Agent': 'sun-photo' },
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith(type)) {
    await response.body?.cancel();
    throw new Error(`${name} could not be used (status ${response.status})`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error(`${name} is too large`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** When the published picture was taken. The file says it as 20261210_122658. */
export function takenAt(text) {
  const match = /(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)/.exec(text);
  const taken = match && new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`);
  if (!taken || Number.isNaN(taken.getTime())) throw new Error('the time of the picture is missing');
  return taken;
}

const lastTaken = async (dir) => {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, 'sun.json'), 'utf8')).taken;
  } catch {
    return '';
  }
};

/** Fetches today's photograph, unless it is there already. Returns whether there is a new one. */
export async function refreshSunPhoto({ dir, bundled, now = new Date(), get = download }) {
  const today = now.toISOString().slice(0, 10);
  const have = [await lastTaken(dir), await lastTaken(bundled)].sort().at(-1);
  if (have.slice(0, 10) >= today) return false;

  const taken = takenAt(String(await get('times0171.txt', 'text/plain')));
  if (taken.toISOString() <= have) return false;
  const files = await develop(await get('latest_2048_0171.jpg', 'image/jpeg'), taken);
  files['sun.json'] = JSON.stringify({ taken: taken.toISOString() });

  await fs.mkdir(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    // Renamed into place, so nobody is served half a file.
    await fs.writeFile(path.join(dir, `${name}.new`), content);
    await fs.rename(path.join(dir, `${name}.new`), path.join(dir, name));
  }
  return true;
}

/** Looks every hour, so a computer that was asleep or offline catches up by itself. */
export function keepSunPhoto(options) {
  const look = () => refreshSunPhoto(options).then(
    (isNew) => { if (isNew) console.log('New photograph of the sun from NASA/SDO.'); },
    (error) => console.warn(`No new photograph of the sun: ${error.cause?.code ?? error.message}. The last one stays.`),
  );
  look();
  setInterval(look, HOUR).unref();
}
