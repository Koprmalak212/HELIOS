---
name: HELIOS
description: Markdown notes as stars, written together under a real sky.
colors:
  space: "#03050c"
  ground: "#05070f"
  planet: "#090c16"
  card: "#10141f"
  raised: "#191e2c"
  hover: "rgb(160 178 235 / 0.07)"
  fill: "rgb(160 178 235 / 0.11)"
  fill-strong: "rgb(160 178 235 / 0.19)"
  line: "rgb(160 178 235 / 0.13)"
  line-strong: "#626b88"
  ink: "#eef0f8"
  ink-2: "#b0b8ce"
  ink-3: "#8a93ac"
  gold: "#ffbe3d"
  gold-light: "#ffd685"
  on-gold: "#1c1300"
  air: "#7cc2ff"
  danger: "#ffa596"
  code: "#b9dcff"
  selected: "#2a3a6e"
  match: "#4a3c1a"
  group-1: "#338ced"
  group-2: "#e76624"
  group-3: "#00a888"
  group-4: "#d28e05"
  group-5: "#e24d8b"
  group-6: "#0aac23"
  group-7: "#9887ef"
  group-8: "#eb6263"
  group-9: "#66ccba"
  group-10: "#b7c231"
  group-11: "#76a9e2"
  group-12: "#eaa679"
  group-13: "#7778ba"
  group-14: "#faabf3"
  group-15: "#37ee94"
  group-16: "#c88ec3"
  group-17: "#9be353"
  group-18: "#f275a0"
  group-19: "#4a944b"
  group-20: "#f188fb"
  group-21: "#90b353"
  group-22: "#a780bf"
  group-23: "#85e0be"
  group-24: "#fe93a1"
  group-none: "#cdd8f6"
  sky-star-1: "#ff9b7a"
  sky-star-2: "#ffc08a"
  sky-star-3: "#ffe6bd"
  sky-star-4: "#fbf8f2"
  sky-star-5: "#c6daff"
  strip-day: "#4c8fe8"
  strip-night: "#2f55b4"
  constellation-line: "rgb(140 170 255 / 0.2)"
  constellation-name: "#8c9ccd"
typography:
  display:
    fontFamily: "Sora, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.18em"
  headline:
    fontFamily: "Sora, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Sora, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  note:
    fontFamily: "Newsreader, Georgia, serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.65
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.5
  small:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  radius-xs: "5px"
  radius-s: "8px"
  radius: "12px"
spacing:
  label-gap: "0.4rem"
  control-gap: "0.5rem"
  block-gap: "1.25rem"
  section-padding: "2rem"
  section-padding-phone: "1.5rem"
  list-padding: "0.75rem"
components:
  button:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-s}"
    padding: "0 0.9rem"
    height: "2.25rem"
  button-hover:
    backgroundColor: "{colors.fill-strong}"
  button-primary:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.on-gold}"
    rounded: "{rounded.radius-s}"
    padding: "0 0.9rem"
    height: "2.25rem"
  button-primary-hover:
    backgroundColor: "{colors.gold-light}"
  button-text:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.radius-s}"
    padding: "0 0.75rem"
    height: "2.25rem"
  button-text-hover:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.ink}"
  button-text-danger:
    textColor: "{colors.danger}"
  list:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
  input:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-s}"
    padding: "0.4rem 0.75rem"
    height: "2.25rem"
  nav-item:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.radius-s}"
    padding: "0 0.7rem"
    height: "2.25rem"
  nav-item-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.ink}"
  nav-item-current:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.ink}"
  menu:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-s}"
    padding: "0.3rem"
  toast:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-s}"
    padding: "0.65rem 1rem"
---

# Design System: HELIOS

## Overview

**Creative North Star: "A real sky, and a map you write yourself"**

HELIOS is a dark app for long writing sessions. The list of galaxies has the real sky with the sun of today behind it, and
elsewhere the header is the sky, with the edge of a planet right under it. Inside a galaxy one page is lit: the note or the map is the only
surface, and the tree and the bar lie on space around it. The text is what matters there. The Star Map is where the theme is strongest,
and it is made of the user's own notes.

