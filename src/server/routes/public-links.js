import crypto from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { STORED_NAME } from '../../shared/picture-files.js';
import { tr } from '../../shared/i18n.js';
import { needs } from '../access.js';
import { escape, noteHtml, page, PUBLIC_HEADERS } from '../public-page.js';
import { pageIn } from '../speech.js';
import { fileHeaders } from './pictures.js';
import { check, HttpError, id, optional } from '../validate.js';

export const MAX_PUBLIC_LINKS = 100;
/** Pages and pictures through read-only links, per connection. */
export const PUBLIC_LIMIT = 300;
const TOKEN = /^[\w-]{32}$/;

/** Owners make and stop read-only links to one star or one sector. */
export function publicLinkRoutes({ db, tree, now }) {
  const router = Router({ mergeParams: true });
  const list = db.prepare(`SELECT l.id, l.token, l.star_id AS starId, l.sector_id AS sectorId, l.created_at AS createdAt,
      coalesce(s.title, c.name) AS name, (s.id IS NOT NULL OR c.id IS NOT NULL) AS isThere,
      coalesce((SELECT title FROM wreck_stars WHERE id = l.star_id), (SELECT name FROM wreck_sectors WHERE id = l.sector_id)) AS wreckName
    FROM public_links l
    LEFT JOIN stars s ON s.id = l.star_id AND s.galaxy_id = l.galaxy_id
    LEFT JOIN sectors c ON c.id = l.sector_id AND c.galaxy_id = l.galaxy_id
    WHERE l.galaxy_id = ? ORDER BY l.id DESC`);
  const existing = db.prepare('SELECT id FROM public_links WHERE galaxy_id = ? AND (star_id = ? OR sector_id = ?)').pluck();
  const count = db.prepare('SELECT count(*) FROM public_links WHERE galaxy_id = ?').pluck();
  const sectorOf = db.prepare('SELECT id FROM sectors WHERE id = ? AND galaxy_id = ?').pluck();
  const add = db.prepare(`INSERT INTO public_links (token, galaxy_id, star_id, sector_id, created_by, created_at)
    VALUES (@token, @galaxy, @star, @sector, @by, @at)`);
  const remove = db.prepare('DELETE FROM public_links WHERE id = ? AND galaxy_id = ?');

  const shape = ({ starId, sectorId, isThere, wreckName, name, ...link }) => ({
    ...link, kind: starId ? 'star' : 'sector', target: starId ?? sectorId, name: name ?? wreckName ?? '', isThere: Boolean(isThere),
  });
  const one = (galaxyId, linkId) => shape(list.all(galaxyId).find((link) => link.id === linkId));

  router.get('/public-links', needs('owner'), (req, res) => res.json({ links: list.all(req.galaxy.id).map(shape) }));

  router.post('/public-links', needs('owner'), (req, res) => {
    const { star, sector } = check(req.body, { star: optional(id), sector: optional(id) });
    if (Boolean(star) === Boolean(sector)) throw new HttpError(400, 'Choose one star or one sector to share.');
    if (star) tree.getStar(req.galaxy.id, star);
    else if (!sectorOf.get(sector, req.galaxy.id)) throw new HttpError(404, 'This sector is not here any more.');
    // One link for each star or sector: sharing it again gives the same one.
    const found = existing.get(req.galaxy.id, star ?? -1, sector ?? -1);
    if (found) return res.json({ link: one(req.galaxy.id, found) });
    if (count.get(req.galaxy.id) >= MAX_PUBLIC_LINKS) {
      throw new HttpError(400, `A galaxy can have at most ${MAX_PUBLIC_LINKS} read-only links. Stop sharing one first.`);
    }
    const { lastInsertRowid } = add.run({
      token: crypto.randomBytes(24).toString('base64url'), galaxy: req.galaxy.id, star: star ?? null, sector: sector ?? null,
      by: req.user.id, at: now().toISOString(),
    });
    res.status(201).json({ link: one(req.galaxy.id, Number(lastInsertRowid)) });
  });

  router.delete('/public-links/:link', needs('owner'), (req, res) => {
    const { link } = check(req.params, { link: id });
    if (!remove.run(link, req.galaxy.id).changes) throw new HttpError(404, 'This link was stopped already.');
    res.status(204).end();
  });

  return router;
}

/**
 * The pages behind read-only links, for anybody who has one: no account, no session, no live connection, and nothing
 * about the crew. A link that was stopped, or whose star is in Wreckage, finds nothing.
 */
