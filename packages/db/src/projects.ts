import type {
  ClientKind,
  LeadPropertyType,
  ProjectMemberRole,
  ProjectStatus,
  StyleKey,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { exactTime, pageAfter, type PageAfter } from "./paging.js";
import { toPrefixQuery } from "./leads.js";

/**
 * Read side of projects and their teams (Phase 1 S8). Areas are stored in square millimetres and leave here as decimal
 * text in the tenant's own area unit (sq.ft or sq.m), converted by the database with exact arithmetic; they never pass
 * through a float. Row-level security scopes every query to the tenant; `memberUserId` applies the record-level rule
 * for people who only see the projects they are on.
 */
export interface ProjectRow {
  id: string;
  name: string;
  status: ProjectStatus;
  client: { id: string; name: string; kind: ClientKind; phone: string | null; email: string | null };
  /** Where the work is. The address and the configuration belong to the property. */
  property: {
    id: string;
    label: string | null;
    propertyType: LeadPropertyType | null;
    configuration: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    locality: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  /** In `areaUnit`, as decimal text ("1250.5"). */
  carpetArea: string | null;
  builtUpArea: string | null;
  areaUnit: string;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  budgetCurrency: string | null;
  stylePreferences: StyleKey[];
  scope: string | null;
  sourceLeadId: string | null;
  members: number;
  createdAt: Date;
  /** `createdAt` to the microsecond, as text: the page boundary for the next page (see paging.ts). */
  createdAtExact: string;
  updatedAt: Date;
}

export interface ProjectMember {
  userId: string;
  name: string | null;
  email: string;
  role: ProjectMemberRole;
}

export interface ProjectFilter {
  id?: string;
  /** Record-level rule: when set, only projects this user is on are visible. */
  memberUserId?: string;
  q?: string;
  status?: ProjectStatus;
  clientId?: string;
  cursor?: PageAfter;
  limit?: number;
}

interface Raw {
  id: string;
  name: string;
  status: string;
  client_id: string;
  client_name: string;
  client_kind: string;
  client_phone: string | null;
  client_email: string | null;
  property_id: string | null;
  property_label: string | null;
  property_type: string | null;
  configuration: string | null;
  address_line1: string | null;
  address_line2: string | null;
  locality: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  carpet_area: string | null;
  built_up_area: string | null;
  area_unit: string;
  budget_min_minor: bigint | null;
  budget_max_minor: bigint | null;
  budget_currency: string | null;
  style_preferences: string[];
  scope: string | null;
  source_lead_id: string | null;
  members: number;
  created_at: Date;
  created_at_exact: string;
  updated_at: Date;
}

export async function findProjects(tx: TenantTx, filter: ProjectFilter): Promise<ProjectRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "project id");
    where.push(Prisma.sql`p.id = ${filter.id}::uuid`);
  }
  if (filter.memberUserId) {
    assertUuid(filter.memberUserId, "user id");
    where.push(Prisma.sql`EXISTS (SELECT 1 FROM app.project_members pm
                                   WHERE pm.tenant_id = p.tenant_id AND pm.project_id = p.id
                                     AND pm.user_id = ${filter.memberUserId}::uuid)`);
  }
  if (filter.status) where.push(Prisma.sql`p.status = ${filter.status}`);
  if (filter.clientId) {
    assertUuid(filter.clientId, "client id");
    where.push(Prisma.sql`p.client_id = ${filter.clientId}::uuid`);
  }
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    // A project is found by its own name or by its client's.
    where.push(
      prefix
        ? Prisma.sql`(p.search @@ to_tsquery('simple', ${prefix}) OR c.search @@ to_tsquery('simple', ${prefix}))`
        : Prisma.sql`false`,
    );
  }
  if (filter.cursor) {
    const { at, id } = pageAfter(filter.cursor);
    where.push(Prisma.sql`(p.created_at, p.id) < (${at}, ${id})`);
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 201);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT p.id, p.name, p.status, p.budget_min_minor, p.budget_max_minor, p.budget_currency,
           p.style_preferences, p.scope, p.source_lead_id, p.created_at, p.updated_at,
           ${exactTime(Prisma.sql`p.created_at`)} AS created_at_exact,
           c.id AS client_id, c.name AS client_name, c.kind AS client_kind, c.phone AS client_phone,
           c.email AS client_email,
           pr.id AS property_id, pr.label AS property_label, pr.property_type, pr.configuration, pr.address_line1,
           pr.address_line2, pr.locality, pr.city, pr.region, pr.postal_code,
           pr.latitude::float8 AS latitude, pr.longitude::float8 AS longitude,
           trim_scale(round(p.carpet_area_mm2 / u.to_base, 2))::text AS carpet_area,
           trim_scale(round(p.built_up_area_mm2 / u.to_base, 2))::text AS built_up_area,
           t.area_unit,
           (SELECT count(*)::int FROM app.project_members pm
             WHERE pm.tenant_id = p.tenant_id AND pm.project_id = p.id) AS members
      FROM app.projects p
      JOIN app.clients c ON c.tenant_id = p.tenant_id AND c.id = p.client_id
      JOIN platform.tenants t ON t.id = p.tenant_id
      JOIN ref.units u ON u.code = t.area_unit
      LEFT JOIN app.properties pr ON pr.tenant_id = p.tenant_id AND pr.id = p.property_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status as ProjectStatus,
    client: {
      id: r.client_id,
      name: r.client_name,
      kind: r.client_kind as ClientKind,
      phone: r.client_phone,
      email: r.client_email,
    },
    property: r.property_id
      ? {
          id: r.property_id,
          label: r.property_label,
          propertyType: r.property_type as LeadPropertyType | null,
          configuration: r.configuration,
          addressLine1: r.address_line1,
          addressLine2: r.address_line2,
          locality: r.locality,
          city: r.city,
          region: r.region,
          postalCode: r.postal_code,
          latitude: r.latitude,
          longitude: r.longitude,
        }
      : null,
    carpetArea: r.carpet_area,
    builtUpArea: r.built_up_area,
    areaUnit: r.area_unit,
    budgetMinMinor: r.budget_min_minor === null ? null : Number(r.budget_min_minor),
    budgetMaxMinor: r.budget_max_minor === null ? null : Number(r.budget_max_minor),
    budgetCurrency: r.budget_currency?.trim() ?? null,
    stylePreferences: r.style_preferences as StyleKey[],
    scope: r.scope,
    sourceLeadId: r.source_lead_id,
    members: r.members,
    createdAt: r.created_at,
    createdAtExact: r.created_at_exact,
    updatedAt: r.updated_at,
  }));
}

