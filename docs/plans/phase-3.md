# Phase 3 plan: floor plan, design studio, deck, client portal, custom hostnames, AI

Status: written on 2026-10-10 with defaults, under the owner's standing instruction of 2026-10-09 ("build all the
remaining phases and do not stop"). Nothing here waits for approval; the questions in section 5 have a default each,
and an answer from the owner at any time changes the default. No code is written yet: Phase 5 is being built in the
same working tree, and Phase 3 starts when that work is at a clean point (section 7, first risk).
Scope: PRD section 11 Phase 3 (M3 floor plan intake, M4 design studio, M5 design deck, M6 client portal, PRD
sections 7 and 8, custom hostnames from section 5).

**What unblocked it.** The owner closed Q32 on 2026-10-10: no local models at all. His words: "don't use ollama or
local model from mac, you can use groq model from cloud with groq api key" and "please leave stable diffusion and
build the app using three.js, konva and playwright". So:

- No Ollama, no Mac worker, no Stable Diffusion on Node A, no NVIDIA toolkit, no `local_only` AI policy.
- The design tools are Konva (drawing the plan in 2D), Three.js (the 3D view) and Playwright (printing the deck).
  All three are MIT or Apache-2.0 and already recorded in `docs/dependencies.md`.
- Pictures of rooms come from the designer's uploads and catalogue moodboards. The app makes no AI pictures.
- AI (reading a floor plan, writing text) is the cloud chain in `config/ai-models.allowlist.json`, unchanged. The
  owner named Groq and did not mention Google AI Studio, so nothing is removed (Rule 3); see P3-Q1.

**The order is deliberate: design first, AI last.** Slices S1 to S8 need no AI and no key. They give the whole
manual path, which the PRD requires anyway (every AI feature must work with AI off). AI is then added on top as a
quicker way to fill in the same data.

## 1. What you get at the end

1. **A floor plan in the app.** Upload a PDF, a picture or a DXF, or start blank. Trace the walls and rooms on
   top of it, or just type a list of rooms with their length and width. Set the scale from one known measurement.
2. **The plan in 3D.** Walls are raised from the plan; catalogue items (wardrobe, kitchen units) are placed against
   walls, and the app warns when something does not fit or blocks a door.
3. **A design per project.** Style, colours and budget tier; choices room by room (modules, finishes, lighting,
   ceiling, flooring, walls); pictures per room; versions, with a review inside the firm before the client sees it.
4. **A first estimate by itself.** The placed modules and the room measurements become a draft quote at your rate
   card (arithmetic in `packages/calc`, never AI). Staff check it before the client sees it.
5. **The design deck as a PDF and a link**: cover, about the firm, floor plan, top view, room pages, materials,
   budget, timeline, terms, contact. In your branding and the client's language. You see when it was opened.
6. **A client portal.** The client signs in with a link sent to them (no password) and sees their projects, decks,
   quotes and invoices; chooses between options per room and sees the price change; pins comments on pictures;
   approves room by room; downloads PDFs; sees how to pay.
7. **Your own web address** for the portal and decks (for example `design.blackerinteriors.com`), set up from a
   screen that shows the two DNS records to add and waits until they work.
8. **AI as a helper, where allowed:** it reads an uploaded plan into a room list for staff to check, and drafts
   text for the deck. Personal details on the plan are blurred on our own server before anything is sent out.
9. **The self-serve generator.** A visitor on your address uploads a plan, confirms the rooms, picks a style, sees
   a budget range and downloads an "Indicative" deck after giving contact details. A lead is created with it.

**Exit criteria** (PRD 11):

1. `reference/WhatsApp Image 2026-10-03 at 22.20.58.jpeg` (the reference floor plan) is processed in manual mode
   and in AI mode.
2. The deck is comparable to `reference/01-10-26 - Mrs. Sangeetha Sathish -Interior Final Views.pdf`.
3. The self-serve flow on a test custom hostname creates a lead.
4. The AI fallback test passes (PRD 12.2), and the fixtures of PRD 12.3 (domains) and 12.4 (AI compliance) pass.
5. The eval harness runs against the eval set and stores its results.
6. The usual: two workspaces; every new table with row-level security and an isolation test; every change
   audited; English, Tamil and Arabic, right-to-left included; accessibility checks; works with AI policy "off";
   zero-cost audit; demo.

## 2. What is not in Phase 3

- AI pictures of rooms and full CAD editing (PRD 13, and Q32). Photo-like renders were on this list until
  2026-10-10: the owner then asked for them, made with Blender on our own server (ADR-0013, slices V5 to V7 of
  `docs/plans/phase-3-visuals.md`).
- An in-app assistant and search by meaning (PRD 7.2 marks both "later"). Catalogue search stays keyword search.
- LangGraph, LangChain agents, LangSmith (forbidden or not approved; CLAUDE.md).
- In the portal: the schedule and site photos appear when Phase 5 has them; paying by card (no gateway in v1);
  signing inside the portal (P4-Q16 stands: the contract is signed elsewhere and the copy attached).
- Sending e-mail from the workspace's own domain (ADR-0009 leaves it for later).
- Custom hostnames on staging (ADR-0009: production only) and apex domains.
- The general project document store (M16): PRD 11 puts it in no phase. See P3-Q12.

## 3. Slices

