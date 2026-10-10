# Phase 1 plan: leads, clients and projects

Status: approved by the owner on 2026-10-09 with all defaults in section 6 accepted. The look in section 3 is confirmed on the S1 mock-up before any screen is coded.
Scope: PRD section 11 Phase 1 (M1 CRM, M2 clients and projects, M15 basics) and the Phase 1 entry in PROMPTS.md.

## 1. What you get at the end

A Blacker staff member can do this on `designos.<base domain>/t/blacker`, in English, Tamil or Arabic:

1. Add a lead (by hand, from a web form, or from a CSV file) and see it on a pipeline board.
2. Get it assigned automatically, be warned if the same person is already a lead, and be reminded to follow up.
3. Log calls, notes, meetings and a site visit with its location, and message the lead on WhatsApp in one click.
4. Move the lead through the stages to Won, and convert it into a client and a project.
5. Open the project and see its address, areas, budget, style, scope, team and one timeline of everything that happened.

The app also gets a real visual design (section 3). Today's pages are unstyled.

**Exit criteria** (PRD 11 and PROMPTS.md):
1. Lead to project end to end: the E2E test "create lead, schedule site visit, convert to project" passes for both seeded tenants (Blacker: INR, en/ta, GST, sq.ft; Test Interiors: AED, ar/en, VAT, metric).
2. Every new table has `tenant_id`, RLS and an isolation test; every mutation writes an audit event.
3. All new screens work in en, ta and ar (RTL), pass the axe accessibility checks, and are usable with the keyboard only.
4. Email works through the adapter with the mock in dev and tests; reminders and notifications work with email switched off.
5. Zero-cost audit, demo script and docs are updated.

## 2. What is not in Phase 1

- Quotes, catalog and prices (Phase 2). Floor plans, design studio, decks, client portal, the self-serve generator and all AI (Phase 3).
- Meta and Google lead-ad webhooks (Q21: Blacker runs no lead ads; CSV import and web forms only).
- Importing old data (Q22: none exists).
- The analytics module (M17, Phase 6). Phase 1 only shows simple counts on the dashboard.
- No AI anywhere in this phase. Lead scoring is rule-based (section 6, P1-Q2).

## 3. Proposed look (the owner asked me to propose one)

The PRD fixes the building blocks (Tailwind, shadcn/ui, tenant white-labelling, WCAG 2.2 AA, RTL) but not the look. Proposal:

- **Feel:** a calm studio tool. Warm off-white background, white cards with soft borders, generous spacing, one accent colour. It should suit a design firm without competing with the firm's own photos and decks later.
- **Colour:** the platform accent stays the deep green already used on the buttons. Each workspace can replace it with its own brand colour and logo (PRD D1), so Blacker sees Blacker's colour. Status colours (stage, overdue, won, lost) are fixed and never rely on colour alone.
- **Layout:** a sidebar on the left (on the right in Arabic) with icons for Dashboard, Leads, Clients, Projects, Settings, Audit log; a top bar with search, workspace switcher, language and the user menu. On a phone the sidebar becomes a bottom bar.
- **Key screens:** a dashboard with today's follow-ups and pipeline counts; the pipeline as a board of columns with cards you drag (with a keyboard and list alternative); a lead page with details on one side and the activity timeline on the other.
- **Type:** Noto Sans, already bundled, because it covers Tamil and Arabic. A clearer size scale and heavier headings; no extra font files.
- **Components:** shadcn/ui components copied into `packages/ui` (they become our code), Radix primitives, Lucide icons.
- **Light theme only** in Phase 1. A dark theme can follow once the tokens exist.

Before any screen is coded I will show a static mock-up of the dashboard, the pipeline board and a lead page for approval (slice S1).

## 4. Slices

Each slice is DB > API > UI > tests, ends with a commit, and is deployed to the live site so it can be seen. Order is chosen so something visible lands early.

