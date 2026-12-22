import { PERMISSIONS } from '../../../shared/plugins.js';
import { nameProblem } from '../../../shared/syntax.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { ask, openDialog, toast } from '../ui.js';
import { showMarkdown } from './markdown-view.js';
import { pluginView, readPage } from './plugin-view.js';
import { tr } from '../../../shared/i18n.js';

/* One plugin that runs. Its code is in a worker, in a frame without a site (src/server/plugins.js), and the only way out is the
   port that is made here. A plugin can send anything over it, so every question is checked: whether the owner allowed
   it, and whether it makes sense. What somebody may do themselves is checked by the server, as always. */

const START_WITHIN = 20_000;
const ANSWER_WITHIN = 15_000;
const BEAT = 5_000;
const MOST_MESSAGES = 400; // in a second
const MOST_NAMED = 100; // commands, blocks, panels and layers
const LIVED = 15_000; // what is off the page this long is closed
const SNAPSHOTS = 20;

/** What each thing that a plugin adds needs. */
const ADDS = { command: ['ui'], block: ['ui'], panel: ['ui'], layer: ['ui'], settings: ['ui'], post: ['ui', 'read'], suggest: ['ui', 'read', 'write'] };
const ADDED = { command: tr`commands`, block: tr`blocks`, panel: tr`panels`, layer: tr`layers`, settings: tr`settings`, post: tr`changes to notes`, suggest: tr`suggestions` };
const SHORT = { read: tr`read stars`, write: tr`change stars`, network: tr`reach other sites`, ui: tr`add to the page` };

const short = (value, most) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
const isPlace = (value, most) => Number.isSafeInteger(value) && value >= 0 && value <= most;

/**
 * Runs a plugin. `plugin` is what the list of the galaxy says about it, `rows()` gives the stars with their tags and
 * properties, and changed() is called when it added something, stopped or went wrong.
 */
