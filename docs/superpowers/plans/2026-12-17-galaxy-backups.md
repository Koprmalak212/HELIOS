# Galaxy Backups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Backups of a whole galaxy on the server (daily and by hand), comparing and putting back, deleted galaxies that can come back for 30 days, and a backup file that is kept up to date in a folder on the device.

**Architecture:** A backup is a list of hashes; each text is kept once, deflated, in `backup_pieces`. `backups.js` makes, keeps and removes them, `put-back.js` applies one to the galaxy, `new-galaxy.js` makes a galaxy from one, and `backup-file.js` writes and reads the zip. Deleted galaxies are marked with `deleted_at`, which the `reach` view leaves out. The browser writes the file with the File System Access API.

**Tech Stack:** Node 22+, Express 5, better-sqlite3, Yjs, fflate (writing zips), node:zlib (pieces, reading zips), sharp; vanilla JS client built by Vite; node:test, fake-indexeddb.

**Spec:** `docs/superpowers/specs/2026-12-17-galaxy-backups-design.md`

## Global Constraints

- No new dependency. No email. The content policy, role checks and same-origin check stay as they are.
- `SHELF = 128` stars; `DAILY_DAYS = 30`; `WEEKLY_DAYS = 365`; `BEFORE_DAYS = 30`; `MAX_MANUAL = 50`; `DELETED_DAYS = 30`; file at most 1 GB; device folder: look every 30 minutes, keep 5 days.
- Backups need `needs('editor')`; putting back a whole galaxy and removing a backup need `needs('owner')`; outsiders get the galaxy's 404.
- Never in a backup: crew, invites, tokens, webhooks, read-only links, settings of plugins. Never in the file either: email addresses and numbers of people.
- Texts only change through `docs.js`. A star with its old number comes back with its old document, or it gets a new number.
- Copy is calm and plain, as in `docs/DESIGN.md`. New words: backup, put back. No others.
- Work on `main`, commit by path, never `git add .`.

## Review Focus

1. Somebody is typing in a star while it is put back, or while its galaxy is deleted: what they typed is in History, or comes back with the galaxy. → Task 3 "text typed a moment before…", Task 1 "…typed just before the delete".
2. Names swapped since the backup (A is now B and B is A), or the name taken by a new star. → Task 3 "two stars that swapped names", "a name that is taken".
3. A backup file made by somebody who means harm: paths, sizes that lie, loops in the sectors, a picture that is none. → Task 5.
4. Put back twice in a row, or put back what is in Wreckage, then restore from Wreckage. → Task 3 "twice gives the same", "out of Wreckage".
5. The folder on the device is gone, full, or the connection breaks halfway. → Task 7 "a broken download leaves the old file".

---

### Task 1: Deleted galaxies come back

**Files:** Create `src/server/deleted-galaxies.js`, `test/deleted-galaxies.test.js`. Modify `src/server/db.js` (columns, `reach`), `routes/galaxies.js`, `routes/account.js`, `routes/clusters.js`, `app.js`, `scripts/seed.js`, `test/helpers.js`.

**Interfaces:** `deletedGalaxies({ db, docs, live, webhooks, now })` → `remove(galaxyId, userId)`, `list(userId) → [{ id, name, stars, deletedAt, deletedBy, expiresAt, cluster }]`, `restore(galaxyId, userId)`, `drop(galaxyId, userId)`, `purge() → number`, `leaveCluster(clusterId)`, `dropOwnerless()`. In `context` as `deleted`.

- [ ] Failing tests: a deleted galaxy is nowhere for anybody (list, its address 404, live connection ended, cluster page, search, inbox) and is in the list of its owners only; restoring brings back stars, history, pins, comments, crew and cluster; its invites, tokens, webhooks and read-only links are gone after a restore; what was typed just before the delete is there; after 30 days `purgeDeleted()` removes it with its pictures folder at the next clean; an editor, a viewer and an outsider get 404 on restore and drop; a cluster with only deleted galaxies can be deleted and its owners can still restore them; deleting an account removes deleted galaxies without another owner and is not refused because of one; the limit of 100 does not count deleted ones and is checked on restore.
- [ ] Implement, run `node --test test/deleted-galaxies.test.js test/clusters.test.js test/account.test.js`, then commit "Keep deleted galaxies for 30 days, for their owners".

### Task 2: Backups are made, kept and removed

**Files:** Create `src/server/backup-contents.js` (reads a galaxy into shelves), `src/server/backups.js`, `src/server/routes/backups.js`, `test/backups.test.js`. Modify `db.js`, `app.js` (hourly round, `makeBackups`), `pictures.js` (pictures a backup needs stay), `test/helpers.js`.

**Interfaces:**
- `galaxyContents({ db })` → `shelfKeys(galaxyId)`, `shelf(galaxyId, key, known: Map<versionId, hash>, keep: (text) → hash) → star[]`, `rest(galaxyId, keep) → object`, `pictures(galaxyId) → name[]`.
- `galaxyBackups({ db, docs, now })` → `make(galaxyId, { kind, name, userId }) → Promise<{ id, isNew }>`, `now(galaxyId) → Promise<opened>`, `list(galaxyId)`, `size(galaxyId)`, `find(galaxyId, id)`, `open(galaxyId, hash) → { top, stars(), star(id), text(hash) }`, `remove(galaxyId, id)`, `daily() → Promise<number>`, `inTurn(galaxyId, work)`.

- [ ] Failing tests: a backup by hand has its name, who and how many stars; the daily one is made once a day and not when nothing changed (then `seenAt` moves); an unchanged star adds no pieces; daily ones go after 30 days but one a week stays for a year, and the newest always stays; removing a backup removes its pieces and leaves those of others; a picture only a backup uses stays, and goes when the backup does; viewer 403, outsider 404, editor cannot remove; nothing from the anti-goals is in any piece; at most 50 by hand; a round that fails for one galaxy goes on with the next.
- [ ] Implement, test, commit "Back up every galaxy once a day, and by hand".