| # | Slice | What you see on the live site |
|---|---|---|
| S1 | **Design system and app shell.** Tokens, shadcn/ui components and RTL-aware layout in `packages/ui`; sidebar and top bar; tenant accent colour and logo from tenant settings; restyle Dashboard, Workspace settings and Audit log. Mock-up approved first. | The app looks designed. |
| S2 | **Leads.** `leads` table (name, phone, email, source, property type and location, budget band, notes, owner, status); list with search (Postgres full-text) and filters; create and edit; permissions `leads.read`, `leads.write`, `leads.assign`, `leads.delete`. | Add and browse leads. |
| S3 | **Pipeline.** `pipeline_stages` and `lost_reasons` per tenant, seeded with the PRD defaults (Q19) and editable by the admin; board view with drag and drop; stage history. | The pipeline board. |
| S4 | **Activities and follow-ups.** `activities` (call, note, meeting, site visit with map location, WhatsApp, email); follow-up due dates; "My day" list; SLA timer for first response; reminders run in the worker. Map: Leaflet with OpenStreetMap, address text as the fallback. | A timeline on every lead and a to-do list. |
| S5 | **Assignment, duplicates, scoring.** Assignment rules (round robin, by source, by area) with manual override; duplicate warning on phone (E.164, tenant default country) and email (Q23) with merge; rule-based lead score; lead source list. | Leads assign themselves; duplicates are flagged. |
| S6 | **Lead capture.** Public web-form endpoint and a small embeddable form for the firm's website (rate limited, self-hosted captcha, marketing consent recorded in the existing `consents` table); CSV import as a worker job with a preview and error report; walk-in and referral as sources. | Leads arrive without typing them in. |
| S7 | **Clients.** `clients` (individual or company), `contacts`, `properties`. | Client records. |
| S8 | **Projects and conversion.** `projects` (address, configuration, areas in mm² shown as sq.ft or sq.m, budget band as minor units + currency, style preferences, scope, status, team) and a unified timeline; "Convert" turns a Won lead into a client, a property and a project in one transaction and carries the history over. | Lead to project, the exit criterion. |
| S9 | **Notifications (M15 basics).** `packages/integrations/email` adapter: Brevo free tier, Gmail SMTP fallback, mock in dev; the 300 per day Brevo quota metered in `QuotaCounter`, capped per tenant, alert at 80%; in-app notifications; web push (VAPID); per-user preferences; templates per tenant in en, ta, ar; `wa.me` click-to-chat links with templates, logged as activities (Q24). | Reminders reach people. |
| S10 | **Exit.** E2E for both tenants, i18n completeness check, accessibility checks, zero-cost audit, `docs/demo/phase-1-demo.md`, docs and CLAUDE.md updates. | Demo walkthrough. |

Conventions that apply to every slice (CLAUDE.md): money as integer minor units plus currency code; lengths in millimetres, `numeric(14,3)`; no hardcoded UI strings or hostnames; Zod or DTO validation on all input; long work (imports, notifications) in the worker; typecheck, lint and tests green before every commit.

## 5. New dependencies (licences to be recorded in `docs/dependencies.md` before they are added)

shadcn/ui components (MIT, copied in), Radix UI (MIT), Lucide icons (ISC), TanStack Query (MIT, named in the PRD), dnd-kit (MIT) for the board, libphonenumber-js (MIT) for phone numbers, Papa Parse (MIT) for CSV, Nodemailer (MIT-0) for SMTP, web-push (MPL-2.0), ALTCHA (MIT) for the captcha, Leaflet (BSD-2-Clause). Versions are pinned in `docs/dependencies.md`, not here.

To verify before use: `react-leaflet` is listed as BSD-2-Clause in `docs/dependencies.md`, but I believe recent versions use the Hippocratic License, which is not an open-source licence. If so, plain Leaflet is used without the wrapper.

External services: Brevo free tier (email) and OpenStreetMap tiles (low volume, attribution shown). Both sit behind adapters with a fallback; neither is a hard dependency.

## 6. Questions for the owner (defaults apply if you just say "approved")

| # | Question | Default |
|---|---|---|
| P1-Q1 | Is the look in section 3 the right direction? | Yes; refined on the mock-up in S1. |
| P1-Q2 | Lead scoring: the PRD does not say how. Rule-based points (budget band, source, response speed, site visit done), weights editable by the admin, no AI? | Yes. |
| P1-Q3 | "Email" as a capture channel: staff log an emailed enquiry by hand in Phase 1; reading a mailbox automatically comes later? | Yes. |
| P1-Q4 | "Source ROI" needs what each source costs. Record an optional monthly cost per source now and show leads, wins and cost per win; full analytics in Phase 6? | Yes. |
| P1-Q5 | The "embeddable widget" in Phase 1 is a simple enquiry form; the floor-plan self-serve generator stays in Phase 3? | Yes. |
| P1-Q6 | Who sees which leads: a sales executive sees their own; a sales manager and the owner see all; other roles see leads only through projects they are on? | Yes. |
| P1-Q7 | First-response SLA and working calendar: 2 working hours, 6-day week, Tamil Nadu holidays (Q25), editable per tenant? | Yes. |
| P1-Q8 | Blacker's logo and brand colour (Q15) for the workspace branding. | Placeholder until supplied. |

## 7. What I need from you during the phase

- **Brevo account and SMTP key** before S9 can send real email. Until then everything runs on the mock.
- **Blacker's logo and brand colour** (P1-Q8) and legal details (Q9, Q15) when convenient.
- **Deploys.** Claude Code's permission system does not let me start containers on Node A, so each slice goes live when you run one command I give you, or you add a permission rule for it.

## 8. Risks and debts carried in from Phase 0

