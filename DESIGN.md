---
name: HELIOS
description: Markdown notes as stars, written together under a real sky.
colors:
  space: "#03050c"
  planet: "#070c1c"
  card: "#0f1835"
  raised: "#1c2955"
  ground: "#0a1128"
  line: "#27356a"
  line-strong: "#6f82c4"
  ink: "#f3f6ff"
  ink-2: "#bcc8ea"
  ink-3: "#98a7d4"
  gold: "#ffbe3d"
  gold-light: "#ffd685"
  on-gold: "#1c1300"
  air: "#7cc2ff"
  danger: "#ffa596"
  code: "#b9dcff"
  selected: "#2f4487"
  match: "#4a3c1a"
  group-1: "#338ced"
  group-2: "#e76624"
  group-3: "#00a888"
  group-4: "#d28e05"
  group-5: "#e24d8b"
  group-6: "#0aac23"
  group-7: "#9887ef"
  group-8: "#eb6263"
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
    fontSize: "3rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.18em"
  headline:
    fontFamily: "Sora, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Sora, sans-serif"
    fontSize: "1.25rem"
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
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.5
  small:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  chip: "6px"
  radius-s: "10px"
  radius: "18px"
  pill: "999px"
spacing:
  label-gap: "0.4rem"
  control-gap: "0.5rem"
  block-gap: "1.25rem"
  card-padding: "1.5rem"
  card-padding-phone: "1.25rem"
components:
  button:
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 1.1rem"
    height: "2.75rem"
  button-hover:
    backgroundColor: "{colors.raised}"
  button-primary:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.on-gold}"
    rounded: "{rounded.pill}"
    padding: "0 1.1rem"
    height: "2.75rem"
  button-primary-hover:
    backgroundColor: "{colors.gold-light}"
  button-text:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "0 0.75rem"
    height: "2.75rem"
  button-text-danger:
    textColor: "{colors.danger}"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
    padding: "{spacing.card-padding}"
  input:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-s}"
    padding: "0.6rem 0.85rem"
    height: "2.75rem"
  nav-item:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.radius-s}"
    padding: "0 0.85rem"
    height: "2.75rem"
  nav-item-hover:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
  nav-item-current:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.space}"
    rounded: "{rounded.pill}"
    padding: "0.75rem 1.25rem"
---

# Design System: HELIOS

## Overview

**Creative North Star: "A real sky, and a map you write yourself"**

HELIOS is a dark app for long writing sessions. Outside a galaxy you see the real sky with the sun of today.
Inside one, panels float in space: the tree on the left, the note or the map on the right. The sky is calmer there,
because the text is what matters. The Star Map is where the theme is strongest, and it is made of the user's own notes.

The colours up to `match` are custom properties in `client/css/app.css`, under the same names. The `group` colours are in
`shared/colors.js`, with the colours of people. The canvas code in `sky.js` and `map-canvas.js` repeats some values.

## Colors

- **Gold** (`gold`, `gold-light`): filled buttons, the current page, links between stars, the focus ring. Text on `gold` is `on-gold`.
- **Air** (`air`): tags, everywhere.
- **Danger** (`danger`): errors and deleting.
- **Surfaces** (`space`, `planet`, `ground`, `card`, `raised`): `planet` is the page, `ground` the sidebar and inputs, `card` a group
  of settings, `raised` what is selected.
- **Text** (`ink`, `ink-2`, `ink-3`): content, supporting text, and the least important facts.
- **Groups** (`group-1` to `group-8`): sectors or tags on the Star Map.

**The Group Order Rule.** Groups take their colours in the fixed order, and neighbours in that order can be told apart with
every kind of colour vision. A ninth group is `group-none`, never a new colour. Filters do not change a colour.
Colour is never the only sign: sectors have their name on the map, and there is a legend.

**The Person Rule.** A person has one colour, from Settings, for their cursor, initials, dot in the tree and pulse on the map.
It always comes with their name, or with their initials and a label.

## Typography

Sora for titles, Inter for the interface and Newsreader for the text of notes, loaded from Google Fonts in `client/index.html`. Use the
variables `--font-heading`, `--font-ui`, `--font-note` and `--font-code`.

**The Own Words Rule.** Newsreader is for what people write in a star, while typing and afterwards, and for excerpts in search. Nothing the
app says is in Newsreader. A title is a heading, so it is in Sora.

