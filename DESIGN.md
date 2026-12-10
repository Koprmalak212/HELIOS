---
name: HELIOS
description: A twice-daily journal set against the real daylight of each day.
colors:
  night: "#0b1228"
  navy: "#131c3a"
  indigo: "#24284b"
  mauve: "#443350"
  ember: "#6b4040"
  card: "#1a2444"
  raised: "#24305a"
  ground: "#121a35"
  line: "#34416e"
  line-strong: "#7280b3"
  ink: "#f6f2e9"
  ink-2: "#c3c9de"
  ink-3: "#a3acc9"
  amber: "#f6b73c"
  gold: "#ffd47a"
  dusk: "#f2936a"
  on-amber: "#1d1604"
  imported: "#93c7f5"
  danger: "#ffa596"
  sun-1: "#8a6553"
  sun-2: "#a97540"
  sun-3: "#cd9135"
  sun-4: "#f3b440"
  sun-5: "#ffdf93"
  series-mood: "#c8861a"
  series-energy: "#4f8fd9"
typography:
  display:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.06em"
  headline:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.005em"
  figure:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 650
    lineHeight: 1.25
  lead:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.45
  body:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 550
    lineHeight: 1.5
  small:
    fontFamily: "Figtree, system-ui, sans-serif"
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
    backgroundColor: "{colors.amber}"
    textColor: "{colors.on-amber}"
    rounded: "{rounded.pill}"
    padding: "0 1.1rem"
    height: "2.75rem"
  button-primary-hover:
    backgroundColor: "{colors.gold}"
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
  nav-item-current:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.night}"
    rounded: "{rounded.pill}"
    padding: "0.75rem 1.25rem"
---

# Design System: HELIOS

## Overview

**Creative North Star: "Every entry sits on that day's real sun"**

HELIOS is a dark app for short writing sessions. A fixed sky runs from deep navy at the top to dusk at the bottom. Solid navy cards sit on it and hold all content. Amber marks actions, and a sun that grows and brightens stands for a score.

The system does not use emoji faces for mood or a grid of stat tiles. It is one dark theme, set in one typeface.

The tokens above are the custom properties in `public/css/app.css`, under the same names. The radius names `chip`, `cell` and `pill`, the spacing names and the type names exist only in this file; the stylesheet writes those values directly.

**Key Characteristics:**
- A fixed navy-to-dusk sky behind solid cards
- Amber for actions, gold for links
- One five-step sun for every score
- The day's sun path, with entries as dots at the time they were written
- Flat surfaces; only the sun glows

## Colors

Cool navy surfaces with warm light on top.

### Primary
- **Amber** (`amber`): filled buttons, the selected option's border, today's border in the calendar, the current navigation icon and the daytime part of the arc. Text on it is always `on-amber`.
- **Gold** (`gold`): links, tags, the focus ring, primary button hover, the sun on the arc and the check-in dot.

### Secondary
- **Dusk** (`dusk`): the wrap-up dot on the arc and the lower end of the daylight fill.
- **Imported blue** (`imported`): events that came from an .ics file or feed. Events added by hand use gold text on an 18% amber tint; imported ones use this blue on an 18% tint of itself.
- **Danger** (`danger`): error text, the border of an invalid field and the confirming delete button.

### Tertiary
- **Sun steps** (`sun-1` to `sun-5`): dull brown to pale gold. Used only for scores.
- **Chart mood** (`series-mood`) and **chart energy** (`series-energy`): used only for chart marks and their keys.

The chart colours are not the amber and the imported-event blue. They are darker (OKLab lightness 0.67 and 0.64, against 0.82 and 0.81), so a large bar does not look like a button or an imported event. The pair was checked on two points:

- **Contrast on `card`:** mood 4.99:1, energy 4.54:1.
- **Colour-blind separation:** the OKLab distance between mood and energy is 0.27 in normal vision and about 0.24 or more in simulated protanopia, deuteranopia and tritanopia.

Check both again if either colour or the card colour changes.