- **No backups, no second server, no monitoring yet.** Real leads must not go into the live system until the backup setup (onboarding Section 6) is done. I recommend doing it before S2 is used with real data.
- **Tunnel secret was exposed in chat**; rotation is deferred by the owner and needs a short outage once the app is in use.
- **The Keycloak admin console is publicly reachable.** Restrict it (Cloudflare Access is free) before real users are added.
- **Demo data in production:** the seed left a test workspace and `.example` users; remove before pilot use. The demo admin has no second factor.
- **Build pipeline:** `deploy.yml` uses Docker's classic builder but the Dockerfile needs BuildKit; fix before the CI runner is switched on.
- **Tamil and Arabic strings** for the new screens are machine-drafted by me and need a native review (same as Q42).

## 9. Progress log

- 2026-10-09, S1 part 1 (done in code): design tokens in `apps/web/src/app/globals.css`; restyled primitives in
  `packages/ui` with a test that fails on any raw palette colour class; app shell with sidebar (bottom bar on phones),
  site frame for pages outside a workspace (route group `(site)`), restyled landing, dashboard, settings, audit, admin,
  privacy and error pages; `lucide-react` icons. Mock-up approved by the owner the same day. Typecheck, lint, unit
  tests and the production build pass locally; the E2E suite runs in CI.
- S1 part 2 (next): the workspace's own accent colour from `tenants.branding` (API, validation against the contrast
  rules, settings form). The workspace logo waits for the files (Q15).
- 2026-10-09, S2 leads (done in code): migration `0008_leads.sql` (RLS, E.164 phone check, budget in minor units, owner
  must be a member, built-in full-text search with the `simple` configuration so Tamil and Arabic text is searchable);
  `findLeads` in `packages/db`; `LeadsController` (list with search, filters and cursor paging, read, create, update,
  delete) and `GET /members`; lead list, add, view and edit screens in en, ta and ar; money parsing and formatting
  helpers in `packages/i18n` that never pass an amount through a float. Tests: 80 database integration tests, 12 API
  integration tests for leads, unit tests, and an end-to-end spec (`apps/web/e2e/phase1-leads.spec.ts`).
- Decisions taken in S2 (the owner asked for work to continue without a stop for approval):
  - Record-level rule (P1-Q6) as permissions: `leads.read` shows a user their own leads, `leads.read_all` all of
    them; `leads.assign` and `leads.delete` are separate. Sales executive: read and write own. Sales manager and
    owner: everything. A lead the caller may not see is reported as not found.
  - New permissions reach existing workspaces through `syncSystemRoles`, which runs after the migrations on every
    deploy. It only adds to system roles, never removes, never touches custom roles, and writes an audit event.
  - A lead's budget is recorded in the workspace's base currency. A lead needs a name only; phone and e-mail are
    optional because the PRD does not require either.
  - The lead `status` (open, won, lost) is a placeholder until S3 adds the configurable pipeline stages.
