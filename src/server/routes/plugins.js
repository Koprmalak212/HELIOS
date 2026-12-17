import express, { Router } from 'express';
import { MAX_CODE, MAX_SETTINGS, PERMISSIONS, readHosts, readManifest } from '../../shared/plugins.js';
import { packageHash, requestFor } from '../plugins.js';
import { check, HttpError, id, oneOf } from '../validate.js';

export const MAX_PLUGINS = 20;
const GONE = 'This plugin was removed already.';
const OWNERS = 'Only an owner can do that.';
/** Requests to other sites that one person's plugin can make in a minute. */
const MOST_REQUESTS = 60;
/** What is shown of a plugin. Never its code or its settings. */
const COLUMNS = `p.id, p.key, p.name, p.version, p.author, p.about, p.permissions, p.hosts, p.hash, p.is_on AS isOn, p.added_at AS addedAt, u.display_name AS addedBy
  FROM plugins p LEFT JOIN users u ON u.id = p.added_by`;

/**
 * Plugins of a galaxy, and of a cluster, where they count in all its galaxies. Owners install them, with the permissions
 * they allow. The version is fixed: a newer one is only there when an owner installs it. Not for scripts with a token.
 * `where` is the column the plugins hang on, and placeOf(req) gives { placeId, isOwner }.
 */
