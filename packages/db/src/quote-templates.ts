import { quoteTemplateContentSchema, type QuoteTemplateContent } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Quote templates (PRD M8, Phase 2 S6b): named pieces of a quote that a workspace reuses. A template is one document;
 * it is copied into a quote when it is used, so nothing here ever reaches into a quote. Row-level security scopes
 * every query to the tenant.
 */
export interface QuoteTemplateRow {
  id: string;
  name: string;
  /** How much the template holds, for a list: rooms, lines, milestones, groups of terms, rows of materials. */
  sections: number;
  lines: number;
  milestones: number;
  terms: number;
  materials: number;
  updatedAt: Date;
}

const summary = (r: { id: string; name: string; content: unknown; updated_at: Date }): QuoteTemplateRow => {
  const content = quoteTemplateContentSchema.safeParse(r.content);
  const c: QuoteTemplateContent = content.success
    ? content.data
    : { sections: [], schedule: [], terms: [], materials: [] };
  return {
    id: r.id,
    name: r.name,
    sections: c.sections.length,
    lines: c.sections.reduce((n, section) => n + section.lines.length, 0),
    milestones: c.schedule.length,
    terms: c.terms.length,
    materials: c.materials.length,
    updatedAt: r.updated_at,
  };
};

/** The workspace's templates by name. */
export async function listQuoteTemplates(tx: TenantTx): Promise<QuoteTemplateRow[]> {
  const rows = await tx.$queryRaw<{ id: string; name: string; content: unknown; updated_at: Date }[]>`
    SELECT id, name, content, updated_at FROM app.quote_templates ORDER BY lower(name), id LIMIT 500`;
  return rows.map(summary);
}

/** One template with what it holds; null when it is not there, or holds something that is no longer a template. */
export async function getQuoteTemplate(
  tx: TenantTx,
  id: string,
): Promise<{ id: string; name: string; content: QuoteTemplateContent } | null> {
  assertUuid(id, "template id");
  const row = await tx.quote_templates.findFirst({
    where: { id },
    select: { id: true, name: true, content: true },
  });
  if (!row) return null;
  const content = quoteTemplateContentSchema.safeParse(row.content);
  return content.success ? { id: row.id, name: row.name, content: content.data } : null;
}

/** True when the workspace already has a template of this name, whatever the capitals (other than `exceptId`). */
async function nameTaken(tx: TenantTx, name: string, exceptId?: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.quote_templates
     WHERE lower(name) = lower(${name}) AND ${exceptId ? Prisma.sql`id <> ${exceptId}::uuid` : Prisma.sql`true`}
     LIMIT 1`;
  return rows.length > 0;
}

/** Keeps a template under a name. Returns null when the name is already used. */
export async function createQuoteTemplate(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; name: string; content: QuoteTemplateContent },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId);
  const name = o.name.trim();
  if (await nameTaken(tx, name)) return null;
  return tx.quote_templates.create({
    data: {
      tenant_id: o.tenantId,
      name,
      content: quoteTemplateContentSchema.parse(o.content),
      created_by: o.userId,
    },
    select: { id: true },
  });
}

/** Renames a template: "renamed", "taken" when another has the name, or "missing". */
export async function renameQuoteTemplate(
  tx: TenantTx,
  o: { id: string; name: string },
): Promise<"renamed" | "taken" | "missing"> {
  assertUuid(o.id, "template id");
  const name = o.name.trim();
  if (await nameTaken(tx, name, o.id)) return "taken";
  const changed = await tx.quote_templates.updateMany({ where: { id: o.id }, data: { name } });
  return changed.count > 0 ? "renamed" : "missing";
}

export async function deleteQuoteTemplate(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "template id");
  const gone = await tx.quote_templates.deleteMany({ where: { id } });
  return gone.count > 0;
}
