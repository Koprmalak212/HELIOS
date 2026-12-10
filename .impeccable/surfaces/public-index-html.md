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

The owner asked for a redesign on 2026-12-10: "redesign the front end make it space themed". They prefer
results over question rounds, so the direction was chosen without a decision page. Product behaviour, copy
and server code stayed as they were.

## Direction contract

THESIS: A star atlas of the sky over the reader. The stars, the sun and the length of the day are real for
their place, date and time. Refuses the space default of a random starfield, neon edges and a cockpit.

OWN-WORLD: Near-black space above, a blue-black planet below, and between them the planet's curved edge with
its lit air. Ultramarine cards with large corners. Gold for actions, sky blue for imported events. Real star
colours carry the scores, from a small red dwarf (1) to a large blue-white star with rays (5). Sora for
headings, Inter for the interface and Newsreader for the user's own words, as the owner asked on 2026-12-10. The sun is a NASA/SDO photograph, new every day.

STORY: The visitor opens the day and sees their own sky, writes in under a minute, and later recognises good
and hard days by the kind of star.

FIRST VIEWPORT: The date lies over a sky as wide as the window: about 1,600 catalogue stars and the
constellations, the sun's path at its true height, and the planet's edge lit from sunrise to sunset, so the lit
stretch is the day length. Entries are dots on the path. Sunrise, day length and sunset follow, then the
check-in and wrap-up. Navigation is a normal top bar, or tabs at the bottom of a phone.

SIGNATURE: The sky is calculated, not drawn. On the day page the sun comes to its place once, when the app opens,
and the stars turn on from that moment, a day in four minutes. Other pages only have a low, still strip of the same
sky without constellations. On the sign-in page the sky over the visitor's timezone (Amsterdam by default) turns
around the sun at the same pace. The photographed sun moves on both pages. Signing in throws its gas across the
window as a wave with the day page behind it (owner, 2026-12-10: "animate the login page, when you log in correctly
make the sun blast a solar wave as you log in"), and signing out does the same the other way round (owner,
2026-12-10: "animate the home page in the same way and when logging out make the displaying sun burst into the login
page"). One button pauses all of it, and with reduced motion nothing moves. Insights shows the last 30 days as a constellation, with the rating as height.

FORM: Day page under a calculated sky. seed:47a0bd67ca40fbd1

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