The colours up to `match` are custom properties in `src/client/css/app.css`, under the same names. The `group` colours are in
`src/shared/colors.js`, with the colours of people. These are the colours of HELIOS itself; the other themes are in
`src/client/css/themes.css`, under the same names. A canvas asks for them with `themeColors()` in `theme.js`.

## Colors

- **Gold** (`gold`, `gold-light`): filled buttons, the current page, links between stars, the focus ring. Text on `gold` is `on-gold`.
- **Air** (`air`): tags, everywhere.
- **Danger** (`danger`): errors and deleting.
- **Surfaces** (`space`, `ground`, `planet`, `card`, `raised`): `space` is the sky, the bar and the sidebar, `ground` the inside of a field,
  `planet` the page, `card` a list or a form on it and the controls on the map, `raised` what lies over the page. They are nearly grey: the
  blue is for the sky, and the colour for what people made.
- **Light** (`hover`, `fill`, `fill-strong`): a thin light that goes over any surface. `hover` is under the pointer, `fill` a quiet button and the
  current row, `fill-strong` either of those under the pointer, and the chosen one of a few.
- **Lines** (`line`, `line-strong`): `line` parts one thing from the next, `line-strong` is the edge of a field.
- **Text** (`ink`, `ink-2`, `ink-3`): content, supporting text, and the least important facts. On `raised` with `fill-strong` use `ink-2`
  instead of `ink-3`.

**The One Gold Rule.** Gold says: do this, you are here, or this is a link. Everything else that can be pressed is filled with light.
- **Groups** (`group-1` to `group-24`): sectors or tags on the Star Map.

**The Group Order Rule.** Groups take their colours in the fixed order. Neighbours among the first eight can be told apart with
every kind of colour vision. The other sixteen were added on 2026-12-14 at the owner's request, so that every sector of a large
galaxy has its own colour: they differ from their neighbours in hue and lightness, but not for every kind of colour vision. A
twenty-fifth group is `group-none`, never a new colour. Filters do not change a colour.
Colour is never the only sign: sectors have their name on the map, and there is a legend.

**The Person Rule.** A person has one colour, from Settings, for their cursor, initials, dot in the tree and pulse on the map.
It always comes with their name, or with their initials and a label. A profile picture lies over the initials and leaves a ring of the colour
around it, so that a face and a cursor still belong together.

## Typography

Sora for titles, Inter for the interface and Newsreader for the text of notes, loaded from Google Fonts in `src/client/index.html`. Use the
variables `--font-heading`, `--font-ui`, `--font-note` and `--font-code`.

Six themes have one family of their own for titles and notes, loaded when the theme is shown (`fonts` in `src/shared/themes.js`): Bitter
for Mars, Atkinson Hyperlegible Next for Europa, Literata for Neptune, Vollkorn for Orion, Schibsted Grotesk for Aurora and Courier Prime for
Moon. Eclipse and Daylight have those of HELIOS. The interface is in Inter in every theme, and the name HELIOS in Sora.

**The Own Words Rule.** Newsreader is for what people write in a star, while typing and afterwards, and for excerpts in search. Nothing the
app says is in Newsreader. A title is a heading, so it is in Sora.

On the Star Map the name of the galaxy and the names of sectors are in Sora capitals, spaced out as on a star chart; the names of
stars are not.

A note is a column of 45rem with its margins, in the middle of the page. The formatting buttons, the title and the text start at the same
place, in the editor and on the page. In split view all of it starts at the left.

Headings in a note go from 1.6875rem to 1rem, with the text at 1.125rem and the title above at 1.75rem. The sizes are the variables
`--note-h1` to `--note-h6`, so the editor and the page are always the same.

**The Quiet Marks Rule.** While writing, the marks of markdown are out of sight: `#### Title` looks like a title and `[[Stone|stones]]` like
its words. They come back where the cursor is: on its line for a heading, and when it touches them for words and links. Nothing moves
while the mouse is down. Marks of lists, quotes, tables and blocks of code stay.

