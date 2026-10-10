# Phase 3 addendum: pictures of the design (uploads, a furnished 3D view, photo-like renders)

Status: written on 2026-10-10 by a second session, from the owner's feedback on the local demo, and taken into
the Phase 3 plan the same day by the session that builds Phase 3 (`docs/plans/phase-3.md`, section 3). Under the
owner's standing instruction of 2026-10-09 nothing here waits for approval; the questions in section 6 have a
default each. Where the code differed from what this plan assumed, the plan was corrected (V1, V2, PV-Q7, and the
new PV-Q11 and PV-Q12); the progress log in section 9 says what is built.
Scope: the visual half of M4 (design studio) and M5 (design deck), and one change of scope in PRD 13.

## 0. What the owner said, and what it changes

On 2026-10-10 the owner tried the app: he typed six rooms, looked at the drawing and at the plan in 3D. His words:

> "the design is not so great for the place, there are wastages and i get to see 3d but i am unable to see the
> design output like this document" (`reference/01-10-26 - Mrs. Sangeetha Sathish -Interior Final Views.pdf`)

He was offered four ways forward and chose three of them:

> "make the plan to build 1, 2 and 3. three is also very important feature of this app."

1. Designers upload their own renders; the app builds the deck in the reference format.
2. A better 3D view in the app: furniture in the right sizes and colours, floors and walls, a furnished top view.
3. Photo-like renders made by the app itself, with Blender on our own server.

(The fourth, pictures made by AI, stays ruled out by Rule 2 and by Q32. Nothing in this plan uses AI.)

**This changes the PRD.** PRD 13 lists "in-house photoreal rendering" as out of scope for v1. By the owner's word
above it is now in scope, as the Blender render service of section 3 (V5 and V6). The PRD, a new ADR and
`docs/dependencies.md` say so since the start of V5 (2026-10-10). The owner's choice first reached the building
session through the second session; asked there to confirm it before the PRD was changed, he answered "what are
you waiting for?", which was taken as his yes. If that was not what he meant, the change is one commit to undo.

**What the reference deck is** (25 pages, landscape, 4:3): a cover with the firm's logo, the project's title and
the firm's address; the builder's floor plan; one furnished top view; then 22 full-page pictures, each with the
room's name at the top right (entrance, foyer, living, dining, passage, kitchen, three bedrooms, toilets,
balcony). There is no text beyond that. This is the format to match.

## 1. What you get at the end

1. **The wasted space is gone from the first drawing.** A plan typed as a list says plainly that the rooms are
   shown side by side and not in their real places, and how to put them right (the editor, or tracing).
2. **Room pictures.** On a design, each room takes pictures: uploaded by the designer, taken from the 3D view, or
   rendered by the app. They can be ordered, named, and chosen or left out of the deck.
3. **The deck in the reference format**: cover, the builder's floor plan (or ours), the furnished top view, and one
   full page per picture with the room's name. The pages with the look, the choices and the sizes stay available
   as an appendix that can be switched off.
4. **A furnished 3D view.** Wardrobes, kitchen units, TV units and the like stand against their walls in their
   real sizes and finish colours, with warnings when something does not fit. Sofas, beds, tables and plants are
   put on the floor. Floors and walls take their finishes. One click looks at a room from its door, from a
   corner, or from above.
5. **"Take a picture"** saves what the 3D view shows as a room picture, at once. It is a clean 3D sketch.
6. **"Render this view"** sends the same view to Blender on the server and returns a photo-like picture some
   minutes later: real light through the windows, shadows, reflections, wood and stone that look like wood and
   stone. It arrives as a room picture and goes into the deck like any other.

**Exit criteria**

1. The reference flat (213/4) is drawn in its real layout, furnished, and its living room is rendered from the
   same three viewpoints as the reference deck's "Living" pages; the result is in a deck beside the reference.
2. A deck made only from uploaded pictures matches the reference deck's page order and layout.
3. A module that does not fit (too wide for its wall, in front of a door, over another) is refused or warned
   about in the 3D view exactly as `placementProblems` says, with the same result from the keyboard table.
4. The same scene gives the same picture twice (same file hash, so no second render), and a render that fails or
   runs over its time leaves the design usable with its sketch pictures.
5. With the render service switched off, everything else works and the button says why it is not there.
6. The usual: two workspaces; row-level security and an isolation test for every new table; audit events;
   English, Tamil and Arabic; keyboard use and WCAG 2.2 AA; zero-cost audit; demo.

