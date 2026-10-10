import type { ClientKind, LeadPropertyType } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { exactTime, pageAfter, type PageAfter } from "./paging.js";
import { toPrefixQuery } from "./leads.js";

/**
 * Read side of clients, contacts and properties (Phase 1 S7). Like leads, the list is searched with the built-in
 * full-text search, so it is raw SQL; writes use the generated models. Row-level security scopes every query to the
 * tenant; which clients a user may see is the caller's rule (`visibleToOwner`).
 */
export interface ClientRow {
  id: string;
  kind: ClientKind;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  owner: { userId: string; name: string | null; email: string } | null;
  /** The lead this client came from, when it came from one that still exists. */
  sourceLeadId: string | null;
  contacts: number;
  properties: number;
  createdAt: Date;
  /** `createdAt` to the microsecond, as text: the page boundary for the next page (see paging.ts). */
  createdAtExact: string;
  updatedAt: Date;
}

export interface ContactRow {
  id: string;
  clientId: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
}

export interface PropertyRow {
  id: string;
  clientId: string;
  label: string | null;
  propertyType: LeadPropertyType | null;
  configuration: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
}

export interface ClientFilter {
  id?: string;
  /** Record-level rule: when set, only clients this user looks after are visible. */
  visibleToOwner?: string;
  /** Free text: every word must match the start of a word in the name, phone or e-mail. */
  q?: string;
  kind?: ClientKind;
  cursor?: PageAfter;
  limit?: number;
}

export async function findClients(tx: TenantTx, filter: ClientFilter): Promise<ClientRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "client id");
    where.push(Prisma.sql`c.id = ${filter.id}::uuid`);
  }
  if (filter.visibleToOwner) {
    assertUuid(filter.visibleToOwner, "user id");
    where.push(Prisma.sql`c.owner_user_id = ${filter.visibleToOwner}::uuid`);
  }
  if (filter.kind) where.push(Prisma.sql`c.kind = ${filter.kind}`);
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    const digits = /^[\d\s+()-]+$/.test(text) ? text.replace(/\D/g, "") : "";
    const byText = prefix ? Prisma.sql`c.search @@ to_tsquery('simple', ${prefix})` : Prisma.sql`false`;
    const byDigits = digits.length >= 4 ? Prisma.sql`c.phone LIKE ${`%${digits}%`}` : Prisma.sql`false`;
    where.push(Prisma.sql`(${byText} OR ${byDigits})`);
  }
  if (filter.cursor) {
    const { at, id } = pageAfter(filter.cursor);
    where.push(Prisma.sql`(c.created_at, c.id) < (${at}, ${id})`);
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 201);
  const rows = await tx.$queryRaw<
    {
      id: string;
      kind: string;
      name: string;
      phone: string | null;
      email: string | null;
      notes: string | null;
      owner_user_id: string | null;
      owner_name: string | null;
      owner_email: string | null;
      source_lead_id: string | null;
      contacts: number;
      properties: number;
      created_at: Date;
      created_at_exact: string;
      updated_at: Date;
    }[]
  >`
    SELECT c.id, c.kind, c.name, c.phone, c.email, c.notes, c.owner_user_id, c.source_lead_id,
           u.display_name AS owner_name, u.email AS owner_email, c.created_at, c.updated_at,
           ${exactTime(Prisma.sql`c.created_at`)} AS created_at_exact,
           (SELECT count(*)::int FROM app.contacts k WHERE k.tenant_id = c.tenant_id AND k.client_id = c.id) AS contacts,
           (SELECT count(*)::int FROM app.properties p WHERE p.tenant_id = c.tenant_id AND p.client_id = c.id) AS properties
      FROM app.clients c
      LEFT JOIN platform.users u ON u.id = c.owner_user_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as ClientKind,
    name: r.name,
    phone: r.phone,
    email: r.email,
    notes: r.notes,
    owner:
      r.owner_user_id && r.owner_email
        ? { userId: r.owner_user_id, name: r.owner_name, email: r.owner_email }
        : null,
    sourceLeadId: r.source_lead_id,
    contacts: r.contacts,
    properties: r.properties,
    createdAt: r.created_at,
    createdAtExact: r.created_at_exact,
    updatedAt: r.updated_at,
  }));
}

/** A client's contacts: the main one first, then in the order they were added. */
export async function clientContacts(tx: TenantTx, clientId: string): Promise<ContactRow[]> {
  assertUuid(clientId, "client id");
  const rows = await tx.contacts.findMany({
    where: { client_id: clientId },
    orderBy: [{ is_primary: "desc" }, { created_at: "asc" }, { id: "asc" }],
    select: { id: true, client_id: true, name: true, role: true, phone: true, email: true, is_primary: true },
  });
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    name: r.name,
    role: r.role,
    phone: r.phone,
    email: r.email,
    isPrimary: r.is_primary,
  }));
}

/** A client's properties in the order they were added. Coordinates leave the database as plain numbers. */
export async function clientProperties(
  tx: TenantTx,
  filter: { clientId?: string; id?: string },
): Promise<PropertyRow[]> {
  const where: Prisma.Sql[] = [];
  if (filter.clientId) {
    assertUuid(filter.clientId, "client id");
    where.push(Prisma.sql`p.client_id = ${filter.clientId}::uuid`);
  }
  if (filter.id) {
    assertUuid(filter.id, "property id");
    where.push(Prisma.sql`p.id = ${filter.id}::uuid`);
  }
  if (where.length === 0) throw new Error("clientProperties needs a client id or a property id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      client_id: string;
      label: string | null;
      property_type: string | null;
      configuration: string | null;
      address_line1: string | null;
      address_line2: string | null;
      locality: string | null;
      city: string | null;
      region: string | null;
      postal_code: string | null;
      country: string | null;
      latitude: number | null;
      longitude: number | null;
      notes: string | null;
    }[]
  >`
    SELECT p.id, p.client_id, p.label, p.property_type, p.configuration, p.address_line1, p.address_line2,
           p.locality, p.city, p.region, p.postal_code, p.country, p.notes,
           p.latitude::float8 AS latitude, p.longitude::float8 AS longitude
      FROM app.properties p
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY p.created_at ASC, p.id ASC
     LIMIT 200`;
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    label: r.label,
    propertyType: r.property_type as LeadPropertyType | null,
    configuration: r.configuration,
    addressLine1: r.address_line1,
    addressLine2: r.address_line2,
    locality: r.locality,
    city: r.city,
    region: r.region,
    postalCode: r.postal_code,
    country: r.country?.trim() ?? null,
    latitude: r.latitude,
    longitude: r.longitude,
    notes: r.notes,
  }));
}

/**
 * Makes one contact the client's main contact (or none, with `contactId` null). The others are cleared first, inside
 * the caller's transaction, so the "one main contact" rule holds at every moment.
 */
export async function setPrimaryContact(
  tx: TenantTx,
  clientId: string,
  contactId: string | null,
): Promise<void> {
  assertUuid(clientId, "client id");
  await tx.$executeRaw`
    UPDATE app.contacts SET is_primary = false WHERE client_id = ${clientId}::uuid AND is_primary`;
  if (contactId) {
    assertUuid(contactId, "contact id");
    await tx.$executeRaw`
      UPDATE app.contacts SET is_primary = true WHERE client_id = ${clientId}::uuid AND id = ${contactId}::uuid`;
  }
}
