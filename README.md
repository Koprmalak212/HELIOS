# HELIOS

A journal with two moments a day: a morning check-in and an evening wrap-up. HELIOS sets
them against the daylight where you live, so you can see how your mood and energy line up
with the length of the day.

## Setup

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm run seed
npm start
```

Open http://localhost:3000 and sign in with the demo account, or create your own:

- Email: `admin`
- Password: `admin`

The demo account has 30 days of invented entries. Running `npm run seed` again resets that
account and leaves all others alone. Do not seed a server that other people can reach,
because anyone can guess this login. The name is only a name: the account has no extra rights.

## What it does

- **Today**: the check-in (mood, energy, sleep, "Today I want to...") and the wrap-up (day
  rating, one win, a note, whether you did what you wanted). Above them is the real sky over
  your location: the stars, the sun's path, and a dot at the time you wrote each entry.
- **Calendar**: every day is a star, from a red dwarf for a rough day to a blue-white star for a great one. Add events, and
  attach your wrap-up to one.
- **Notes**: search by keyword or by `#tag`.
- **Insights**: streak, best and hardest day, mood and energy by weekday, mood against day length.
- **Settings**: name, location, timezone, and a download of all your data.

### The sun photograph

Once a day HELIOS downloads a new photograph of the sun from NASA's Solar Dynamics Observatory, for the
sign-in page and the Today page. It needs no key and sends nothing about you. Without internet the last
photograph stays.

Besides this, HELIOS goes online only when you import a calendar feed, and your browser loads the fonts from
Google Fonts. Without internet you see your system's own fonts.

On both pages the photograph moves and the stars turn, a full day in four minutes. Signing in or out makes
the sun burst: a wave of it crosses the window, with the next page behind it. "Pause animation" stops all of
this, and it is off when your system asks for reduced motion.

The stars are the real ones, starting at the time shown. The Today page uses your location. The sign-in page
uses your timezone: Amsterdam, until you sign in with or save another one. The browser remembers it after you
sign out.

### Links and tags in notes

| You type | It links to |
| --- | --- |
| `[[2026-12-10]]` | that day's wrap-up, or its check-in if there is no wrap-up |
| `[[2026-12-10 morning]]` | that day's check-in |
| `[[Garden plan]]` | the note with that title |
| `#outside` | all notes with that tag |

A note also lists the notes that link to it.

### Calendar import

Upload an `.ics` file or paste the address of an `.ics` feed on the Calendar page. This is
a one-time copy: later changes in the other calendar do not follow. Importing the same
calendar again updates its events and keeps your notes attached to them. Repeating events
are added from one year back to one year ahead.

## Settings for the server

All are optional environment variables.

| Name | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | port to listen on |
| `HOST` | `localhost` | address to listen on |
| `HELIOS_DB` | `data/helios.db` | database file |
| `SESSION_SECRET` | random, kept in `data/session-secret` | signs the session cookie |

Everything is stored in the `data` folder. To back up, stop the app and copy that folder.

HELIOS is a prototype for use on your own computer. Before putting it on the internet, run it
behind a proxy with HTTPS and set Express's `trust proxy` in `src/app.js`. Without that, the
session cookie is not marked `secure` and the sign-in limit counts all visitors as one.

## Development

```
npm run dev     restart on changes
npm test        automated tests, on temporary databases
```

The file structure and the reasons behind the main choices are in [docs/PLAN.md](docs/PLAN.md).

## Credits

- Sun photographs: courtesy of NASA/SDO and the AIA, EVE, and HMI science teams (`public/img/CREDITS.txt`)
- Stars and constellations: [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn (`public/data/LICENSE.txt`)
- Fonts: [Sora](https://fonts.google.com/specimen/Sora), [Inter](https://fonts.google.com/specimen/Inter) and
  [Newsreader](https://fonts.google.com/specimen/Newsreader), SIL Open Font License 1.1
