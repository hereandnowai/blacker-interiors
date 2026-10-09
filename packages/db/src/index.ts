export {
  createDb,
  assertUuid,
  type Db,
  type DbOptions,
  type ResolvedTenant,
  type TenantTx,
} from "./client.js";
export { migrate } from "./migrate.js";
export { syncSystemRoles } from "./sync-roles.js";
export { seed, SEED_TENANTS } from "./seed.js";
export { createMagicLinkStore, type MagicLinkRow } from "./magic-link-store.js";
export { findLeads, toPrefixQuery, type LeadFilter, type LeadRow } from "./leads.js";
