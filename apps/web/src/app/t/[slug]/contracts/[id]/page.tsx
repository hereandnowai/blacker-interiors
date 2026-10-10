import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  Card,
  Field,
  focusRing,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { ContractPdf } from "@/components/contract-pdf";
import { ContractWordingEditor } from "@/components/contract-wording-editor";
import { MoneyGlance } from "@/components/money-glance";
import { ChangeOrders } from "@/components/change-orders";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import type { ChangeRequest } from "@/lib/site-requests";
import {
  cancelContract,
  deleteContract,
  releaseRetention,
  removeSignedCopy,
  saveContract,
  saveContractWording,
  sendContract,
  signContract,
  uploadSignedCopy,
  type WordingResult,
} from "@/lib/contract-actions";
import {
  CONTRACT_STATUS_TONE,
  type Contract,
  type ContractClause,
  type ContractWording,
} from "@/lib/contracts";
import { raiseInvoice } from "@/lib/invoice-actions";
import type { ChangeOrderList } from "@/lib/change-orders";
import {
  INVOICE_KINDS,
  INVOICE_STATUS_TONE,
  type ContractMilestone,
  type InvoiceSummary,
  type MoneyGlance as MoneyGlanceFigures,
} from "@/lib/invoices";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("contracts"))("title") };
}

/**
 * One contract (PRD M9). It keeps what was agreed when the client accepted the quote: the value with its tax, and
 * the payment schedule. Every figure comes from the API, which took it from the engine; nothing is added up here.
 * What can be done next (send for signature, record the signature, cancel, change, remove) is offered as the API
 * allows it.
 */
