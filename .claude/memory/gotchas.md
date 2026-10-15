# Gotchas (append-only)

## 2026-10-04: compose rejects a pre-created `designos-net`
Symptom: "network designos-net was found but has incorrect label". Cause: `data.yml` defines the network (not external). Fix: start `data.yml` first; every other project declares it `external: true`. On Node B create it once with `docker network create designos-net`. Smoke scripts follow this order.

## 2026-10-04: pgBackRest refuses TLS key files not owned by the postgres user
Symptom: `[042] key file ... must be owned by the 'postgres' user or root`. Fix: chown cert files to uid 999 (see `infra/scripts/backup-smoke.sh`, runbook `docs/runbooks/restore-test.md`).

## 2026-10-04: pg_hba blocks replication from Docker networks
`03-replication.sh` allows `REPLICATION_ALLOWED_CIDR` (default 10.88.0.0/24, the WireGuard subnet). CI/dev env sets `0.0.0.0/0` in `dev.env.example`.

## 2026-10-04: postgres_exporter adds a `server` label
Custom-query metrics look like `pg_replication_lag_seconds{server="..."} 0`; regexes must allow labels.

## 2026-10-04: `set -o pipefail` plus `cmd | grep -q` fails when cmd exits non-zero
Capture output first, then grep (replication smoke "writes refused" check).

## 2026-10-04: promtool alert tests need a 1m sample interval
Hourly samples go stale after 5 minutes, so `for:` alerts never fire in tests.

## 2026-10-04: collector 0.161 span metrics names
Series are `traces_span_metrics_*`, not a namespaced `calls_total`. Alloy needs `NETWORKS=1` on the read-only docker-socket-proxy.

## 2026-10-04: image build needs tsconfig.base.json
API runs TypeScript via tsx in the image; without the copied base config esbuild rejects parameter decorators.

## 2026-10-04: commit hook limits
Commit bodies: lines <= 100 chars, subject starts lowercase. Hook output is hidden if piped through grep; read it when a commit fails. Never `--no-verify`.

## 2026-10-04: macOS bash 3.2 and zsh quirks
No `${var^^}` or empty-array `"${a[@]}"` under `set -u` on macOS; `sed -i ''` required; zsh expands unquoted `--include=*.ts`. Tailscale SSH first connect prints a login check URL.

## 2026-10-09: Docker Desktop on the Mac needs the owner's password; use a scratch Postgres for database tests
`open -a Docker` stalls on a privileged-helper prompt. Homebrew PostgreSQL 14 is installed, so database and API integration tests run against a throwaway cluster on the dev port: `initdb -D <scratch>/pg -U designos_owner --auth=trust -E UTF8 --locale=C`, `pg_ctl -D <scratch>/pg -o "-p 55432 -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" start`, create roles `designos_app` and `designos_platform` (BYPASSRLS), then `pnpm --filter @designos/db run test:integration`. The API suites `leads.test.ts` and `api.test.ts` pass without Valkey; Keycloak and E2E still need CI. `schema:check` regenerates `prisma/schema.prisma` against it (CI uses PostgreSQL 18).

## 2026-10-09: pnpm refuses packages published in the last day
`pnpm add` of a version newer than the release-age cutoff adds `minimumReleaseAgeExclude` to `pnpm-workspace.yaml`. Do not keep that: pick a version at least a few days old instead.

## 2026-10-09: gitleaks scans ignored files too
The pre-push guard runs `gitleaks dir .`, so a git-ignored file with a secret (the OpenTofu state) blocks the push. Keep such files outside the repository (`~/designos-keys/`).

## 2026-10-09: the lint-and-commit hook commits each edited file on its own
Work on a feature branch and squash before pushing (`git reset --soft <base>`, then conventional commits). A failed `prettier --check` in the hook means the file was not committed; run `pnpm exec prettier --write` and carry on.

## 2026-10-10: Prisma's pg adapter misreads `timestamptz` when the session is not in UTC
Symptom: a time read through `$queryRaw` is off by the server's UTC offset (5 h 30 min on the Mac's scratch Postgres, which takes the system zone). Cause: the adapter replaces the offset in the text with `+00:00`. Fix: `createDb` passes `options: "-c TimeZone=UTC"` on every connection (`packages/db/src/client.ts`); a test in `packages/db/test-int/sla.test.ts` guards it. Do not remove it, and use `createDb` for anything that reads times.

