import { MAX_CODE, PERMISSIONS, readHosts, readManifest } from '../shared/plugins.js';
import { MAX_NAME, nameKey } from '../shared/syntax.js';
import { MAX_TEMPLATE, MAX_TEMPLATE_NAME, MAX_TEMPLATES } from '../shared/templates.js';
import { THEME_KEYS } from '../shared/themes.js';
import { parentsFirst } from './backup-compare.js';
import { DETAILS, FILE_FORMAT, FILE_VERSION, historyPart, MAX_DETAILS, MAX_UNPACKED } from './backup-file.js';
import { cleanText, MAX_TEXT } from './docs.js';
import { MAX_PICTURE, PICTURE_NAME } from './pictures.js';
import { packageHash } from './plugins.js';
import { MAX_COMMENT, MAX_COMMENTS, MAX_QUOTE } from './routes/comments.js';
import { MAX_CONSTELLATION_STARS, MAX_CONSTELLATIONS } from './routes/map-views.js';
import { MAX_PLUGINS } from './routes/plugins.js';
import { MAX_CSS, MAX_STYLES } from './routes/styles.js';
import { isCss } from './theme-css.js';
import { MAX_DEPTH, MAX_STARS } from './tree.js';
import { HttpError } from './validate.js';
import { usable } from './vault.js';
import { openZip } from './zip-reader.js';

const MAX_HISTORY_PART = 64 * 1024 * 1024;
/** A picture that HELIOS made again can be larger than the 5 MB that somebody sent. */
const MAX_MADE = 8 * MAX_PICTURE;
const MAX_VERSIONS = 5000;
const REASONS = ['auto', 'manual', 'restore'];
const OTHER = 'This is not a backup of HELIOS. To bring in notes from another program, open a galaxy and choose Import in its settings.';
const NEWER = 'This backup was made by a newer version of HELIOS. Update this one first.';
const damaged = () => new HttpError(400, 'This backup is damaged or was changed, so it cannot be restored. Try an earlier one.');
/** Goes on only when it is so. */
const must = (isSo) => { if (!isSo) throw damaged(); };

const utf8 = new TextDecoder('utf-8', { fatal: true });
const wordsOf = (bytes) => {
  try {
    return utf8.decode(bytes);
  } catch {
    throw damaged();
  }
};
const json = (bytes) => {
  try {
    return JSON.parse(wordsOf(bytes));
  } catch {
    throw damaged();
  }
};
const listOf = (value, max) => {
  must(Array.isArray(value) && value.length <= max && value.every((one) => one !== null && typeof one === 'object'));
  return value;
};
const number = (value) => { must(Number.isSafeInteger(value) && value > 0); return value; };
/** A line of text, or null when there is none. */
const line = (value, max) => (typeof value === 'string' ? cleanText(value).replace(/\s+/g, ' ').trim().slice(0, max) || null : null);
const body = (value, max) => (typeof value === 'string' ? cleanText(value).trim().slice(0, max) || null : null);

/** A name that nothing else in `taken` has. Names that HELIOS wrote stay as they are. */
function freeName(value, taken) {
  const name = usable(typeof value === 'string' ? value : '');
  let free = name;
  for (let n = 2; taken.has(nameKey(free)); n += 1) free = `${name.slice(0, MAX_NAME - 6)} ${n}`;
  taken.add(nameKey(free));
  return free;
}

/**
 * Reads a backup from a file, to make a galaxy of. The file can come from anybody, so it is read as if somebody typed all of
 * it: what cannot be right is refused, and what is only not allowed here, such as a broken picture, is left out.
 * Returns what newGalaxies.make() wants, with `leftOut`, which fills while it is read, and close().
 */
export function readBackup(file, { userId, pictures, now, maxStars = MAX_STARS }) {
  const zip = openZip(file, { maxTotal: MAX_UNPACKED });
  try {
    return { ...contentsOf(zip, { userId, pictures, now, maxStars }), close: zip.close };
  } catch (error) {
    zip.close();
    throw error;
  }
}

