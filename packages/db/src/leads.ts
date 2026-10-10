import type { LeadPropertyType, LeadSource, LeadStatus } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { exactTime, pageAfter, type PageAfter } from "./paging.js";
import { scoreSql, scoringSettings } from "./scoring.js";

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
  /** Where the lead is in the pipeline. `key` is set for the stages every tenant starts with, `name` once renamed. */
  stage: { id: string; key: string | null; name: string | null; kind: LeadStatus };
  lostReason: { id: string; key: string | null; name: string | null } | null;
  owner: { userId: string; name: string | null; email: string } | null;
  /** First-response timer: when the firm should have answered by (working time), and when it first did. */
  firstResponseDueAt: Date | null;
  firstResponseAt: Date | null;
  /** Rule-based score from 0 to 100, worked out from the workspace's weights when the lead is read. */
  score: number;
  /** The project this lead became, once it has been converted. */
  project: { id: string; name: string } | null;
  createdAt: Date;
  /** `createdAt` to the microsecond, as text: the page boundary for the next page (see paging.ts). */
  createdAtExact: string;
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
  stageId?: string;
  source?: LeadSource;
  /** A member's user id, or "unassigned". */
  owner?: string;
  /** Newest first (the default), or the highest score first. */
  sort?: "newest" | "score";
  /** Where the previous page ended. `score` is needed when sorting by score. */
  cursor?: PageAfter & { score?: number };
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
  stage_id: string;
  stage_key: string | null;
  stage_name: string | null;
  stage_kind: string;
  lost_reason_id: string | null;
  lost_reason_key: string | null;
  lost_reason_name: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  first_response_due_at: Date | null;
  first_response_at: Date | null;
  score: number;
  project_id: string | null;
  project_name: string | null;
  created_at: Date;
  created_at_exact: string;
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
  if (filter.stageId) {
    assertUuid(filter.stageId, "stage id");
    where.push(Prisma.sql`l.stage_id = ${filter.stageId}::uuid`);
  }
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
  const byScore = filter.sort === "score";
  let after = Prisma.sql`true`;
  if (filter.cursor) {
    const { at, id } = pageAfter(filter.cursor);
    after =
      byScore && filter.cursor.score !== undefined
        ? Prisma.sql`(l.score, l.created_at, l.id) < (${filter.cursor.score}::int, ${at}, ${id})`
        : Prisma.sql`(l.created_at, l.id) < (${at}, ${id})`;
  }
  const order = byScore
    ? Prisma.sql`l.score DESC, l.created_at DESC, l.id DESC`
    : Prisma.sql`l.created_at DESC, l.id DESC`;
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 201);
  const score = scoreSql(await scoringSettings(tx));
  const rows = await tx.$queryRaw<Raw[]>`
    WITH scored AS (
      SELECT l.id, l.tenant_id, l.name, l.phone, l.email, l.source, l.property_type, l.configuration, l.locality,
             l.city, l.budget_min_minor, l.budget_max_minor, l.budget_currency, l.notes, l.status, l.owner_user_id,
             l.stage_id, l.lost_reason_id, l.first_response_due_at, l.first_response_at, l.created_at, l.updated_at,
             ${score} AS score
        FROM app.leads l
       WHERE ${Prisma.join(where, " AND ")})
    SELECT l.id, l.name, l.phone, l.email, l.source, l.property_type, l.configuration, l.locality, l.city,
           l.budget_min_minor, l.budget_max_minor, l.budget_currency, l.notes, l.status, l.owner_user_id,
           u.display_name AS owner_name, u.email AS owner_email, l.created_at, l.updated_at,
           ${exactTime(Prisma.sql`l.created_at`)} AS created_at_exact,
           s.id AS stage_id, s.key AS stage_key, s.name AS stage_name, s.kind AS stage_kind,
           r.id AS lost_reason_id, r.key AS lost_reason_key, r.name AS lost_reason_name,
           l.first_response_due_at, l.first_response_at, l.score,
           pj.id AS project_id, pj.name AS project_name
      FROM scored l
      LEFT JOIN app.projects pj ON pj.tenant_id = l.tenant_id AND pj.source_lead_id = l.id
      JOIN app.pipeline_stages s ON s.tenant_id = l.tenant_id AND s.id = l.stage_id
      LEFT JOIN app.lost_reasons r ON r.tenant_id = l.tenant_id AND r.id = l.lost_reason_id
      LEFT JOIN platform.users u ON u.id = l.owner_user_id
     WHERE ${after}
     ORDER BY ${order}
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
    stage: { id: r.stage_id, key: r.stage_key, name: r.stage_name, kind: r.stage_kind as LeadStatus },
    lostReason: r.lost_reason_id
      ? { id: r.lost_reason_id, key: r.lost_reason_key, name: r.lost_reason_name }
      : null,
    owner:
      r.owner_user_id && r.owner_email
        ? { userId: r.owner_user_id, name: r.owner_name, email: r.owner_email }
        : null,
    firstResponseDueAt: r.first_response_due_at,
    firstResponseAt: r.first_response_at,
    score: r.score,
    project: r.project_id && r.project_name !== null ? { id: r.project_id, name: r.project_name } : null,
    createdAt: r.created_at,
    createdAtExact: r.created_at_exact,
    updatedAt: r.updated_at,
  }));
}