### Neutral
- **Sky** (`night`, `navy`, `indigo`, `mauve`, `ember`): the page gradient, with stops at 0, 42, 70, 90 and 100%.
- **Surfaces** (`card`, `raised`, `ground`): `card` holds content. `raised` marks hover, selection and the current page. `ground` is for things set into a card, such as inputs and the land below the horizon, and for the tooltip and the bottom navigation.
- **Lines** (`line`, `line-strong`): `line` separates cards and rows. `line-strong` outlines controls and draws the horizon and chart baseline.
- **Text** (`ink`, `ink-2`, `ink-3`): `ink` for content, `ink-2` for supporting text, `ink-3` for placeholders and the hours on the arc.

### Named Rules
**The Two Blues Rule.** `imported` means an imported event and `series-energy` means energy in a chart. Never swap them.

## Typography

**Font:** Figtree, self-hosted as a variable font (400 to 700), with system-ui and sans-serif as fallbacks.

**Character:** One family does everything. Weight and size set the hierarchy.

### Hierarchy
- **Display** (700, 2.5rem; 1.75rem below 52rem): the HELIOS wordmark on the sign-in page only.
- **Headline** (700, 1.75rem; 1.375rem below 35rem): the page title, once per page.
- **Title** (650, 1.25rem): card headings.
- **Figure** (650, 1.375rem): sunrise, day length, sunset, streak, and best and hardest day. On the arc it drops to 1.125rem below 35rem.
- **Lead** (400, 1.125rem): the intention and the win in a saved entry.
- **Body** (400, 1rem): everything else. Notes stop at 68ch.
- **Label** (550, 1rem): field labels and legends. "(optional)" follows in weight 400 and `ink-2`.
- **Small** (400, 0.875rem): hints, names above values, legends and table headings. Field errors use the same size in `danger`.

Times in entries, the calendar, axes and tables use tabular figures.

## Layout

Content is at most 68rem wide with 1rem of page margin on each side. Settings uses a 38rem column. Blocks and cards are 1.25rem apart. Cards have 1.5rem of padding, or 1.25rem on a phone.

There are two multi-column layouts: two equal columns (day, insights), and a main column with a 20rem side column (calendar, notes).

| Max width | What changes |
|---|---|
| 60rem | Navigation moves from the top bar to a fixed bar at the bottom, with labels under the icons. Sign out is then only in Settings. |
| 52rem | All columns become one. The day page reads check-in, wrap-up, events. |
| 35rem | Phone sizes: smaller page title and card padding, paired score fields stacked, calendar event titles become dots, and the 30-day strip becomes rows of 10. |
| 22rem | The page header wraps, so the title and the previous/next buttons can take separate lines. |

Fixed elements at the bottom add the device's safe-area inset.

## Elevation & Depth

Surfaces have no box shadows. Depth comes from `ground`, `card` and `raised`, plus 1px lines. The tooltip is `ground` with a `line-strong` border, and the toast is a light pill on the dark page.

### Shadow Vocabulary
- **Sun glow** (`filter: drop-shadow(0 2px 12px rgb(246 183 60 / 0.7))`): the sun on the arc while it is above the horizon.

### Named Rules
**The Only The Sun Glows Rule.** Glow belongs to the sun on the arc and to score suns 4 and 5. Cards, buttons and text have none.

## Shapes

Cards have large corners (18px). Inputs, navigation items, score options and tooltips use 10px. Calendar cells use 12px and calendar event labels 6px. Buttons, yes/partly/no choices, event times and the toast are full pills. Previous and next are 2.75rem circles.

Icons are drawn on a 24px grid with a 1.75 stroke, round ends and the current text colour. They are inline SVG in `public/js/ui.js`. Add new ones there in the same style.

## Components

### Buttons
- **Primary:** amber fill with dark text, turning gold on hover. It is the main action of a form or an empty state. Two open forms on one page each have their own.
- **Outline:** transparent with a `line-strong` border, filled with `raised` on hover. Used for secondary actions, including both calendar imports.
- **Text:** no border, `ink-2` text. Used for Edit, Delete, Cancel and Sign out.
- **States:** all are 2.75rem high and scale to 0.98 when pressed. Disabled buttons are at 60% opacity. While a form saves, its button is disabled and says so ("Saving…").
- **Delete:** the first click replaces the button with a question, the delete button in `danger` and "Keep", which takes focus. No dialog opens.

