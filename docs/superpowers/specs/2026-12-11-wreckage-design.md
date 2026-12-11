# Wreckage: deleted stars and sectors, restorable for 30 days

Item 1 of the roadmap of 11 December 2026. Approach B was chosen by the owner on 11 December 2026.

## Why

Today a delete is final: the star, its text and its whole history are gone for the whole crew, after one
question. One wrong click by any editor loses work. PRODUCT.md promises "nothing typed gets lost". Wreckage
makes a delete undoable for 30 days, without changing how the rest of the app sees a deleted star.

## Goals

- Deleting a star or a sector moves it to Wreckage instead of destroying it.
- A star in Wreckage is invisible everywhere else: tree, search, tags, Star Map, links, backlinks, export,
  Warp, today's star, history, the live connection, the counts on the list of galaxies.
- Links to a star in Wreckage behave exactly like links to a star that does not exist (dashed, "light it").
- A "Wreckage" page lists what was deleted, with Restore and Delete forever. Editors and owners only.
- Restoring a sector brings back the sector, its sub-sectors and the stars that were in it when it was deleted.
- Restoring brings back the same star: same id, text, history, tags and links. Old addresses work again.
- Items older than 30 days are removed for good by a job that runs every hour.
- The delete questions say "moves to Wreckage" instead of "cannot be undone".

## Non-goals

- An "Undo" button in the toast after deleting. (Possible later; Wreckage covers the need.)
- Wreckage for whole galaxies. Deleting a galaxy stays final, and takes its Wreckage with it.
- Emptying all of Wreckage at once, searching in it, or opening a star in Wreckage to read it.
- Viewers seeing Wreckage. They never see deleted content.

## Anti-goals (a failure even if it works)

- Text from Wreckage showing up anywhere outside the Wreckage page: search, map, export, tags, a backlink.
- A restore that silently points existing links somewhere else, or drops text, versions or stars.
- Typing from the last moment before a delete getting lost.

## Constraints

- Keep the "no email" rule, the CSP, the role checks in `src/access.js` and the live-connection checks.
- Existing tables and queries do not change. The database only gets new tables, created by `CREATE TABLE IF NOT
  EXISTS` like the rest of the schema, so an existing database picks them up on the next start.
- Every change to the tree still goes through `change()` in `src/tree.js`, so `keepLinks` keeps links on their star.
- Tests on temporary databases, `npm test` green, one commit for this item.

## Approaches

- **A. A deleted flag** (`deleted_at`, `deleted_by` on `stars` and `sectors`). Alters two existing tables and the
  unique-title indexes, and every one of about 45 queries in 9 files must skip flagged rows. Missing one leaks
  deleted text. Rejected for that risk.
- **B. Move deleted items into separate Wreckage tables** (chosen). A delete copies the rows into new tables, then
  deletes them exactly as today. Restoring inserts them again with their original ids. No existing query changes.
  The cost is a few cases on restore: a title that was taken meanwhile, or a sector that no longer exists.

## Design

### Data

Four new tables. A *wreck* is one delete: one star, or one sector with everything that was in it.

```
wrecks          id, galaxy_id → galaxies ON DELETE CASCADE, kind ('star' | 'sector'),
                name (title of the star or name of the sector), place_id (the sector it was in, or the parent
                sector; no foreign key, it can be gone), path (JSON list of sector names above it, for showing),
                stars (how many stars it holds), deleted_at, deleted_by → users ON DELETE SET NULL
wreck_sectors   wreck_id → wrecks ON DELETE CASCADE, id, parent_id, name, name_key      PRIMARY KEY (wreck_id, id)
wreck_stars     wreck_id → wrecks ON DELETE CASCADE, id, sector_id, title, title_key, doc, body,
                created_at, created_by, updated_at, updated_by                         PRIMARY KEY (wreck_id, id)
wreck_versions  wreck_id → wrecks ON DELETE CASCADE, id, star_id, title, body, reason, edited_by, saved_at
                                                                                       PRIMARY KEY (wreck_id, id)
```

Indexes: `wrecks(galaxy_id, id)` for the list, `wrecks(deleted_at)` for the purge.

The original ids can be used again on restore because `stars`, `sectors` and `star_versions` use AUTOINCREMENT:
SQLite never hands out those ids to anything else. A star cannot be in Wreckage twice, because it is no longer in
`stars` once it is there.

Links and tags are not copied. They come from the text, and `noteIndex.read()` makes them again on restore.

### Deleting (`src/tree.js`)

`deleteStar` and `deleteSector` keep their names and their API routes (`DELETE .../stars/:id` and
`.../sectors/:id`, 204), so the client and existing tests keep working. Each now:

1. Saves what was typed in the last moment: `docs.settle(galaxyId)`, *before* `docs.forget(...)`. Today `forget`
   runs first and throws that typing away, which was fine for a final delete but is not for Wreckage.
2. In one transaction inside `change()`: writes the wreck and copies the sector rows, star rows and versions into
   the wreck tables, then deletes the sector or star as today. `keepLinks` turns links to it into missing links.
3. Tells the live connections as today (`removed` → `gone`, and `tree`).

### Restoring (`tree.restore(galaxyId, userId, wreckId)`)

Inside `change()`, so links stay with their stars:

