# HELIOS: plan

A place to write markdown notes together. Notes are stars, projects are galaxies, and the links
between notes form constellations. Until 10 December 2026 HELIOS was a mood journal; its accounts,
settings, sky and sun stay, and the journal goes.

| Word | Means |
|---|---|
| Galaxy | a project that holds notes |
| Sector | a folder in a galaxy, can hold other sectors |
| Star | a markdown note |
| Crew | the members of a galaxy: owner, editor or viewer |
| Star Map | the map of all stars and their links |

## Build order

1. **Galaxies, crew, permissions**: Vite front end, roles, invite links, the journal removed
2. **Stars**: tree of sectors and stars, markdown editor and preview
3. **Links**: `[[links]]`, backlinks, `#tags`, search, "Warp to…", daily star
4. **Together**: live editing with Yjs, cursors, who is online
5. **Star Map**: galaxy view, then orbit view
6. **History**: versions and restoring
7. **Import and export**: zip or folder of .md files
8. **Seed, README, review**

Each step is run, tested and committed before the next one starts.

## Data model

```
users        email, password_hash, display_name, color, lat, lon, timezone
sessions     express-session
galaxies     name
crew         galaxy, user, role (owner | editor | viewer)
invites      token, galaxy, email, role (editor | viewer), expires, used by
sectors      galaxy, parent sector, name
stars        galaxy, sector, title, doc (Yjs state), body (its text), updated by, origin (its first number, when a backup
             brought it back under a new one)
star_links   from star, target as written, to star (empty while there is none)
star_tags    star, tag, position
star_versions  star, title, body, saved at, edited by, reason
star_search  full-text index (FTS5) on title and body
wrecks       galaxy, kind (star | sector), name, place, path, stars, deleted at, deleted by
wreck_sectors, wreck_stars, wreck_links, wreck_versions
             the rows of a deleted star or sector, as they were, until it is restored or purged
backups      galaxy, kind (auto | manual | before), name, contents (hash), stars, made at, made by, seen at (until when
             nothing had changed)
backup_pieces  galaxy, hash, data: texts, shelves of 128 stars, and contents, each once
backup_pictures  galaxy, picture, backup: so that a picture a backup needs stays
password_resets  hash of a reset link, user, expires (made with npm run reset-link)
pins         user, galaxy, star, pinned at
pictures     galaxy, file name (hash), type, size, added by (the files are in data/pictures)
comments     galaxy, star, parent, author, text, the text and heading it is about, resolved
notifications  user, galaxy, kind (mention | reply), comment, read
visits       user, galaxy, since, seen at
public_links token, galaxy, star or sector (read-only links)
map_views    user, galaxy, name, view (saved views of the Star Map)
constellations  galaxy, name, stars
daily_settings  galaxy, template, carry over
api_tokens   hash of a token for scripts, user, galaxy, access (read | write), last used, expires
webhooks     galaxy, url, secret, on, failures, last status, added by
device_stars  user, key (what a device calls a star that was lit offline), star, so that it is made once
```

`body`, `star_links`, `star_tags` and `star_search` are derived from `doc`. A star's sector must be in the
star's own galaxy, and the database enforces that. The tables of the journal (`entries`, `events`,
`tags`, `links`, `entry_tags`) are no longer read, but an existing database keeps them.

## File structure

```
src/
  server/
    server.js          starts everything on localhost:3000
    app.js             createHelios(): web server, API and live connections (used by tests)
    db.js              opens SQLite and creates the schema
    access.js          who may do what in which galaxy, for the API and for live connections
    docs.js            the Yjs documents: loading, editing, saving, snapshots
    note-index.js      links, tags and where each [[link]] goes
    tree.js            creating, renaming, moving and deleting sectors and stars
    live.js            the WebSocket: editing together and who is online
    vault.js           zip files in and out
    wreckage.js, deleted-galaxies.js  what was deleted, until it is restored or gone for good
    backups.js, backup-*.js  backups of a whole galaxy: what is in them, comparing, and as a file
    put-back.js, new-galaxy.js  putting a backup back, or opening it as a new galaxy
    routes/            the API, one file per subject
  shared/              used by the server and the browser
    syntax.js          the grammar of [[links]], #tags and titles
    resolver.js        which star a [[link]] leads to
    frames.js          the binary messages of the live connection
    colors.js          colours of people and of groups on the map
    markdown.js        markdown to a tree of allowed elements
    formula.js         reads formulas into functions, without running anything that was typed
    calc.js, sums.js   the calculator in a note: names, functions and answers, from its first line to its last
    graph.js, chart.js what a graph and a chart are made of
  client/              built by Vite into dist/
    index.html, css/
    public/            star catalogues, timezone places, sun photograph
    js/                router, API client, sky and sun
    js/views/          sign in, galaxies, settings, joining, admin
    js/galaxy/         everything inside a galaxy: tree, editor, live connection, Star Map
    js/device/         galaxies that are kept on a device, for working offline, and backups in a folder; only loaded when
                       somebody asked for that
scripts/seed.js      two demo users who share the galaxies Solar System (seed-notes.js) and Math Display (math-display/),
                     and a super admin for the admin page
scripts/account-type.js  makes an account a user, an admin or a super admin
scripts/seed-stress.js  a galaxy of 14,401 stars from the Minecraft Wiki, for trying HELIOS under load
scripts/wikitext.js  turns MediaWiki markup into markdown, for the galaxy above
scripts/make-sky.js  the stars, the gas and the Milky Way behind the pages, from NASA's catalogues; it runs once, and what it makes is kept
test/                node --test, each run on its own temporary database
```