## Layout

- **Outside a galaxy**: the list of galaxies is a column on the sky, with the sun on its right. The other pages are one column under the
  horizon, 56rem wide, or 36rem for a page with one question, as an invite. A list is one surface with a line between its rows.
- **Settings**, of a person, a galaxy or a cluster: each part has its name on the left and its fields on the right, with a line above it and no box.
- **Two-step sign-in** in Settings is a part like the others, and turning it on happens in one dialog that moves through three steps: the
  password, then the QR code (black on white in every theme, as scanners need, in a white box with the margin they need) with the key in the
  `token-row` of a token, then the ten recovery codes in two columns of `--font-code`, with Copy, "Save as a file" and Done. On the sign-in
  page the code is asked for in the same place as the password, under the heading "Enter your code", and the solar wave only comes after it.
- **In a galaxy**: a 3.5rem bar, a 16.5rem sidebar, and the page. The window itself does not scroll.
- **A star**: a bar with its place and whether it is saved on the left and the tools on the right, then the note, with its links beside it.
- **The header**: where you can go on the left; on the right the inbox and you, with a menu for your settings and signing out.

| Max width | What changes |
|---|---|
| 75rem | The links of a star go over the text instead of next to it. People in the bar are initials only. |
| 72rem | In a galaxy the name of a part of the settings is above its fields. Outside one this happens at 56rem. |
| 52rem | The sidebar is a drawer. Split view goes. The map's filters are behind "Options". |
| 45rem | Outside a galaxy the navigation is at the bottom of the screen. The header keeps the inbox and your initials. |
| 35rem | Less padding, and forms in one column. |

## Elevation & Depth

Depth comes from the surfaces and 1px lines. A part of a page is not a box: a line above it is enough. Only what lies over something else has
a shadow: menus, dialogs, the toast and the links panel on a narrow screen. Glow belongs to the sun and to the Star Map, never to cards, buttons or text.

## Shapes

The page, lists and dialogs have 12px corners, everything you press or type in has 8px, and rows in a menu have 5px. Only people,
counts and colours are round. Icons are in `src/client/js/ui.js`, on a 24px grid with a 1.75
stroke. A star is a four-pointed shape with curved sides. It is filled gold when it is the one you are in, and an outline where nothing is yet.
Wreckage is the same star, broken in two by a jagged line. A backup is a box with a lid, as for papers that are kept.

## Components

### Star Map
- **Sky**: the far stars lie in three layers that move at their own pace as you pan, over a faint band of the Milky Way. Some of them
  twinkle. The edges of the map are darker, which draws the eye to the sun.
- **Sun**: the photograph of today, in the middle, with the name of the galaxy, a soft corona that slowly turns and a gold rim. It is
  not a star: it has no page and is not counted. From far away it is drawn larger than the stars would make it.
- **Orbits**: sectors circle the sun and keep upright, so their names stay where they are. Stars without a sector have the orbits nearest
  to it. The outer orbit takes four minutes and the inner ones less. Orbits are as wide as the window allows, and nothing on them can touch.
  The orbits hold still while you point at a star or look from close by.
- **Stars**: the area grows with the number of links, and from eight links on a star has rays. Stars have four diffraction spikes and
  twinkle a little, each at its own pace. The star you point at is brighter. In a galaxy of 2,000 stars or more the small stars are
  dots; in one as large as a whole wiki, only the 1,500 stars with most links glow and the 400 with most links have rays.
- **Opening**: the first time a galaxy is seen, the sun flares and the sectors leave it as a wave, the inner orbits first.
- **Links**: thin lines that bow slightly, each half in the colour of the star at its end, so that links between sectors blend.
  Pointing at a star turns its own links gold, dims the rest, and sends light from the star along its links. Above 2,000 links they
  are straight and fainter. Above 6,000 an even share of them is drawn, always the same links, but the star you point at shows all of
  its own.
- **Sectors**: each top-level sector is a cloud of gas in its colour, with its name. The gas is made for each sector, one at a time when the
  browser has time, and fades in; until then the cloud is flat. When colour is by tag, every cloud is the same blue. The name fades
  as you come closer.
