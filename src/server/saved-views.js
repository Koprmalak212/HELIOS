import { nameKey } from '../shared/syntax.js';
import { check, HttpError, id, text } from './validate.js';

export const MAX_VIEWS = 30;
const MAX_VIEW_NAME = 60;

/**
 * Views that somebody saved for themselves, viewers too: of the Star Map and of the properties. `table` holds them,
 * `path` is where they are, and clean(state) returns what a view may hold and nothing else.
 */
export function savedViews(router, { db, now, table, path, clean, what }) {
  const list = db.prepare(`SELECT id, name, state, saved_at AS savedAt FROM ${table} WHERE user_id = ? AND galaxy_id = ? ORDER BY name COLLATE NOCASE, id`);
  const byName = db.prepare(`SELECT id FROM ${table} WHERE user_id = ? AND galaxy_id = ? AND name_key = ?`).pluck();
  const count = db.prepare(`SELECT count(*) FROM ${table} WHERE user_id = ? AND galaxy_id = ?`).pluck();
  const add = db.prepare(`INSERT INTO ${table} (user_id, galaxy_id, name, name_key, state, saved_at)
    VALUES (@user, @galaxy, @name, @key, @state, @at)`);
  const replace = db.prepare(`UPDATE ${table} SET name = @name, state = @state, saved_at = @at WHERE id = @id`);
  const remove = db.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ? AND galaxy_id = ?`);
  const shape = (row) => ({ ...row, state: JSON.parse(row.state) });

  router.get(path, (req, res) => res.json({ views: list.all(req.user.id, req.galaxy.id).map(shape) }));

  router.post(path, (req, res) => {
    const { name } = check(req.body, { name: text({ max: MAX_VIEW_NAME, required: 'Give it a name.' }) });
    const state = clean(req.body?.state);
    const row = { user: req.user.id, galaxy: req.galaxy.id, name, key: nameKey(name), state: JSON.stringify(state), at: now().toISOString() };
    // Saving under a name that is there already replaces that view.
    const found = byName.get(req.user.id, req.galaxy.id, row.key);
    if (found) replace.run({ ...row, id: found });
    else if (count.get(req.user.id, req.galaxy.id) >= MAX_VIEWS) throw new HttpError(400, `You can keep at most ${MAX_VIEWS} views of ${what}. Delete one first.`);
    const viewId = found ?? Number(add.run(row).lastInsertRowid);
    res.status(found ? 200 : 201).json({ view: shape(list.all(req.user.id, req.galaxy.id).find((view) => view.id === viewId)) });
  });

  router.delete(`${path}/:view`, (req, res) => {
    const { view } = check(req.params, { view: id });
    if (!remove.run(view, req.user.id, req.galaxy.id).changes) throw new HttpError(404, 'This view is not there any more.');
    res.status(204).end();
  });
}

/** For a state with a key that does not belong there, or that is no state at all. */
export function onlyKeys(value, keys, wrong) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) throw new HttpError(400, wrong);
  return value;
}
