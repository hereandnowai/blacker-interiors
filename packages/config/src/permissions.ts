/**
 * Permission catalogue and default role sets (PRD section 2). Pure data shared by db seeds, the API guard and the web app.
 * Permission strings are `<resource>.<action>`; tenants may define custom roles from this catalogue.
 */
export const PERMISSIONS = [
  "tenant.settings.read",
  "tenant.settings.update",
  "users.read",
  "users.invite",
  "users.update",
  "roles.read",
  "roles.manage",
  "audit.read",
  "consent.read",
  "consent.manage",
  "ai.use",
  "ai.settings.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_KEYS = [
  "owner_admin",
  "sales_manager",
  "sales_executive",
  "designer",
  "estimator",
  "project_manager",
  "site_supervisor",
  "procurement",
  "accounts",
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

const read: Permission[] = ["tenant.settings.read", "users.read", "roles.read"];

/** Phase 0 sets. Later phases extend these with module permissions (CRM, quotes, ...). */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  owner_admin: PERMISSIONS,
  sales_manager: [...read, "audit.read", "ai.use"],
  sales_executive: [...read, "ai.use"],
  designer: [...read, "ai.use"],
  estimator: [...read],
  project_manager: [...read, "audit.read"],
  site_supervisor: [...read],
  procurement: [...read],
  accounts: [...read, "audit.read"],
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