- **Names**: the stars with the most links first, and more as you zoom in. A name never covers another name, the sun or the controls over the
  map, and in the galaxy view no star. A name that gets in the way fades, it does not jump. Sector names go to the largest sectors
  first, one for each 30,000 square pixels of map, so a phone shows a few. In the orbit view only the first ring has names until you
  point at a star.
- **Card**: pointing at a star shows a card next to it with its name, its place, its links, when it last changed and up to four tags.
  It is for the eye only; the star's page says the same.
- **Warp**: clicking a star flies the map towards it in 520ms, with streaks of light, while its page is made. The page takes over once
  200ms of the flight have been seen, or later if it takes longer to load, and fades in over 240ms. With Ctrl or Cmd held there is no flight. Going back to the map pulls out of that star to where you were.
- **Legend**: three rows at most, which scroll; on a map narrower than 52rem the colours are one row that scrolls sideways. Pointing at a
  colour lights up its stars and dims the rest, and choosing it flies to them.
- **Timelapse**: the galaxy grows star by star in the order they were made. A note brought in from another app counts from the date
  in its properties (`created`, `date created` or `date`), when that is earlier than its arrival. A star that is born flares up with a ring, and light runs
  out along its links. The bar sits just above the count and the colours, however many rows they take.
- **Orbit view**: the chosen star is the sun of today. Its links are on the first ring and theirs on the second. A turn takes four
  minutes, and the rings stand still while you point at a star.
- **People**: a ring in their colour. Where somebody writes, it pulses.
- **Path and suggested links**: in one panel at the side of the map, at the bottom on a phone. A path lights up in gold and the rest of the sky
  dims. A suggestion is a dotted line, and the panel says what the two stars share.

### Importing
The card on the galaxy page imports a zip, a folder or single .md files, up to 100 MB at a time. While it works, a gold bar shows the step
in words ("Packing the notes…", "Sending the notes…", "Adding the stars…") with a count next to it. While the server adds the stars, the
bar holds still and a soft light runs along it, as nobody can say how long that takes. Then the bar goes and the summary says what came in.

### Editor
Markdown with quiet syntax colours: brackets and marks in `ink-3`, links in gold, tags in `air`. Links to stars that do not exist are dashed.
The name at somebody else's cursor goes after four seconds and comes back when they move.

**Length and outline.** The line above the title says how many words and characters the star has, in `ink-3` with tabular figures, and "12 of
1,234 words" while text is selected; on narrow screens only the words. The panel next to the note starts with the outline: its headings as
quiet buttons, further in for each level, the top level in `ink` and medium. Clicking one puts it at the top of the editor and the page.

