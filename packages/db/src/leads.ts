import type { LeadPropertyType, LeadSource, LeadStatus } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Read side of leads (Phase 1 S2). The search column is a tsvector, which Prisma's query builder cannot filter on, so
 * list and lookup are raw SQL here; writes use the generated model. Row-level security scopes every query to the tenant.
 */
export interface LeadRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: LeadSource;
  propertyType: LeadPropertyType | null;
  configuration: string | null;
  locality: string | null;
  city: string | null;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  budgetCurrency: string | null;
  notes: string | null;
  status: LeadStatus;
  owner: { userId: string; name: string | null; email: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LeadFilter {
  /** Only this lead. */
  id?: string;
  /** Record-level rule: when set, only leads owned by this user are visible (P1-Q6). */
  visibleToOwner?: string;
  /** Free text: every word must match the start of a word in name, phone, e-mail, configuration, locality or city. */
  q?: string;
  status?: LeadStatus;
  source?: LeadSource;
  /** A member's user id, or "unassigned". */
  owner?: string;
  cursor?: { at: Date; id: string };
  limit?: number;
}

interface Raw {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: string;
  property_type: string | null;
  configuration: string | null;
  locality: string | null;
  city: string | null;
  budget_min_minor: bigint | null;
  budget_max_minor: bigint | null;
  budget_currency: string | null;
  notes: string | null;
  status: string;
  owner_user_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Turns user text into a prefix tsquery: `anna nag` becomes `'anna':* & 'nag':*`. Only letters, digits and a few
 * joining characters survive, each word is quoted, so nothing the user types is interpreted as tsquery syntax.
 */
export function toPrefixQuery(text: string): string | null {
  const words = text.match(/[\p{L}\p{M}\p{N}@._+-]+/gu) ?? [];
  const terms = words
    .map((w) => w.replace(/^[._+-]+|[._+-]+$/g, ""))
    .filter((w) => w.length > 0)
    .slice(0, 8)
    .map((w) => `'${w.replaceAll("'", "''")}':*`);
  return terms.length > 0 ? terms.join(" & ") : null;
}

export async function findLeads(tx: TenantTx, filter: LeadFilter): Promise<LeadRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "lead id");
    where.push(Prisma.sql`l.id = ${filter.id}::uuid`);
  }
  if (filter.visibleToOwner) {
    assertUuid(filter.visibleToOwner, "user id");
    where.push(Prisma.sql`l.owner_user_id = ${filter.visibleToOwner}::uuid`);
  }
  if (filter.status) where.push(Prisma.sql`l.status = ${filter.status}`);
  if (filter.source) where.push(Prisma.sql`l.source = ${filter.source}`);
  if (filter.owner === "unassigned") where.push(Prisma.sql`l.owner_user_id IS NULL`);
  else if (filter.owner) {
    assertUuid(filter.owner, "owner id");
    where.push(Prisma.sql`l.owner_user_id = ${filter.owner}::uuid`);
  }
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    // People search phone numbers by any run of digits, which a word-prefix search cannot find.
    const digits = /^[\d\s+()-]+$/.test(text) ? text.replace(/\D/g, "") : "";
    const byText = prefix ? Prisma.sql`l.search @@ to_tsquery('simple', ${prefix})` : Prisma.sql`false`;
    const byDigits = digits.length >= 4 ? Prisma.sql`l.phone LIKE ${`%${digits}%`}` : Prisma.sql`false`;
    where.push(Prisma.sql`(${byText} OR ${byDigits})`);
  }
  if (filter.cursor) {
    assertUuid(filter.cursor.id, "cursor id");
    where.push(Prisma.sql`(l.created_at, l.id) < (${filter.cursor.at}, ${filter.cursor.id}::uuid)`);
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 201);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT l.id, l.name, l.phone, l.email, l.source, l.property_type, l.configuration, l.locality, l.city,
           l.budget_min_minor, l.budget_max_minor, l.budget_currency, l.notes, l.status, l.owner_user_id,
           u.display_name AS owner_name, u.email AS owner_email, l.created_at, l.updated_at
      FROM app.leads l LEFT JOIN platform.users u ON u.id = l.owner_user_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    email: r.email,
    source: r.source as LeadSource,
    propertyType: r.property_type as LeadPropertyType | null,
    configuration: r.configuration,
    locality: r.locality,
    city: r.city,
    budgetMinMinor: r.budget_min_minor === null ? null : Number(r.budget_min_minor),
    budgetMaxMinor: r.budget_max_minor === null ? null : Number(r.budget_max_minor),
    budgetCurrency: r.budget_currency?.trim() ?? null,
    notes: r.notes,
    status: r.status as LeadStatus,
    owner:
      r.owner_user_id && r.owner_email
        ? { userId: r.owner_user_id, name: r.owner_name, email: r.owner_email }
        : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}
