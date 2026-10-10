import { z } from "zod";

/**
 * Message templates (PRD M15: "`wa.me` click-to-chat links with pre-filled templated messages, sent by staff").
 * A template is a short text with placeholders that a member of staff sends from their own WhatsApp; the app only
 * prepares the link and logs that it was opened. Pure data and functions shared by the API, the database module
 * and the web app.
 */
export const TEMPLATE_CHANNELS = ["whatsapp"] as const;
export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number];

/** The templates every workspace starts with. Their name and text come from the translations until changed. */
export const BUILTIN_TEMPLATE_KEYS = ["hello", "site_visit", "follow_up"] as const;
export type BuiltinTemplateKey = (typeof BUILTIN_TEMPLATE_KEYS)[number];

/** Languages a template can be written in (the app's languages). */
export const TEMPLATE_LOCALES = ["en", "ta", "ar", "hi"] as const;
export type TemplateLocale = (typeof TEMPLATE_LOCALES)[number];

/** `{name}`: the person written to. `{workspace}`: the firm. `{me}`: the member of staff who sends it. */
export const TEMPLATE_PLACEHOLDERS = ["name", "workspace", "me"] as const;
export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number];

export const TEMPLATE_BODY_MAX = 1000;

const PLACEHOLDER = /\{([^{}]*)\}/g;

/** Words in braces that are not placeholders; a template with any of these is refused, since it would be sent as is. */
export function unknownPlaceholders(body: string): string[] {
  const known: readonly string[] = TEMPLATE_PLACEHOLDERS;
  return [
    ...new Set([...body.matchAll(PLACEHOLDER)].map((m) => m[1] ?? "").filter((p) => !known.includes(p))),
  ];
}

/** Puts the values in. A value is used as it is: what a person typed as their name never becomes a placeholder. */
export function fillTemplate(body: string, values: Record<TemplatePlaceholder, string>): string {
  return body.replace(PLACEHOLDER, (whole, key: string) =>
    (TEMPLATE_PLACEHOLDERS as readonly string[]).includes(key) ? values[key as TemplatePlaceholder] : whole,
  );
}

/**
 * The click-to-chat address for a phone number in international form (`+919884225678`) with the message filled in,
 * or null when the number is not one. WhatsApp wants the digits only, without `+`, spaces or leading zeros.
 */
export function whatsappLink(phoneE164: string, text: string): string | null {
  if (!/^\+[1-9]\d{6,14}$/.test(phoneE164)) return null;
  const message = text.trim();
  const query = message === "" ? "" : `?text=${encodeURIComponent(message)}`;
  return `https://wa.me/${phoneE164.slice(1)}${query}`;
}

const body = z
  .string()
  .trim()
  .min(1)
  .max(TEMPLATE_BODY_MAX)
  .refine((b) => unknownPlaceholders(b).length === 0, {
    message: "Only {name}, {workspace} and {me} can be used in braces",
  });

/** The text per language. A language that is left out (or null) has no text of its own. */
export const templateBodiesSchema = z
  .object({
    en: body.nullable().optional(),
    ta: body.nullable().optional(),
    ar: body.nullable().optional(),
    hi: body.nullable().optional(),
  })
  .strict();
export type TemplateBodies = z.infer<typeof templateBodiesSchema>;

export const templateNameSchema = z.string().trim().min(1).max(80);
