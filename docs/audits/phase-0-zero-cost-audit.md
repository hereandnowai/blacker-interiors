# Phase 0 zero-cost audit

Method: the audit prompt in `PROMPTS.md`, applied to the repository on 2026-10-04. Sources: `docs/dependencies.md`, the OpenTofu modules,
the compose files, the rule guards, and GitHub's own usage numbers.

## 1. Dependencies and services added in Phase 0

Every item is free for commercial use. Full versions and licences are in `docs/dependencies.md`; this table groups them and states the cost.

| Group | Items | Licence family | Cost |
| --- | --- | --- | --- |
| Application | Node.js, pnpm, TypeScript, Next.js, React, NestJS, Prisma, Zod, Tailwind, next-intl, BullMQ, openid-client, jose, prom-client | MIT, Apache-2.0, ISC | 0 |
| Data | PostgreSQL, Valkey, SeaweedFS | PostgreSQL, BSD-3, Apache-2.0 | 0 |
| Identity | Keycloak | Apache-2.0 | 0 |
| Backups | pgBackRest, WireGuard, sops, age | MIT, GPL-2.0 (OS component), MPL-2.0, BSD-3 | 0 |
| Edge and infrastructure code | cloudflared, OpenTofu with the Cloudflare, Oracle and random providers, zot, docker-socket-proxy | Apache-2.0, MPL-2.0 | 0 |
| Observability | Prometheus, Alertmanager, Loki, Alloy, OpenTelemetry Collector, node and postgres exporters, GlitchTip, ntfy, Uptime Kuma | Apache-2.0, MIT, AGPL-3.0 (Grafana and Loki, run unmodified in their own containers) | 0 |
| Quality | Vitest, Playwright, axe-core, ESLint, Prettier, lefthook, gitleaks, commitlint, promtool, actionlint | MIT, Apache-2.0 | 0 |
| Hosted services | Cloudflare (DNS, Tunnel, WAF, Universal SSL), R2, Cloudflare for SaaS, Oracle Always Free, GitHub Free, Brevo free tier | provider terms | 0 within the limits below |

Nothing paid, nothing with a non-commercial licence, no AI provider or model was added in Phase 0.
The AI rules (Groq and AI Studio free tiers only, one approved model, LangChain only, no LangSmith) are enforced by guards that fail on a negative fixture.

## 2. Free-tier limits and current use

| Resource | Limit | Use now | Guard |
| --- | --- | --- | --- |
| GitHub Actions minutes (hosted) | 2,000 per month | about 310 minutes in the first four days of October, mostly while the pipelines were being built | weekly report issue at 80 percent; superseded runs cancel themselves; heavy proofs run once per push |
| R2 storage | 10 GB | 0 (bucket not created yet) | metric and alert at 80 percent; 40-day lifecycle backstop; pgBackRest owns retention |
| Cloudflare for SaaS custom hostnames | 100 free | 0 | quota counter planned for Phase 3 |
| Brevo email | 300 per day | 0 | adapter with Gmail SMTP fallback (Phase 1) |
| Oracle Always Free | 4 OCPU, 24 GB, 200 GB block storage | not created yet | OpenTofu variables refuse larger sizes |
| Cloudflare WAF rate-limit rules | 1 rule, 10 second window on the Free plan | 1 | validated in the OpenTofu tests |

## 3. Hardcoded hostnames and direct AI calls

Run on this commit:

```
bash tooling/run-guards.sh
== check-hostnames       hostname check ok
== scan-ai-imports       ai-import scan ok
== scan-model-ids        model-id scan ok
== check-langsmith       langsmith check ok
== check-allowlist       allow-list check ok
== check-cross-arch-sql  cross-architecture sql check ok
```

Hostnames in infrastructure code are all derived from `base_domain` and host labels; only documentation and example files carry the real domain names.

## 4. Fixed before closing

- Staging could have been left running: it is off by default and `deploy.yml` stops it in an `always()` step.
- R2 could have grown past the free tier through a lifecycle rule that deleted a needed backup: replaced by guardrail rules plus a usage alert.
- GitHub Free private repositories cannot require deployment approvals: production deploys need a typed confirmation instead.

## 5. Decisions and risks that need you

1. **Payment method on file.** Cloudflare R2 and Cloudflare for SaaS need a card even at zero usage. Without one there are no custom hostnames and no offsite backup copy. Already accepted in principle (Q3); this is the moment it becomes real.
2. **Oracle may reclaim an idle Always Free instance.** Oracle treats an A1 instance as idle when CPU, network and memory are all under 20 percent over seven days. A standby can look idle. Mitigation built in: the standby runs with a 4 GB buffer cache, the restore test and Uptime Kuma add load, and failover would still work from a rebuilt instance in about an hour using the backups. If the instance is reclaimed, the runbook falls back to a second local machine. Watch the first two weeks.
3. **x86 primary, ARM standby.** PostgreSQL does not officially support physical replication or restore across CPU architectures. A guard blocks the index types known to break, and the failover drill on the real pair is the test. If it fails, the options are logical replication or a second x86 node (Oracle's x86 free instances are too small). This is the largest open technical risk in Phase 0.
4. **Upload bandwidth (Q1)** is unknown. Large design files through a home connection and Cloudflare's 100 MB request limit may need tuning in Phase 3.
5. **Actions minutes** will grow with each phase. If the report passes 80 percent, move the browser suite to the Node A runner (it is already written to run there).