## 2026-10-10: API and worker integration suites share one database per package
Vitest orders test files by the last run's duration and failures, so a test must not assume it sees only its own rows (use names or combined filters). Locally, `readyz` (API) and the queue tests (worker) fail without Valkey; `apps/worker/test-int/reminders.test.ts` needs the database only.

## 2026-10-10: test assertions that differ between the Mac and CI
- `ORDER BY <text>` follows the database's collation: the scratch Postgres on the Mac sorts "POST" before "lead", CI the other way round. Sort in the test, or add `COLLATE "C"`.
- Playwright's `getByText("Same phone number")` is a case-insensitive substring match and also hits "the same phone number or e-mail". Use a regular expression anchored at the start, a role, or `exact: true`; `exact` fails when a badge sits inside the same element.
- A `"use server"` file may export async functions only: a constant exported from it fails at run time, not at typecheck. Put shared constants in a plain module (`apps/web/src/lib/scoring-form.ts`).

## 2026-10-10: more things that only show in CI
- Commit subjects must not start with a capital word ("CSV import ..." is refused as sentence case); a refused commit leaves nothing to push, so check `git log` before starting an E2E run.
- supertest binds a request to the server when it is created: `http().post(...).send({ x: await other() })` fails with "Cannot read properties of null (reading 'address')". Await first, then build the request.
- In Playwright, assert on the new page's heading after a click before checking other text: the old page may still hold the same words (a filter option, a table cell).
- gitleaks flags a long hex string in a test as a key. Use an obviously made-up value (`"test-key-".repeat(4)`).

## 2026-10-10: a JavaScript date is not a page boundary
PostgreSQL keeps microseconds, a JS `Date` milliseconds. A cursor built from `createdAt.toISOString()` falls between rows, so rows saved in the same instant (one import, one sweep, one transaction) are skipped on the next page. Use `exactTime()` / `pageAfter()` from `packages/db/src/paging.ts` and the `createdAtExact` text.

## 2026-10-10: test files share one database and run in an order that changes
Vitest orders files by size or by the last run's duration, so a new test file can run before an old one. An assertion that counts "all rows of a tenant" (audit events, notifications) breaks when another file writes first. Count your own rows: filter by ids, by a tag, or by the database's clock taken before writing.

## 2026-10-10: Playwright `page.url()` right after a click is the old address
With client-side navigation the click returns before the new page is there. `await page.waitForURL(...)` first. A spec whose tests build on each other needs `test.describe.configure({ mode: "serial" })`, or a retry starts in a fresh worker without the earlier tests' data.

## 2026-10-10: `form-action` covers redirects after a form post
Chrome applies the page's `form-action` policy to every redirect that follows a form submission. A form that must end on another site answers with a small page that moves on by itself (`apps/web/src/app/t/[slug]/leads/[id]/whatsapp/route.ts`).

## 2026-10-10: `pnpm licenses list` needs `--recursive` in a workspace
Without it only the root package's dependencies are listed (212 of 605 here). The guard now passes `--recursive` and fails if the apps' own dependencies are missing from the listing.

## 2026-10-10: compose passes optional settings as empty strings
`${NAME:-}` arrives as `""`, which a schema field like an e-mail address refuses. `loadEnv` drops empty values before validating.

## 2026-10-10: nodemailer 10 ships no types; `next build` needs `--webpack`
The few nodemailer calls used are declared in `packages/integrations/email/src/nodemailer.d.ts`, pulled in with a reference comment so that other packages compiling the source find it. Build the web app with `pnpm --filter @designos/web run build` (the script passes `--webpack`); a bare `next build` fails to resolve the workspace packages.

## 2026-10-10: Tailscale SSH to Node A re-asks for a sign-in now and then
`ssh hn@ai` prints "Tailscale SSH requires an additional check" with a link and waits. Only the owner can approve it. A background ssh then hangs: kill it and tell the owner.

## 2026-10-10: the root `eslint .` ran out of memory in CI
Symptom: the `quality` job fails in `pnpm run lint` with "JavaScript heap out of memory" after all 26 turbo lint tasks passed. Cause: the root script linted the whole repository a second time in one type-aware process. Fix: the root pass ignores `apps/**` and `packages/**` (each package lints itself). A new package must have its own `lint` script or it is not linted.

## 2026-10-10: do not source `dev-env.sh` for the API integration tests
It switches the mock map, e-mail and push providers on, and the suites that test "not set up" (`notifications.test.ts`, `map.test.ts`) then fail. Export only the three `DATABASE_URL_*` values, as CI does. Config file: `vitest.int.config.ts`.

