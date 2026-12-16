import { periodOf } from '../shared/periods.js';
import { nameKey } from '../shared/syntax.js';

/** Titles that say nothing about what a galaxy is about. */
const EMPTY = new Set(['readme', 'index', 'home', 'untitled', 'inbox', 'todo', 'to do', 'notes', 'tasks']);
/** Topics that are named for a pair of galaxies. The rest is only counted. */
export const NAMED = 6;
/** Connections in one answer, the strongest first. */
export const MAX_PAIRS = 200;

/**
 * What galaxies have in common: the tags that both use, and the titles that a star in each of them has. Links never
 * leave a galaxy, so this is what connects them. Only looks in the galaxies it is given.
 */
export function sharedTopics({ db }) {
  const tags = db.prepare(`SELECT s.galaxy_id AS galaxy, min(t.tag) AS name, count(*) AS uses FROM star_tags t JOIN stars s ON s.id = t.star_id
    WHERE s.galaxy_id IN (SELECT value FROM json_each(?)) GROUP BY s.galaxy_id, t.tag COLLATE NOCASE`);
  const titles = db.prepare(`SELECT galaxy_id AS galaxy, title_key AS key, min(title) AS name FROM stars
    WHERE galaxy_id IN (SELECT value FROM json_each(?)) GROUP BY galaxy_id, title_key`);

  return function between(galaxyIds) {
    const order = new Map(galaxyIds.map((id, i) => [id, i]));
    const topics = new Map(); // "#tag" or title → { name, uses, galaxies }
    const add = (key, { galaxy, name, uses = 0 }) => {
      if (!topics.has(key)) topics.set(key, { name, uses: 0, galaxies: new Set() });
      const topic = topics.get(key);
      topic.uses += uses;
      topic.galaxies.add(galaxy);
    };
    const asked = JSON.stringify(galaxyIds);
    for (const row of tags.iterate(asked)) add(`#${nameKey(row.name)}`, { ...row, name: `#${row.name}` });
    for (const row of titles.iterate(asked)) if (!periodOf(row.name) && !EMPTY.has(row.key)) add(row.key, row);

    const pairs = new Map(); // `${a} ${b}` → { a, b, total, topics }
    // A topic of fewer galaxies says more, and after that a tag that is used much.
    const common = [...topics.values()].filter((topic) => topic.galaxies.size > 1)
      .sort((x, y) => x.galaxies.size - y.galaxies.size || y.uses - x.uses || x.name.localeCompare(y.name));
    for (const { name, galaxies } of common) {
      const ids = [...galaxies].sort((x, y) => order.get(x) - order.get(y));
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const key = `${ids[i]} ${ids[j]}`;
          if (!pairs.has(key)) pairs.set(key, { a: ids[i], b: ids[j], total: 0, topics: [] });
          const pair = pairs.get(key);
          pair.total += 1;
          if (pair.topics.length < NAMED) pair.topics.push(name);
        }
      }
    }
    return [...pairs.values()].sort((x, y) => y.total - x.total || order.get(x.a) - order.get(y.a) || order.get(x.b) - order.get(y.b)).slice(0, MAX_PAIRS);
  };
}
