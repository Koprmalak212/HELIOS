<div align="center">

<img src="src/client/public/favicon.svg" width="76" alt="">

# HELIOS

**Markdown notes that you write together, in a space of their own.**

Every note is a star, every project is a galaxy, and the links between notes draw the constellations.

![Node.js 22.2+](https://img.shields.io/badge/Node.js-22.2%2B-ffbe3d?style=flat-square&labelColor=0f1a3d)
![Express 5](https://img.shields.io/badge/Express-5-ffbe3d?style=flat-square&labelColor=0f1a3d)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-ffbe3d?style=flat-square&labelColor=0f1a3d)
![Yjs](https://img.shields.io/badge/live-Yjs%20over%20WebSockets-ffbe3d?style=flat-square&labelColor=0f1a3d)
![Tests](https://img.shields.io/badge/tests-456%20passing-62b5ff?style=flat-square&labelColor=0f1a3d)
![License](https://img.shields.io/badge/license-all%20rights%20reserved-cdd8f6?style=flat-square&labelColor=0f1a3d)

[Math](#math-that-draws-itself) · [Obsidian](#works-with-obsidian) · [Huge galaxies](#room-for-a-whole-wiki) · [Words](#words) · [What it does](#what-it-does) · [What you can type](#what-you-can-type) · [The sun and the sky](#the-sun-and-the-sky) · [How it is built](#how-it-is-built) · [License](#license)

</div>

<br>

![The Star Map of the demo galaxy "Solar System": sectors circle the sun as coloured clouds, with the stars and their links in them](docs/screenshots/map.webp)

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/editor.webp" alt="The star Saturn in split view, with Sam's cursor and name where Sam is typing">
      <p><b>Write together.</b> Sam types in Saturn, and everybody in the star sees the cursor, the name and the colour.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/orbit.webp" alt="The orbit view of Saturn: Saturn as the sun, with the stars it links to in rings around it">
      <p><b>Orbit view.</b> Saturn as the sun, with the stars it links to in rings around it, one to three steps out.</p>
    </td>
  </tr>
</table>

## Math that draws itself

Write a formula and it is set in type. Write a function and it is a graph. Give a number a name and it gets a slider, and
dragging the slider changes the number in the text, for everybody who has the note open.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/sliders.webp" alt="The graph of y = a e^(-x/6) sin(b x): two sliders change a and b, and the wave and the numbers in the text follow">
      <p><b>Sliders.</b> <code>a = 1</code>, <code>b = 1</code> and <code>y = a e^(-x/6) sin(b x)</code> is all there is in this note.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/taylor.webp" alt="The star Taylor series: the formula, and five graphs that come closer and closer to a sine">
      <p><b>Up to six functions in one graph</b>, to zoom and to drag. Point at it to read the values.</p>
    </td>
  </tr>
</table>

![The star Fourier series in split view: LaTeX and a block of functions on the left, the equation and a square wave built out of sines on the right](docs/screenshots/math.webp)

- **Equations** in LaTeX, in a line or on their own, with chemistry such as `\ce{H2O}`.
- **Graphs** of everything from `x^2` to `sign(sin(x))`, and **charts** (bar, line, scatter, pie) from a table, from CSV, or
  from the notes themselves.
- **A calculator in every note**: `120 + 21% =` gets its answer, `rent = 950` is known to the lines below it, and so is
  `area(w, h) = w h`.
- **Diagrams** with Mermaid: flowcharts, sequences, mind maps, timelines and more.
- It also works on a read-only page without any script, because the server draws the equations, graphs and charts there.

The demo galaxy "Math Display" has 49 notes full of it, from a straight line to Fourier series.

## Works with Obsidian

Bring your vault, and keep writing the way you are used to.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kanban.webp" alt="A note of the Kanban plugin, shown as a board with three columns of cards">
      <p><b>Notes of popular plugins are understood.</b> This is a note of the Kanban plugin, without the plugin.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/plugin.webp" alt="Installing a plugin: a list of what it may do, with a box for each permission">
      <p><b>Plugins ask first.</b> An owner sees what a plugin may do, and takes away what it does not need.</p>
    </td>
  </tr>
</table>

- **Vaults**: import a folder or a zip, with its pictures, and export it again. `[[links]]`, `#tags`, embeds, callouts and
  properties mean the same here.
- **The notes of plugins**: tables and lists of **Dataview**, dates and repeats of **Tasks**, boards of **Kanban**, inline fields
  (`key:: value`), the simple placeholders of **Templater**, and the words in an **Excalidraw** drawing. HELIOS reads these itself.
- **Themes and CSS snippets** made for Obsidian: the colours and letters of a theme count for the whole galaxy, `cssclasses` for
  one note. HELIOS has [themes of its own](#nine-themes) too.
- **Plugins**: the plugin API has the shape of Obsidian's: `manifest.json`, `main.js` and `require('obsidian')`. A plugin adds
  commands, blocks, panels, settings, suggestions while you type, and layers on the Star Map. A small plugin made for
  Obsidian can run as it is.
- **In a sandbox**: a plugin cannot reach the page or your session, nor another site unless an owner names it, and does only what
  an owner allowed. One that hangs is stopped, and an owner turns one off for everybody at once.

What does not work: plugins that change the editor itself (CodeMirror), show a file in a view of their own, or use Node. Most of
the large ones do one of these, so several of those HELIOS replaces by reading their notes itself. [docs/PLUGINS.md](docs/PLUGINS.md) has the whole API, what is not
supported, and how to write a plugin; [docs/examples/plugins/reading-time](docs/examples/plugins/reading-time) is a complete one.

## Nine themes

![The same note about the quadratic formula in the eight dark themes: HELIOS in night blue, Mars in rust, Europa in grey, Neptune in deep blue, Orion in plum, Aurora in dark green, Moon in warm grey with typewriter letters, and Eclipse in black](docs/screenshots/themes.webp)

HELIOS, Mars, Europa, Neptune on top; Orion, Aurora, Moon, Eclipse below. A theme changes the colours, the letters, the
light on the edge of the planet, the Star Map and the diagrams.

The ninth, **Daylight**, is light: ink on white under a pale blue sky, for a bright room. By day no star can be seen, so the
strip above a page is blue air; the Star Map, the Cluster Map and the pictures of galaxies stay at night.

- **For you**: choose one in Settings, and it is everywhere you sign in.
- **For a team**: the owners of a cluster choose one for its pages and all its galaxies.
- **For one galaxy**: its owners choose one, or add a CSS file, such as a theme made for Obsidian.

The theme of a galaxy goes before the one of its cluster, and that one before yours. Rather see your own everywhere? That is
one checkbox. All of them are dark, and a test measures that every text in every theme can be read.

## Room for a whole wiki

![The Star Map of a galaxy with 14,402 stars and 189,940 links: a white disc of thousands of stars around the sun, with the largest sectors as round clusters in orbit around it](docs/screenshots/wiki.webp)

This is one galaxy: the Minecraft Wiki, with **14,402 stars and 189,940 links** between them. The map
still turns, zooms and drags, and pointing at a star lights up its own links. A galaxy holds up to 20,000 stars.

Measured with this galaxy on an old office PC (a Core i5-4690 from 2014, without a separate graphics card):

| What | How fast |
|---|---|
| The Star Map while it turns | 30 pictures per second |
| The Star Map while you drag, zoom or point | 20 pictures per second |
| Searching the text of all 14,402 stars | 40 to 80 milliseconds |
| Opening the galaxy, until its map is there | 4 to 5 seconds |

- **The map draws what you can see.** Stars outside the window are skipped, small ones are painted together as dots, and only
  the 1,500 stars with the most links glow. Names appear where there is room for them.
- **An even share of the links**, about 6,000, stands for all of them. The star you point at shows every link it has.
- **It draws only when something moves.** With the animation paused, the map costs no work until you touch it.
- **Search** asks an index in SQLite instead of reading the notes.
- **It stays that way**: `npm run map-speed` opens a galaxy of 14,400 stars in a real browser, and fails when the map gets slow.

Try it yourself: `npm run seed-stress` adds this galaxy in about two minutes. The pages are by the editors of the
[Minecraft Wiki](https://minecraft.wiki), under CC BY-NC-SA 3.0; HELIOS is not connected to the wiki, Mojang or Microsoft.

## Words

| Word | Means |
| --- | --- |
| **Galaxy** | a project that holds notes |
| **Sector** | a folder in a galaxy, which can hold other sectors (up to 12 deep) |
| **Star** | a note |
| **Crew** | the members of a galaxy: owners, editors (read and write) and viewers (read) |
| **Cluster** | a team with galaxies of its own: owners, managers and members |
| **Star Map** | the map of all stars and their links |
| **Warp to…** | the quick switcher, <kbd>Ctrl</kbd>+<kbd>K</kbd> |
| **Light** | create a star |

## What it does

### ✍️ Write

- **A markdown editor** with the page next to it or instead of it (<kbd>Ctrl</kbd>+<kbd>E</kbd>). Everything is saved as
  you type. The top of a star says how many words and characters it has, or the part you selected.
- **Outline**: the headings of a star next to it, to jump to one.
- **Formatting**: a small bar above the text (bold, italic, headings, lists, tasks, quote, code, link) and a `/` menu
  for blocks such as tables, dividers, today's date and pictures.
- **Blocks**: equations, diagrams, graphs, charts, callouts and other stars inside a star. They draw themselves in the
  text while you write, and the source comes back where the cursor is. See [Math that draws itself](#math-that-draws-itself)
  and [What you can type](#what-you-can-type).
- **Pictures**: paste one into a star, drop it on the text, or use "Add a picture or file…" in the star's menu. PNG, JPEG, GIF
  and WebP up to 5 MB. The server makes each picture again, so nothing a camera wrote in the file (such as where it
  was taken) stays in it. A picture from another site shows as a link, so loading it does not tell that site who
  reads the note.
- **Files**: put a PDF, a recording (MP3, M4A, Ogg, WAV) or a Word, Excel or PowerPoint document in a star the same way, up
  to 20 MB. It shows as a card: a PDF opens in a new tab, a recording plays right there, and every file can be saved under
  its own name. HELIOS checks what a file really is from its first bytes, and never takes a web page or an SVG.
- **Daily stars**: "Today's star" opens or creates the note of today from the galaxy's template, and brings along the
  open tasks of the last one. A month view shows which days have a star and how many tasks are open. Weeks and months
  have stars too.
- **Templates**: texts with a name that a star can start with, with the title, the date and the time filled in. Type `/`
  and a name to put one in a note.
- **Tasks**: every open task of the galaxy on one page, by day or by star, to tick off without opening its star. Write
  `due 2026-12-24` in a task and it is due that day, or choose a day with the calendar next to it. Reminders arrive in
  the inbox on the day or before it, for one task or for every task of a galaxy. `🔁 every week` brings a task back when
  it is ticked.

### 👥 Write together

- **Live**: changes of others appear as they type, with their cursor, name and colour. The bar at the top shows who
  is in the galaxy and in which star.
- **Follow**: click somebody's chip at the top and choose "Follow" to go where they go, until you go somewhere
  yourself.
- **Comments**: the speech bubble at the top of a star opens them. Select text first to comment on it, and type `@` to
  name somebody from the crew. Mentions and answers arrive in the inbox behind the bell. React to a comment with one of
  six emoji, and point at one to see who gave it.
- **Notifications**: turn them on in Settings, per browser, and a mention or an answer shows on your phone or computer
  even when HELIOS is closed.
- **Since your last visit**: after a break of an hour or more, the sidebar lists the stars others changed or made,
  with who did it and a "What changed" view against the version from before you came back.

### 🔗 Link and find

- **Links**: type `[[` to link to a star and `#` for a tag. A link to a star that does not exist yet can light it.
  Links keep working when you rename or move a star.
- **Backlinks**: next to a star are the stars that point to it.
- **Unlinked mentions**: see where other stars name this one without a link, and turn them into links with one click.
- **Find**: "Warp to…" (<kbd>Ctrl</kbd>+<kbd>K</kbd>), search in all text, and a page per tag.
- **Find and replace**: change a word or a name in every star at once. You see each place first and choose the stars, and
  HELIOS makes a backup of the galaxy before it changes anything.
- **Properties**: a table of all stars with the properties at the top of their notes, as columns you choose, to sort
  and filter.
- **Board**: the same stars as cards, in columns by one property, such as `status`. Moving a card changes that line in the
  star's note. Views of the table and the board can be saved by name.
- **Link health**: links that lead nowhere, stars without links, and titles that are used twice, on one page. Useful after
  importing a vault.

### 🌌 The Star Map

- **The galaxy as a sky**: the sun of today in the middle with the galaxy's name, sectors circling it as coloured
  clouds of gas, and the stars on their orbits. Stars with more links are bigger.
- **Point and warp**: point at a star to light its links and see its card; click it to fly in.
- **Orbit view**: one star as the sun, with its links in rings around it, 1 to 3 steps out.
- **Suggested links**: stars that share links or tags without being linked, to link with one click.
- **Find a path**: the shortest way from one star to another over links, lit up on the map.
- **Filter** by tag or sector, hide orphan stars, and colour by sector or by tag. A star where somebody is writing
  pulses in their colour.
- **Timelapse** of how the galaxy grew, **saved views** by name, and named **constellations** drawn through stars for
  the whole crew.
- **Fast**: also with 14,402 stars and 189,940 links. See [Room for a whole wiki](#room-for-a-whole-wiki).

### 🛰️ Teams and sharing

- **Clusters**: a group of people with galaxies of their own, like an organization on GitHub. Owners run the cluster,
  managers invite people and add galaxies, members open the galaxies that are open to them. Each galaxy sets who in
  the cluster can open it and whether they can write. People do not see galaxies they cannot open.
- **Cluster Map**: the galaxies of a cluster in space, each made of its own stars, with lines between galaxies that share
  tags or titles. Choose one to fly into it.
- **Invite**: an owner makes a link on the Crew page and sends it. A link works once, for seven days, for whoever opens
  it and signs in.
- **Print or save as PDF**: in the menu of a star. Only its title and page are printed, in ink on white whatever the theme.
- **Read-only links**: owners can share one star or sector as a plain page, for people without an account.
- **Pinned and Recent**: pin stars to the top of the sidebar, each person their own. Below them are the stars you
  opened last.

### 🛟 Nothing gets lost

- **History**: a version is kept every five minutes while somebody writes, when they are done, and when you ask for
  it. Compare one with the text of now, or restore it.
- **Wreckage**: a deleted star or sector waits here for 30 days. Editors and owners can restore it, with its text,
  history and links, or delete it forever; then only backups from before still have it. A deleted galaxy waits 30 days
  too, for its owners.
- **Backups**: HELIOS makes a backup of every galaxy on each day that something changed, and you make one whenever you like.
  See what changed since, and put back a star, a sector or the whole galaxy, or open a backup as a new galaxy. HELIOS backs
  up the galaxy first, so that can be undone. Daily backups stay 30 days and weekly ones a year. Yours stay until an owner
  removes them.
- **Backups on your own device**: a file with the stars, their history, comments, pictures and files. You can open it on any HELIOS
  server, and read the notes in it without one. Choose a folder, and Chrome or Edge on a computer keeps it up to date while
  HELIOS is open. It is off until you turn it on, per galaxy; every browser can download the file.
- **Import and export**: on the Settings page of a galaxy. A zip or folder of `.md` files, like an Obsidian vault,
  becomes sectors and stars, with the pictures and files its notes use. The export is such a zip again, with those in a
  folder `pictures`.

### 🔌 Scripts, account and app

- **Web clipper**: a bookmark keeps the text you selected on a web page, or its article, as a star with its source and
  date. It works as whoever is signed in, so there is no token in it.
- **Tokens for scripts**: a script reads and writes one galaxy with a token made in Settings (shown once, kept as a
  hash, never more than an editor).
- **Themes**: nine to choose from, eight dark ones and a light one, for yourself, for a cluster or for a galaxy. See [Nine themes](#nine-themes).
- **Snippets and plugins**: an owner adds them for a galaxy, and plugins also for a whole cluster. See
  [Works with Obsidian](#works-with-obsidian).
- **Webhooks**: owners get a signed POST when stars are created, changed, deleted or restored (titles, never text);
  local addresses only when the server allows them.
- **English or Nederlands**: choose the language in Settings, or let HELIOS follow your browser. Errors, read-only pages and
  notifications speak it too; what people write stays as they wrote it.
- **Profile pictures**: a photo or a moving GIF in place of your initials, kept in HD. The people you share a galaxy or a cluster
  with see it next to your name, in your comments and in the bar, and a click shows it large.
- **Admins**: every account is a user, an admin or a super admin. Admins see every account, sign people out and lock
  accounts. Super admins do that to admins too, choose who is admin, add accounts (with an email address or a
  username), change names, usernames and passwords, and delete accounts. Admins see accounts, never galaxies. A super admin is made on
  the server with `npm run account-type -- name@example.com superadmin`. HELIOS shows the types as Star Trek ranks: Admiral,
  Captain and Ensign, on a page called the Bridge. Its Activity lists what captains and admirals did there,
  and admirals choose there who can create an account: anybody, only with an invite link, or nobody,
  and make links for somebody to choose a new password, and backups of the whole server.
- **Your account**: change your password or email address, or delete the account. Each asks for the password again,
  and a new password signs you out everywhere else. See where you are signed in, and sign out one browser or all
  others. Turn on two-step sign-in, and signing in takes a code from an authenticator app too, with ten recovery
  codes for when the phone is lost.
- **Writing offline**: HELIOS keeps no notes on a device, unless you ask for it in the settings of a galaxy, for that
  browser only. From then on the galaxy opens without a connection: its stars, the Star Map, tags, tasks, properties and
  search. You can go on writing and light new stars. When HELIOS can be reached again everything is sent, and merged with
  what others wrote meanwhile. Text that HELIOS cannot take any more, because the star was deleted for example, stays to
  be downloaded. Pictures, diagrams, comments, and moving, renaming or deleting stars need a connection. Signing out
  removes the copies. Browsers only allow this on `https://` addresses and on `localhost`.
- **Install**: HELIOS can be installed as an app. On a phone the menu moves to the bottom and the sidebar becomes a
  drawer.

## What you can type

| You type | It becomes |
| --- | --- |
| `[[Titan]]` | a link to the star Titan |
| `[[Moons/Titan]]` | the same, when several stars have that title |
| `[[Titan\|the orange moon]]` | a link with another text |
| `[[Titan#Lakes]]` | a link to a heading in it |
| `#moon`, `#moon/ice` | a tag, and a tag below it |
| `- [ ] Look up` | a task you can tick on the page |
| `![[Titan]]`, `![[Titan#Lakes]]` | that star, or one part of it, shown inside this one |
| `> [!note] Title` | a callout; also `[!tip]`, `[!warning]` and more, and `[!note]-` starts closed |
| `$E = mc^2$`, or `$$` on lines of their own | an equation in LaTeX, with chemistry as `\ce{H2O}` |
| ```` ```mermaid ```` | a diagram: flowchart, sequence, class, state, ER, Gantt, mind map, timeline |
| `2 + 3 * 4 =`, `Rent: 800 + 21% =` | the answer after it |
| `a = 2`, `area(r) = pi r^2` | a number or a function with a name, for the lines below it |
| `y = a sin(x)` | a graph you can zoom and drag, with a slider for `a` |
| `x from 0 to 2pi` under it | the part of the x-axis to show |
| ```` ```chart ```` | a bar, line, scatter or pie chart, see below |
| ```` ```dataview ```` | a table or a list of stars, see below |
| `status:: open`, `[status:: open]` | a property of the star, written in its text |
| `- [ ] Bins 🔁 every week 📅 2026-12-24` | a task that comes back when it is ticked |

A chart takes its numbers from CSV or JSON in the block itself, from a table in the same star (`data: table`), or from
the stars of the galaxy:

````markdown
```chart
type: bar
title: Stars per status
data: stars
by: status
```
````

A list of stars is written in the language of the Dataview plugin of Obsidian: `TABLE` or `LIST`, with `FROM`, `WHERE`,
`SORT`, `GROUP BY` and `LIMIT`.

````markdown
```dataview
TABLE status, file.mtime AS "Changed"
FROM "Moons"
WHERE status != "done"
SORT file.mtime DESC
```
````

Boards of the Kanban plugin are shown as a board, and of a drawing made in Excalidraw the words in it. All of these come
out of an export as they went in.

On a read-only page, answers, equations, graphs and charts are made by the server, and a diagram shows its source.

The rest is ordinary markdown. HTML shows as text.

## The sun and the sky

<img src="docs/screenshots/signin.webp" alt="The sign-in page: the photograph of the sun of today next to the sign-in form, in front of the real sky: the Milky Way, clouds of gas and bright stars" width="100%">

Once a day HELIOS fetches a photograph of the sun from NASA's Solar Dynamics Observatory, for the sign-in page, the
list of galaxies and the middle of every Star Map. It sends nothing about you. Without internet the last photograph
stays.

![The list of galaxies in front of the real sky: the Milky Way from the lower left to the sun on the right, with pink clouds of gas, bright stars with rays and the lines of the constellations](docs/screenshots/sky.webp)

The sky behind those pages is the real one over your timezone at this moment: 18,850 stars and 90 clouds of gas from NASA's
star catalogues, and a Milky Way made from 2.5 million counted stars. It is drawn with the light of the Star Map. The
catalogues come with HELIOS, so nobody's browser asks NASA for them.

HELIOS sends no email: invites, mentions and answers are links and messages inside the app. If you like, a mention or
an answer also shows as a notification on your phone or computer, even with HELIOS closed: turn it on per browser in
Settings. Your browser's push service only gets an empty message that says there is something new; the text comes
from HELIOS itself.

## How it is built

A Node.js server with an HTTP API and one live connection per tab, a SQLite database, and a front end in plain
JavaScript. 501 automated tests cover it, and the Star Map is checked for speed with a galaxy of
14,400 stars. A real galaxy of that size comes with it as well: the "Minecraft Wiki STRESS TEST", 14,401 pages of the
Minecraft Wiki as stars with about 190,000 links between them.

```mermaid
flowchart LR
  subgraph Browser["Browser, built with Vite"]
    UI["Pages and Star Map<br/>vanilla JS, canvas, d3-force"]
    ED["Editor<br/>CodeMirror 6 + Yjs"]
  end
  subgraph Server["Node.js server"]
    API["Express 5<br/>HTTP API"]
    LIVE["WebSocket<br/>one per tab"]
  end
  DB[("SQLite<br/>data/helios.db")]
  UI -- HTTP --> API
  ED <-- "changes, who is where" --> LIVE
  API --> DB
  LIVE --> DB
```

| Folder | Holds |
| --- | --- |
| `src/client/` | the front end: pages, the editor and the Star Map |
| `src/server/` | the server: routes, live editing, the database |
| `src/shared/` | code both use: markdown, links, colours, and the Dutch words |
| `scripts/` | the demo galaxy, the stress test galaxy, password links, account types, turning off two-step sign-in, the speed check of the map, the sky from NASA's catalogues |
| `test/` | the automated tests |
| `docs/` | the full tour, the plan, the design, how plugins work with an example, and the screenshots |

Everything is kept in the `data` folder: the database `helios.db`, the session secret and the pictures. An admiral makes
a copy of all of it on the Bridge, in `data/server-backups`; HELIOS keeps the last 3 and never sends one to a browser.
Copy them to another device too. To put one back: stop HELIOS, copy the backup's `helios.db` over `data/helios.db` and
delete `data/helios.db-wal` and `data/helios.db-shm` if they are there, replace `data/pictures` with the backup's
`pictures` folder, and start HELIOS again.

The data model, the file structure and the reasons behind the main choices are in [docs/PLAN.md](docs/PLAN.md), and
the design in [docs/DESIGN.md](docs/DESIGN.md). Every page, rule and limit is in
[docs/HELIOS-overview.txt](docs/HELIOS-overview.txt).

## Credits

- Sun photographs: courtesy of NASA/SDO and the AIA, EVE, and HMI science teams (`src/client/public/img/CREDITS.txt`)
- Stars, gas and the Milky Way: the catalogues Hipparcos and Tycho-2 of ESA, Sharpless, Lynds and NGC 2000.0, from
  NASA's archive [HEASARC](https://heasarc.gsfc.nasa.gov) (`src/client/public/data/LICENSE.txt`)
- Lines of the constellations: [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn (the same file)
- The text of the stress test galaxy: the editors of the [Minecraft Wiki](https://minecraft.wiki),
  [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/) (`scripts/stress/README.md`)
- Fonts: [Sora](https://fonts.google.com/specimen/Sora), [Inter](https://fonts.google.com/specimen/Inter) and
  [Newsreader](https://fonts.google.com/specimen/Newsreader), SIL Open Font License 1.1

## License

HELIOS is not open source. **All rights reserved**: nobody may use, copy, change or share it without written
permission. See [LICENSE](LICENSE). The work by others listed under [Credits](#credits) keeps its own licence.
