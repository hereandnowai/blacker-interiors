import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { addContractTemplate, removeContractClause, saveContractClause } from "@/lib/contract-actions";
import type { ContractClause, ContractTemplate } from "@/lib/contracts";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("contracts"))("templates.title") };
}

/**
 * The workspace's contract wording (PRD M9, Phase 4 S3): the templates new contracts start from, one of which is
 * the default, and the library of clauses that can be put into a template or a contract. Both are copied when they
 * are used, so changing one here changes no contract.
 */
export default async function ContractTemplatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const base = `/t/${slug}/settings/contract-templates`;
  const t = await getTranslations("contracts.templates");
  const tc = await getTranslations("contracts.clauses");
  const tp = await getTranslations("pipeline");
  const me = await getMe(slug, base);
  if (!me.permissions.includes("contracts.templates.manage")) forbidden();
  const templates = (
    await apiFetch<{ items: ContractTemplate[] }>("/contract-templates", { tenant: slug, returnTo: base })
  ).items;
  const clauses = (
    await apiFetch<{ items: ContractClause[] }>("/contract-clauses", { tenant: slug, returnTo: base })
  ).items;
  const templateMessages: Record<string, string> = {};
  for (const key of ["name", "name_taken", "generic"] as const) templateMessages[key] = t(`errors.${key}`);
  const clauseMessages: Record<string, string> = {};
  for (const key of ["title", "body", "title_taken", "generic"] as const)
    clauseMessages[key] = tc(`errors.${key}`);
  const clauseFields = (id: string, clause?: ContractClause) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      {clause ? <input type="hidden" name="id" value={clause.id} /> : null}
      <Field label={tc("clauseTitle")} htmlFor={`clause-title-${id}`}>
        <input
          id={`clause-title-${id}`}
          name="title"
          required
          maxLength={200}
          defaultValue={clause?.title ?? ""}
          autoComplete="off"
          className={inputClass}
        />
      </Field>
      <Field label={tc("body")} htmlFor={`clause-body-${id}`}>
        <textarea
          id={`clause-body-${id}`}
          name="body"
          required
          rows={3}
          maxLength={5000}
          defaultValue={clause?.body ?? ""}
          className={`${inputClass} py-2`}
        />
      </Field>
    </>
  );

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="flex max-w-3xl flex-col gap-6">
        <Card aria-labelledby="contract-templates">
          <h2 id="contract-templates" className="mb-2 text-lg font-bold text-ink">
            {t("list")}
          </h2>
          {templates.length === 0 ? (
            <p className="text-muted">{t("empty")}</p>
          ) : (
            <ul className="flex flex-col">
              {templates.map((template) => (
                <li
                  key={template.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-3 first:border-t-0"
                >
                  <Link
                    href={`${base}/${template.id}`}
                    className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                  >
                    {template.name}
                  </Link>
                  {template.isDefault ? <Badge tone="good">{t("default")}</Badge> : null}
                  <span className="ms-auto text-sm text-muted">
                    {t("holds", {
                      sections: template.content.sections.length,
                      clauses: template.content.sections.reduce(
                        (n, section) => n + section.clauses.length,
                        0,
                      ),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <ActionForm
            action={addContractTemplate}
            messages={templateMessages}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <input type="hidden" name="slug" value={slug} />
            <Field label={t("newName")} htmlFor="contract-template-name">
              <input
                id="contract-template-name"
                name="name"
                required
                maxLength={120}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <button type="submit" className={buttonClass("secondary")}>
              {t("add")}
            </button>
          </ActionForm>
        </Card>

        <Card aria-labelledby="contract-clauses">
          <h2 id="contract-clauses" className="mb-1 text-lg font-bold text-ink">
            {tc("title")}
          </h2>
          <p className="mb-3 text-ink-soft">{tc("intro")}</p>
          {clauses.length === 0 ? (
            <p className="text-muted">{tc("empty")}</p>
          ) : (
            <ul className="flex flex-col">
              {clauses.map((clause) => (
                <li key={clause.id} className="border-t border-line py-3 first:border-t-0">
                  <h3 className="font-semibold text-ink">{clause.title}</h3>
                  <p dir="auto" className="mt-1 whitespace-pre-line text-ink">
                    {clause.body}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-x-6 gap-y-3">
                    <details className="grow text-sm">
                      <summary
                        aria-label={tc("changeLabel", { name: clause.title })}
                        className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}
                      >
                        {tc("change")}
                      </summary>
                      <ActionForm
                        // Starts afresh once the clause has changed; keeps what was typed when it was refused.
                        key={`${clause.title}|${clause.body}`}
                        action={saveContractClause}
                        messages={clauseMessages}
                        className="mt-3 flex flex-col gap-3"
                      >
                        {clauseFields(clause.id, clause)}
                        <div>
                          <button type="submit" className={buttonClass("secondary")}>
                            {tc("save")}
                          </button>
                        </div>
                      </ActionForm>
                    </details>
                    <details className="text-sm">
                      <summary
                        aria-label={tc("removeLabel", { name: clause.title })}
                        className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}
                      >
                        {tc("remove")}
                      </summary>
                      <p className="mt-3 text-ink-soft">{tc("removeConfirm")}</p>
                      <form action={removeContractClause} className="mt-3">
                        <input type="hidden" name="slug" value={slug} />
                        <input type="hidden" name="id" value={clause.id} />
                        <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                          {tc("removeYes")}
                        </button>
                      </form>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <h3 className="mt-4 font-semibold text-ink">{tc("addTitle")}</h3>
          <ActionForm
            // Empty again once the clause is in the library.
            key={clauses.length}
            action={saveContractClause}
            messages={clauseMessages}
            className="mt-2 flex flex-col gap-3"
          >
            {clauseFields("new")}
            <div>
              <button type="submit" className={buttonClass("secondary")}>
                {tc("add")}
              </button>
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
