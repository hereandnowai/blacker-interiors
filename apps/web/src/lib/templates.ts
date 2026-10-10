import { fillTemplate } from "@designos/config";
import { COMPLETE_LOCALES, loadMessages, type Locale } from "@designos/i18n";

// Used by server components and route handlers only: it loads whole message catalogues, which do not belong in a
// browser bundle. (No "server-only" marker, so that the unit tests can import it.)
export const TEMPLATE_KEYS = ["hello", "site_visit", "follow_up"] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];
export const TEMPLATE_LOCALES = ["en", "ta", "ar", "hi"] as const satisfies readonly Locale[];

/** A message template as the API returns it (`GET /message-templates`). */
export interface MessageTemplate {
  id: string;
  /** Set for a built-in template: its name and wording come from the translations unless given here. */
  key: TemplateKey | null;
  name: string | null;
  bodies: Partial<Record<Locale, string>>;
  active: boolean;
  position: number;
}

/** A template ready to be sent: its name in the reader's language and its text per language, placeholders filled. */
export interface MessageChoice {
  id: string;
  label: string;
  texts: Partial<Record<Locale, string>>;
}

/** The name shown for a template: its own, else the built-in one in the language of the screen. */
export const templateName = (template: MessageTemplate, locale: Locale): string =>
  template.name ?? (template.key ? loadMessages(locale).templates.builtin[template.key].name : "");

/** The built-in wording of a template in one language, with its placeholders still in. */
export const builtinBody = (key: TemplateKey, locale: Locale): string =>
  loadMessages(locale).templates.builtin[key].body;

/**
 * What can be sent to one person: every template that is in use, in every language it has. A built-in template has
 * all the complete languages (its own wording where the workspace wrote one); a template of the workspace's own only
 * the languages it was written in.
 */
export function messageChoices(
  templates: MessageTemplate[],
  locale: Locale,
  values: { name: string; workspace: string; me: string },
): MessageChoice[] {
  return templates
    .filter((t) => t.active)
    .map((t) => {
      const texts: Partial<Record<Locale, string>> = {};
      for (const l of TEMPLATE_LOCALES) {
        const builtin =
          t.key && (COMPLETE_LOCALES as readonly Locale[]).includes(l) ? builtinBody(t.key, l) : undefined;
        const body = t.bodies[l] ?? builtin;
        if (body) texts[l] = fillTemplate(body, values);
      }
      return { id: t.id, label: templateName(t, locale), texts };
    })
    .filter((c) => Object.keys(c.texts).length > 0);
}
