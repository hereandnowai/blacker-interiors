import { buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { removeQuoteTemplate, renameQuoteTemplate } from "@/lib/quote-actions";
import type { QuoteTemplateSummary } from "@/lib/quotes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("quoteTemplates"))("title") };
}

/**
 * The workspace's quote templates (PRD M8, Phase 2 S6b): what each holds, and for whoever keeps them a way to
 * rename or remove one. A template is made from a quote ("Save as a template" on the quote's page) and is copied
 * into a quote when it is used, so removing one changes no quote.
 */
export default async function QuoteTemplatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const returnTo = `/t/${slug}/catalog/quote-templates`;
  const t = await getTranslations("quoteTemplates");
  const me = await getMe(slug, returnTo);
  const canManage = me.permissions.includes("quotes.templates.manage");
  const { items } = await apiFetch<{ items: QuoteTemplateSummary[] }>("/quote-templates", {
    tenant: slug,
    returnTo,
  });
  const messages: Record<string, string> = {};
  for (const key of ["name", "name_taken", "generic"] as const) messages[key] = t(`errors.${key}`);

  return (
    <>
      <Link
        href={`/t/${slug}/catalog`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {items.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <ul className="flex max-w-3xl flex-col gap-4">
          {items.map((template) => (
            <li key={template.id}>
              <Card aria-labelledby={`template-${template.id}`}>
                <h2 id={`template-${template.id}`} className="text-lg font-bold text-ink">
                  {template.name}
                </h2>
                <p className="mt-1 text-ink-soft">
                  {t("holds", {
                    sections: template.sections,
                    lines: template.lines,
                    milestones: template.milestones,
                    terms: template.terms,
                    materials: template.materials,
                  })}
                </p>
                {canManage ? (
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
                    <details className="text-sm">
                      <summary
                        aria-label={t("renameLabel", { name: template.name })}
                        className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}
                      >
                        {t("rename")}
                      </summary>
                      <ActionForm
                        // Starts afresh once the name has changed; keeps what was typed when it was refused.
                        key={template.name}
                        action={renameQuoteTemplate}
                        messages={messages}
                        className="mt-3 flex flex-wrap items-end gap-3"
                      >
                        <input type="hidden" name="slug" value={slug} />
                        <input type="hidden" name="id" value={template.id} />
                        <Field label={t("name")} htmlFor={`template-name-${template.id}`}>
                          <input
                            id={`template-name-${template.id}`}
                            name="name"
                            required
                            maxLength={120}
                            defaultValue={template.name}
                            autoComplete="off"
                            className={inputClass}
                          />
                        </Field>
                        <button type="submit" className={buttonClass("secondary")}>
                          {t("saveName")}
                        </button>
                      </ActionForm>
                    </details>
                    <details className="text-sm">
                      <summary
                        aria-label={t("removeLabel", { name: template.name })}
                        className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}
                      >
                        {t("remove")}
                      </summary>
                      <p className="mt-3 text-ink-soft">{t("removeConfirm")}</p>
                      <form action={removeQuoteTemplate} className="mt-3">
                        <input type="hidden" name="slug" value={slug} />
                        <input type="hidden" name="id" value={template.id} />
                        <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                          {t("removeYes")}
                        </button>
                      </form>
                    </details>
                  </div>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
