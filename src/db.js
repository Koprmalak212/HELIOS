import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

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

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  time       TEXT,
  title      TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ics')),
  ics_uid    TEXT,  -- UID in the imported file, shared by all repeats of one event
  ics_key    TEXT,  -- identifies one occurrence, so importing again updates it
  created_at TEXT NOT NULL,
  UNIQUE (user_id, ics_key)
);
CREATE INDEX IF NOT EXISTS events_by_day ON events(user_id, date);

CREATE TABLE IF NOT EXISTS entries (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date           TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('morning', 'evening')),
  mood           INTEGER CHECK (mood BETWEEN 1 AND 5),
  energy         INTEGER CHECK (energy BETWEEN 1 AND 5),
  sleep_hours    REAL CHECK (sleep_hours BETWEEN 0 AND 24),
  intention      TEXT,
  rating         INTEGER CHECK (rating BETWEEN 1 AND 5),
  win            TEXT,
  title          TEXT,
  note           TEXT,
  intention_done TEXT CHECK (intention_done IN ('yes', 'partly', 'no')),
  event_id       INTEGER REFERENCES events(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (user_id, date, kind)
);
CREATE INDEX IF NOT EXISTS entries_by_event ON entries(event_id);

CREATE TABLE IF NOT EXISTS tags (
  id      INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name    TEXT NOT NULL,
  UNIQUE (user_id, name)
);

CREATE TABLE IF NOT EXISTS entry_tags (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  tag_id   INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (entry_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS entry_tags_by_tag ON entry_tags(tag_id);

CREATE TABLE IF NOT EXISTS links (
  from_entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  to_entry_id   INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  PRIMARY KEY (from_entry_id, to_entry_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS links_by_target ON links(to_entry_id);
`;

/** Lower case without accents, so a search for "cafe" also finds "Café". */
export function fold(text) {
  return text == null ? '' : String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.function('fold', { deterministic: true }, fold);
  db.exec(SCHEMA);
  return db;
}
