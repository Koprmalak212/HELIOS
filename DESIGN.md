---
name: HELIOS
description: A twice-daily journal under the real sky over the reader.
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
  star-1: "#c2503f"
  star-2: "#dd7a42"
  star-3: "#f4ab4c"
  star-4: "#ffdc9c"
  star-5: "#e8f0ff"
  series-mood: "#c8861a"
  series-energy: "#4f8fd9"
  sky-star-1: "#ff9b7a"
  sky-star-2: "#ffc08a"
  sky-star-3: "#ffe6bd"
  sky-star-4: "#fbf8f2"
  sky-star-5: "#c6daff"
  edge-night: "#24408a"
  edge-day: "#62b5ff"
  edge-low: "#ff9a57"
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
  figure:
    fontFamily: "Sora, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.3
  journal:
    fontFamily: "Newsreader, Georgia, serif"
    fontSize: "1.1rem"
    fontWeight: 400
    lineHeight: 1.6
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
  cell: "12px"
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

**Creative North Star: "The real sky over the reader"**

HELIOS is a dark app for short writing sessions. Every page starts in near-black space with real stars. Below it lies a blue-black planet with a curved, lit edge, and solid ultramarine cards on the planet hold the content. Gold marks actions. A score is a star, from a small red one to a large blue-white one.

The sky is calculated, not drawn. On the day page it shows the stars over the user's location, the sun's path for that date, and the length of the day as the lit part of the planet's edge.

The colours from `space` to `series-energy` are the custom properties in `public/css/app.css`, under the same names. The colours from `sky-star-1` on are written in `public/js/sky.js`, because a canvas draws them; their names exist only in this file. So do the spacing and type names and the radii `chip`, `cell` and `pill`.

**Key Characteristics:**
- Real stars above, a planet with a lit edge below
- Solid ultramarine cards with large corners
- Gold for actions, sky blue for imported events
- One five-step star for every score
- Sora for headings, Inter for the interface, Newsreader for the user's own words
- One dark theme, without shadows

## Colors

Blue-black surfaces, gold for what you can do, and star colours for how it went.

### Primary
- **Gold** (`gold`): filled buttons, the border of a selected option, today's border in the calendar, the current navigation icon, the sun's path by day, and the ring of a day that was written but not rated. Text on it is always `on-gold`.
- **Light gold** (`gold-light`): links, tags, the focus ring, primary button hover, and the text of a selected yes/partly/no choice.

### Secondary
- **Air** (`air`): events from an .ics file or feed, as text on an 18% tint of itself. Events added by hand use `gold-light` on an 18% tint of `gold`. The result of an import has a 14% `air` tint.
- **Danger** (`danger`): error text, the border of an invalid field, and the confirming delete button.

### Tertiary
- **Score stars** (`star-1` to `star-5`): red, orange, amber, pale yellow, blue-white. Used only for scores.
- **Stars in the sky** (`sky-star-1` to `sky-star-5`): from the coolest to the hottest stars in the catalogue. Used only on the canvas.
- **Planet's edge** (`edge-night`, `edge-day`, `edge-low`): dark blue by night, light blue by day, orange at sunrise and sunset. On pages with only a strip of sky, the middle of the edge is `strip-day` or `strip-night`.
- **Constellations** (`constellation-line`, `constellation-name`): faint enough to stay behind the sun's path.
- **Charts** (`series-mood`, `series-energy`): bars, dots and their keys. Both are darker than `gold` and `air`, so a bar does not look like a button or an imported event. Contrast on `card` is 5.72:1 and 5.21:1. The OKLab distance between them is 0.27, and about 0.24 or more in simulated colour blindness. Check this again if one of these colours or `card` changes.

### Neutral
- **Background** (`space`, `planet`): the sky, and the planet that fills the rest of the page. `sky.js` repeats the `planet` value, so change both together.
- **Surfaces** (`card`, `raised`, `ground`): `card` holds content. `raised` marks hover, selection and the current page. `ground` is for inputs, the tooltip and the bottom navigation.
- **Lines** (`line`, `line-strong`): `line` outlines cards and separates rows. `line-strong` outlines controls and empty rings, and draws the sun's path by night, the chart baseline and the lines between the stars in Insights.
- **Text** (`ink`, `ink-2`, `ink-3`): `ink` for content, `ink-2` for supporting text, `ink-3` for placeholders and the hours under the sky.

### Named Rules
**The Star Order Rule.** Score colours follow the order of real star colours, from cool red to hot blue-white, and each step is lighter than the one before. Keep both when changing one. The stars in the sky have their own, paler set that does not get lighter at every step, so do not merge the two.

**The Gold Ring Rule.** A gold ring in place of a star means "written, not rated". A blue-grey ring means there is no score. A filled star always means a score.

