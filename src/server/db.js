import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { CREW_COLORS } from '../shared/colors.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  -- AUTOINCREMENT, so the id of a deleted account is never given to a new one
  -- while somebody still holds a session for it.
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  lat           REAL CHECK (lat BETWEEN -90 AND 90),
  lon           REAL CHECK (lon BETWEEN -180 AND 180),
  timezone      TEXT NOT NULL DEFAULT 'UTC',
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT PRIMARY KEY,
  data    TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);

CREATE TABLE IF NOT EXISTS galaxies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS crew (
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (galaxy_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS crew_by_user ON crew(user_id);

-- A cluster holds the galaxies of a group of people, as galaxies gather in clusters. Its owners own every
-- galaxy in it; each galaxy says which ranks below that may open it, and whether they may write.
CREATE TABLE IF NOT EXISTS clusters (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  about      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cluster_members (
  cluster_id INTEGER NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rank       TEXT NOT NULL CHECK (rank IN ('owner', 'manager', 'member')),
  joined_at  TEXT NOT NULL,
  PRIMARY KEY (cluster_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS cluster_members_by_user ON cluster_members(user_id);

CREATE TABLE IF NOT EXISTS cluster_invites (
  id         INTEGER PRIMARY KEY,
  token      TEXT NOT NULL UNIQUE,
  cluster_id INTEGER NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  rank       TEXT NOT NULL CHECK (rank IN ('manager', 'member')),
  invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cluster_invites_by_cluster ON cluster_invites(cluster_id);

CREATE TABLE IF NOT EXISTS invites (
  id         INTEGER PRIMARY KEY,
  token      TEXT NOT NULL UNIQUE,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invites_by_galaxy ON invites(galaxy_id);

-- *_key is the folded name that decides whether two names are the same.
CREATE TABLE IF NOT EXISTS sectors (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  parent_id INTEGER,
  name      TEXT NOT NULL,
  name_key  TEXT NOT NULL,
  UNIQUE (galaxy_id, id),
  -- With the galaxy in the key, a sector can never end up inside another galaxy's sector.
  FOREIGN KEY (galaxy_id, parent_id) REFERENCES sectors(galaxy_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS sectors_by_name ON sectors(galaxy_id, coalesce(parent_id, 0), name_key);
CREATE INDEX IF NOT EXISTS sectors_by_parent ON sectors(galaxy_id, parent_id);

CREATE TABLE IF NOT EXISTS stars (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  sector_id  INTEGER,
  title      TEXT NOT NULL,
  title_key  TEXT NOT NULL,
  doc        BLOB NOT NULL,            -- the Yjs document
  body       TEXT NOT NULL DEFAULT '', -- its text
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (galaxy_id, sector_id) REFERENCES sectors(galaxy_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS stars_by_title ON stars(galaxy_id, coalesce(sector_id, 0), title_key);
CREATE INDEX IF NOT EXISTS stars_by_sector ON stars(galaxy_id, sector_id);

-- Stars that were lit without a connection, by what the device called them: sent twice, they are still made once.
CREATE TABLE IF NOT EXISTS device_stars (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key     TEXT NOT NULL,
  star_id INTEGER NOT NULL REFERENCES stars(id) ON DELETE CASCADE,
  made_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS device_stars_by_star ON device_stars(star_id);

CREATE TABLE IF NOT EXISTS star_links (
  from_id INTEGER NOT NULL REFERENCES stars(id) ON DELETE CASCADE,
  target  TEXT NOT NULL,  -- folded, as in [[target]]
  to_id   INTEGER REFERENCES stars(id) ON DELETE SET NULL,
  PRIMARY KEY (from_id, target)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS star_links_by_target ON star_links(to_id);

CREATE TABLE IF NOT EXISTS star_tags (
  star_id  INTEGER NOT NULL REFERENCES stars(id) ON DELETE CASCADE,
  tag      TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (star_id, tag)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS star_versions (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  star_id   INTEGER NOT NULL REFERENCES stars(id) ON DELETE CASCADE,
  title     TEXT NOT NULL,
  body      TEXT NOT NULL,
  reason    TEXT NOT NULL CHECK (reason IN ('auto', 'manual', 'restore')),
  edited_by TEXT NOT NULL,  -- JSON list of user ids
  saved_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS star_versions_by_star ON star_versions(star_id, id);

-- Wreckage: what was deleted, for 30 days. A wreck is one delete: a star, or a sector with all that was in it.
-- The rows keep their ids, which AUTOINCREMENT never hands out again, so a restore brings back the same star.
CREATE TABLE IF NOT EXISTS wrecks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('star', 'sector')),
  name       TEXT NOT NULL,
  place_id   INTEGER,          -- the sector it was in; it can be gone, so no foreign key
  path       TEXT NOT NULL,    -- JSON list of the names of the sectors above it
  stars      INTEGER NOT NULL,
  deleted_at TEXT NOT NULL,
  deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS wrecks_by_galaxy ON wrecks(galaxy_id, id);
CREATE INDEX IF NOT EXISTS wrecks_by_age ON wrecks(deleted_at);

CREATE TABLE IF NOT EXISTS wreck_sectors (
  wreck_id  INTEGER NOT NULL REFERENCES wrecks(id) ON DELETE CASCADE,
  id        INTEGER NOT NULL,
  parent_id INTEGER,
  name      TEXT NOT NULL,
  name_key  TEXT NOT NULL,
  PRIMARY KEY (wreck_id, id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS wreck_stars (
  wreck_id   INTEGER NOT NULL REFERENCES wrecks(id) ON DELETE CASCADE,
  id         INTEGER NOT NULL,
  sector_id  INTEGER,
  title      TEXT NOT NULL,
  title_key  TEXT NOT NULL,
  doc        BLOB NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by INTEGER,
  updated_at TEXT NOT NULL,
  updated_by INTEGER,
  PRIMARY KEY (wreck_id, id)
);

-- The links from the stars in a wreck, and the links to them from other stars ('in'). For those, after_id is
-- where the delete made them lead, so a restore can tell whether somebody has changed them since.
CREATE TABLE IF NOT EXISTS wreck_links (
  wreck_id INTEGER NOT NULL REFERENCES wrecks(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL CHECK (kind IN ('out', 'in')),
  from_id  INTEGER NOT NULL,
  target   TEXT NOT NULL,
  to_id    INTEGER,
  after_id INTEGER,
  PRIMARY KEY (wreck_id, from_id, target)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS wreck_versions (
  wreck_id  INTEGER NOT NULL REFERENCES wrecks(id) ON DELETE CASCADE,
  id        INTEGER NOT NULL,
  star_id   INTEGER NOT NULL,
  title     TEXT NOT NULL,
  body      TEXT NOT NULL,
  reason    TEXT NOT NULL,
  edited_by TEXT NOT NULL,
  saved_at  TEXT NOT NULL,
  PRIMARY KEY (wreck_id, id)
);

-- A star someone keeps at hand in the sidebar. star_id has no foreign key on purpose: while the star is in
-- Wreckage the pin waits, and a restore (which keeps the id) brings it back. Wreckage removes pins of
-- stars that are gone for good.
CREATE TABLE IF NOT EXISTS pins (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  star_id    INTEGER NOT NULL,
  pinned_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, galaxy_id, star_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS pins_by_star ON pins(star_id);
CREATE INDEX IF NOT EXISTS wreck_stars_by_id ON wreck_stars(id);

-- A comment on a star: a thread, or a reply in one (parent_id). star_id has no foreign key, so comments wait with their
-- star in Wreckage. quote and heading say what a thread is about; the text can change, so they are kept as text.
CREATE TABLE IF NOT EXISTS comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id   INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  star_id     INTEGER NOT NULL,
  parent_id   INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  quote       TEXT,
  heading     TEXT,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  edited_at   TEXT,
  resolved_at TEXT,
  resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS comments_by_star ON comments(star_id, id);
CREATE INDEX IF NOT EXISTS comments_by_parent ON comments(parent_id);

-- Who reacted to a comment, and with which of src/shared/reactions.js. Not in backups: they go with the comment.
CREATE TABLE IF NOT EXISTS comment_reactions (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (comment_id, user_id, reaction)
) WITHOUT ROWID;

-- What somebody's inbox holds: a mention of them, or a reply to their thread.
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('mention', 'reply')),
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  read_at    TEXT
);
CREATE INDEX IF NOT EXISTS notifications_by_user ON notifications(user_id, id);
CREATE INDEX IF NOT EXISTS notifications_by_comment ON notifications(comment_id);

-- A picture in a galaxy. The file is in the data folder, as pictures/<galaxy id>/<name>. The name is the start of
-- the hash of the file HELIOS made; source_hash is that of the file as it was sent, so the same picture is kept once.
-- A view of the Star Map that somebody saved for themselves: the filters, the star in the centre and where they looked.
CREATE TABLE IF NOT EXISTS map_views (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  name_key  TEXT NOT NULL,
  state     TEXT NOT NULL,  -- JSON, checked when it is saved
  saved_at  TEXT NOT NULL,
  UNIQUE (user_id, galaxy_id, name_key)
);

-- The same for the properties page: a table or a board, with its columns, order and filters.
CREATE TABLE IF NOT EXISTS property_views (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  name_key  TEXT NOT NULL,
  state     TEXT NOT NULL,  -- JSON, checked when it is saved
  saved_at  TEXT NOT NULL,
  UNIQUE (user_id, galaxy_id, name_key)
);

-- A named line through stars on the Star Map, for the whole crew. The stars are a JSON list of ids, in order; one in
-- Wreckage is left out until it comes back.
CREATE TABLE IF NOT EXISTS constellations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  stars      TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (galaxy_id, name_key)
);

-- How new daily stars start in a galaxy: the template, and whether the unticked tasks of the last one come along.
CREATE TABLE IF NOT EXISTS daily_settings (
  galaxy_id  INTEGER PRIMARY KEY REFERENCES galaxies(id) ON DELETE CASCADE,
  template   TEXT NOT NULL DEFAULT '',
  carry_over INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT
);
-- The same for the stars of weeks and months. Without a row they start as in src/shared/periods.js.
CREATE TABLE IF NOT EXISTS period_templates (
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  period     TEXT NOT NULL CHECK (period IN ('week', 'month')),
  template   TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (galaxy_id, period)
) WITHOUT ROWID;
-- Templates with a name, to start any star with or to put in one.
CREATE TABLE IF NOT EXISTS templates (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  body       TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (galaxy_id, name_key)
);

-- Reminders for tasks. A task is a line in a note, so it is known by its star and its words, without its day: the day
-- can change. A galaxy in reminder_galaxies gives one for every task that is due from that day on. Like pins, they wait
-- while their star is in Wreckage.
CREATE TABLE IF NOT EXISTS reminders (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id   INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  star_id     INTEGER NOT NULL,
  words       TEXT NOT NULL,
  line        INTEGER NOT NULL,
  days_before INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, star_id, words)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS reminders_by_star ON reminders(star_id);
CREATE TABLE IF NOT EXISTS reminder_galaxies (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  since     TEXT NOT NULL,
  PRIMARY KEY (user_id, galaxy_id)
) WITHOUT ROWID;
-- Which reminders somebody has seen in the inbox. With another day it is a new one. star_id is 0 for a task in a daily
-- star, which is in another star the next day. They go a month after their day.
CREATE TABLE IF NOT EXISTS reminders_read (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  star_id   INTEGER NOT NULL,
  words     TEXT NOT NULL,
  due       TEXT NOT NULL,
  read_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, star_id, words, due)
) WITHOUT ROWID;

-- A read-only link to one star or one sector, made by an owner. Like pins, it waits while its star or sector is in
-- Wreckage, and goes when that is deleted for good.
CREATE TABLE IF NOT EXISTS public_links (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  token      TEXT NOT NULL UNIQUE,
  galaxy_id  INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  star_id    INTEGER,
  sector_id  INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  CHECK ((star_id IS NULL) <> (sector_id IS NULL))
);
CREATE INDEX IF NOT EXISTS public_links_by_galaxy ON public_links(galaxy_id);

-- When somebody was last in a galaxy. "since" is where "Since you were last here" starts: the end of the visit before.
CREATE TABLE IF NOT EXISTS visits (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  since     TEXT NOT NULL,
  seen_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, galaxy_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS visits_by_galaxy ON visits(galaxy_id);
CREATE INDEX IF NOT EXISTS stars_by_change ON stars(galaxy_id, updated_at);

CREATE TABLE IF NOT EXISTS pictures (
  galaxy_id   INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  hash        TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  type        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  width       INTEGER NOT NULL,  -- 0 for a file that is not a picture
  height      INTEGER NOT NULL,
  added_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at    TEXT NOT NULL,
  PRIMARY KEY (galaxy_id, name)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS pictures_by_source ON pictures(galaxy_id, source_hash);
CREATE INDEX IF NOT EXISTS pictures_by_age ON pictures(added_at);

-- A link to choose a new password, made on the server with "npm run reset-link". Only a hash of it is kept.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS password_resets_by_user ON password_resets(user_id);

-- The recovery codes of two-step sign-in, as SHA-256 hashes: see two-step.js. Each works once.
CREATE TABLE IF NOT EXISTS two_step_recovery (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  PRIMARY KEY (user_id, code_hash)
) WITHOUT ROWID;

-- Browsers that show notifications, one row each: see push.js. Only the address that their push service gave, tied
-- to the session that turned it on, so signing out ends it. shown_through is the last notification it has shown.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint      TEXT PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sid           TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  shown_through INTEGER NOT NULL DEFAULT 0,
  test_at       TEXT
);
CREATE INDEX IF NOT EXISTS push_subscriptions_by_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS push_subscriptions_by_session ON push_subscriptions(sid);

-- Choices for HELIOS as a whole, which admirals make on the Bridge: see server-settings.js.
CREATE TABLE IF NOT EXISTS server_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

-- What captains and admirals did on the Bridge, and admirals to HELIOS itself. The names are kept as they were, so an
-- entry still says who it was about once the account is gone. Never a password, a code or a link.
CREATE TABLE IF NOT EXISTS admin_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name  TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_name TEXT,
  detail      TEXT
);
CREATE INDEX IF NOT EXISTS admin_log_by_time ON admin_log(at);

-- Tokens for scripts: one person, one galaxy. Only a hash of the token is kept.
CREATE TABLE IF NOT EXISTS api_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash   TEXT NOT NULL UNIQUE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  galaxy_id    INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  access       TEXT NOT NULL CHECK (access IN ('read', 'write')),
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  expires_at   TEXT
);
CREATE INDEX IF NOT EXISTS api_tokens_by_user ON api_tokens(user_id);
CREATE INDEX IF NOT EXISTS api_tokens_by_galaxy ON api_tokens(galaxy_id, user_id);

-- Where a galaxy's owners want to hear about changes. The secret signs each delivery, so it is kept as it is.
CREATE TABLE IF NOT EXISTS webhooks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id   INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  secret      TEXT NOT NULL,
  is_active   INTEGER NOT NULL DEFAULT 1,
  failures    INTEGER NOT NULL DEFAULT 0,
  last_status INTEGER,
  last_error  TEXT,
  last_at     TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS webhooks_by_galaxy ON webhooks(galaxy_id);

-- Themes and css snippets that the owners of a galaxy added. The css is kept as it came; theme-css.js makes what is served.
CREATE TABLE IF NOT EXISTS styles (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('theme', 'snippet')),
  name      TEXT NOT NULL,
  css       TEXT NOT NULL,
  hash      TEXT NOT NULL,              -- sha-256 of the css
  is_on     INTEGER NOT NULL DEFAULT 1, -- one theme at a time
  added_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS styles_by_name ON styles(galaxy_id, kind, name COLLATE NOCASE);

-- Plugins that owners installed, of a galaxy or of a cluster and all its galaxies. The version stays until an owner
-- installs another one, and the hash of the package is compared each time the code is handed out.
CREATE TABLE IF NOT EXISTS plugins (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id   INTEGER REFERENCES galaxies(id) ON DELETE CASCADE,
  cluster_id  INTEGER REFERENCES clusters(id) ON DELETE CASCADE,
  key         TEXT NOT NULL,              -- the id in its manifest
  name        TEXT NOT NULL,
  version     TEXT NOT NULL,
  author      TEXT NOT NULL,
  about       TEXT NOT NULL,
  permissions TEXT NOT NULL,              -- what the owner allowed, as JSON
  hosts       TEXT NOT NULL DEFAULT '[]', -- the sites it may reach, as JSON
  manifest    TEXT NOT NULL,
  code        TEXT NOT NULL,
  hash        TEXT NOT NULL,
  settings    TEXT NOT NULL DEFAULT 'null',
  is_on       INTEGER NOT NULL DEFAULT 1,
  added_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at    TEXT NOT NULL,
  CHECK ((galaxy_id IS NULL) <> (cluster_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS plugins_by_galaxy ON plugins(galaxy_id, key) WHERE galaxy_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS plugins_by_cluster ON plugins(cluster_id, key) WHERE cluster_id IS NOT NULL;

-- Backups of a whole galaxy: see backups.js. "contents" is the hash of the piece that lists everything in it. seen_at is
-- until when nothing had changed: a day without changes moves it, and makes no new backup.
CREATE TABLE IF NOT EXISTS backups (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('auto', 'manual', 'before')),
  name      TEXT,
  reason    TEXT,  -- of one made before: 'replace' before a find and replace, else empty for putting a backup back
  contents  TEXT NOT NULL,
  stars     INTEGER NOT NULL,
  made_at   TEXT NOT NULL,
  made_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  seen_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS backups_by_galaxy ON backups(galaxy_id, id);
-- Texts, shelves of stars and contents, deflated, each once under its hash.
CREATE TABLE IF NOT EXISTS backup_pieces (
  id        INTEGER PRIMARY KEY,
  galaxy_id INTEGER NOT NULL REFERENCES galaxies(id) ON DELETE CASCADE,
  hash      TEXT NOT NULL,
  data      BLOB NOT NULL,
  UNIQUE (galaxy_id, hash)
);
-- The pictures a backup needs. Their files stay where they are, also when no star uses them any more.
CREATE TABLE IF NOT EXISTS backup_pictures (
  galaxy_id INTEGER NOT NULL,
  name      TEXT NOT NULL,
  backup_id INTEGER NOT NULL REFERENCES backups(id) ON DELETE CASCADE,
  PRIMARY KEY (galaxy_id, name, backup_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS backup_pictures_by_backup ON backup_pictures(backup_id);

CREATE VIRTUAL TABLE IF NOT EXISTS star_search USING fts5(
  title, body, content='stars', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS stars_added AFTER INSERT ON stars BEGIN
  INSERT INTO star_search(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE TRIGGER IF NOT EXISTS stars_removed AFTER DELETE ON stars BEGIN
  INSERT INTO star_search(star_search, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;
CREATE TRIGGER IF NOT EXISTS stars_changed AFTER UPDATE OF title, body ON stars BEGIN
  INSERT INTO star_search(star_search, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
  INSERT INTO star_search(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
`;

/**
 * Everybody who can open a galaxy, with how far they may go: 3 owner, 2 editor, 1 viewer. A person can be in
 * it twice, in its crew and through its cluster; the highest counts. Nobody can open a galaxy that was deleted, see
 * deleted-galaxies.js. Made again each start, so it follows the code.
 */
const REACH = `
DROP VIEW IF EXISTS reach;
CREATE VIEW reach AS
  SELECT c.galaxy_id, c.user_id, CASE c.role WHEN 'owner' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END AS rank, NULL AS cluster_rank
  FROM crew c JOIN galaxies g ON g.id = c.galaxy_id WHERE g.deleted_at IS NULL
  UNION ALL
  SELECT g.id, m.user_id, CASE WHEN m.rank = 'owner' THEN 3 WHEN g.cluster_role = 'editor' THEN 2 ELSE 1 END, m.rank
  FROM galaxies g JOIN cluster_members m ON m.cluster_id = g.cluster_id
  WHERE g.deleted_at IS NULL AND (m.rank = 'owner' OR g.open_to = 'member' OR (g.open_to = 'manager' AND m.rank = 'manager'));
CREATE INDEX IF NOT EXISTS galaxies_by_cluster ON galaxies(cluster_id);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.transaction(() => {
    db.exec(SCHEMA);
    // Galaxies from before clusters belong to the people in their crew.
    if (!db.pragma('table_info(galaxies)').some((column) => column.name === 'cluster_id')) {
      db.exec(`ALTER TABLE galaxies ADD COLUMN cluster_id INTEGER REFERENCES clusters(id);
        ALTER TABLE galaxies ADD COLUMN open_to TEXT NOT NULL DEFAULT 'member' CHECK (open_to IN ('member', 'manager', 'owner'));
        ALTER TABLE galaxies ADD COLUMN cluster_role TEXT NOT NULL DEFAULT 'editor' CHECK (cluster_role IN ('viewer', 'editor'));`);
    }
    // Before the view, which asks for it.
    const has = (table, name) => db.pragma(`table_info(${table})`).some((column) => column.name === name);
    if (!has('galaxies', 'deleted_at')) db.exec('ALTER TABLE galaxies ADD COLUMN deleted_at TEXT');
    if (!has('galaxies', 'deleted_by')) db.exec('ALTER TABLE galaxies ADD COLUMN deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL');
    // The first number of a star that was put back from a backup with a new one, so that its backups know it again.
    for (const table of ['stars', 'wreck_stars']) if (!has(table, 'origin')) db.exec(`ALTER TABLE ${table} ADD COLUMN origin INTEGER`);
    // Who wrote a comment that came from a backup of another galaxy, where they are not somebody to point at.
    if (!has('comments', 'author_name')) db.exec('ALTER TABLE comments ADD COLUMN author_name TEXT');
    db.exec(REACH);
    // Accounts from the time of the journal have no colour yet.
    if (!db.pragma('table_info(users)').some((column) => column.name === 'color')) {
      db.exec('ALTER TABLE users ADD COLUMN color TEXT');
      const give = db.prepare('UPDATE users SET color = ? WHERE id % ? = ?');
      CREW_COLORS.forEach((color, i) => give.run(color, CREW_COLORS.length, i));
    }
    // The name of somebody's profile picture: see profile-pictures.js. Empty is their initials.
    if (!db.pragma('table_info(users)').some((column) => column.name === 'picture')) db.exec('ALTER TABLE users ADD COLUMN picture TEXT');
    // What somebody may do in HELIOS as a whole, apart from galaxies and clusters: see ACCOUNT_TYPES in accounts.js.
    if (!has('users', 'account_type')) {
      db.exec("ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'user' CHECK (account_type IN ('user', 'admin', 'superadmin'))");
    }
    // When an admin locked the account. A locked account cannot sign in, and its sessions and tokens do not work.
    if (!has('users', 'locked_at')) db.exec('ALTER TABLE users ADD COLUMN locked_at TEXT');
    // Two-step sign-in (two-step.js): the secret of the authenticator app, empty while it is off, and the step of the
    // code that was accepted last, so that no code is accepted twice.
    if (!has('users', 'two_step_secret')) db.exec('ALTER TABLE users ADD COLUMN two_step_secret TEXT; ALTER TABLE users ADD COLUMN two_step_step INTEGER;');
    // The language of HELIOS for this person: 'en' or 'nl', or NULL for that of their browser.
    if (!has('users', 'language')) db.exec('ALTER TABLE users ADD COLUMN language TEXT');
    if (!has('backups', 'reason')) db.exec('ALTER TABLE backups ADD COLUMN reason TEXT');
    // One of src/shared/themes.js. Of a cluster and a galaxy it is empty until an owner chooses one.
    for (const [table, kind] of [['users', "TEXT NOT NULL DEFAULT 'helios'"], ['clusters', 'TEXT'], ['galaxies', 'TEXT']]) {
      if (!db.pragma(`table_info(${table})`).some((column) => column.name === 'theme')) db.exec(`ALTER TABLE ${table} ADD COLUMN theme ${kind}`);
    }
  })();
  return db;
}
