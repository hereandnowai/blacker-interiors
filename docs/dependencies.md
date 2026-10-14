# Dependencies and licences

Maintained per CLAUDE.md: record every dependency here before adding it. Re-audit at the end of every phase.

Legend: S = self-hosted service (container), L = library, T = free tier/service with a documented limit, M = model weights. "Commercial OK" means the licence permits commercial use without payment; copyleft notes say what that obliges us to do. Versions are to be pinned at Phase 0; licences are to be re-checked at each phase's zero-cost audit (licences can change, as Redis showed).

### Pinned versions (S0, 2026-10-04)

Latest stable at pin time; versions live here and in lockfiles, never in plans. Upgrades are reviewed changes. "Latest stable" was overridden only where a peer dependency forced it (noted).

| Component | Pinned | Note |
|---|---|---|
| Node.js | 24.21.0 (LTS Krypton) | `.nvmrc`, `engines` |
| pnpm | 12.9.1 | `packageManager` |
| TypeScript | 6.0.3 | TypeScript 7.0.2 is the npm `latest`, but typescript-eslint 8.71 supports `<6.1`; 6.0.3 is the newest compatible stable |
| typescript-eslint | 8.71.0 | |
| ESLint / @eslint/js | 10.12.0 / 10.0.1 | |
| Prettier / eslint-config-prettier | 3.9.9 / 10.1.8 | |
| commitlint cli + config-conventional | 21.2.3 | run by lefthook on `commit-msg` |
| lefthook | 2.1.16 | npm dev dependency and Homebrew binary |
| Turborepo | 2.11.7 | |
| Vitest | 5.0.3 | |
| tsx | 4.23.15 | |
| @types/node | 26.6.4 | types track Node 26 headers; runtime stays 24 LTS |
| gitleaks | 8.30.1 | CI download pinned; Homebrew locally |
| GitHub Actions runner (actions/runner) | 2.338.0 | self-hosted CI runner on Node A (`infra/scripts/runner-install.sh`, checksum pinned; it updates itself afterwards) |
| actionlint | 1.7.7 | CI download pinned by checksum (was the Docker image of the same version) |
| Valkey / SeaweedFS (CI binaries) | 9.1.2 / 4.48 | downloads pinned by checksum, run without Docker on the self-hosted runner (`tooling/ci-native-services.sh`); the same versions as the compose images |
| Next.js / React | 16.3.8 / 19.3.0 | pinned when `apps/web` is created (S6) |
| NestJS core/common/cli | 12.1.2 / 12.1.2 / 12.0.8 | S4 |
| Prisma CLI + client | 7.10.0 | npm `latest` tag for the CLI points at 8.0.0-rc; 7.10.0 is the newest stable |
| Zod | 4.6.5 | S1 |
| Tailwind CSS | 4.3.3 | S6 |
| next-intl | 4.14.9 | S6 |
| TanStack Query | 5.104.1 | S6 |
| BullMQ / ioredis | 6.3.11 / 6.0.0 | S4 |
| pino | 10.4.0 | S4 |
| jose | 6.2.12 | S5 |
| openid-client | 6.8.8 | S5. Replaces Auth.js in ADR-0002: next-auth v5 is still beta (5.0.0-beta.32) and v4 is maintenance-only, so the BFF uses the stable `openid-client` directly |
| Playwright | 1.63.0 | S6 E2E; PDF rendering in Phase 2 |
| sharp | 0.35.5 | Phase 2 |
| PostgreSQL | 18.6 | latest stable; PRD text "PostgreSQL 16" now reads "PostgreSQL (pinned here)"; pgBackRest 2.59 supports 18 |
| Valkey | 9.1.2 | |
| SeaweedFS | 4.48 | |
| Keycloak | 26.8.0 | |
| pgBackRest | 2.59.3 | installed from PGDG apt, which always serves the newest patch release; pin moved from 2.59.2 on 2026-10-09 after the `postgres-image` CI job flagged the difference (patch release, no configuration change) |
| cloudflared | 2026.9.3 | |
| OpenTofu | 1.13.1 | |
| OpenTofu provider cloudflare/cloudflare | 5.27.0 | MPL-2.0 |
| OpenTofu provider oracle/oci | 9.8.0 | MPL-2.0 |
| OpenTofu provider hashicorp/random | 3.8.1 | MPL-2.0 |
| zot (OCI registry) | 2.1.21 | Apache-2.0; replaces GHCR |
| docker-socket-proxy (Tecnativa) | 0.5.0 | Apache-2.0 |
| Grafana / Prometheus / Loki / Alloy | 13.2.3 / 3.15.0 / 3.7.8 / 1.20.1 | |
| OpenTelemetry Collector | 0.161.0 (0.162.0 has a release but no published image) | |
| GlitchTip | 6.2.6 | |
| ntfy | 2.28.0 | |
| Uptime Kuma | 2.5.5 | |
| Mailpit | 1.31.4 | dev only |
| sops / age | 3.13.3 / 1.3.2 | Node A (2026-10-09): sops 3.13.3 binary from the getsops release; age 1.1.1 (Ubuntu 24.04 ESM package, BSD-3-Clause) and wireguard-tools 1.0.20210914 (Ubuntu, GPL-2.0), both unmodified. age 1.1.1 reads and writes the same `age1...` keys that sops uses; upgrade to 1.3.2 only if a feature needs it. |