| # | Slice | What you see |
|---|---|---|
| S1 | **Tidy after Q32.** The `local_only` policy goes (migration, API, screens, messages); the PRD, ADR-0006, ADR-0011 and `docs/non-negotiables.md` lose their "if Q32 keeps local models" wording. No model ID is touched. | Nothing new; the AI setting has three values. |
| S2 | **Geometry engine.** `packages/floorplan`: the plan as JSON Schema (ADR-0005) with generated Zod; areas, valid shapes, scale from one measurement, a room list turned into a plan, walls raised into 3D shapes, snapping to walls, clearance checks. Pure, test-first, above 90% coverage. | Nothing on screen; the fixtures pass. |
| S3 | **Floor plan intake.** `floor_plans`, `rooms`, `openings`, `assets`; upload of PDF, PNG, JPG, DXF (PDF pages turned into pictures and DXF read in the worker); start blank; the room list form. | A plan on a project, from a file or from a typed list. |
| S4 | **2D editor (Konva).** Trace walls and rooms over the picture, doors and windows, scale calibration, "verified by staff". Everything the canvas does can also be done from the room table with the keyboard. | Draw and check a plan. |
| S5 | **3D view (Three.js).** Walls raised from the plan, top view, catalogue modules placed against walls with warnings; "take a picture" saves a view as a room picture. | Walk around the flat. |
| S6 | **Design studio.** Style library (the nine styles of M4), palettes, material boards; room-by-room choices; pictures per room from uploads and catalogue moodboards; design versions with internal review. | A design ready for review. |
| S7 | **First estimate.** A draft quote (Phase 2's quote) from the placed modules and room measurements at the rate card; staff review. Engine in `packages/calc`. | "Make estimate" on a design. |
| S8 | **Deck.** `decks`, `deck_versions`, `deck_views`; templates in `packages/pdf-templates`, printed by the worker's Playwright; lockable sections; share by link, e-mail or WhatsApp click-to-chat; opens, time per page, downloads. | Download and share the deck. |
| S9 | **Client portal.** Sign-in by link; projects, decks, quotes, invoices; options per room with live price; pinned comments; approval per room; downloads; how to pay. | The client's own view. |
| S10 | **Custom hostnames.** `packages/integrations/cloudflare` with a stand-in; the set-up screen; worker job `hostname-poll`; the cap of 100 in `QuotaCounter`; an unverified address answers 404 (PRD 12.3). | Your own address, once the DNS records are in. |
| S11 | **AI: first checks and the worker.** The four checks of Q39 against the approved models only (`docs/evals/spikes.md`); `apps/ai-worker` (Python 3.12, LangChain) on the `ai` queue; `packages/ai` (queueing, prompts); Pydantic generated from the same schema; `AiJob`, `AiUsage`, `AiConsent`, `TenantAiKey`, `AiPlan`; the router with shared allowances, per-workspace caps, fair sharing, cache by file, circuit breaker; the CI checks of Rule 4. Tested with stand-in providers (PRD 12.2, 12.4). | AI settings and a usage view; no feature yet. |
| S12 | **Consent and blurring.** The consent screen; crop to the plan; Tesseract and patterns in `apps/worker` blur names, phones, e-mails, addresses and ID numbers; staff adjust the boxes; a doubtful result goes to staff, never to the cloud. | "Before we send this" screens. |
| S13 | **AI reads the plan, AI writes text.** `floorplan.read` with one repair pass, then the next model, then manual; low-confidence items highlighted in the editor; `text.generate` for deck wording; `moderation.check` for uploads; the eval harness (`AiEvalRun`). | "Read with AI" on an uploaded plan. |
| S14 | **Self-serve generator.** The public flow and the embeddable widget on the workspace's address: crop, consent, upload, confirm rooms, pick styles, budget range, contact details, the "Indicative" deck, a lead in the pipeline. Groq steps only for visitors. | A stranger gets a deck; you get a lead. |
| S15 | **Exit.** End-to-end tests for both workspaces and with AI off; zero-cost audit; demo; docs. | Demo walkthrough. |

**Pictures first (owner's choice of 2026-10-10, after the first demo).** The owner asked for three things: his
designers' own renders in a deck laid out like the firm's own, a furnished 3D view, and photo-like renders made
by the app with Blender on our own server. They are planned in `docs/plans/phase-3-visuals.md` as slices V1 to
V7, and they come before S9 to S14. V1 is the open part of S6 and S8 (pictures on a design, the deck's layout);
V2 to V4 take in the open part of S5 (sizes and shapes, furnishing in 3D, "take a picture"); V5 to V7 are new (the
render service). V5 changed the PRD's scope (PRD 13 listed in-house photoreal rendering as out of scope for v1) and
adds Blender as a separate program: the owner confirmed it on 2026-10-10 and it is recorded in ADR-0013.

## 4. New dependencies (licences recorded in `docs/dependencies.md` before they are added)

All of these are already listed there as planned; versions are pinned when each is added.

| What | Why | Licence |
|---|---|---|
| Konva, react-konva | the 2D plan editor | MIT |
| Three.js, `@react-three/fiber`, `@react-three/drei` | the 3D view | MIT |
| dxf-parser | reading DXF files | MIT |
| pdfjs-dist | turning a PDF page into a picture | Apache-2.0 |
| tesseract.js with its language data (eng, tam, hin, ara) | finding personal text to blur, on our server; not an AI provider (Q40) | Apache-2.0 |
| json-schema-to-zod, datamodel-code-generator | TypeScript and Python checks generated from one schema | MIT |
| langchain-core, langchain-groq, langchain-google-genai, pydantic, bullmq (Python) | the AI worker (ADR-0012) | MIT |
| Cloudflare for SaaS (free allowance: 100 hostnames) | custom hostnames | Cloudflare terms; needs a payment method on file |

A check against bots for the public generator (ALTCHA, self-hosted, is the default named in `docs/dependencies.md`)
is added in S14. Nothing paid, and no AI provider other than the two approved.

## 5. Questions for the owner (each has a default that applies until you say otherwise)

| # | Question | Default |
|---|---|---|
| P3-Q1 | You said "use groq model from cloud". Does Google AI Studio (`gemma-4-26b-a4b-it`) stay as the second provider for staff? | Yes: the approved list stays exactly as it is, because Rule 3 forbids removing a model without your written word. To make it Groq only, say so; I then write the change in `docs/model-changes.md` first. |
| P3-Q2 | Where do the AI keys go? | On Node A in `~/designos/secrets/prod.sops.env`, as `GROQ_API_KEY` (and `GOOGLE_API_KEY` if P3-Q1 stays yes); steps come in a runbook with S11. For the first checks on the Mac: a file outside the repository, `~/designos-keys/ai.env`. Never in chat, never in git. Until a key exists everything is built and tested with stand-ins and AI stays off. |
| P3-Q3 | How do pictures of the 3D view get into the deck? The deck is printed on the server, where 3D drawing is slow and not dependable. | The floor plan and the top view in the deck are drawn from the plan's own measurements (sharp at any size). Pictures in perspective are taken by the designer in the 3D view ("take a picture") and kept as room pictures. |
| P3-Q4 | What does a catalogue item look like in 3D? | A plain box of the item's width, depth and height in its finish colour. The catalogue item gets these three measurements. No library of 3D models in v1. |
| P3-Q5 | What is in the style library on day one? | The nine styles of the PRD by name, each with a colour palette. No pictures are bundled (no stock photographs, so no licences to track): moodboard pictures are yours to upload. |
| P3-Q6 | How does a client sign in? | A link by e-mail, good for 15 minutes and for one use; they then stay signed in on that device for 30 days. Staff can also copy a link to send on WhatsApp. Clients are not Keycloak users; an ADR is written with S9. E-mail must be switched on (Brevo, Q50) for the e-mailed link. |
| P3-Q7 | Which address is the test custom hostname? | A subdomain you control. `design.blackerinteriors.com` needs a CNAME and a TXT record at Blacker's DNS provider. Until then the stand-in is used and exit criterion 3 is shown on the platform address. |
| P3-Q8 | Which plans are the eval set (Q30)? | The reference plan only. More plans that you own, with personal details removed, make the measurements meaningful; send them when you can. |
| P3-Q9 | How many plans may a visitor and a workspace send to AI in a day? | 3 per visitor and 30 per workspace per day, both settings. At the limit the visitor is offered "our staff will complete your plan". |
| P3-Q10 | How is the budget range in the "Indicative" deck worked out? | The first estimate (S7) at the chosen budget tier, shown as a range of 10% below to 15% above, never as one figure. The two percentages are a workspace setting. Arithmetic in `packages/calc`. |
| P3-Q11 | Which text does AI write in Phase 3? | Wording for the deck's room pages, and a short summary of a lead. Drafts of follow-up messages and translations come after, if you want them. Without AI the same fields are typed by hand. |
| P3-Q12 | Module M16 (project documents, version history, watermarks on shared files) is in no phase of PRD 11. Where does it go? | Not built in Phase 3. Plans, pictures and decks are kept as their own records with versions. Tell me the phase and it is planned there. |
| P3-Q13 | What is recorded when a client opens a deck? | The link used, when, which pages and for how long, and downloads. No name unless they are signed in to the portal. The deck's page says so in one line. |
| P3-Q14 | The allow-list file still has a note that mentions Stable Diffusion "if Q32 keeps local models". | Left as it is: the file is the single source of truth under Rule 3 and I do not touch it without your word, even for a note. Say "reword the note" and it is done with an entry in `docs/model-changes.md`. |
| P3-Q15 | The reference plan (213/4) is a small picture. Are these the room sizes on your drawing? Balcony 10'9" x 4'; Wash 9'9" x 3'6"; Bed room 10'0" x 12'0"; Dining 10' x 9'4.5"; Kitchen 9'0" x 9'6"; Toilet 6'0" x 9'0"; Bed room 10'0" x 15'0"; Bal 9'9" x 3'3"; passage 13'4.5" x 4'0"; OTS 5'0" x 7'3"; Toilet 5'1.5" x 8'; Living 11'6" x 14'4.5"; entrance 11'3" x 4'7.5"; Toilet 9'0" x 5'0"; Bed room 14'0" x 10'0". | These are used as the test plan. The first toilet's width may be 5'0" instead of 6'0" (hard to read), and the passage and the entrance have a size but no name on the drawing. A sharper copy of the drawing settles it; nothing a client sees depends on these figures. |
| P3-Q16 | Who may add and change a floor plan, and who says it was checked? | Everyone who sees a project sees its plans. Sales, the designer, the estimator, the project manager and the owner add and change them. The designer, the estimator, the project manager and the owner say "a person has checked this plan"; only a checked plan will feed an estimate or a deck. Changing a checked plan makes it a draft again. A bare number in the room list is read in the workspace's own unit (feet for Blacker, metres for the UAE workspace). |
| P3-Q17 | Who makes a design, and who approves it before the client sees it? | Everyone who sees a project sees its designs. The designer, the project manager and the owner make and change them. The sales manager, the project manager and the owner approve one or send it back with a reason; the designer's own role does not approve. An approved design is opened again as its next version (version 2, 3, ...); what earlier versions held is in the audit log, not yet side by side on screen. |
| P3-Q18 | How many calls do your free accounts at Groq and Google AI Studio really allow? | Until you say: at most 20 calls a minute and 800 a day to Groq, 10 a minute and 800 a day to Google AI Studio, for all workspaces together (`AI_GROQ_MINUTE_CALLS`, `AI_GROQ_DAILY_CALLS` and the two for Google). The real numbers are on each provider's console under "limits"; the settings should stay a little below them. |
| P3-Q19 | How much AI may one workspace use in a month? | 60 floor plans read, 300 texts written, 600 uploads checked (`AI_FLOORPLAN_MONTHLY_CAP`, `AI_TEXT_MONTHLY_CAP`, `AI_MODERATION_MONTHLY_CAP`), the same for every workspace for now. At 80% and at 100% those who look after the workspace are told; after that the task is done by hand until the next month. An answer that is reused costs nothing. Plans with different allowances per subscription come with the platform owner's pages (Phase 6 S11). |
| P3-Q20 | How long is a visitor's plan picture kept (the picture as sent, as worked on, and the covered copy)? | For a visit that ended as a lead: until you say; they stay with the lead. A sensible rule would be to remove the three pictures 90 days after the visit unless the lead became a client; nothing removes those yet. For a visit that was never finished: the visitor can come back to it for 7 days; a day later it is removed with its pictures (the worker's `intake-sweep`, every six hours). |
| P3-Q21 | What does a room usually come to with you, per square foot, for each kind of room and budget? | Nothing is assumed: the public plan page cannot be switched on until you type these rates in Settings, Plan page. A kind of room without a rate is shown as "After a site visit". |
| P3-Q22 | May the plan page be shown inside your own website (in a frame), as the enquiry form can? | No: it is linked, and opens as its own page. A visit is kept in a cookie, and browsers do not send a cookie to a page framed by another website, so a framed visit would be lost at every step. Settings, Plan page gives the address to put behind a button on your website. |
| P3-Q23 | How long is a sign-in link good that your staff send to a client? | 72 hours, once. (A link the client asks for by e-mail, when that is built, is good for 15 minutes.) The client then stays signed in on that device for 30 days. |

## 6. What I need from you during the phase

- Nothing for S1 to S8.
- For S9: e-mail switched on (the Brevo account, `docs/runbooks/email.md`), or links are copied by staff.
- For S10: Cloudflare for SaaS switched on for the zone (it asks for a payment method; the first 100 hostnames are
  free) and an API token for it; the DNS records at the test address (P3-Q7).
- For S11 onwards: a Groq API key from your one Groq account, with Zero Data Retention switched on; the Google AI
  Studio key if P3-Q1 stays yes; the Groq ticket of Q33 sent (`docs/legal/groq-support-ticket.md`). AI stays on for
  Blacker only until Groq answers in writing.
- Blacker's logo, brand colour and "about the firm" wording for the deck (Q15), and a few of your own room
  pictures and moodboards.
- Deploys, as before.

## 7. Risks

- **Two sessions in one working tree.** Phase 5 is being built here while this plan is written. Phase 3 code starts
  only when that session is at a clean point, and takes the next free migration number then (0041 at the time of
  writing, and moving).
- **It is the largest phase**: fifteen slices, a second language (Python) and a second worker. The design half
  (S1 to S8) is useful on its own and is finished first.
- **GitHub Actions minutes**: about 1,470 of 2,000 were used by 2026-10-10. The Python tests add a job. Pushes are
  batched; the self-hosted runner on Node A is the lasting fix.
- **3D in a test browser** is slow and can differ between machines. The geometry is tested as numbers in
  `packages/floorplan`; the screen tests only check that the view opens and that placing a module warns correctly.
- **`qwen/qwen3.8-27b` is a preview model on Groq** and may be withdrawn. Nothing switches by itself: a proposal
  is written to `docs/model-proposals/` and the feature falls back to the next approved model or to manual.
- **How well AI reads a plan is unknown** until the eval harness has run. Staff verification stays mandatory
  before any firm deck, estimate or quote, whatever the result.
- **The portal and the generator are open to the internet.** Sign-in links, upload limits, the bot check and the
  per-hostname content policy are tested as security features, and uploads are checked before staff see them.
- **Docker is not available on the development Mac**, so the AI worker with a real queue, and the object store,
  are first exercised in CI.

## 8. Progress log

- 2026-10-10: plan written. Q32 closed by the owner (no local models; Konva, Three.js, Playwright). No code yet.
- 2026-10-10, S1, tidy after Q32 (done in code): the workspace's AI policy is "every approved provider", "Groq
  only" or "off"; "local only" is gone from the database (migration `0053_ai_policy_cloud_only.sql`), the API
  and the three languages. The PRD, CLAUDE.md and `docs/non-negotiables.md` now say plainly that there are no
  local models, and ADR-0006, ADR-0007 and ADR-0011 each have an addendum that says so. No model ID was added,
  removed or moved: the names of the local models the PRD used to offer are still in the text, each now marked
  "not used". Left alone on purpose: `config/ai-models.allowlist.json` with its note (P3-Q14). The "Local models"
  section of `docs/dependencies.md` now says that nothing in it is installed or used; its rows stay as the
  record of what was considered.
- 2026-10-10, S2, the geometry engine (done in code): a new package `packages/floorplan`. The shape of a plan is
  defined once, in `schema/floorplan.schema.json` (ADR-0005); the checks the program uses are generated from it
  (`pnpm --filter @designos/floorplan run generate`) and a guard fails when they are stale or edited by hand.
  Pure functions, tested first: lengths as they are written on plans (10'0", 9'4.5", 3.2 m) into whole
  micrometres; exact areas; whether an outline is a plain closed shape; the scale of a traced plan from one known
  measurement; a plan from a typed room list; the walls that belong to a room; walls raised into boxes for the
  3D view, cut around doors and windows; putting a module against a wall, and what is wrong with where it stands
  (too wide, outside the room, over another module, in front of a door or against a window, no free floor in
  front). 52 tests, coverage above 96%. The reference plan is a fixture as a room list (P3-Q15): its rooms add up
  to 1,145.16 sq.ft. No new dependency (the generator is our own; ADR-0005 addendum). Nothing on screen yet.
- 2026-10-10, S3 part 1, a floor plan on a project (done in code): a project's page has a **Floor plans** card.
  **Add a floor plan**: a name and the rooms, line by line, each with what kind of room it is and its two sizes
  written as the drawing states them (10'0", 9'4.5", 3.2 m, 2900 mm, or a bare number in the workspace's own
  unit). What cannot be read is named line by line and nothing is kept until it is put right. The plan's page
  lists the rooms with the size as stated and the area that comes to (exact, in sq.ft or sq.m as the workspace
  has it), adds them up, and draws the plan to scale from its own measurements. A plan typed as a list does not
  know how the rooms lie, so they are set side by side. **A person has checked this plan** marks it as checked
  (P3-Q16); typing the list again makes it a draft again. A list left empty starts a blank plan, for the editor
  (S4). The plan is kept as one document in the schema's shape, checked on every write, with its rooms also as
  rows (migration `0054_floor_plans.sql`, tables `floor_plans` and `floor_plan_rooms`); the API also takes a
  whole plan back (`PUT /floor-plans/:id`), which is what the editor will save. New permissions `plans.read`,
  `plans.write`, `plans.verify`. No new dependency, no AI. Not in this part: uploading a PDF, a picture or a
  DXF (part 2, with the worker and two libraries); openings as rows (they stay in the document: nothing asks for
  them as rows) and a separate `assets` table (uploads will use the attachments that exist).
- 2026-10-10, S4 part 1, the 2D editor (done in code): on a plan's page, **Open the editor**. The plan is on a
  canvas (Konva 10.7.0 with react-konva 19.3.0, MIT, recorded in `docs/dependencies.md`): **Draw a room** by
  dragging from one corner to the one across; pick a room up to move it; drag a corner of the room that is
  picked to reshape it; larger, smaller, show all, undo and redo. Under the canvas, the list of rooms does the
  same from the keyboard: add a room, name it, say what kind it is, and type its width, its length and where it
  stands, as the drawing states them or in the workspace's unit. Areas follow as the hand draws (the same
  functions the server uses), and what cannot be kept is said before saving. The walls follow the rooms: one
  along every side, under an id that says whose it is, so that a door will stay in its wall when its room moves
  (`packages/floorplan/src/edit.ts`). **Save the drawing** hands the whole plan to the server, which checks it
  again; a plan that was typed as a list becomes a drawn plan when it is changed here. Not in this part: doors
  and windows on the canvas, a picture under the plan to trace over, and setting the scale from a known length
  (the functions for the last are written and tested: `calibratePlan`).
- 2026-10-10, S4 part 2a, doors and windows (done in code): in the editor, **Add a door** and **Add a window**
  put one into the first wall of the room that is picked; each can be changed to an arch or a sliding door, moved
  to another wall (it keeps its distance from the corner), and given its distance from the corner and its width
  in the workspace's unit. One that would not fit in its wall is refused where it is typed; when a room is made
  so small that an opening no longer fits, it is taken away and the page says so (undo brings it back). The
  canvas and the plan's drawing show openings as gaps in their walls. Still to come in S4: a picture under the
  plan to trace over, and the scale from a known length.
- 2026-10-10, S4 part 2b, the picture and the scale (done in code): on a plan's page, **The drawing to trace
  over**: add the drawing as you received it (a JPEG or a PNG, up to 10 MB; one to a plan, a new one takes the
  place of the old, and removing the plan removes it). It is kept in your own object store like every other
  attached file, and lies under the plan in the editor, with the rooms see-through over it. **The scale**: pick
  a side of a room whose real length the drawing states and type that length; the whole plan and the picture
  under it grow or shrink to fit (`calibratePlan`), and undo takes it back. Until then a traced plan stands at a
  provisional scale of a centimetre to the pixel. Migration `0055_floor_plan_picture.sql` (the attachment kind).
  **S4 is complete** except pointing out the two ends of a known length on the canvas itself (today the known
  length is a side of a room). Not yet: a PDF or a DXF as the source (S3 part 2).
- 2026-10-10, S5 part 1, the plan in 3D (done in code): on a plan's page, **See it in 3D**. The walls are raised
  from the plan and cut around doors and windows, each room has its floor, and the view goes round by dragging
  or, from the keyboard, with **From the corner**, **From above**, **Turn left**, **Turn right**, **Closer** and
  **Farther**. Walls stand 3 m, doors 2.1 m, windows from 0.9 m to 2.1 m unless the plan says otherwise. Drawn
  by Three.js 0.186.1 (MIT, recorded in `docs/dependencies.md`) on its own, without the React wrappers the plan
  named: the view is small enough. Where a browser cannot draw in 3D, the page says so. Not in this part:
  placing catalogue modules against walls with the warnings (the checks are written: `snapToWall`,
  `placementProblems`; a catalogue item first needs its width, depth and height, P3-Q4), and "take a picture".
- 2026-10-10, S6 part 1a, the design studio's records and API (done in code; no screen yet): a project has
  **designs**. A design has one of the nine styles of the PRD (each with a palette of five colours to start
  from, P3-Q5), a palette of its own, a budget tier (essential, standard, premium) and a brief; and room by
  room, in the designer's words, the finishes, lighting, ceiling, flooring and walls, and the modules that go
  in, each picked from the catalogue or typed, with width, height and depth as a drawing states them and how
  many. A design can stand on one of the project's floor plans and then starts with that plan's rooms and their
  areas; such a plan cannot be removed. A draft is written as a whole, sent to review, approved or sent back
  with the reason, and an approved one is opened again as its next version (P3-Q17). No price is worked out
  here: the first estimate (S7) will make a draft quote from a design through the quote engine. Migration
  `0056_designs.sql` (`designs`, `design_rooms`, `design_items`); permissions `designs.read`, `.write`,
  `.review`; no new dependency.
- 2026-10-10, S6 part 1b, the design studio's screens (done in code): a project's page has a **Designs** card:
  name a design, choose the floor plan it stands on (or none), **Start a design**. The design's page is its
  form while it is a draft: the style (choosing one offers **Take this style's colours**), up to eight colours,
  the budget, what the client asked for, and for every room its finishes, lighting, ceiling, flooring, walls and
  notes, and lines for what goes in: picked from the catalogue or typed, with width, height, depth and how
  many. What the server cannot read comes back line by line with the field marked. **Send for review** shows
  the design as it stands; whoever reviews approves it or sends it back with what should change; an approved
  design is opened again as its next version. A plan a design stands on says so when someone tries to remove it.
  Still to come in S6: pictures per room and material boards, and earlier versions side by side.
- 2026-10-10, S7, the first estimate (done in code): on a design's page, **Make the first estimate** (for
  whoever writes quotes). A draft quote is started on the project with a section for every room that has
  something in it and a line for everything that goes in. A line picked from the catalogue is priced the way
  its item is priced (by area, by running length, per unit, as one sum, or by its formula), with the design's
  measurements and today's rate from the rate card; what is priced by its size is written once for each piece.
  A line the designer typed, or one without a rate that day, comes without a price: the draft lists it as not
  complete and cannot go out until a person has priced it. A design that stands on a floor plan gives an
  estimate only once a person has checked that plan (ADR-0005). Every figure is the quote engine's
  (`packages/calc`), worked out when the quote is stored; no AI. `POST /projects/:id/quotes` takes `designId`;
  the mapping is `contentFromDesign` in `apps/api/src/quotes/quote-model.ts`. Not yet: a link back from the
  quote to its design, and the budget tier steering the estimate (it only records the client's level so far).
- 2026-10-10, S8 part 1, the design deck as a PDF (done in code): on a design's page, **Download the design deck
  (PDF)**, in the language the page is read in. On your letterhead: whose design it is; the look (style, budget,
  colours, what the client asked for); the floor plan on a page of its own, drawn to scale from the plan's own
  measurements with every room's name and area and with doors and windows as gaps (P3-Q3); and room by room what
  was chosen and what goes in, with sizes. A design that is not approved yet prints with "Draft" across the page
  and "Not yet approved" under the title. It is printed by the same worker and kept in the same store as every
  other document (kind `design_deck`, migration `0057_design_deck.sql`; `POST /designs/:id/pdf`); the same
  content in the same language is printed once. The drawing data is one pure function shared with the page
  (`drawingOf` in `packages/floorplan`). Not yet (the rest of S8): about the firm, a budget page from the
  estimate, the timeline, terms, room pictures, sharing by link with opens and time per page, and lockable
  sections. The deck is not yet "comparable to the reference deck" (exit criterion 2): it has no pictures.
- 2026-10-10, S5 part 2, where a module stands (done in code): in a design that stands on a floor plan, each
  line of a room can be given its place: the wall it stands against (top, right, bottom or left wall as the
  drawing shows the room; "Wall n" for a slanted wall or one of several on a side) and how far along that wall
  it starts, measured from the wall's corner (empty is the corner). A line needs a width and a depth to have a
  place. On saving, the server works out the outline on the floor (`placeOnWall` in `packages/floorplan`) and
  says what does not fit, line by line: wider than the wall or past its end, outside the room, on top of another
  line, in front of a door or against a window, no free floor (60 cm) in front of it. These are warnings: the
  design is saved either way, and the design page shows them in the form and on the read-only page. **See the
  design in 3D** raises the plan and shows every line that has a place as a box of its size (a line without a
  height is drawn 0.9 m high). Migration `0058_design_placement.sql` (`design_items.wall_key`, `offset_mm`). No
  AI, no price. Not built: dragging a module in the drawing (it is typed, not dropped), several of one line each
  in its own place, pictures or materials on the boxes. Checked on the development machine only (unit, API and
  database tests, production build, the form and the 3D view driven in a real browser); the browser test steps
  are written and have not run, because GitHub starts no jobs until 1 November.
- 2026-10-10, V1 of `docs/plans/phase-3-visuals.md` (done in code): pictures on a design and the deck in the
  layout of the firm's own decks. The log is kept there (section 9). This is the open part of S6 ("pictures per
  room from uploads") and of S8 (the deck's templates); material boards, versions side by side, sharing by link
  and lockable sections stay open.
- 2026-10-10, S11 part 1, the first checks (done): the owner put a Groq key on the development Mac. `apps/ai-worker`
  exists (Python 3.12, uv, the pinned LangChain packages; so far the reader of the allow-list, with tests, and
  the two check scripts). Q39's four checks were run through LangChain against the two approved Groq models
  only, with made-up prompts: results in `docs/evals/spikes.md`. In short: both models take reasoning settings
  (different ones each), both give structured output, only `qwen/qwen3.8-27b` reads pictures (as the chains
  assume), token counts come back for metering, and a job queued by the TypeScript BullMQ is taken and answered
  by the Python BullMQ. Not checked: anything of Google AI Studio (no key; P3-Q1 is open), where the pinned
  package has no `thinking_level` field. No model ID was added, removed or re-ordered.
- 2026-10-10, S11 part 2, the router's core (done in code; Python only, no screen yet): in `apps/ai-worker`,
  `policy.py` says which approved models a job may reach (not enabled, policy off, consent declined or a
  workspace in the EEA, Switzerland or the UK: none, with the reason; `groq_only`, a person in an excluded
  country, a visitor or a client: no Google AI Studio); `breaker.py` leaves a model alone for five minutes after
  five failures in one; `parsing.py` reads the fenced JSON block and then the Pydantic model; `metering.py` is a
  LangChain callback handler that keeps provider, model, tokens, time and outcome of every call; `router.py`
  joins the steps with `.with_fallbacks()`, tries one repair pass when asked, and ends on the task's final path
  when nobody answers; `models.py` is the only place where `ChatGroq` and `ChatGoogleGenerativeAI` are made,
  with their own retries off. 26 tests with scripted stand-in models cover PRD 12.2 and the routing cases of
  12.4, at 100% coverage. One real text job and one structured job went through the router against Groq with
  made-up prompts (`spikes/router_smoke.py`): both answered by the approved model first in their chain, with
  tokens and time metered. Not yet: the job records and the internal API the worker writes through, the queue
  loop, shared allowances and fair sharing, the cache by file, workspace keys, prompts as files, the CI job for
  Python, and every screen.
- 2026-10-10, S11 part 3, the job records and the worker's side of the API (done in code): migration
  `0065_ai_jobs.sql` (`app.ai_jobs`: a question, who asked, from where, whether the notice was accepted, and what
  became of it; `app.ai_usage`: a row for every call the worker made). The rows are the queue: the worker asks
  for the next job and gets the oldest one of the workspace that was served least recently, so that one
  workspace cannot keep the others waiting (fair sharing). `AiJobs.ask` (`apps/api/src/ai/ai-jobs.service.ts`)
  is the one way a feature asks: it ends at once on the task's final path when no worker can be let in, AI is
  not on for the workspace, its policy is off or the notice was not accepted; it answers the same question from
  the answer it has, without a call (PRD 12.2); otherwise it records the job and wakes the worker. The worker's
  addresses `/internal/ai` (claim, finish, release) exist only for a caller that shows `AI_WORKER_TOKEN`, only
  on the platform host; a report that names a model outside the approved file is refused whole. For the
  workspace: `GET /ai/status`, `/ai/jobs/:id`, `/ai/usage`. A job a worker took and never came back about is
  handed out again after 15 minutes, three times at most. No model is named in code or tests (tests read the
  names from the approved file).
- 2026-10-10, S11 part 4, the worker's loop and the prompts (done in code, and rehearsed for real): the new
  package `packages/ai` holds the prompt files (`prompts/<name>.v<N>`, format in its README) and reads them for
  the API, which refuses a job whose prompt does not exist, is for another task or lacks an input. The first
  prompt is `deck-wording.v1` (two or three sentences about a room for the client's deck; it is told to say
  nothing about prices). In `apps/ai-worker`: `prompts.py` (the same files into a `ChatPromptTemplate`),
  `settings.py`, `api.py` (the only way to the data: httpx to `/internal/ai`), `worker.py` (`process` turns a
  job into the report; `drain` takes jobs until none waits; a job that broke is handed back with the kind of
  error only), `loop.py` (looks when the `ai` queue wakes it and every 30 seconds in any case), `main.py` and
  `selftest.py`. The router leaves out a provider this installation has no key for (reason `no_key` when none
  is left), so the worker runs with the Groq key alone while P3-Q1 is open. Only `text.generate` is built; the
  other two tasks end on their final path (`task_not_built`) until S13. Image target `ai-worker` (Python 3.12
  slim, uv, unprivileged, read-only), compose service `ai-worker` in the profile `ai`, the image smoke script
  builds it and runs its self-test without a network; runbook `docs/runbooks/ai.md`. 68 Python tests at 100%
  coverage. **Rehearsed on the Mac with everything real**: the API, a Valkey of its own, the Python worker and
  the Groq key; a made-up living room was asked about, the worker took the job, the first approved model of the
  chain answered in under a second, the answer and its tokens were recorded, and the same question asked again
  was answered from the first answer without a call. Not built by Docker yet (no Docker on the Mac, no CI
  minutes): the `ai-worker` image has to be built on Node A or in CI before it is relied on. Not yet: shared
  allowances per provider and per workspace, a workspace's own keys, how a task calls its models (time-out,
  reasoning effort) from configuration, the screens.
- 2026-10-11, S11 part 5, allowances and how a task calls its models (done in code, rehearsed for real):
  **A workspace's allowance**: `AiJobs.ask` counts a job against the workspace's month for its task through
  `QuotaCounter` (defaults in P3-Q19); at the cap the job ends on the manual path (`allowance_used`); those who
  look after the workspace are told at 80% and when the last one is used (the notification wording for the
  three tasks is in en, ta and ar). An answer taken from an earlier one is not counted. **The providers' shared
  allowance**: `POST /internal/ai/pool` counts every call of the installation against the provider's day
  (defaults in P3-Q18), on a counter that belongs to no workspace; `apps/ai-worker/.../pool.py` asks it just
  before every call, waits for room when the provider's minute is full (so jobs queue instead of being
  refused, and since jobs are handed out workspace by workspace the wait is shared fairly), and leaves a model
  alone for a minute after the provider said "too many", then lets one call try again (PRD 12.4: no storm).
  When the allowance cannot be asked about (the API is away), the job is handed back, not sent to the manual
  path. **How a task calls its models** is in `config/ai-tasks.json` (time allowed, length of the answer,
  reasoning effort; no model named), read by `calls.py`. 89 Python tests at 100% coverage; the API tests cover
  the cap, both notices and the shared counter. Rehearsed again with everything real: a bedroom's words in
  English and in Tamil, each answered in under a second by the first approved model, with the workspace's and
  the shared counter going up by one per call. Not yet: Google AI Studio's own "thinking" setting (its
  parameter cannot be checked without a key; P3-Q1), a visitor's daily cap (with S14), a workspace's own keys,
  the workspace's policy and the pilot switch as endpoints, the screens.
