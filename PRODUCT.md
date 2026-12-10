# Product

<!-- impeccable:product-schema 1 -->

Written from the build brief of 2026-12-10, which asked for work to proceed without an
approval round. Lines marked (inferred) were not stated in the brief.

## Platform

web

## Stack

Given in the brief: Node.js and Express, SQLite via better-sqlite3, plain HTML/CSS/JS from
`/public` with no framework and no build step, SVG charts without a chart library.

## Users

People who keep a short journal twice a day and want to see how mood and energy line up with
daylight. Usually on a phone, shortly after waking and before bed, often while it is dark (inferred).

## Product Purpose

Record a morning check-in and an evening wrap-up each day, link those notes to each other and to
calendar events, and show mood and energy against day length.

## Positioning

Every entry sits on the actual sun of that day at the user's own location.

## Operating Context

- Morning check-in: mood, energy, hours slept, "Today I want to..."
- Evening wrap-up: day rating, one win, a note, and whether the morning intention was done
- Calendar events are added by hand or imported from an .ics file or feed

## Capabilities and Constraints

- No external APIs or keys; sun times are calculated locally
- An exception, asked for by the owner on 2026-12-10: the server downloads a new photograph of the sun from
  NASA every day. It needs no key, sends nothing about the user, and the app works the same without it
- Also asked for by the owner on 2026-12-10: the browser loads the fonts from Google Fonts
- Runs with a single `npm start` on localhost:3000
- Not in the prototype: Google Calendar sync via OAuth, email reminders, a mobile PWA

## Brand Commitments

- Name: HELIOS
- Space theme, asked for by the owner on 2026-12-10: "redesign the front end make it space themed".
  It replaces the "warm sun theme" and its "deep navy-to-dusk background" from the build brief
- Still pinned by the build brief: "amber/gold accents, rounded cards"
- Fonts, chosen by the owner on 2026-12-10: Sora for the wordmark, headings and big numbers, Inter for the
  interface, Newsreader for "the writing itself"

## Evidence on Hand

None. The demo account is synthetic and labelled as such.

## Product Principles

- A check-in takes under a minute (inferred)
- Journal data is private: no user can read or change another user's data
- The user can take all of their data out at any time

## Accessibility & Inclusion

Works on a phone. WCAG 2.2 AA is the working target (inferred).
