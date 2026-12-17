# Product

<!-- impeccable:product-schema 1 -->

Written from the owner's brief of 2026-12-10, which turned HELIOS from a mood journal into a note app. Lines marked
(inferred) were not stated in it.

## Platform

web

## Stack

Given in the brief: Node.js, Express and SQLite (better-sqlite3), Vite with vanilla JS, CodeMirror 6, Yjs over
WebSockets, and canvas with d3-force for the Star Map. No heavy framework. Since 2026-12-15 also KaTeX for equations and
Mermaid for diagrams, loaded only by a star that has one.

## Users

People who keep linked markdown notes, alone or with a small group, and people who come from Obsidian. Mostly at a
desk with a keyboard, sometimes on a phone to read or add something (inferred).

## Product Purpose

Write markdown notes together in real time, link them, and find your way back through links, tags, search and a map.

## Positioning

Obsidian's way of linking notes, with others in the same note at the same time, and a map that is a sky.

## Operating Context

- A galaxy holds sectors and stars, and has a crew of owners, editors and viewers
- Invites are links that the owner sends. HELIOS sends no email
- Notes come in and go out as .md files

## Capabilities and Constraints

- Runs with a single `npm start` on localhost:3000
- The Star Map stays smooth with 500 and more stars
- The server downloads a photograph of the sun from NASA every day, and the browser loads the fonts from Google
  Fonts. Both were asked for by the owner on 2026-12-10
- Notes are kept on a device only when its user asks for that, per galaxy. Then the galaxy opens and can be written in
  without a connection. Signing out removes the copies

## Brand Commitments

- Name: HELIOS
- The owner's words in the interface: Galaxy, Sector, Star, Crew, Star Map, "Warp to...", "Light the first star"
- Space theme matching the sign-in page: near-black navy, amber and gold sun accent, soft starfield, rounded cards
- Fonts: Sora for headings, Inter for the interface, Newsreader for the text of notes
- These are the look of HELIOS itself, which everybody starts with. The other themes are dark skies too, and keep the sun, the name and the words

## Evidence on Hand

None. The demo galaxies have invented users. Their notes are about the real Solar System and about mathematics.

## Product Principles

- Nobody reads or writes a galaxy they are not in, and viewers cannot edit
- No heavy animation in the editor
- Nothing typed gets lost: saving is automatic, there is a history, and every galaxy is backed up on each day that it changes
- A backup never gives anybody access, and leaves the server only when somebody asks for it
- The notes belong to their writers, who can take them out at any time (inferred)

## Accessibility & Inclusion

Keyboard-friendly and usable on a phone. WCAG 2.2 AA is the working target (inferred).
