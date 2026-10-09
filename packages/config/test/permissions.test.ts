import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLE_PERMISSIONS,
  isPermission,
  LEAD_PROPERTY_TYPES,
  LEAD_SOURCES,
  LEAD_STATUSES,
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
    expect(["clients.read", "clients.read_all"].every((p) => has("accounts", p))).toBe(true);
    expect(["clients.write", "clients.delete"].some((p) => has("accounts", p))).toBe(false);
    for (const role of [
      "designer",
      "estimator",
      "project_manager",
      "site_supervisor",
      "procurement",
    ] as const)
      expect(
        DEFAULT_ROLE_PERMISSIONS[role].some((p) => p.startsWith("clients.")),
        role,
      ).toBe(false);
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
