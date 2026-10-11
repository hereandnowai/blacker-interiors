# ADR-0002: Authentication and authorisation: Keycloak

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** Staff need OIDC with MFA and per-tenant SSO (SAML/OIDC); clients need magic links; vendors need lightweight accounts; the super admin needs a separate trust boundary (PRD 2, 3).

**Decision.**
- Keycloak 26 (Apache-2.0), one realm `designos`, Keycloak **Organizations** enabled (approved Q6): one Organization per tenant, created by the onboarding wizard via the admin API. Tenant SSO = an identity provider linked to the Organization with email-domain matching. MFA: TOTP via Keycloak required-action, mandatory for Owner/Admin and Super Admin roles, optional elsewhere. Passkeys allowed.
- Hostname `designos-auth.<base domain>` (Q5 answered 2026-10-04), proxied by Cloudflare, origin via the tunnel, `KC_PROXY_HEADERS=xforwarded`, Postgres database `keycloak` in the same cluster (so it is replicated and backed up with everything else).
- `apps/web` uses the BFF pattern: Authorization Code + PKCE handled server-side in Next.js route handlers with `openid-client` (MIT; chosen at S0 over Auth.js because next-auth v5 is still beta and v4 is maintenance-only), session in an HttpOnly, SameSite=Lax cookie scoped to the platform domain; the access token never reaches the browser. `apps/api` validates Keycloak JWTs against the realm JWKS, caching keys; it never redirects.
- Authorisation is in the application, not in Keycloak: `app.roles` (per tenant, custom roles allowed), `app.role_permissions` (permission set strings like `quote.approve`), `app.memberships` (user x tenant x role). The JWT contributes identity (`sub`, email, organisation ids) only. Record-level rules (own leads, own projects) are implemented as predicate helpers in `packages/auth` and applied in services. Super Admin is a platform role stored in `platform.platform_users`, never a tenant role; Support Agent access is a time-boxed grant row with an expiry, every read audited.
- Clients and public visitors do not get Keycloak accounts. `packages/auth` issues magic links: a random 32-byte token, SHA-256 hash stored with expiry (15 min), single use, bound to the tenant and the hostname it was requested from; exchange creates a portal session cookie scoped to that hostname. Vendors use the same mechanism in v1.
- Service-to-service: API keys (M18) are hashed per tenant with scopes; the worker calls the API only with internal mTLS-free but network-isolated credentials inside the compose network.

**Consequences.** One Keycloak to back up and upgrade; tenant admins manage SSO without platform intervention; magic links keep the portal dependency-light and work on custom hostnames. Keycloak needs about 1 GB RAM on Node A.

**Alternatives.** Realm per tenant (operationally heavy, SSO per realm anyway); Authentik/Zitadel (fine, but PRD chose Keycloak and its Organizations feature fits); Keycloak for clients too (email-only users bloat the realm and complicate custom-hostname cookies); NextAuth with its own DB users (no SAML, no MFA policy).

**Verification.** Phase 0 exit: Blacker user signs in (en and ar), MFA enforced for Admin, a user of tenant A cannot be granted a role in tenant B via API, magic link single-use and host-bound tests.

**Addendum, 2026-10-11 (Phase 3 S9, the client portal).** Built as decided, with three points made exact:

- A link that the client asked for by e-mail is good for 15 minutes, as above. A link that staff make and send
  themselves (WhatsApp, usually) is good for 72 hours, because the client opens it when they next look at
  their phone; it is still good once, bound to the workspace and the hostname, and kept only as a hash
  (`PORTAL_LINK_HOURS_INVITED` in `packages/config/src/portal.ts`; question P3-Q23).
- The link's secret travels after the "#" of the address, which a browser sends to no server and puts into no
  "Referer", so it is in no access log. The page takes it out of the address bar and trades it for a session
  only when the client presses "Sign in": a chat program or a scanner that merely opens the link does not
  spend it.
- The session is a row in `app.portal_sessions` (30 days, the hash of its secret only, bound to the client and
  the hostname), not an entry in Valkey: it must survive a restart, staff must be able to end it, and row-level
  security covers it like every other table. The secret is in an HttpOnly cookie scoped to `/portal/<slug>`.
  A link is spent in a transaction of its own, so a refusal later in the request never hands it back.