function pluginRouter({ db, now }, { where, placeOf, changed, also = () => [] }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare(`SELECT ${COLUMNS} WHERE p.${where} = ? ORDER BY p.name COLLATE NOCASE`);
  const find = db.prepare(`SELECT id, manifest, code, hash, settings, is_on AS isOn FROM plugins WHERE id = ? AND ${where} = ?`);
  const count = db.prepare(`SELECT count(*) FROM plugins WHERE ${where} = ?`).pluck();
  const known = db.prepare(`SELECT id FROM plugins WHERE ${where} = ? AND key = ?`).pluck();
  const add = db.prepare(`INSERT INTO plugins (${where}, key, name, version, author, about, permissions, hosts, manifest, code, hash, added_by, added_at)
    VALUES (@placeId, @key, @name, @version, @author, @about, @permissions, @hosts, @manifest, @code, @hash, @userId, @at)`);
  const update = db.prepare(`UPDATE plugins SET name = @name, version = @version, author = @author, about = @about, permissions = @permissions, hosts = @hosts,
    manifest = @manifest, code = @code, hash = @hash, added_by = @userId, added_at = @at, is_on = 1 WHERE id = @id`);
  const turn = db.prepare('UPDATE plugins SET is_on = ? WHERE id = ?');
  const keep = db.prepare('UPDATE plugins SET settings = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM plugins WHERE id = ?');

  const shown = (rows, from) => rows.map((row) => ({ ...row, permissions: JSON.parse(row.permissions), hosts: JSON.parse(row.hosts), isOn: Boolean(row.isOn), from }));
  const answer = (req, res, status = 200) => {
    const { placeId } = placeOf(req);
    const own = shown(list.all(placeId), where === 'galaxy_id' ? 'galaxy' : 'cluster');
    // A plugin that the galaxy has itself counts, not the one of its cluster.
    const others = shown(also(req), 'cluster').filter(({ key }) => !own.some((one) => one.key === key));
    res.status(status).json({ plugins: [...own, ...others] });
  };
  const pluginOf = (req) => {
    const { plugin } = check(req.params, { plugin: id });
    const found = find.get(plugin, placeOf(req).placeId);
    if (!found) throw new HttpError(404, GONE);
    return found;
  };
  const owners = (req, res, next) => {
    if (!placeOf(req).isOwner) throw new HttpError(403, OWNERS);
    next();
  };
  const body = express.text({ type: 'application/vnd.helios.plugin', limit: MAX_CODE * 2 });

  router.use('/plugins', (req, res, next) => {
    if (req.token) throw new HttpError(403, 'Plugins are not for scripts with a token.');
    next();
  });
  router.get('/plugins', (req, res) => answer(req, res));

  router.post('/plugins', owners, body, (req, res) => {
    let sent = null;
    try {
      sent = JSON.parse(req.body);
    } catch { /* Said below. */ }
    if (typeof sent?.manifest !== 'string' || typeof sent.code !== 'string' || !Array.isArray(sent.permissions)) throw new HttpError(400, 'A plugin is a manifest.json and a main.js.');
    if (!sent.code.trim() || sent.code.length > MAX_CODE || sent.manifest.length > 20_000) throw new HttpError(400, `The main.js is empty or too large: at most ${MAX_CODE / 1_000_000} MB.`);
    let manifest;
    let hosts;
    try {
      manifest = readManifest(sent.manifest);
      // A manifest that says what it needs also says where it goes. For one made for Obsidian, the owner does.
      hosts = manifest.isNamed ? manifest.hosts : readHosts(sent.hosts);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    const { placeId } = placeOf(req);
    const { isNamed, permissions: asked, hosts: named, ...about } = manifest;
    const permissions = Object.keys(PERMISSIONS).filter((one) => sent.permissions.includes(one) && (!isNamed || asked.includes(one)));
    if (permissions.includes('network') && !hosts.length) throw new HttpError(400, 'Name the sites that it may reach, or do not allow it to.', { hosts: 'Name at least one site, like api.example.com.' });
    const row = { ...about, permissions: JSON.stringify(permissions), hosts: JSON.stringify(permissions.includes('network') ? hosts : []), manifest: sent.manifest, code: sent.code, hash: packageHash(sent), userId: req.user.id, at: now().toISOString() };
    const old = known.get(placeId, about.key);
    if (!old && count.get(placeId) >= MAX_PLUGINS) throw new HttpError(400, `At most ${MAX_PLUGINS} plugins. Remove one first.`);
    if (old) {
      const { key, ...change } = row;
      update.run({ ...change, id: old });
    } else add.run({ ...row, placeId });
    changed(placeId);
    answer(req, res, old ? 200 : 201);
  });

  router.put('/plugins/:plugin', owners, (req, res) => {
    const { id: pluginId } = pluginOf(req);
    turn.run(check(req.body, { isOn: oneOf([true, false], 'Choose whether it is on.') }).isOn ? 1 : 0, pluginId);
    changed(placeOf(req).placeId);
    answer(req, res);
  });
  router.delete('/plugins/:plugin', owners, (req, res) => {
    remove.run(pluginOf(req).id);
    changed(placeOf(req).placeId);
    answer(req, res);
  });
  router.put('/plugins/:plugin/settings', owners, (req, res) => {
    const { id: pluginId } = pluginOf(req);
    const settings = JSON.stringify(req.body?.settings ?? null);
    if (settings.length > MAX_SETTINGS) throw new HttpError(400, 'These settings are too large.');
    keep.run(settings, pluginId);
    res.status(204).end();
  });
  return { router, pluginOf };
}

export function pluginRoutes(context) {
  const { db, live, now, pluginRequest: send = requestFor } = context;
  const clusterOf = db.prepare('SELECT cluster_id FROM galaxies WHERE id = ?').pluck();
  const ofCluster = db.prepare(`SELECT ${COLUMNS} WHERE p.cluster_id = ? ORDER BY p.name COLLATE NOCASE`);
  const reachable = db.prepare(`SELECT p.id, p.manifest, p.code, p.hash, p.settings, p.permissions, p.hosts, p.is_on AS isOn FROM plugins p
    WHERE p.id = @id AND (p.galaxy_id = @galaxyId OR p.cluster_id = (SELECT cluster_id FROM galaxies WHERE id = @galaxyId))`);
  const { router } = pluginRouter(context, {
    where: 'galaxy_id',
    placeOf: (req) => ({ placeId: req.galaxy.id, isOwner: req.galaxy.role === 'owner' }),
    changed: (galaxyId) => live.tell(galaxyId, { type: 'plugins' }),
    also: (req) => ofCluster.all(clusterOf.get(req.galaxy.id)),
  });
  const running = (req) => {
    const found = reachable.get({ id: check(req.params, { plugin: id }).plugin, galaxyId: req.galaxy.id });
    if (!found) throw new HttpError(404, GONE);
    if (!found.isOn) throw new HttpError(404, 'This plugin is off.');
    return found;
  };
  /** The code, after looking whether it is still what was installed. As JSON, so no page can run it as a script. */
  router.get('/plugins/:plugin/code', (req, res) => {
    const found = running(req);
    if (packageHash(found) !== found.hash) throw new HttpError(409, 'This plugin is not what was installed any more, so it does not run. Install it again.');
    res.json({ code: found.code, settings: JSON.parse(found.settings) });
  });

  const counts = new Map(); // person and plugin → requests in this minute
  let minute = 0;
  router.post('/plugins/:plugin/request', async (req, res) => {
    const found = running(req);
    if (!JSON.parse(found.permissions).includes('network')) throw new HttpError(403, 'This plugin may not reach other sites.');
    const at = Math.floor(now().getTime() / 60_000);
    if (at !== minute) {
      minute = at;
      counts.clear();
    }
    const key = `${req.user.id} ${found.id}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (counts.get(key) > MOST_REQUESTS) throw new HttpError(429, 'This plugin asks too much of other sites. Try again in a minute.');
    res.json(await send(req.body ?? {}, JSON.parse(found.hosts)));
  });
  return router;
}

export function clusterPluginRoutes(context) {
  const { db, live } = context;
  const galaxies = db.prepare('SELECT id FROM galaxies WHERE cluster_id = ?').pluck();
  return pluginRouter(context, {
    where: 'cluster_id',
    placeOf: (req) => ({ placeId: req.cluster.id, isOwner: req.cluster.rank === 'owner' }),
    changed: (clusterId) => galaxies.all(clusterId).forEach((galaxyId) => live.tell(galaxyId, { type: 'plugins' })),
  }).router;
}