export function publicPages({ db, docs, index, pictures, publicLimit = PUBLIC_LIMIT }) {
  const router = Router();
  const linkOf = db.prepare('SELECT galaxy_id AS galaxyId, star_id AS starId, sector_id AS sectorId FROM public_links WHERE token = ?');
  const starOf = db.prepare('SELECT id, title, sector_id AS sectorId, body FROM stars WHERE id = ? AND galaxy_id = ?');
  const sectorOf = db.prepare('SELECT id, name FROM sectors WHERE id = ? AND galaxy_id = ?');
  const within = db.prepare(`WITH RECURSIVE inside(id) AS (SELECT ? UNION ALL SELECT s.id FROM sectors s JOIN inside i ON s.parent_id = i.id)
    SELECT id FROM inside`).pluck();
  const sectorsIn = db.prepare('SELECT id, parent_id AS parentId, name FROM sectors WHERE galaxy_id = ? ORDER BY name COLLATE NOCASE, id');
  const starsIn = db.prepare('SELECT id, title, sector_id AS sectorId FROM stars WHERE galaxy_id = ? ORDER BY title COLLATE NOCASE, id');
  // Only the text of the one star, and SQLite looks for the name without handing the text over.
  const shows = db.prepare('SELECT 1 FROM stars WHERE id = ? AND galaxy_id = ? AND instr(body, ?) > 0').pluck();

  router.use((req, res, next) => {
    res.set(PUBLIC_HEADERS);
    next();
  });
  router.use(rateLimit({
    windowMs: 15 * 60_000,
    limit: publicLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).type('html').send(pageIn(req, () => page({ title: tr`Too many requests`, body: `<p>${escape(tr`Wait a few minutes, then try again.`)}</p>` }))),
  }));

  const notFound = (req, res) => res.status(404).type('html').send(pageIn(req, () => page({
    title: tr`This link does not work`,
    body: `<p>${escape(tr`This link does not work any more, or it was never right. Ask whoever sent it for a new one.`)}</p>`,
  })));

  /** What a link shares: the star, or the stars and sectors of the sector at any depth. Null when it is gone. */
  function shared(token) {
    const link = TOKEN.test(token) && linkOf.get(token);
    if (!link) return null;
    docs.settle(link.galaxyId);
    if (link.starId) {
      const star = starOf.get(link.starId, link.galaxyId);
      return star && { ...link, base: `/p/${token}`, stars: new Set([star.id]), sector: null };
    }
    const sector = sectorOf.get(link.sectorId, link.galaxyId);
    if (!sector) return null;
    const sectors = new Set(within.all(sector.id));
    const stars = new Set(starsIn.all(link.galaxyId).filter((star) => sectors.has(star.sectorId)).map((star) => star.id));
    return { ...link, base: `/p/${token}`, stars, sectors, sector };
  }

  function starPage(req, res, link, starId) {
    const star = link.stars.has(starId) && starOf.get(starId, link.galaxyId);
    if (!star) return notFound(req, res);
    const { resolve } = index.resolverFor(link.galaxyId);
    /** What the page may know of a star it shows. A link out of what is shared leads nowhere, and is not told apart from a typo. */
    const from = ({ id, sectorId }) => {
      const sharedStar = (target) => {
        const to = target ? resolve(target, sectorId) : id;
        return to && link.stars.has(to) ? to : null;
      };
      return {
        id,
        starHref(target) {
          const to = sharedStar(target);
          return to && `${link.base}/star/${to}`;
        },
        pictureSrc: (name) => `${link.base}/star/${id}/pictures/${name}`,
        embed(target) {
          const to = sharedStar(target);
          const found = to && starOf.get(to, link.galaxyId);
          return found ? { title: found.title, text: found.body, from: from(found) } : null;
        },
      };
    };
    res.type('html').send(pageIn(req, () => {
      const body = noteHtml(star.body, from(star));
      const back = link.sector ? `<p><a href="${escape(link.base)}">${escape(tr`All stars in ${link.sector.name}`)}</a></p>` : '';
      return page({ title: star.title, eyebrow: link.sector?.name, body: `${back}<article>${body}</article>` });
    }));
  }

  function sectorPage(req, res, link) {
    const sectors = sectorsIn.all(link.galaxyId).filter((sector) => link.sectors.has(sector.id));
    const stars = starsIn.all(link.galaxyId).filter((star) => link.stars.has(star.id));
    const tree = (sectorId) => {
      const items = [
        ...stars.filter((star) => star.sectorId === sectorId).map((star) => `<li><a href="${escape(`${link.base}/star/${star.id}`)}">${escape(star.title)}</a></li>`),
        ...sectors.filter((sector) => sector.parentId === sectorId).map((sector) => `<li><span class="sector-name">${escape(sector.name)}</span>${tree(sector.id)}</li>`),
      ];
      return items.length ? `<ul class="stars">${items.join('')}</ul>` : '';
    };
    const list = tree(link.sector.id);
    res.type('html').send(pageIn(req, () => page({ title: link.sector.name, eyebrow: tr`Sector`, body: list || `<p>${escape(tr`There are no stars in it yet.`)}</p>` })));
  }

  router.get('/:token', (req, res) => {
    const link = shared(req.params.token);
    if (!link) return notFound(req, res);
    return link.sector ? sectorPage(req, res, link) : starPage(req, res, link, link.starId);
  });

  router.get('/:token/star/:star', (req, res) => {
    const link = shared(req.params.token);
    if (!link || !/^\d{1,15}$/.test(req.params.star)) return notFound(req, res);
    starPage(req, res, link, Number(req.params.star));
  });

  // Only the pictures and files that a shared star shows, with the address of that star.
  router.get('/:token/star/:star/pictures/:name', (req, res, next) => {
    const link = shared(req.params.token);
    const { name } = req.params;
    const star = /^\d{1,15}$/.test(req.params.star) ? Number(req.params.star) : null;
    if (!link || !STORED_NAME.test(name) || !link.stars.has(star) || !shows.get(star, link.galaxyId, `pictures/${name}`)) return notFound(req, res);
    const found = pictures.find(link.galaxyId, name);
    if (!found) return notFound(req, res);
    res.sendFile(found.file, {
      // The name is checked already. Without this, a data folder inside a folder such as ~/.helios serves nothing.
      dotfiles: 'allow',
      cacheControl: false,
      headers: fileHeaders(found, { name, isDownload: req.query.download === '1' }),
    }, (error) => { if (error && !res.headersSent) next(new HttpError(404, 'This picture is not here.')); });
  });

  router.use((req, res) => notFound(req, res));
  return router;
}