### Task 3: Compare and put back

**Files:** Create `src/server/backup-compare.js`, `src/server/put-back.js`, `test/put-back.test.js`. Modify `wreckage.js` (`takeOut(galaxyId, starId)`), `note-index.js` (`pointAll(galaxyId)`), `routes/backups.js`.

**Interfaces:**
- `compare(backup, now) → { stars: [{ id, kinds, title, path, sector, now: { id, title, path } | null }], parts: string[], counts }`, `matchStars(backup, now) → Map`.
- `putBack(galaxyId, userId, opened, { star | sector | all }) → { stars, renamed: [...], removed }`.

- [ ] Failing tests: every kind of difference, and a star in a renamed sector did not move; one star gets its text, name and place back, live, and its History has what it was; a deleted star comes out of Wreckage with its number, history, comments and pin; a star that is gone for good gets a new number, history and comments, and constellations follow; a sector comes back with its stars and leaves newer ones; the whole galaxy: newer stars in Wreckage, templates, constellations and looks as they were, comments kept; two stars that swapped names; a name that is taken gets a number; a sector moved into what was inside it; twice gives the same; undo with the backup that was made before; text typed a moment before is in History; links in other stars keep their star; an editor can put back a star but not everything; full galaxy and too deep are refused and change nothing.
- [ ] Implement, test, commit "Compare a backup with now, and put back a star, a sector or everything".

### Task 4: A backup as a new galaxy

**Files:** Create `src/server/new-galaxy.js`, `test/new-galaxy.test.js`. Modify `pictures.js` (`copy`), `db.js` (`comments.author_name`), `routes/comments.js`, `routes/backups.js`.

**Interfaces:** `newGalaxy(userId, { name, source, isOurs }) → Promise<{ id, leftOut }>` where `source` has `top`, `stars()`, `text(hash)` and `addPictures(galaxyId)`.

- [ ] Failing tests: stars, dates, history, comments, templates, constellations, looks and pictures are there, with new numbers; only the maker is in it; others are names as text; plugins are off and without settings; the original does not change; over 100 galaxies is refused; a failure halfway leaves nothing.
- [ ] Implement, test, commit "Open a backup as a new galaxy".

### Task 5: The file, out and in

**Files:** Create `src/server/backup-file.js` (writing), `src/server/backup-reader.js` (reading, checking), `src/server/zip-reader.js`, `test/backup-file.test.js`, `test/zip-reader.test.js`. Modify `pictures.js` (`restore(galaxyId, userId, name, bytes)`), `routes/backups.js`, `routes/galaxies.js` or a route of its own for `/galaxies/from-file`.

**Interfaces:** `writeBackup(opened, out, { people, pictures, index })`, `openZip(file) → { entries: Map, read(name, max) }`, `readBackup(file, { maxStars }) → source`.

- [ ] Failing tests: out and in gives the same galaxy; the notes are plain .md in folders; no email address, number of a person or secret anywhere in the file; `If-None-Match` gives 304 until something changes; a wrong size, checksum, path, loop, double name, unknown star in a constellation, broken picture, newer version, another zip, an empty and a too large upload: refused in plain words or left out, and nothing stays behind; a broken connection while it is sent gives no complete file.
- [ ] Implement, test, commit "Download a backup as a file, and restore one".

### Task 6: The pages

**Files:** Create `src/client/js/galaxy/backups.js`, `src/client/js/galaxy/backup.js`, `src/client/js/views/deleted.js`. Modify `workspace.js`, `warp.js`, `galaxy-settings.js`, `views/galaxies.js`, `galaxy/comments.js`, `galaxy/history.js` (share the diff), `ui.js` (icon), CSS.

- [ ] With Impeccable: the list, making one, comparing by sector, lines that differ, putting back with a question, a new galaxy, deleted galaxies, restoring a file with progress. Keyboard, phone, long lists, empty states.
- [ ] Build, try in the browser, commit "Add the pages for backups and deleted galaxies".

### Task 7: On this device

**Files:** Create `src/client/js/device/folder-backups.js`, `src/client/js/device/folder-card.js`, `test/folder-backups.test.js`. Modify `main.js`, `galaxy/backups.js`, `views/galaxies.js`.

**Interfaces:** `folderBackups({ store, fetch, locks, now })` → `isSupported`, `of(galaxyId)`, `choose(galaxy)`, `run(galaxyId, { isAsked })`, `runAll()`, `allow(galaxyId)`, `stop(galaxyId)`, `waiting()`, `on('changed')`.

- [ ] Failing tests with a folder in memory: the first file is written at once; nothing is written when nothing changed; one file a day; after five days the oldest one it made goes, and never another file; a broken download leaves the old file; no permission is remembered as waiting and asks again only on a press; a galaxy that is gone keeps its file; another account in the same browser does not see it; signing out does not forget it.
- [ ] Implement, test, try in Chrome with a real folder handle, commit "Keep a backup in a folder on this device".

### Task 8: Documents, speed and review

- [ ] Time a backup, a comparison and a put back with a galaxy of 14,000 stars (`npm run seed-stress` on a temporary database); no step may stop the server for longer than an import of that size does.
- [ ] Update `README.md`, `docs/HELIOS-overview.txt`, `docs/HELIOS-features.txt`, `docs/PLAN.md`, `docs/PRODUCT.md`, `docs/DESIGN.md`.
- [ ] `npm test`, `npm run build`, a review by a fresh reviewer, fixes, push to both repositories.