- 2026-10-11, S11 part 6, the workspace's AI page (done in code; its browser test has not run anywhere yet):
  Settings, "AI" (`/t/<slug>/settings/ai`). It says in words whether AI is on and, if not, why (not set up on
  the server, not switched on for the workspace, switched off by the workspace), and that AI never works out
  prices, quantities, tax or payment schedules. Whoever looks after AI chooses what the workspace allows (Groq
  and Google AI Studio, Groq only, off): `PUT /ai/policy`, through the database function
  `platform.set_tenant_ai_policy` (migration `0066`), so that the change and its audit event are one
  transaction; a job that was waiting is decided by the policy as it stands when it is handed out. Each person
  with `ai.use` reads the notice about what the two free services do with what is sent and accepts it or not
  (a consent record, as before; the last answer counts). Whoever looks after AI also sees what was used in the
  last 30 days: questions by task and how they ended (answered, by hand and why), calls by provider and model
  with tokens and time, and the latest questions. Wording in en, ta and ar (machine-drafted, Q42). The notice
  tells people not to put a client's name, phone number or address into what they send: only texts are sent
  so far; when plans are sent (S12, with blurring) the notice's text and its version change. Not built: the
  platform owner's switch for a workspace as a screen (the seed switches Blacker on), a workspace's own keys.
  E2E: `apps/web/e2e/phase3-ai.spec.ts`.
