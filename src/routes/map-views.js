import { Router } from 'express';
import { nameKey } from '../../shared/syntax.js';
import { needs } from '../access.js';
import { check, HttpError, id, number, oneOf, optional, text } from '../validate.js';

export const MAX_VIEWS = 30;
export const MAX_CONSTELLATIONS = 50;
export const MAX_CONSTELLATION_STARS = 30;
const MAX_VIEW_NAME = 60;
const FAR = 1e7;

const viewName = text({ max: MAX_VIEW_NAME, required: 'Give it a name.' });
const flag = (value) => (typeof value === 'boolean' ? value : (() => { throw new HttpError(400, 'This view could not be read.'); })());
const STATE_KEYS = ['mode', 'center', 'depth', 'tag', 'sector', 'isLinked', 'colorBy', 'x', 'y', 'zoom'];

/** What a saved view holds, and nothing else. */
function viewState(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !STATE_KEYS.includes(key))) {
    throw new HttpError(400, 'This view could not be read.');
  }
  const wrong = 'This view could not be read.';
  return check(value, {
    mode: oneOf(['galaxy', 'orbit'], wrong),
    center: optional(id),
    depth: number({ min: 1, max: 3, integer: true, message: wrong }),
    tag: optional(text({ max: 200 })),
    sector: optional(id),
    isLinked: flag,
    colorBy: oneOf(['sector', 'tag'], wrong),
    x: number({ min: -FAR, max: FAR, message: wrong }),
    y: number({ min: -FAR, max: FAR, message: wrong }),
    zoom: number({ min: 0.001, max: 1000, message: wrong }),
  });
}

/** Saved views of the Star Map: everybody their own, viewers too. */
export function mapViewRoutes({ db, now }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare('SELECT id, name, state, saved_at AS savedAt FROM map_views WHERE user_id = ? AND galaxy_id = ? ORDER BY name COLLATE NOCASE, id');
  const byName = db.prepare('SELECT id FROM map_views WHERE user_id = ? AND galaxy_id = ? AND name_key = ?').pluck();
  const count = db.prepare('SELECT count(*) FROM map_views WHERE user_id = ? AND galaxy_id = ?').pluck();
  const add = db.prepare(`INSERT INTO map_views (user_id, galaxy_id, name, name_key, state, saved_at)
    VALUES (@user, @galaxy, @name, @key, @state, @at)`);
  const replace = db.prepare('UPDATE map_views SET name = @name, state = @state, saved_at = @at WHERE id = @id');
  const remove = db.prepare('DELETE FROM map_views WHERE id = ? AND user_id = ? AND galaxy_id = ?');
  const shape = (row) => ({ ...row, state: JSON.parse(row.state) });

  router.get('/map-views', (req, res) => res.json({ views: list.all(req.user.id, req.galaxy.id).map(shape) }));

  router.post('/map-views', (req, res) => {
    const { name } = check(req.body, { name: viewName });
    const state = viewState(req.body?.state);
    const row = { user: req.user.id, galaxy: req.galaxy.id, name, key: nameKey(name), state: JSON.stringify(state), at: now().toISOString() };
    // Saving under a name that is there already replaces that view.
    const found = byName.get(req.user.id, req.galaxy.id, row.key);
    if (found) replace.run({ ...row, id: found });
    else if (count.get(req.user.id, req.galaxy.id) >= MAX_VIEWS) throw new HttpError(400, `You can keep at most ${MAX_VIEWS} views of a map. Delete one first.`);
    const viewId = found ?? Number(add.run(row).lastInsertRowid);
    res.status(found ? 200 : 201).json({ view: shape(list.all(req.user.id, req.galaxy.id).find((view) => view.id === viewId)) });
  });

  router.delete('/map-views/:view', (req, res) => {
    const { view } = check(req.params, { view: id });
    if (!remove.run(view, req.user.id, req.galaxy.id).changes) throw new HttpError(404, 'This view is not there any more.');
    res.status(204).end();
  });

  return router;
}

