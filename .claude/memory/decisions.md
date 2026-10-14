# Decisions (append-only)

## 2026-10-04: Production deploy gate is a typed confirmation
GitHub Free private repos cannot require environment reviewers. `deploy.yml` production job needs `target=production` and `confirm=deploy-production`. Rejected: paid plan (zero-cost rule).

## 2026-10-04: pgBackRest owns R2 retention; lifecycle rules are only guardrails
R2 lifecycle: abort multipart after 1 day plus a 40-day backstop (validated >=35). An age-based delete could remove a needed full backup. See `infra/tofu/cloudflare/r2.tf`, ADR-0008 addendum.

## 2026-10-04: Pull-based metrics from Node B; true replication lag
Prometheus on Node A scrapes Node B over WireGuard. Lag reports 0 when fully replayed (idle primary must not alert). Custom query in `infra/observability/postgres-exporter/standby-queries.yml`.

## 2026-10-04: x86 primary / ARM standby accepted with a guard
Physical replication across CPU architectures is unsupported by PostgreSQL (char signedness). Kept topology, banned pg_trgm/ltree/etc via `tooling/check-cross-arch-sql.sh`, and the real-hardware failover drill decides. Fallbacks: logical replication or a second x86 node. ADR-0007 addendum, open question Q43.

## 2026-10-04: Fence before promote in failover
`failover.sh` rotates the Cloudflare tunnel secret before promoting Node B so a returning Node A cannot serve traffic. After failover the secret differs from OpenTofu state; `tofu apply` after failback restores it.

## 2026-10-04: Builds use the classic Docker builder
`DOCKER_BUILDKIT=0` with `--memory=3g --memory-swap=3g` because BuildKit ignores the memory flag. Runner reaches Docker only through `infra/compose/node-a/runner-proxy.yml`.

## 2026-10-05: Node A is shared with live apps, so DesignOS changes are strictly additive
Found by reading Node A over SSH: running containers for UPI payment, Comptable Lite, Benefices and a to-do app (own cloudflared tunnel), host MySQL/Postgres, Odoo-like service on 8069, RDP. Owner confirmed they are real apps. Decision: do not touch existing containers/ports/tunnel/firewall, do not restart Docker, give DesignOS its own ports and network, skip the default-deny firewall script for now. The ADR-0007 memory budget assumed a dedicated box; about 23 GiB RAM is free, so cap DesignOS containers. Rejected: running `harden-node.sh` unchanged.

## 2026-10-10: Map tiles are served by our own API, never fetched by the browser
PRD 4.5 says maps are Leaflet with OpenStreetMap, and every external service needs an adapter, a mock, a fallback and a metered quota. A browser fetching tiles directly cannot be metered and sends staff IP addresses to the tile server. So `packages/integrations/maps` holds the providers (http, mock, off), the API serves `GET /map/tiles/:z/:x/:y` (Valkey cache for a week, `QuotaCounter` per workspace per day, 80% audit event), and the web app exposes them at a same-origin address so the CSP stays `img-src 'self'`. Rejected: direct browser tiles (no metering), `react-leaflet` (Hippocratic License), a geocoder for address search (another external service).

## 2026-10-10: A follow-up is a planned activity, not a separate table
One `app.activities` row is either done (`done_at`) or still to do (`due_at`, no `done_at`); completing it keeps the row. The first-response timer is stopped by a database trigger on that table, so every way of logging an activity counts. Reminders are stamped by the worker (`crm-reminders`, every minute) and delivered from S9.

## 2026-10-10: Web forms submit without React's automatic reset
After a server action React resets the form, which put selects, radios and checkboxes back to their first state while the page still showed the user's choice (a planned site visit was saved as a call). Forms use `useFormSubmit` (`apps/web/src/lib/use-form-submit.ts`): `onSubmit` calls the action in a transition, `action=` stays for no-JavaScript use. Use it for every new form with `useActionState`.

## 2026-10-10: Notifications are rows; the inbox is always on, e-mail and push are opt-out per kind
`app.notifications` is both the inbox and the delivery queue (`email_state`, `push_state`). The worker claims rows, sends outside the transaction and records the outcome: e-mail is retried a few times and dropped after 24 hours, push is tried once within an hour. Rejected: a separate queue per channel (two sources of truth) and BullMQ jobs per notification (lost on a queue wipe).

## 2026-10-10: One e-mail library, no provider SDK
Brevo's free relay and the fallback mailbox both speak SMTP, so `packages/integrations/email` uses nodemailer only. Allowances: one shared counter per route per day, one per workspace per day, in `QuotaCounter`. Rejected: `@getbrevo/brevo` (a second dependency for the same job).