function contentsOf(zip, { userId, pictures, now, maxStars }) {
  // Somebody can have unpacked it and packed it again, with the folder it was in.
  const details = zip.has(DETAILS) ? DETAILS : zip.names.find((name) => /^[^/]+\/backup\.json$/.test(name));
  if (!details) throw new HttpError(400, OTHER);
  const root = details.slice(0, -DETAILS.length);
  const found = json(zip.read(details, MAX_DETAILS));
  if (found?.format !== FILE_FORMAT) throw new HttpError(400, OTHER);
  if (!(found.version <= FILE_VERSION)) throw new HttpError(400, NEWER);

  const leftOut = [];
  const latest = now().toISOString();
  /** A moment, not later than now: what is in the future would be news for ever. */
  const moment = (value) => {
    const time = typeof value === 'string' ? Date.parse(value) : NaN;
    if (Number.isNaN(time) || time < 0) return null;
    const at = new Date(time).toISOString();
    return at < latest ? at : latest;
  };

  /* Sectors */

  const inSector = new Map([[null, new Set()]]); // sector → the names of the sectors in it
  const depths = new Map([[null, 0]]);
  const asFound = listOf(found.sectors, MAX_STARS).map(({ id, parent, name }) => ({ id: number(id), parent: parent === null ? null : number(parent), name }));
  must(new Set(asFound.map(({ id }) => id)).size === asFound.length);
  const sectors = parentsFirst(asFound).map((sector) => {
    inSector.set(sector.id, new Set());
    depths.set(sector.id, depths.get(sector.parent) + 1);
    must(depths.get(sector.id) <= MAX_DEPTH);
    return { ...sector, name: freeName(sector.name, inSector.get(sector.parent)) };
  });
  // One that is missing here is in a circle, or in a sector that is not there.
  must(sectors.length === asFound.length);

  /* Stars. Their texts are read when they are needed. */

  const starNames = new Map([[null, new Set()]]);
  if (Array.isArray(found.stars) && found.stars.length > maxStars) throw new HttpError(400, `A galaxy holds at most ${maxStars.toLocaleString('en')} stars.`);
  const stars = listOf(found.stars, maxStars).map((star) => {
    const sector = star.sector === null ? null : number(star.sector);
    must(inSector.has(sector) && typeof star.file === 'string' && zip.has(root + star.file));
    if (!starNames.has(sector)) starNames.set(sector, new Set());
    return { ...star, id: number(star.id), sector, title: freeName(star.title, starNames.get(sector)) };
  });
  const starIds = new Set(stars.map(({ id }) => id));
  must(starIds.size === stars.length);

  function commentsOf(list) {
    const threads = new Set();
    const kept = [];
    listOf(list, MAX_COMMENTS).forEach((one, place) => {
      const words = body(one.body, MAX_COMMENT);
      const isReply = one.parent !== null;
      // A reply to nothing goes with its thread.
      if (!words || (isReply && !threads.has(one.parent))) return;
      if (!isReply) threads.add(place);
      const createdAt = moment(one.createdAt) ?? latest;
      const resolvedAt = isReply ? null : moment(one.resolvedAt);
      kept.push({
        id: place, parent: isReply ? one.parent : null, body: words, quote: isReply ? null : body(one.quote, MAX_QUOTE), heading: isReply ? null : line(one.heading, 200),
        author: line(one.author, 80), authorName: null, createdAt, editedAt: moment(one.editedAt), resolvedAt, resolvedBy: null,
      });
    });
    return kept;
  }

  must(Number.isSafeInteger(found.history) && found.history >= 0 && found.history <= zip.names.length);
  /** The older texts, star by star, in the order of the stars. One part is in memory at a time. */
  function* history() {
    for (let part = 1; part <= found.history; part += 1) {
      for (const one of listOf(json(zip.read(root + historyPart(part), MAX_HISTORY_PART)), Infinity)) yield one;
    }
  }

  /* The rest */

  const template = (value) => { must(typeof value === 'string'); return cleanText(value).slice(0, MAX_TEMPLATE); };
  const named = (list, max, maxName) => {
    const taken = new Set();
    return listOf(list, Infinity).slice(0, max).map((one) => ({ ...one, name: line(one.name, maxName) }))
      .filter(({ name }) => name && !taken.has(nameKey(name)) && taken.add(nameKey(name)));
  };
  const periods = listOf(found.periods, 10).filter(({ period }, i, all) => ['week', 'month'].includes(period) && all.findIndex((one) => one.period === period) === i);

  const styles = [];
  for (const { kind, name, css, isOn } of listOf(found.styles, 1000)) {
    const called = line(name, 80) ?? 'Untitled';
    const isTaken = styles.some((one) => one.kind === kind && one.name.toLowerCase() === called.toLowerCase());
    const isFine = ['theme', 'snippet'].includes(kind) && typeof css === 'string' && css.length <= MAX_CSS && !isTaken && styles.length < MAX_STYLES;
    if (!isFine || !isCss(css)) leftOut.push(`the ${kind === 'theme' ? 'theme' : 'snippet'} “${called}”`);
    // One theme at a time.
    else styles.push({ kind, name: called, css: css.replaceAll('\0', ''), isOn: isOn === true && !(kind === 'theme' && styles.some((one) => one.kind === 'theme' && one.isOn)) });
  }
  const hasTheme = styles.some((one) => one.kind === 'theme' && one.isOn);

  const plugins = [];
  for (const { manifest, code, permissions, hosts } of listOf(found.plugins, 1000)) {
    try {
      if (typeof manifest !== 'string' || manifest.length > 20_000 || typeof code !== 'string' || !code.trim() || code.length > MAX_CODE) throw new Error('Too large.');
      const { isNamed, permissions: asked, hosts: its, ...about } = readManifest(manifest);
      if (plugins.some(({ key }) => key === about.key) || plugins.length >= MAX_PLUGINS) throw new Error('One too many.');
      const allowed = Object.keys(PERMISSIONS).filter((one) => permissions?.includes?.(one) && (!isNamed || asked.includes(one)));
      plugins.push({ ...about, manifest, code, hash: packageHash({ manifest, code }), permissions: allowed, hosts: allowed.includes('network') ? readHosts(isNamed ? its : hosts) : [] });
    } catch {
      leftOut.push(`the plugin ${plugins.length + 1}`);
    }
  }

  const shown = [...new Set(Array.isArray(found.pictures) ? found.pictures : [])].filter((name) => typeof name === 'string' && PICTURE_NAME.test(name));

  return {
    leftOut,
    name: line(found.name, 80) ?? 'Untitled',
    top: {
      theme: !hasTheme && THEME_KEYS.includes(found.theme) ? found.theme : null,
      sectors,
      stars: stars.length,
      daily: found.daily ? { template: template(found.daily.template), carryOver: found.daily.carryOver !== false } : null,
      periods: periods.map((one) => ({ period: one.period, template: template(one.template) })),
      templates: named(found.templates, MAX_TEMPLATES, MAX_TEMPLATE_NAME).map(({ name, body: words }) => ({ name, text: template(words) })),
      constellations: named(found.constellations, MAX_CONSTELLATIONS, 60).map(({ name, stars: ids }) => {
        must(Array.isArray(ids));
        return { name, stars: [...new Set(ids)].filter((id) => starIds.has(id)).slice(0, MAX_CONSTELLATION_STARS) };
      }).filter((one) => one.stars.length >= 2),
      styles,
      plugins,
    },
    /** Texts are in their place here, not behind a hash. */
    text: (words) => words,
    people: (name) => (typeof name === 'string' ? { name } : null),

    * stars() {
      const older = history();
      let next = older.next();
      for (const { file, comments, createdAt, createdBy, updatedAt, updatedBy, ...star } of stars) {
        const words = cleanText(wordsOf(zip.read(root + file, MAX_TEXT * 4)));
        must(words.length <= MAX_TEXT);
        const versions = [];
        for (; !next.done && next.value.star === star.id; next = older.next()) {
          const { title, reason, savedAt, editedBy, text: was } = next.value;
          must(typeof was === 'string' && was.length <= MAX_TEXT && versions.length < MAX_VERSIONS);
          versions.push({
            title: line(title, MAX_NAME) ?? star.title, reason: REASONS.includes(reason) ? reason : 'auto', savedAt: moment(savedAt) ?? latest,
            editedBy: (Array.isArray(editedBy) ? editedBy : []).slice(0, 50).map((one) => line(one, 80)).filter(Boolean), text: cleanText(was),
          });
        }
        const made = moment(createdAt) ?? latest;
        yield {
          id: star.id, sector: star.sector, title: star.title, text: words, versions, comments: commentsOf(comments),
          createdAt: made, createdBy: line(createdBy, 80), updatedAt: moment(updatedAt) ?? made, updatedBy: line(updatedBy, 80),
        };
      }
      // Older texts of a star that is not there, or in another order: then something is missing.
      must(next.done);
    },

    /** Each picture is made again, like one that somebody adds. */
    async addPictures(galaxyId) {
      for (const name of shown) {
        try {
          await pictures.restore(galaxyId, userId, name, zip.read(`${root}pictures/${name}`, MAX_MADE));
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          leftOut.push(`the picture ${name}`);
        }
      }
    },
  };
}
