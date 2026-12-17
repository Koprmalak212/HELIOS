import crypto from 'node:crypto';
import { nameKey } from '../shared/syntax.js';

/**
 * Writes what a backup holds besides stars into a galaxy that has none of it: daily settings, templates, constellations,
 * looks and plugins. `text(hash)` gives the texts. Returns write(galaxyId, userId, parts, text).
 */
export function galaxyParts({ db, now }) {
  const addDaily = db.prepare('INSERT INTO daily_settings (galaxy_id, template, carry_over, updated_by, updated_at) VALUES (@galaxyId, @template, @carryOver, @userId, @at)');
  const addPeriod = db.prepare('INSERT INTO period_templates (galaxy_id, period, template, updated_by, updated_at) VALUES (@galaxyId, @period, @template, @userId, @at)');
  const addTemplate = db.prepare('INSERT INTO templates (galaxy_id, name, name_key, body, updated_by, updated_at) VALUES (@galaxyId, @name, @key, @body, @userId, @at)');
  const addConstellation = db.prepare(`INSERT INTO constellations (galaxy_id, name, name_key, stars, created_by, updated_at)
    VALUES (@galaxyId, @name, @key, @stars, @userId, @at)`);
  const addStyle = db.prepare('INSERT INTO styles (galaxy_id, kind, name, css, hash, is_on, added_by, added_at) VALUES (@galaxyId, @kind, @name, @css, @hash, @isOn, @userId, @at)');
  // Turned off, and without settings: whoever puts a backup back has not looked at what a plugin may do.
  const addPlugin = db.prepare(`INSERT INTO plugins (galaxy_id, key, name, version, author, about, permissions, hosts, manifest, code, hash, is_on, added_by, added_at)
    VALUES (@galaxyId, @key, @name, @version, @author, @about, @permissions, @hosts, @manifest, @code, @hash, 0, @userId, @at)`);

  return (galaxyId, userId, { daily = null, periods = [], templates = [], constellations = [], styles = [], plugins = [] }, text) => {
    const stamp = { galaxyId, userId, at: now().toISOString() };
    if (daily) addDaily.run({ ...stamp, template: text(daily.template), carryOver: Number(daily.carryOver) });
    for (const { period, template } of periods) addPeriod.run({ ...stamp, period, template: text(template) });
    for (const { name, text: body } of templates) addTemplate.run({ ...stamp, name, key: nameKey(name), body: text(body) });
    for (const { name, stars } of constellations) addConstellation.run({ ...stamp, name, key: nameKey(name), stars: JSON.stringify(stars) });
    for (const { kind, name, css: hash, isOn } of styles) {
      const css = text(hash);
      addStyle.run({ ...stamp, kind, name, css, hash: crypto.createHash('sha256').update(css).digest('hex'), isOn: Number(isOn) });
    }
    for (const { permissions, hosts, code, ...plugin } of plugins) {
      addPlugin.run({ ...stamp, ...plugin, permissions: JSON.stringify(permissions), hosts: JSON.stringify(hosts), code: text(code) });
    }
  };
}
