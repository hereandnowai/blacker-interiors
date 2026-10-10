import { Badge, buttonClass, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { QuoteDocument } from "@/components/quote-document";
import { QuoteEditor } from "@/components/quote-editor";
import { apiFetch, getMe } from "@/lib/api";
import { deleteQuote } from "@/lib/quote-actions";
import { STATUS_TONE, type Quote } from "@/lib/quotes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("quotes"))("title") };
}

/**
 * One quote (PRD M8). Whoever may see its project and read quotes sees it as a document, with every figure worked
 * out by the engine and the things to check listed first. While the version can still be changed, someone who may
 * change quotes gets the builder instead, and can look at the document with `?view=document`.
 */
export default async function QuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug, id } = await params;
  const asDocument = (await searchParams).view === "document";
  const returnTo = `/t/${slug}/quotes/${id}`;
  const t = await getTranslations("quotes");
  const me = await getMe(slug, returnTo);
  const quote = await apiFetch<Quote>(`/quotes/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  const project = await apiFetch<{ id: string; name: string; client: { name: string } }>(
    `/projects/${quote.projectId}`,
    { tenant: slug, returnTo },
  );
  const v = quote.version;

  return (
    <>
      <PageHeader
        title={`${quote.number}${quote.title ? `: ${quote.title}` : ""}`}
        description={`${project.client.name} · ${project.name}`}
        actions={
          <>
            {quote.editable ? (
              <Link
                href={asDocument ? returnTo : `${returnTo}?view=document`}
                className={buttonClass("secondary")}
              >
                {asDocument ? t("edit") : t("view")}
              </Link>
            ) : null}
            <Link href={`/t/${slug}/projects/${project.id}`} className={buttonClass("ghost")}>
              {t("back")}
            </Link>
          </>
        }
      />
      <p className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[v.status]}>{t(`statuses.${v.status}`)}</Badge>
        <Badge>{t("version", { n: v.versionNo })}</Badge>
        {v.warnings.length > 0 ? (
          <Badge tone="warn">{t("toCheck", { count: v.warnings.length })}</Badge>
        ) : null}
      </p>
      {quote.editable && !asDocument ? (
        <QuoteEditor
          key={v.versionId}
          slug={slug}
          quote={quote}
          catalogue={me.permissions.includes("catalog.read")}
        />
      ) : (
        <QuoteDocument quote={quote} />
      )}
      {me.permissions.includes("quotes.delete") ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
            {t("delete")}
          </summary>
          <p className="mt-3 text-ink-soft">{t("deleteConfirm")}</p>
          <form action={deleteQuote} className="mt-4">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={quote.id} />
            <input type="hidden" name="projectId" value={project.id} />
            <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
              {t("deleteYes")}
            </button>
          </form>
        </details>
      ) : null}
    </>
  );
}
