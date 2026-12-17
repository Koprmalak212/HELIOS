# Galaxy backups: the whole galaxy in time, on the server and on your own device

The owner asked on 17 December 2026 for "all version control and backups for galaxies, both online and offline on the
device if users select the option", and approved the design below the same day. What is marked *(builder)* was not in what
they read: those are calls made while writing it down.

## Why

Every star has its History, and Wreckage keeps a deleted star or sector for 30 days. Nothing keeps the galaxy as a whole. A
bad import, a sector that somebody reorganised, or fifty stars changed by a script can only be undone star by star.
Deleting a galaxy is final. "Keep on this device" is a mirror: what the server deletes goes from the device too, and
signing out wipes it. The export has no history, no comments and no way to get back exactly what there was.

## Goals

- **Automatic backups**: one a day when something changed. Daily ones stay 30 days, weekly ones a year.
- **Backups by hand**, with a name. They stay until an owner removes them.
- **Compare with now**: which stars were added, deleted, changed, renamed or moved since a backup, and the lines that differ.
- **Put back** one star, a sector or the whole galaxy, or open a backup as a new galaxy. It can be undone.
- **Deleted galaxies** can be brought back by their owners for 30 days.
- **On this device**, off until somebody turns it on for a galaxy: a backup file in a folder they choose. In Chrome and Edge on
  a computer HELIOS keeps it up to date while it is open; every browser has a button that downloads it.
- The file can be restored on any HELIOS server, and its notes can be read without HELIOS.

## Non-goals

- Branches, merging, or a message for each change. Backups to GitHub, a cloud drive or another server.
- Protecting the server's own disk: server backups are in the same database. The page says so, and the device file is the answer.
- Backing up Wreckage, pins, reminders, saved views, visits and the inbox. They are personal or pass by themselves.
- Encrypting the file. The card says that anyone who can open the folder can read it.

## Anti-goals (a failure even if it works)

- Text reaching somebody who could not see it before, or a backup that carries access: crew, invites, tokens for scripts,
  webhooks and their secrets, read-only links, or the settings of a plugin *(builder: those can hold keys of other sites)*.
- Putting back that loses something without a way back: text typed a moment ago, a star made since, a comment.
- A backup that looks complete and is not. Half a file never replaces a whole one.
- A disk that fills up. A galaxy can be a whole wiki: 14,000 stars with 150 MB of text and history.

## Constraints

- Every change to a text goes through `docs.js`, so that people who have the star open see it. Links stay with their stars.
- A star that comes back with its old number must come back with its old document. With a new document, a device that still
  has the old one would merge the two, and the text would be there twice.
- The content policy, the role checks in `access.js`, the same-origin check and WCAG 2.2 AA stay as they are.
- Node 22 or newer, no new dependency. `openDb` upgrades an existing database by itself.

## Approaches

- **A. A zip per backup in a folder.** Simple, and it is the device file too. Every backup would store everything again: about
  50 MB for the largest galaxy, 80 times. Comparing means unpacking. Rejected for the disk.
- **B. Pieces stored once, by the hash of what is in them** (chosen). A backup is a list of hashes. What did not change costs
  nothing, and comparing is comparing hashes. It is how git stores a folder. The cost: removing a backup has to look for
  pieces that no backup uses any more.
- **C. A real git repository per galaxy.** History for free, and a push to elsewhere later. But a program or a large
  dependency to run, files next to the database that can drift from it, and nothing for comments or ids. Rejected.

For deleted galaxies:

- **A last backup, then the delete as today.** The documents, pins and comments would be new ones after a restore (see the
  constraint above). Rejected.
- **A mark on the galaxy** (`deleted_at`, chosen). Everything stays exactly as it was. All access goes through one view, `reach`,
  so leaving marked galaxies out there hides them everywhere at once.

## Design

### What is stored

```
backups          id, galaxy_id → galaxies CASCADE, kind ('auto' | 'manual' | 'before'), name, contents (hash), stars,
                 made_at, made_by → users SET NULL, seen_at (until when nothing had changed)
backup_pieces    id, galaxy_id → galaxies CASCADE, hash, data (deflated)        UNIQUE (galaxy_id, hash)
backup_pictures  galaxy_id, name, backup_id → backups CASCADE                   which pictures a backup needs
galaxies         + deleted_at, deleted_by
comments         + author_name                  who wrote it, when that person is not in this galaxy
```

A piece is the text of a star or a version, a CSS file, the code of a plugin, a *shelf*, or the *contents*. A shelf is the JSON of up
to 128 stars by number: number, place, name, hash of the text, dates, who, versions and comments. The contents list the
shelves, the sectors, templates, daily settings, constellations, looks, plugins and the names of the pictures. One changed
star is a new text, a new shelf and new contents.

Picture files are not copied. They stay in the folder of the galaxy as long as a backup needs them, and count towards its
500 MB *(builder)*.

### Making one

In two rounds, so that the server keeps answering: the first round stores the pieces shelf by shelf and lets other work in
between. The second runs at once, in one transaction, and only has to store what changed meanwhile. So a backup is one
moment. What was typed in the last moment is saved first. One thing at a time happens with the backups of a galaxy.

Shelves are remembered until something on them changes. SQLite says when, with a trigger for this connection on the three
tables a shelf is made of. So looking whether a galaxy changed costs next to nothing, also every half hour for a device.

