// How fast the Star Map draws a galaxy as large as a whole wiki. Run `npm run build` first, then `npm run map-speed`.
//
// It makes the galaxy in a database in memory, serves the built front end on a free port, and opens the map in
// headless Chrome. There it counts how long frames take while the map stands still, while it pans, and while the
// pointer moves over it. It fails when the middle frame of any of the three takes longer than the budget, or when
// the page reports an error. Nothing is written to the real database.
//
//   --stars=14400    how many stars, of which five in six have no sector
//   --budget=100     the longest a middle frame may take, in milliseconds
//   --no-gpu         draw without the graphics card, as on a server without one; give a larger budget then
//   --dist=folder    another built front end than dist/
// Chrome is looked for where it is usually installed. CHROME names another browser of the same kind.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import { createHelios } from '../src/server/app.js';
import { DIST } from '../src/server/config.js';
import { openDb } from '../src/server/db.js';

const option = (name, fallback) => {
  const given = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return given ? Number(given.split('=')[1]) : fallback;
};
const STARS = option('stars', 14_400);
const BUDGET = option('budget', 100);
const USES_GPU = !process.argv.includes('--no-gpu');
const dist = path.resolve(process.argv.find((arg) => arg.startsWith('--dist='))?.slice(7) ?? DIST);
const SETTLE = 12_000; // until the sectors have taken form
const FRAMES = 180;
const LONGEST = 15_000; // a map that is far too slow is measured for this long, not for all its frames

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('The front end is not built yet. Run: npm run build');
  process.exit(1);
}

/** Where Chrome usually is, or Edge, which speaks the same language. */
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const places = {
    win32: [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
      .flatMap((root) => [path.join(root, 'Google/Chrome/Application/chrome.exe'), path.join(root, 'Microsoft/Edge/Application/msedge.exe')]),
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'],
  }[process.platform] ?? [];
  return places.find((place) => fs.existsSync(place));
}

/** A galaxy as large as a whole wiki: most stars at the top, hundreds of small sectors, a few stars most links go to. */
function wikiNotes(count) {
  let seed = 7;
  const next = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const sectors = Math.max(1, Math.round(count / 22));
  return Array.from({ length: count }, (_, i) => {
    const targets = Array.from({ length: 12 }, () => `[[Star ${Math.floor(next() ** 2 * count)}]]`);
    return {
      path: i < count * (5 / 6) ? [] : [`Sector ${i % sectors}`],
      title: `Star ${i}`,
      body: `A star of the test galaxy, with links to ${targets.join(', ')}. #group-${i % 24}`,
    };
  });
}

const chromePath = findChrome();
if (!chromePath) {
  console.error('Chrome was not found. Set CHROME to the browser to use.');
  process.exit(1);
}

console.log(`Making a galaxy of ${STARS} stars…`);
const made = performance.now();
const db = openDb(':memory:');
const picturesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-speed-pictures-'));
const { server, close, tree } = createHelios({ db, secret: 'map-speed', bcryptRounds: 4, picturesDir, dist, maxStars: STARS + 1 });
const at = new Date().toISOString();
const userId = Number(db.prepare(`INSERT INTO users (email, password_hash, display_name, color, timezone, created_at)
  VALUES ('speed@example.com', ?, 'Speed', '#f2b84b', 'Europe/Amsterdam', ?)`).run(bcrypt.hashSync('speed', 4), at).lastInsertRowid);
const galaxyId = Number(db.prepare('INSERT INTO galaxies (name, created_at) VALUES (?, ?)').run('Speed test', at).lastInsertRowid);
db.prepare("INSERT INTO crew (galaxy_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").run(galaxyId, userId, at);
tree.addAll(galaxyId, userId, wikiNotes(STARS));
const links = db.prepare('SELECT count(*) FROM star_links l JOIN stars s ON s.id = l.from_id WHERE s.galaxy_id = ? AND l.to_id IS NOT NULL').pluck().get(galaxyId);
console.log(`${STARS} stars and ${links} links in ${((performance.now() - made) / 1000).toFixed(1)} s.`);