A line of a note is at most 46rem wide. The text starts where the title starts, in the editor and on the page.

## Layout

- **Outside a galaxy** (galaxies, settings, sign in): a column of cards on the sky, with the sun on the right of the list of galaxies.
- **In a galaxy**: a 3.5rem bar, a 17.5rem sidebar, and the page. The window itself does not scroll.

| Max width | What changes |
|---|---|
| 75rem | The links of a star go over the text instead of next to it. People in the bar are initials only. |
| 52rem | The sidebar is a drawer. Split view goes. The map's filters are behind "Options". |
| 35rem | Less padding, and forms in one column. |

## Elevation & Depth

Depth comes from the surfaces and 1px lines. Only what lies over something else has a shadow: menus, dialogs and the links panel on
a narrow screen. Glow belongs to the sun and to the Star Map, never to cards, buttons or text.

## Shapes

Panels and cards have 18px corners, rows and inputs 10px, and buttons are pills. Icons are in `client/js/ui.js`, on a 24px grid with a 1.75
stroke. A star is a four-pointed shape with curved sides. It is filled gold when it is the one you are in, and an outline where nothing is yet.
Wreckage is the same star, broken in two by a jagged line.

## Components

### Star Map
- **Sun**: the photograph of today, in the middle, with the name of the galaxy. It is not a star: it has no page and is not counted.
- **Orbits**: sectors circle the sun and keep upright, so their names stay where they are. Stars without a sector have the orbits nearest
  to it. The outer orbit takes four minutes and the inner ones less. Orbits are as wide as the window allows, and nothing on them can touch.
  Everything holds still while you point at a star or look from close by.
- **Stars**: the area grows with the number of links, and from eight links on a star has rays.
- **Links**: thin lines. Pointing at a star turns its own links gold and dims the rest.
- **Sectors**: each top-level sector is a faint cloud with its name. The name fades as you come closer.
- **Names**: the stars with the most links first, and more as you zoom in. A name never covers another name, and in the galaxy view no star. A name that gets in the way
  fades, it does not jump.
- **Orbit view**: the chosen star is the sun of today. Its links are on the first ring and theirs on the second. A turn takes four
  minutes, and the rings stand still while you point at a star.
- **People**: a ring in their colour. Where somebody writes, it pulses.

### Editor
Markdown with quiet syntax colours: brackets and marks in `ink-3`, links in gold, tags in `air`. Links to stars that do not exist are dashed.
The name at somebody else's cursor goes after four seconds and comes back when they move.

### Buttons, fields and questions
One primary button per form. Deleting a star or sector asks in a dialog that says where it goes: "It moves to Wreckage, where editors can
restore it for 30 days." On cards the question takes the place of the button, as "Delete forever" does in Wreckage. Every field has a label, and errors say what to do.

### Empty states
An unlit star, a short heading, one sentence that teaches, and the next step as a button.

### Sky and sun
The stars behind the pages come from a catalogue of real ones (`sky.js`, `dome.js`), for the user's place and time. Only the far stars behind the Star
Map are made up, because that sky is the user's own. No stars are drawn behind text: new text on the sky goes in the list in `textBoxes`.
The credit to NASA/SDO and the AIA, EVE, and HMI science teams stays next to the photograph and in the README.

## Motion

Changes of state take 150 to 250ms. The sky turns on the sign-in page and the list of galaxies, and stands still in a galaxy.

**The Quiet Editor Rule.** Nothing moves around the text, except what other people type and the initials of somebody who is writing.

**The Solar Wave Rule.** The wave of sun belongs to signing in, creating an account and signing out, and to nothing else.

"Pause animation" stops the sky, the sun and the map. With reduced motion nothing moves, and the map appears in its final form.

## Do's and Don'ts

- **Do** keep text at 4.5:1 or more, and targets at 2.75rem on a touch screen.
- **Do** give everything that can be dragged a way with the keyboard as well.
- **Do** build every node with `h()`, so that nothing a user typed becomes HTML.
- **Don't** use group colours in the interface, or gold for a group.
- **Don't** put cards in cards, or glow on controls.
- **Don't** add words to the theme. The vocabulary is Galaxy, Sector, Star, Crew, Star Map, "Warp to" and "Light".