- **Where it goes.** The sector it was in (`place_id`) if that sector still exists in this galaxy, otherwise the
  top level. A restored sector that would end up deeper than 12 levels also goes to the top level.
- **Name taken.** When a star or sector with the same name is at that place now, the restored one gets a number:
  "Titan 2", the same rule as `freeName` in the client and the import. Only the restored top item can collide:
  everything inside a restored sector comes back under that sector, where nothing else is.
- **Star limit.** When the galaxy would go over 10,000 stars, the restore is refused with a message (400).
- It inserts the sectors (parents first), then the stars with their original ids, documents, texts and
  timestamps, then the versions with their original ids, then deletes the wreck.
- It runs `index.read()` for every restored star. `keepLinks` then points missing links that now resolve to a
  restored star at it, which "lights" them. As with a new star, a link that would move from another star to the
  restored one gets a longer text instead (`[[Moons/Titan]]`), so it keeps its star.
- The answer says what happened: `{ stars: [ids], sectorId, renamedTo: 'Titan 2' | null, isAtTop: boolean }`.

### Removing for good

- `DELETE .../wreckage/:wreck` deletes the wreck; the cascade takes its rows.
- `purgeWreckage()` deletes every wreck whose `deleted_at` is more than 30 days before `now()`. `createHelios`
  runs it at start and then every hour (`setInterval(...).unref()`, like the sun photograph), and returns it so
  tests can call it with an injected `now`.
- Deleting a galaxy removes its wrecks through the cascade on `galaxy_id`.

### API (`src/routes/wreckage.js`, mounted inside a galaxy, all `needs('editor')`)

```
GET    /api/galaxies/:g/wreckage                   newest first: id, kind, name, path, stars, deletedAt,
                                                   deletedBy (display name or null), expiresAt
POST   /api/galaxies/:g/wreckage/:wreck/restore    the answer above; 404 when it is gone already
DELETE /api/galaxies/:g/wreckage/:wreck            204; 404 when it is gone already
```

Viewers get 403 with the usual editor message, outsiders 404, as everywhere. The wreck id is checked to belong
to this galaxy. Restoring and deleting tell the galaxy `tree`, so open Wreckage pages and trees update.

### Pages (client)

- **Sidebar**: "Wreckage" in the bottom group with Crew and Settings, for editors and owners. New icon in
  `client/js/ui.js` on the 24px grid with a 1.75 stroke: a four-pointed star broken in two.
- **Warp to...**: "Wreckage" among the places, for editors and owners.
- **Wreckage page** (`/g/:id/wreckage`, `client/js/galaxy/wreckage.js`):

```
Wreckage
Deleted stars and sectors stay here for 30 days. After that they are gone for good.

  ✧ Titan                       in Planets / Saturn          [Restore] [Delete forever]
    Deleted by Sam, 2 hours ago. Gone in 29 days.
  ▭ Old ideas · 12 stars        at the top                   [Restore] [Delete forever]
    Deleted by you, yesterday. Gone in 28 days.
```

  "Delete forever" uses `confirmButton` (the question takes the place of the button). After a restore, a toast:
  "“Titan” is back.", or "“Titan” is back as “Titan 2”, because the title was taken.", or "… at the top,
  because its sector is gone.". Empty state: an unlit star, "Wreckage is empty", "Deleted stars and sectors wait
  here for 30 days."
- **Delete questions** (`workspace.js`):
  - star: "Delete “Titan”?" / "It moves to Wreckage, where editors can restore it for 30 days." / "Delete star"
  - sector: "Delete “Moons” and 4 stars?" / "They move to Wreckage, where editors can restore them for 30
    days." / "Delete sector and 4 stars"
  - toast afterwards: "“Titan” is in Wreckage."
- **Somebody else deletes the star you are in** (`star.js`, `history.js`): "“Titan” was moved to Wreckage."

### Tests (`test/wreckage.test.js`)

- A deleted star is in the list, and nowhere else: tree, `GET` star 404, search, tags, tagged, map, export,
  backlinks; links to it are missing.
- Restoring brings back the same id with its text, versions, tags and links; links to it are lit again; search
  finds it.
- A restored star whose title is taken gets a number; one whose sector is gone goes to the top.
- A deleted sector is one wreck with the count of its stars; restoring brings back its sub-sectors and stars with
  their ids.
- Delete forever removes it, and a second restore or delete gives 404.
- The purge removes wrecks older than 30 days and keeps younger ones (injected `now`).
- Viewers get 403 on all three routes, outsiders 404, and a wreck of another galaxy is 404.
- Text typed over the live connection just before the delete is in the wreck and comes back.
- Deleting the galaxy removes its wrecks.
- Existing tests keep passing unchanged.

### Documents to update

`HELIOS-overview.txt` (pages, roles table, limits: "Wreckage keeps items for 30 days"), `README.md` (what it
does), `docs/PLAN.md` (data model, decision: "A delete moves to Wreckage"), `DESIGN.md` (the new icon).

## Left to the builder

- The exact SQL, the names of functions and how the copy is split between `tree.js` and a new module.
- The icon's exact path, following DESIGN.md.
- Whether the purge also tells open Wreckage pages (it may; a stale row answers 404 and reloads anyway).