## 2. What is honest to expect

- The reference pictures were built by hand by a designer in rendering software, with bespoke details (fluted
  panels, cove lights, a swing, decoration). The app's renders will have true light and materials, but plainer
  furniture: cabinets made from their sizes, and loose furniture from a free library. They will look like a good
  photo of a simply furnished room, not like a hand-finished showpiece.
- That is why all three are built: the app's own renders for speed and for every project, the designer's own
  renders (uploads) for the pictures that have to impress.
- A render takes minutes, not seconds, on Node A's processor (section 6, PV-Q1).

## 3. Slices

They are numbered V1 to V7 so that they do not collide with S1 to S15 of `docs/plans/phase-3.md`. V1 is the open
part of S6 and S8; V2 to V4 take in the open part of S5; V5 to V7 are new.

| # | Slice | What you see |
|---|---|---|
| V1 | **Room pictures and the deck in the reference format.** Pictures on a design (attachments of a new kind; JPEG or PNG; ordered; what each sheet is called; "in the deck" yes or no). A picture belongs to the design and carries its own name, as in the reference deck ("Entrance, shoe rack"), because a design's rooms are written again as a whole on every save. The deck gets the reference layout: landscape 4:3; cover (logo, title, address line from the letterhead); the builder's drawing when the plan has one, and ours when the plan is drawn (not when it is a typed list); one full sheet per picture with its name at the top right. The furnished top view comes with V4; until then a top view is uploaded like any picture. Pictures are scaled down for the PDF so that it stays small. The present pages become the pages in words that follow the pictures and can be left out. Also here: the note on a typed plan's drawing and 3D views that says the rooms are not yet in their real places. | Upload renders, download a deck that looks like Blacker's. |
| V2 | **Sizes and shapes.** A catalogue item gets its usual width, depth and height and a shape kind (P3-Q4): wardrobe, loft, base unit, wall unit, tall unit, TV unit, shoe rack, crockery unit, study table, cot, panel, or plain box. A design's item has its place already (the wall it stands against and the distance from the corner: S5 part 2 of the Phase 3 plan, `0058_design_placement.sql`); it gains the height from the floor and its finish. In `packages/floorplan`, pure and tested first: `sceneOf(plan, design)` gives one scene (walls, openings, floors, modules with their parts, loose pieces, finishes, lights, cameras) in metres. The browser and Blender both draw from this one scene. | Nothing on screen; the fixtures pass. |
| V3 | **Furnishing in 3D.** In the 3D view of a design: pick an item, pick a wall, slide it along; it snaps (`snapToWall`) and warns (`placementProblems`). A module is drawn from its parts: carcass, shutters, handles, skirting, countertop on base units. Finishes as colours. Under the view, a table does the same from the keyboard. Camera buttons per room: from the door, from each corner, from above. | Wardrobes and kitchens stand in the flat. |
| V4 | **Loose furniture, finishes, light; "take a picture".** A small library of free models (sofa, bed, tables, chairs, TV, fan, plants, curtains) placed on the floor and turned; floor, wall and ceiling finishes from a starter set of materials, and the firm's own swatch photos; lights (windows, downlights, strips). The furnished top view. "Take a picture" keeps the view as a room picture. | A furnished flat; a sketch picture in the deck. |
| V5 | **The render service.** A new ADR and the PRD 13 change first. Blender (unmodified, its own container, version pinned) with a small worker on a new `render` queue; a script that builds the scene in Blender from the scene of V2; the picture goes to the object store as a room picture; states (waiting, rendering, done, failed), one render at a time, a time limit and a memory limit, a daily allowance per workspace in `QuotaCounter`, cache by scene hash. Off by default (`RENDER_PROVIDER=off`, with a stand-in for tests). It must also run without Docker (`BLENDER_BIN`), because Docker does not stay up on the development Mac. | A first grey render of the walls. |
| V6 | **Photo-like.** Materials with their textures, daylight through the windows from a sky picture, the room's own lights, noise removed; "Render this view" in the 3D view with a quick draft and a final quality; progress on the page and a notification when it is done; the furnished top view rendered. | A picture you could show a client. |
| V7 | **Exit.** The reference flat furnished and rendered; decks side by side with the reference; tests for both workspaces and with the service off; zero-cost audit; runbook for Node A; demo. | Demo walkthrough. |

