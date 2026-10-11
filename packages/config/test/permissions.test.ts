import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLE_PERMISSIONS,
  isPermission,
  LEAD_PROPERTY_TYPES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  NOTIFICATION_FALLBACK_PERMISSION,
  NOTIFICATION_KINDS,
  PERMISSIONS,
  ROLE_KEYS,
} from "../src/index.js";

describe("permission catalogue", () => {
  it("has no duplicates and uses resource.action names", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const p of PERMISSIONS) expect(p).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
    expect(isPermission("leads.read")).toBe(true);
    expect(isPermission("leads.everything")).toBe(false);
  });

  it("gives every system role a set drawn only from the catalogue", () => {
    expect(Object.keys(DEFAULT_ROLE_PERMISSIONS).sort()).toEqual([...ROLE_KEYS].sort());
    for (const role of ROLE_KEYS) {
      const set = DEFAULT_ROLE_PERMISSIONS[role];
      expect(new Set(set).size, role).toBe(set.length);
      expect(
        set.filter((p) => !isPermission(p)),
        role,
      ).toEqual([]);
    }
    expect([...DEFAULT_ROLE_PERMISSIONS.owner_admin].sort()).toEqual([...PERMISSIONS].sort());
  });

  it("lets sales work clients (their own, or all for a manager) and accounts read them all", () => {
    const has = (role: (typeof ROLE_KEYS)[number], p: string): boolean =>
      (DEFAULT_ROLE_PERMISSIONS[role] as readonly string[]).includes(p);
    expect(["clients.read", "clients.write"].every((p) => has("sales_executive", p))).toBe(true);
    expect(["clients.read_all", "clients.delete"].some((p) => has("sales_executive", p))).toBe(false);
    expect(
      ["clients.read", "clients.read_all", "clients.write", "clients.delete"].every((p) =>
        has("sales_manager", p),
      ),
    ).toBe(true);
    // Accounts bill every client and a project manager works with them: both read all, neither edits.
    for (const role of ["accounts", "project_manager"] as const) {
      expect(["clients.read", "clients.read_all"].every((p) => has(role, p))).toBe(true);
      expect(["clients.write", "clients.delete"].some((p) => has(role, p))).toBe(false);
    }
    for (const role of ["designer", "estimator", "site_supervisor", "procurement"] as const)
      expect(
        DEFAULT_ROLE_PERMISSIONS[role].some((p) => p.startsWith("clients.")),
        role,
      ).toBe(false);
  });

  it("lets every role reach the projects it is on, and managers all of them", () => {
    const has = (role: (typeof ROLE_KEYS)[number], p: string): boolean =>
      (DEFAULT_ROLE_PERMISSIONS[role] as readonly string[]).includes(p);
    for (const role of ROLE_KEYS) expect(has(role, "projects.read"), role).toBe(true);
    for (const role of ["owner_admin", "sales_manager", "project_manager", "accounts"] as const)
      expect(has(role, "projects.read_all"), role).toBe(true);
    for (const role of [
      "sales_executive",
      "designer",
      "estimator",
      "site_supervisor",
      "procurement",
    ] as const)
      expect(has(role, "projects.read_all"), role).toBe(false);
    // Converting a lead creates a project, so sales can write; the design and site roles cannot.
    expect(
      ["sales_executive", "sales_manager", "project_manager"].every((r) => has(r as never, "projects.write")),
    ).toBe(true);
    expect(
      ["designer", "estimator", "site_supervisor", "procurement", "accounts"].some((r) =>
        has(r as never, "projects.write"),
      ),
    ).toBe(false);
    expect(ROLE_KEYS.filter((r) => has(r, "projects.delete"))).toEqual(["owner_admin", "project_manager"]);
  });

  it("shows floor plans to everyone who sees projects; fewer change them, and fewer still verify them (P3-Q16)", () => {
    for (const role of ROLE_KEYS) {
      const has = (permission: string): boolean =>
        (DEFAULT_ROLE_PERMISSIONS[role] as readonly string[]).includes(permission);
      expect(has("plans.read"), role).toBe(has("projects.read"));
    }
    const holders = (permission: string): string[] =>
      ROLE_KEYS.filter((role) => (DEFAULT_ROLE_PERMISSIONS[role] as readonly string[]).includes(permission));
    expect(holders("plans.write")).toEqual([
      "owner_admin",
      "sales_manager",
      "sales_executive",
      "designer",
      "estimator",
      "project_manager",
    ]);
    expect(holders("plans.verify")).toEqual(["owner_admin", "designer", "estimator", "project_manager"]);
  });

  it("shows designs to everyone who sees projects; the designer makes them, and someone else approves (P3-Q17)", () => {
    const holders = (permission: string): string[] =>
      ROLE_KEYS.filter((role) => (DEFAULT_ROLE_PERMISSIONS[role] as readonly string[]).includes(permission));
    expect(holders("designs.read")).toEqual(holders("projects.read"));
    expect(holders("designs.write")).toEqual(["owner_admin", "designer", "project_manager"]);
    expect(holders("designs.review")).toEqual(["owner_admin", "sales_manager", "project_manager"]);
  });

  it("applies the record-level rule for leads (P1-Q6)", () => {
    const has = (role: (typeof ROLE_KEYS)[number], p: string): boolean =>
      (DEFAULT_ROLE_PERMISSIONS[role] as readonly string[]).includes(p);
    // A sales executive works their own leads; a sales manager sees, assigns and deletes all of them.
    expect(["leads.read", "leads.write"].every((p) => has("sales_executive", p))).toBe(true);
    expect(["leads.read_all", "leads.assign", "leads.delete"].some((p) => has("sales_executive", p))).toBe(
      false,
    );
    expect(
      ["leads.read", "leads.read_all", "leads.write", "leads.assign", "leads.delete"].every((p) =>
        has("sales_manager", p),
      ),
    ).toBe(true);
    // Other roles reach leads only through projects they are on (later slices), not through the lead list.
    for (const role of [
      "designer",
      "estimator",
      "project_manager",
      "site_supervisor",
      "procurement",
      "accounts",
    ] as const)
      expect(
        DEFAULT_ROLE_PERMISSIONS[role].some((p) => p.startsWith("leads.")),
        role,
      ).toBe(false);
  });
});