**The Two Blues Rule.** `air` means an imported event and `series-energy` means energy in a chart. Never swap them.

## Typography

**Fonts:** Sora, Inter and Newsreader, loaded from Google Fonts in `public/index.html`. In CSS, use only the variables `--font-heading`, `--font-ui` and `--font-journal`. Without a connection the fallbacks take over.

**Character:** Wide, geometric Sora names things, neutral Inter runs the app, and Newsreader, a typeface for reading, is the user's own voice.

**The Own Words Rule.** Newsreader is for what the user writes: the intention, the win, the note, and excerpts from them, both while typing and afterwards. Use the class `journal`. Nothing the app says is in Newsreader. A note's title is a heading, so it is in Sora.

### Hierarchy
- **Display** (Sora 600, 3rem; 2.25rem below 52rem): the HELIOS wordmark on the sign-in page, in capitals with 0.18em letter spacing. In the top bar it is 1.125rem.
- **Headline** (Sora 600, 1.875rem; 1.25rem below 35rem): the page title. On the sign-in card it is 1.5rem.
- **Title** (Sora 600, 1.25rem): card headings. Note titles, search results and empty states are 1.0625rem.
- **Figure** (Sora 600, 1.5rem; 1.125rem below 35rem): sunrise, day length, sunset, streak, and best and hardest day.
- **Journal** (Newsreader 400, 1.1rem): the user's own words. They stop at 68ch.
- **Body** (Inter 400, 1rem): everything else. The top bar is 0.9375rem.
- **Label** (Inter 500, 1rem): field labels, legends and buttons. "(optional)" follows in weight 400 and `ink-2`.
- **Small** (Inter 400, 0.875rem): hints, names above values, legends and table headings. Field errors use the same size in `danger`. The names above saved answers are small headings, in Sora 400 at 0.8125rem.

Text in SVG and the names of the constellations are in Inter. Event labels in the calendar and the labels in the bottom navigation are 0.75rem. Times in entries, the sky, the calendar, axes and tables use tabular figures.

## Layout

Content is at most 68rem wide with 1rem of page margin on each side. Settings uses a 38rem column. Cards are 1.25rem apart and have 1.5rem of padding, or 1.25rem on a phone.

There are two multi-column layouts: two equal columns (day, insights), and a main column with a 20rem side column (calendar, notes).

The sky is always as wide as the window and runs up behind the navigation:

- **Day page:** 486px high, or 372px when narrower than 560px. The date lies over it. Sunrise, day length and sunset follow on the planet, then the cards.
- **Other pages, and the day page without a location:** a 190px strip behind the navigation and the page title. It scrolls away with the page.
- **Sign-in page:** the sky fills the window, with the sun photograph on the left and the form on the right. The credit and the pause button are at the bottom left. Below 52rem the form is in one column under a cropped sun, with the credit below it.

| Max width | What changes |
|---|---|
| 60rem | Navigation moves from the top bar to a fixed bar at the bottom, with labels under the icons. Sign out is then only in Settings. |
| 52rem | All columns become one. The day page reads check-in, wrap-up, events. On Notes the tags come first, and only 12 until you ask for all. |
| 35rem | Phone sizes: smaller titles, figures and card padding, paired score fields stacked, and calendar event titles become dots. |
| 22rem | The page header wraps, so the title and the previous/next buttons can take separate lines. |

Fixed elements at the bottom add the device's safe-area inset.

## Elevation & Depth

There are no shadows. Depth comes from `space`, `planet`, `ground`, `card` and `raised`, plus 1px lines. The tooltip is `ground` with a `line-strong` border, and the toast is a light pill on the dark page.

### Named Rules
**The Lit Air Rule.** The only glow in the app is the air along the planet's edge, drawn on the canvas. The sign-in page also has the light of the sun and its wave. Cards, buttons, text and score stars have none.

## Shapes

Cards have large corners (18px). Inputs, navigation items, score options and tooltips use 10px. Calendar cells use 12px and calendar event labels 6px. Buttons, yes/partly/no choices, event times and the toast are full pills. Previous and next are 2.75rem circles.

The planet's edge is a wide curve, highest in the middle. Stars are round, and the brightest have four thin rays with curved sides.

Icons are drawn on a 24px grid with a 1.75 stroke, round ends and the current text colour. They are inline SVG in `public/js/ui.js`. Add new ones there in the same style.

## Components

### Sky
All skies come from `public/js/sky.js`. The stars are the 1,627 in `public/data/sky.json`, the catalogue up to magnitude 5. Only those above the planet's edge are drawn.