- S1 part 2 (workspace accent colour) is deferred until Blacker's brand colour is supplied (Q15).
- 2026-10-09, S3 pipeline (done in code): migration `0009_pipeline.sql` (stages, lost reasons, stage history, a trigger
  that keeps a lead's status in step with its stage); `getPipeline`, `moveLead`, `leadStageHistory` in `packages/db`;
  `PipelineController` and `POST /leads/:id/move`, `GET /leads/:id/history`; board view, stage on the lead page with
  history, a "mark as lost" step that asks for the reason, and a pipeline settings page (add, rename, reorder, remove
  stages; add, rename, retire lost reasons).
- Decisions taken in S3:
  - The stages a workspace starts with are stored by key and shown in the user's language until the workspace
    renames them, so a Tamil or Arabic user does not see English stage names by default.
  - Lost reasons: the PRD asks for them but lists none. Starter list (editable per workspace): price too high, chose
    another firm, project postponed, no response, outside our service area, other. **To confirm with Blacker (Q19).**
  - A lead's status (open, won, lost) is no longer set by hand: it follows the kind of its stage.
  - The board is dragged with the mouse using the browser's built-in drag and drop, and every card also has a plain
    "Move" form for keyboard, touch and no-JavaScript use. No drag-and-drop library was added (the plan had named
    dnd-kit); fewer dependencies, same result on desktop, and the form covers phones.
  - A stage with leads or history cannot be removed, and a pipeline keeps at least one open, one won and one lost
    stage. New stages are open stages placed before Won and Lost. Permission: `pipeline.manage` (owner, sales manager).
- 2026-10-10, S4 part 1, activities and follow-ups (done in code): migration `0010_activities.sql` (one table for what
  happened and for follow-ups still to do, with RLS, a place for visits and meetings, and coordinates as
  `numeric(9,6)`); `findActivities` and `openFollowUps` in `packages/db`; `ActivitiesController` (`GET` and `POST
  /leads/:id/activities`, `PATCH` and `DELETE /activities/:id`, `POST /activities/:id/complete`, `GET /follow-ups`);
  the lead page now has the details on one side and the activity on the other (a form to log or plan, the follow-ups
  to do, and one timeline that also carries the stage changes); "My day" on the dashboard (overdue and due today, with
  "Mark done"); time-zone helpers in `packages/i18n` so a time is typed and shown on the workspace's clock. Tests: 10
  database tests plus the isolation suite, 12 API tests, unit tests for the time helpers, and an end-to-end test (note, planned site visit, My
  day, mark done, Arabic).
- Decisions taken in S4 part 1:
  - A follow-up is a planned call, meeting, site visit, WhatsApp chat or e-mail with a due time; marking it done keeps
    the same entry, so the timeline shows when it was planned and when it was done. A note is only ever logged.
  - No new permissions: whoever may see a lead sees its activities, and `leads.write` adds and changes them. A
    follow-up goes to the person who creates it; giving it to someone else needs `leads.assign`. An entry can be
    removed by its author or by someone with `leads.delete`.
  - "My day" lists only follow-ups on leads the person can open. A sales executive who is given a follow-up on a lead
    they do not own will not see it until the lead is theirs (assignment rules arrive in S5).
  - WhatsApp is a type that can be logged by hand; the one-click `wa.me` link that logs itself comes with S9 (Q24).
- 2026-10-10, S4 part 2, first-response timer and reminders (done in code): working-time arithmetic and the calendar
  schema in `packages/config` (`addWorkingMinutes`, pure and unit tested); migration `0011_first_response.sql` (timer
  columns on the lead, and a trigger that records the first contact); `crmSettings`, `saveCrmSettings`,
  `awaitingFirstResponse` and `raiseReminders` in `packages/db`; `GET` and `PUT /crm/settings`, `GET
  /leads/awaiting-response`; the worker job `crm-reminders`, scheduled every minute; the lead page shows "Answer by"
  or "Answered, in time or late"; "My day" lists the leads still waiting; Settings has a Working hours page (days,
  hours, holidays, time to answer). Tests: unit, database, API, worker and end to end.
- Decisions taken in S4 part 2:
  - The timer starts when the lead is created and stops at the first call, meeting, site visit, WhatsApp chat or
    e-mail logged on it. A note, a planned follow-up or a stage change does not stop it. Leads created before this
    slice have no timer.
  - Defaults (P1-Q7): two working hours, Monday to Saturday, 09:30 to 18:30. **The hours are my default (Q46).**
    A change to the calendar applies to leads added afterwards; running timers keep their time.
  - Holidays can be a date or a day that repeats every year. Blacker is seeded with the fixed-date Tamil Nadu
    holidays only; the moving festivals are for the admin to add (Q47).
  - The worker raises each follow-up reminder (15 minutes before it is due, Q48) and each "first response overdue"
    alert once, stamps the row and writes an audit event. Nothing is sent yet: delivery in the app, by e-mail and by
    push is S9. Until then they show on "My day".
  - Someone who sees all leads also gets the unassigned waiting leads on "My day", since nobody else will.
  - Every database connection of the app is pinned to UTC (see gotchas): the database driver misreads timestamps on a
    server set to another time zone. Production and CI already run in UTC; this makes it independent of the server.
- 2026-10-10, S4 part 3, the map for site visits (done in code): `packages/integrations/maps` (tile adapter: an HTTP
  tile server, a mock, or off); migration `0012_quota_insert.sql` and `consumeQuota` in `packages/db`; `GET
  /map/config` and `GET /map/tiles/:z/:x/:y` in the API; in the web app a same-origin tile address, a Leaflet map to
  mark the spot of a site visit or meeting (click, "Use my location", or typed coordinates) and "Show on map" on the
  timeline. Tests: unit (adapter, cache, env), database (quota), API (cache, quota, failure, off) and end to end with
  the mock provider.
- Decisions taken in S4 part 3:
  - The browser never calls the tile server. The API fetches each tile once, keeps it for a week and counts it against
    the workspace's daily quota (3,000 tiles by default); at 80% an audit event is written, and over the quota the map
    shows grey squares and a notice while the place stays saved as text and coordinates. This follows the rule that
    every external service sits behind an adapter with a mock, a fallback and a metered quota (PRD 4.5), keeps staff
    IP addresses away from the tile server, and keeps the content security policy closed.
  - Plain Leaflet, no `react-leaflet` wrapper (licence). The map loads only when someone asks for it.
  - No address search: that would be another external service (a geocoder). The spot is marked by a click, by the
    device's location, or by typing coordinates; the map opens on the workspace's country, or near the last spot
    marked. The Permissions-Policy header now allows geolocation for our own pages; the browser still asks the user.
  - In production the tile server is OpenStreetMap's, set in `infra/compose/node-a/app.yml`; `MAP_TILES_PROVIDER=off`
    in the env file switches maps off. The 80% mark is recorded in the audit log only; an alert to a person comes with
    notifications (S9).
- 2026-10-10, S5 part 1, duplicate leads (done in code): `findDuplicateLeads` and `mergeLeads` in `packages/db`; `GET
  /leads/:id/duplicates` and `POST /leads/:id/merge`; a warning on the lead page with "Merge into this lead". Tests:
  database, API and end to end.
- Decisions taken in S5 part 1:
  - Two leads are possible duplicates when they share a phone number (compared in E.164, so however it was typed) or an
    e-mail address (Q23). The check covers the whole workspace: a sales executive is told that a colleague has the same
    enquiry and whose it is, but cannot open that lead.
  - A duplicate is a warning, not a block: the lead is saved, and its page says so. (Two family members can share a
    phone.) The warning shows on both leads.
  - Merging keeps the lead you are on (its stage, owner and existing details), fills its gaps from the other, keeps
    both sets of notes, moves the other's activities and history over, and removes the other. It needs `leads.delete`
    (owner, sales manager). What the removed lead was is kept in the audit log.
- 2026-10-10, S5 part 2, assignment rules (done in code): the settings schema and rule matching in `packages/config`;
  `assignLead`, `leadTakers`, `saveAssignment` in `packages/db`; `GET` and `PUT /crm/assignment`; a new lead without an
  owner is assigned when it is created; Settings has a Lead assignment page (rules by source, city or locality, and
  the people who take turns). Tests: unit, database (also leads arriving together), API and end to end.
- Decisions taken in S5 part 2:
  - Rules are tried first, from the top (source, city or locality; places compared without regard to case); if none
    fits, the people ticked for "Take turns" get leads one after the other. With nothing set up, leads stay unassigned,
    as before.
  - An owner chosen by hand always wins, and a sales executive's own new lead stays theirs. With rules in place the
    empty owner choice on the form reads "Assign automatically".
  - Only people who can work on leads take part (active members whose role includes `leads.read`). Someone who has
    left is skipped without changing the saved settings.
  - The settings are read and changed by whoever may assign leads (`leads.assign`: owner, sales manager). No new
    permission.
- 2026-10-10, S5 part 3, lead score and source report (done in code): the scoring and source-cost schemas in
  `packages/config`; the score worked out in SQL inside `findLeads` (so lists can be sorted by it) and `leadsBySource`
  in `packages/db`; `GET` and `PUT /crm/scoring`, `GET /crm/sources`, `PUT /crm/source-costs`, `sort=score` on the
  lead list; a Score column and "Sort by" on the list, the score on the lead page, Settings > Lead score, and Leads >
  Sources. Tests: unit, database, API and end to end. This completes S5.
- Decisions taken in S5 part 3:
  - The score is not stored. It is worked out from the workspace's weights whenever leads are read, so it is never
    stale and a change of weights shows at once. Points: the highest budget band reached, the source, a first response
    given in time, a site visit done; capped at 100. 60 or more reads "Hot", 30 or more "Warm", below that "Cold".
  - Starting weights (P1-Q2, **mine, to confirm with Blacker, Q49**): referral 30, walk-in 25, website, widget,
    self-serve, phone and WhatsApp 15, e-mail and ads 10, import and other 5; response in time 20; site visit 30. No
    budget bands until the workspace enters them in its own currency.
  - Source report (P1-Q4): leads created in a calendar month on the workspace's clock, by source, with where they
    stand today, the win rate, and the cost per lead and per win when a monthly cost has been entered. One monthly
    cost per source, applied to whichever month is shown; cost history and the full analytics come in Phase 6. The
    report counts every lead, so it needs `leads.read_all`; costs and weights are changed with `pipeline.manage`.
- 2026-10-10, S6 part 1, public enquiry form (done in code): a proof-of-work captcha in `packages/auth`
  (`createPowChallenge`, `verifyPowSolution`); the form's settings and a captcha key per workspace in `packages/db`;
  `GET /public/enquiry-form`, `GET /public/enquiry-challenge` and `POST /public/enquiries` in the API (no sign-in),
  with a rate limiter; `GET` and `PUT /crm/capture`; in the web app the public page `/enquiry/<workspace>`, its
  captcha solver, and Settings > Enquiry form (on or off, the link, the websites that may embed it, the code to
  paste). Tests: unit, database, API and end to end (a visitor without an account sends an enquiry).
- Decisions taken in S6 part 1:
  - The form is off until the workspace switches it on. A workspace without a form answers "not found" to visitors.
  - Spam protection without any third party: a proof of work in the visitor's browser (the ALTCHA scheme, written
    directly with the platform's crypto, so no new dependency), each solution usable once; at most 5 enquiries per
    address per workspace in 10 minutes; a hidden trap field. If Valkey is down the limits are skipped but the proof
    of work still applies. The form needs JavaScript.
  - An enquiry becomes a normal lead: source "Website" (the hosted page) or "Website form" (embedded), assigned by
    the workspace's rules, first-response timer running, duplicate warning as usual. A phone number or an e-mail
    address is required. Marketing consent is a separate, unticked box and is stored in `consents` only when given.
  - Embedding: the firm's website shows the form in a frame. Only the website addresses the workspace lists may do
    so (the page then sends `frame-ancestors` for exactly those); every other page of the app still refuses frames.
    The embed script of PRD 2 (served from the tenant's own hostname) belongs to the self-serve generator in Phase 3.
  - The visitor's address reaches the API through the web app for the rate limit; the API is not reachable from
    outside (only the web app is behind the tunnel).
- 2026-10-10, S6 part 2, CSV import (done in code): the file reader and row checks in the API
  (`apps/api/src/imports/lead-csv.ts`, Papa Parse); migration `0013_lead_imports.sql`; `createLeadImport`,
  `queueLeadImport`, `runLeadImport` in `packages/db`; `GET` and `POST /lead-imports`, `GET /lead-imports/:id`, `POST
  /lead-imports/:id/start`; the worker job `lead-import`; Leads > Import (upload, a preview with every row that has a
  problem, start, progress, a downloadable report of the rows with problems, a starter file). The development and
  end-to-end stack now starts the worker too. Tests: unit, database, API, worker and end to end. This completes S6.
- Decisions taken in S6 part 2:
  - Uploading only checks the file. The preview shows the first rows as they will be imported and every row that has
    a problem, by its row number in the spreadsheet; nothing is created until "Import leads" is pressed. Rows with
    problems are skipped, never guessed at.
  - The first row names the columns; everyday names are understood ("Mobile" for the phone). A Name column is needed.
    Phones are stored in E.164 using the workspace's country, amounts in the workspace's currency. Limits: 1 MB and
    5,000 rows per file.
  - The worker creates the leads in batches of 200, each batch saved together with its progress, so a retry continues
    where the last one stopped and a job delivered twice creates nothing twice. After three failed attempts the import
    is marked "Stopped" with the reason; what was imported stays.
  - Imported leads are marked "CSV import" unless the file names a source, are assigned by the workspace's rules, and
    get no first-response timer (they are old enquiries). Duplicates are not blocked: the usual warning shows on the
    lead.
  - The import is for people who hand out leads (`leads.assign` and `leads.write`: owner, sales manager). The report
    of rows with problems guards against spreadsheet formulas in the uploaded values.
- 2026-10-10, S7 clients (done in code): migration `0014_clients.sql` (clients, contacts, properties, with RLS);
  `findClients`, `clientContacts`, `clientProperties`, `setPrimaryContact` in `packages/db`; `ClientsController`
  (clients, and contacts and properties under them); a Clients entry in the navigation, the list with search, the add
  and edit form, and the client's page with its contacts and properties. Tests: database, API and end to end.
- Decisions taken in S7:
  - A client is a person or a company. Contacts are the people to talk to (one of them can be the main contact);
    properties are the homes or premises the work is for. Projects (S8) will hang off a property.
  - Access mirrors leads, with new permissions: `clients.read` (the clients a user looks after), `clients.read_all`,
    `clients.write`, `clients.delete`. Sales executive: read and write own. Sales manager and owner: everything.
    Accounts: read all, change nothing. Designers and the other roles reach a client through its projects (S8), not
    through the client list. Handing a client to someone else needs `clients.read_all`.
  - A property needs at least a name, an address line, a locality or a city. An address without a country is in the
    workspace's own country. Coordinates are stored (API) but the client page has no map yet; that comes with the
    project page in S8, which already has the map component.
  - Deleting a lead does not remove the client that came from it; the client only forgets the link.
- 2026-10-10, S8 projects and conversion (done in code): migrations `0015_projects.sql` (projects and their teams,
  with RLS) and `0016_project_activities.sql` (activities on projects, and history that survives when one side is
  deleted); `findProjects`, `projectMembers`, `setProjectAreas` and `convertLead` in `packages/db`;
  `ProjectsController` (projects and team), `POST /leads/:id/convert`, `GET /leads/:id/matching-clients`, `GET` and
  `POST /projects/:id/activities`; in the web app a Projects entry, the list, the project page (details, team, one
  timeline), the form, the convert step on a won lead, the client's projects, and "My day" for everyone with work.
  Tests: database, API and the end-to-end exit test for both workspaces (`apps/web/e2e/phase1-exit.spec.ts`).
- Decisions taken in S8:
  - "Convert" is offered on a won lead. In one transaction it makes a client (or uses an existing one with the same
    phone or e-mail that the user looks after), a property when the lead says where the place is, and a project that
    carries the lead's budget and notes (as the scope). The lead stays won and points at its project; it can be
    converted once and can then no longer be deleted.
  - History is shared, not copied: the lead's activities also show on the project, the lead's stage changes are in
    the project's timeline, and what is logged after conversion goes on the project only. If the lead or the project
    is ever deleted, the shared history stays with the other.
  - The address and the configuration live on the property; the project has the areas, the budget band, the style
    preferences (the nine styles of PRD M4), the scope, a status (planning, design, execution, on hold, completed,
    cancelled) and a team with one project lead. The lead's owner leads the new project.
  - Areas are stored in square millimetres and typed and shown in the workspace's unit (sq.ft for Blacker, sq.m for
    Test Interiors), converted by the database with exact arithmetic, never through a float.
  - Access (P1-Q6): new permissions `projects.read` (the projects a user is on), `projects.read_all`,
    `projects.write`, `projects.delete`. Every role reads the projects it is on. Sales manager, project manager,
    accounts and the owner read all. Sales executive, sales manager and project manager write; the owner and the
    project manager delete. A project manager now also reads all clients. Anyone on a project's team can log, plan
    and finish work on it; handing work to someone else needs `projects.write`.
  - A project is started from a client (its page has "Add a project") or by converting a lead. A client or a property
    that has a project cannot be deleted.
  - A second seeded user, `sales@test-interiors.example` (sales manager, development realm only), so that the exit
    test runs in both workspaces.
- 2026-10-10, S8 is green: CI and the end-to-end run pass at `71bd3d2` (one test read the page address too early;
  fixed in the test). Images for `71bd3d2` are built on Node A.
- 2026-10-10, S9 part 1, in-app notifications (done in code): migration `0017_notifications.sql`;
  `packages/db/src/notifications.ts`; the reminder sweep (`raiseReminders`) now writes a notification in the same
  statement as its stamp and audit event; `NotificationsController` (`GET /notifications`,
  `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`); in the web app
  a bell in the top bar with the number not read, and a Notifications page (all or not read, open, mark as read,
  mark all as read). Tests: database, API, worker and `apps/web/e2e/phase1-notifications.spec.ts`.
- Decisions taken in S9 part 1:
  - Four kinds for now: a follow-up of yours is due, a lead was not answered in time, a lead was given to you, an
    allowance of the workspace has reached 80%.
  - Who is told: a follow-up goes to the person who has to do it. An unanswered lead goes to its owner; when it has
    no owner, to everyone who may hand out leads (`leads.assign`). An allowance at 80% goes to everyone who may change
    the workspace settings (`tenant.settings.update`).
  - "A lead was given to you" is written when someone else, or the assignment rules, make you the owner; not when you
    take a lead yourself, and not for each row of a CSV import (an import of hundreds of rows would bury the inbox).
  - The inbox is always on: it is the record of what a person was told. The per-user preferences that come with
    e-mail and web push (parts 2 and 3) switch those two channels per kind, not the inbox.
  - A notification keeps the name as it was when it was written, and is removed when the lead, project or follow-up
    it is about is deleted. Each person reads and marks only their own; marking as read is audited like any change.
- 2026-10-10, S9 part 1 is green: CI and the end-to-end run pass at `845f23b`, which also carries a fix found on the
  way: "show more" on the leads, clients, projects and audit lists skipped rows saved in the same instant (for
  example the leads of one CSV import). Images for `845f23b` are built on Node A.
- 2026-10-10, S9 part 2, notifications by e-mail (done in code): `packages/integrations/email` (SMTP through
  nodemailer with a mock and a fallback route), migration `0018_notification_email.sql` (delivery state on each
  notification, per-person preferences), `consumePoolQuota` for allowances the whole installation shares, the worker
  job `notification-emails` (every minute), `GET` and `PUT /notifications/preferences`, and "How you are told" on the
  Notifications page. Settings `EMAIL_*` and `SMTP_*`; runbook `docs/runbooks/email.md`.
- Decisions taken in S9 part 2:
  - One e-mail library, no provider SDK: Brevo's free relay and the fallback mailbox both speak SMTP.
  - E-mail is off by default and stays off on the live site until the owner has a Brevo account (Q50). Nothing
    depends on it: the inbox is the manual path.
  - The notifications table is the queue. The worker claims rows, sends outside the transaction and records the
    outcome; a message is never sent by two workers, and a worker that dies mid-send leaves the row to be taken up
    again after ten minutes. A passing failure is retried up to five times, five minutes longer each time; a
    notification older than 24 hours is no longer sent.
  - Allowances: 100 messages a day per workspace, 300 a day through the relay, 100 a day through the fallback
    (all settings). An attempt costs a unit. At 80% of a workspace's allowance its admins are notified; at 80% of the
    shared one the worker logs a warning. When an allowance is used up the notification stays in the app only.
  - Each message is written in the reader's own language (the one they chose, else the workspace's), with times on
    the workspace's clock and a link to the lead or project.
  - Preferences are per person and per kind, e-mail on unless switched off. A person is only asked about kinds
    they can receive.
  - An empty setting now reads as "not set" for every service, because compose passes optional settings as empty
    text.
