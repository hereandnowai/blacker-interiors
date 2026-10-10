import { buttonClass, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ContractWordingEditor } from "@/components/contract-wording-editor";
import { apiFetch, getMe } from "@/lib/api";
import { removeContractTemplate, saveContractTemplate, type WordingResult } from "@/lib/contract-actions";
import type { ContractClause, ContractTemplate, ContractWording } from "@/lib/contracts";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("contracts"))("templates.title") };
}

/**
 * One contract template (Phase 4 S3): its name, whether new contracts start from it by default, and its wording.
 * Saving changes the template only; contracts made from it earlier keep the wording they were given.
 */
export default async function ContractTemplatePage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const list = `/t/${slug}/settings/contract-templates`;
  const returnTo = `${list}/${id}`;
  const t = await getTranslations("contracts.templates");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("contracts.templates.manage")) forbidden();
  const template = (
    await apiFetch<{ items: ContractTemplate[] }>("/contract-templates", { tenant: slug, returnTo })
  ).items.find((x) => x.id === id);
  if (!template) notFound();
  const clauses = (
    await apiFetch<{ items: ContractClause[] }>("/contract-clauses", { tenant: slug, returnTo })
  ).items;
  const save = async (o: {
    content: ContractWording;
    name: string;
    isDefault: boolean;
  }): Promise<WordingResult> => {
    "use server";
    return saveContractTemplate({ slug, id, ...o });
  };

  return (
    <>
      <Link
        href={list}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={template.name} description={t("editIntro")} />
      <div className="max-w-4xl">
        <ContractWordingEditor
          content={template.content}
          clauses={clauses.map((clause) => ({ id: clause.id, title: clause.title, body: clause.body }))}
          template={{ name: template.name, isDefault: template.isDefault }}
          save={save}
          signInTo={returnTo}
        />
      </div>
      <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
        <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
          {t("remove")}
        </summary>
        <p className="mt-3 text-ink-soft">{t("removeConfirm")}</p>
        <form action={removeContractTemplate} className="mt-4">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="id" value={template.id} />
          <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
            {t("removeYes")}
          </button>
        </form>
      </details>
    </>
  );
}