/** A project's team: the lead first, then by name. */
export async function projectMembers(tx: TenantTx, projectId: string): Promise<ProjectMember[]> {
  assertUuid(projectId, "project id");
  const rows = await tx.$queryRaw<
    { user_id: string; display_name: string | null; email: string; role: string }[]
  >`
    SELECT pm.user_id, u.display_name, u.email, pm.role
      FROM app.project_members pm
      JOIN platform.users u ON u.id = pm.user_id
     WHERE pm.project_id = ${projectId}::uuid
     ORDER BY (pm.role = 'lead') DESC, lower(coalesce(u.display_name, u.email)), pm.user_id`;
  return rows.map((r) => ({
    userId: r.user_id,
    name: r.display_name,
    email: r.email,
    role: r.role as ProjectMemberRole,
  }));
}

const AREA = /^\d{1,9}(\.\d{1,3})?$/;

/**
 * Stores a project's areas. They arrive as decimal text in the tenant's area unit and are converted to square
 * millimetres by the database (`ref.units`), so "1250.5" sq.ft is kept exactly. `undefined` leaves an area alone,
 * `null` clears it.
 */
export async function setProjectAreas(
  tx: TenantTx,
  projectId: string,
  areas: { carpetArea?: string | null; builtUpArea?: string | null },
): Promise<void> {
  assertUuid(projectId, "project id");
  for (const [column, value] of [
    ["carpet_area_mm2", areas.carpetArea],
    ["built_up_area_mm2", areas.builtUpArea],
  ] as const) {
    if (value === undefined) continue;
    if (value !== null && !AREA.test(value)) throw new Error("An area must be a plain decimal number");
    const target = column === "carpet_area_mm2" ? Prisma.sql`carpet_area_mm2` : Prisma.sql`built_up_area_mm2`;
    await tx.$executeRaw`
      UPDATE app.projects p
         SET ${target} = (SELECT round(${value}::numeric * u.to_base, 3)
                            FROM platform.tenants t JOIN ref.units u ON u.code = t.area_unit
                           WHERE t.id = p.tenant_id)
       WHERE p.id = ${projectId}::uuid`;
  }
}

/** True when the user is on the project's team. */
export async function isProjectMember(tx: TenantTx, projectId: string, userId: string): Promise<boolean> {
  assertUuid(projectId, "project id");
  assertUuid(userId, "user id");
  const found = await tx.project_members.findFirst({
    where: { project_id: projectId, user_id: userId },
    select: { id: true },
  });
  return found !== null;
}