await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
const base = `http://127.0.0.1:${server.address().port}`;
const login = await fetch(`${base}/api/login`, {
  method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'speed@example.com', password: 'speed' }),
});
if (!login.ok) throw new Error(`Signing in failed: ${login.status}`);
const [cookieName, cookieValue] = login.headers.getSetCookie()[0].split(';')[0].split(/=(.*)/s);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'helios-speed-chrome-'));
const angle = { win32: ['--use-angle=d3d11'], darwin: ['--use-angle=metal'] }[process.platform] ?? [];
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1',
  ...(USES_GPU ? ['--enable-gpu', '--ignore-gpu-blocklist', ...angle] : ['--disable-gpu', '--enable-unsafe-swiftshader']), 'about:blank',
], { stdio: 'ignore' });

let exitCode = 1;
try {
  exitCode = await measure();
} catch (error) {
  console.error(error);
} finally {
  const stopped = new Promise((resolve) => { chrome.once('exit', resolve); setTimeout(resolve, 5000); });
  chrome.kill();
  close();
  server.closeAllConnections();
  server.close();
  db.close();
  await stopped;
  // Chrome lets go of its folder a moment after it stops. A folder left in the temporary folder does no harm.
  for (const dir of [profile, picturesDir]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      console.log(`Could not remove ${dir}; it can go.`);
    }
  }
  process.exit(exitCode);
}

async function measure() {
  // Chrome says which port it took in a file in its folder.
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i += 1) await new Promise((r) => { setTimeout(r, 100); });
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((one) => one.type === 'page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.addEventListener('open', resolve); });
  let id = 0;
  const waiting = new Map();
  const problems = [];
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown') problems.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') problems.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    id += 1;
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 4 * LONGEST });
    if (result?.exceptionDetails) throw new Error(`The page could not be measured: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    return result?.result?.value;
  };

  await send('Runtime.enable');
  await send('Network.setCookie', { name: cookieName, value: cookieValue, url: base });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${base}/g/${galaxyId}` });
  for (let i = 0; i < 100 && !(await evaluate("Boolean(document.querySelector('.map canvas')?.width)")); i += 1) await new Promise((r) => { setTimeout(r, 200); });
  await new Promise((r) => { setTimeout(r, SETTLE); });

  // The time between frames. Panning presses arrow keys on the map.
  const frames = (isPanning) => evaluate(`new Promise((done) => {
    const map = document.querySelector('.map canvas');
    let n = 0;
    const pan = ${isPanning} ? setInterval(() => map.dispatchEvent(new KeyboardEvent('keydown', { key: n++ % 16 < 8 ? 'ArrowRight' : 'ArrowLeft', bubbles: true })), 90) : 0;
    const times = [];
    const begin = performance.now();
    let last = begin;
    const tick = (now) => {
      times.push(now - last);
      last = now;
      if (times.length < ${FRAMES} && now - begin < ${LONGEST}) requestAnimationFrame(tick);
      else {
        clearInterval(pan);
        times.sort((a, b) => a - b);
        done({ middle: times[Math.floor(times.length / 2)], slow: times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] });
      }
    };
    requestAnimationFrame(tick);
  })`);
  const results = {};
  results['standing still'] = await frames(false);
  results.panning = await frames(true);
  // The pointer goes back and forth over the middle of the map, over stars and between them.
  let isPointing = true;
  const pointing = (async () => {
    for (let step = 0; isPointing; step += 1) {
      const x = 500 + ((step * 23) % 700);
      const y = 250 + ((step * 37) % 400);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await new Promise((r) => { setTimeout(r, 40); });
    }
  })();
  results.pointing = await frames(false);
  isPointing = false;
  await pointing;
  socket.close();

  console.log(`\nFrames on a 1440 × 900 map${USES_GPU ? '' : ', without the graphics card'} (budget ${BUDGET} ms for the middle frame):`);
  let isSlow = false;
  for (const [what, { middle, slow }] of Object.entries(results)) {
    const isOver = middle > BUDGET;
    isSlow ||= isOver;
    console.log(`  ${what.padEnd(15)} middle ${middle.toFixed(1).padStart(6)} ms (${(1000 / middle).toFixed(0)} per second), slowest 5% ${slow.toFixed(1).padStart(6)} ms${isOver ? '  TOO SLOW' : ''}`);
  }
  if (problems.length) console.log(`\nThe page reported errors:\n  ${problems.join('\n  ')}`);
  return isSlow || problems.length ? 1 : 0;
}
