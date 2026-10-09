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
  // CRM (Phase 1). `leads.read` covers the leads a user owns; `leads.read_all` every lead in the workspace (P1-Q6).
  "leads.read",
  "leads.read_all",
  "leads.write",
  "leads.assign",
  "leads.delete",
  /** Rename, add, reorder and remove pipeline stages and lost reasons. */
  "pipeline.manage",
  // Clients (Phase 1). Like leads: `clients.read` covers the clients a user looks after, `clients.read_all` all of them.
  "clients.read",
  "clients.read_all",
  "clients.write",
  "clients.delete",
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

/**
 * Default sets for the system roles. Later phases extend these with module permissions (quotes, projects, ...).
 * `syncSystemRoles` in @designos/db adds any permission listed here that a system role does not have yet, on every deploy.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  owner_admin: PERMISSIONS,
  sales_manager: [
    ...read,
    "audit.read",
    "ai.use",
    "leads.read",
    "leads.read_all",
    "leads.write",
    "leads.assign",
    "leads.delete",
    "pipeline.manage",
    "clients.read",
    "clients.read_all",
    "clients.write",
    "clients.delete",
  ],
  sales_executive: [...read, "ai.use", "leads.read", "leads.write", "clients.read", "clients.write"],
  designer: [...read, "ai.use"],
  estimator: [...read],
  project_manager: [...read, "audit.read"],
  site_supervisor: [...read],
  procurement: [...read],
  // Accounts bill every client, so they see all of them; they do not edit them.
  accounts: [...read, "audit.read", "clients.read", "clients.read_all"],
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
