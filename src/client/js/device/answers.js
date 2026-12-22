// What this device answers when the server cannot be reached: what the server said last, the stars that are kept here,
// and the stars that were lit here since.
import * as Y from 'yjs';
import { resolver } from '../../../shared/resolver.js';
import { cleanTag, findLinks, MAX_NAME, nameKey, nameProblem, tagsOf, targetKey } from '../../../shared/syntax.js';
import { ApiError } from '../api.js';
import { newLocalId } from './mark.js';
import { got, read, write } from './store.js';
import { tr } from '../../../shared/i18n.js';

const MAX_FOUND = 50;
const AT_ONCE = 200;
const AROUND = 90;

/** What the server said about a galaxy that is worth keeping, after /galaxies/1. Nothing about the crew or its links. */
export const WORTH_KEEPING = /^(?:|\/(?:pins|map|tags|properties|link-health|templates|tasks|constellations|map-views|property-views|daily\?month=\d{4}-\d{2}))$/;

export function textIn(state) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const text = doc.getText('body').toString();
  doc.destroy();
  return text;
}

export const keptAnswer = (user, galaxy, path) => read(({ answers }) => got(answers.get([user, galaxy, path]))).then((found) => found?.data);

export const starHere = (user, galaxy, id) => read(({ stars }) => got(stars.get([user, galaxy, id])));
/** The stars with something that was not sent yet, of one person, and of one galaxy of theirs when that is given. */
export const aheadOf = (user, galaxy) => read(({ stars }) => got(stars.index('ahead').getAll(user)))
  .then((found) => found.filter((star) => galaxy === undefined || star.galaxy === galaxy));

/** The tree as the server has it, with the stars that were lit here. */
export async function withNewStars(user, galaxy, tree) {
  const made = (await aheadOf(user, galaxy)).filter((star) => star.key && !star.stuck);
  return made.length ? { ...tree, stars: [...tree.stars, ...made.map(({ id, title, sectorId }) => ({ id, title, sectorId }))] } : tree;
}
export async function treeHere(user, galaxy) {
  const tree = await keptAnswer(user, galaxy, '');
  return tree && withNewStars(user, galaxy, tree);
}

/** A star as GET /stars/:id gives it. */
async function starAnswer(user, galaxy, star) {
  const tree = await treeHere(user, galaxy);
  const at = tree?.stars.find((one) => one.id === star.id);
  if (!at) return undefined;
  const names = resolver(tree.sectors, tree.stars);
  const body = textIn(star.state);
  const targets = [...new Set(findLinks(body).map((link) => targetKey(link.target)).filter(Boolean))].sort();
  // Only stars that were linked when there still was a connection can point here.
  const near = (await keptAnswer(user, galaxy, '/map'))?.links.flatMap(([a, b]) => (a === star.id ? [b] : b === star.id ? [a] : [])) ?? [];
  const backlinks = [];
  for (const id of near.slice(0, MAX_FOUND)) {
    const other = names.star(id);
    const copy = other && await starHere(user, galaxy, id);
    if (copy && findLinks(textIn(copy.state)).some((link) => names.resolve(link.target, other.sectorId) === star.id)) backlinks.push({ id, title: other.title, context: '' });
  }
  return {
    star: { id: star.id, title: at.title, sectorId: at.sectorId, body, createdAt: star.createdAt, updatedAt: star.updatedAt, updatedBy: star.updatedBy ?? null },
    tags: tagsOf(body),
    links: targets.map((target) => ({ target, star: names.resolve(target, at.sectorId) })),
    backlinks: backlinks.sort((a, b) => a.title.localeCompare(b.title)),
  };
}

const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Search as the server does it: every word has to occur, at the start of a word. */
async function search(user, galaxy, typed) {
  const words = plain(typed).match(/[\p{L}\p{N}]+/gu) ?? [];
  const tree = words.length && await treeHere(user, galaxy);
  if (!tree) return { results: [], hasMore: false };
  const tests = words.map((word) => new RegExp(`(?<![\\p{L}\\p{N}])${word}`, 'u'));
  const titles = new Map(tree.stars.map((star) => [star.id, star.title]));
  const found = [];
  let last = [user, galaxy];
  for (;;) {
    const some = await read(({ stars }) => got(stars.getAll(IDBKeyRange.bound(last, [user, galaxy, []], true), AT_ONCE)));
    if (!some.length) break;
    last = [user, galaxy, some.at(-1).id];
    for (const star of some) {
      const title = titles.get(star.id);
      if (title === undefined || !star.state) continue;
      const body = textIn(star.state);
      const [inTitle, inBody] = [plain(title), plain(body)];
      if (!tests.every((test) => test.test(inTitle) || test.test(inBody))) continue;
      found.push({ id: star.id, title, snippet: snippetOf(body, inBody, tests, words), score: tests.filter((test) => test.test(inTitle)).length });
    }
  }
  found.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return { results: found.slice(0, MAX_FOUND).map(({ id, snippet }) => ({ id, snippet })), hasMore: found.length > MAX_FOUND };
}
function snippetOf(body, folded, tests, words) {
  const at = tests.map((test) => folded.search(test)).findIndex((place) => place >= 0);
  // With accents the places in the folded text are not those in the text itself.
  if (at < 0 || folded.length !== body.length) return [{ text: body.slice(0, 2 * AROUND).trim() }].filter((piece) => piece.text);
  const from = folded.search(tests[at]);
  const start = Math.max(0, from - AROUND);
  const to = from + words[at].length;
  return [{ text: `${start ? '…' : ''}${body.slice(start, from)}` }, { text: body.slice(from, to), isFound: true }, { text: `${body.slice(to, to + AROUND)}${to + AROUND < body.length ? '…' : ''}` }]
    .filter((piece) => piece.text);
}