- 2026-10-10, S9 part 2: the end-to-end run passes at `e59523d`; CI failed in one older worker test that counted
  every audit event of a workspace and so depended on which test file ran first. The test now counts its own rows.
- 2026-10-10, S9 part 3a, WhatsApp click-to-chat with templates (done in code): migration
  `0019_message_templates.sql`, `packages/db/src/message-templates.ts`, `packages/config/src/messaging.ts`
  (placeholders and the `wa.me` address), `TemplatesController` (`GET`, `POST`, `PATCH`, `DELETE
  /message-templates`), a new permission `templates.manage`; in the web app a WhatsApp card on the lead page and
  Settings > Message templates.
- Decisions taken in S9 part 3a (Q24):
  - The app never sends a WhatsApp message. "Open WhatsApp" opens the person's own WhatsApp with the text ready
    (`wa.me/<the lead's number>`); they press send themselves. So no WhatsApp Business account, no cost, and the
    firm's own number is not needed for this (it will be for "chat with us" links on public pages, later).
  - The chat is noted on the lead's timeline (type WhatsApp, with the text) before the hand-over, on the server, so
    nothing is opened without being logged. Like any contact, it counts as the first response.
  - Three built-in templates (first hello, site visit, follow-up) in English, Tamil and Arabic. A workspace can
    reword them per language, switch them off, and add its own. A built-in template cannot be deleted. Three
    placeholders: `{name}` (the person), `{workspace}` (the firm), `{me}` (the sender); any other word in braces is
    refused, because it would be sent as it is.
  - The sender picks the template and the language and may change the words before opening WhatsApp. The language
    starts as the workspace's default; the lead's own language is not recorded yet.
  - Everyone in the workspace reads the templates; the owner and the sales manager change them
    (`templates.manage`). Sending needs `leads.write`, as logging any activity does.
  - The built-in Tamil and Arabic wordings are first drafts and need a native review (Q42).
