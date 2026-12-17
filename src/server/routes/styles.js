import crypto from 'node:crypto';
import express, { Router } from 'express';
import { needs } from '../access.js';
import { isCss, snippetCss, themeCss } from '../theme-css.js';
import { THEME_KEYS } from '../../shared/themes.js';
import { check, HttpError, id, oneOf, optional, text } from '../validate.js';

export const MAX_STYLES = 20;
export const MAX_CSS = 600_000;
const MADE_KEPT = 20;
const GONE = 'This theme or snippet was removed already.';

/**
 * The look of a galaxy: one of the themes of HELIOS, or css files of its own, which can be a theme or snippets. Owners
 * choose, and everybody in the galaxy sees it with them. HELIOS serves the files itself, after theme-css.js went over
 * them, so the content policy of the pages stays as strict as it is.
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
  const setTheme = db.prepare('UPDATE galaxies SET theme = ? WHERE id = ?');
  const themes = db.prepare('SELECT g.theme, cl.theme AS clusterTheme FROM galaxies g LEFT JOIN clusters cl ON cl.id = g.cluster_id WHERE g.id = ?');

  const shown = (galaxyId) => ({ styles: list.all(galaxyId).map((style) => ({ ...style, isOn: Boolean(style.isOn) })), ...themes.get(galaxyId) });
  const styleOf = (req) => one.get(check(req.params, { style: id }).style, req.galaxy.id) ?? (() => { throw new HttpError(404, GONE); })();
  const setOn = db.transaction((galaxyId, style, isOn) => {
    // One theme at a time, also when the other is one of HELIOS.
    if (isOn && style.kind === 'theme') {
      otherThemesOff.run(galaxyId, style.id);
      setTheme.run(null, galaxyId);
    }
    turn.run(isOn ? 1 : 0, style.id);
  });
  const answer = (req, res, status = 200) => {
    live.tell(req.galaxy.id, { type: 'styles' });
    res.status(status).json(shown(req.galaxy.id));
  };

  router.get('/styles', (req, res) => res.json(shown(req.galaxy.id)));

  // One of the themes of HELIOS, or none. A theme in a css file goes off, and stays in the list.
  router.put('/theme', needs('owner'), (req, res) => {
    const { theme } = check(req.body, { theme: optional(oneOf(THEME_KEYS, 'Choose one of the themes.')) });
    db.transaction(() => {
      otherThemesOff.run(req.galaxy.id, 0);
      setTheme.run(theme, req.galaxy.id);
    })();
    answer(req, res);
  });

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