## 2026-10-10: WhatsApp is click-to-chat only, logged before the hand-over
The app never sends a WhatsApp message. The lead page posts the text to our own route, which logs the activity and then answers with a small page that moves on to `wa.me`. Rejected: a redirect (the site's `form-action` policy blocks redirects to other sites after a form post, and loosening the policy for all pages is worse) and a link logged by a click handler (the log could be lost).

## 2026-10-10: A push subscription must point at a known browser push service
The worker posts to the subscription's address from inside the network, so an address a user could aim elsewhere would be a way to probe the network. Hosts are an allow-list (`DEFAULT_PUSH_HOSTS`, replaceable with `PUSH_ALLOWED_HOSTS`), https only.

## 2026-10-10: Unused non-open-source package removed rather than allow-listed
The Sentry CLI (`sentry`, Functional Source License) came in through `@sentry/node`. It is left out with a pnpm override. `elkjs` (EPL-2.0, through the Prisma CLI) is allowed: OSI-approved, unmodified, not used at run time. Both await the owner's confirmation (Phase 1 audit, section 5).

## 2026-10-10: Infrastructure proofs in CI only when infrastructure changes (feature branches)
About 930 of the month's 2,000 Actions minutes were used in ten days. The OpenTofu, compose, replication, backup and failover jobs do not depend on application code, so on a feature branch they run only for pushes that touch `infra/`, `.github/`, `tooling/` or `docs/dependencies.md`; always on `main` and pull requests. The lasting fix is the self-hosted runner on Node A.

## 2026-10-10: No local models (Q32 closed); design is Konva, Three.js and Playwright
The owner chose REMOVE: no Ollama, no Mac worker, no Stable Diffusion on Node A, no `local_only` AI policy. AI is the cloud chain only (the approved list is unchanged; he named Groq and said nothing about Google AI Studio, so nothing was removed under Rule 3). Room pictures come from designer uploads and catalogue moodboards; the plan is drawn in Konva, shown in 3D with Three.js, and the deck is printed by Playwright. Rejected: Stable Diffusion 1.5 on Node A (6 GB card, shared machine, modest pictures that are not the client's real room). Blender as a separate container is the route if photoreal renders are ever wanted (out of scope for v1, PRD 13).

## 2026-10-10: Photo-like renders are in scope for v1, made with Blender as a separate program
After the first demo the owner asked for renders made by the app and called them very important; asked to confirm the change of scope, he answered "what are you waiting for?". PRD 13 no longer lists in-house photoreal rendering. ADR-0013: Blender unmodified at a pinned version, started by the worker with a scene file and a script (own container on Node A, `BLENDER_BIN` on a development machine), one scene description (`sceneOf`) drawn by both Three.js and Blender, off by default (`RENDER_PROVIDER`), processor only. Rejected: AI pictures (Rule 2, Q32), paid render services, linking a renderer into our code.

## 2026-10-11: AI calls are rows the API hands out; the Python worker never touches the database
`app.ai_jobs` is the queue and the record (`AiJobs.ask` in `apps/api/src/ai/ai-jobs.service.ts` refuses at once, answers from cache, or writes a waiting row and wakes BullMQ queue `ai`); `apps/ai-worker` claims, finishes and releases jobs only through `/internal/ai` with `AI_WORKER_TOKEN`, and can fetch a plan picture only as its covered copy. Rejected: the Python worker writing to PostgreSQL (two writers of the same rows, RLS outside the API), BullMQ payloads as the record (lost on a queue wipe).

## 2026-10-11: the public plan page is linked, never framed (P3-Q22)
A visit lives in an httpOnly cookie scoped to `/start/<slug>`; browsers do not send it to a page framed by another site, so a framed visit would be lost at every step. Settings, Plan page gives the address for a button on the firm's site. Rejected: `SameSite=None; Partitioned` cookies (Safari, and the visit still could not be resumed outside the frame).

## 2026-10-11: unfinished plan-page visits are deleted after 8 days; finished ones never by rule
The cookie lives 7 days and the API refuses an older unfinished visit; worker job `intake-sweep` (every 6 h) deletes such visits a day later with their three pictures (files first, rows after, one audit event per workspace). Visits that became leads stay until the owner answers P3-Q20.

## 2026-10-11: the client portal's session is a database row, its link secret travels after "#"
ADR-0002 addendum. `app.portal_sessions` (30 days, hash only, bound to client and hostname) so staff can end it and RLS covers it; not Valkey. A staff-made link lasts 72 h (P3-Q23; an e-mailed one would be 15 min), is spent in its own transaction (`db.withTenant`, not `tdb.run`) so a later refusal cannot hand it back, and is only traded for a session when the client presses "Sign in" (chat previews and scanners do not spend it).

## 2026-10-11: the portal shows only what went out, and never prints
A quote is shown as its newest version in issued/accepted/declined/expired (`PORTAL_QUOTE_STATUSES`); invoices only when issued; a PDF only if staff printed it already (`findReadyDocuments`, `findReadyQuoteDocuments`). "Still to pay" is `standingOf` in `apps/api/src/billing/invoice-balance.ts`, shared with the firm's own list. No payment gateway: a UPI request and QR for exactly what is due now, and the bank details the invoice fixed when issued.

## 2026-10-11: a client's answer to a design lives on the design row
Columns on `app.designs` (`client_shared_at`, `client_decision`, `client_decision_version`, `client_note`; migration 0071) rather than a table: one round at a time, history in the audit log. Reopening un-shows the design but keeps the client's words for whoever revises it; showing again starts a new round. Only an approved design can be shown; a design carries no price.

## 2026-10-11: "give a plan, get a design" starts with a furnishing by rule, not AI
The owner, with his client: "i don't want to do any manual work. i need the design output when a floor plan is given". PRD 8 step 5 asks the app to place catalogue modules. `furnishRoom` / `ROOM_STARTERS` in `packages/floorplan/src/furnish.ts` place what a room of each kind usually gets where it fits (deterministic, judged by `placementProblems`/`floorProblems`); each piece takes the firm's catalogue item of the same `shapeKind`. Rejected: AI layouts (no approved model draws plans, AI output would still need checking, and pricing must not come from AI), AI pictures (Rule 2). A person still verifies the plan before a firm deck or quote (PRD D6).

## 2026-10-11: the live workspace was given the starter data with `docker exec`, not `create-demo-login.sh`
That script also resets the admin password, which the owner did not want. The seed alone: `ssh hn@ai 'docker exec -e ALLOW_SEED=true -w /repo/packages/db designos-app-api-1 node --import tsx src/seed.ts'` (owner ran it). It adds only what a workspace lacks (catalogue, rate card, quote template, letterhead, contract template, a sample client/project/quote) but also rewrites the tenant row's seeded fields (name, region, AI flags) to the seed's values.
