import { api } from '../api.js';
import { h } from '../dom.js';
import { emitter } from '../emitter.js';
import { toast } from '../ui.js';
import { runPlugin } from './plugin-host.js';
import { tr } from '../../../shared/i18n.js';

/* The plugins of a galaxy: which of them run, and what they add to its pages. See docs/PLUGINS.md. */

const OFF = 'helios.noplugins';
const PATIENCE = 4000;
const MOST_ASKED = 50;

export function galaxyPlugins(space) {
  let list = [];
  let hosts = []; // of the plugins that run, or went wrong
  let isClosed = false;
  const { on, emit } = emitter();
  const isOff = () => localStorage.getItem(OFF) === 'yes';
  const running = () => hosts.filter(({ state }) => state === 'running');
  const changed = () => { if (!isClosed) emit('change'); };
  const keyOf = (plugin) => JSON.stringify([plugin.id, plugin.hash, plugin.addedAt, plugin.permissions, plugin.hosts]);

  /* The stars, for plugins that may read them. They hear a moment later what changed, not at every letter. */

  let known = null; // star → its row
  const shown = ({ id, title, createdAt, updatedAt, tags, properties }) => ({ id, title: space.star(id)?.title ?? title, path: space.star(id)?.path ?? [], createdAt, updatedAt, tags, properties });
  async function rows() {
    known ??= new Map((await api.get(`${space.path}/properties`)).stars.map((row) => [row.id, shown(row)]));
    return [...known.values()];
  }
  const rowOf = (id) => known?.get(id) ?? { id, title: space.star(id).title, path: space.star(id).path, tags: [], properties: {} };
  let timer = null;
  let isAll = false;
  const touched = new Set();
  function later(star) {
    if (!known || !running().some((host) => host.has('read'))) {
      known = null;
      return;
    }
    if (star) touched.add(star);
    else isAll = true;
    timer ??= setTimeout(async () => {
      timer = null;
      const asked = isAll || touched.size > MOST_ASKED ? null : [...touched];
      isAll = false;
      touched.clear();
      try {
        const { stars } = await api.get(`${space.path}/properties${asked ? `?stars=${asked.join(',')}` : ''}`);
        const fresh = stars.map(shown).filter((row) => JSON.stringify(row) !== JSON.stringify(known.get(row.id)));
        const there = new Set(stars.map(({ id }) => id));
        const gone = (asked ?? [...known.keys()]).filter((id) => !there.has(id));
        for (const row of fresh) known.set(row.id, row);
        for (const id of gone) known.delete(id);
        if (fresh.length || gone.length) for (const host of running()) if (host.has('read')) host.tell('stars', { list: fresh, gone });
      } catch { /* The next change asks again. */ }
    }, PATIENCE);
  }
  space.live.on('text', ({ star }) => later(star));
  space.on('tree', () => later(null));

  /* Which of them run */

  function sync() {
    const wanted = isClosed || isOff() ? [] : list.filter(({ isOn }) => isOn);
    const keys = new Set(wanted.map(keyOf));
    for (const host of hosts) if (!keys.has(keyOf(host.plugin))) host.stop();
    const before = new Map(hosts.map((host) => [keyOf(host.plugin), host]));
    hosts = wanted.map((plugin) => before.get(keyOf(plugin)) ?? runPlugin(plugin, space, { rows, rowOf, changed }));
    changed();
  }
  async function load() {
    list = (await api.get(`${space.path}/plugins`)).plugins;
    sync();
    return list;
  }
  space.live.on('plugins', () => load().catch(() => {}));
  // After a time without a connection, what could not start tries again, and what was turned off meanwhile stops.
  let wasOffline = false;
  space.live.on('state', () => {
    if (!space.live.isOnline) wasOffline = true;
    else if (wasOffline) {
      wasOffline = false;
      hosts = hosts.filter(({ state }) => state !== 'failed');
      load().catch(() => {});
    }
  });
  let here = null;
  space.on('page', () => {
    const id = space.currentStar()?.id ?? null;
    if (id === here) return;
    here = id;
    for (const host of running()) if (host.has('read')) host.tell('active', id);
  });
  // Without an answer the galaxy has no plugins.
  load().catch(() => {});

  const turns = new WeakMap(); // page → { mine, roots }
  space.plugins = {
    onChange: (call) => on('change', call),
    load,
    list: () => list,
    /** After an owner installed one, or turned one on or off. */
    take(found) {
      list = found;
      sync();
    },
    isOff,
    setOff(value) {
      localStorage.setItem(OFF, value ? 'yes' : 'no');
      sync();
    },
    hostOf: (plugin) => hosts.find((host) => host.plugin.id === plugin.id) ?? null,
    close() {
      isClosed = true;
      clearTimeout(timer);
      sync();
    },

    /** For "Warp to…". A command that changes the text is only there while you write. */
    commands: () => running().flatMap((host) => [...host.added.command].filter(([, { needsEditor }]) => !needsEditor || (space.mayEdit && space.editing && host.has('read') && host.has('write')))
      .map(([name, { label }]) => ({
        label, name: 'plugin', detail: host.plugin.name,
        run: () => host.call('command', name, host.snapshot()).catch((error) => toast(`${host.plugin.name}: ${error.message}`)),
      }))),

    /** The element for a block of code that a plugin draws, or null. It stays while its source does. */
    drawBlock(language, source, star, memory) {
      const host = running().find(({ added }) => added.block.has(language));
      if (!host) return null;
      const block = memory.keep(`plugin ${keyOf(host.plugin)} ${language} ${source}`, () => {
        const box = h('div', { class: 'plugin-box plugin-block', role: 'group', 'aria-label': tr`${language}, drawn by ${host.plugin.name}` });
        box.start = () => {
          box.replaceChildren(h('pre', {}, h('code', {}, source)));
          host.drawBlock(box, language, source, star).catch((error) => box.replaceChildren(h('div', { class: 'drawn-problem', role: 'note' },
            h('p', {}, h('strong', {}, tr`${host.plugin.name} could not show this. `), error.message), h('pre', {}, h('code', {}, source)))));
        };
        box.start();
        return box;
      });
      // It was off the page for a while, so the plugin let go of it.
      if (block.isClosed) block.start();
      return block;
    },

    /** Lets plugins go over a page that was just drawn. */
    async changePage(page, star) {
      const before = turns.get(page);
      for (const [host, root] of before?.roots ?? []) host.forget(root);
      const mine = { roots: [] };
      turns.set(page, mine);
      for (const host of running()) {
        if (!host.added.post.size) continue;
        try {
          const root = await host.changePage(page, star, () => turns.get(page) === mine);
          if (root) mine.roots.push([host, root]);
        } catch (error) {
          host.problem = error.message;
        }
        if (turns.get(page) !== mine) return;
      }
    },
    changesPages: () => running().some(({ added }) => added.post.size),

    /** The panels next to a star, each with the element that its plugin draws in. */
    panels: () => running().flatMap((host) => [...host.added.panel].map(([name, { label }]) => ({ host, name, label }))),
    /** Layers for the Star Map: load() gives star → { color, label }. */
    layers: () => running().flatMap((host) => [...host.added.layer].map(([name, { label }]) => ({
      key: `${host.plugin.key} ${name}`,
      label,
      detail: host.plugin.name,
      async load() {
        const found = await host.call('layer', name);
        const marks = new Map();
        for (const one of Array.isArray(found) ? found.slice(0, 20_000) : []) {
          if (!space.star(one?.star)) continue;
          marks.set(one.star, { color: /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(one.color) ? one.color : '#8fc7d9', label: String(one.label ?? '').slice(0, 80) });
        }
        return marks;
      },
    }))),

    /** Suggestions while somebody types, for the editor: [{ label, apply }] from a place in the text. */
    async suggest() {
      for (const host of running()) {
        if (!host.added.suggest.size) continue;
        const snapshot = host.snapshot();
        const found = snapshot && await host.call('suggest', snapshot).catch(() => null);
        if (!found || !Number.isSafeInteger(found.from) || found.from < 0 || found.from > snapshot.to || !Array.isArray(found.options)) continue;
        return {
          from: found.from,
          options: found.options.slice(0, 50).map((label, i) => ({
            label: String(label).slice(0, 200) || ' ',
            detail: host.plugin.name,
            apply: () => host.call('pick', i, host.snapshot()).catch((error) => toast(`${host.plugin.name}: ${error.message}`)),
          })),
        };
      }
      return null;
    },
  };
}

/** The panels of plugins next to a star. */
export function pluginPanels(space, star) {
  const dom = h('div', { class: 'plugin-panels' });
  let shown = new Map(); // panel → its section
  function draw() {
    const next = new Map();
    for (const { host, name, label } of space.plugins.panels()) {
      const key = `${host.plugin.id} ${host.plugin.addedAt} ${name}`;
      const there = shown.get(key);
      if (there) {
        next.set(key, there);
        continue;
      }
      const box = h('div', { class: 'plugin-box' });
      const start = () => host.drawPanel(box, name, star()).catch((error) => box.replaceChildren(h('p', {}, error.message)));
      next.set(key, { node: h('section', {}, h('h2', { title: tr`From the plugin ${host.plugin.name}` }, label), box), box, start });
      start();
    }
    for (const [key, { node }] of shown) if (!next.has(key)) node.remove();
    for (const { node } of next.values()) if (!node.isConnected || node.parentNode !== dom) dom.append(node);
    shown = next;
  }
  const off = space.plugins.onChange(draw);
  // A panel that was closed for a while is drawn again when it comes back.
  const back = () => { for (const { box, start } of shown.values()) if (box.isClosed) start(); };
  draw();
  return { dom, back, stop: off };
}
