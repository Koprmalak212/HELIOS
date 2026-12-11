# HELIOS

Markdown notes that you write together, in a space of their own. Every note is a star, every project is a
galaxy, and the links between notes draw the constellations.

## Setup

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm run seed
npm start
```

Open http://localhost:3000. The seed makes two demo users who share the galaxy "Solar System", with 38 linked stars:

| Email | Password | Role |
| --- | --- | --- |
| `admin` | `admin` | owner |
| `sam` | `sam` | editor |

To see writing together at work, sign in as `admin` in one browser and as `sam` in a private window, and open the
same star. `npm run seed` does nothing when the demo galaxy exists. `npm run seed -- --reset` makes that galaxy new
and leaves all others alone. Do not seed a server that other people can reach, because anyone can guess these logins.

Somebody who forgot their password gets a link from whoever runs the server: `npm run reset-link -- name@example.com`
prints a link that works once, for an hour. HELIOS sends no email.

## Words

| Word | Means |
| --- | --- |
| Galaxy | a project that holds notes |
| Sector | a folder in a galaxy, which can hold other sectors |
| Star | a note |
| Crew | the members of a galaxy: owners, editors (read and write) and viewers (read) |
| Star Map | the map of all stars and their links |

## What it does

- **Write**: a markdown editor with the page next to it or instead of it (`Ctrl+E`). Everything is saved as you type.
- **Write together**: changes of others appear as they type, with their cursor, name and colour. The bar at the top
  shows who is in the galaxy and in which star.
- **Link**: type `[[` to link to a star and `#` for a tag. A link to a star that does not exist yet can light it.
  Links keep working when you rename or move a star. Next to a star are the stars that point to it.
- **Find**: "Warp to…" (`Ctrl+K`), search in all text, and a list of tags. "Today's star" opens or creates the note of today.
- **Star Map**: the whole galaxy, turning around a sun with the galaxy's name, or the orbit of one star with its links in rings around it. Filter by tag or sector,
  and hide orphan stars. A star where somebody is writing pulses in their colour. The orbit view goes 1 to 3 steps out.
  Play a timelapse of how the galaxy grew, save your own views by name, and draw named constellations through stars
  for the whole crew.
- **Daily stars**: today's star starts from the galaxy's template and brings along the open tasks of the last one. A month
  view shows which days have a star and how many tasks are open.
- **Tokens for scripts**: a script reads and writes one galaxy with a token made in Settings (shown once, kept as a hash, never more than an editor).
- **Webhooks**: owners get a signed POST when stars are created, changed, deleted or restored (titles, never text); local addresses only when the server allows them.
- **Install and offline**: HELIOS can be installed as an app and opens without a connection; notes are never kept on the device.
- **Formatting**: a small bar above the text (bold, italic, headings, lists, tasks, quote, code, link) and a / menu for blocks
  such as tables, dividers, today's date and pictures.
- **Unlinked mentions**: see where other stars name this one without a link, and turn them into links with one click.
- **Properties**: a table of all stars with the properties at the top of their notes, as columns you choose, to sort and filter.
- **Follow**: click somebody's chip at the top and choose "Follow" to go where they go, until you go somewhere yourself.
- **History**: a version is kept every five minutes while somebody writes, when they are done, and when you ask for it.
  Compare one with the text of now, or restore it.
- **Wreckage**: a deleted star or sector waits here for 30 days. Editors and owners can restore it, with its text,
  history and links, or delete it forever.
- **Invite**: an owner makes a link on the Crew page and sends it. HELIOS sends no email. A link works once, for
  seven days, for whoever opens it and signs in.
- **Import and export**: on the Settings page of a galaxy. A zip or folder of `.md` files, like an Obsidian vault,
  becomes sectors and stars. The export is such a zip again.
- **Pinned and Recent**: pin stars to the top of the sidebar, each person their own. Below them are the stars you
  opened last.
- **Your account**: change your password or email address, or delete the account, on the Settings page. Each asks for
  the password again, and a new password signs you out everywhere else. See where you are signed in, and sign out
  one browser or all others.

### What you can type

| You type | It becomes |
| --- | --- |
| `[[Titan]]` | a link to the star Titan |
| `[[Moons/Titan]]` | the same, when several stars have that title |
| `[[Titan\|the orange moon]]` | a link with another text |
| `[[Titan#Lakes]]` | a link to a heading in it |
| `#moon`, `#moon/ice` | a tag, and a tag below it |
| `- [ ] Look up` | a task you can tick on the page |

The rest is ordinary markdown. HTML shows as text.

Pictures: paste one into a star, drop it on the text, or use "Add a picture…" in the star's menu. PNG, JPEG, GIF and
WebP up to 5 MB. The server makes each picture again, so nothing a camera wrote in the file (such as where it was
taken) stays in it. A picture from another site shows as a link, so loading it does not tell that site who reads the
note. Exports hold the pictures in a folder `pictures`, and an import brings along the pictures its notes use.

Comments: the speech bubble at the top of a star opens them. Select text first to comment on it, and type @ to name
somebody from the crew. Mentions and answers arrive in the inbox behind the bell in the header; HELIOS sends no email.

Since you were last here: after a break of an hour or more, "Since your last visit" in the sidebar lists the stars
others changed or made, with who did it and a "What changed" view against the version from before you came back.

## Settings for the server

All are optional environment variables.

| Name | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | port to listen on |
| `HOST` | `localhost` | address to listen on |
| `HELIOS_DB` | `data/helios.db` | database file |
| `SESSION_SECRET` | random, kept in `data/session-secret` | signs the session cookie |

Everything is stored in the `data` folder. To back up, stop the app and copy that folder.

HELIOS is a prototype for use on your own computer. Before putting it on the internet, run it behind a proxy with
HTTPS that passes on WebSockets, and set Express's `trust proxy` in `src/app.js`. Without that, the session cookie is
not marked `secure` and the sign-in limit counts all visitors as one.

Read-only links ("Share a read-only link" in the menu of a star or sector, for owners) give anybody with the link a
plain page with that text, without an account. They only reach other people through such a proxy: share them from
the proxy's `https://` address, since the link is made from the address in your browser, and over plain http the
code in it can be read on the way. Without `trust proxy`, their limit of 300 requests per 15 minutes counts everybody
behind the proxy together.

### What goes online

Once a day the server downloads a photograph of the sun from NASA's Solar Dynamics Observatory, for the sign-in page
and the list of galaxies. It needs no key and sends nothing about you. Your browser loads the fonts from Google
Fonts. Without internet the last photograph stays and you see your system's own fonts.

### From the journal

Until 10 December 2026 HELIOS was a mood journal. A database from that time keeps its accounts. The old entries and events
stay in it too, but nothing shows them any more.

## Development

```
npm run dev     rebuilds in the browser while you work
npm test        automated tests, on temporary databases
```

The data model, the file structure and the reasons behind the main choices are in [docs/PLAN.md](docs/PLAN.md), and
the design in [DESIGN.md](DESIGN.md).

## Credits

- Sun photographs: courtesy of NASA/SDO and the AIA, EVE, and HMI science teams (`client/public/img/CREDITS.txt`)
- Stars and constellations: [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn (`client/public/data/LICENSE.txt`)
- Fonts: [Sora](https://fonts.google.com/specimen/Sora), [Inter](https://fonts.google.com/specimen/Inter) and
  [Newsreader](https://fonts.google.com/specimen/Newsreader), SIL Open Font License 1.1
