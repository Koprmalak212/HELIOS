# HELIOS: plan

A journal with two moments a day, a morning check-in and an evening wrap-up, set
against the daylight at the user's location.

## Build order

1. **Auth**: register, login, logout, settings, sessions stored in SQLite, login rate limit
2. **Entries and day view**: the two forms, sunrise/sunset/day length, SVG sun arc with entry dots
3. **Calendar**: month grid of suns, manual events, attach a note to an event
4. **Linking**: `[[links]]`, `#tags`, backlinks, search
5. **ICS import**: file upload or feed URL, parsed on the server
6. **Insights**: weekday averages, mood against day length, streak, best and worst day
7. **Export**: JSON and Markdown
8. **Seed, README, design review**

Each step is run, tested and committed before the next one starts.

## File structure

```
src/
  server.js          starts the app on localhost:3000
  app.js             createApp(): middleware, routes, error handling (used by tests)
  db.js              opens SQLite and creates the schema
  session-store.js   express-session store on SQLite, so a restart keeps you signed in
  validate.js        input rules shared by every route
  time.js            dates and clock times in the user's timezone
  sun.js             sunrise, sunset and day length (suncalc)
  sun-photo.js       downloads and recolours NASA's photograph of the sun, once a day
  links.js           rebuilds #tags and [[links]] from note text
  ics/               feed download, parser, and the worker the parser runs in
  routes/            auth, entries, events, notes, import, insights, export
public/
  index.html         one page shell
  css/app.css
  js/                ES modules: router, API client, DOM helpers, one file per view
  js/note-syntax.js  the [[link]] and #tag grammar, imported by server and browser
  js/sky.js          places the real stars and the planet's edge, for arc.js and the page header
  js/dome.js         the turning sky behind the sun on the sign-in page
  js/places.js       the place of each timezone, and the timezone this browser remembers
  js/sun-show.js     the moving sun, the wave when signing in or out (WebGL), and pausing
  data/, img/        star catalogue, timezone places and first sun photograph, each with its source and licence
scripts/seed.js      demo user with 30 days of entries
test/                node --test, each run on its own temporary database
```

## Decisions

- **Dates belong to the user.** "Today", streaks and entry dates use the timezone in
  Settings, never the server's clock.
- **The arc continues below the horizon.** Most wrap-ups are written after sunset, so
  an arc that stopped at sunset would have nowhere to put them. The sunrise to sunset
  arc is drawn bright and the night on either side is drawn faint.
- **The sky is calculated, not decorated.** Stars and sun share one projection: time of day across,
  height above the horizon up. Low heights get more room, or a winter sun would be almost flat.
  Time always runs to the right, so in the southern hemisphere the sky is mirrored. The stars turn on
  from the time shown, while the sun stays where it is now, because it marks the time between the entries.
- **The sign-in page knows a timezone, not a person.** Only the name of the last timezone is kept in the
  browser, never the location. Each timezone has the place of the city it is named after. Users without
  a location also get that sky above their pages.
- **The sun photograph is an extra.** It is downloaded by the server, so the browser never contacts NASA.
  A picture is checked before it replaces the last one: twice a year the Earth blocks the satellite's
  view for part of the day. New ones are kept in `data/sun`, and `public/img` has one to start with.
- **The wave never holds up signing in or out.** The next page is in place before the wave starts and is
  revealed behind it with a view transition. A click or a key ends it. Without WebGL or with reduced
  motion the pages fade over, and without view transitions too the page simply changes. The pages share one
  WebGL sun and one wave, because browsers allow only a few and making them takes a moment.
- **`[[links]]` point to a date or a title.** `[[2026-12-10]]` opens that day's wrap-up (or its
  check-in if there is no wrap-up), `[[2026-12-10 morning]]` is explicit, and `[[Garden plan]]`
  finds the note with that title. Entries therefore get an optional `title`.
- **Ownership is checked on writes too.** Every statement carries `user_id`, including
  attaching an event to a note and resolving a link.
- **ICS parsing runs in a worker with a time limit.** A recurrence rule that can never
  match makes the parser loop forever, which would otherwise freeze the app for everyone.
- **Feed URLs cannot reach private addresses**, so the import cannot be used to probe
  the network the server runs on.