### Web, API and shared packages added in S3 to S6 (versions pinned in lockfiles)

| Package | Licence | Commercial OK | Notes |
|---|---|---|---|
| next, react, react-dom (16.3.8, 19.3.0) | MIT | Yes | built with webpack (`next dev --webpack`) because Turbopack cannot map `.js` specifiers to TypeScript sources |
| next-intl | MIT | Yes | request-scoped locale, messages from `@designos/i18n` |
| tailwindcss, @tailwindcss/postcss, postcss | MIT | Yes | logical CSS properties only (RTL) |
| @fontsource/noto-sans, noto-sans-tamil, noto-sans-arabic | OFL-1.1 | Yes | self-hosted fonts, no Google Fonts requests |
| lucide-react (1.47.0) | ISC | Yes | icons for the app shell and navigation (Phase 1 S1); tree-shaken per icon, rendered `aria-hidden` next to a text label |
| openid-client | MIT | Yes | Authorization Code + PKCE against Keycloak (replaces Auth.js, ADR-0002) |
| jose | MIT | Yes | JWT verification, sealed sessions (A256GCM) |
| ioredis | MIT | Yes | Valkey client for sessions, tenant cache, BullMQ |
| bullmq | MIT | Yes | TypeScript worker queues; the API uses the same package only to put jobs on the queue (CSV imports) |
| @nestjs/* (common, core, platform-express, swagger, testing), reflect-metadata, rxjs | MIT | Yes | API |
| libphonenumber-js (1.13.14) | MIT | Yes | phone numbers to E.164 with the tenant's country as default (Phase 1 S2; duplicate detection in S5); metadata bundled, no network calls |
| helmet | MIT | Yes | API security headers |
| nestjs-pino, pino, pino-http | MIT | Yes | structured logs with redaction |
| @prisma/client, prisma, @prisma/adapter-pg, pg | Apache-2.0, Apache-2.0, Apache-2.0, MIT | Yes | tenant-scoped client only; bare client import banned by lint |
| zod | MIT | Yes | validation; OpenAPI schemas generated from the same definitions |
| clsx | MIT | Yes | |
| server-only | MIT | Yes | prevents server modules reaching client bundles |
| @playwright/test, @axe-core/playwright | Apache-2.0, MPL-2.0 | Yes | end-to-end and accessibility tests (dev only). axe-core is MPL-2.0, file-level copyleft, used unmodified |
| supertest, vitest, @vitest/coverage-v8 | MIT | Yes | tests |
| Keycloak distribution (native, local development fallback only) | Apache-2.0 | Yes | `infra/scripts/keycloak-native-dev.sh`; production runs the pinned container |

Build scripts: `esbuild`, `lefthook`, `prisma`, `@prisma/engines`, `msgpackr-extract` are allowed to run install scripts; `@scarf/scarf` (telemetry) is explicitly denied in `pnpm-workspace.yaml`.

### Observability added in S8 (pins; images verified to exist when pinned)

| Component | Pin | Licence | Notes |
|---|---|---|---|
| Alertmanager | v0.34.1 | Apache-2.0 | alerts to ntfy through its built-in Alertmanager template |
| node-exporter | v1.12.1 | Apache-2.0 | host disk and memory, no host PID namespace |
| postgres-exporter | v0.20.1 | Apache-2.0 | read-only role `designos_monitor`; custom backup-status query (deprecated feature, still supported) |
| OpenTelemetry Collector (contrib) | 0.161.0 | Apache-2.0 | 0.162.0 has a GitHub release but no published container image |
| GlitchTip | 6.2.6 | MIT | single all-in-one container; registration disabled |
| tecnativa/docker-socket-proxy | v0.5.0 | Apache-2.0 | read-only containers endpoint for Alloy |
| prom-client | 15.1.3 | Apache-2.0 | npm |
| @sentry/node | 11.4.0 | MIT | Sentry protocol client for GlitchTip; default integrations off, request data scrubbed |
| @opentelemetry/api, sdk-trace-base, sdk-trace-node, resources | 1.9.1, 2.11.0, 2.11.0, 2.11.0 | Apache-2.0 | manual request spans |
| @opentelemetry/exporter-trace-otlp-http, semantic-conventions | 0.222.0, 1.43.0 | Apache-2.0 | |

### Runtime platforms and infrastructure

| Dependency | Kind | Licence | Commercial OK | Notes / obligations |
|---|---|---|---|---|
| Ubuntu Server LTS | OS | Mostly GPL/various, free | Yes | Node A |
| Oracle Linux / Ubuntu on Oracle Always Free | OS + T | Oracle Always Free terms | Yes | Idle reclaim and capacity caveats (disagreement #2) |
| Docker Engine + Compose plugin | S | Apache-2.0 | Yes | Engine, not Docker Desktop |
| PostgreSQL 16 | S | PostgreSQL Licence | Yes | permissive |
| Valkey | S | BSD-3-Clause | Yes | replaces Redis (Q11) |
| SeaweedFS | S | Apache-2.0 | Yes | S3 gateway; MinIO avoided (AGPL + licence churn) |
| Keycloak 26 | S | Apache-2.0 | Yes | |
| pgBackRest | S | MIT | Yes | |
| WireGuard (kernel module + tools) | S | GPL-2.0 | Yes | OS component, unmodified |
| cloudflared | S | Apache-2.0 | Yes | Cloudflare Tunnel connector |
| Cloudflare Free plan: DNS, proxy, Universal SSL, WAF, DDoS, Tunnel | T | Cloudflare ToS | Yes | 100 MB request body limit; one-level hostnames |
| Cloudflare for SaaS | T | Cloudflare ToS | Yes | 100 custom hostnames free, $0.10/mo each after; payment method required |
| Cloudflare R2 | T | Cloudflare ToS | Yes | 10 GB storage, 1M Class A / 10M Class B ops per month free; payment method required |
| Cloudflare Turnstile | T | Cloudflare ToS | Yes | optional; ALTCHA is the self-hosted default |
| OpenTofu | S | MPL-2.0 | Yes | file-level copyleft only if we modify OpenTofu itself |
| OpenTofu providers (Cloudflare, Oracle OCI, random) | S | MPL-2.0 | Yes | downloaded from the OpenTofu registry at `tofu init`; versions pinned in each module |
| WireGuard tools | S | GPL-2.0 | Yes | installed from Ubuntu; unmodified |
| sops | L | MPL-2.0 | Yes | |
| age | L | BSD-3-Clause | Yes | |
| GitHub Free + Actions self-hosted runner | T + S | GitHub ToS; runner MIT | Yes | unlimited minutes on own runner; 2,000 hosted minutes/month if ever used |
| OpenTelemetry Collector + JS SDK | S + L | Apache-2.0 | Yes | |
| Prometheus | S | Apache-2.0 | Yes | |
| Grafana OSS | S | AGPL-3.0 | Yes | run unmodified in its own container; publish any modification |
| Loki | S | AGPL-3.0 | Yes | same as Grafana |
| Grafana Alloy | S | Apache-2.0 | Yes | log/metric shipping |
| GlitchTip | S | MIT | Yes | Sentry-compatible SDK (`@sentry/*` is MIT) |
| Uptime Kuma | S | MIT | Yes | on Node B |
| ntfy | S | Apache-2.0 / GPL-2.0 dual | Yes | self-hosted push alerts; unmodified container |
| ClamAV | S | GPL-2.0 | Yes | separate container via `clamd` TCP; app not derived |
| Blender 5.2.2 | S | GPL-3.0-or-later as released (source GPL-2.0-or-later; Cycles Apache-2.0) | Yes | ADR-0013. Unmodified, from the Blender Foundation's release (Homebrew cask on the development Mac; the release archive in the `render` container on Node A, checksum pinned when that image is built). Run as a separate program: our worker hands it a scene file and a script and reads a picture back. Its licence page (read 2026-10-10) says it may be used for any purpose, commercially too, and that what is created with it is the creator's sole property. The script that runs inside it (`packages/integrations/render/blender/`) uses Blender's Python interface and is kept under the GPL in its own folder; it is not distributed. Owner to confirm (PV-Q6). |
| DocuSeal | S | AGPL-3.0 | Yes | unmodified container; API adapter; publish any modification |
| Meilisearch (optional) | S | MIT | Yes | only if Postgres FTS proves insufficient |
| Mailpit (dev only) | S | MIT | Yes | local SMTP sink |
| rclone | S | MIT | Yes | R2 file sync |
| zot | S | Apache-2.0 | Yes | self-hosted OCI registry on Node A, WireGuard and localhost only; replaces GHCR |
| docker-socket-proxy (Tecnativa) | S | Apache-2.0 | Yes | filtered Docker API for the CI runner and deploy jobs; policy in ADR-0007 |
| ufw, unattended-upgrades, chrony, fail2ban, smartmontools | OS | GPL-2.0/3.0 (OS packages, unmodified) | Yes | host hardening on both nodes |
| Brevo free tier (transactional SMTP) | T | Brevo ToS | Yes | 300 emails/day; behind the email adapter (`packages/integrations/email`, sent only by the worker); Gmail SMTP fallback; chosen over Resend (Q20). Metered in `QuotaCounter`: one shared counter per route per day (`EMAIL_DAILY_CAP` 300, `EMAIL_FALLBACK_DAILY_CAP` 100) and one per workspace per day (`EMAIL_TENANT_DAILY_CAP` 100) with the 80% notice to the workspace's admins. `EMAIL_PROVIDER=off` (the default) or a used-up allowance leaves the in-app notifications as the manual path; the mock provider serves development and tests |
| gitleaks | L | MIT | Yes | secret scanning pre-commit and CI |
| GitHub Actions runner (actions/runner) | S | MIT | Yes | runs the repository's CI on Node A under its own user, no Docker; GitHub does not count its minutes today (a per-minute fee announced for March 2026 was postponed; docs/runbooks/ci-runner.md) |
| actionlint | L | MIT | Yes | checks the workflow files in CI |
| Tailscale client (admin SSH only) | T + L | Client BSD-3-Clause; coordination service free Personal plan (proprietary) | Yes | owner's admin access to both nodes only; never application traffic; fallback SSH over WireGuard |

### Application libraries (TypeScript)

| Dependency | Licence | Commercial OK | Notes |
|---|---|---|---|
| Node.js 22 LTS | MIT (+ bundled licences) | Yes | |
| pnpm, Turborepo | MIT | Yes | |
| TypeScript | Apache-2.0 | Yes | |
| Next.js 15, React 19 | MIT | Yes | |
| NestJS 11, `@nestjs/swagger` | MIT | Yes | |
| Prisma ORM | Apache-2.0 | Yes | Prisma Accelerate/Pulse (paid) not used |
| Zod | MIT | Yes | validation; AI output schemas are generated from JSON Schema, not the reverse (ADR-0012) |
| Tailwind CSS, shadcn/ui, Radix UI, lucide-react | MIT, MIT, MIT, ISC | Yes | |
| next-intl | MIT | Yes | |
| TanStack Query, TanStack Table | MIT | Yes | |
| BullMQ, ioredis | MIT | Yes | |
| Playwright (Chromium) | Apache-2.0 (Chromium BSD-3) | Yes | |
| sharp (libvips) | Apache-2.0 (libvips LGPL-3.0, dynamically linked) | Yes | |
| Konva 10.7.0, react-konva 19.3.0 | MIT | Yes | the 2D plan editor (`apps/web`, in the browser only; added in Phase 3 S4) |
| Three.js 0.186.1 (with `@types/three` 0.186.0 for the build) | MIT | Yes | the 3D view of a plan (`apps/web`, in the browser only; added in Phase 3 S5). `@react-three/fiber` and `@react-three/drei` were not added: the view is small enough for three.js itself |
| dxf-parser | MIT | Yes | |
| pdfjs-dist (floor plan PDF rasterising) | Apache-2.0 | Yes | |
| decimal.js | MIT | Yes | calc internals only |
| n2words | MIT | Yes | amount in words for ar/ta/hi; en-IN implemented in-house |
| date-fns, `@date-fns/tz` | MIT | Yes | formatting via `Intl` where possible |
| openid-client | MIT | Yes | BFF OIDC against Keycloak (replaces Auth.js: v5 still beta, v4 maintenance-only) |
| jose | MIT | Yes | JWT/JWKS verification in API |
| `@aws-sdk/client-s3` | Apache-2.0 | Yes | SeaweedFS S3 and R2 |
| `@tus/server`, `@uppy/*` | MIT | Yes | chunked uploads |
| elkjs 0.11.1 (transitive, through the Prisma CLI's Studio) | EPL-2.0 | Yes | not used at run time and not modified; EPL-2.0 is OSI-approved and allows commercial use, its copyleft covers only changes to the library's own files. Added to the licence allow-list in the Phase 1 zero-cost audit |
| Sentry command-line tool (`sentry`, transitive through `@sentry/node`) | FSL-1.1-Apache-2.0 | Not installed | not an open-source licence, and the tool is not needed (only the error-reporting client is used, with self-hosted GlitchTip). Left out of the install by an override in `pnpm-workspace.yaml` |
| n2words 6.3.0 | MIT | Yes | Arabic number words for the amount in words on quotes (`@designos/i18n/words`); no dependencies of its own. The English wording (Indian lakh and crore, international million and billion) is our own code |
| nodemailer 10.0.15 | MIT-0 | Yes | the only e-mail library: `packages/integrations/email` speaks SMTP to Brevo's free relay and to the fallback mailbox, so no provider SDK (`@getbrevo/brevo`, Resend) is needed. It ships no type definitions; the few calls used are declared in `packages/integrations/email/src/nodemailer.d.ts` |
| web-push 3.6.7 (with `@types/web-push` 3.6.4, MIT, development only) | MPL-2.0 | Yes | VAPID signing and message encryption, used unmodified behind `packages/integrations/push`; a mock provider serves development and tests. The browsers' push services (Google, Mozilla, Apple, Microsoft) are free and publish no quota, so nothing is metered; a subscription is accepted only at those hosts; `PUSH_PROVIDER=off` (the default) leaves the in-app notifications as the manual path |
| react-dom 19.3.0 (server rendering only) | MIT | Yes | `packages/pdf-templates` turns the quote into one static HTML page with `renderToStaticMarkup`; the same version as the web app's React |
| @fontsource/noto-sans, -tamil, -arabic, -devanagari 5.3.0 | OFL-1.1 | Yes | the fonts of every PDF (ADR-0003), read from `node_modules` and embedded in the page as data, so a render needs no network. The OFL allows embedding in documents; the fonts are not sold on their own |
| playwright-core 1.63.0 | Apache-2.0 (Chromium BSD-3) | Yes | the worker prints PDFs with Playwright's Chromium (ADR-0003). The same version as the end-to-end tests' `@playwright/test`, so one browser build serves both. The browser is installed into the worker image at build time; no service is called |
| aws4fetch 1.0.20 | MIT | Yes | signs requests to the self-hosted SeaweedFS S3 endpoint for `packages/integrations/storage`; no dependencies, no AWS account or service involved |
| unpdf 1.8.1 (development only) | MIT | Yes | reads the text back out of a rendered PDF in tests (totals, words, page count) |
| uqr 0.1.3 | MIT | Yes | draws the UPI QR code on an invoice as SVG inside the page (`packages/pdf-templates`); no dependencies, no network, no outside service |
| ics | ISC | Yes | calendar attachments |
| Leaflet 1.9.4 (`leaflet`, with `@types/leaflet` 1.9.22, MIT, development only) | BSD-2-Clause | Yes | used directly, without the `react-leaflet` wrapper (not needed, and its recent versions are under the Hippocratic License, which is not an open-source licence). Tiles from OpenStreetMap: ODbL data; the tile usage policy requires attribution and low volume. Tiles go through `packages/integrations/maps` and the API (`GET /map/tiles`): cached for a week, metered per workspace per day in `QuotaCounter` (`MAP_TILES_DAILY_CAP`, default 3,000), mock provider in development and tests, and `MAP_TILES_PROVIDER=off` or a failure falls back to the address text. Self-host tiles or switch provider by changing `MAP_TILES_URL` if volume grows |
| altcha, `altcha-lib` | MIT | Yes | self-hosted captcha |
| tesseract.js 7.0.0 with tesseract.js-core 7.0.0 (the Tesseract OCR engine as WebAssembly) and the language data `@tesseract.js-data/eng`, `tam`, `hin`, `ara` 1.0.0 | Apache-2.0 (library, engine and the trained data); the four data packages' own wrappers are MIT | Yes | local, non-AI reading of a plan's text to find personal text and cover it before any cloud AI call (ADR-0011), in `packages/integrations/redact`. Not an AI provider under Rule 1 and not a local model under Q32 (owner, Q40, 2026-10-04). Nothing is fetched at run time: the engine and the data are files of the installation, and the tests read with them. The library's install script (a request for donations) is denied in `pnpm-workspace.yaml`. It brings `node-fetch` 2.7.0 (MIT), `bmp-js` (MIT), `idb-keyval` (Apache-2.0), `is-url` (MIT), `regenerator-runtime` (MIT), `wasm-feature-detect` (Apache-2.0), `zlibjs` (MIT), `opencollective-postinstall` (MIT) |
| papaparse 5.5.3 (`@types/papaparse` 5.5.2, MIT, development only) | MIT | Yes | CSV import: reads the uploaded file in the API (`apps/api/src/imports/lead-csv.ts`) |
| exceljs | MIT | Yes | XLSX export (SheetJS avoided due to distribution terms) |
| fast-xml-parser | MIT | Yes | Tally XML export |
| frappe-gantt or `@svar-ui/react-gantt` | MIT / GPL-3.0 | Prefer frappe-gantt (MIT) | Phase 5 decision |
| Recharts | MIT | Yes | analytics |
| pino, nestjs-pino | MIT | Yes | logging |
| `@sentry/node`, `@sentry/nextjs` | MIT | Yes | pointed at GlitchTip |
| Vitest, Playwright Test, Testing Library, MSW | MIT | Yes | |
| ESLint, Prettier, commitlint, husky, lint-staged | MIT | Yes | |
| OpenAPI tooling: `openapi-typescript`, `@redocly/cli` (docs) | MIT | Yes | |
| Vite, Preact (widget) | MIT | Yes | |
| Fonts: Noto Sans, Noto Sans Tamil, Noto Sans Devanagari, Noto Sans Arabic, Noto Naskh Arabic | SIL OFL 1.1 | Yes | embedding in PDFs permitted |

### AI worker (Python, LangChain only, ADR-0012)

Exact pins as of 2026-10-04 from PyPI; re-pin only through a reviewed lockfile change. Licences read from package metadata.

| Package | Pinned version | Licence | Commercial OK | Notes |
|---|---|---|---|---|
| Python | 3.12.x | PSF-2.0 | Yes | `apps/ai-worker` runtime |
| uv (lockfile and installs) | 0.11.12 | MIT / Apache-2.0 | Yes | dev tooling, and the installer in the `ai-worker` image (from PyPI); not in the running program |
| python:3.12-slim-bookworm (image) | 3.12.x | PSF-2.0 (Debian parts under their own free licences) | Yes | base of the `ai-worker` image |
| langchain-core | 1.6.6 | MIT | Yes | runnables, prompts, parsers, callbacks |
| langchain-groq | 1.1.3 | MIT | Yes | `ChatGroq`; pulls the `groq` SDK (Apache-2.0) transitively; direct import of `groq` is banned in our code |
| langchain-google-genai | 4.4.0 | MIT | Yes | `ChatGoogleGenerativeAI`; requires `google-genai>=2.20,<3` (Apache-2.0) transitively; direct import banned |
| langchain (meta-package) | not installed | MIT | n/a | only `langchain-core` plus integrations; add only if a spike shows a need |
| pydantic | 2.13.5 | MIT | Yes | validation of generated models |
| bullmq (Python client) | 3.3.0 | MIT (per repository and the package's classifier; its metadata licence field is empty; checked at install, 2026-10-10) | Yes | consumes the `ai` queue from Valkey; taking a job from the TypeScript producer was proved on 2026-10-10 (`docs/evals/spikes.md`) |
| langsmith (library only, transitive) | 0.14.7 | MIT | Yes | comes with `langchain-core` and cannot be left out. The LangSmith service stays forbidden: tracing is forced off and any LangSmith key removed when `apps/ai-worker` is imported; our code never imports it (ruff rule) |
| opentelemetry-sdk, opentelemetry-exporter-otlp | 1.45.0 | Apache-2.0 | Yes | custom callback handler exports spans |
| httpx | 0.28.1 | BSD-3-Clause | Yes | the worker's calls to the API's `/internal/ai` (its only way to the data); the same version LangChain's provider packages bring in |
| datamodel-code-generator | 0.83.0 | MIT | Yes | JSON Schema to Pydantic in CI |
| json-schema-to-zod (npm) | not added | ISC | Yes | not needed: the Zod checks are written by our own generator, `packages/floorplan/scripts/generate.mjs` (ADR-0005 addendum, 2026-10-10) |
| pytest, pytest-cov, ruff | latest at Phase 3 | MIT | Yes | tests, lint, banned-import rule |
| Forbidden | n/a | n/a | n/a | LangSmith (service and SDK tracing), LangGraph and `create_agent` in v1 without approval, LlamaIndex, Vercel AI SDK, Genkit, Haystack, direct `groq` / `google-genai` / `openai` / `anthropic` SDK usage |

### Local models (NOT installed and not used: the owner closed Q32 on 2026-10-10 with no local models; the rows are kept as the record of what was considered)

| Dependency | Kind | Licence | Commercial OK | Notes |
|---|---|---|---|---|
| Ollama (macOS pilot machine, Node A) | S | MIT | Yes | `ollama` provider class |
| Qwen vision model weights for Mac-local pilot (e.g. Qwen2.5-VL / Qwen3 family) | M | Apache-2.0 (verify the exact checkpoint's card) | Yes | sized to the pilot Mac's memory (Q29) |
| Hugging Face diffusers + PyTorch | L | Apache-2.0 / BSD-3 | Yes | `diffusers-sd15` provider on Node A |
| Stable Diffusion 1.5 weights | M | CreativeML Open RAIL-M | Yes, with use restrictions (not OSI) | pass restrictions into tenant terms; concept visuals only |
| NVIDIA Container Toolkit + driver | S | Apache-2.0 (toolkit); proprietary driver, free | Yes | Node A only, if a GPU exists (Q1) |
| pgvector + bge-m3 (later) | S + M | PostgreSQL Licence; MIT | Yes | embeddings only if local models are kept |

### Cloud AI: the only permitted providers (ADR-0011, non-negotiable)

No OpenRouter, no paid AI service, no other cloud AI provider, ever. One platform account per provider. Terms below were checked on 2026-10-04 against the providers' published pages (Gemini API Additional Terms, Google AI developer forum answer, Groq "Your data" page, Groq privacy policy and Terms of Use, Groq community); re-check at every zero-cost audit.

| Provider | Tier | Commercial use | Data use | Regional limits | Notes / obligations |
|---|---|---|---|---|---|
| Groq (GroqCloud free tier): `qwen/qwen3.8-27b` (Preview), `openai/gpt-oss-120b` | Free, no card | Governed by the Groq Services Agreement (the website Terms of Use explicitly exclude cloud services). Community guidance says the free tier may be used in applications; the agreement text does not single out commercial use. **Unclear: Q33.** | "Your data" page: no retention of inference inputs/outputs by default; temporary logging up to 30 days for reliability or abuse investigation; retained data in US GCP buckets; Zero Data Retention can be enabled by all customers in Data Controls (we enable it). DPA: training on customer data prohibited. | None stated beyond US export law. EEA/UK transfers rely on Groq's DPA/SCCs (Q34). | Limits per model (order of 30 RPM, 1k RPD, 8k TPM, 200k TPD on text models; vision/preview differ) apply per organisation, so extra keys add nothing; one free account per person. Preview model may be withdrawn: hourly model-list check. |
| Google AI Studio / Gemini API unpaid services: `gemma-4-26b-a4b-it` only (Rule 2: no Gemini, Imagen or Veo models, ever) | Free; billing never enabled | Terms: use is "for developers building with Google AI models for professional or business purposes, not for consumer use"; clients must not be directed at or likely accessed by under-18s. Staff use is business use; the public self-serve generator is used by tenants' prospects, **unclear whether that is consumer use: Q35.** | Unpaid services: Google uses content and responses to "provide, improve, and develop Google products and services and machine learning technologies"; human reviewers may read, annotate and process input and output (disconnected from the account); "Do not submit sensitive, confidential, or personal information to the Unpaid Services". Hence consent screen and personal-data stripping. | "You may use only Paid Services when making API Clients available to users in the EEA, Switzerland or the UK"; Google's forum answer: end-user location, IP geolocation as primary signal. Enforced by tenant region + `CF-IPCountry` (ADR-0011). | Free-tier limits per model from the pricing page, loaded into config; users 18+. Gemma weights remain under the Gemma Terms of Use (prohibited-use policy) even when served by Google. |

### Confirmation

Every item above is free for commercial use or, for the two cloud AI providers, is a free tier whose commercial-use position is recorded above with its open points (Q33, Q35). No paid dependency exists anywhere, and no paid AI provider is permitted under any circumstances (ADR-0011). Obligations rather than costs: copyleft services (Grafana, Loki, DocuSeal under AGPL; ClamAV GPL; ntfy) run unmodified as separate containers and talk to our code over network APIs only; Stable Diffusion 1.5 (only if Q32) carries OpenRAIL-M use restrictions that must flow into tenant terms; free tiers (Cloudflare for SaaS, R2, Groq, Google AI Studio, Brevo/Resend, OpenStreetMap tiles) have quotas that `QuotaCounter` meters, with a fallback behind each adapter. Two items need a payment method on file at $0 usage (Cloudflare for SaaS, R2): see Q3. Google Cloud billing is never enabled, because that would turn Gemini API use into a Paid Service.