**Order.** V1 first (it is small and gives a deck the firm can use at once). Then V2 to V4, then V5 to V7. Because
the owner called the renders "very important", the default is that V1 to V7 come before the client portal, custom
hostnames and AI (S9 to S14); see PV-Q9.

## 4. How it fits together

- **One scene, two painters.** `sceneOf` in `packages/floorplan` is the single description of a furnished flat.
  Three.js draws it in the browser; Blender draws it on the server. So what the designer arranges is what is
  rendered, and all sizes and warnings stay pure functions with tests (no arithmetic in the screens).
- **Lengths** stay whole micrometres in the plan and millimetres with 3 decimals in the tables; metres only
  inside the scene, at the edge.
- **Long work runs in a worker.** A render is a queued job. The API writes the row and queues the job in the same
  transaction, so the worker goes through `onceCommitted` (gotchas.md).
- **Blender stays a separate program.** Our code hands it a scene file and gets a picture back. The script that
  runs inside Blender lives in its own folder with its own licence note (PV-Q6).
- **Models and textures are not kept in git.** A manifest in git names each file with where it came from, its
  licence and its checksum; a script fetches them into the object store. A guard fails when a file in the
  manifest is not CC0 (or the firm's own).
- **Not AI.** Blender is a renderer. Rule 1 to Rule 4 are untouched, and no picture made here is labelled
  "Concept visual" (that label is for AI pictures; PV-Q5).
- **Node A only.** Node B is small; after a failover the render button says rendering is paused, and everything
  else, sketch pictures included, goes on working.

## 5. New dependencies (licences recorded in `docs/dependencies.md` before they are added)

| What | Why | Licence |
|---|---|---|
| Blender (current long-term release, unmodified, own container) | photo-like renders with its Cycles engine | GPL; to be confirmed and pinned when added; run as a separate program as CLAUDE.md asks for copyleft services |
| Three.js loaders for glTF (part of Three.js, already in use) | drawing library models in the browser | MIT |
| Models, textures and sky pictures from Poly Haven, ambientCG, Kenney and Quaternius | loose furniture, wood, stone, tile, daylight | CC0 each; every file listed in the manifest with its source |

Nothing paid, no account, no outside service at run time: the files are fetched once and kept on our own server.

## 6. Questions for the owner (each has a default that applies until you say otherwise)

| # | Question | Default |
|---|---|---|
| PV-Q1 | Rendering on the processor or on the graphics card? Node A's card (GTX 1660 Ti) would make renders several times faster, but needs NVIDIA's container toolkit installed on a machine shared with your other live apps. | Processor only: nothing new is installed on Node A. Render times are measured in V5 and written here; if they are too long, the card is the next step and yours to allow. |
| PV-Q2 | How many renders, and how large? | One at a time. A draft at 1280 x 960 and a final at 1920 x 1440 (4:3, as the reference deck). 20 finals per workspace per day, 10 minutes at most each. All four are settings. |
| PV-Q3 | Which loose furniture first? | What the reference deck shows: sofa (straight and L), coffee table, dining table and chairs, cots in two sizes, bedside table, TV, ceiling fan, curtains and blinds, plants, a swing, a pooja unit. Free models where a good one exists; the swing and the pooja unit are built from simple shapes. |
| PV-Q4 | Which finishes first? | A starter set of about twenty (light and dark woods, plain colours, two marbles, floor tile, wall paint) from free textures. Blacker adds its own laminates by uploading a photo of the swatch. Send Blacker's finish list and it is seeded. |
| PV-Q5 | Should pictures made by the app be marked? | No mark on the picture. The deck's last page says in one line that views are indicative and that colours and finishes may differ. An uploaded picture is never changed. |
| PV-Q6 | Blender's licence (GPL) means the small script we write to run inside Blender must carry the same licence if it is ever given to someone else. On our own server nothing is given to anyone. | Accepted: the script is kept in its own folder under the GPL and nothing else in the app is touched by it. Recorded in `docs/dependencies.md` with the other licence decisions for you to confirm. |
| PV-Q7 | Uploaded pictures: which files, how large, how many? | JPEG or PNG, up to 10 MB each, up to 40 on a design. (This plan first said 20 MB; 10 MB is the one limit for every file the app takes, and it holds a render of 4,000 pixels across as a JPEG. Say so if Blacker's renders are larger.) The deck holds a copy scaled to 2,400 pixels on the long side. |
| PV-Q8 | May a designer bring a 3D model of their own (from SketchUp or similar) for a special piece? | Not in this plan. It fits later: the scene already takes library models. |
| PV-Q9 | Do the pictures come before the client portal, custom hostnames and AI? | Yes: V1 to V7 first, then S9 to S14 of the Phase 3 plan. |
| PV-Q11 | When may a design's pictures change? | Only while it is a draft, like everything else in a design: what went to review, and what was approved, is shown as it stands. To add a render to an approved design, open it again as its next version. |
| PV-Q12 | Does a plan that was typed as a list of rooms appear as a drawing in the deck? | No. Its rooms stand side by side and not where they are in the flat, and a client would read that as the flat. Its name and area are said in words. Once the rooms are moved in the editor, or the plan is traced, it is drawn. |
| PV-Q13 | Which of Blacker's catalogue items are built as what, and what are their usual sizes? | None is filled in: an item without them is listed in a design as before and is a plain box until its line says more. Type them on each item's page, in millimetres as the trade writes them, or send the list. |
| PV-Q10 | Blender on the development Mac, to build and try the renders (about 400 MB, free). | Installed when V5 starts; say no and V5 is tried only on Node A, which needs your Tailscale sign-in first. |

## 7. What I need from you during the phase

- Nothing for V1 to V4.
- For V5 on the real server: the Tailscale sign-in for Node A and a deploy, as before; your answer to PV-Q1 if the
  measured times are too long.
- When you can: Blacker's finish list with swatch photos (PV-Q4), the logo and cover artwork for the deck (Q15),
  and a few of Blacker's own renders to try V1 with.

## 8. Risks

- **It is a large addition**: seven slices, a new service and a library of models. Phase 3 was already the largest
  phase.
- **The pictures may fall short of the reference** even when everything works (section 2). The first honest look
  is the exit of V6; uploads (V1) cover the gap meanwhile.
- **Node A is shared and has no spare graphics card by default.** A render is held to a few processor cores and a
  fixed amount of memory so that your other apps are not slowed.
- **GitHub Actions is out of minutes for October**, and Blender is a large download. The render pipeline is
  proved locally and on Node A with a tiny picture; CI checks the scene as numbers.
- **Docker does not stay up on the development Mac**, so the render container itself is first run on Node A.
- **Free models vary in quality and size.** Each is checked, made lighter where needed, and listed with its
  licence; a poor one is left out.
- **A furnishing screen is hard to make usable from the keyboard.** The table under the view is the equal path,
  not an afterthought, and is tested as such.

## 9. Progress log

- 2026-10-10: plan written from the owner's feedback and choice (1, 2 and 3). No code yet.
- 2026-10-10, the note on a typed plan (done in code): a plan typed as a list says above its drawing, and on both
  3D pages, that its rooms are not in their real places yet and that the gaps between them are not part of the
  flat.
- 2026-10-10, V1, room pictures and the deck in the reference layout (done in code): a design's page has a
  **Pictures** card. Several JPEG or PNG files are chosen at once and sent one after another; each is named after
  its file and can be renamed, moved up or down, left out of the deck, or removed (table `design_pictures` over
  an attachment of the kind `design_picture`, migration `0059_design_pictures.sql`). **Download the design deck
  (PDF)** now gives landscape sheets, four to three: the cover (logo or the firm's name, whose interiors, the
  project, the address line), the drawing as it was received, the plan as drawn, a sheet for each picture with
  its name at the top right, then the look and the rooms in words. **Download the pictures only (PDF)** leaves
  the pages in words out, as the firm's own decks do. The worker makes each picture no larger than a sheet needs
  (2,400 pixels, as a JPEG, with the browser it prints with: no new library), so a deck of twenty pictures stays
  a few megabytes; an uploaded file itself is never changed. Where the pictures end, one line says that views
  are indicative. Not in V1: the furnished top view (V4), sharing the deck by link (S8), and "about the firm",
  budget, timeline and terms pages (S8). Checked on the development machine: unit, API, database and worker
  tests with a real print (page size, page count, a picture of 3,200 pixels made 2,400), the production build,
  and the Pictures card driven in a real browser; the browser test steps are written and have not run in CI.
- 2026-10-10, V2 part 1, one scene (done in code; nothing on screen yet): `packages/floorplan/src/scene.ts`.
  `SHAPE_KINDS` (wardrobe, loft, base unit, wall unit, tall unit, TV unit, shoe rack, crockery unit, study
  table, cot, panel, plain box) with what is usual for each (`SHAPE_USUAL`: height, how far its foot is from the
  floor, depth). `partsOf(kind, size)` builds a module from its parts in whole micrometres: a wardrobe from a
  skirting, a carcass, doors of about half a metre and a handle on each; a base unit with a countertop; a table
  as a top on two sides; a cot with a mattress and a headboard. `sceneOf(plan, lines)` gives the walls, a floor
  for every room, each placed line as its parts where they stand, and places to look from (a room's door, each
  corner, above), in metres; the same plan and lines give the same scene value for value. Not yet: loose pieces,
  finishes as materials and lights (V4). Open in V2: the catalogue item's usual sizes and shape kind, and a
  design line's kind, height from the floor and finish (database, API and form).
- 2026-10-10, V2 part 2 (done in code): a line of a design that has a place also says how it is built (one of
  the twelve kinds), how far its foot is from the floor (empty takes what is usual for the kind) and its colour,
  chosen from the design's own colours (`design_items.shape_kind`, `floor_mm`, `finish`; migration
  `0060_design_item_shape.sql`). `GET /designs/:id/scene` gives the design as one scene, and both 3D pages now
  draw a scene: a wardrobe has its skirting, doors and handles in its colour, a base unit its countertop, a loft
  sits above. Colours only; materials come with V4. Still open in V2: a catalogue item's usual sizes and kind,
  so that a line picked from the catalogue brings them. Known and left for V3: from the corner the outer walls
  hide much of a room; V3 adds a camera for each room.
- 2026-10-10, V3 part 1, a room from inside (done in code): both 3D pages have **Look at**: the whole flat, or
  one room, seen from its door, from each of its corners, or from above it (the places `sceneOf` gives). Inside
  a room "Turn left" and "Turn right" turn the eye where it stands. Still open in V3: placing and sliding a
  module in the view itself with `snapToWall`, and the table that does the same from the keyboard (today a line
  gets its place in the design's form).
- 2026-10-10, "take a picture" (done in code, ahead of the rest of V4): on a draft design's 3D page, **Take a
  picture of this view** keeps what is shown as one of the design's pictures (a PNG of 1,600 by 1,200 pixels,
  called after the room that is looked at, marked as taken from the view). It is a sketch picture: it goes into
  the deck like any other, and can be renamed or left out on the design's page.
- 2026-10-10, V2 part 3, the catalogue (done in code): a catalogue item says how it is built and its usual
  width, depth and height in millimetres (the form's "In the 3D view"; `catalog_items.shape_kind`,
  `usual_width_mm`, `usual_depth_mm`, `usual_height_mm`; migration `0061_catalog_item_shape.sql`). A line of a
  design that picks the item starts with them, where nothing was typed yet. They change no price. Blacker's
  starter catalogue has none filled in: the sizes are the firm's to say (PV-Q13). V2 is complete in code.
- 2026-10-10, V3 part 2, furnishing in the view (done in code): on a draft design's 3D page, under the picture,
  **Where things stand** lists the design's lines. Each is put against a wall of its room, moved along it (typed,
  or ten centimetres at a press), taken to another wall or off it; with a mouse, "Place with the mouse" and a
  click on the floor puts the line against the nearest wall of its room (`snapToWall`). The picture follows at
  once without losing the place the eye is in, and says what does not fit with the same pure functions the
  server uses. **Save where things stand** saves only the places (`PUT /designs/:id/places`; the screen works
  from `GET /designs/:id/furnishing`). V3 is complete in code but for one thing the plan named: a module cannot
  yet be dragged with the mouse held down; it is placed by a click.
