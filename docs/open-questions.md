# Open questions (kickoff, 2026-10-04)

Fill the Answer column; unanswered blocking items stop Phase 0 planning.

**B** = blocks the phase; **N** = needed during the phase but a default is proposed.

### Phase 0

| # | Question | Blocks | Proposed default if you do not answer |
|---|---|---|---|
| Q1 | Node A hardware: CPU/RAM/disk, Ubuntu version, GPU (model, VRAM), is Docker already installed, is it on a UPS, upstream bandwidth? | B | None. Sizing the compose stack and deciding whether staging shares Node A depends on this. |
| Q2 | Oracle Cloud: is there an account already? Which home region? Has an ARM A1 (4 OCPU / 24 GB) instance been obtained? | B | Attempt Mumbai; fall back to Hyderabad; "second local machine" runbook if capacity never appears. |
| Q3 | Cloudflare: is `ruthranraghavan.com` already a zone on the account? Cloudflare for SaaS and R2 both require a payment method on file even at $0 usage. Are you willing to add a card? | B | Without a card: no custom hostnames (path-based only) and no R2 (Node B only). |
| Q4 | Inter-node link Node A to Node B for replication and backups: WireGuard (self-hosted, UDP 51820 open on Node B only) or Cloudflare Zero Trust private network (WARP, free up to 50 users, more moving parts)? | B | WireGuard. |
| Q5 | Keycloak hostname. The PRD hostname table has no entry for the identity provider. Options: `auth.ruthranraghavan.com` (new one-level hostname) or `designos.ruthranraghavan.com/auth` (path, `KC_HTTP_RELATIVE_PATH`). | B | `auth.ruthranraghavan.com`; add a row to PRD section 5. |
| Q6 | Keycloak tenancy model: one realm with Keycloak Organizations (one org per tenant, per-org SSO IdP) vs one realm per tenant. | B | Single realm + Organizations (Keycloak 26). |
| Q7 | GitHub: organisation or personal account, repository name, private? Who holds the self-hosted runner token? | B | Private repo `designos` under your account. |
| Q8 | Secrets custody: who holds the sops/age private key(s)? One key for you plus one offline recovery key? | B | Two age recipients: your laptop key and an offline recovery key printed/stored by you. |
| Q9 | Legal entity and contact for the platform (shown in consent screens, DPDP/GDPR notices, tenant subscription invoices): name, address, country. | B | None. |
| Q10 | Lengths stored as mm with 3 decimals (disagreement #7): approve the CLAUDE.md amendment? | B | Yes. |
| Q11 | Valkey instead of Redis (disagreement #8): approve? | B | Yes. |
| Q12 | Launch languages for Phase 0: en + ar complete, ta + hi scaffolded (disagreement #6)? Who translates ta/hi/ar? | B | en + ar; ta/hi scaffolded. |
| Q13 | Alerting channel for Grafana/uptime alerts: email only, or a self-hosted ntfy / Telegram bot (free)? | N | Email + ntfy (self-hosted). |
| Q14 | Staging: on Node A as a separate compose project with its own Postgres container, or skip staging until Phase 2? | N | Separate compose project on Node A from Phase 0 (needed to test failover without touching prod). |
| Q15 | Blacker seed data: legal name, GSTIN, state (place of supply), address, phone, email, website, logo files (vector if available; the PDF header raster is usable), brand colours, bank/UPI details (for later phases), list of staff users with roles. | N for 0, B for Phase 2 | Seed with public details from the deck footer; placeholders for GSTIN/bank. |
| Q16 | UAE test tenant: any real firm details, or a fictitious "Test Interiors LLC, Dubai, TRN placeholder"? | N | Fictitious. |
| Q17 | Data residency: Node B (and therefore a full replica of Indian client data) sits in an Oracle region. Any constraint on which country? | N | Oracle India region. |
| Q18 | Reference files contain a real client's name and address. Agree to keep `reference/` out of the public/private GitHub repo and store only redacted fixtures? | N | Yes: `.gitignore` the originals, commit redacted fixtures. |

### Phase 1

| # | Question | Blocks | Proposed default |
|---|---|---|---|
| Q19 | Blacker's actual pipeline stages and lost reasons, or use the PRD defaults? | N | PRD defaults, editable per tenant. |
| Q20 | Resolved 2026-10-04 (Phase 0 approval change 4): Brevo free tier via the email adapter, Gmail SMTP fallback, Mailpit dev-only; SPF/DKIM/DMARC managed by OpenTofu in S9. | Closed | n/a |
| Q21 | Does Blacker already run Meta or Google lead ads? If not, lead-form webhooks move out of Phase 1. | N | Out of Phase 1; CSV import and web forms only. |
| Q22 | Existing lead/client data to import (spreadsheet, WhatsApp, Tally)? Format? | N | None. |
| Q23 | Duplicate detection rule: phone normalised to E.164 with tenant default country code, plus email. | N | As stated. |
| Q24 | WhatsApp number(s) for `wa.me` links and template languages (en/ta?). | N | Deck footer number +91 9884225678; en + ta templates. |
| Q25 | Working calendar: 6-day week, Tamil Nadu public holidays as a seeded list? | N | Yes. |

---

### AI providers and compliance (ADR-0011)

| # | Question | Blocks | Proposed default |
|---|---|---|---|
| Q29 | Pilot Mac: chip and unified memory (only relevant if Q32 keeps local models). | N | Assume 16 GB or more. |
| Q30 | Eval set: which real floor plans may be used, and how is consent recorded? | N (Phase 3) | Blacker reference plan plus plans you own; consent clause in tenant terms. |
| Q32 | Local models: KEEP (Mac-local Ollama in pilot, Node A Stable Diffusion 1.5 for images, NVIDIA toolkit on Node A, Mac worker) or REMOVE all local models? Your message left both options in brackets, and there is no ADR 0010 in this repo (if one exists elsewhere, send it). | B for Phase 3 planning; for Phase 0 it only decides whether the `ai` compose profile and NVIDIA toolkit are set up | Treat as REMOVE for Phase 0 and 1 (nothing to install); decide finally before Phase 3. |
| Q33 | Groq free tier commercial use: the Services Agreement does not single out the free tier or commercial use; community guidance says applications are allowed. Confirm with Groq support or accept the risk? | B before any tenant other than Blacker uses AI | Open a ticket and record the answer here. |
| Q34 | Groq for EEA/UK users: retained data in the US, DPA with SCCs offered, ZDR enabled. Legal review before onboarding an EEA/UK tenant? | B before first EEA/UK tenant | Yes; until then EEA/UK tenants get manual mode only. |
| Q35 | Google AI Studio unpaid terms say "not for consumer use". The self-serve generator is used by a tenant's prospects (consumers). Keep AI Studio out of the public generator (Groq-only + manual for visitors) or seek clarity from Google? | B for Phase 3 self-serve design | Visitors get Groq-only chains; AI Studio only for authenticated staff. |
| Q36 | Exclusion country list for the EEA/CH/UK rule, and treatment of unknown geolocation (`XX`, `T1`). | N | 27 EU + IS, LI, NO, CH, GB and dependencies; unknown excluded. |
| Q37 | Personal-data stripping before cloud calls: automatic title-block crop plus blur of text outside room labels, or staff-only manual crop? | N | Automatic with staff override. |
| Q38 | Resolved 2026-10-04: the 31B Gemma 4 variant removed by owner decision (slower than `gemma-4-26b-a4b-it`); chains fixed in PRD 7.3; recorded in `docs/model-changes.md`. | Closed | n/a |
| Q39 | Spikes that gate Phase 3: Gemma thinking-level parameter name in `langchain-google-genai` 4.4.0, Groq reasoning params per model, `with_structured_output` per model, BullMQ Python client compatibility with the TypeScript producer. Run as the first Phase 3 task, or earlier as a standalone spike session? | N | First Phase 3 task; results in `docs/evals/spikes.md`. |

## Answers received 2026-10-04

| # | Answer | Follow-up still needed |
|---|---|---|
| Q1 | Ubuntu 24.04.5 LTS, kernel 7.0.0-34; i9-11900 8C/16T; 31 GiB RAM + 4 GiB swap; 1.9 TB NVMe (1.3 TB free, single disk); GTX 1660 Ti 6 GB (unused for AI while local models are removed); headless. | **Upload bandwidth (Mbps) not given.** Decides image delivery caching and PDF size budgets. |
| Q2 | Oracle account and region left as placeholders. | **Account created or to create? Region ap-mumbai-1 or ap-hyderabad-1?** Blocks Node B setup, not Node A work. |
| Q3 | Zone on Cloudflare; card will be added for Cloudflare for SaaS and R2; billing notifications and an R2 lifecycle rule to stay under 10 GB. | None. |
| Q4 | Plain WireGuard for Node A to Node B; Tailscale only for owner admin SSH. | None. |
| Q5 | `designos-auth.ruthranraghavan.com`. | None. |
| Q6 | Single realm with Organizations, one organization per tenant, per-tenant IdPs. | None. |
| Q7 | Private GitHub repo, account/org left as placeholder. | **Account or organisation name, repo name.** |
| Q8 | age master key held by owner (password manager + offline backup); per-node decryption keys. | None. |
| Q9 | Legal entity left as placeholder. | **Entity name, address, country** (consent screens, DPDP notice, tenant invoices). |
| Q10 | Approved: mm with 3 decimals, Postgres numeric, never float. | None. |
| Q11 | Approved: Valkey. | None. |
| Q12 | Approved with change: launch India + UAE; en + ta + ar complete; hi later; architecture global. | None. |
| D6 | Hybrid: prospect confirms AI-read room list in a simple form, instant deck watermarked "Indicative, subject to site measurement", prices as ranges; staff verification in the editor mandatory before any firm deck, BOQ or quote. | None. |
| Q32 | **Decided by the owner, 2026-10-10: REMOVE all local models.** His words: "don't use ollama or local model from mac, you can use groq model from cloud with groq api key" and "please leave stable diffusion and build the app using three.js, konva and playwright" (in answer to "Shall I leave Stable Diffusion out?"). So: no Ollama, no Mac worker, no Stable Diffusion on Node A, no NVIDIA toolkit, no `local_only` policy. Room visuals come from designer uploads and catalogue moodboards; the design tools are Konva (2D), Three.js (3D) and Playwright (deck). | Closed. Google AI Studio was not mentioned, so the approved model list is unchanged (Rule 3). |
| Q33 | Agreed. Ticket text drafted in `docs/legal/groq-support-ticket.md`; AI enabled for Blacker only until a written answer; ZDR on from day one. | Owner sends the ticket and records the reply. |
| Q34 | Agreed: manual mode for EEA/CH/UK tenants until legal review of the Groq DPA. | Legal review before the first such tenant. |
| Q35 | Agreed and extended: AI Studio only for authenticated staff; visitors and client-portal users Groq-only or manual. | None. |
| Redaction | Corrected: redact personal text only via user crop + Tesseract OCR + regex + staff review; low confidence to staff review. | Q40 below. |

## New questions

| # | Question | Blocks | Proposed default |
|---|---|---|---|
| Q40 | Resolved 2026-10-04: owner confirmed Tesseract is permitted OCR tooling, not an AI provider under Rule 1 and not a local model under Q32. | Closed | n/a |
| Q41 | Resolved 2026-10-04: verbatim Rules 2 and 3 received and applied in `docs/non-negotiables.md`, CLAUDE.md, PRD 4.5, ADR-0011. | Closed | n/a |

## Remaining blocking questions (as of 2026-10-04)

Phase 0 can start now; the items below block specific steps, not the phase:
- Q1 upload bandwidth (blocks the caching and asset-size decisions in slice 9, not the stack).
- Q2 Oracle account status and region (blocks Node B slices 10 to 12).
- Q7 GitHub account/org and repo name (blocks pushing and the self-hosted runner, slice 13).
- Q9 legal entity (blocks consent and notice text in slice 7; placeholders used until then).
- Phase 3: Q32 local models, Q33 Groq written answer. (Q38, Q40, Q41 closed 2026-10-04.)

Still placeholders after the 2026-10-04 reply: Q1 upload Mbps `[X]`, Q2 Oracle status and region, Q7 GitHub `[account/org]/[repo-name]`, Q9 legal entity `[name], [address], [country]`. Node A work proceeds; Node B, GitHub push and legal text wait.


## Translation review (follow-up to Q12)

| # | Item | Blocks | Note |
|---|---|---|---|
| Q42 | Tamil and Arabic UI strings (`packages/i18n/messages`) and the Tamil Keycloak login strings (`infra/keycloak/themes/designos/login/messages/messages_ta.properties`) are first-pass translations written by the assistant. Who reviews them (a native speaker at Blacker, or a paid translator)? Hindi is scaffolded only. | N for Phase 0 demo; B before any customer sees the product | Review before the first external demo. |

## Raised during Phase 0 (2026-10-04)

| # | Item | Blocks | Note |
|---|---|---|---|
| Q43 | x86-64 primary (Node A) replicating to an ARM64 standby (Node B). PostgreSQL does not officially support physical replication or restore across CPU architectures. A CI guard bans the index types known to break. The drill on the real pair decides. Fallbacks: logical replication, or a second x86 node. | Failover acceptance (S12 drill on hardware) | See ADR-0007 addendum and `docs/audits/phase-0-zero-cost-audit.md` |
| Q44 | Oracle may reclaim an Always Free instance it deems idle. The standby is configured to use real memory; watch the first two weeks. | Node B confidence | Fallback is a second local machine (runbook) |
| Q45 | GitHub Free private repositories cannot require deployment approvals. Production deploys use a typed confirmation. Acceptable, or move to a paid plan later? | none | No change recommended |


## Raised during Phase 1 (2026-10-10)

| # | Item | Blocks | Note |
|---|---|---|---|
| Q46 | Blacker's working hours. The first-response timer counts working time only, and P1-Q7 fixed the week (Monday to Saturday) but not the hours. | none | Default 09:30 to 18:30, editable under Settings, Working hours. |
| Q47 | Blacker's holidays. Only the Tamil Nadu holidays that fall on the same date every year are seeded (1 Jan, 26 Jan, 14 Apr, 1 May, 15 Aug, 2 Oct, 25 Dec). Festivals whose date moves (Pongal, Deepavali, Eid and others) are not guessed. | none | The admin adds them each year under Settings, Working hours; or send the list Blacker observes and it will be seeded. The live workspace was created before this list existed, so it starts with no holidays until they are entered. |
| Q48 | How long before a follow-up is due should the reminder go out? | none | 15 minutes before, one reminder per follow-up; per-user choice arrives with notifications (S9). |
| Q49 | Lead score weights. The PRD asks for lead scoring without saying how; P1-Q2 fixed "rule-based points". The starting weights are a proposal. | none | Referral 30, walk-in 25, other sources 5 to 15, first response in time 20, site visit done 30, no budget bands; all editable under Settings, Lead score. |
| Q50 | E-mail for notifications: which sender address, and how many messages a day may one workspace send? Brevo's free plan allows 300 a day for the whole installation. | none (e-mail is off until the Brevo account exists; the in-app notifications work without it) | Sender `no-reply@<platform domain>`; 100 a day per workspace, 300 a day through Brevo, 100 a day through the fallback mailbox; all three are settings. Steps in `docs/runbooks/email.md`. |
| Q51 | Who is told what: a due follow-up goes to the person who has to do it; an unanswered lead to its owner, or to everyone who may assign leads when it has no owner; an allowance at 80% to the workspace admins. Should a manager also be told when someone else's lead goes unanswered? | none | No: the owner only, managers see all waiting leads on My day. |
| Q52 | WhatsApp templates (Q24). Three built-in messages in English, Tamil and Arabic: first hello, site visit, follow-up. Are these the right ones, and is the wording right for Blacker? | none | As built; the sales manager can reword them, switch them off and add more under Settings, Message templates. The Tamil and Arabic need the same review as Q42. |
| Q53 | Web push needs a key pair created once by the owner and a contact address for the push services. Which address? | none (web push is off until the keys exist; the in-app notifications work without it) | The platform's admin address. Steps in `docs/runbooks/web-push.md`. |
