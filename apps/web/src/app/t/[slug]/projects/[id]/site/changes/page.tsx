import { randomUUID } from "node:crypto";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { declineChangeRequest, raiseChangeRequest, reopenChangeRequest } from "@/lib/site-request-actions";
import { CHANGE_REQUEST_ERRORS, CHANGE_REQUEST_SOURCES, type ChangeRequestList } from "@/lib/site-requests";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("changeRequests"))("title") };
}

const TONE = { open: "warn", converted: "good", declined: "neutral" } as const;

/**
 * A project's change requests (PRD M13; P5-Q17): changes the client or the site asks for, written down by anyone
 * on the project. Whoever writes contracts takes one up by writing a change order for it on the contract (where
 * it is priced and the client agrees), or declines it with the reason.
 */
export default async function ChangeRequestsPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const site = `/t/${slug}/projects/${id}/site`;
  const base = `${site}/changes`;
  const t = await getTranslations("changeRequests");
  const me = await getMe(slug, base);
  if (!me.permissions.includes("site.read")) forbidden();
  const list = await apiFetch<ChangeRequestList>(`/projects/${encodeURIComponent(id)}/change-requests`, {
    tenant: slug,
    returnTo: base,
  });
  const messages: Record<string, string> = {};
  for (const key of CHANGE_REQUEST_ERRORS) messages[key] = t(`errors.${key}`);
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={list.project.id} />
    </>
  );

  return (
    <>
      <Link
        href={site}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToSite")}
      </Link>
      <PageHeader title={t("title")} description={list.project.name} />
      <div className="flex max-w-3xl flex-col gap-6">
        {list.items.length === 0 ? <p className="text-muted">{t("empty")}</p> : null}
        <ul className="flex flex-col gap-4">
          {list.items.map((request) => (
            <li key={request.id}>
              <Card aria-labelledby={`request-${request.id}`} className="flex flex-col gap-2">
                <h2
                  id={`request-${request.id}`}
                  className="flex flex-wrap items-center gap-2 font-bold text-ink"
                >
                  {t("numbered", { number: request.number })}: {request.title}
                  <Badge tone={TONE[request.status]}>{t(`statuses.${request.status}`)}</Badge>
                </h2>
                {request.details ? <p className="whitespace-pre-line text-ink">{request.details}</p> : null}
                <p className="text-sm text-muted">
                  {t(`askedBy.${request.askedBy}`)}
                  {request.raisedBy ? ` · ${t("raisedBy", { name: request.raisedBy })}` : ""}
                </p>
                {request.changeOrder ? (
                  <p className="text-ink">
                    {t("takenUp")}{" "}
                    {me.permissions.includes("contracts.read") ? (
                      <Link
                        href={`/t/${slug}/contracts/${request.changeOrder.contractId}`}
                        className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}
                      >
                        <bdi dir="ltr">{request.changeOrder.number}</bdi>
                      </Link>
                    ) : (
                      <bdi dir="ltr">{request.changeOrder.number}</bdi>
                    )}
                  </p>
                ) : null}
                {request.declineReason ? (
                  <p className="text-ink">{t("declinedBecause", { reason: request.declineReason })}</p>
                ) : null}
                {request.actions.includes("convert") ? (
                  list.contracts.length === 0 ? (
                    <p className="text-sm text-ink-soft">{t("noContract")}</p>
                  ) : (
                    <p className="flex flex-wrap gap-3">
                      {list.contracts.map((contract) => (
                        <Link
                          key={contract.id}
                          href={`/t/${slug}/contracts/${contract.id}?changeRequest=${request.id}#change-orders`}
                          className={buttonClass("secondary")}
                        >
                          {t("write", { contract: contract.number })}
                        </Link>
                      ))}
                    </p>
                  )
                ) : null}
                {request.actions.includes("decline") ? (
                  <details>
                    <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                      {t("decline")}
                    </summary>
                    <ActionForm
                      action={declineChangeRequest}
                      messages={messages}
                      className="mt-3 flex flex-wrap items-end gap-3"
                    >
                      {hidden}
                      <input type="hidden" name="requestId" value={request.id} />
                      <Field label={t("declineReason")} htmlFor={`decline-${request.id}`}>
                        <input
                          id={`decline-${request.id}`}
                          name="reason"
                          required
                          maxLength={1000}
                          autoComplete="off"
                          className={`${inputClass} w-72 max-w-full`}
                        />
                      </Field>
                      <button type="submit" className={buttonClass("secondary")}>
                        {t("declineYes")}
                      </button>
                    </ActionForm>
                  </details>
                ) : null}
                {request.actions.includes("reopen") ? (
                  <ActionForm action={reopenChangeRequest} messages={messages}>
                    {hidden}
                    <input type="hidden" name="requestId" value={request.id} />
                    <button
                      type="submit"
                      aria-label={t("reopenNamed", { number: request.number })}
                      className={buttonClass("secondary")}
                    >
                      {t("reopen")}
                    </button>
                  </ActionForm>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>

        <Card aria-labelledby="request-raise">
          <h2 id="request-raise" className="mb-3 text-lg font-bold text-ink">
            {t("raise.title")}
          </h2>
          <ActionForm
            key={String(list.items.length)}
            action={raiseChangeRequest}
            messages={messages}
            className="flex flex-col gap-3"
          >
            {hidden}
            <input type="hidden" name="newId" value={randomUUID()} />
            <Field label={t("raise.what")} htmlFor="request-title">
              <input
                id="request-title"
                name="title"
                required
                maxLength={200}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <Field label={t("raise.details")} htmlFor="request-details">
              <textarea
                id="request-details"
                name="details"
                rows={2}
                maxLength={2000}
                className={inputClass}
              />
            </Field>
            <Field label={t("raise.askedBy")} htmlFor="request-asked-by">
              <select
                id="request-asked-by"
                name="askedBy"
                defaultValue="client"
                className={`${inputClass} w-56`}
              >
                {CHANGE_REQUEST_SOURCES.map((source) => (
                  <option key={source} value={source}>
                    {t(`sources.${source}`)}
                  </option>
                ))}
              </select>
            </Field>
            <div>
              <button type="submit" className={buttonClass("primary")}>
                {t("raise.submit")}
              </button>
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