- 2026-10-10, V4 part 1, pieces on the floor (done in code): four more kinds, **sofa, table, chair, rug**, built
  from their parts (a sofa from a base, a back, two arms and seat cushions; a table from a top on four legs; a
  chair; a rug that lies under things). On the furnishing page a line is put **On the floor**: it starts in the
  middle of its room, is moved by typing how far across and down from the room's corner or by a click on the
  floor, and is turned a quarter at a time; it is told when part of it is outside the room or it lies over
  something else (`placeOnFloor`, `floorProblems`; `design_items.floor_x_mm`, `floor_y_mm`, `turn_deg`;
  migration `0062_design_item_on_floor.sql`). These are our own simple shapes: no model was downloaded and
  nothing was added to the dependencies. Still open in V4: models from a free library where a simple shape is
  not enough (PV-Q3), finishes as materials and the firm's swatches (PV-Q4), lights, and the furnished top view
  as its own sheet of the deck (today: look from above and take a picture).
- 2026-10-10, V5 part 1, the render service (done in code; real on the development Mac, not yet on Node A): the
  owner confirmed the change of scope; PRD 13, ADR-0013 and the dependency record say so. Blender 5.2.2 LTS
  (GPL, unmodified, a separate program) is installed on the Mac. `packages/integrations/render`: the stand-in
  painter, and Blender started with a job file and the script in its `blender/` folder (that folder alone is
  under the GPL), stopped when it runs over its time. A render is asked for on a draft design's 3D page (**Render
  this view**, a quick draft or final quality) from where the eye is; the API keeps the scene and the view with
  the request (`design_renders`, migration `0063`), finds a render of the same scene, view and quality instead
  of making it twice, counts it against the workspace's allowance for the day, and queues it on the `render`
  queue. The worker takes a request once, hands it to the painter, and keeps the picture with the design's
  pictures, marked as a render; what goes wrong is written on the request. The page lists the renders and reads
  the list again by itself until they are done. Off by default (`RENDER_PROVIDER`); the page says so.
  **Measured on the Mac** (4 threads, a furnished bedroom): a draft of 1280 by 960 at 32 samples in about 35
  seconds through the worker. Proved with the real Blender in `apps/worker/test-int/design-render.test.ts` (run
  with `BLENDER_BIN` set) and by looking at the pictures: walls, door and window openings, a wardrobe with its
  loft and handles, a sofa, a table and a rug, in their colours, with true light and soft shadows. Runbook:
  `docs/runbooks/renders.md`. Open in V5: the container for Node A (the worker's code with Blender beside it,
  on the `render` queue only), times measured there, and telling the person when a render is done when they
  have left the page (a notification). V6 is the look: materials with texture, daylight from a sky picture,
  bevelled edges, glass in the windows.