- **Place and time:** the day page shows today's sky as it is now, and another day's sky at its last entry, or at noon without one. The stars turn on from there. A line under the date says from which time. The strip on other pages shows the stars over the user at that moment. Without a location it uses the place of the user's timezone. The sign-in page uses the last timezone in this browser, or Amsterdam.
- **Stars:** brighter stars are larger and more opaque. Those brighter than magnitude 0.7 have rays. A day sky narrower than 560px stops at magnitude 4.
- **Constellations:** the lines are drawn at every width, the names only from 560px. Names stay clear of the heading, the sun's path, the planet and the entries.
- **Text on the sky:** `textBoxes` in `sky.js` lists the headings, navigation and other text that lie on the sky. No stars or constellation lines are drawn behind them, with a margin of 10px at the sides and 6px above and below.

**The Real Sky Rule.** On the day page, stars and sun share one projection: time of day across, height above the horizon up. Low heights get more room, so a winter sun still makes an arc. Change it for both or for neither, or the sun no longer stands at its true place among the stars. The stars are real catalogue data. Never add any as decoration.

**The Day Page Rule.** Constellations are only drawn on the day page. Other pages have the stars alone.

**The Clear Text Rule.** Text on the sky keeps a star-free area. When you put new text there, add it to the list in `textBoxes`.

### Sun path
Lies over the day page's sky, once a location is set.

- **Path:** `gold` (2.5px) by day and `line-strong` (2px) by night. On today's page the daylight still to come is at 40% opacity.
- **Day length:** the planet's edge is lit from sunrise to sunset, with orange at both ends.
- **Sun:** only today. It is the photograph, 104px wide or 76px on a small sky, moves like the one on the sign-in page, and goes behind the planet when it is low. While it is below the horizon, a short line across the path says "Now" instead.
- **Entries:** the star of the score in a dark disc, at the time of writing, with a name and time. The check-in shows its mood and the wrap-up its rating. Labels go where they cover least and have a dark outline. Each entry links to its card and has a 44px target. An entry written on another day is mentioned below the sky instead.

### Sun photograph
`sun.webp` on the sign-in page and `sun-small.webp` on the sun path. Both come from one NASA/SDO image in extreme ultraviolet light, recoloured from ember through gold to almost white and with the background removed. `src/sun-photo.js` makes new ones every day. The sun's radius is always 822/2048 of the picture's width, and `sun-show.js` relies on that and on the colours.

**The Credit Rule.** The credit to NASA/SDO and the AIA, EVE, and HMI science teams must stay: in the caption on the sign-in page at every width, in `public/img/CREDITS.txt` and in the README. The date in the caption comes from the picture.

### Star score
The only symbol for a score: mood, energy and day rating.

- **Steps:** the disc radius is 5, 6, 7, 7.75 or 8.5 in a 32-unit box, with the colours `star-1` to `star-5`. Steps 4 and 5 also have four rays, and those of step 5 are longer.
- **With text:** a saved score shows its word and number ("Low 2 of 5"). The input shows the numbers 1 to 5 and the chosen word in the legend. In the calendar and the 30-day chart, the score is in the link's accessible name. On the sun path it is only in the linked card.
- **Calendar:** all discs have the same size (radius 11) because they carry the day number. The number is white on step 1 and `on-gold` on the others. It has to be pure white: `ink` on `star-1` is only 4.31:1.
- **Input:** five real radio buttons. The selected one has a `gold` border and `raised` fill.

### Buttons
- **Primary:** `gold` with dark text, turning `gold-light` on hover. It is the main action of a form or an empty state. Two open forms on one page each have their own.
- **Outline:** transparent with a `line-strong` border, filled with `raised` on hover. Used for secondary actions, including both calendar imports. The buttons beside a page title have a `planet` fill, because they lie on the sky.
- **Text:** no border, `ink-2` text. Used for Edit, Delete, Cancel and Sign out.
- **States:** all are 2.75rem high and scale to 0.98 when pressed. Disabled buttons are at 60% opacity. While a form saves, its button is disabled and says so ("Saving…").
- **Delete:** the first click replaces the button with a question, the delete button in `danger` and "Keep", which takes focus. No dialog opens.

### Cards / Containers
Solid `card` fill, 1px `line` border, no shadow. Cards are not nested. Rows inside a card are separated by a 1px `line`.

### Inputs / Fields
- **Style:** `ground` fill, `line-strong` border and a visible label above. A hint goes below. The notes search has no visible label, only an accessible name.
- **Hover and focus:** the border turns `ink-3` on hover. Focus is the global 2px `gold-light` outline with a 3px offset.
- **Errors:** the border turns `danger`, the message appears below the field, and a summary appears above the save button. Focus moves to the first invalid field and typed text stays. A field's message goes as soon as that field changes, and the summary goes with the last one.
- **Choices:** pills around real radio buttons. The selected one has a `gold` border, `raised` fill and `gold-light` text.