### Cards / Containers
Solid `card` fill, 1px `line` border, no shadow. Cards are not nested. Rows inside a card are separated by a 1px `line`.

### Inputs / Fields
- **Style:** `ground` fill, `line-strong` border and a visible label above. A hint goes below. The notes search has no visible label, only an accessible name.
- **Hover and focus:** the border turns `ink-3` on hover. Focus is the global 2px gold outline with a 3px offset.
- **Errors:** the border turns `danger`, the message appears below the field, and a summary appears above the save button. Focus moves to the first invalid field and typed text stays. A field's message goes as soon as that field changes, and the summary goes with the last one.
- **Choices:** pills around real radio buttons. The selected one has an amber border, `raised` fill and gold text.

### Navigation
Five items, each with an icon and a label at every width. The current page has a `raised` fill, `ink` text and an amber icon.

### Sun score
The only symbol for a score, for mood, energy and day rating.

- **Steps:** the disc radius goes from 7 to 11 in a 32-unit box while the colour goes from `sun-1` to `sun-5`. Steps 4 and 5 also have a halo, at 20% and 34% opacity.
- **No score:** an empty ring in `line-strong`. An amber ring means the day was written but not rated.
- **With text:** a saved score shows its word and number ("Low 2 of 5"). The input shows the numbers 1 to 5 and the chosen word in the legend. In the calendar and the 30-day strip, the score is in the link's accessible name.
- **Calendar:** all discs have the same size because they carry the day number. Only colour and halo differ there.
- **Input:** five real radio buttons. The selected one has an amber border and `raised` fill.

### Sun arc
The card at the top of the day page, once a location is set. It shows sunrise, day length and sunset above the sun's path for that date and place.

- **Path:** amber (3px) by day and `line-strong` (2px) by night. On today's page the daylight still to come is at 40% opacity. A longer day gives a wider and higher arc.
- **Sky and land:** the card has its own navy-to-dusk gradient. The area under the daytime path is filled from amber to dusk, and everything below the horizon is `ground`.
- **Sun:** shown only today. Gold and glowing above the horizon; an amber outline below it.
- **Entries:** dots at the time of writing, gold for the check-in and dusk for the wrap-up, each with a name and time. Labels are placed where they cover least of the path, the horizon, the dots and each other. The dots link to the entry and have a 44px target. An entry written on another day is mentioned below the arc instead.
- **Size:** 288px high with a label every 3 hours. When the arc is narrower than 560px, it is 240px high with a label every 6 hours.

### Charts
SVG drawn at the real pixel width and redrawn on resize, so text does not scale. Charts are 260px high.

- **Marks:** paired bars at most 20px wide with a 4px rounded top and a 2px gap, and dots with a 5px radius and a card-coloured outline.
- **Axes:** thin `line` grid lines with 13px labels in `ink-2`. Below 420px, weekday names shorten to two letters and the day-length axis has fewer labels.
- **Legend:** shown when there are two series.
- **Values:** a tooltip on pointer, and the same numbers under "Show as table" for every chart.

### Events
A time pill on the day page and a one-line label in the calendar. Amber tint is added by hand, blue tint is imported. Imported events on the day page also say "Imported". The calendar shows two events per day and then a count.

### Empty states
An empty sun ring, a short heading, one sentence and, where there is a next step, a button.

### Motion
Colour changes take 150ms. The toast fades and slides in over 200 to 250ms and stays for 4 seconds. Movement uses `cubic-bezier(0.22, 1, 0.36, 1)`. With reduced motion on, transitions are instant.

## Do's and Don'ts

### Do:
- **Do** use the five-step sun for every score, with its word or number in text or in the accessible name.
- **Do** use `series-mood` and `series-energy` for chart marks, and give every chart a table.
- **Do** keep buttons, inputs and navigation items at least 2.75rem high.
- **Do** put content on a solid card rather than long text directly on the sky.
- **Do** ask for delete confirmation in place.

### Don't:
- **Don't** use emoji faces or another symbol for a score.
- **Don't** turn figures into a grid of stat tiles.
- **Don't** use the sun steps for anything other than scores.
- **Don't** use amber or imported blue for chart series.
- **Don't** add shadows or glow to cards and buttons.
