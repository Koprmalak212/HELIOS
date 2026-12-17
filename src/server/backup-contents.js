import crypto from 'node:crypto';

// What a backup holds: the stars of a galaxy on shelves, and everything else on one page, the contents. Texts are
// handed to `keep`, which gives back their hash, so the same text is never written down twice.
//
// Not in a backup, on purpose: the crew, invites, tokens for scripts, webhooks and read-only links, because a backup
// must never give anybody access, and the settings of plugins, which can hold keys of other sites.

/** Stars on one shelf, by their number. One changed star is one new shelf. */
export const SHELF = 128;
export const CONTENTS_VERSION = 1;
export const shelfOf = (starId) => Math.floor(starId / SHELF);
export const hashOf = (text) => crypto.createHash('sha256').update(text).digest('base64url');

const PICTURES = /pictures\/([0-9a-f]{16}\.(?:png|jpg|gif|webp))/g;
/** The names of the pictures in a text, each once. */
export const picturesIn = (text) => (text.includes('pictures/') ? [...new Set([...text.matchAll(PICTURES)].map((match) => match[1]))] : []);

export function galaxyContents({ db }) {
  const galaxyOf = db.prepare('SELECT name, theme FROM galaxies WHERE id = ?');
  const shelves = db.prepare(`SELECT DISTINCT id / ${SHELF} FROM stars WHERE galaxy_id = ? ORDER BY 1`).pluck();
  const starsOn = db.prepare(`SELECT id, sector_id AS sector, title, body, created_at AS createdAt, created_by AS createdBy,
      updated_at AS updatedAt, updated_by AS updatedBy
    FROM stars WHERE galaxy_id = @galaxyId AND id >= @from AND id < @to ORDER BY id`);
  // Without the texts. Those are only read when their hash is not known yet: a version never changes.
  const versionsOn = db.prepare(`SELECT v.id, v.star_id AS star, v.title, v.reason, v.edited_by AS editedBy, v.saved_at AS savedAt
    FROM star_versions v JOIN stars s ON s.id = v.star_id WHERE s.galaxy_id = @galaxyId AND v.star_id >= @from AND v.star_id < @to ORDER BY v.star_id, v.id`);
  const versionText = db.prepare('SELECT body FROM star_versions WHERE id = ?').pluck();
  const commentsOn = db.prepare(`SELECT id, star_id AS star, parent_id AS parent, body, quote, heading, author_id AS author, author_name AS authorName,
      created_at AS createdAt, edited_at AS editedAt, resolved_at AS resolvedAt, resolved_by AS resolvedBy
    FROM comments WHERE galaxy_id = @galaxyId AND star_id >= @from AND star_id < @to ORDER BY star_id, id`);
  const sectors = db.prepare('SELECT id, parent_id AS parent, name FROM sectors WHERE galaxy_id = ? ORDER BY id');
  const daily = db.prepare('SELECT template, carry_over AS carryOver FROM daily_settings WHERE galaxy_id = ?');
  const periods = db.prepare('SELECT period, template FROM period_templates WHERE galaxy_id = ? ORDER BY period');
  const templates = db.prepare('SELECT name, body FROM templates WHERE galaxy_id = ? ORDER BY name_key');
  const constellations = db.prepare('SELECT name, stars FROM constellations WHERE galaxy_id = ? ORDER BY name_key');
  const styles = db.prepare('SELECT kind, name, css, is_on AS isOn FROM styles WHERE galaxy_id = ? ORDER BY kind, name COLLATE NOCASE');
  const plugins = db.prepare('SELECT key, name, version, author, about, permissions, hosts, manifest, code, hash FROM plugins WHERE galaxy_id = ? ORDER BY key');
  const pictures = db.prepare('SELECT name FROM pictures WHERE galaxy_id = ?').pluck();

  return {
    exists: (galaxyId) => Boolean(galaxyOf.get(galaxyId)),
    shelves: (galaxyId) => shelves.all(galaxyId),

    /**
     * The stars on one shelf, with their history and comments. `known` remembers versions: id → [hash, pictures].
     */
    shelf(galaxyId, key, known, keep) {
      const where = { galaxyId, from: key * SHELF, to: (key + 1) * SHELF };
      const versions = Map.groupBy(versionsOn.all(where), (version) => version.star);
      const comments = Map.groupBy(commentsOn.all(where), (comment) => comment.star);
      return starsOn.all(where).map(({ body, ...star }) => ({
        ...star,
        text: keep(body),
        pictures: picturesIn(body),
        versions: (versions.get(star.id) ?? []).map(({ star: of, editedBy, ...version }) => {
          if (!known.has(version.id)) {
            const text = versionText.get(version.id);
            known.set(version.id, [keep(text), picturesIn(text)]);
          }
          const [text, its] = known.get(version.id);
          return { ...version, editedBy: JSON.parse(editedBy), text, pictures: its };
        }),
        comments: (comments.get(star.id) ?? []).map(({ star: of, ...comment }) => comment),
      }));
    },

    /** Everything that is not on a star. */
    rest(galaxyId, keep) {
      const settings = daily.get(galaxyId);
      return {
        ...galaxyOf.get(galaxyId),
        sectors: sectors.all(galaxyId),
        daily: settings ? { template: keep(settings.template), carryOver: Boolean(settings.carryOver) } : null,
        periods: periods.all(galaxyId).map(({ period, template }) => ({ period, template: keep(template) })),
        templates: templates.all(galaxyId).map(({ name, body }) => ({ name, text: keep(body) })),
        constellations: constellations.all(galaxyId).map(({ name, stars }) => ({ name, stars: JSON.parse(stars) })),
        styles: styles.all(galaxyId).map(({ css, isOn, ...style }) => ({ ...style, css: keep(css), isOn: Boolean(isOn) })),
        plugins: plugins.all(galaxyId).map(({ permissions, hosts, manifest, code, ...plugin }) => ({
          ...plugin, permissions: JSON.parse(permissions), hosts: JSON.parse(hosts), manifest: JSON.parse(manifest), code: keep(code),
        })),
      };
    },

    pictures: (galaxyId) => pictures.all(galaxyId),
  };
}