- 2026-10-10, V6 part 1, the look without any downloaded file (done in code): inside Blender every board has
  its edges eased a little so that they catch the light, cushions are soft at their edges, wood and laminate
  have a faint grain and cloth a fine weave, the floor is laid in 600 mm tiles, the ceiling lamps give light
  without showing as white squares, and the picture is developed the way a camera's is (bright places roll off
  instead of burning out). All of it is worked out from numbers inside Blender. Still open in V6: finishes from
  texture pictures (the firm's own swatches, PV-Q4, and free ones from a manifest), daylight from a sky picture,
  glass in the windows, door leaves, and the furnished top view rendered as its own sheet.
- 2026-10-10, V5 part 2, the container for Node A (written, not yet built anywhere): the image `render` is the
  worker's image with Blender 5.2.2 beside it (the Blender Foundation's Linux release, checked against its
  published checksum at build time); the compose service `render` takes the `render` queue only, one render at
  a time, held to four cores and 4 GB, and sits in a profile of its own so that an ordinary deploy is as before;
  the ordinary worker takes the `default` queue only. `render-selftest.ts` renders a small room and checks the
  picture: it passes on the Mac, and `images-smoke.sh` runs it in the image under production's restrictions.
  **Not proven:** the image has never been built (Docker does not stay up on the Mac, GitHub starts no jobs
  until 1 November); the list of system libraries Blender needs on Debian may be short by one. The owner's three
  steps to switch rendering on at the live site are in `docs/runbooks/renders.md`.
- 2026-10-10, found by looking at a render from above and fixed: two rooms that are drawn each with their own
  walls, a wall's thickness apart, had two walls in one place where they meet. Blender drew that stretch black
  (one plane drawn twice), and a door in one of the two walls would have been hidden by the other. `extrudeLevel`
  now raises a shared stretch once, and an opening in either wall cuts it; the script keeps the tops of walls
  that cross at a corner from sharing a plane. The 3D view in the browser draws from the same boxes. A sample
  deck of four renders of a test room (a view from above and three from inside, 1600 by 1200 at 64 samples,
  about a minute each on the Mac) was printed in the deck's layout and shown to the owner.
- 2026-10-10, the render notice (done in code): the person who asked for a render is told when it is ready, or
  that it could not be made, in the app and by e-mail or push if they chose so (notification kind `render_done`,
  migration `0064_render_notifications.sql`); the notice leads to the design. An allowance of renders that is
  running low is worded like the other allowances. V5 is complete in code but for the Node A image, which is
  written and not yet built.
