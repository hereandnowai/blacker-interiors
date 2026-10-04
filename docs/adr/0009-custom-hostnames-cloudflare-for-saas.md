# ADR-0009: Tenant custom hostnames: Cloudflare for SaaS

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** Tenants serve their client portal, public decks and widget on their own subdomain (e.g. `design.blackerinteriors.com`). Cloudflare for SaaS gives 100 custom hostnames free with certificates; hostnames must be one level deep; nothing hardcoded; unverified hostnames must 404 (PRD 5, 12.3).

**Decision.**
- Enable Cloudflare for SaaS on the `ruthranraghavan.com` zone (requires a payment method on file, Q3). Fallback origin = `CUSTOMER_FALLBACK_HOST` (`customers.<base>`), a proxied CNAME to the tunnel, created by OpenTofu.
- Onboarding flow (M18 wizard, implemented in `packages/integrations/cloudflare` with a mock): tenant enters `hostname`; the API validates it is a subdomain (not an apex, exactly one label deeper than a registrable domain, ASCII/punycode, not on the platform base domain), stores `CustomHostname { tenantId, hostname, status: 'pending', cfId, ownershipVerification, sslValidationRecords, createdBy }`, then calls `POST /zones/{zone}/custom_hostnames` with `ssl: { method: 'txt', type: 'dv', settings: { min_tls_version: '1.2' } }`. The UI shows two records: CNAME `design → customers.<base>` and the TXT ownership record returned by Cloudflare (plus the TXT DV record if the CNAME is not yet in place). Rationale for TXT DV: it lets the tenant pre-validate before cutting traffic over; HTTP DV also works once the CNAME exists and is used automatically if present.
- A worker job `hostname-poll` polls `GET /custom_hostnames/{id}` every 60 s for the first hour, then every 10 min for up to 7 days, updating `status` (`pending`, `pending_validation`, `active`, `moved`, `blocked`, `deleted`) and `sslStatus`. Only `status = 'active' AND sslStatus = 'active'` resolves a tenant (ADR-0001). Cloudflare's hostname-moved and certificate-expiry webhooks are not on the free plan, so polling continues weekly for active hostnames.
- Platform cap: a `QuotaCounter` `cf_custom_hostnames` with cap 100 (configurable); at 80% the super admin is alerted; at the cap the wizard disables the feature and tenants keep the path URL. Deleting a tenant or hostname calls `DELETE` and purges the cache.
- Apex domains are not supported in v1 (CNAME at apex needs flattening on the tenant's DNS provider); the wizard explains and suggests `design.` or `portal.`.
- Application behaviour on custom hostnames: Next.js middleware trusts `Host` (cloudflared preserves it), looks up the tenant, sets a `x-tenant-id` internal header; cookies are host-only (no `Domain` attribute); CORS for the widget is allow-listed to active hostnames of the same tenant; HSTS 6 months; `Content-Security-Policy` built per hostname; the staff app refuses to render on custom hostnames and redirects to the platform domain.
- Email on tenant domains (PRD 5) is a separate later flow (SPF/DKIM via the email adapter), not part of this ADR.
- Staging uses path-based tenants only; custom hostnames exist in production only.

**Consequences.** Tenants get white-label URLs in minutes without platform DNS changes; the free quota is enforced before cost appears; the fallback origin never leaks tenant data.

**Alternatives.** Per-tenant DNS records in the platform zone (second-level hostnames, outside Universal SSL); Caddy/Traefik on-demand TLS at the origin (would require open inbound ports, contradicting the tunnel-only rule); Cloudflare Workers routing (adds a Workers dependency with its own free-tier limits).

**Verification.** PRD 12.3 tests with the Cloudflare mock; an integration test against a real test hostname in Phase 3 (`design.blackerinteriors.com` or a test subdomain you control); CI grep for hostnames.
