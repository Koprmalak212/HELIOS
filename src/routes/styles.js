import crypto from 'node:crypto';
import express, { Router } from 'express';
import { needs } from '../access.js';
import { isCss, snippetCss, themeCss } from '../theme-css.js';
import { check, HttpError, id, oneOf, text } from '../validate.js';

const MAX_STYLES = 20;
export const MAX_CSS = 600_000;
const MADE_KEPT = 20;
const GONE = 'This theme or snippet was removed already.';

/**
 * Themes and css snippets of a galaxy. Owners add them, and everybody in the galaxy sees it with them. HELIOS serves them
 * itself, after theme-css.js went over them, so the content policy of the pages stays as strict as it is.
 */
export function styleRoutes({ db, live, now }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare(`SELECT s.id, s.kind, s.name, s.hash, length(s.css) AS size, s.is_on AS isOn, s.added_at AS addedAt, u.display_name AS addedBy
    FROM styles s LEFT JOIN users u ON u.id = s.added_by WHERE s.galaxy_id = ? ORDER BY s.kind DESC, s.name COLLATE NOCASE`);
  const one = db.prepare('SELECT id, kind, name, hash, css, is_on AS isOn FROM styles WHERE id = ? AND galaxy_id = ?');
  const count = db.prepare('SELECT count(*) FROM styles WHERE galaxy_id = ?').pluck();
  const named = db.prepare('SELECT id FROM styles WHERE galaxy_id = ? AND kind = ? AND name = ? COLLATE NOCASE').pluck();
  const add = db.prepare('INSERT INTO styles (galaxy_id, kind, name, css, hash, is_on, added_by, added_at) VALUES (@galaxyId, @kind, @name, @css, @hash, 0, @userId, @at)');
  const replace = db.prepare('UPDATE styles SET name = @name, css = @css, hash = @hash, added_by = @userId, added_at = @at WHERE id = @id');
  const turn = db.prepare('UPDATE styles SET is_on = ? WHERE id = ?');
  const otherThemesOff = db.prepare("UPDATE styles SET is_on = 0 WHERE galaxy_id = ? AND kind = 'theme' AND id <> ?");
  const remove = db.prepare('DELETE FROM styles WHERE id = ?');

  const shown = (galaxyId) => list.all(galaxyId).map((style) => ({ ...style, isOn: Boolean(style.isOn) }));
  const styleOf = (req) => one.get(check(req.params, { style: id }).style, req.galaxy.id) ?? (() => { throw new HttpError(404, GONE); })();
  const setOn = db.transaction((galaxyId, style, isOn) => {
    // One theme at a time.
    if (isOn && style.kind === 'theme') otherThemesOff.run(galaxyId, style.id);
    turn.run(isOn ? 1 : 0, style.id);
  });
  const answer = (req, res, status = 200) => {
    live.tell(req.galaxy.id, { type: 'styles' });
    res.status(status).json({ styles: shown(req.galaxy.id) });
  };

  router.get('/styles', (req, res) => res.json({ styles: shown(req.galaxy.id) }));

  // The file itself is the body. Only an owner can make the server read it. The same name again is a newer version.
  router.post('/styles', needs('owner'), express.text({ type: 'text/css', limit: MAX_CSS * 2 }), (req, res) => {
    const { kind, name } = check(req.query, {
      kind: oneOf(['theme', 'snippet'], 'Choose whether this is a theme or a snippet.'),
      name: text({ max: 80, required: 'Give it a name.' }),
    });
    const css = typeof req.body === 'string' ? req.body.replace(/^\uFEFF/, '').replace(/\0/g, '') : '';
    if (css.length > MAX_CSS) throw new HttpError(400, `This file is too large: a theme has at most ${(MAX_CSS / 1000).toLocaleString('en')} kB.`);
    if (!isCss(css)) throw new HttpError(400, 'There is no CSS in this file. Choose a .css file, such as the theme.css of a theme.');
    const row = { galaxyId: req.galaxy.id, kind, name, css, hash: crypto.createHash('sha256').update(css).digest('hex'), userId: req.user.id, at: now().toISOString() };
    const known = named.get(req.galaxy.id, kind, name);
    if (!known && count.get(req.galaxy.id) >= MAX_STYLES) throw new HttpError(400, `A galaxy has at most ${MAX_STYLES} themes and snippets. Remove one first.`);
    if (known) {
      const { galaxyId, kind: _, ...change } = row;
      replace.run({ ...change, id: known });
    } else setOn(req.galaxy.id, { id: Number(add.run(row).lastInsertRowid), kind }, true);
    answer(req, res, known ? 200 : 201);
  });

  router.put('/styles/:style', needs('owner'), (req, res) => {
    const style = styleOf(req);
    const { isOn } = check(req.body, { isOn: oneOf([true, false], 'Choose whether it is on.') });
    setOn(req.galaxy.id, style, isOn);
    answer(req, res);
  });

  router.delete('/styles/:style', needs('owner'), (req, res) => {
    remove.run(styleOf(req).id);
    answer(req, res);
  });

  const made = new Map(); // hash → what is served
  router.get('/styles/:style/css', (req, res) => {
    const { kind, hash, css } = styleOf(req);
    const key = `${kind} ${hash}`;
    const ready = made.get(key) ?? (kind === 'theme' ? themeCss : snippetCss)(css);
    made.delete(key);
    made.set(key, ready);
    if (made.size > MADE_KEPT) made.delete(made.keys().next().value);
    // The address has the hash in it, so a new version is another address.
    if (req.query.v === hash) res.set('Cache-Control', 'private, max-age=604800');
    res.type('text/css').send(ready);
  });

  return router;
}