/** Named constellations: editors and owners make them, the whole crew sees them. */
export function constellationRoutes({ db, live, now }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare('SELECT id, name, stars FROM constellations WHERE galaxy_id = ? ORDER BY name COLLATE NOCASE, id');
  const starsHere = db.prepare('SELECT id FROM stars WHERE galaxy_id = ?').pluck();
  const countIn = db.prepare("SELECT count(*) FROM stars WHERE galaxy_id = ? AND id IN (SELECT value FROM json_each(?))").pluck();
  const taken = db.prepare('SELECT id FROM constellations WHERE galaxy_id = ? AND name_key = ? AND id <> ?').pluck();
  const count = db.prepare('SELECT count(*) FROM constellations WHERE galaxy_id = ?').pluck();
  const add = db.prepare(`INSERT INTO constellations (galaxy_id, name, name_key, stars, created_by, updated_at)
    VALUES (@galaxy, @name, @key, @stars, @by, @at)`);
  const change = db.prepare('UPDATE constellations SET name = @name, name_key = @key, stars = @stars, updated_at = @at WHERE id = @id AND galaxy_id = @galaxy');
  const remove = db.prepare('DELETE FROM constellations WHERE id = ? AND galaxy_id = ?');

  /** Only the stars that are in the galaxy now. */
  function all(galaxyId) {
    const here = new Set(starsHere.all(galaxyId));
    return list.all(galaxyId).map((row) => ({ ...row, stars: JSON.parse(row.stars).filter((star) => here.has(star)) }));
  }

  function input(req, except = 0) {
    const { name } = check(req.body, { name: text({ max: MAX_VIEW_NAME, required: 'Give the constellation a name.' }) });
    const stars = req.body?.stars;
    if (!Array.isArray(stars) || stars.length < 2 || stars.length > MAX_CONSTELLATION_STARS) {
      throw new HttpError(400, `A constellation has 2 to ${MAX_CONSTELLATION_STARS} stars.`);
    }
    const ids = stars.map((star) => check({ star }, { star: id }).star);
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Each star can be in a constellation once.');
    if (countIn.get(req.galaxy.id, JSON.stringify(ids)) !== ids.length) throw new HttpError(404, 'One of these stars is not in this galaxy.');
    const key = nameKey(name);
    if (taken.get(req.galaxy.id, key, except)) throw new HttpError(409, 'There is a constellation with this name already.');
    return { galaxy: req.galaxy.id, name, key, stars: JSON.stringify(ids), at: now().toISOString() };
  }
  const told = (req) => live.tell(req.galaxy.id, { type: 'constellations' });

  router.get('/constellations', (req, res) => res.json({ constellations: all(req.galaxy.id) }));

  router.post('/constellations', needs('editor'), (req, res) => {
    const row = input(req);
    if (count.get(req.galaxy.id) >= MAX_CONSTELLATIONS) throw new HttpError(400, `A galaxy can have at most ${MAX_CONSTELLATIONS} constellations.`);
    const made = Number(add.run({ ...row, by: req.user.id }).lastInsertRowid);
    told(req);
    res.status(201).json({ constellation: all(req.galaxy.id).find((one) => one.id === made) });
  });

  router.put('/constellations/:constellation', needs('editor'), (req, res) => {
    const { constellation } = check(req.params, { constellation: id });
    if (!all(req.galaxy.id).some((one) => one.id === constellation)) throw new HttpError(404, 'This constellation is not there any more.');
    change.run({ ...input(req, constellation), id: constellation });
    told(req);
    res.json({ constellation: all(req.galaxy.id).find((one) => one.id === constellation) });
  });

  router.delete('/constellations/:constellation', needs('editor'), (req, res) => {
    const { constellation } = check(req.params, { constellation: id });
    if (!remove.run(constellation, req.galaxy.id).changes) throw new HttpError(404, 'This constellation is not there any more.');
    told(req);
    res.status(204).end();
  });

  return router;
}
