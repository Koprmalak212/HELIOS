import { Router } from 'express';
import { isPropertyName, propertyChange } from '../../shared/properties.js';
import { fieldsOf, MAX_PROPERTIES, MAX_PROPERTY_VALUE, propertiesOf } from '../../shared/syntax.js';
import { needs } from '../access.js';
import { onlyKeys, savedViews } from '../saved-views.js';
import { starReader } from '../star-reader.js';
import { check, HttpError, id, oneOf, optional, text } from '../validate.js';

/** Properties are read from this many characters at the top of a note, at most. */
export const PROPERTIES_READ = 8_000;
/** Stars that can be asked for by number. A page that needs more asks for all of them. */
const MAX_ASKED = 50;
const MAX_COLUMNS = 50;
const WRONG_VIEW = 'This view could not be read.';

/** Keys without minding capitals: "Status" and "status" are one column. */
const lowerKey = ([key, value]) => [key.toLowerCase(), value];
const keyName = text({ max: 60, required: 'Say which property.', problem: (name) => (isPropertyName(name) ? null : 'A property has a name of letters, numbers and spaces, like “status”. Tags are written as #tag.') });
/** What a view of the properties holds. */
const listOf = (max, length) => (value) => {
  if (!Array.isArray(value) || value.length > max || value.some((one) => typeof one !== 'string' || !one || one.length > length)) throw new HttpError(400, WRONG_VIEW);
  return [...new Set(value)];
};
function viewState(value) {
  return check(onlyKeys(value, ['layout', 'columns', 'sortBy', 'isUp', 'text', 'sector', 'tag', 'group', 'lanes'], WRONG_VIEW), {
    layout: oneOf(['table', 'board'], WRONG_VIEW),
    columns: listOf(MAX_COLUMNS, 60),
    sortBy: text({ max: 70, required: WRONG_VIEW }),
    isUp: oneOf([true, false], WRONG_VIEW),
    text: optional(text({ max: 200 })),
    sector: optional(id),
    tag: optional(text({ max: 200 })),
    group: optional(text({ max: 60 })),
    lanes: listOf(MAX_COLUMNS, MAX_PROPERTY_VALUE),
  });
}

/**
 * The properties page: every star with its sector, tags, the properties at the top of its note, and the fields in its
 * text ("status:: open"). The one at the top counts when both have it.
 */
export function propertyRoutes({ db, docs, tree, now }) {
  const router = Router({ mergeParams: true });
  // Only the top of a note that starts with properties is handed over.
  const select = `SELECT s.id, s.title, s.sector_id AS sectorId, s.updated_at AS updatedAt, s.created_at AS createdAt,
      CASE WHEN substr(s.body, 1, 3) = '---' THEN substr(s.body, 1, ${PROPERTIES_READ}) ELSE '' END AS top,
      (SELECT json_group_array(tag) FROM (SELECT tag FROM star_tags WHERE star_id = s.id ORDER BY position)) AS tags
    FROM stars s WHERE s.galaxy_id = ?`;
  const stars = db.prepare(`${select} ORDER BY s.title COLLATE NOCASE, s.id`);
  const some = db.prepare(`${select} AND s.id IN (SELECT value FROM json_each(?))`);

  const fieldsIn = starReader({ db }, { isWorth: "instr(body, '::')", read: (body) => Object.entries(fieldsOf(body)).map(lowerKey) });

  /** `inText` names the properties that are fields in the text: those are changed there. */
  const rowOf = (fields) => ({ top, tags, ...star }) => {
    const own = Object.entries(propertiesOf(top)).map(lowerKey);
    const atTop = new Set(own.filter(([, value]) => value.length).map(([key]) => key));
    const inText = (fields.get(star.id)?.found ?? []).filter(([key]) => !atTop.has(key));
    return { ...star, tags: JSON.parse(tags), properties: Object.fromEntries([...own, ...inText]), ...(inText.length && { inText: inText.map(([key]) => key) }) };
  };

  // ?stars=1,2 gives only those, for a page that heard that they changed.
  router.get('/properties', (req, res) => {
    docs.settle(req.galaxy.id);
    const row = rowOf(fieldsIn(req.galaxy.id));
    if (req.query.stars !== undefined) {
      const asked = String(req.query.stars).split(',').map((star) => check({ star }, { star: id }).star);
      if (asked.length > MAX_ASKED) throw new HttpError(400, `Ask for at most ${MAX_ASKED} stars.`);
      return res.json({ stars: some.all(req.galaxy.id, JSON.stringify(asked)).map(row) });
    }
    const counts = new Map();
    const list = stars.all(req.galaxy.id).map(row);
    for (const { properties } of list) for (const key of Object.keys(properties)) counts.set(key, (counts.get(key) ?? 0) + 1);
    const keys = [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    res.json({ keys, stars: list });
  });

  // `from` is the value as the page showed it: somebody else may have changed it since. Null stands for no value.
  router.put('/stars/:id/properties', needs('editor'), (req, res) => {
    const { id: starId } = check(req.params, { id });
    const value = optional(text({ max: MAX_PROPERTY_VALUE }));
    const { key, from, to } = check(req.body, { key: keyName, from: value, to: value });
    tree.getStar(req.galaxy.id, starId);
    docs.settle(req.galaxy.id);
    const before = rowOf(fieldsIn(req.galaxy.id))(some.get(req.galaxy.id, JSON.stringify([starId])));
    if (before.inText?.includes(key.toLowerCase())) throw new HttpError(400, `“${key}” of this star is in its text, as “${key}:: ${[before.properties[key.toLowerCase()]].flat()[0]}”. Change it there.`);
    let isFound = false;
    let isShown = true;
    docs.edit(starId, req.user.id, (body) => {
      const edits = propertyChange(body, key, from ?? '', to ?? '');
      isFound = Boolean(edits);
      if (!edits?.length) return [];
      // A note shows a number of properties at most, and reads them from its top.
      const next = edits.reduceRight((all, edit) => all.slice(0, edit.from) + edit.insert + all.slice(edit.to), body);
      isShown = !to || [Object.entries(propertiesOf(next.slice(0, PROPERTIES_READ))).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1]].flat().includes(to);
      return isShown ? edits : [];
    });
    if (!isFound) throw new HttpError(409, `Somebody changed “${key}” of this star meanwhile. The page is loaded again.`);
    if (!isShown) throw new HttpError(400, `This star cannot have “${key}: ${to}”. A note can have ${MAX_PROPERTIES} properties, at its top.`);
    res.json({ star: rowOf(fieldsIn(req.galaxy.id))(some.get(req.galaxy.id, JSON.stringify([starId]))) });
  });

  savedViews(router, { db, now, table: 'property_views', path: '/property-views', clean: viewState, what: 'the properties' });

  return router;
}