/* Lighting, naming and deleting a star without a connection. Only for stars that the server does not have yet. */

const taken = (title) => new ApiError(409, tr`There is already a star called “${title}” here.`, { name: tr`Choose another name.` });
function checked(tree, { title, sectorId = null }, own) {
  const name = String(title ?? '').trim().replace(/\s+/g, ' ');
  const problem = !name ? tr`Give the star a title.` : name.length > MAX_NAME ? tr`Keep this under ${MAX_NAME} characters.` : nameProblem(name);
  if (problem) throw new ApiError(400, problem);
  if (tree.stars.some((star) => star.id !== own && star.sectorId === sectorId && nameKey(star.title) === nameKey(name))) throw taken(name);
  return { title: name, sectorId };
}

async function lightHere(user, galaxy, tree, input) {
  if (tree.galaxy.role === 'viewer') throw new ApiError(403, tr`You can read this galaxy, but not change it. Ask an owner to make you an editor.`);
  const { title, sectorId } = checked(tree, input);
  const at = new Date().toISOString();
  const id = newLocalId();
  const doc = new Y.Doc();
  if (input.text) doc.getText('body').insert(0, String(input.text));
  await write(({ stars }) => got(stars.add({
    user, galaxy, id, state: Y.encodeStateAsUpdate(doc), rev: crypto.randomUUID(), ahead: user, key: crypto.randomUUID(), title, sectorId, createdAt: at, updatedAt: at, updatedBy: null,
  })));
  return id;
}

/** The answer to a request about a star that only this device has. */
export async function aboutNewStar(method, user, galaxy, star, rest, body) {
  const gone = () => new ApiError(404, tr`This star could not be found. Somebody may have deleted it.`);
  if (!star) throw gone();
  if (method === 'GET' && rest === '') return starAnswer(user, galaxy, star);
  if (method === 'GET' && rest === '/text') return { body: textIn(star.state) };
  if (method === 'PUT' && rest === '') {
    const change = checked(await treeHere(user, galaxy), body, star.id);
    await write(async ({ stars }) => {
      const now = await got(stars.get([user, galaxy, star.id]));
      if (!now?.key) throw gone();
      await got(stars.put({ ...now, ...change }));
    });
    return null;
  }
  if (method === 'DELETE' && rest === '') return write(({ stars }) => got(stars.delete([user, galaxy, star.id]))).then(() => null);
  throw new ApiError(0, tr`This star has not reached HELIOS yet. That needs a connection.`);
}

/** The answer to a request about a kept galaxy, or undefined when only the server knows it. */
export async function answerHere(method, user, galaxy, rest, query, body) {
  if (method === 'GET') {
    if (rest === '') return treeHere(user, galaxy);
    const star = /^\/stars\/(\d+)(\/text)?$/.exec(rest);
    if (star) {
      const copy = await starHere(user, galaxy, Number(star[1]));
      if (!copy?.state) return undefined;
      return star[2] ? { body: textIn(copy.state) } : starAnswer(user, galaxy, copy);
    }
    if (rest === '/search') return search(user, galaxy, query.get('q') ?? '');
    if (rest === '/tagged') {
      const tag = cleanTag(query.get('tag') ?? '') ?? '';
      const map = await keptAnswer(user, galaxy, '/map');
      return map && { stars: map.stars.filter(({ tags }) => tags.some((one) => one === tag || one.startsWith(`${tag}/`))).map(({ id }) => id) };
    }
    return WORTH_KEEPING.test(rest + (query.size ? `?${query}` : '')) ? keptAnswer(user, galaxy, rest + (query.size ? `?${query}` : '')) : undefined;
  }
  if (method !== 'POST') return undefined;
  const tree = await treeHere(user, galaxy);
  if (!tree) return undefined;
  if (rest === '/stars') return { id: await lightHere(user, galaxy, tree, body) };
  if (rest === '/follow') {
    const names = resolver(tree.sectors, tree.stars);
    const from = names.star(body.from)?.sectorId ?? null;
    const found = names.resolve(body.target, from);
    if (found) return { id: found, isNew: false };
    const path = body.target.replace(/\.md$/i, '').split('/').map((name) => name.trim()).filter((name) => name && name !== '.');
    if (!path.length) throw new ApiError(400, tr`This link has no title.`);
    let home = path.length > 1 ? null : from;
    for (const name of path.slice(0, -1)) {
      const sector = tree.sectors.find((one) => one.parentId === home && nameKey(one.name) === nameKey(name));
      if (!sector) throw new ApiError(0, tr`There is no sector “${name}” yet, and making one needs a connection.`);
      home = sector.id;
    }
    return { id: await lightHere(user, galaxy, tree, { title: path.at(-1), sectorId: home }), isNew: true };
  }
  if (rest === '/today') {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
    const found = tree.stars.find((star) => star.title === today);
    if (found) return { id: found.id, isNew: false, carried: 0 };
    throw new ApiError(0, tr`The star of today is not there yet, and making it needs a connection. You can light a new star instead.`);
  }
  return undefined;
}