export default async function ContractPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ changeRequest?: string }>;
}) {
  const { slug, id } = await params;
  const returnTo = `/t/${slug}/contracts/${id}`;
  const t = await getTranslations("contracts");
  const tq = await getTranslations("quotes");
  const ti = await getTranslations("invoices");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const contract = await apiFetch<Contract>(`/contracts/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  const project = await apiFetch<{ id: string; name: string; client: { name: string } }>(
    `/projects/${contract.projectId}`,
    { tenant: slug, returnTo },
  );
  // Whoever may change the wording can take clauses from the workspace's library.
  const library = contract.actions.includes("edit")
    ? (await apiFetch<{ items: ContractClause[] }>("/contract-clauses", { tenant: slug, returnTo })).items
    : [];
  const saveWording = async (o: { content: ContractWording }): Promise<WordingResult> => {
    "use server";
    return saveContractWording({ slug, id, content: o.content });
  };
  // A signed contract is invoiced milestone by milestone; one without a schedule is invoiced in one.
  const billing =
    contract.status === "signed" && me.permissions.includes("invoices.read")
      ? await apiFetch<{ items: InvoiceSummary[]; milestones: ContractMilestone[] }>(
          `/contracts/${contract.id}/invoices`,
          { tenant: slug, returnTo },
        )
      : null;
  const invoices = billing?.items ?? null;
  // What changed the contract's value after it was signed, and what is still being agreed.
  const changes =
    contract.status === "signed"
      ? await apiFetch<ChangeOrderList>(`/contracts/${contract.id}/change-orders`, { tenant: slug, returnTo })
      : null;
  // Opened from a change request of the project: the new change order takes it up.
  const asked = (await searchParams).changeRequest ?? "";
  const request =
    changes?.canAdd && /^[0-9a-f-]{36}$/i.test(asked) && me.permissions.includes("site.read")
      ? await rawApi<ChangeRequest>(`/change-requests/${asked}`, slug)
      : null;
  const from =
    request?.status === 200 && (request.body as ChangeRequest).status === "open"
      ? (request.body as ChangeRequest)
      : null;
  const changed = changes?.items.some((order) => order.status === "signed") ?? false;
  const figures = invoices
    ? await apiFetch<MoneyGlanceFigures>(`/contracts/${contract.id}/money`, { tenant: slug, returnTo })
    : null;
  const raises = me.permissions.includes("invoices.write");
  // The lines the contract is invoiced by, each with what it is for now: the API has them from the engine.
  const milestones = billing?.milestones ?? [];
  const invoiceMessages: Record<string, string> = {};
  for (const key of ["invoice_exists", "contract_not_signed", "nothing_to_invoice", "generic"] as const)
    invoiceMessages[key] = ti(`errors.${key}`);
  const unfilled = contract.documentIssues.unknown.length + contract.documentIssues.empty.length > 0;
  const money = (minor: number): string => formatMoney(minor, contract.currency, locale);
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeZone: contract.timezone,
  });
  const on = (iso: string | null): string => (iso ? when.format(new Date(iso)) : "");
  const by = (name: string | null): string => name ?? t("history.someone");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: contract.timezone }).format(new Date());
  /** "412 kB", "2.3 MB": a file's size as people read it. */
  const size = (bytes: number): string =>
    bytes < 1_000_000
      ? new Intl.NumberFormat(INTL_TAG[locale], {
          style: "unit",
          unit: "kilobyte",
          maximumFractionDigits: 0,
        }).format(Math.max(1, Math.round(bytes / 1000)))
      : new Intl.NumberFormat(INTL_TAG[locale], {
          style: "unit",
          unit: "megabyte",
          maximumFractionDigits: 1,
        }).format(bytes / 1_000_000);
  const h = contract.history;
  const can = (step: Contract["actions"][number]): boolean => contract.actions.includes(step);
  const messages: Record<string, string> = {};
  for (const key of [
    "contract_wrong_state",
    "nothing_to_release",
    "contract_not_signed",
    "file_missing",
    "file_kind",
    "too_large",
    "too_many_files",
    "storage_unavailable",
    "document_fields_unfilled",
    "signed_in_future",
    "signed_by",
    "signed_on",
    "reason",
    "retention",
    "generic",
  ] as const)
    messages[key] = t(`errors.${key}`);
  const history: { text: string; note: string | null }[] = [
    { text: t("history.created", { name: by(h.createdBy), date: on(contract.createdAt) }), note: null },
    h.sentAt ? { text: t("history.sent", { name: by(h.sentBy), date: on(h.sentAt) }), note: null } : null,
    contract.signedAt
      ? {
          text: t("history.signed", {
            signer: h.signedByName ?? "",
            date: on(contract.signedAt),
            name: by(h.signedRecordedBy),
          }),
          note: null,
        }
      : null,
    h.cancelledAt
      ? {
          text: t("history.cancelled", { name: by(h.cancelledBy), date: on(h.cancelledAt) }),
          note: h.cancelReason ? t("history.reason", { reason: h.cancelReason }) : null,
        }
      : null,
    h.retentionReleasedAt
      ? {
          text: t("history.released", { name: by(h.retentionReleasedBy), date: on(h.retentionReleasedAt) }),
          note: null,
        }
      : null,
  ].filter((entry) => entry !== null);
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={contract.id} />
    </>
  );

  return (
    <>
      <PageHeader
        title={`${contract.number}${contract.title ? `: ${contract.title}` : ""}`}
        description={`${project.client.name} · ${project.name}`}
        actions={
          <>
            <Link href={`/t/${slug}/quotes/${contract.quoteId}`} className={buttonClass("secondary")}>
              {t("openQuote")}
            </Link>
            <Link href={`/t/${slug}/projects/${project.id}`} className={buttonClass("ghost")}>
              {t("back")}
            </Link>
          </>
        }
      />
      <p className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={CONTRACT_STATUS_TONE[contract.status]}>{t(`statuses.${contract.status}`)}</Badge>
        <Badge>{t("fromQuote", { number: contract.quoteNumber, n: contract.quoteVersionNo })}</Badge>
      </p>
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="contract-value" className="max-w-xl">
          <h2 id="contract-value" className="mb-2 text-lg font-bold text-ink">
            {t("value.title")}
          </h2>
          <dl className="flex flex-col gap-1">
            {[
              [t("value.taxable"), money(contract.value.taxableMinor)] as const,
              ...contract.value.groups.flatMap((g) =>
                g.components.map(
                  (c) =>
                    [
                      `${tq.has(`taxNames.${c.name}`) ? tq(`taxNames.${c.name}`) : c.name} ${c.rate}%`,
                      money(c.amountMinor),
                    ] as const,
                ),
              ),
              ...(contract.value.roundingMinor !== 0
                ? [[t("value.rounding"), money(contract.value.roundingMinor)] as const]
                : []),
            ].map(([label, value], i) => (
              <div key={i} className="flex justify-between gap-4 text-ink">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            <div className="mt-1 flex justify-between gap-4 border-t border-line pt-2">
              <dt className="font-bold text-ink">{t("value.total")}</dt>
              <dd className="font-bold text-ink">{money(contract.totalMinor)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-sm text-muted">{t("value.words")}</p>
          <p className="text-ink">{contract.amountInWords}</p>
          {Number(contract.retentionPercent) > 0 ? (
            <p className="mt-3 text-ink">
              {t("value.retention", { percent: contract.retentionPercent.replace(/\.?0+$/, "") })}
            </p>
          ) : null}
        </Card>

        <section aria-labelledby="contract-schedule" className="max-w-xl">
          <h2 id="contract-schedule" className="mb-2 text-lg font-bold text-ink">
            {tq("schedule.title")}
          </h2>
          {contract.schedule.length === 0 ? (
            <p className="text-muted">{tq("schedule.none")}</p>
          ) : (
            <Table caption={tq("schedule.title")}>
              <thead>
                <tr>
                  <Th>{tq("schedule.label")}</Th>
                  <Th>{tq("schedule.percent")}</Th>
                  <Th>{tq("schedule.amount")}</Th>
                </tr>
              </thead>
              <tbody>
                {contract.schedule.map((m, i) => (
                  <tr key={i}>
                    <Td>{m.label}</Td>
                    <Td>{m.percent}%</Td>
                    <Td>{money(m.amountMinor)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {changed ? <p className="mt-2 text-sm text-ink-soft">{t("scheduleChanged")}</p> : null}
        </section>

        <Card aria-labelledby="contract-wording" className="max-w-3xl">
          <h2 id="contract-wording" className="mb-2 text-lg font-bold text-ink">
            {t("wording.title")}
          </h2>
          {contract.documentMerged.sections.length === 0 ? (
            <p className="text-muted">{t("wording.empty")}</p>
          ) : (
            <ol className="flex flex-col gap-4">
              {contract.documentMerged.sections.map((section, s) => (
                <li key={s}>
                  <h3 className="font-semibold text-ink">
                    {s + 1}. <bdi>{section.heading}</bdi>
                  </h3>
                  <ol className="mt-1 flex flex-col gap-1">
                    {section.clauses.map((clause, c) => (
                      <li key={c} className="flex gap-2 text-ink">
                        <span className="shrink-0 text-muted">
                          {s + 1}.{c + 1}
                        </span>
                        <span dir="auto" className="whitespace-pre-line">
                          {clause}
                        </span>
                      </li>
                    ))}
                  </ol>
                </li>
              ))}
            </ol>
          )}
          {unfilled ? (
            <div role="note" className="mt-4 rounded-lg border border-warn bg-warn-tint p-3 text-ink">
              <p className="font-semibold">{t("wording.unfilled")}</p>
              <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
                {contract.documentIssues.unknown.map((name) => (
                  <li key={`u-${name}`}>{t("wording.check.unknown", { field: `{{${name}}}` })}</li>
                ))}
                {contract.documentIssues.empty.map((name) => (
                  <li key={`e-${name}`}>{t("wording.check.empty", { field: `{{${name}}}` })}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {contract.mergedAt ? <p className="mt-3 text-sm text-muted">{t("wording.fixed")}</p> : null}
        </Card>

        <Card aria-labelledby="contract-history" className="max-w-3xl">
          <h2 id="contract-history" className="mb-2 text-lg font-bold text-ink">
            {t("history.title")}
          </h2>
          <ul className="flex flex-col gap-1 text-ink">
            {history.map((entry, i) => (
              <li key={i}>
                {entry.text}
                {entry.note ? <span className="block text-sm text-ink-soft">{entry.note}</span> : null}
              </li>
            ))}
          </ul>
        </Card>

        {contract.status === "signed" ? (
          <Card aria-labelledby="contract-signed-copy" className="max-w-3xl">
            <h2 id="contract-signed-copy" className="mb-2 text-lg font-bold text-ink">
              {t("signedCopy.title")}
            </h2>
            <p className="text-ink-soft">{t("signedCopy.intro")}</p>
            {contract.signedCopies.length === 0 ? (
              <p className="mt-3 text-muted">{t("signedCopy.none")}</p>
            ) : (
              <ul className="mt-3 flex flex-col">
                {contract.signedCopies.map((copy) => (
                  <li
                    key={copy.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-3 first:border-t-0"
                  >
                    <a
                      href={`/t/${slug}/contracts/${contract.id}/signed-copies/${copy.id}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      <bdi>{copy.fileName}</bdi>
                    </a>
                    <span className="text-sm text-muted">{size(copy.bytes)}</span>
                    <span className="basis-full text-sm text-muted">
                      {t("signedCopy.by", { name: by(copy.uploadedBy), date: on(copy.uploadedAt) })}
                    </span>
                    {can("attach") ? (
                      <details className="basis-full text-sm">
                        <summary
                          aria-label={t("signedCopy.removeLabel", { name: copy.fileName })}
                          className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}
                        >
                          {t("signedCopy.remove")}
                        </summary>
                        <p className="mt-2 text-ink-soft">{t("signedCopy.removeConfirm")}</p>
                        <form action={removeSignedCopy} className="mt-2">
                          {hidden}
                          <input type="hidden" name="fileId" value={copy.id} />
                          <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                            {t("signedCopy.removeYes")}
                          </button>
                        </form>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {can("attach") ? (
              <ActionForm
                // Empty again once the file is attached.
                key={contract.signedCopies.length}
                action={uploadSignedCopy}
                messages={messages}
                className="mt-4 flex flex-wrap items-end gap-3"
              >
                {hidden}
                <Field label={t("signedCopy.file")} htmlFor="contract-signed-copy-file">
                  <input
                    id="contract-signed-copy-file"
                    name="file"
                    type="file"
                    required
                    accept="application/pdf,image/jpeg,image/png"
                    className={`${inputClass} py-2`}
                  />
                </Field>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("signedCopy.attach")}
                </button>
              </ActionForm>
            ) : null}
          </Card>
        ) : null}

        {figures ? <MoneyGlance id="contract-money" figures={figures} locale={locale} /> : null}

        {invoices ? (
          <section aria-labelledby="contract-invoices" className="max-w-4xl">
            <h2 id="contract-invoices" className="mb-2 text-lg font-bold text-ink">
              {ti("title")}
            </h2>
            <Table caption={ti("title")}>
              <thead>
                <tr>
                  <Th>{tq("schedule.label")}</Th>
                  <Th>{tq("schedule.amount")}</Th>
                  {INVOICE_KINDS.map((kind) => (
                    <Th key={kind}>{ti(`kinds.${kind}`)}</Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {milestones.map((m) => (
                  <tr key={m.index}>
                    <Td>{m.percent === null ? m.label : `${m.label} (${m.percent}%)`}</Td>
                    <Td>{money(m.amountMinor)}</Td>
                    {INVOICE_KINDS.map((kind) => {
                      const raised = invoices.find(
                        (x) =>
                          x.milestone === m.index &&
                          x.kind === kind &&
                          x.status !== "cancelled" &&
                          x.status !== "credited",
                      );
                      return (
                        <Td key={kind}>
                          {raised ? (
                            <span className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/t/${slug}/invoices/${raised.id}`}
                                className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                              >
                                {raised.number ?? ti(`draftOf.${kind}`)}
                              </Link>
                              <Badge tone={INVOICE_STATUS_TONE[raised.status]}>
                                {ti(`statuses.${raised.status}`)}
                              </Badge>
                            </span>
                          ) : raises && m.amountMinor > 0 ? (
                            <ActionForm action={raiseInvoice} messages={invoiceMessages}>
                              <input type="hidden" name="slug" value={slug} />
                              <input type="hidden" name="contractId" value={contract.id} />
                              <input type="hidden" name="milestone" value={m.index} />
                              <input type="hidden" name="kind" value={kind} />
                              <button
                                type="submit"
                                className={buttonClass("secondary", "min-h-9 px-3 text-sm")}
                                aria-label={ti(`raiseFor.${kind}`, { name: m.label })}
                              >
                                {ti("raise")}
                              </button>
                            </ActionForm>
                          ) : (
                            <span className="text-muted">{ti("notRaised")}</span>
                          )}
                        </Td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </Table>
          </section>
        ) : null}

        {changes ? (
          <ChangeOrders
            slug={slug}
            contractId={contract.id}
            currency={contract.currency}
            timezone={contract.timezone}
            today={today}
            clientName={project.client.name}
            locale={locale}
            {...(from ? { from: { id: from.id, number: from.number, title: from.title } } : {})}
            list={changes}
          />
        ) : null}

        {contract.status === "cancelled" ? null : (
          <div className="max-w-3xl">
            <ContractPdf
              // Starts afresh when the contract moves on: what is printed is then another document.
              key={contract.status}
              slug={slug}
              contractId={contract.id}
              draft={contract.status === "draft"}
            />
          </div>
        )}

        {can("send") || can("sign") || can("release") ? (
          <Card aria-labelledby="contract-steps" className="max-w-3xl">
            <h2 id="contract-steps" className="mb-3 text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            <div className="flex flex-col gap-6">
              {can("send") ? (
                <ActionForm action={sendContract} messages={messages} className="flex flex-col gap-2">
                  {hidden}
                  <p className="text-ink-soft">{t("steps.sendNote")}</p>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.send")}
                    </button>
                  </div>
                </ActionForm>
              ) : null}
              {can("release") ? (
                <ActionForm action={releaseRetention} messages={messages} className="flex flex-col gap-2">
                  {hidden}
                  <h3 className="font-semibold text-ink">{t("steps.releaseTitle")}</h3>
                  <p className="text-ink-soft">
                    {t("steps.releaseIntro", { percent: contract.retentionPercent.replace(/\.?0+$/, "") })}
                  </p>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.release")}
                    </button>
                  </div>
                </ActionForm>
              ) : null}
              {can("sign") ? (
                <ActionForm action={signContract} messages={messages} className="flex flex-col gap-3">
                  {hidden}
                  <h3 className="font-semibold text-ink">{t("steps.signTitle")}</h3>
                  <p className="text-ink-soft">{t("steps.signNote")}</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label={t("steps.signedBy")} htmlFor="contract-signed-by">
                      <input
                        id="contract-signed-by"
                        name="signedByName"
                        required
                        maxLength={200}
                        defaultValue={project.client.name}
                        autoComplete="off"
                        className={inputClass}
                      />
                    </Field>
                    <Field label={t("steps.signedOn")} htmlFor="contract-signed-on">
                      <input
                        id="contract-signed-on"
                        name="signedOn"
                        type="date"
                        required
                        max={today}
                        defaultValue={today}
                        className={inputClass}
                      />
                    </Field>
                    <button type="submit" className={buttonClass("primary")}>
                      {t("steps.sign")}
                    </button>
                  </div>
                </ActionForm>
              ) : null}
            </div>
          </Card>
        ) : null}
      </div>

      {can("edit") ? (
        <details className="mt-7 max-w-4xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
            {t("wording.change")}
          </summary>
          <div className="mt-4">
            <ContractWordingEditor
              content={contract.document}
              clauses={library.map((clause) => ({ id: clause.id, title: clause.title, body: clause.body }))}
              fields={contract.mergeFields}
              save={saveWording}
              signInTo={returnTo}
            />
          </div>
        </details>
      ) : null}
      {can("edit") ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
            {t("steps.editTitle")}
          </summary>
          <ActionForm
            key={`${contract.title ?? ""}|${contract.retentionPercent}`}
            action={saveContract}
            messages={messages}
            className="mt-4 flex flex-col gap-3"
          >
            {hidden}
            <Field label={t("steps.contractTitle")} htmlFor="contract-title">
              <input
                id="contract-title"
                name="title"
                maxLength={200}
                defaultValue={contract.title ?? ""}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <Field label={t("steps.retention")} htmlFor="contract-retention">
              <input
                id="contract-retention"
                name="retentionPercent"
                inputMode="decimal"
                required
                maxLength={6}
                defaultValue={contract.retentionPercent.replace(/\.?0+$/, "") || "0"}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <div>
              <button type="submit" className={buttonClass("secondary")}>
                {t("steps.save")}
              </button>
            </div>
          </ActionForm>
        </details>
      ) : null}
      {can("cancel") ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
            {t("steps.cancelTitle")}
          </summary>
          <p className="mt-3 text-ink-soft">{t("steps.cancelIntro")}</p>
          <ActionForm action={cancelContract} messages={messages} className="mt-4 flex flex-col gap-3">
            {hidden}
            <Field label={t("steps.reason")} htmlFor="contract-cancel-reason">
              <textarea
                id="contract-cancel-reason"
                name="reason"
                required
                rows={2}
                maxLength={1000}
                className={`${inputClass} py-2`}
              />
            </Field>
            <div>
              <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                {t("steps.cancel")}
              </button>
            </div>
          </ActionForm>
        </details>
      ) : null}
      {can("delete") ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
            {t("steps.deleteTitle")}
          </summary>
          <p className="mt-3 text-ink-soft">{t("steps.deleteIntro")}</p>
          <form action={deleteContract} className="mt-4">
            {hidden}
            <input type="hidden" name="quoteId" value={contract.quoteId} />
            <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
              {t("steps.delete")}
            </button>
          </form>
        </details>
      ) : null}
    </>
  );
}