- 2026-10-11, S13 part 1, the first use of AI: words for a room (done in code; rehearsed in a browser and with
  the real model). In the design form, under a room's notes, **Suggest words with AI**. The room is sent as it
  stands in the form, saved or not, in words only (its name and kind, the style, what was chosen, what goes in
  by description, the designer's notes): no sizes, no quantities, no money, and the request refuses any field
  it does not know. `POST /designs/:id/words` (needs `designs.write` and `ai.use`, a draft design) asks through
  `AiJobs.ask` with the prompt `deck-wording.v1` (re-worded before its first real use to take these fields);
  `GET /designs/:id/words/:jobId` says how it stands, to the person who asked only. What comes back is shown
  as a suggestion ("Suggested by AI. Read it before you use it."); it goes into the notes only when the
  designer presses "Use these words", and is saved with the design as always, so it appears in the deck where
  the notes do. Where AI is not on the form is exactly as before; before the notice is accepted there is a
  link to it instead of the button; when AI cannot answer (the month's allowance, a failure, too slow) the
  page says so and what was typed stays. The web app now passes the country the edge reports to the API
  (`X-Actor-Country`), which the router uses to keep Google AI Studio out where it must. Rehearsed: the form
  in the Playwright Chromium with stand-in actions (asking, waiting, using, turning down, refused, no notice
  yet, AI off), and three made-up rooms through the real path against Groq (a kitchen in English, a room
  with almost nothing given, a majlis in Arabic): each answered by the first approved model, using only what
  was given. Not yet: words for the deck's other pages (about the firm, the brief), a summary of a lead
  (P3-Q11).
- 2026-10-11, S12 part 1, finding and covering personal text (done in code; a package, no screen yet): the new
  package `packages/integrations/redact`. `rules.ts` are pure rules on the words that were read: a phone
  number however it is written, an e-mail address, identity numbers (Aadhaar, PAN, GSTIN, Emirates ID,
  passport-like), a name after a title (Mr., Dr., M/s) or a label (Owner:, Client:) and any name the job was
  told of, an address by its street word or its postal code. The plan's own text is never taken for any of
  these: the unit's label, its configuration, areas, room labels and every dimension stay. A line that runs
  from the drawing into the title block is looked at in pieces. `assess` says whether the reading can be
  trusted: hardly any text read, an unsure reading over all, a badly read number or address, or much text that
  is neither the plan's nor covered, and the picture goes to a person and is not sent (PRD 12.4). `ocr.ts`
  reads with Tesseract through `tesseract.js` 7.0.0, with the data of four scripts installed beside it
  (English, Tamil, Hindi, Arabic) and nothing fetched at run time; `picture.ts` turns, crops and sizes the
  picture with sharp and covers boxes with flat grey (covered, not blurred, so that nothing can be brought
  back). 21 tests, among them a made-up plan with a title block that is read for real, covered, and read
  again: the name, phone, e-mail and address can no longer be read, and 213/4, the room labels and their
  sizes still can. The rules lean towards covering. Not yet: the worker's job and the record of the boxes,
  the screens to crop and to adjust the boxes, the notice's new text. Until those exist no picture is sent to
  AI at all.
- 2026-10-11, the owner's priority: "upload a plan, get an indicative deck", built as the real feature. Done
  in code that day, in this order, each part tested before the next:
  - **S12 part 2** (`fb34d34`): a reading of a plan's picture as a record (`app.plan_readings`, 0067), the
    worker job `plan-redact` (reads with Tesseract on our machine, covers, and makes the covered copy at once
    when the reading can be trusted; otherwise a person looks first), and the API to start a reading, change
    the boxes and look at both copies. The database itself refuses "on its way" without a covered copy.
  - **S13 part 2** (`c849811`): the answer's shape as one JSON Schema, generated for both sides (Zod and
    Pydantic); prompts `floorplan-read.v1` and `floorplan-repair.v1`; the Python task that fetches nothing but
    the covered copy; `POST /plan-readings/:id/read`; what was read becomes the typed room list with the
    doubtful lines marked; a plan made from it is `ai_unverified` until a person verifies it.
  - **S14** (`6fa5867` and the commit after it): the range arithmetic in `packages/calc/src/indicative.ts`; the
    settings (the firm's own rates per kind of room and budget; the page cannot be switched on without them);
    `app.plan_intakes` (0068) and the public API (`/public/intakes`: proof of work, rate limits, the visit's
    secret as a hash); the "Indicative" deck (`packages/pdf-templates/src/indicative.tsx`, document kind
    `indicative_deck`); the public page `/start/<slug>` (a step-by-step client component, the visit's secret
    in a cookie scripts cannot read) and Settings, Plan page. Runbook: `docs/runbooks/plan-page.md`.
  - **Proved with nothing stubbed** on the Mac: the real web server, API, TypeScript worker, Python worker and
    the Groq key; a real browser opened the public page, did the proof of work, sent a made-up plan with a
    title block; it was covered on this machine and read by the approved vision model (about 3 s for both);
    five rooms came back exactly as lettered; a look and a budget were chosen; the range appeared
    (9,49,000 to 12,18,000 rupees at the made-up rates); a lead was made (source `self_serve`); the deck was
    printed and downloaded as a PDF; and on coming back the visit was where it was left. Also rehearsed in a
    browser with a stand-in server: the two ways of typing rooms instead, and the page where plans are not
    read.
  - Not yet: P3-Q20 (how long pictures are kept). Not planned: the page inside another website (P3-Q22);
    the browser test `phase3-plan-page.spec.ts` has not run anywhere.
- 2026-10-11, S12 and S13 for the firm's own people: the screen. On a plan that has a drawing and no drawn
  rooms, the card "Read the rooms from the drawing" (`apps/web/src/components/plan-reading.tsx`, client; actions
  in `apps/web/src/lib/plan-reading-actions.ts`; the two copies come through the route
  `plans/<planId>/reading/<readingId>/<picture|covered>`). Step by step: the edges are cut away in percent, with
  the cut shown over the drawing; "Cover personal details" starts the worker; what was found is drawn over the
  picture as it was worked on and listed by kind; a box is uncovered, typed in percent or drawn with the mouse;
  "Cover exactly these" makes the covered copy again; only a ready reading offers "See the covered copy" and
  "Read the rooms with AI" (or the way to the notice, or the note that AI is not on); what was read is the
  ordinary room list form (`plan-rooms-form.tsx`, now with `reading`: the doubtful lines marked, bare numbers
  read in the unit the drawing showed), which saves through `PUT /floor-plans/:id/read-rooms`, so the plan says
  "read by AI" until a person verifies it. Someone who may only read sees what is covered and no buttons.
  - Checked: typecheck, lint, unit tests, guards, the production build. Rehearsed in a browser with a stand-in
    server (nine steps: crop, review, the three ways of changing boxes with the exact pixels that are sent,
    ready, read, the room list with a refused line, the notice, AI off, read-only, "by hand" and start again).
    One step was added to `phase3-plans.spec.ts`; like the other new browser tests it has not run anywhere.

- 2026-10-11, S14 for whoever calls the visitor back: `GET /leads/:id/plan-visit` with `/proposal` and
  `/picture` (`apps/api/src/public/lead-plan-visit.controller.ts`; `findPlanIntakeOfLead`; migration
  `0069_plan_intakes_lead.sql`, an index). Only for someone who may see the lead (`leads.read`, and a seller
  only their own). The amounts are the ones kept when the visit ended; nothing is priced again. The plan shown
  is the copy as our server worked on it (the part the visitor kept), not the covered one: it is the firm's own
  enquiry. The lead page shows it as the card "From the plan page" (`apps/web/src/components/lead-plan-visit.tsx`,
  a server component; files through `leads/<id>/plan-visit/<proposal|picture>`). A plan whose covering was
  unsure is named there ("not read by AI ... look at the plan yourself"), which takes the place of the separate
  queue for staff that this log listed as not built.
  - Checked: typecheck, lint, unit tests, the database suite (721) and the API suite (381, with the new cases in
    `intake.test.ts`: the view, both files, a role without leads, a seller who does not own the lead, another
    workspace, a lead from elsewhere), guards, the production build. The card was rendered on its own in
    English, Tamil and Arabic. A step was added to `phase3-plan-page.spec.ts` (never run).
- 2026-10-11, the visitor becomes a client: `GET /projects/:id/floor-plans` now says what the project's client
  gave on the plan page (`visit`: the rows, how they came, the unit their bare numbers were read in, whether
  their plan is kept; only for someone who may write plans), and `POST /projects/:id/floor-plans` takes
  `fromVisit`: bare numbers are read as the client's were, and the plan they sent is copied to the new plan as
  its picture. The page "Add a floor plan" then starts with their rooms filled in and a note that says where
  they come from; a person checks, corrects and saves, so the plan is their draft (not "read by AI"). Refused
  with `no_visit` for any other project. No migration.
  - Checked: the API suite (384, with three new cases in `intake.test.ts`: the lead is won and converted, the
    offer, the plan with its picture as a copy, the refusal), typecheck, lint, unit tests, guards, the
    production build; the form was rendered with the client's rooms to see the fields it sends.
- 2026-10-11, what visitors leave unfinished: a visit that did not end as a lead can be picked up for 7 days
  (the life of its cookie; the API now refuses an older one as not found), and a day later the worker's
  `intake-sweep` (every six hours; `apps/worker/src/intake-sweep.ts`, `findAbandonedIntakes` and
  `deleteAbandonedIntakes` in `packages/db/src/plan-intakes.ts`, `INTAKE_VISIT_DAYS` and
  `INTAKE_ABANDONED_DAYS` in `packages/config/src/intake.ts`) removes it with every copy of the plan that was
  sent: the files first, the rows after, and an audit event per workspace that says how many. A finished visit
  is never touched (P3-Q20 stays open for those). A worker without an object store removes nothing.
  - Checked: `apps/worker/test-int/intake-sweep.test.ts` (old and unfinished goes with its three files in two
    workspaces; recent stays; finished stays however old; a second run does nothing; no store, nothing
    removed), the new case in the API's `intake.test.ts`, the scheduler list in `worker.test.ts` (that file
    needs Valkey and has not run here).
- 2026-10-11, S9 part 1, the way in: migration `0070_portal_sessions.sql`; `packages/config/src/portal.ts`;
  `packages/db/src/portal.ts`; `apps/api/src/portal/portal-access.controller.ts` (staff: `GET /clients/:id/portal`,
  `POST /clients/:id/portal-links`, `DELETE /clients/:id/portal-sessions`) and `portal.controller.ts` (the
  client: `GET public/portal/workspace`, `POST public/portal/sessions`, `GET public/portal/me`,
  `DELETE public/portal/sessions/current`, known by the header `X-Portal-Session`); web: `/portal/<slug>`
  and `/portal/<slug>/sign-in` (`components/portal-sign-in.tsx`, `lib/portal.ts`, `lib/portal-actions.ts`),
  and the card "Their own page" on a client's page (`components/portal-access.tsx`,
  `lib/portal-access-actions.ts`). ADR-0002 addendum; runbook `docs/runbooks/client-portal.md`; P3-Q23.
  The magic links of Phase 0 are used as they were built. What a client sees so far is their projects.
  - Checked: `apps/api/test-int/portal.test.ts` (nine cases: the link is handed out once and is in no log;
    one use; made up, too old, another address, another workspace; a session only on its own address and
    workspace; sign-out; staff end access; a client never sees another's projects), the database suite with
    the new table's isolation test, typecheck, lint, the production build. Both screens rehearsed in a browser
    with a stand-in server. `phase3-portal.spec.ts` written, never run.
  - Next in S9: what the client came for. Their quotes and invoices with the PDFs, the design deck, approving
    a design, how to pay; then a link by e-mail on request (needs e-mail switched on).
- 2026-10-11, S9 part 2, what the client came for: `GET public/portal/projects/:id` and the PDFs
  `.../quotes/:quoteId/pdf`, `.../invoices/:invoiceId/pdf` (`apps/api/src/portal/portal-project.controller.ts`;
  the session check moved to `portal-session.ts`). A quote is shown as the newest version that went out
  (`PORTAL_QUOTE_STATUSES`: issued, accepted, declined, expired), with the amount that was kept; an invoice with
  what is still to pay by `standingOf` in `apps/api/src/billing/invoice-balance.ts`, the rule the firm's own
  list of what is due now uses too. A PDF is handed out only if it was printed already and is what was stored
  (`findReadyDocuments`, `findReadyQuoteDocuments`): the portal never starts a printing. Web: the project page
  `portal/<slug>/projects/<id>` and the file route beside it.
  - Checked: `apps/api/test-int/portal-project.test.ts` (the accepted quote with the reference estimate's
    amount and an invoice with a payment, against the firm's own list; drafts never shown; a PDF only once
    printed, byte for byte, and not when the file was changed; another client's project, quote or invoice not
    found, also when named under a project of one's own), the API suite, typecheck, lint, the production build.
    The page was rendered on its own in English and Arabic.
  - Next in S9: the design deck and approving a design; how to pay (UPI, bank details); printing a PDF when
    the client asks and none is there; a link by e-mail on request.
- 2026-10-11, S9 part 3, how to pay: `GET public/portal/projects/:id/invoices/:invoiceId/pay` (what is due
  now by `standingOf`; a UPI request from `upiPaymentUri` for exactly that amount with the invoice number as
  its reference, from the UPI ID the invoice fixed when it was issued; its QR code drawn by `qrCodeDataUri`,
  now one function in `packages/pdf-templates/src/qr.ts` for the invoice PDF and the portal; the bank account
  the invoice named). The page `portal/<slug>/projects/<id>/pay/<invoiceId>` shows them; it only puts a
  request behind its button that starts with `upi://pay?`. No payment gateway: the client pays with their own
  app or bank and the firm records it (PRD M6 "pay (UPI QR / bank transfer details)").
  - Checked: two new cases in `portal-project.test.ts` (the amount in the request is what is due now, to the
    paisa, against the firm's own list; another client and a draft are not found; once paid, nothing more is
    asked for), `packages/pdf-templates` (49, the invoice's snapshot unchanged), the API suite, typecheck, lint,
    the production build. The page was rendered on its own (something due in English and Tamil, paid in full,
    and a request that is not a UPI one).
- 2026-10-11, S9 part 4, the client approves a design: migration `0071_design_client.sql` (on `app.designs`:
  when it was shown, by whom, and the client's last answer with the version it was about); `shareDesign` and
  `decideDesignAsClient` in `packages/db/src/designs.ts`; staff `POST /designs/:id/share` and `/unshare`
  (`designs.review`; only an approved design; the view's `client` block); the client
  `GET public/portal/projects/:id/designs/:designId`, its pictures (those in the deck) and deck (if printed),
  and `POST .../decision` (`apps/api/src/portal/portal-design.controller.ts`, `designClientDecisionSchema`);
  web: the card "The client" on the design's page, the Designs card on the client's project page and the
  design page with the answer form (`answerPortalDesign`). A design carries no price, and none is shown.
  Opening the design again un-shows it and keeps the client's words for whoever revises it; showing the next
  version starts a new round.
  - Checked: `apps/api/test-int/portal-design.test.ts` (six stories: not before approval; what the client sees,
    to the last field, with no price; nobody else's; one answer, changes need words, the audit entry; the next
    version; taking it back), the config tests, typecheck, lint. The client's design page was rendered on its
    own (waiting for an answer in English and Arabic, and after asking for changes).
  - Not yet (PRD M6): approval room by room, comments pinned on a picture, options per room with a live price.
- 2026-10-11, the firm is told when a client answers a design: notification kind `design_answered` (migration
  `0072_design_answered_notifications.sql`; `notifyDesignAnswered` in `packages/db/src/notifications.ts`, called
  in the transaction that records the answer). Told: whoever showed the design to the client and the designer who
  sent it for review, each once, if they still work here; in the app, and by e-mail or push by their own choice.
  It leads to the design's page, where the client's words are. Everything a notification kind touches was
  followed (config, both CHECKs, the worker's wording, the web's lists and page, three languages, the tests that
  list the kinds, the count in `phase1-notifications.spec.ts`).
  - Checked: the worker's wording test (17), the config test against the new migration, the database and API
    preference tests, and `portal-design.test.ts` (who is told, once each, and what their inbox says).
- 2026-10-11, "give a plan, get a design" (PRD 8, step 5; the owner, with the client: "I need the design output
  when a floor plan is given", without manual work). A first furnishing by rule:
  `packages/floorplan/src/furnish.ts` (`ROOM_STARTERS`: what a room of each kind usually gets, most important
  first; `furnishRoom`: each piece against the longest wall it fits, corners first, inside the room, clear of
  doors and windows, with floor in front, over nothing else, and not on the floor an earlier piece needs; cut
  narrower in steps of 150 mm down to its least width, left out if it fits nowhere; a loft over its wardrobe and
  a wall unit over its base unit; a rug and a dining table free in the middle). No model and no chance. The API:
  `POST /projects/:id/designs` takes `furnish`, `style` and `budgetTier`; each piece takes the firm's own
  catalogue item of its kind where there is one (so the first estimate has its rate), and is named in plain
  words otherwise. The design view no longer calls a piece that hangs clear above another "in the way". The
  starter catalogue's modules say their kind (seed, and migration `0073_starter_catalogue_shapes.sql` for
  workspaces that have it already). Web: the project's "Start a design" form has the look, the budget and
  "Furnish every room for me to start with" (ticked).
  - Checked: `packages/floorplan` (99 tests, `furnish.ts` at 100% of lines: a bedroom, a kitchen, a living and
    a dining room, doors, small rooms, the reference plan 213/4), `designs.test.ts` (a furnished design has no
    line with a fault, links the firm's wardrobe, and its 3D scene has every piece), typecheck, lint.
  - What it is not: a designer's design. It is the start the PRD asks for, and a person still checks the plan
    and the design before a firm deck or a quote (PRD D6). The rooms of a plan that was read as a list stand
    side by side, not in their real places.
  - Next for "no manual work": one press from a plan's page (read the rooms, confirm, design, deck); the
    furnished top view of each room in the deck and in the visitor's indicative proposal.