### Navigation
Five items, each with an icon and a label at every width. The current page has a `raised` fill, `ink` text and a `gold` icon.

### Charts
SVG drawn at the real pixel width and redrawn on resize, so text does not scale. Charts are 260px high.

- **Last 30 days:** a constellation. Each rated day is its score star, higher for a better day, and joined by a line to the day before if that was rated too. Days without a rating are small rings at the bottom. The best and hardest day are named. On a touch screen the first tap names the day and the second opens it.
- **Weekdays:** paired bars at most 20px wide with a 4px rounded top and a 2px gap.
- **Day length:** `series-mood` dots with a 5px radius and a card-coloured outline.
- **Axes:** thin `line` grid lines with 13px labels in `ink-2`. Below 420px, weekday names shorten to two letters and the day-length axis has fewer labels.
- **Legend:** shown for two series, and for the gold ring when there is one.
- **Values:** a tooltip on pointer, and the same numbers under "Show as table" for every chart.

### Events
A time pill on the day page and a one-line label in the calendar. Gold tint is added by hand, blue tint is imported. Imported events on the day page also say "Imported". The calendar shows two events per day and then a count.

### Empty states
An empty ring, a short heading, one sentence and, where there is a next step, a button.

### Motion
Colour changes take 150ms. The toast fades and slides in over 200 to 250ms and stays for 4 seconds. Button presses and the toast's slide use `cubic-bezier(0.22, 1, 0.36, 1)`. With reduced motion on, transitions are instant.

**The One Turn Rule.** On the day page the sun marks the present, so it comes to its place only once per load: the first time a day's sky is drawn, and only if that day is today. Sun and stars then cover the last two and a half hours in 1.8 seconds. After that only the stars go on. With reduced motion, when paused, in a hidden tab, or behind the solar wave, the sun is in place at once.

**The Solar Wave Rule.** The wave belongs to signing in, creating an account and signing out, and to nothing else. It is made of the photographed sun itself, in the photograph's own colours, and starts from the largest sun in view. A small sun first swells, in 420ms. The wave takes about a second and a half, the next page shows behind it from the first quarter on, and a click or a key ends it.

**The Turning Sky Rule.** On the sign-in page and the day page the stars start at the time shown and turn along their real paths, a day in four minutes. On the sign-in page they turn around the celestial pole, which lies behind the sun. On the day page they rise on the left and set on the right, with their constellations. The strip on other pages stands still. Never add stars or make them move in another way.

- **Turning stars:** each star leaves 5° of its path behind it, and low stars twinkle most. On the day page, where stars are closer together, only those brighter than magnitude 3.6 leave a trail. Stars, lines and names fade out before they reach a text. A sky takes 2.5 seconds to get up to speed. `dome.js` draws the sign-in page's sky as you see it when looking straight up, so constellations keep their shape.
- **The moving sun:** gas circles over its face and streams off its edge, and loops of gas rise from the edge. On a small sun these are drawn thicker. It brightens while the server is busy with signing in or out, and cools down if the password was wrong.
- **Where the wave starts when signing out:** at the sun on its path, at the "Now" line while the sun is below the horizon, or at the sun in the logo on every other page. These elements have `data-sun`.
- **Pausing:** "Pause animation", next to the credit on the sign-in page and under the date on the day page, stops sun and stars on both. The browser remembers it.
- **Without it:** with reduced motion or when paused, sun and sky stand still and the pages fade over in 250ms. Without WebGL only the sun does.

## Do's and Don'ts

### Do:
- **Do** use the five-step star for every score, with its word or number in text or in the accessible name.
- **Do** calculate every sky from the catalogue, a place and a time.
- **Do** add new text on the sky to `textBoxes`.
- **Do** use `series-mood` and `series-energy` for bars and dots, and give every chart a table.
- **Do** keep buttons, inputs and navigation items at least 2.75rem high.
- **Do** put longer content on a solid card. Titles, short lines, the sun times and the notes search can lie directly on the page.
- **Do** ask for delete confirmation in place.

### Don't:
- **Don't** add random or decorative stars to a sky.
- **Don't** draw the sky's constellations on other pages than the day page.
- **Don't** remove the NASA/SDO credit.
- **Don't** use the score colours for anything other than scores.
- **Don't** use `gold` or `air` for chart series.
- **Don't** give an empty star ring a gold outline unless the day was written but not rated.
- **Don't** let the sun on the day page leave its place. It marks the present.
- **Don't** use the solar wave for other page changes.
- **Don't** add shadows or glow to cards and buttons.
