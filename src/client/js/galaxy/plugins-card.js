import { MAX_CODE, PERMISSIONS, readManifest } from '../../../shared/plugins.js';
import { api } from '../api.js';
import { h } from '../dom.js';
import { moment } from '../format.js';
import { confirmButton, field, form, toast } from '../ui.js';
import { allowedWords } from './plugin-host.js';
import { tr } from '../../../shared/i18n.js';

/** Hints in the code of a plugin that does not say what it needs. Only a hint: it is checked on every call anyway. */
const SIGNS = {
  write: /\b(?:vault\s*\.\s*(?:modify|create|process|append|delete|trash|rename)|processFrontMatter|editorCallback|editorCheckCallback|replaceSelection|replaceRange|EditorSuggest)\b/,
  network: /\brequestUrl\b/,
};
const NAMES = { read: tr`Read stars`, write: tr`Change stars`, network: tr`Reach other sites`, ui: tr`Add to the page` };

/**
 * The plugins of a galaxy or of a cluster, on its settings page: for owners to install, turn off and remove them, and
 * for everybody to see which there are. `plugins` is what runs them, when this is about a galaxy.
 */
export function pluginsCard({ path, isOwner, plugins = null, cluster = null }) {
  const where = plugins ? tr`this galaxy` : tr`the galaxies of this cluster`;
  const heading = h('h2', { id: 'plugins-title', tabindex: -1 }, tr`Plugins`);
  const list = h('ul', { class: 'sessions' });
  const adding = h('div', { class: 'styles-add' });
  const card = h('section', { class: 'card', 'aria-labelledby': 'plugins-title', hidden: !isOwner },
    heading,
    h('p', {}, tr`Small programs that add commands, blocks, panels and more to ${where}. Small ones made for Obsidian can work too. Each runs shut off from the page, and does only what an owner allowed.`),
    list,
    plugins && h('label', { class: 'check styles-plain' },
      h('input', { type: 'checkbox', checked: !plugins.isOff(), onchange: (event) => plugins.setOff(!event.target.checked) }), tr`Run the plugins of galaxies on this device`),
    adding);
  let found = [];

  /* Installing one */

  const input = h('input', { type: 'file', accept: '.json,.js,.css', multiple: true, hidden: true, onchange: () => {
    const files = [...input.files];
    input.value = '';
    if (files.length) askAbout(files).catch((error) => toast(error.message));
  } });
  const addButton = h('button', { type: 'button', class: 'button', onclick: () => input.click() }, tr`Install a plugin…`);
  const showButton = () => adding.replaceChildren(addButton, h('p', { class: 'hint' }, tr`Choose its manifest.json and main.js together.`), input);

  async function askAbout(files) {
    const manifestFile = files.find(({ name }) => /\.json$/i.test(name));
    const codeFile = files.find(({ name }) => /\.js$/i.test(name));
    if (!manifestFile || !codeFile) throw new Error(tr`Choose both files of the plugin: manifest.json and main.js.`);
    if (codeFile.size > MAX_CODE) throw new Error(tr`This plugin is too large: at most ${MAX_CODE / 1_000_000} MB.`);
    const [manifest, code] = await Promise.all([manifestFile.text(), codeFile.text()]);
    const about = readManifest(manifest);
    const old = found.find(({ key, from }) => key === about.key && from === (plugins ? 'galaxy' : 'cluster'));
    const offered = about.isNamed ? about.permissions : Object.keys(PERMISSIONS);
    const guessed = (one) => !about.isNamed && SIGNS[one]?.test(code);
    const hosts = h('input', { name: 'hosts', autocomplete: 'off', placeholder: 'api.example.com' });
    const hostsField = field(tr`Sites it may reach`, hosts, { hint: tr`Their names, with a space between them.` });
    const boxes = new Map(offered.map((one) => [one, h('input', {
      type: 'checkbox', name: one, checked: old ? old.permissions.includes(one) || (about.isNamed && about.permissions.includes(one)) : about.permissions.includes(one), onchange: () => drawHosts(),
    })]));
    const drawHosts = () => { hostsField.hidden = about.isNamed || !boxes.get('network')?.checked; };
    if (old?.hosts.length) hosts.value = old.hosts.join(' ');
    drawHosts();
    const title = h('h3', { tabindex: -1 }, `${about.name} ${about.version}`);
    adding.replaceChildren(form({
      action: old ? tr`Replace version ${old.version}` : tr`Install`,
      busy: tr`Installing…`,
      extra: h('button', { type: 'button', class: 'button text', onclick: () => { showButton(); addButton.focus(); } }, tr`Cancel`),
      submit: async () => {
        const permissions = offered.filter((one) => boxes.get(one).checked);
        const sent = JSON.stringify({ manifest, code, permissions, hosts: hosts.value });
        take((await api.post(`${path}/plugins`, sent, 'application/vnd.helios.plugin')).plugins);
        showButton();
        heading.focus();
        toast(tr`${about.name} ${about.version} is on for everybody in ${where}.${files.some(({ name }) => /\.css$/i.test(name)) ? tr` Its CSS is not used: add that under “Themes and snippets”.` : ''}`);
      },
    },
    title,
    (about.about || about.author) && h('p', {}, [about.about, about.author && tr`By ${about.author}.`].filter(Boolean).join(' ')),
    h('fieldset', { class: 'choice' }, h('legend', {}, tr`What it may do`),
      !offered.length && h('p', { class: 'quiet' }, tr`It asks for nothing.`),
      offered.map((one) => h('label', { class: 'check plugin-permission' }, boxes.get(one), h('span', {}, `${NAMES[one]}. `, h('span', { class: 'quiet' },
        `${PERMISSIONS[one]}.${one === 'network' && about.isNamed ? tr` It names ${about.hosts.join(', ') || tr`no sites`}.` : ''}${guessed(one) ? tr` Its code looks as if it needs this.` : ''}`))))),
    hostsField,
    h('p', { class: 'quiet' }, tr`${about.isNamed ? '' : tr`This plugin was made for Obsidian and does not say what it needs, so that is up to you. `}Install only what you trust. HELIOS keeps this version until an owner installs another one.`)));
    title.focus();
  }

  /* The ones there are */

  const opened = new Map(); // plugin → its settings, while they are open
  function settingsOf(plugin, host) {
    const box = h('div', { class: 'plugin-box plugin-settings' });
    const draw = () => host.drawSettings(box).catch((error) => box.replaceChildren(h('p', {}, error.message)));
    draw();
    return { box, host };
  }
  async function change(event, plugin, work, done) {
    event.currentTarget.disabled = true;
    try {
      take((await work()).plugins);
      toast(done);
      heading.focus();
    } catch (error) {
      toast(error.message);
      draw();
    }
  }
  function row(plugin) {
    const host = plugins?.hostOf(plugin);
    const isHere = plugin.from === (plugins ? 'galaxy' : 'cluster');
    const mayChange = isOwner && isHere;
    const hasSettings = isOwner && host?.state === 'running' && host.added.settings.size > 0;
    if (!hasSettings || opened.get(plugin.id)?.host !== host) opened.delete(plugin.id);
    const settings = opened.get(plugin.id);
    return h('li', { class: 'plugin-row' },
      h('span', { class: 'session-text' },
        h('strong', {}, `${plugin.name} ${plugin.version}`),
        plugin.about && h('span', {}, plugin.about),
        h('span', { class: 'quiet' }, tr`${plugin.isOn ? tr`On` : tr`Off`}. May ${allowedWords(plugin)}.`),
        h('span', { class: 'quiet' }, `${isHere ? tr`Installed` : tr`From the cluster ${cluster?.name ?? ''}, installed`} ${moment(plugin.addedAt)}${plugin.addedBy ? tr` by ${plugin.addedBy}` : ''}. `,
          h('span', { title: tr`SHA-256 ${plugin.hash}` }, tr`Package ${plugin.hash.slice(0, 12)}.`)),
        host?.problem && h('span', { class: 'plugin-problem', role: 'status' }, host.state === 'failed' ? tr`It does not run. ${host.problem}` : tr`Last problem: ${host.problem}`)),
      (mayChange || hasSettings) && h('span', { class: 'webhook-actions' },
        hasSettings && h('button', { type: 'button', class: 'button text', 'aria-expanded': String(Boolean(settings)), 'aria-label': tr`Settings of ${plugin.name}`, onclick: () => {
          if (settings) opened.delete(plugin.id);
          else opened.set(plugin.id, settingsOf(plugin, host));
          draw();
          list.querySelector(`[aria-label="${CSS.escape(tr`Settings of ${plugin.name}`)}"]`)?.focus();
        } }, tr`Settings`),
        mayChange && h('button', { type: 'button', class: 'button text', 'aria-label': `${plugin.isOn ? tr`Turn off` : tr`Turn on`} ${plugin.name}`, onclick: (event) => change(event, plugin,
          () => api.put(`${path}/plugins/${plugin.id}`, { isOn: !plugin.isOn }), plugin.isOn ? tr`${plugin.name} is off.` : tr`${plugin.name} is on for everybody in ${where}.`) }, plugin.isOn ? tr`Turn off` : tr`Turn on`),
        mayChange && confirmButton(tr`Remove`, tr`Remove ${plugin.name}? Its settings go too.`, async () => {
          take((await api.del(`${path}/plugins/${plugin.id}`)).plugins);
          toast(tr`${plugin.name} is removed.`);
          heading.focus();
        })),
      settings?.box);
  }
  function draw() {
    card.hidden = !isOwner && !found.length;
    list.replaceChildren(...(found.length ? found.map(row) : [h('li', { class: 'quiet' }, tr`None yet.`)]));
  }
  function take(next) {
    found = next;
    plugins?.take(next);
    draw();
  }

  if (isOwner) showButton();
  (plugins ? plugins.load() : api.get(`${path}/plugins`).then((answer) => answer.plugins)).then((next) => { found = next; draw(); }, (error) => toast(error.message));
  const off = plugins?.onChange(() => {
    found = plugins.list();
    draw();
  });
  return { card, stop: () => off?.() };
}
