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
  /** Change the message templates staff send from (WhatsApp click-to-chat). */
  "templates.manage",
  // Clients (Phase 1). Like leads: `clients.read` covers the clients a user looks after, `clients.read_all` all of them.
  "clients.read",
  "clients.read_all",
  "clients.write",
  "clients.delete",
  // Projects (Phase 1). `projects.read` covers the projects a user is on; `projects.read_all` every project.
  "projects.read",
  "projects.read_all",
  "projects.write",
  "projects.delete",
  // Catalogue and rate card (Phase 2). `catalog.read` shows items and selling prices; `catalog.manage` changes them
  // and is the only way to see what an item costs the firm.
  "catalog.read",
  "catalog.manage",
  // Quotes (Phase 2). A quote is reached through its project, so these apply to the projects a user can see.
  // `quotes.approve` lets a person approve a quote and give a discount above the ordinary limit.
  "quotes.read",
  "quotes.write",
  "quotes.approve",
  "quotes.delete",
  /** Keep the workspace's quote templates: save a quote's shape as one, rename and remove them. */
  "quotes.templates.manage",
  // Contracts (Phase 4). Like quotes, a contract is reached through its project. `contracts.write` prepares one from
  // an accepted quote; `contracts.approve` sends it for signature, records the signature, or cancels it (P4-Q8).
  "contracts.read",
  "contracts.write",
  "contracts.approve",
  /** Keep the workspace's contract templates and its library of clauses. */
  "contracts.templates.manage",
  // Billing (Phase 4). An invoice is reached through its project. `invoices.write` raises, issues and cancels
  // invoices and, later, records payments (P4-Q8: accounts, the owner and the sales manager).
  "invoices.read",
  "invoices.write",
  // Vendors (Phase 5). `vendors.read` shows who the firm buys from and what they charge, which is what things
  // cost the firm; `vendors.manage` keeps the vendors and their prices (P5-Q11: procurement and the owner).
  "vendors.read",
  "vendors.manage",
  // Stock (Phase 5). `stock.read` shows what is where; `stock.manage` moves it: counts, issues to work, transfers
  // between places, corrections (P5-Q11: procurement, the project manager and the owner).
  "stock.read",
  "stock.manage",
  // Purchase orders (Phase 5). `purchases.write` prepares an order and sends it out when it is within the
  // workspace's limit; `purchases.approve` approves an order above it, and cancels one that went out (P5-Q3).
  "purchases.read",
  "purchases.write",
  "purchases.approve",
  // Production (Phase 5). `production.read` shows the jobs on the factory floor and where each stands;
  // `production.manage` writes them, moves them from stage to stage and keeps their cut lists.
  "production.read",
  "production.manage",
  // The project schedule (Phase 5). `schedule.read` shows a project's plan; `schedule.manage` writes it, agrees
  // its baseline and keeps the templates; `schedule.progress` records the days tasks really started and finished.
  "schedule.read",
  "schedule.manage",
  "schedule.progress",
  // Work on site (Phase 5, P5-Q11). `site.read` shows a project's daily logs, photos, attendance, snags and
  // issues; `site.write` writes them (the site supervisor and the project manager).
  "site.read",
  "site.write",
  // `site.manage` inspects: it closes a snag or an issue that was dealt with, or opens it again.
  "site.manage",
  // Floor plans (Phase 3, P3-Q16). `plans.read` shows a project's floor plans to everyone who sees the project;
  // `plans.write` adds and changes them (whoever takes the plan in or designs from it); `plans.verify` says
  // that a person has checked a plan, which is what lets it feed an estimate or a deck.
  "plans.read",
  "plans.write",
  "plans.verify",
  // Designs (Phase 3, P3-Q17). `designs.read` shows a project's designs to everyone who sees the project;
  // `designs.write` makes and changes them (the designer); `designs.review` approves one or sends it back
  // before the client sees it, and opens an approved one again. The designer's role does not approve.
  "designs.read",
  "designs.write",
  "designs.review",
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
    "templates.manage",
    "clients.read",
    "clients.read_all",
    "clients.write",
    "clients.delete",
    "projects.read",
    "projects.read_all",
    "projects.write",
    "catalog.read",
    "quotes.read",
    "quotes.write",
    "quotes.approve",
    "quotes.delete",
    "quotes.templates.manage",
    "contracts.read",
    "contracts.write",
    "contracts.approve",
    "contracts.templates.manage",
    "invoices.read",
    "invoices.write",
    "schedule.read",
    "site.read",
    "plans.read",
    "plans.write",
    "designs.read",
    "designs.review",
  ],
  // A sales executive turns their own won lead into a project, and stays on it.
  sales_executive: [
    ...read,
    "ai.use",
    "leads.read",
    "leads.write",
    "clients.read",
    "clients.write",
    "projects.read",
    "projects.write",
    "catalog.read",
    "quotes.read",
    "quotes.write",
    "contracts.read",
    "contracts.write",
    "invoices.read",
    "schedule.read",
    "site.read",
    "plans.read",
    "plans.write",
    "designs.read",
  ],
  // The roles below reach a project when they are put on its team (P1-Q6).
  designer: [
    ...read,
    "ai.use",
    "projects.read",
    "catalog.read",
    "quotes.read",
    "contracts.read",
    "schedule.read",
    "site.read",
    "plans.read",
    "plans.write",
    "plans.verify",
    "designs.read",
    "designs.write",
  ],
  // The estimator keeps the catalogue and its prices, and writes quotes for the projects they are on.
  estimator: [
    ...read,
    "projects.read",
    "catalog.read",
    "catalog.manage",
    "quotes.read",
    "quotes.write",
    "quotes.templates.manage",
    "contracts.read",
    "contracts.write",
    "vendors.read",
    "stock.read",
    "schedule.read",
    "site.read",
    "plans.read",
    "plans.write",
    "plans.verify",
    "designs.read",
  ],
  // A project manager runs every project and needs to know who the client is, but does not edit client records.
  project_manager: [
    ...read,
    "audit.read",
    "clients.read",
    "clients.read_all",
    "projects.read",
    "projects.read_all",
    "projects.write",
    "projects.delete",
    "catalog.read",
    "quotes.read",
    "contracts.read",
    "vendors.read",
    "stock.read",
    "stock.manage",
    "purchases.read",
    "purchases.approve",
    "production.read",
    "production.manage",
    "schedule.read",
    "schedule.manage",
    "schedule.progress",
    "site.read",
    "site.write",
    "site.manage",
    "plans.read",
    "plans.write",
    "plans.verify",
    "designs.read",
    "designs.write",
    "designs.review",
  ],
  // The site supervisor sees what is in stock, to know what can be sent to the site, but not the catalogue's
  // prices; and where the factory stands with what the site is waiting for.
  site_supervisor: [
    ...read,
    "projects.read",
    "stock.read",
    "production.read",
    "schedule.read",
    "schedule.progress",
    "site.read",
    "site.write",
    "plans.read",
    "designs.read",
  ],
  // Procurement keeps the vendors and what they charge, keeps the stock, and buys for the projects they are on.
  procurement: [
    ...read,
    "projects.read",
    "catalog.read",
    "vendors.read",
    "vendors.manage",
    "stock.read",
    "stock.manage",
    "purchases.read",
    "purchases.write",
    "production.read",
    "schedule.read",
    "site.read",
    "plans.read",
    "designs.read",
  ],
  // Accounts bill every client, so they see all of them; they do not edit them.
  accounts: [
    ...read,
    "audit.read",
    "clients.read",
    "clients.read_all",
    "projects.read",
    "projects.read_all",
    "catalog.read",
    "quotes.read",
    "contracts.read",
    "invoices.read",
    "invoices.write",
    "vendors.read",
    "stock.read",
    "purchases.read",
    "production.read",
    "schedule.read",
    "site.read",
    "plans.read",
    "designs.read",
  ],
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
