import {
  TEMPLATE_LOCALES,
  type BuiltinTemplateKey,
  type TemplateBodies,
  type TemplateChannel,
  type TemplateLocale,
} from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Message templates (PRD M15, Phase 1 S9 part 3). Every workspace has the built-in templates (`key`), whose name and
 * wording come from the translations until it writes its own, and may add templates of its own. Row-level security
 * scopes every query to the tenant.
 */
export interface MessageTemplateRow {
  id: string;
  channel: TemplateChannel;
  /** Set for a built-in template. */
  key: BuiltinTemplateKey | null;
  /** Null: the built-in, translated name. */
  name: string | null;
  /** The workspace's own text per language; a built-in template falls back to its built-in wording. */
  bodies: Partial<Record<TemplateLocale, string>>;
  active: boolean;
  position: number;
}

const SELECT = { id: true, channel: true, key: true, name: true, bodies: true, active: true, position: true };

interface Stored {
  id: string;
  channel: string;
  key: string | null;
  name: string | null;
  bodies: unknown;
  active: boolean;
  position: number;
}

/** What is stored is trusted only as far as it is a language with a text. */
const cleanBodies = (stored: unknown): Partial<Record<TemplateLocale, string>> => {
  const out: Partial<Record<TemplateLocale, string>> = {};
  if (stored && typeof stored === "object") {
    for (const locale of TEMPLATE_LOCALES) {
      const text = (stored as Record<string, unknown>)[locale];
      if (typeof text === "string" && text.trim() !== "") out[locale] = text;
    }
  }
  return out;
};

const toRow = (r: Stored): MessageTemplateRow => ({
  id: r.id,
  channel: r.channel as TemplateChannel,
  key: r.key as BuiltinTemplateKey | null,
  name: r.name,
  bodies: cleanBodies(r.bodies),
  active: r.active,
  position: r.position,
});

/** The workspace's templates in their order; a workspace that has no built-in ones yet gets them here. */
export async function getMessageTemplates(
  tx: TenantTx,
  tenantId: string,
  filter: { activeOnly?: boolean } = {},
): Promise<MessageTemplateRow[]> {
  assertUuid(tenantId);
  await tx.$executeRaw`SELECT app.create_default_message_templates(${tenantId}::uuid)`;
  const rows = await tx.message_templates.findMany({
    where: { channel: "whatsapp", ...(filter.activeOnly ? { active: true } : {}) },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: SELECT,
  });
  return rows.map(toRow);
}

/** Adds a template of the workspace's own, after the existing ones. It needs a text in at least one language. */
export async function createMessageTemplate(
  tx: TenantTx,
  o: { tenantId: string; name: string; bodies: TemplateBodies; userId: string | null },
): Promise<MessageTemplateRow | "text_required"> {
  assertUuid(o.tenantId);
  const bodies = cleanBodies(o.bodies);
  if (Object.keys(bodies).length === 0) return "text_required";
  await tx.$executeRaw`SELECT app.create_default_message_templates(${o.tenantId}::uuid)`;
  const last = await tx.message_templates.aggregate({ _max: { position: true } });
  const row = await tx.message_templates.create({
    data: {
      tenant_id: o.tenantId,
      channel: "whatsapp",
      name: o.name,
      bodies,
      position: (last._max.position ?? -1) + 1,
      created_by: o.userId,
    },
    select: SELECT,
  });
  return toRow(row);
}

/**
 * Changes a template. In `bodies`, a language set to null loses its own text and a language left out keeps it.
 * `name: null` puts a built-in template back to its translated name; a template of the workspace's own must keep a
 * name and at least one text.
 */
export async function updateMessageTemplate(
  tx: TenantTx,
  o: { id: string; name?: string | null; bodies?: TemplateBodies; active?: boolean },
): Promise<MessageTemplateRow | "not_found" | "name_required" | "text_required"> {
  assertUuid(o.id, "template id");
  const current = await tx.message_templates.findUnique({ where: { id: o.id }, select: SELECT });
  if (!current) return "not_found";
  if (o.name === null && current.key === null) return "name_required";
  const bodies = cleanBodies(current.bodies);
  for (const locale of TEMPLATE_LOCALES) {
    const text = o.bodies?.[locale];
    if (text === null) Reflect.deleteProperty(bodies, locale);
    else if (text !== undefined) bodies[locale] = text;
  }
  if (current.key === null && Object.keys(bodies).length === 0) return "text_required";
  const row = await tx.message_templates.update({
    where: { id: o.id },
    data: {
      ...(o.name !== undefined ? { name: o.name } : {}),
      ...(o.bodies !== undefined ? { bodies } : {}),
      ...(o.active !== undefined ? { active: o.active } : {}),
    },
    select: SELECT,
  });
  return toRow(row);
}

/** Removes a template of the workspace's own. A built-in one stays (it can be switched off instead). */
export async function deleteMessageTemplate(
  tx: TenantTx,
  id: string,
): Promise<"deleted" | "not_found" | "builtin"> {
  assertUuid(id, "template id");
  const current = await tx.message_templates.findUnique({ where: { id }, select: { key: true } });
  if (!current) return "not_found";
  if (current.key !== null) return "builtin";
  await tx.message_templates.delete({ where: { id } });
  return "deleted";
}
