import { Router } from 'express';
import { needs } from '../access.js';
import { check, id, optional, text, treeName } from '../validate.js';

const sectorName = treeName('Give the sector a name.');
const starTitle = treeName('Give the star a title.');

/** The tree of a galaxy and its stars. Their text goes over the live connection. */
export function starRoutes({ db, tree }) {
  const router = Router({ mergeParams: true });
  const details = db.prepare(`SELECT s.id, s.title, s.sector_id AS sectorId, s.body, s.created_at AS createdAt, s.updated_at AS updatedAt, u.display_name AS updatedBy
    FROM stars s LEFT JOIN users u ON u.id = s.updated_by WHERE s.id = ? AND s.galaxy_id = ?`);
  const tags = db.prepare('SELECT tag FROM star_tags WHERE star_id = ? ORDER BY position').pluck();
  const links = db.prepare('SELECT target, to_id AS star FROM star_links WHERE from_id = ? ORDER BY target');
  const backlinks = db.prepare(`SELECT s.id, s.title FROM star_links l JOIN stars s ON s.id = l.from_id
    WHERE l.to_id = @id AND s.galaxy_id = @galaxyId AND s.id <> @id GROUP BY s.id ORDER BY s.title COLLATE NOCASE`);

  const only = (req) => check(req.params, { id }).id;

  router.get('/', (req, res) => res.json({ galaxy: req.galaxy, ...tree.list(req.galaxy.id) }));

  router.post('/sectors', needs('editor'), (req, res) => {
    const input = check(req.body, { name: sectorName, parentId: optional(id) });
    res.status(201).json({ id: tree.createSector(req.galaxy.id, req.user.id, input) });
  });
  router.put('/sectors/:id', needs('editor'), (req, res) => {
    tree.updateSector(req.galaxy.id, req.user.id, only(req), check(req.body, { name: sectorName, parentId: optional(id) }));
    res.status(204).end();
  });
  router.delete('/sectors/:id', needs('editor'), (req, res) => {
    tree.deleteSector(req.galaxy.id, req.user.id, only(req));
    res.status(204).end();
  });

  router.post('/stars', needs('editor'), (req, res) => {
    const input = check(req.body, { title: starTitle, sectorId: optional(id) });
    res.status(201).json({ id: tree.createStar(req.galaxy.id, req.user.id, input) });
  });
  // A [[link]] that was clicked. `from` is the star it is in.
  router.post('/follow', needs('editor'), (req, res) => {
    const input = check(req.body, { target: text({ max: 600, required: 'This link has no title.' }), from: id });
    const { sector_id: sectorId } = tree.getStar(req.galaxy.id, input.from);
    const { id: star, isNew } = tree.followLink(req.galaxy.id, req.user.id, input.target, sectorId);
    res.status(isNew ? 201 : 200).json({ id: star, isNew });
  });
  router.get('/stars/:id', (req, res) => {
    const starId = only(req);
    tree.getStar(req.galaxy.id, starId);
    res.json({
      star: details.get(starId, req.galaxy.id),
      tags: tags.all(starId),
      links: links.all(starId),
      backlinks: backlinks.all({ id: starId, galaxyId: req.galaxy.id }),
    });
  });
  router.put('/stars/:id', needs('editor'), (req, res) => {
    tree.updateStar(req.galaxy.id, req.user.id, only(req), check(req.body, { title: starTitle, sectorId: optional(id) }));
    res.status(204).end();
  });
  router.delete('/stars/:id', needs('editor'), (req, res) => {
    tree.deleteStar(req.galaxy.id, req.user.id, only(req));
    res.status(204).end();
  });

  return router;
}