- 2026-10-10, S9 part 3a is green: CI and the end-to-end run pass at `784c8b0`; images for it are built on Node A.
- 2026-10-10, S9 part 3b, web push (done in code): `packages/integrations/push` (web-push with VAPID, a mock, off
  by default), migration `0020_push.sql` (a push state on each notification, `push_subscriptions`), the worker job
  `notification-pushes` (every minute), `POST` and `DELETE /notifications/push-subscriptions`, push settings in
  `GET /notifications/preferences`; in the web app a service worker at `/sw.js`, "On this device" and the push
  choices on the Notifications page. Settings `PUSH_PROVIDER`, `VAPID_*`; runbook `docs/runbooks/web-push.md`.
- Decisions taken in S9 part 3b:
  - Web push is off by default and stays off on the live site until the owner creates the key pair (Q53).
  - A subscription is accepted only when it points at a known browser push service, over https: the worker posts to
    that address from inside the network, so it must never be one a user can aim elsewhere.
  - A push is tried once and only within an hour of the notification; nothing is retried. The inbox is the record.
  - A person turns push on per browser, keeps at most ten, and chooses per kind what is pushed. A browser whose
    subscription has ended is forgotten when the push service says so.
  - The push services are free and publish no quota, so there is nothing to meter in `QuotaCounter`.
  - The service worker only shows notifications. No caching and no offline mode: the PWA work is a later phase.
  - The message is the e-mail's subject line and its one sentence, in the reader's language, and opens the lead or
    project when clicked (inside this site only).
