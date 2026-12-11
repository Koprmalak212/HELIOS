import { HttpError } from './validate.js';

const RANK = { viewer: 1, editor: 2, owner: 3 };
export const ROLES = Object.keys(RANK);

const REFUSAL = {
  editor: 'You can read this galaxy, but not change it. Ask an owner to make you an editor.',
  owner: 'Only an owner of this galaxy can do that.',
};

export const mayEdit = (role) => RANK[role] >= RANK.editor;

/** The most a token for scripts may do, whoever made it: never what only owners do. */
const TOKEN_ROLE = { read: 'viewer', write: 'editor' };
const lesser = (one, other) => (RANK[one] <= RANK[other] ? one : other);

/** Who may do what in which galaxy. Both the API and the live connections ask here. */
export function galaxyAccess(db) {
  const find = db.prepare(`SELECT g.id, g.name, c.role FROM crew c JOIN galaxies g ON g.id = c.galaxy_id
    WHERE c.galaxy_id = ? AND c.user_id = ?`);
  const starIn = db.prepare('SELECT 1 FROM stars WHERE id = ? AND galaxy_id = ?').pluck();

  /** The galaxy with this user's role in it, or undefined for anybody outside its crew. */
  const galaxyFor = (galaxyId, userId) => find.get(galaxyId, userId);

  /** For routes under /galaxies/:galaxy. Sets req.galaxy. */
  function enter(req, res, next) {
    const galaxyId = Number(req.params.galaxy);
    req.galaxy = Number.isSafeInteger(galaxyId) && galaxyId > 0 ? galaxyFor(galaxyId, req.user.id) : undefined;
    // A script: only the galaxy of its token, and at most what the token allows.
    if (req.galaxy && req.token) {
      req.galaxy = req.token.galaxyId === galaxyId ? { ...req.galaxy, role: lesser(req.galaxy.role, TOKEN_ROLE[req.token.access]) } : undefined;
    }
    // The same answer whether it does not exist or belongs to others.
    if (!req.galaxy) throw new HttpError(404, 'This galaxy could not be found. It may be deleted, or you are not in its crew.');
    next();
  }

  return { galaxyFor, enter, isStarIn: (starId, galaxyId) => Boolean(starIn.get(starId, galaxyId)) };
}

/** Route guard: needs('editor') lets editors and owners through. */
export const needs = (role) => (req, res, next) => {
  if (RANK[req.galaxy.role] < RANK[role]) throw new HttpError(403, REFUSAL[role]);
  next();
};