## 2026-10-10: client components must not import `@designos/i18n` itself
The package index imports every message catalogue. In the browser use `@designos/i18n/money` and `@designos/i18n/locales`; `apps/web/src/lib/catalog.ts` is `server-only`, so lists a client component needs live in `apps/web/src/lib/quotes.ts`.

## 2026-10-10: the dev user "sales" is a sales manager
`sales@blacker.example` has the role `sales_manager` (may approve quotes, discount limit 15%). For a person with the ordinary limit use `estimator@blacker.example` (reaches a project only once on its team). There is no seeded sales executive in Blacker.

## 2026-10-10: a new notification kind is listed by hand in several tests
Adding a kind to `NOTIFICATION_KINDS` needs: a migration that re-states both CHECK constraints (the config test reads the newest one, `0024_quote_notifications.sql`), the lists in `apps/api/test-int/notifications.test.ts` and `packages/db/test-int/notification-email.test.ts`, `kindsFor` and `KINDS` in the web, messages in three languages, and the checkbox counts in `apps/web/e2e/phase1-notifications.spec.ts`.

## 2026-10-10: a form in a layout must not take the current address from the server
A layout is not rendered again when someone moves between its pages, so `headers().get("x-designos-url")` in a layout component is the address of the first full load. Use `CurrentUrlField` (`apps/web/src/components/current-url-field.tsx`), as the language switcher does. In E2E, switching language after a link click is what shows it.

## 2026-10-10: `docker logs | grep -q` in a smoke script is a race under pipefail
Same family as the 2026-10-04 entry: `grep -q` leaves at the first match and the writer gets a broken pipe. Capture the output in a variable and test it with `[[ "$text" == *"needle"* ]]` (`infra/scripts/images-smoke.sh`).

## 2026-10-10: a TSX file used by the API or worker must pin its JSX mode
`node --import tsx` takes its TypeScript settings from the directory it is started in, not from the package a file lives in, so `packages/pdf-templates/src/quote.tsx` was compiled with the classic JSX transform ("React is not defined") although vitest was happy. The file starts with `/** @jsxRuntime automatic */` and `/** @jsxImportSource react */`. Prove start-up paths with `pnpm --filter @designos/worker exec tsx src/pdf-selftest.ts`, not only with vitest.

## 2026-10-10: the app role cannot write `platform.tenants`
Row-level security gives `designos_app` only SELECT on its own tenant row. Workspace settings a workspace changes itself go into `app.tenant_settings` (as the letterhead does), not into `tenants.branding`.

## 2026-10-10: dummy settings use `S3_BUCKET=x`
`apps/api/scripts/gen-openapi.ts` and `infra/scripts/images-smoke.sh` start the app with a one-letter bucket. Anything that validates settings at start-up must accept them, or `openapi:check` and the image smoke check fail with no message (the app exits before it can log).

## 2026-10-10: do not grep `packages/db/src/generated`
The Prisma client there holds every model name on one enormous line; a broad `grep -rn` across `packages/db/src` prints megabytes. Exclude `generated`.