describe("CRM vocabulary", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../../db/migrations/0008_leads.sql", import.meta.url)),
    "utf8",
  );
  const listAfter = (column: string): string[] => {
    const match = new RegExp(`${column} IN\\s*\\(([^)]*)\\)`).exec(sql);
    return (match?.[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
  };

  it("matches the CHECK constraints of the leads table exactly", () => {
    expect(listAfter("source")).toEqual([...LEAD_SOURCES]);
    expect(listAfter("property_type")).toEqual([...LEAD_PROPERTY_TYPES]);
    expect(listAfter("status")).toEqual([...LEAD_STATUSES]);
  });
});

describe("notification vocabulary", () => {
  it("matches the CHECK constraints of the notification tables and names real permissions", () => {
    // The newest migration that touches the kinds states them for both tables (notifications and preferences).
    const sql = readFileSync(
      fileURLToPath(new URL("../../db/migrations/0072_design_answered_notifications.sql", import.meta.url)),
      "utf8",
    );
    const lists = [...sql.matchAll(/CHECK \(kind IN \(([^)]*)\)/g)].map((m) =>
      (m[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, "")),
    );
    expect(lists).toHaveLength(2);
    for (const kinds of lists) expect(kinds).toEqual([...NOTIFICATION_KINDS]);
    for (const p of Object.values(NOTIFICATION_FALLBACK_PERMISSION)) expect(isPermission(p), p).toBe(true);
  });
});
