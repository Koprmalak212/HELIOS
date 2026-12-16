import { HttpError } from './validate.js';

const RANK = { viewer: 1, editor: 2, owner: 3 };
export const ROLES = Object.keys(RANK);
/** The role a number in the reach view stands for. */
export const ROLE_AT = [undefined, 'viewer', 'editor', 'owner'];
/** Ranks in a cluster, highest first. */
export const RANKS = ['owner', 'manager', 'member'];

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
  // Whether they are in its cluster too: somebody of its crew may not be, and has no cluster page to go to.
  const find = db.prepare(`SELECT g.id, g.name, g.theme, max(r.rank) AS rank, g.cluster_id AS clusterId, cl.name AS clusterName, cl.theme AS clusterTheme,
      EXISTS (SELECT 1 FROM cluster_members m WHERE m.cluster_id = g.cluster_id AND m.user_id = r.user_id) AS isInCluster
    FROM reach r JOIN galaxies g ON g.id = r.galaxy_id LEFT JOIN clusters cl ON cl.id = g.cluster_id
    WHERE r.galaxy_id = ? AND r.user_id = ? GROUP BY g.id`);
  const starIn = db.prepare('SELECT 1 FROM stars WHERE id = ? AND galaxy_id = ?').pluck();
  const lostTokens = db.prepare(`DELETE FROM api_tokens WHERE galaxy_id = ?
    AND NOT EXISTS (SELECT 1 FROM reach r WHERE r.galaxy_id = api_tokens.galaxy_id AND r.user_id = api_tokens.user_id)`);
  const lostWebhooks = db.prepare(`DELETE FROM webhooks WHERE galaxy_id = ? AND created_by IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM reach r WHERE r.galaxy_id = webhooks.galaxy_id AND r.user_id = webhooks.created_by)`);

  /** The galaxy with this user's role in it, from its crew or its cluster, or undefined for anybody else. */
  function galaxyFor(galaxyId, userId) {
    const found = find.get(galaxyId, userId);
    if (!found) return undefined;
    const { rank, clusterId, clusterName, clusterTheme, isInCluster, ...galaxy } = found;
    return { ...galaxy, role: ROLE_AT[rank], cluster: clusterId ? { id: clusterId, name: clusterName, theme: clusterTheme, isMember: Boolean(isInCluster) } : null };
  }

  /**
   * After somebody lost a galaxy: their tokens for scripts stop, and their webhooks stop telling them about it.
   * True when a webhook went.
   */
  const forgetLost = (galaxyId) => {
    lostTokens.run(galaxyId);
    return lostWebhooks.run(galaxyId).changes > 0;
  };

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

  return { galaxyFor, enter, forgetLost, isStarIn: (starId, galaxyId) => Boolean(starIn.get(starId, galaxyId)) };
}

/** Route guard: needs('editor') lets editors and owners through. */
export const needs = (role) => (req, res, next) => {
  if (RANK[req.galaxy.role] < RANK[role]) throw new HttpError(403, REFUSAL[role]);
  next();
};
