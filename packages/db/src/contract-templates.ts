import {
  contractDocumentSchema,
  EMPTY_CONTRACT_DOCUMENT,
  type ContractDocumentContent,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Contract wording (PRD M9, Phase 4 S3): the templates new contracts start from, and the library of clauses. Both
 * are copied when they are used, so nothing here ever reaches into a contract. Row-level security scopes every
 * query to the tenant.
 */
export interface ContractTemplateRow {
  id: string;
  name: string;
  isDefault: boolean;
  content: ContractDocumentContent;
  updatedAt: Date;
}

export interface ContractClauseRow {
  id: string;
  title: string;
  body: string;
  updatedAt: Date;
}

interface RawTemplate {
  id: string;
  name: string;
  is_default: boolean;
  content: unknown;
  updated_at: Date;
}

/** What is kept that is no longer a wording reads as an empty one, so that it can be opened and put right. */
const toTemplate = (r: RawTemplate): ContractTemplateRow => {
  const content = contractDocumentSchema.safeParse(r.content);
  return {
    id: r.id,
    name: r.name,
    isDefault: r.is_default,
    content: content.success ? content.data : EMPTY_CONTRACT_DOCUMENT,
    updatedAt: r.updated_at,
  };
};

/** The workspace's templates: the default first, then by name. One only when `id` is given. */
export async function findContractTemplates(
  tx: TenantTx,
  filter: { id?: string; onlyDefault?: boolean } = {},
): Promise<ContractTemplateRow[]> {
  if (filter.id) assertUuid(filter.id, "template id");
  const rows = await tx.$queryRaw<RawTemplate[]>`
    SELECT id, name, is_default, content, updated_at FROM app.contract_templates
     WHERE ${filter.id ? Prisma.sql`id = ${filter.id}::uuid` : Prisma.sql`true`}
       AND ${filter.onlyDefault ? Prisma.sql`is_default` : Prisma.sql`true`}
     ORDER BY is_default DESC, lower(name), id LIMIT 200`;
  return rows.map(toTemplate);
}

async function templateNameTaken(tx: TenantTx, name: string, exceptId?: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.contract_templates
     WHERE lower(name) = lower(${name}) AND ${exceptId ? Prisma.sql`id <> ${exceptId}::uuid` : Prisma.sql`true`}
     LIMIT 1`;
  return rows.length > 0;
}

/**
 * Keeps a template under a name; null when the name is already used. The workspace's first template is its
 * default; `isDefault` makes this one the default in place of the one before.
 */
export async function createContractTemplate(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    name: string;
    content: ContractDocumentContent;
    isDefault?: boolean;
  },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId);
  if (o.userId) assertUuid(o.userId, "user id");
  const name = o.name.trim();
  if (await templateNameTaken(tx, name)) return null;
  const content = contractDocumentSchema.parse(o.content);
  const first = (await tx.contract_templates.count()) === 0;
  const isDefault = o.isDefault === true || first;
  if (isDefault) await tx.$executeRaw`UPDATE app.contract_templates SET is_default = false WHERE is_default`;
  const made = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.contract_templates(tenant_id, name, content, is_default, created_by)
    VALUES (${o.tenantId}::uuid, ${name}, ${JSON.stringify(content)}::jsonb, ${isDefault}, ${o.userId}::uuid)
    RETURNING id`;
  const row = made[0];
  if (!row) throw new Error("createContractTemplate: nothing was kept");
  return row;
}

/**
 * Changes a template: "saved", "taken" when another has the name, or "missing". Making it the default takes the
 * mark from the one that had it; the mark is not taken away here, only moved to another template.
 */
export async function updateContractTemplate(
  tx: TenantTx,
  o: { id: string; name: string; content: ContractDocumentContent; isDefault?: boolean },
): Promise<"saved" | "taken" | "missing"> {
  assertUuid(o.id, "template id");
  const name = o.name.trim();
  if (await templateNameTaken(tx, name, o.id)) return "taken";
  const content = contractDocumentSchema.parse(o.content);
  if (o.isDefault === true)
    await tx.$executeRaw`
      UPDATE app.contract_templates SET is_default = false WHERE is_default AND id <> ${o.id}::uuid`;
  const changed = await tx.$executeRaw`
    UPDATE app.contract_templates
       SET name = ${name}, content = ${JSON.stringify(content)}::jsonb,
           is_default = ${o.isDefault === true ? Prisma.sql`true` : Prisma.sql`is_default`}
     WHERE id = ${o.id}::uuid`;
  return changed > 0 ? "saved" : "missing";
}

/** Removes a template. When it was the default, the first of the others by name becomes the default. */
export async function deleteContractTemplate(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "template id");
  const gone = await tx.$queryRaw<{ is_default: boolean }[]>`
    DELETE FROM app.contract_templates WHERE id = ${id}::uuid RETURNING is_default`;
  if (gone.length === 0) return false;
  if (gone[0]?.is_default) {
    await tx.$executeRaw`
      UPDATE app.contract_templates SET is_default = true
       WHERE id = (SELECT id FROM app.contract_templates ORDER BY lower(name), id LIMIT 1)`;
  }
  return true;
}

/** The library of clauses, by title. */
export async function findContractClauses(
  tx: TenantTx,
  filter: { id?: string } = {},
): Promise<ContractClauseRow[]> {
  if (filter.id) assertUuid(filter.id, "clause id");
  const rows = await tx.$queryRaw<{ id: string; title: string; body: string; updated_at: Date }[]>`
    SELECT id, title, body, updated_at FROM app.contract_clauses
     WHERE ${filter.id ? Prisma.sql`id = ${filter.id}::uuid` : Prisma.sql`true`}
     ORDER BY lower(title), id LIMIT 500`;
  return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, updatedAt: r.updated_at }));
}

async function clauseTitleTaken(tx: TenantTx, title: string, exceptId?: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.contract_clauses
     WHERE lower(title) = lower(${title}) AND ${exceptId ? Prisma.sql`id <> ${exceptId}::uuid` : Prisma.sql`true`}
     LIMIT 1`;
  return rows.length > 0;
}

/** Keeps a clause under a title; null when the title is already used. */
export async function createContractClause(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; title: string; body: string },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId);
  if (o.userId) assertUuid(o.userId, "user id");
  const title = o.title.trim();
  if (await clauseTitleTaken(tx, title)) return null;
  return tx.contract_clauses.create({
    data: { tenant_id: o.tenantId, title, body: o.body.trim(), created_by: o.userId },
    select: { id: true },
  });
}

export async function updateContractClause(
  tx: TenantTx,
  o: { id: string; title: string; body: string },
): Promise<"saved" | "taken" | "missing"> {
  assertUuid(o.id, "clause id");
  const title = o.title.trim();
  if (await clauseTitleTaken(tx, title, o.id)) return "taken";
  const changed = await tx.contract_clauses.updateMany({
    where: { id: o.id },
    data: { title, body: o.body.trim() },
  });
  return changed.count > 0 ? "saved" : "missing";
}

export async function deleteContractClause(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "clause id");
  const gone = await tx.contract_clauses.deleteMany({ where: { id } });
  return gone.count > 0;
}
