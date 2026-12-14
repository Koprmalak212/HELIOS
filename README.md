<div align="center">

<img src="client/public/favicon.svg" width="76" alt="">

# HELIOS

**Markdown notes that you write together, in a space of their own.**

Every note is a star, every project is a galaxy, and the links between notes draw the constellations.

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-ffbe3d?style=flat-square&labelColor=0f1a3d)
![Express 5](https://img.shields.io/badge/Express-5-ffbe3d?style=flat-square&labelColor=0f1a3d)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-ffbe3d?style=flat-square&labelColor=0f1a3d)
![Yjs](https://img.shields.io/badge/live-Yjs%20over%20WebSockets-ffbe3d?style=flat-square&labelColor=0f1a3d)
![Tests](https://img.shields.io/badge/tests-200%20passing-62b5ff?style=flat-square&labelColor=0f1a3d)
![License](https://img.shields.io/badge/license-all%20rights%20reserved-cdd8f6?style=flat-square&labelColor=0f1a3d)

[Setup](#setup) · [Words](#words) · [What it does](#what-it-does) · [What you can type](#what-you-can-type) · [Running it](#settings-for-the-server) · [Development](#development) · [License](#license)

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

## Setup

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
npm install
npm run seed
npm start
```

Open **http://localhost:3000**. The seed makes two demo users who share the galaxy "Solar System", with 38 linked stars:

| Sign in with | Password | Role |
| --- | --- | --- |
| `admin` | `admin` | owner |
| `sam` | `sam` | editor |

To see writing together at work, sign in as `admin` in one browser and as `sam` in a private window, and open the
same star.

`npm run seed` does nothing when the demo galaxy exists. `npm run seed -- --reset` makes that galaxy new and leaves
all others alone.

> [!WARNING]
> Do not seed a server that other people can reach, because anyone can guess these logins.

Somebody who forgot their password gets a link from whoever runs the server: `npm run reset-link -- name@example.com`
prints a link that works once, for an hour.

> [!NOTE]
> HELIOS sends no email. Invites, password resets and mentions are links and messages inside the app.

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
  you type.
- **Formatting**: a small bar above the text (bold, italic, headings, lists, tasks, quote, code, link) and a `/` menu
  for blocks such as tables, dividers, today's date and pictures.
- **Pictures**: paste one into a star, drop it on the text, or use "Add a picture…" in the star's menu. PNG, JPEG, GIF
  and WebP up to 5 MB. The server makes each picture again, so nothing a camera wrote in the file (such as where it
  was taken) stays in it. A picture from another site shows as a link, so loading it does not tell that site who
  reads the note.
- **Daily stars**: "Today's star" opens or creates the note of today from the galaxy's template, and brings along the
  open tasks of the last one. A month view shows which days have a star and how many tasks are open.

### 👥 Write together

- **Live**: changes of others appear as they type, with their cursor, name and colour. The bar at the top shows who
  is in the galaxy and in which star.
- **Follow**: click somebody's chip at the top and choose "Follow" to go where they go, until you go somewhere
  yourself.
- **Comments**: the speech bubble at the top of a star opens them. Select text first to comment on it, and type `@` to
  name somebody from the crew. Mentions and answers arrive in the inbox behind the bell.
- **Since your last visit**: after a break of an hour or more, the sidebar lists the stars others changed or made,
  with who did it and a "What changed" view against the version from before you came back.

### 🔗 Link and find

- **Links**: type `[[` to link to a star and `#` for a tag. A link to a star that does not exist yet can light it.
  Links keep working when you rename or move a star.
- **Backlinks**: next to a star are the stars that point to it.
- **Unlinked mentions**: see where other stars name this one without a link, and turn them into links with one click.
- **Find**: "Warp to…" (<kbd>Ctrl</kbd>+<kbd>K</kbd>), search in all text, and a page per tag.
- **Properties**: a table of all stars with the properties at the top of their notes, as columns you choose, to sort
  and filter.

### 🌌 The Star Map

- **The galaxy as a sky**: the sun of today in the middle with the galaxy's name, sectors circling it as coloured
  clouds of gas, and the stars on their orbits. Stars with more links are bigger.
- **Point and warp**: point at a star to light its links and see its card; click it to fly in.
- **Orbit view**: one star as the sun, with its links in rings around it, 1 to 3 steps out.
- **Filter** by tag or sector, hide orphan stars, and colour by sector or by tag. A star where somebody is writing
  pulses in their colour.
- **Timelapse** of how the galaxy grew, **saved views** by name, and named **constellations** drawn through stars for
  the whole crew.
- **Fast**: tested with 14,400 stars and 178,000 links.

### 🛰️ Teams and sharing

- **Clusters**: a group of people with galaxies of their own, like an organization on GitHub. Owners run the cluster,
  managers invite people and add galaxies, members open the galaxies that are open to them. Each galaxy sets who in
  the cluster can open it and whether they can write. People do not see galaxies they cannot open.
- **Invite**: an owner makes a link on the Crew page and sends it. A link works once, for seven days, for whoever opens
  it and signs in.
- **Read-only links**: owners can share one star or sector as a plain page, for people without an account.
- **Pinned and Recent**: pin stars to the top of the sidebar, each person their own. Below them are the stars you
  opened last.

### 🛟 Nothing gets lost

- **History**: a version is kept every five minutes while somebody writes, when they are done, and when you ask for
  it. Compare one with the text of now, or restore it.
- **Wreckage**: a deleted star or sector waits here for 30 days. Editors and owners can restore it, with its text,
  history and links, or delete it forever.
- **Import and export**: on the Settings page of a galaxy. A zip or folder of `.md` files, like an Obsidian vault,
  becomes sectors and stars, with the pictures its notes use. The export is such a zip again, with the pictures in a
  folder `pictures`.

### 🔌 Scripts, account and app

- **Tokens for scripts**: a script reads and writes one galaxy with a token made in Settings (shown once, kept as a
  hash, never more than an editor).
- **Webhooks**: owners get a signed POST when stars are created, changed, deleted or restored (titles, never text);
  local addresses only when the server allows them.
- **Your account**: change your password or email address, or delete the account. Each asks for the password again,
  and a new password signs you out everywhere else. See where you are signed in, and sign out one browser or all
  others.
- **Install and offline**: HELIOS can be installed as an app and opens without a connection; notes are never kept on
  the device. On a phone the menu moves to the bottom and the sidebar becomes a drawer.

## What you can type

| You type | It becomes |
| --- | --- |
| `[[Titan]]` | a link to the star Titan |
| `[[Moons/Titan]]` | the same, when several stars have that title |
| `[[Titan\|the orange moon]]` | a link with another text |
| `[[Titan#Lakes]]` | a link to a heading in it |
| `#moon`, `#moon/ice` | a tag, and a tag below it |
| `- [ ] Look up` | a task you can tick on the page |

The rest is ordinary markdown. HTML shows as text.

## Settings for the server

All are optional environment variables.

| Name | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | port to listen on |
| `HOST` | `localhost` | address to listen on; `0.0.0.0` lets others on the network open it |
| `HELIOS_DB` | `data/helios.db` | database file; pictures, the sun and the session secret are kept next to it |
| `SESSION_SECRET` | random, kept in `data/session-secret` | signs the session cookie |

Everything is stored in the `data` folder. To back up, stop the app and copy that folder.

> [!IMPORTANT]
> HELIOS is a prototype for use on your own computer. Before putting it on the internet, run it behind a proxy with
> HTTPS that passes on WebSockets, and set Express's `trust proxy` in `src/app.js`. Without that, the session cookie
> is not marked `secure` and the sign-in limit counts all visitors as one.

<details>
<summary><b>Read-only links behind a proxy</b></summary>

<br>

Read-only links ("Share a read-only link" in the menu of a star or sector, for owners) give anybody with the link a
plain page with that text, without an account. They only reach other people through such a proxy: share them from
the proxy's `https://` address, since the link is made from the address in your browser, and over plain http the
code in it can be read on the way. Without `trust proxy`, their limit of 300 requests per 15 minutes counts everybody
behind the proxy together.

</details>

### What goes online

<img src="docs/screenshots/signin.webp" alt="The sign-in page: the photograph of the sun of today next to the sign-in form, in front of a field of stars" width="100%">

Once a day the server downloads a photograph of the sun from NASA's Solar Dynamics Observatory, for the sign-in page
and the list of galaxies. It needs no key and sends nothing about you. Your browser loads the fonts from Google
Fonts. Without internet the last photograph stays and you see your system's own fonts.

<details>
<summary><b>From the journal</b></summary>

<br>

Until 10 December 2026 HELIOS was a mood journal. A database from that time keeps its accounts. The old entries and
events stay in it too, but nothing shows them any more.

</details>

## Development

```sh
npm run dev         # rebuilds in the browser while you work
npm test            # 200 automated tests, on temporary databases
npm run map-speed   # checks that the Star Map stays fast with a 14,400-star galaxy
```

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
| `client/` | the front end: pages, the editor and the Star Map |
| `src/` | the server: routes, live editing, the database |
| `shared/` | code both use: markdown, links, colours |
| `scripts/` | `seed`, `reset-link` and `map-speed` |
| `test/` | the automated tests |
| `docs/` | the plan and the screenshots |

The data model, the file structure and the reasons behind the main choices are in [docs/PLAN.md](docs/PLAN.md), and
the design in [DESIGN.md](DESIGN.md).

## Credits

- Sun photographs: courtesy of NASA/SDO and the AIA, EVE, and HMI science teams (`client/public/img/CREDITS.txt`)
- Stars and constellations: [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn
  (`client/public/data/LICENSE.txt`)
- Fonts: [Sora](https://fonts.google.com/specimen/Sora), [Inter](https://fonts.google.com/specimen/Inter) and
  [Newsreader](https://fonts.google.com/specimen/Newsreader), SIL Open Font License 1.1

## License

HELIOS is not open source. **All rights reserved**: nobody may use, copy, change or share it without written
permission. See [LICENSE](LICENSE). The work by others listed under [Credits](#credits) keeps its own licence.