Every hour, and a minute after the start, each galaxy with stars that has no automatic backup for this day (UTC) is looked
at. When its contents are the same as in the last automatic backup, that one gets a new `seen_at` and no new one is made.

**What goes** *(builder: the exact rule)*: an automatic backup stays while its `seen_at` is at most 30 days old. After that the newest of each
week stays until its `seen_at` is a year old. The newest automatic one always stays. Those made before putting something
back stay 30 days. At most 50 made by hand for each galaxy. Pieces that no backup uses go right after.

### Comparing

Stars are matched by number. A star that came back under a new number is matched by its place and name. Each star in the answer
is added, deleted, or any of changed, renamed and moved. A star in a renamed sector did not move. Next to the stars the answer names
the other parts that differ: sectors, templates, constellations and looks.

### Putting back

| | Star | Sector | Whole galaxy |
|---|---|---|---|
| Who | editors, owners | editors, owners | owners |
| First | a backup of now, and its text goes into its History | the same | the same |
| Text, name and place | as in the backup | of every star that was in it | of every star |
| Made since | – | stays | goes to Wreckage |
| Comments | come along when the star itself was gone | the same | those that were deleted come back, newer ones stay |
| Templates, constellations, looks | – | – | as in the backup |
| Plugins | – | – | a removed one comes back turned off; installed ones stay as they are |
| Links in other stars | keep leading to the same star | the same | as their text says |

A star that is gone comes out of Wreckage with its number, document and history when it is there. Otherwise it gets a new
number, and its history and comments from the backup. A sector that is gone is made again. When somebody took the name
meanwhile, what comes back gets a number after it, as with Wreckage. What was deleted to Wreckage in this way can be
restored there as always.

**As a new galaxy**: for editors and owners. It belongs to whoever opens it, in no cluster and with nobody else in it. Comments and
history keep the names of others as plain text, not as a link to their account *(builder)*.

### Deleted galaxies

Deleting marks the galaxy, ends its live connections, and removes its invites, tokens for scripts, webhooks and read-only links for
good. Its owners, also through its cluster, find it at the bottom of "Your galaxies" for 30 days, with Restore and "Delete
for good". Restored, it has its crew, its cluster and its backups again. After 30 days the hourly tidying removes it. A cluster
that is deleted meanwhile leaves its deleted galaxies to its owners. Deleting your account removes deleted galaxies that then have no owner.

### The file

`<name> backup <date>.zip`, written while it is sent:

```
READ ME.txt           what this is, and how to restore it
backup.json           everything but the texts and pictures: format "helios-backup", version 1
notes/<sector>/<star>.md
history/1.json …      older texts, per star
pictures/<name>
```

Never in it: email addresses, numbers of people, crew, or anything from the anti-goals. Comments have the name of their writer.

Restoring makes a new galaxy, and never changes one that is there. The file can come from anybody, so everything in it is
checked as if it was typed or imported: sizes before unpacking, names, links between parts, CSS, manifests; each picture is
made again, and plugins are off. It is read from a temporary file on disk, not from memory. While it is being put
together the galaxy is marked as deleted, so half a one is never shown. At most 1 GB for the file *(builder)*.

### On this device

The folder somebody chose is remembered in a database of its own in the browser, by account and galaxy, so signing out or turning off "Keep on
this device" does not forget it. With HELIOS open, one tab asks every half hour and a moment after the start whether the galaxy
changed (`If-None-Match` with the hash of the contents) and writes the file when it did. One file a day; the last five days with
changes stay, and only files it made itself are ever removed *(builder)*. A file is replaced only when the new one is complete.

Browsers can ask again for permission after a restart. Then "Your galaxies" and the Backups page say that the backups are
waiting, with one button. Where the browser cannot write to a folder, the page has the download and says why.

### Pages

**Backups** (`/g/:id/backups`, for editors and owners; in the sidebar under Settings and in "Warp to…"): "Make a backup now" with a name, the list
of backups, what they take together, and the card "On this device". **One backup** (`/g/:id/backups/:backup`): what changed since, by sector, with
"Put back" for a star or a sector, the lines that differ on request, and at the top the whole galaxy, a new galaxy and the download.

### API

```
GET    /api/galaxies/:g/backups                          the list, and the bytes they take
POST   /api/galaxies/:g/backups                          { name }
GET    /api/galaxies/:g/backups/:b                       the backup and what differs from now
GET    /api/galaxies/:g/backups/:b/stars/:star           one star as it was
POST   /api/galaxies/:g/backups/:b/restore               { star } or { sector } or {} for everything (owner)
POST   /api/galaxies/:g/backups/:b/galaxy                { name } → a new galaxy
GET    /api/galaxies/:g/backups/:b/file                  the file. `now` instead of a number: as it is now, with an ETag
DELETE /api/galaxies/:g/backups/:b                       owner
POST   /api/galaxies/from-file                           the file itself → a new galaxy
GET    /api/galaxies/deleted                             yours, with when they go
POST   /api/galaxies/deleted/:g/restore   DELETE /api/galaxies/deleted/:g
```

Tokens for scripts can do what an editor can: make, list, compare and download backups, and put back a star or a sector. They cannot make galaxies.

## Left to the builder

The names of files and functions, the look of the two pages within `docs/DESIGN.md`, the exact words, and how the rows are grouped.
