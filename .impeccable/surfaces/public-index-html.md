---
version: 1
slug: "public-index-html"
primary_target: "public/index.html"
related_targets: []
---

# HELIOS app

Mode: Operate. All signed-in views (Today/day, Calendar, Notes, Insights, Settings) and the sign-in page
share one shell. Audience and job: see PRODUCT.md. Primary action on the day view: save the check-in or
the wrap-up. Constraints: no framework, no chart library, works on a phone.

This contract was written down after the build, from the decisions taken at its start in docs/PLAN.md.

## Direction contract

THESIS: Every entry sits on that day's real sun. Refuses the mood-tracker default of emoji faces and a grid of stat tiles.

OWN-WORLD: A fixed sky that runs from deep navy to dusk, solid navy cards with 1px indigo lines and large
corners, amber for actions and links, and a five-step sun (small and dull to large and glowing) as the only
symbol for a score. Blue marks imported events and energy. Figtree throughout.

STORY: The visitor sees how much light the day has, writes in under a minute, and later recognises good and
hard days by their brightness.

FIRST VIEWPORT: The date, then a full-width sun arc card with sunrise, day length and sunset above it and the
entries as dots on the path. The check-in and wrap-up sit directly below, side by side on desktop and stacked
on a phone, each with its own save button.

FORM: Day page with an arc on top. seed: none (pinned), by the brief: "Warm sun theme: a deep navy-to-dusk
background, amber/gold accents, rounded cards, clean sans-serif font" and "day view with sunrise/sunset/day
length and SVG sun arc, entries as dots at time written".

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