- 2026-10-10, **S9 notifications is complete in code**: in-app, e-mail, web push, per-person preferences, WhatsApp
  click-to-chat with templates. E-mail and web push wait for the owner's accounts and keys; everything else works now.
- 2026-10-10, S9 part 3b is green: CI and the end-to-end run pass at `848f264`. Images for `784c8b0` and `848f264`
  are not built yet: the link to Node A asks for a new Tailscale sign-in, which only the owner can approve.
- 2026-10-10, S10 exit (done): `docs/audits/phase-1-zero-cost-audit.md`, `docs/demo/phase-1-demo.md`, `CLAUDE.md`
  and the session notes are updated. The audit found and fixed: the licence guard looked at the root package only
  (now every workspace package, with self-tests); an unused package under a non-open-source licence was installed
  (the Sentry command-line tool, now left out); Actions minutes were being used too fast (the infrastructure proofs
  now run on a feature branch only when infrastructure changes).
- **Phase 1 exit criteria** (section 1):
  1. Lead to project end to end, both workspaces: `apps/web/e2e/phase1-exit.spec.ts` passes in CI.
  2. Every new table has `tenant_id`, row-level security and an isolation test (the meta-test in
     `packages/db/test-int/isolation.test.ts` fails for a table without one); every mutation writes an audit event
     (the interceptor, in the same transaction; system sweeps write theirs).
  3. Every new screen has an axe check in English and at least one in Arabic; the translation tests keep English,
     Tamil and Arabic complete. Tamil and Arabic wording still needs a native review (Q42).
  4. E-mail goes through the adapter with the mock in development and tests; reminders and notifications work with
     e-mail switched off (the default).
  5. Zero-cost audit, demo script and docs are updated.
- What waits for the owner: the Tailscale sign-in, a deploy of the newest green tag, the merge to `main`, the Brevo
  account and the web push keys, the answers to Q46 to Q53, and the two licence decisions in the audit.
