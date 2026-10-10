import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { QuoteDocument } from "@/components/quote-document";
import { QuoteEditor } from "@/components/quote-editor";
import { QuotePdf } from "@/components/quote-pdf";
import { QuoteSteps } from "@/components/quote-steps";
import { apiFetch, getMe } from "@/lib/api";
import { ActionForm } from "@/components/action-form";
import { makeContract } from "@/lib/contract-actions";
import { CONTRACT_STATUS_TONE, type ContractSummary, type ContractTemplate } from "@/lib/contracts";
import { deleteQuote, saveQuoteAsTemplate } from "@/lib/quote-actions";
import { STATUS_TONE, type Quote, type QuoteTemplateSummary } from "@/lib/quotes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("quotes"))("title") };
}

/**
 * One quote (PRD M8). Whoever may see its project and read quotes sees it as a document, with every figure worked
 * out by the engine and the things to check listed first. While the version is a draft, someone who may change
 * quotes gets the builder instead, and can look at the document with `?view=document`. The page shows the newest
 * version unless `?version=` names another; what can be done next (approval, issuing, a new version) is offered
 * as the API allows it.
 */
export default async function QuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug, id } = await params;
  const query = await searchParams;
  const asDocument = query.view === "document";
  const wanted =
    typeof query.version === "string" && /^[1-9]\d{0,3}$/.test(query.version) ? query.version : null;
  const base = `/t/${slug}/quotes/${id}`;
  const returnTo = wanted ? `${base}?version=${wanted}` : base;
  const t = await getTranslations("quotes");
  const tt = await getTranslations("quoteTemplates");
  const tc = await getTranslations("contracts");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const quote = await apiFetch<Quote>(
    `/quotes/${encodeURIComponent(id)}${wanted ? `?version=${wanted}` : ""}`,
    { tenant: slug, returnTo },
  );
  const project = await apiFetch<{ id: string; name: string; client: { name: string } }>(
    `/projects/${quote.projectId}`,
    { tenant: slug, returnTo },
  );
  const v = quote.version;
  const newest = quote.versions[0]?.versionNo ?? v.versionNo;
  const previous = quote.versions.find((x) => x.versionNo < v.versionNo);
  const building = quote.editable && !asDocument;
  // The builder offers the workspace's templates; anyone who keeps templates can save this quote's shape as one.
  const templates = building
    ? (await apiFetch<{ items: QuoteTemplateSummary[] }>("/quote-templates", { tenant: slug, returnTo }))
        .items
    : [];
  const keepsTemplates = me.permissions.includes("quotes.templates.manage");
  // An accepted quote becomes a contract; a quote has one in force, and keeps the ones that were cancelled.
  const contracts = me.permissions.includes("contracts.read")
    ? (
        await apiFetch<{ items: ContractSummary[] }>(`/projects/${quote.projectId}/contracts`, {
          tenant: slug,
          returnTo,
        })
      ).items.filter((c) => c.quoteId === quote.id)
    : [];
  const inForce = contracts.find((c) => c.status !== "cancelled");
  const mayMakeContract =
    !inForce &&
    me.permissions.includes("contracts.write") &&
    quote.versions.some((x) => x.status === "accepted");
  const wordings = mayMakeContract
    ? (await apiFetch<{ items: ContractTemplate[] }>("/contract-templates", { tenant: slug, returnTo })).items
    : [];
  const templateMessages: Record<string, string> = {};
  for (const key of ["name", "name_taken", "generic"] as const) templateMessages[key] = tt(`errors.${key}`);
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: quote.timezone });
  const on = (iso: string | null): string => (iso ? when.format(new Date(iso)) : "");
  const by = (name: string | null): string => name ?? t("history.someone");
  const h = quote.history;
  const closing = (["accepted", "declined", "expired", "superseded"] as const).find((s) => s === v.status);
  const history: { text: string; note: string | null }[] = [
    h.submittedAt
      ? { text: t("history.submitted", { name: by(h.submittedBy), date: on(h.submittedAt) }), note: null }
      : null,
    h.decidedAt
      ? {
          // A decision on a version that is a draft again was "send back"; any other was an approval.
          text: t(v.status === "draft" ? "history.returned" : "history.approved", {
            name: by(h.decidedBy),
            date: on(h.decidedAt),
          }),
          note: h.decisionNote,
        }
      : null,
    h.issuedAt
      ? { text: t("history.issued", { name: by(h.issuedBy), date: on(h.issuedAt) }), note: null }
      : null,
    h.closedAt && closing
      ? {
          text: t(`history.${closing}`, { name: by(h.closedBy), date: on(h.closedAt) }),
          note: h.closeNote,
        }
      : null,
  ].filter((entry) => entry !== null);

  return (
    <>
      <PageHeader
        title={`${quote.number}${quote.title ? `: ${quote.title}` : ""}`}
        description={`${project.client.name} · ${project.name}`}
        actions={
          <>
            {quote.editable ? (
              <Link href={asDocument ? base : `${base}?view=document`} className={buttonClass("secondary")}>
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
      <div className="mb-6 flex flex-col gap-6">
        {v.versionNo !== newest ? (
          <p className="rounded-lg border border-warn bg-surface p-4 text-ink">
            {t("versions.older", { n: newest })}{" "}
            <Link href={base} className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}>
              {t("versions.openNewest")}
            </Link>
          </p>
        ) : null}
        {v.status === "pending_approval" ? (
          <p className="rounded-lg border border-warn bg-surface p-4 text-ink">
            {quote.approval.needed &&
            quote.approval.limitPercent !== null &&
            me.permissions.includes("quotes.approve")
              ? t("approval.aboveYours", {
                  percent: quote.approval.discountPercent,
                  limit: quote.approval.limitPercent,
                })
              : t("approval.waiting", { percent: quote.approval.discountPercent })}
          </p>
        ) : null}
        {quote.versions.length > 1 ? (
          <Card aria-labelledby="quote-versions">
            <h2 id="quote-versions" className="mb-2 text-lg font-bold text-ink">
              {t("versions.title")}
            </h2>
            <ul className="flex flex-col">
              {quote.versions.map((x) => (
                <li
                  key={x.versionNo}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0"
                >
                  {x.versionNo === v.versionNo ? (
                    <span aria-current="true" className="font-semibold text-ink">
                      {t("version", { n: x.versionNo })} ({t("versions.shown")})
                    </span>
                  ) : (
                    <Link
                      href={x.versionNo === newest ? base : `${base}?version=${String(x.versionNo)}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      {t("version", { n: x.versionNo })}
                    </Link>
                  )}
                  <Badge tone={STATUS_TONE[x.status]}>{t(`statuses.${x.status}`)}</Badge>
                  <span className="ms-auto text-ink">{formatMoney(x.payableMinor, v.currency, locale)}</span>
                </li>
              ))}
            </ul>
            {previous ? (
              <p className="mt-3">
                <Link
                  href={`${base}/compare?from=${String(previous.versionNo)}&to=${String(v.versionNo)}`}
                  className={buttonClass("secondary")}
                >
                  {t("versions.compare", { n: previous.versionNo })}
                </Link>
              </p>
            ) : null}
          </Card>
        ) : null}
        {history.length > 0 ? (
          <Card aria-labelledby="quote-history">
            <h2 id="quote-history" className="mb-2 text-lg font-bold text-ink">
              {t("history.title")}
            </h2>
            <ul className="flex flex-col gap-1 text-ink">
              {history.map((entry, i) => (
                <li key={i}>
                  {entry.text}
                  {entry.note ? (
                    <span className="block text-sm text-ink-soft">
                      {t("history.note", { note: entry.note })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
      {building ? (
        <QuoteEditor
          key={v.versionId}
          slug={slug}
          quote={quote}
          catalogue={me.permissions.includes("catalog.read")}
          templates={templates.map((x) => ({ id: x.id, name: x.name }))}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <QuoteDocument quote={quote} />
          <QuoteSteps slug={slug} quoteId={quote.id} versionNo={v.versionNo} actions={quote.actions} />
        </div>
      )}
      {inForce || mayMakeContract ? (
        <Card aria-labelledby="quote-contract" className="mt-6 max-w-3xl">
          <h2 id="quote-contract" className="mb-2 text-lg font-bold text-ink">
            {tc("make.title")}
          </h2>
          {inForce ? (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink">
              <Link
                href={`/t/${slug}/contracts/${inForce.id}`}
                className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}
              >
                {inForce.number}
              </Link>
              <Badge tone={CONTRACT_STATUS_TONE[inForce.status]}>{tc(`statuses.${inForce.status}`)}</Badge>
              <span className="ms-auto">{formatMoney(inForce.totalMinor, inForce.currency, locale)}</span>
            </p>
          ) : (
            <>
              <p className="text-ink-soft">{tc("make.intro")}</p>
              <form action={makeContract} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="quoteId" value={quote.id} />
                {wordings.length > 1 ? (
                  <Field label={tc("make.wording")} htmlFor="contract-wording-from">
                    <select
                      id="contract-wording-from"
                      name="templateId"
                      defaultValue={wordings.find((w) => w.isDefault)?.id ?? ""}
                      className={inputClass}
                    >
                      {wordings.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
                <button type="submit" className={buttonClass("primary")}>
                  {tc("make.do")}
                </button>
              </form>
            </>
          )}
        </Card>
      ) : null}
      <div className="mt-6 max-w-3xl">
        <QuotePdf
          key={v.versionId}
          slug={slug}
          quoteId={quote.id}
          versionNo={v.versionNo}
          draft={["draft", "pending_approval", "approved"].includes(v.status)}
        />
      </div>
      {query.templateSaved ? (
        <p role="status" className="mt-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {tt("savedAs")}{" "}
          <Link
            href={`/t/${slug}/catalog/quote-templates`}
            className={`rounded underline underline-offset-4 ${focusRing}`}
          >
            {tt("open")}
          </Link>
        </p>
      ) : null}
      {keepsTemplates ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
            {tt("saveAs")}
          </summary>
          <p className="mt-3 text-ink-soft">{tt("saveAsIntro")}</p>
          <ActionForm
            action={saveQuoteAsTemplate}
            messages={templateMessages}
            className="mt-4 flex flex-col gap-3"
          >
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="quoteId" value={quote.id} />
            <Field label={tt("saveAsName")} htmlFor="template-name">
              <input
                id="template-name"
                name="name"
                required
                maxLength={120}
                defaultValue={quote.title ?? ""}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <div>
              <button type="submit" className={buttonClass("secondary")}>
                {tt("saveAsDo")}
              </button>
            </div>
          </ActionForm>
        </details>
      ) : null}
      {me.permissions.includes("quotes.delete") && contracts.length > 0 ? (
        <p className="mt-7 max-w-3xl text-muted">{tc("quoteKept")}</p>
      ) : null}
      {me.permissions.includes("quotes.delete") && contracts.length === 0 ? (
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