## 2026-10-10: SeaweedFS refuses signed requests whose key it does not know
The S3 gateway without any identity accepts unsigned requests, but a SigV4-signed request with an unknown access key gets 403. `data.yml` therefore starts it with `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (dev and CI: `dev` / `dev`, as in `dev-env.sh`). Docker is not available on the Mac, so the real store is only exercised in CI: `apps/worker/test-int/storage-s3.test.ts`.

## 2026-10-10: one failed E2E test used to break every later admin sign-in
Playwright starts a new worker process after a failure, and the TOTP secret of an enrolled admin lived only in memory. `apps/web/e2e/helpers.ts` now also keeps it in a file in the temp directory. When an admin test fails with "No OTP secret recorded", look for the first failure before it.

## 2026-10-10: a job queued inside a request's transaction can reach the worker before the commit
Symptom: a PDF stayed "pending" for ever although the worker logged `quote-pdf ... job completed` (it had found no row and skipped). Cause: the API enqueues inside the audit transaction so that a queue that is down leaves nothing behind; a quick worker reads before the commit. Fix: `onceCommitted` in `apps/worker/src/processors.ts` looks again after 300 ms and then throws `NotCommittedYetError` so the queue retries; only the last attempt gives up. Every new job that the API queues for a row it has just written must go through it. Inside it, ask "is the row there?" before "is it waiting?": under READ COMMITTED each statement sees what is committed at that moment, so the other order can read "not waiting" and then "there" and skip a row that arrived in between (seen as a flaky PDF download in the E2E run of `85fd314`).

## 2026-10-10: a browser component cannot import `@designos/config` from its front door
Symptom: `next build` fails with `UnhandledSchemeError: Reading from "node:fs"` (lint and typecheck pass). Cause: the package's `index.ts` also loads the env schema and the model allow-list, which read files. Fix: import the one module through a subpath export (`@designos/config/contract-document`, added in `packages/config/package.json`), as `@designos/i18n` does with `/money` and `/locales`. Always run `pnpm --filter @designos/web run build` after adding a client component.

## 2026-10-10: PostgreSQL 18 as process 1 restarts when an orphaned helper fails
Symptom (backup smoke in CI): "untracked child process (PID n) exited with exit code 103", then "terminating any other active server processes" every 10 seconds, and whatever talks to the database meanwhile gets "the database system is in recovery mode". Cause: pgBackRest's background WAL sender (`archive-async=y`) is orphaned and adopted by process 1, which in the official image is the postmaster; PostgreSQL 18 treats its failing exit as a crash. Fix: `init: true` on the database services (`node-a/data.yml`, `node-b/standby.yml`). The infrastructure proofs only run when `infra/`, `.github/` or `tooling/` change, so a break like this can sit unseen for many pushes.

## 2026-10-10: a canvas font cannot be sized in micrometres
Konva text inside a layer scaled from micrometres needs a font size in the hundreds of thousands, which browsers do not draw. Write labels on a second, unscaled layer in pixels (`apps/web/src/components/plan-canvas.tsx`).

## 2026-10-10: prettier run from inside a package ignores the root `.prettierignore`
`pnpm exec prettier --write .` in `packages/floorplan` reformatted `src/generated/`, and the schema freshness guard then failed. Run prettier from the repository root.

## 2026-10-10: rehearsing a client screen without Keycloak
E2E runs only in CI and Actions minutes are short. A client component can be tried locally in the Playwright Chromium: bundle it with the repository's esbuild (`node_modules/.pnpm/esbuild@*/node_modules/esbuild`, JS API with a small plugin that maps `@/` to `apps/web/src` and replaces `@/lib/api`, server actions or `next/dynamic` with stand-ins), serve it from a tiny node server or `page.route`, and drive it with the same selectors as the E2E test. The entry file must sit inside `apps/web` (so that `react` resolves) and is deleted afterwards. Both the offline phone page and the plan editor were proven this way before their CI run.

## 2026-10-10: a CI run that fails within seconds, with no steps, is the Actions allowance
`gh run view <id>` shows the `guards` job failed with 0 steps and every other job skipped; the annotation says "The job was not started because recent account payments have failed or your spending limit needs to be increased". The 2,000 free minutes of the month are used up (the account's own count runs ahead of one made from job times). Nothing is wrong with the commit. The count starts again on the 1st.


## 2026-10-10: the consent list test failed now and then in a full local run of the API suite (fixed)
`api.test.ts` "limits the full list to consent.read and to the tenant" expected the newest consent of the workspace to be a user's, while other test files write consents to the same workspace at the same moment. It now looks for a user's consent among the rows instead of in the first place. The same family as "count your own rows": never assert on "the newest row of a workspace".

## 2026-10-10: the secret scanner reads "api:" followed by a long path as a key
An address in a test whose host was named `api`, with a port and a long path after it, was flagged as `generic-api-key` (the word, a colon, then a long run of letters; writing the example out here trips the scanner too), and so was the compiled `.pyc` of a test beside it (gitleaks reads ignored files too). Name the host something else in tests (`backend:3001`), and delete stale `__pycache__` folders before running the guards. To see what was matched without printing a real secret: `gitleaks dir <folder> --redact --report-format json --report-path <file>` and read `RuleID`, `File`, `StartLine`.

## 2026-10-10: the API's test database is kept between runs
`designos_test_api` is not made again for each run, and files run in an order that changes. A test that leaves a row another file counts on not being there (a consent in the second workspace) passes once and breaks the next run. Leave the second workspace as the seed made it, or remove what you add.

## 2026-10-11: a mutation's `tdb.run` shares the request's audit transaction
Symptom: a magic link opened on the wrong host could be used again. Cause: on a POST/PUT/DELETE, `TenantDb.run` reuses `requestContext.tx`, so throwing a 401 afterwards rolled back the "spent" update too. Fix: anything that must stay done when the request is refused goes through `this.db.withTenant(tenantId, …)` (inject `DB`) in its own transaction (`apps/api/src/portal/portal.controller.ts`).

## 2026-10-11: shared packages export by name
`packages/config/src/index.ts` and `packages/db/src/index.ts` list every export explicitly; a new constant or function is invisible to other packages until it is added there (typecheck says "has no exported member"). The web app's server code imports `@designos/config` from the front door; only client components need a subpath.

## 2026-10-11: `placementProblems` checks the new piece only
It does not ask whether a new piece stands on the floor an earlier piece needs in front of it, nor does the design view know heights: a loft over its wardrobe was called `overlaps_module`. Fixes: `othersStillFit` in `furnish.ts` re-judges earlier pieces; the design view compares only pieces whose vertical spans (foot..foot+height, `SHAPE_USUAL`) meet.

## 2026-10-11: rendering a server component on its own, without Next
To see what an async server page really prints: bundle it with esbuild for node (entry `*.tmp.tsx` inside `apps/web`), alias `next-intl/server` to a stub built on `createTranslator` from `next-intl` (not `use-intl`, which is not a direct dependency), stub `@/lib/api` or `@/lib/portal`, `next/navigation`, `next/link`, then `renderToStaticMarkup(await Page({ params: Promise.resolve(...) }))`. Used for the lead card, the portal pages and the furnishing form. Delete the temp files afterwards.

## 2026-10-11: message keys are not unique by luck
`projects.add` already meant "Add to the team"; adding a key with the same name would have changed that button. Check a namespace before adding keys (the patch scripts assert the key is new).

## 2026-10-11: `schema:check` compares with the committed schema
After a migration, `prisma db pull` changes `packages/db/prisma/schema.prisma`; `pnpm --filter @designos/db run schema:check` fails until that file is committed. Run it after the commit.

## 2026-10-11: an ESLint rule misreads a constant used once in a parameter decorator
`no-useless-assignment` flagged `const localeQuery = new ZodValidationPipe(...)` used only in one `@Query(...)`. Inline the pipe in the decorator.

## 2026-10-11: Tailscale's check makes a background ssh hang silently
A command that pipes `ssh hn@ai …` into `tail` shows nothing and runs into the tool's timeout. Probe first: start ssh in the background into a file, wait a few seconds, kill it, and read the file for "Tailscale SSH requires an additional check". Then ask the owner to run `ssh hn@ai true` and open the link. It came back after a few hours on 2026-10-11.

## 2026-10-15: running CI on Node A, where the live stack also runs
- The Keycloak test files look for Keycloak at 127.0.0.1:58080 when `KEYCLOAK_URL` is not set; on Node A that is the **live** Keycloak. A trial reached it (its sign-ins were refused, nothing changed). `tooling/ci-native-services.sh` now sets `KEYCLOAK_URL=http://127.0.0.1:1`; never run the API suite on Node A without it.
- turbo drops environment variables a task does not list: `POSTGRES_PORT` and friends reached the tests only after `passThroughEnv` in `turbo.json`.
- Node A's IPv6 route to some download hosts hangs; Playwright's downloader tries IPv6 first and fails even with `--dns-result-order=ipv4first`. `tooling/ci-chromium.sh` fetches the browser with `curl -4`.
- SeaweedFS needs `-volume.max` raised for test buckets (each bucket is a collection with several volumes), and its ports take a moment to free after a kill.
- gitleaks reads `VALKEY_<anything>=<hex>` as a key (the name contains KEY): mark such a line with `# gitleaks:allow` and say why.
- A turbo test that reads files outside its package needs them in its `inputs` (`@designos/ui#test` reads `apps/web/src`), or a stale cached pass hides a failure.
- In a GitHub Actions expression an empty string is false: `cond && '' || '1'` always gives `'1'`. Use `'0'` (the tests check `=== "1"`).
- Files a process leaves in the shared `/tmp` can only be replaced by their owner: SeaweedFS's unix sockets from a trial as `hn` stopped it under `gh-runner`. `ci-native-services.sh` now keeps its sockets, logs and `TMPDIR` in the job's own folder. When trying CI steps on Node A by hand, clean `/tmp` afterwards.
- Under the runner's CPU cap the OCR picture tests of `packages/integrations/redact` took just over vitest's 5 s; that package's `testTimeout` is 30 s.

