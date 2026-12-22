import { tr } from './i18n.js';
// What a plugin is: a manifest.json and a main.js, as in Obsidian. Read by the page before somebody installs it, and by
// the server when they do.

export const MAX_CODE = 2_000_000;
export const MAX_SETTINGS = 100_000;

/** What a plugin can be allowed, in the words that an owner reads before installing it. */
export const PERMISSIONS = {
  read: tr`Titles, text, tags, links and properties of every star in the galaxy`,
  write: tr`Light, change, rename and delete them, as whoever is using the plugin`,
  network: tr`Only the sites named here. What it reads can then leave this server`,
  ui: tr`Commands, blocks in notes, panels, settings, messages and layers on the Star Map`,
};

const KEY = /^[a-z0-9][a-z0-9-]{0,59}$/i;
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
/** The sites a plugin names: only host names, so "https://api.example.com/v1" counts as api.example.com. At most ten. */
export function readHosts(list) {
  const hosts = (Array.isArray(list) ? list : String(list ?? '').split(/[\s,]+/)).filter((one) => typeof one === 'string' && one.trim())
    .map((one) => one.trim().toLowerCase().replace(/^https:\/\//, '').replace(/[/?#].*$/, ''));
  const wrong = hosts.find((host) => !HOST.test(host));
  if (wrong !== undefined) throw new Error(tr`“${wrong.slice(0, 60)}” is not the name of a site, like api.example.com.`);
  if (hosts.length > 10) throw new Error(tr`A plugin can reach at most ten sites.`);
  return [...new Set(hosts)];
}
const words = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Reads a manifest. Gives { key, name, version, author, about, permissions, hosts, isNamed }, or throws an error that says what is wrong. */
export function readManifest(source) {
  let found = source;
  if (typeof source === 'string') {
    try {
      found = JSON.parse(source.replace(/^\uFEFF/, ''));
    } catch {
      throw new Error(tr`The manifest.json is not valid JSON.`);
    }
  }
  if (found === null || typeof found !== 'object' || Array.isArray(found)) throw new Error(tr`The manifest.json does not describe a plugin.`);
  if (typeof found.id !== 'string' || !KEY.test(found.id)) throw new Error(tr`The manifest.json needs an “id” of letters, numbers and hyphens.`);
  const name = words(found.name, 80);
  const version = words(found.version, 40);
  if (!name || !version) throw new Error(tr`The manifest.json needs a “name” and a “version”.`);
  // A plugin made for Obsidian names no permissions. Its owner chooses, starting from the least that does something.
  const isNamed = Array.isArray(found.permissions);
  return {
    key: found.id.toLowerCase(), name, version, author: words(found.author, 80), about: words(found.description, 300),
    permissions: isNamed ? Object.keys(PERMISSIONS).filter((one) => found.permissions.includes(one)) : ['read', 'ui'], isNamed,
    hosts: readHosts(Array.isArray(found.hosts) ? found.hosts : []),
  };
}