**Drawn in the text.** In Edit, equations, diagrams, graphs and charts are drawn where they are. A block between ``` or $$ shows only its
drawing until the cursor is in it; then its source is there with the drawing below. A button with "Edit" appears with the pointer, and is always
there under a finger. A formula on a line of its own stays, with its graph below it. While a formula is half typed the last drawing stays, at half
strength, with one sentence in `danger` about what is missing. Nothing opens or closes while the mouse button is down. In Split the text has
no drawings: the page is next to it.

**Answers.** The answer of a sum comes after what was typed, in `gold-light` and semibold. The value of a name that was calculated is quieter,
in `ink-3`. Answers are never part of the text, so they cannot be selected or be wrong in an export.

**Preview card.** When the cursor is in an equation in a line or an embedded star, a card below it shows what the page will show, 250ms after
the last key. It lies over the text, so the text never moves, and goes when the cursor leaves or with Escape. In Split there is no card.

### Blocks in a note
- **Callout**: a tinted box with an icon and a title in its tone. Five tones: note, tip, warning, danger and quote. The fold has a chevron. No
  bar down its side, and a callout in a callout has no box of its own.
- **Embedded star**: a thin line around it and the star's name as a quiet link above it. A star in a star in a star stops after two, and a star that
  is around the text already is named instead of shown.
- **Equation**: in the colour of the text. The button that copies its LaTeX appears with the pointer or the focus. Under a finger it is always there, next to an equation on its own lines.
- **Diagram**: nodes in `card` with a thin cool line. It is drawn in a frame that can reach nothing, and arrives on the page as a picture.
- **Graph and chart**: eight series colours in a fixed order, checked for every kind of colour vision on `planet`. Names and numbers are in the text
  colours, never in the colour of a series. Thin marks, a quiet grid, one axis for values. Pointing at it or the arrow keys tell the numbers, and
  "Numbers" opens them as a table. A pie has its legend next to it with the shares.
- **List of stars** (dataview): a plain table or list in the text, as wide as the text, with the number of stars below it in `ink-3`. No box, no
  stripes. An empty value is a quiet dash.
- **Field** (`status:: open`): the key in Inter and `ink-2` with a colon, the value as the text around it.
- **Board in a note** (Kanban): the same columns as the Board below, smaller, and wide enough that a column that does not fit shows its edge.
- **Slider**: one under a graph for each number with a name that it uses, with the name before it and the number after it. The graph follows
  while it moves, and the text changes when it is let go.
- **A block that is wrong** says so in one sentence in `danger`, with what to do about it and its source below. Never an empty space.

**The Quiet Page Rule.** The buttons of a block (copy, source, full size, zoom) stand below it, in `ink-3`, smaller than the text.

### Tasks
One list, grouped by day (Overdue, Today, Tomorrow, In the next 7 days, Later, No day) or by star. A task that was ticked stays in place until you
leave the page, so that a slip can be undone.

The days a task is due are words ("Tomorrow", "Friday", "20 January 2027") and turn to `danger` once they have passed. A reminder is a small
bell next to the day, in `ink-3`: it is a fact about you, not about the task.

### Board
Columns have no box: a name, the number of stars in `ink-2`, and room. Only the stars are surfaces, `card` on `planet`, and `raised` under the
pointer. While a star is dragged, the column under it gets `fill` and a line in `gold-light`, as a sector does in the list of stars. The "..." on a
card does the same for a finger and for the keyboard, and the focus goes along with the star.

### On this device
- **The part in the settings of a galaxy** says what keeping it means, who can read it then, and how much it is, before the button. While it
  fetches, the progress bar of an import runs under the button.
- **Offline** is a fact and no alarm: it is said in `gold-light`, next to the name of the galaxy and where a star says "Saved". Never a layer
  over the page, and never a page that stops working because of it.
- **Only on this device**: a card above your galaxies, and only when there is something in it. Text that could not be sent has its title, the
  reason in one sentence, "Download" and "Remove".
- A page that needs the server says so in the place of its content, with "Try again".

### Clusters
A cluster is a team with galaxies of its own, as an organization on GitHub: galaxies gather in clusters. Its people have a rank,
owner, manager or member, never a role, because roles belong to the crew of a galaxy. Each galaxy in a cluster says which ranks open it
(everybody, managers and owners, or only owners) and whether they write or only read; owners always own it, and so does whoever made it.
Somebody who may not open a galaxy does not see it at all, not even as a count. A cluster's page has its name next to its
picture, then tabs for Galaxies, Members and, for owners, Settings; the current tab is underlined in gold. The picture of a cluster is
made of the pictures of its galaxies, the largest in the middle, in a cool haze for the gas between them. A galaxy that is not open to
everybody shows a lock and who can open it. Inside a galaxy the bar shows the cluster before the galaxy's name, and the crew lists the
people who are there through the cluster with their rank, changed in the cluster.

### Cluster Map
The galaxies of a cluster in the gas between them. It is the one part of a page that is wider than its column, and it fades into the page on
all sides, so it needs no box. Each galaxy is the picture from the list of galaxies, larger: two arms of its own stars in the colours of their
sectors, a warm heart, and the light of stars too small to see. It lies tilted and turns once in 110 seconds. Ten times as many stars make it
as much larger again. Lines bow, each end in the colour of the galaxy it comes from, with a little light going back and forth. Pointing at a
galaxy turns its lines gold and dims what is not connected to it. The name below a galaxy is part of a real link, which makes the map work with
the keyboard and for a screen reader; the canvas is only a picture. Choosing a galaxy is the warp of the Star Map, 520ms.

### Buttons, fields and questions
One primary button per form. Controls are 2.25rem high, and 2.75rem under a finger. A form for something new stays away until its button in
the heading is pressed, and opens above the list. Somebody without galaxies or clusters has it from the start. Deleting a star or sector asks in a dialog that says where it goes: "It moves to Wreckage, where editors can
restore it for 30 days." On a page the question takes the place of the button, as "Delete forever" does in Wreckage. Every field has a label, and errors say what to do.

### Language
HELIOS speaks English or Dutch. Every text a person reads is one whole sentence in `tr`, with what is filled in as `${...}`, so that
Dutch can put it where its grammar wants it; a sentence is never put together from English words around a name, and a count gets a
sentence of its own for one and for more. The Dutch says "je", and the words of the theme stay space: ster, sterrenstelsel, sector,
sterrenbeeld, bemanning, Sterrenkaart, Wrakstukken, de Brug, aansteken. In Settings each language is named in itself, and in Dutch the
heading also says "Language" (`lang="en"`, in `ink-2`), the way back for somebody who chose one they cannot read.

### Backups
One list in one card, with lines between the rows, and "Make a backup" as the gold button. A backup is called by the name somebody gave it, or
by its moment. Its page starts with what can be done with all of it, in quiet buttons, and then what changed since, by sector. Each row says
in words what is different ("Text changed, now in Planets"); colour only marks the lines that putting back adds and removes. Putting back one star
happens at once, because it can be undone; a sector and the whole galaxy ask first and say in numbers what will change. Afterwards a line says
what happened, with a link to the backup from just before. What waits for a permission of the browser is a fact and no alarm. Only a folder that
is gone or a disk that is full is said in `danger`.

### Files in notes
A file is a card in the column of the note, at most 30rem wide: a thin `line-strong` border on `card`, the icon of a page or of a note
of music in `ink-2`, the name in UI type at 500 with what it is under it in `ink-2` ("PDF · opens in a new tab", "WAV sound",
"Word · saved to your device"), and a square text button with an arrow down that saves it under its own name. A sound has the
browser's own player across the bottom of the card, in the colour scheme of the theme. On paper the card stays without the player
and the button. The name is the one action people reach for, so it is the link; the card itself is no button.

### Find and replace
A page like Search, for editors: two fields side by side (one under the other on a phone), two checkboxes, and "Find" as a plain
button, because finding changes nothing. The result is a list with lines between the rows: a checkbox, the star's title as a link,
where it is and how often, and up to three places in the font of notes, the old text struck through on the red of removed lines and
the new text on the green of added ones, as on the page of a backup. The gold button says how many stars ("Replace in 12 stars") and
asks in place, in numbers, saying that a backup comes first. What is inside links and the names of pictures stays, and the line above the
list says how often and what to do instead. Afterwards a bordered line says what happened, with a link to that backup.

### People
A person is a circle: their picture, or their initials on their colour (`avatar()` in `src/client/js/avatar.js`). 2rem in a list, 1.75rem in the
bar, 1.5rem in comments, 6rem in Settings. When the picture cannot be loaded, the initials are there. In a list a picture is a button that opens
it whole, in a window with the name under it; initials are not a button. The small one is a file of its own, so that a picture in HD is only
loaded when somebody asks to see it.

### Themes
Nine themes come with HELIOS (`src/shared/themes.js`, `src/client/css/themes.css`). Each is something in the sky with a light of its own, and
gives a value to every name that a theme changes: five surfaces from far to near, three inks, an accent (`gold`), a second one for tags
(`air`), and the light on the edge of the planet (`limb`). Eight are dark: the sky, the maps, the photograph of the sun and the group
colours are made for that. The ninth, Daylight (`isLight` in `src/shared/themes.js`), is ink on white under a pale blue sky. By day no star
is drawn in the strip above a page or behind a galaxy (`isDaylight()` in `theme.js`); what shows the night sky anyway, the Star Map, the
Cluster Map and the pictures of galaxies and clusters, has the class `night` and keeps the colours of HELIOS, also for its letters and
controls. Its accent is a dark amber with white on it, its shadows are soft and blue-grey, and callouts and the changes in History have
darker tones of their own. Graphs and charts take the inks of the theme (`nodeOf` in `block-plot.js`), and diagrams their light fills.

**On paper** a page is in Daylight whatever the theme (`printing()` in `theme.js`, on `beforeprint` and from the menu of a star). Only the
title and the page the text makes are printed (`@media print` at the end of `app.css` and `galaxy.css`): no bars, sidebar, panels, tools
or notices, the title as text instead of a field, and no box or heading split from what follows it. Callouts and code keep their light
tint, as backgrounds are left out by default. `test/themes.test.js` measures them: 4.5:1 or more for every text on every surface, and 3:1 for the edge of a field.

The sun, the brand and the colours of groups and people are the same in every theme. The theme on the page is `data-theme` on `<html>`,
and the same attribute on a sample in the list gives it the colours of its own theme. What counts first: a CSS file of the galaxy, the theme
of the galaxy, of its cluster, of the account, HELIOS. What you choose is on the page at once. The one that is on has a check mark, not only
a colour. The light in a sample is the edge of the planet as `sky.js` draws it, only smaller; nothing else in the interface glows. Where the accent is as light as the text, as in Moon, a link in a note has a line under it in the editor too.

A CSS file that an owner adds gives values to the names in `app.css` (see `BRIDGE` in `src/server/theme-css.js`), and nothing else outside the
text of a note. So every colour and font in the interface comes from a name, never from a fixed value: one that is fixed stays dark navy on
a brown theme. The layers are `names`, then `theme`, then everything of HELIOS, then snippets. Galaxy settings, the Star Map's sky and
every page outside a galaxy never use the file.

### Admin
The admin page, called the Bridge, is an Operate page like Settings: one card with every account, in the rows of a crew (picture, name, email, and one quiet line
of facts: how many galaxies, on how many browsers). The types show as ranks from Star Trek: Admiral (super admin), Captain (admin) and
Ensign (user); the values in the code stay superadmin, admin and user. The rank is a list only where the one who looks may change it;
otherwise it is a word, Admiral and Captain in ink, Ensign quiet. "Sign out" and "Lock" are text buttons that ask first; "Unlock" does not, because it takes nothing
away. For a super admin, "New account" is the gold button in the heading and opens its form above the list, and "Edit..." opens a window with
the name, the email address or username, and a new password, with "Delete account..." in `danger` apart from Save and Cancel. Deleting asks in
a window of its own, as in Settings, and says how many galaxies go with the account. What could let somebody into an account, or take it away,
asks for their own password, in the last field. A locked row says so with the lock and a date, and its name turns quiet; colour alone never says it. What each type may do is said once,
under the list, and so is that admins see accounts and never galaxies. For admirals, "New accounts" is a card with three radio buttons, each with a quiet line on what it means; a choice is saved at once, with a
toast. Under the new password in the Edit window, the hints for a reset link and for turning off two-step sign-in sit together, each with a
link-styled button. A reset link is made from the Edit window, from a link-styled button in the hint under the new password, and shown once in the same
`token-row` as a new token, with Copy. On the sign-in page, "Forgot your password?" is a link-styled button that shows its answer under it.
"Server backups" lists the backups as the tokens in Settings are listed, the time in full in `ink`, size and counts quiet under it, and
Delete asks in place; "Make a backup now" says "Making a backup…" while it works.
"Activity" follows as its own card: a column of times in `ink-3` with
tabular figures, and a sentence for each entry, "You" for whoever reads it.

### Plugins
What a plugin shows looks like HELIOS: its buttons, fields, tables and links get the styles of the app, and it can only set a few styles
of its own. It stays within its own box (`.plugin-box`) and never covers the page. A panel has a heading as the sections above it, and a
window says which plugin it is from. What a plugin reports starts with its name, so nobody takes its words for those of HELIOS.

### Empty states
An unlit star, a short heading, one sentence that teaches, and the next step as a button. A page that is only an empty state,
as a galaxy without stars, has it in the upper middle of the page rather than against the top.

### Sky and sun
The sky behind the pages is real, for the user's place and time: 18,850 stars, the Milky Way and 90 clouds of gas, from NASA's star
catalogues (`scripts/make-sky.js`, `stars.js`, `sky.js`, `dome.js`). It looks like the Star Map, because it is drawn with the same light: the same
stars with halos and rays, the same gas, and a Milky Way from the lower left to the upper right. Where things are and how bright is never made
up. Only what is too small to measure is: the folds in the Milky Way, the shape of a cloud, and the faintest stars, of which there are more where
NASA counted more. The window looks at the brightest part of the Milky Way that is high in the sky at that moment.
The far stars, the Milky Way and the gas behind the Star Map are made up (`map-sky.js`), because that sky is the user's own. They are seeded, so a
galaxy looks the same every time.
No stars or lines are drawn behind text, and the light of the Milky Way fades to a third there: new text on the sky goes in the list in `textBoxes`.
The credit to NASA/SDO and the AIA, EVE, and HMI science teams stays next to the photograph and in the README.

## Motion

Changes of state take 150 to 250ms. Menus and dialogs fade in over a few pixels, and go at once. The warp to a star is the one longer move, 520ms; its page waits 200ms for it at most. The sky behind
the pages stands still, also while the list of galaxies scrolls over it. On the sign-in page and that list its brightest stars twinkle, each in
two to seven seconds, and in a galaxy they do not. On the Star Map the stars twinkle and the corona turns slowly; from close by,
where the orbits hold still, they hold still too.

**The Quiet Editor Rule.** Nothing moves around the text, except what other people type and the initials of somebody who is writing. A profile
picture that is a GIF moves in the bar at the top, because its owner chose that, and stands still in the comments next to the text.

**Reactions** to a comment are pills under its text, each an emoji at 1rem and a number in tabular figures, on `--fill` with a line around
it; the ones that are yours have a gold line and a gold tint, as a pressed toggle (`aria-pressed`). A face in the comment's actions opens
the six in a menu, each with its name, and a check after the ones that are yours. There are only six, so the menu never needs a search.

**The Solar Wave Rule.** The wave of sun belongs to signing in, creating an account and signing out, and to nothing else. The one exception
is a super admin signing in: a black hole opens beside the sun, bends its light, draws it out into a stream that winds into the hole, and
pulls the page in after it, fading it from the outside in so that no edge of it shows (`black-hole.js`). In the dark that follows, "Admiral
on the bridge" and "Unlocking full access" over a gold bar; then the hole evaporates in the middle of the admin page. It takes seven and a
half seconds, once per sign-in, and any key or click skips it. With "Pause animation", reduced motion, or a browser that cannot draw it, a
black veil fades in with the same words, and the gold bar is empty and then full instead of filling. The app never explains it: it is for
super admins to find.

"Pause animation" stops moving profile pictures, the sky, the sun and the map, with its twinkling, corona, light along links and warp. With reduced motion nothing
moves, and the map appears in its final form.

## Do's and Don'ts

- **Do** keep text at 4.5:1 or more, and targets at 2.75rem on a touch screen.
- **Do** give everything that can be dragged a way with the keyboard as well.
- **Do** build every node with `h()`, so that nothing a user typed becomes HTML.
- **Do** put every text in `tr` as a whole sentence, and give it Dutch in `src/shared/words/nl.js`: a test finds the ones without.
- **Don't** use group colours in the interface, or gold for a group.
- **Don't** put a box around a part of a page, or a box in a box, or glow on controls.
- **Don't** give a button an outline: gold when it is the one thing to do, filled when it is not, only text in a row.
- **Don't** add words to the theme. The vocabulary is Galaxy, Sector, Star, Crew, Cluster, Star Map, "Warp to" and "Light".