export function runPlugin(plugin, space, { rows, rowOf, changed }) {
  const has = (one) => plugin.permissions.includes(one);
  const added = { command: new Map(), block: new Map(), panel: new Map(), layer: new Map(), settings: new Map(), post: new Map(), suggest: new Map() };
  const views = new Map(); // root → { view, box, away, onClose }
  const waiting = new Map(); // question → { done, failed, timer }
  const snapshots = new Map(); // id → what the editor gave
  const host = { plugin, state: 'starting', problem: '' };
  let lastId = 0;
  let port = null;
  let missed = 0;
  let count = 0;
  let second = 0;
  let line = Promise.resolve(); // changes to stars, one at a time
  let dialog = null;

  // The frame is not shown: a plugin has nothing to draw there.
  const frame = h('iframe', { src: '/plugin-frame', sandbox: 'allow-scripts', hidden: true, title: plugin.name, 'aria-hidden': 'true', tabindex: -1 });

  function stop(problem = '') {
    if (host.state === 'stopped' || host.state === 'failed') return;
    host.state = problem ? 'failed' : 'stopped';
    host.problem = problem;
    clearTimeout(starting);
    clearInterval(beating);
    removeEventListener('message', onFrame);
    port?.close();
    // This ends the worker, also one that never stops by itself.
    frame.remove();
    dialog?.close();
    for (const { failed, timer } of waiting.values()) {
      clearTimeout(timer);
      failed(new Error(problem || tr`${plugin.name} is off.`));
    }
    waiting.clear();
    for (const { view } of views.values()) view.stop();
    views.clear();
    for (const all of Object.values(added)) all.clear();
    if (problem) {
      console.warn(`Plugin ${plugin.name}: ${problem}`);
      changed();
    }
  }

  /** Asks the plugin something. Rejects when it answers with an error, or not in time. */
  function call(what, ...args) {
    if (!port) return Promise.reject(new Error(tr`${plugin.name} does not run.`));
    return new Promise((done, failed) => {
      const id = lastId += 1;
      const timer = setTimeout(() => {
        waiting.delete(id);
        failed(new Error(tr`${plugin.name} did not answer in time.`));
      }, ANSWER_WITHIN);
      waiting.set(id, { done, failed, timer });
      port.postMessage({ type: 'call', id, what, args });
    });
  }
  const tell = (what, ...args) => port?.postMessage({ type: 'call', what, args });

  /* Questions of the plugin. Each says what the owner has to have allowed for it. */

  const known = (id) => {
    const star = Number.isSafeInteger(id) ? space.star(id) : null;
    if (!star) throw new Error(tr`This star does not exist.`);
    return star;
  };
  const text = (value, most = 2_000_000) => {
    if (typeof value !== 'string' || value.length > most) throw new Error(tr`This text is too long, or it is not a text.`);
    return value;
  };
  const at = (star) => `${space.path}/stars/${star.id}`;
  /** "Projects/Plan" as the title and the sector, which is made when it is not there. */
  async function placeOf(path) {
    const parts = text(path, 2000).split('/').map((part) => part.trim()).filter(Boolean);
    const title = parts.pop();
    if (!title) throw new Error(tr`A star needs a title.`);
    const wrong = parts.length > 10 ? tr`These sectors are too deep.` : [title, ...parts].map(nameProblem).find(Boolean);
    if (wrong) throw new Error(wrong);
    let sectorId = null;
    for (const name of parts) {
      const there = space.sectorsIn(sectorId).find((sector) => sector.name.toLowerCase() === name.toLowerCase());
      if (there) sectorId = there.id;
      else {
        sectorId = (await api.post(`${space.path}/sectors`, { name, parentId: sectorId })).id;
        await space.refresh();
      }
    }
    return { title, sectorId };
  }
  const write = (star, body) => api.put(`${at(star)}/text`, body, 'text/plain');
  async function setProperty(star, key, value) {
    const listed = (one) => [one ?? []].flat().map((part) => (typeof part === 'object' ? JSON.stringify(part) : String(part))).filter(Boolean);
    const { stars: [row] } = await api.get(`${space.path}/properties?stars=${star.id}`);
    const before = listed(Object.entries(row?.properties ?? {}).find(([name]) => name === String(key).toLowerCase())?.[1]);
    const after = listed(value).slice(0, 50);
    const gone = before.filter((one) => !after.includes(one));
    const fresh = after.filter((one) => !before.includes(one));
    for (let i = 0; i < Math.max(gone.length, fresh.length); i += 1) await api.put(`${at(star)}/properties`, { key: text(key, 60), from: gone[i] ?? null, to: fresh[i] ?? null });
  }

  const ASKS = {
    'stars.read': ['read', async (id) => {
      const star = known(id);
      // Also what was typed a moment ago.
      await space.live.settled(1500);
      return (await api.get(`${at(star)}/text`)).body;
    }],
    'stars.properties': ['read', async (id) => (await api.get(`${space.path}/properties?stars=${known(id).id}`)).stars[0]?.properties ?? {}],
    'stars.links': ['read', async () => (await api.get(`${space.path}/map`)).links.map(([from, to]) => ({ from, to }))],
    'stars.tags': ['read', () => space.tags()],
    'stars.write': ['write', async (id, body) => write(known(id), text(body))],
    'stars.append': ['write', async (id, body) => api.post(`${at(known(id))}/text`, text(body), 'text/plain')],
    'stars.light': ['write', async (path, body) => {
      const place = await placeOf(path);
      const { id } = await api.post(`${space.path}/stars`, place);
      await space.refresh();
      if (body) await write(known(id), text(body));
      return rowOf(id);
    }],
    'stars.rename': ['write', async (id, path) => {
      const star = known(id);
      await api.put(at(star), await placeOf(path));
      await space.refresh();
    }],
    'stars.remove': ['write', async (id) => {
      await api.del(at(known(id)));
      await space.refresh();
    }],
    'stars.property': ['write', async (id, key, value) => setProperty(known(id), key, value)],
    'network.request': ['network', (about) => api.post(`${space.path}/plugins/${plugin.id}/request`, about)],
    'settings.save': [null, (settings) => api.put(`${plugin.from === 'cluster' ? `/clusters/${space.galaxy.cluster?.id}` : space.path}/plugins/${plugin.id}/settings`, { settings })],
    'ui.notice': ['ui', (message) => toast(`${plugin.name}: ${short(message, 300)}`)],
    'ui.open': ['ui', (target) => openStar(text(target, 2000))],
    'ui.modal': ['ui', (root, tree) => showDialog(String(root), tree)],
    'ui.close': ['ui', (root) => { if (dialog?.dataset.root === String(root)) dialog.close(); }],
  };
  function openStar(target) {
    const [name, heading] = target.split('#');
    const found = space.names.resolve(name.replace(/\.md$/i, ''), space.currentStar()?.sectorId ?? null);
    if (!found) throw new Error(tr`There is no star “${short(name, 120)}”.`);
    space.app.go(space.starPath(found) + (heading ? `#${encodeURIComponent(heading)}` : ''));
  }
  async function showDialog(root, tree) {
    if (document.querySelector('dialog[open]')) throw new Error(tr`Another window is open.`);
    const box = h('div', { class: 'plugin-box' });
    // Before the window opens, so that the first field in it gets the cursor.
    mount(root, box).draw(tree);
    const opened = openDialog({ class: 'plugin-dialog', 'aria-label': plugin.name, 'data-root': root }, box,
      h('div', { class: 'plugin-dialog-foot' }, h('span', { class: 'quiet' }, tr`From the plugin ${plugin.name}`), h('button', { type: 'button', class: 'button text', onclick: () => dialog.close() }, tr`Close`)));
    dialog = opened.dialog;
    await opened.closed;
    dialog = null;
    forget(root);
  }

  async function answer({ id, what, args }) {
    const reply = (about) => port?.postMessage({ type: 'answer', id, ...about });
    try {
      const [needs, work] = Object.hasOwn(ASKS, what) ? ASKS[what] : [];
      if (!work || !Array.isArray(args)) throw new Error(tr`HELIOS does not know this question.`);
      if (needs && !has(needs)) throw new Error(tr`${plugin.name} is not allowed to ${SHORT[needs]}.`);
      if (needs === 'write' && !space.mayEdit) throw new Error(tr`You can only read this galaxy.`);
      let value;
      if (needs === 'write') {
        const turn = line.then(() => work(...args));
        line = turn.catch(() => {});
        value = await turn;
      } else value = await work(...args);
      reply({ value: value ?? null });
    } catch (error) {
      reply({ error: short(error.message, 500) });
    }
  }

  /* What it shows */

  const openSite = async (address) => {
    if (await ask(tr`Open this address?`, tr`The plugin ${plugin.name} made a link to ${short(address, 600)}`, tr`Open it`)) window.open(address, '_blank', 'noopener,noreferrer');
  };
  function mount(root, box, options = {}, star = space.currentStar()) {
    const view = pluginView(box, {
      prefix: `plugin-${plugin.id}-${root}-`,
      send: (id, type, about) => tell('event', root, id, type, about),
      // Without plugins in it, or one could show itself in itself.
      markdown: (source) => showMarkdown(space, star ?? { id: 0, sectorId: null }, source, { isPlain: true }),
      openStar: (target) => { try { openStar(String(target)); } catch (error) { toast(error.message); } },
      openSite,
      ...options,
    });
    views.set(root, { view, box, away: null });
    return view;
  }
  function forget(root) {
    const one = views.get(root);
    if (!one) return;
    views.delete(root);
    one.view.stop();
    one.box.isClosed = true;
    tell('close', root);
  }
  const newRoot = () => `root-${lastId += 1}`;
  /** Lets the plugin draw in `box`. Rejects with what went wrong. */
  async function drawIn(box, star, what, ...args) {
    const root = newRoot();
    box.isClosed = false;
    const view = mount(root, box, {}, star);
    try {
      view.draw(await call(what, root, ...args));
    } catch (error) {
      forget(root);
      throw error;
    }
    return root;
  }

  Object.assign(host, {
    added,
    stop: () => stop(),
    call,
    tell,
    has,
    forget,
    drawBlock: (box, language, source, star) => drawIn(box, star, 'block', language, source, has('read') ? star.id : null),
    drawPanel: (box, name, star) => drawIn(box, star, 'panel', name, has('read') ? star.id : null),
    drawSettings: (box) => drawIn(box, null, 'settings'),
    /** Lets the plugin change a page that HELIOS made. isCurrent() says whether that page is still the one on screen. */
    async changePage(page, star, isCurrent) {
      const read = readPage(page);
      if (!read) return null;
      const root = newRoot();
      const made = await call('post', root, read.tree, star.id);
      if (made === null) return null;
      if (!isCurrent()) {
        tell('close', root);
        return null;
      }
      mount(root, page, { refs: read.refs }, star).draw(made);
      return root;
    },
    /** The text that is being written, for a command or a suggestion. Only when the plugin may read and change it. */
    snapshot() {
      const taken = has('read') && has('write') && space.mayEdit && space.editing?.snapshot();
      if (!taken) return null;
      const id = lastId += 1;
      snapshots.set(id, taken);
      for (const old of [...snapshots.keys()].slice(0, -SNAPSHOTS)) {
        snapshots.get(old).close();
        snapshots.delete(old);
      }
      return { id, text: taken.text, from: taken.from, to: taken.to };
    },
  });

  /** Changes to the text that is being written, made by a command. They end up where the plugin saw them. */
  function edit({ editor, edits, from, to }) {
    const taken = snapshots.get(editor);
    if (!taken || !has('write') || !space.mayEdit || !Array.isArray(edits) || edits.length > 10_000) return;
    let { length } = taken.text;
    for (const one of edits) {
      if (!isPlace(one?.to, length) || !isPlace(one.from, one.to) || typeof one.insert !== 'string') return;
      one.insert = one.insert.replace(/\r\n?/g, '\n');
      length += one.insert.length - (one.to - one.from);
    }
    if (length > 2_000_000) return;
    taken.apply(edits, isPlace(from, length) && isPlace(to, length) ? { from, to } : null);
  }

  function register({ kind, name, label, needsEditor }) {
    if (!Object.hasOwn(ADDS, kind) || typeof name !== 'string' || added[kind].size >= MOST_NAMED) return;
    const missing = ADDS[kind].find((one) => !has(one));
    if (missing) {
      host.problem = tr`It wants to add ${ADDED[kind]}, but is not allowed to ${SHORT[missing]}.`;
      return;
    }
    if (kind === 'block' && !/^[\w+#.-]{1,40}$/.test(name)) return;
    added[kind].set(name.slice(0, 200), { label: short(label, 100) || short(name, 100), needsEditor: needsEditor === true });
    if (host.state === 'running') changed();
  }

  function receive({ data }) {
    const now = Math.floor(performance.now() / 1000);
    if (now !== second) [second, count] = [now, 0];
    count += 1;
    if (count > MOST_MESSAGES) return stop(tr`It sent too much at once, so HELIOS stopped it.`);
    if (data === null || typeof data !== 'object') return undefined;
    missed = 0;
    switch (data.type) {
      case 'ask': return answer(data);
      case 'answer': {
        const asked = waiting.get(data.id);
        if (!asked) return undefined;
        waiting.delete(data.id);
        clearTimeout(asked.timer);
        return data.error === undefined ? asked.done(data.value) : asked.failed(new Error(short(data.error, 500)));
      }
      case 'draw':
        try {
          return views.get(data.root)?.view.draw(data.tree);
        } catch (error) {
          return stop(error.message);
        }
      case 'focus': {
        // Only within what it shows itself, so it cannot take the cursor out of a note.
        const one = [...views.values()].find(({ view }) => view.has(data.el));
        if (one && (one.box.closest('dialog') || one.box.contains(document.activeElement))) one.view.focus(data.el);
        return undefined;
      }
      case 'edits': return edit(data);
      case 'register': return register(data);
      case 'ready':
        if (host.state !== 'starting') return undefined;
        clearTimeout(starting);
        host.state = 'running';
        return changed();
      case 'failed': return stop(tr`It did not start. ${short(data.message, 500)}`);
      case 'problem':
        host.problem = short(data.message, 500);
        console.warn(`Plugin ${plugin.name}: ${host.problem}`);
        return undefined;
      default: return undefined;
    }
  }

  /* Starting */

  async function begin() {
    try {
      const [{ code, settings }, stars] = await Promise.all([api.get(`${space.path}/plugins/${plugin.id}/code`), has('read') ? rows() : []]);
      if (host.state !== 'starting') return;
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = receive;
      const manifest = { id: plugin.key, name: plugin.name, version: plugin.version, author: plugin.author, description: plugin.about };
      frame.contentWindow.postMessage({ code, settings, manifest, galaxy: space.galaxy.name, stars, active: has('read') ? space.currentStar()?.id ?? null : null }, '*', [channel.port2]);
    } catch (error) {
      stop(error.message);
    }
  }
  function onFrame(event) {
    if (event.source !== frame.contentWindow) return;
    if (event.data?.isReady && !port) begin();
    else if (typeof event.data?.problem === 'string') stop(short(event.data.problem, 300));
  }
  addEventListener('message', onFrame);
  const starting = setTimeout(() => stop(tr`It did not start in time.`), START_WITHIN);
  const beating = setInterval(() => {
    const now = performance.now();
    for (const [root, one] of views) {
      if (one.box.isConnected) one.away = null;
      else if (one.away === null) one.away = now;
      else if (now - one.away > LIVED) forget(root);
    }
    if (host.state !== 'running') return;
    // After the computer slept, one answer can be late. Twice in a row is a plugin that hangs.
    if (missed >= 2) {
      stop(tr`It did not answer any more, so HELIOS stopped it.`);
      return;
    }
    missed += 1;
    port.postMessage({ type: 'ping' });
  }, BEAT);
  document.body.append(frame);
  return host;
}

/** What a plugin may do, as words in a line. */
export const allowedWords = ({ permissions, hosts }) => Object.keys(PERMISSIONS).filter((one) => permissions.includes(one))
  .map((one) => (one === 'network' ? tr`reach ${hosts.join(', ')}` : SHORT[one])).join(', ') || tr`nothing but run`;
