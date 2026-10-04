# ADR-0001: Tenancy: Postgres RLS and hostname resolution

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** One database, shared schema, `tenant_id` on every business table (PRD 4.1). Tenants are addressed by custom hostname or by `/t/<slug>` on the platform domain. Isolation must be provable per table.

**Decision.**
- Schemas: `platform` (tenants, custom_hostnames, platform_users, quota_counters, feature_flags) and `app` (all tenant business tables). Reference data without tenant scope (countries, currencies, tax rule tables, units) lives in `ref` and has no RLS.
- Every `app.*` table has `tenant_id uuid not null references platform.tenants`, `created_at`, `updated_at`, `created_by`, and `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`. One policy per table: `USING (tenant_id = current_setting('app.tenant_id', true)::uuid) WITH CHECK (same)`. A missing setting yields NULL, so a request without tenant context sees nothing.
- Three DB roles: `designos_owner` (migrations only, never used at runtime), `designos_app` (runtime, no BYPASSRLS, not table owner), `designos_platform` (super-admin and cross-tenant jobs, BYPASSRLS, every use audited with reason).
- Tenant context is set per transaction, not per connection: the tenant-scoped Prisma client (exported from `packages/db` as the only client) wraps every operation in `$transaction` whose first statement is `SELECT set_config('app.tenant_id', $1, true)`. The third argument `true` makes it transaction-local, which keeps it safe under PgBouncer transaction pooling. The bare `PrismaClient` is not exported; an ESLint rule forbids importing `@prisma/client` outside `packages/db`.
- Tenant identity flows through `AsyncLocalStorage` in the API (set by the tenant middleware) and is carried explicitly in every BullMQ job payload; the worker re-establishes the context before touching the DB.
- Resolution order in `apps/web` middleware and the API `TenantMiddleware`: (1) `Host` equals `PLATFORM_BASE_DOMAIN` or `STAGING_BASE_DOMAIN`: tenant from `/t/<slug>` if present, else platform scope (login, super admin); (2) otherwise look up `platform.custom_hostnames` where `hostname = Host AND status = 'active'` (cached in Valkey for 60 s, invalidated on status change); (3) no match: HTTP 404 with no tenant leak. The fallback origin `CUSTOMER_FALLBACK_HOST` itself never resolves to a tenant. Hostnames are compared lower-cased, port stripped, and only from the `Host` header (not `X-Forwarded-Host`) because cloudflared preserves Host.
- Staff authentication happens only on the platform domain; custom hostnames serve the client portal, public deck links and the widget, so no cross-site staff session is ever needed.

**Consequences.** Cross-tenant joins are impossible by construction; platform reports use `designos_platform` in dedicated worker jobs. Every migration adding a table must add the policy, enforced by a CI test that introspects `pg_tables` for `app.*` without RLS. Each table gets a generated isolation test: insert as tenant A, read/update/delete as tenant B, expect zero rows and no error.

**Alternatives.** Schema-per-tenant (migration fan-out, Prisma unfriendly); database-per-tenant (kills the two-node free topology); application-level filtering only (not provable). Resolving tenant via `X-Forwarded-Host` or a query parameter (spoofable).

**Verification.** PRD 12.3 tests; CI grep for hostnames; isolation test per table; a test that a request without tenant context returns no rows.