## Decisions

- **An answer is never in the text.** A note is read from top to bottom for lines such as `a = 2` and `a + 3 =`, on the page, in
  the editor and on the server, and the answers are drawn after them. So everybody sees the same, two people cannot write two
  answers at once, and an export has only what was typed. A slider does change the text: it replaces the number after `a =`.
  A line counts only when all of it is a formula with names that have a meaning, so ordinary text stays text.
- **The server's Yjs document is the only source of a note's text.** Importing, renaming a link and restoring
  a version are edits to that document, so they reach everybody who has it open. The browser never
  fills an empty document, because two browsers doing that would double the text.
- **One live connection per tab and galaxy.** For every message the server checks again that the session is
  valid, that the user is in the crew, that the star is in that galaxy, and for a change that the user
  may edit. Names and colours come from the account, not from the message.
- **Outsiders get "not found"**, the same answer as for a galaxy that does not exist.
- **An invite link works once, for seven days, and for whoever opens it.** The email address is only a label:
  HELIOS does not verify addresses, so binding a link to one would not make it safer. An invite never
  makes somebody an owner, and a galaxy always keeps at least one owner.
- **Links keep pointing at the same star.** When a rename, move or new star would change where a `[[link]]` goes,
  the link's text is changed instead.
- **Titles follow Obsidian's rules for file names**, so an export is lossless. A title is unique within its
  sector. `[[Title]]` prefers a star in the same sector, then the one highest in the tree.
- **Markdown never becomes an HTML string.** It is parsed to a tree of allowed elements, and the page is built
  from that. HTML in a note shows as text, and pictures from other sites show as links, because loading them would
  tell that site who reads the note.
- **The history never loses a text.** Restoring keeps the text of now first, and the first change to an imported
  note keeps the note as it came in.
- **An import only adds.** A note that is already there with the same text is skipped, and one whose title is taken gets a
  number.
- **A delete moves to Wreckage for 30 days.** Deleting a sector takes what is in it along, after a question that
  says how many stars that is. The rows move to their own tables, so the tables of the live galaxy, the search and
  the Star Map never have to leave deleted rows out. A restore puts them back with their old ids, and links come
  back only where nothing else took their place in the meantime.
- **A deleted galaxy is only marked, for 30 days.** Everybody reaches a galaxy through one view, `reach`, which leaves marked
  galaxies out, so one line hides it everywhere. What gives others access goes at once: invites, read-only links, tokens for
  scripts and webhooks. Removing it for good goes in turns, because a large galaxy would stop the server for seconds.
- **A backup is a list of hashes.** Texts and shelves of 128 stars are stored once per galaxy, under the hash of what is in them.
  So a day with one changed star costs a few kilobytes, and comparing with now is comparing hashes. They are in the same
  database, so there is nothing new to copy, and they do not help when that disk breaks: the file on a device does.
- **Putting back never loses anything.** There is always a backup of just before, and it goes through the same documents as
  typing, so whoever has a star open sees it. It is one step, so nobody sees half a galaxy; for 14,000 stars that stops the
  server for a second or more. A star that is in Wreckage comes back with its own document. One that is gone for good gets
  a new number, so that a device that still has the old document cannot double its text. It remembers its first number, so
  its backups know it again.
- **A backup never gives access.** No crew, invites, tokens, webhooks, read-only links or settings of plugins, and plugins from a
  file are off. The file can come from anybody, so it makes a new galaxy and everything in it is checked.
- **The folder on a device belongs to whoever chose it.** HELIOS remembers it in a database of its own in the browser, so signing out
  does not wipe the backups with the copies for offline. It only replaces and removes files it made itself, and never puts
  half a file over a whole one.
- **Pictures are made again, then kept as files.** sharp writes every picture anew, which leaves out what a camera or
  program wrote in it and anything that is not pixels. Files are named by their hash, in a folder per galaxy, so the
  same picture is kept once and every name works on Windows. Only the crew gets them, from HELIOS itself, so the
  Content Security Policy stays as it was. A picture goes once no text, version or wreck uses it for a day.
- **Dates belong to the user.** The daily star uses the timezone in Settings, never the server's clock.
- **The data model only grows.** New tables come with CREATE TABLE IF NOT EXISTS; nothing changes the rows or columns
  an existing database already has.
- **Scripts get a token for one galaxy, never more than an editor.** Only its hash is kept, it is made with the password,
  and a new password revokes it. Webhooks send which stars changed and their titles, never their text, signed, and only
  to addresses on the internet unless whoever runs the server allows local ones.
- **Offline is a choice per galaxy and per browser.** Without it nothing of a note is on the device. With it the page keeps
  the Yjs documents in IndexedDB; the service worker only ever keeps the app itself. What was written offline is sent
  as a whole document, so sending it twice changes nothing, and the server checks role, size and whether it is still the
  same star. A device only forgets that something was not sent after the server said that it has it. What the server
  refuses is put apart to be downloaded, never thrown away. Signing out removes the copies. A session that ended
  elsewhere removes them too, except for text that was never sent: that waits for the same person.
- **The sky is calculated, not decorated**, and the wave belongs to signing in and out. See DESIGN.md.
