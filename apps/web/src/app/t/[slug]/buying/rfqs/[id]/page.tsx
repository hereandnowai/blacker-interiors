import { formatMoney, INTL_TAG, minorToInput, type Locale } from "@designos/i18n";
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
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { ORDER_STATUS_TONE } from "@/lib/orders";
import {
  askVendor,
  closeRfq,
  orderFromAnswer,
  removeRfq,
  reopenRfq,
  saveAnswer,
  unaskVendor,
} from "@/lib/rfq-actions";
import type { Rfq, RfqAsked } from "@/lib/rfqs";
import type { Vendor } from "@/lib/vendors";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("rfqs"))("title") };
}

const ERRORS = [
  "date",
  "vendor",
  "vendor_off",
  "no_such_vendor",
  "no_such_line",
  "already_asked",
  "price",
  "packSize",
  "leadDays",
  "prices_none",
  "rfq_closed",
  "rfq_open",
  "rfq_answer_in_use",
  "rfq_in_use",
  "rfq_no_prices",
  "rfq_answer_invalid",
  "purchase_order_invalid",
  "generic",
] as const;

const TONE: Record<RfqAsked["status"], "neutral" | "good" | "bad"> = {
  asked: "neutral",
  answered: "good",
  declined: "bad",
};

/**
 * One request for prices (PRD M11): what is needed, who was asked, and the answers side by side. Every figure
 * comes from the API, which has it from the engine: an answer is worked out for what is needed (whole packs that
 * cover it, at the vendor's price, before tax); nothing is added up or compared here. A purchase order is made
 * from the answer that is taken, as a draft.
 */
export default async function RfqPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const base = `/t/${slug}/buying/rfqs`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("rfqs");
  const to = await getTranslations("orders");
  const tc = await getTranslations("catalog");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("purchases.read")) forbidden();
  const rfq = await apiFetch<Rfq>(`/rfqs/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  const can = (step: Rfq["actions"][number]): boolean => rfq.actions.includes(step);
  const asked = new Set(rfq.vendors.map((one) => one.vendor.id));
  const others =
    can("ask") && me.permissions.includes("vendors.read")
      ? (
          await apiFetch<{ items: Vendor[] }>("/vendors?show=active", { tenant: slug, returnTo })
        ).items.filter((v) => !asked.has(v.id))
      : [];
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const money = (minor: number): string => formatMoney(minor, rfq.currency, locale);
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string =>
    iso ? day.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : "";
  const priced = rfq.vendors.filter((one) => one.totalMinor !== null);
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={rfq.id} />
    </>
  );
  const facts: [string, string][] = [
    ...(rfq.project ? ([[t("fields.project"), rfq.project.name]] as [string, string][]) : []),
    ...(rfq.neededBy ? ([[t("fields.neededBy"), date(rfq.neededBy)]] as [string, string][]) : []),
    [t("created"), date(rfq.createdAt)],
    ...(rfq.notes ? ([[t("fields.notes"), rfq.notes]] as [string, string][]) : []),
  ];

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={rfq.number}
        description={t("answered", { answered: rfq.answeredCount, asked: rfq.vendorCount })}
      />
      <p className="mb-6">
        <Badge tone={rfq.status === "open" ? "warn" : "neutral"}>{t(`statuses.${rfq.status}`)}</Badge>
      </p>
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="rfq-facts" className="max-w-3xl">
          <h2 id="rfq-facts" className="mb-2 text-lg font-bold text-ink">
            {t("details")}
          </h2>
          <dl className="flex flex-col gap-1">
            {facts.map(([label, value]) => (
              <div key={label} className="flex flex-wrap gap-x-4 text-ink">
                <dt className="w-44 text-ink-soft">{label}</dt>
                <dd className="min-w-0 flex-1 whitespace-pre-line">{value}</dd>
              </div>
            ))}
          </dl>
          {rfq.project && me.permissions.includes("projects.read") ? (
            <p className="mt-2">
              <Link
                href={`/t/${slug}/projects/${rfq.project.id}`}
                className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
              >
                {t("openProject")}
              </Link>
            </p>
          ) : null}
        </Card>

        <section aria-labelledby="rfq-lines" className="max-w-3xl">
          <h2 id="rfq-lines" className="mb-2 text-lg font-bold text-ink">
            {t("fields.lines")}
          </h2>
          <Table caption={t("fields.lines")}>
            <thead>
              <tr>
                <Th>{t("item")}</Th>
                <Th>{t("needed")}</Th>
              </tr>
            </thead>
            <tbody>
              {rfq.lines.map((line) => (
                <tr key={line.id}>
                  <Td>
                    <span className="font-semibold text-ink">{line.description}</span>
                  </Td>
                  <Td>
                    {line.quantity} {unit(line.unit)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>

        {priced.length > 0 ? (
          <section aria-labelledby="rfq-compare">
            <h2 id="rfq-compare" className="mb-1 text-lg font-bold text-ink">
              {t("compare.title")}
            </h2>
            <p className="mb-2 max-w-3xl text-ink-soft">{t("compare.intro")}</p>
            <Table caption={t("compare.title")}>
              <thead>
                <tr>
                  <Th>{t("item")}</Th>
                  {priced.map((one) => (
                    <Th key={one.id}>{one.vendor.name}</Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rfq.lines.map((line) => (
                  <tr key={line.id}>
                    <th
                      scope="row"
                      className="border-b border-line px-4 py-3 text-start align-top font-semibold text-ink"
                    >
                      {line.description}
                      <span className="block text-sm font-normal text-muted">
                        {line.quantity} {unit(line.unit)}
                      </span>
                    </th>
                    {priced.map((one) => {
                      const offer = one.offers.find((o) => o.lineId === line.id);
                      return (
                        <Td key={one.id}>
                          {offer ? (
                            <>
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-ink">{money(offer.amountMinor)}</span>
                                {offer.lowest && priced.length > 1 ? (
                                  <Badge tone="good">{t("compare.lowest")}</Badge>
                                ) : null}
                              </span>
                              <span className="block text-sm text-muted">
                                {t("compare.packs", {
                                  packs: Number(offer.packs),
                                  price: money(offer.priceMinor),
                                })}
                              </span>
                              <span className="block text-sm text-muted">
                                {offer.packLabel ?? `${offer.packSize} ${unit(line.unit)}`}
                              </span>
                            </>
                          ) : (
                            <span className="text-muted">{t("compare.notPriced")}</span>
                          )}
                        </Td>
                      );
                    })}
                  </tr>
                ))}
                <tr>
                  <th
                    scope="row"
                    className="border-b border-line px-4 py-3 text-start align-top font-bold text-ink"
                  >
                    {t("compare.total")}
                  </th>
                  {priced.map((one) => (
                    <Td key={one.id}>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-ink">{money(one.totalMinor ?? 0)}</span>
                        {one.cheapest && priced.length > 1 ? (
                          <Badge tone="good">{t("compare.cheapest")}</Badge>
                        ) : null}
                        {one.complete ? null : <Badge tone="warn">{t("compare.partial")}</Badge>}
                      </span>
                    </Td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="px-4 py-3 text-start align-top font-semibold text-ink">
                    {t("compare.leadTime")}
                  </th>
                  {priced.map((one) => (
                    <td key={one.id} className="px-4 py-3 text-start align-top text-ink">
                      {one.leadDays === null ? "" : t("compare.days", { days: one.leadDays })}
                    </td>
                  ))}
                </tr>
              </tbody>
            </Table>
          </section>
        ) : null}

        <section aria-labelledby="rfq-asked" className="max-w-4xl">
          <h2 id="rfq-asked" className="mb-2 text-lg font-bold text-ink">
            {t("asked.title")}
          </h2>
          {rfq.vendors.length === 0 ? <p className="text-muted">{t("asked.none")}</p> : null}
          <ul className="flex flex-col gap-4">
            {rfq.vendors.map((one) => {
              const answerable = can("answer") && (one.order === null || one.order.status === "cancelled");
              return (
                <li key={one.id}>
                  <Card aria-labelledby={`asked-${one.id}`} className="flex flex-col gap-3">
                    <h3
                      id={`asked-${one.id}`}
                      className="flex flex-wrap items-center gap-2 font-bold text-ink"
                    >
                      {one.vendor.name}
                      <Badge tone={TONE[one.status]}>{t(`asked.statuses.${one.status}`)}</Badge>
                    </h3>
                    {one.status !== "asked" ? (
                      <p className="text-ink-soft">
                        {[
                          one.answeredOn ? t("asked.answeredOn", { date: date(one.answeredOn) }) : null,
                          one.note,
                        ]
                          .filter((part): part is string => !!part)
                          .join(" · ")}
                      </p>
                    ) : null}
                    {one.order ? (
                      <p className="flex flex-wrap items-center gap-2 text-ink">
                        {t("asked.order")}:
                        <Link
                          href={`/t/${slug}/buying/orders/${one.order.id}`}
                          className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}
                        >
                          {one.order.number ? <bdi dir="ltr">{one.order.number}</bdi> : t("asked.draftOrder")}
                        </Link>
                        <Badge tone={ORDER_STATUS_TONE[one.order.status]}>
                          {to(`statuses.${one.order.status}`)}
                        </Badge>
                      </p>
                    ) : null}
                    {one.canOrder ? (
                      <ActionForm action={orderFromAnswer} messages={messages}>
                        {hidden}
                        <input type="hidden" name="askedId" value={one.id} />
                        <button
                          type="submit"
                          aria-label={t("asked.makeOrderFor", { vendor: one.vendor.name })}
                          className={buttonClass("primary")}
                        >
                          {t("asked.makeOrder")}
                        </button>
                      </ActionForm>
                    ) : null}
                    {answerable ? (
                      <details>
                        <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                          {t(one.status === "asked" ? "asked.record" : "asked.change")}
                        </summary>
                        <ActionForm
                          // Starts afresh with what was saved; keeps what was typed when it was refused.
                          key={JSON.stringify([
                            one.status,
                            one.offers,
                            one.leadDays,
                            one.note,
                            one.answeredOn,
                          ])}
                          action={saveAnswer}
                          messages={messages}
                          className="mt-3 flex flex-col gap-3"
                        >
                          {hidden}
                          <input type="hidden" name="askedId" value={one.id} />
                          <input type="hidden" name="currency" value={rfq.currency} />
                          <p className="text-sm text-ink-soft">
                            {t("answer.intro", { currency: rfq.currency })}
                          </p>
                          {rfq.lines.map((line) => {
                            const offer = one.offers.find((o) => o.lineId === line.id);
                            return (
                              <div
                                key={line.id}
                                className="flex flex-wrap items-center gap-2 border-t border-line pt-2"
                              >
                                <input type="hidden" name="lineId" value={line.id} />
                                <span className="min-w-48 flex-1 text-ink">
                                  {line.description}
                                  <span className="block text-sm text-muted">
                                    {line.quantity} {unit(line.unit)}
                                  </span>
                                </span>
                                <input
                                  name="price"
                                  inputMode="decimal"
                                  maxLength={18}
                                  defaultValue={offer ? minorToInput(offer.priceMinor, rfq.currency) : ""}
                                  autoComplete="off"
                                  dir="ltr"
                                  aria-label={t("answer.priceOf", {
                                    item: line.description,
                                    currency: rfq.currency,
                                  })}
                                  placeholder={t("answer.priceHint")}
                                  className={`${inputClass} w-40`}
                                />
                                <input
                                  name="packSize"
                                  inputMode="decimal"
                                  maxLength={13}
                                  defaultValue={offer && offer.packSize !== "1" ? offer.packSize : ""}
                                  autoComplete="off"
                                  dir="ltr"
                                  aria-label={t("answer.packSizeOf", { item: line.description })}
                                  placeholder={t("answer.packSizeHint")}
                                  className={`${inputClass} w-32`}
                                />
                                <input
                                  name="packLabel"
                                  maxLength={60}
                                  defaultValue={offer?.packLabel ?? ""}
                                  autoComplete="off"
                                  aria-label={t("answer.packLabelOf", { item: line.description })}
                                  placeholder={t("answer.packLabelHint")}
                                  className={`${inputClass} w-44`}
                                />
                              </div>
                            );
                          })}
                          <div className="flex flex-wrap gap-3">
                            <Field label={t("answer.answeredOn")} htmlFor={`answered-on-${one.id}`}>
                              <input
                                id={`answered-on-${one.id}`}
                                name="answeredOn"
                                type="date"
                                defaultValue={one.answeredOn ?? ""}
                                className={inputClass}
                              />
                            </Field>
                            <Field label={t("answer.leadDays")} htmlFor={`lead-days-${one.id}`}>
                              <input
                                id={`lead-days-${one.id}`}
                                name="leadDays"
                                inputMode="numeric"
                                maxLength={3}
                                defaultValue={one.leadDays === null ? "" : String(one.leadDays)}
                                autoComplete="off"
                                dir="ltr"
                                className={`${inputClass} w-32`}
                              />
                            </Field>
                            <Field label={t("answer.note")} htmlFor={`answer-note-${one.id}`}>
                              <input
                                id={`answer-note-${one.id}`}
                                name="note"
                                maxLength={1000}
                                defaultValue={one.note ?? ""}
                                autoComplete="off"
                                className={inputClass}
                              />
                            </Field>
                          </div>
                          <label className="flex min-h-11 items-center gap-2 text-ink">
                            <input
                              type="checkbox"
                              name="declined"
                              defaultChecked={one.status === "declined"}
                              className="size-5"
                            />
                            {t("answer.declined")}
                          </label>
                          <div>
                            <button type="submit" className={buttonClass("secondary")}>
                              {t("answer.save")}
                            </button>
                          </div>
                        </ActionForm>
                      </details>
                    ) : null}
                    {me.permissions.includes("vendors.read") ? (
                      <p>
                        <Link
                          href={`/t/${slug}/buying/vendors/${one.vendor.id}`}
                          className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
                        >
                          {t("asked.openVendor")}
                        </Link>
                      </p>
                    ) : null}
                    {can("ask") && one.order === null ? (
                      <ActionForm action={unaskVendor} messages={messages}>
                        {hidden}
                        <input type="hidden" name="askedId" value={one.id} />
                        <button
                          type="submit"
                          aria-label={t("asked.removeFor", { vendor: one.vendor.name })}
                          className={buttonClass("ghost")}
                        >
                          {t("asked.remove")}
                        </button>
                      </ActionForm>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>

        {others.length > 0 ? (
          <Card aria-labelledby="rfq-add" className="max-w-3xl">
            <h2 id="rfq-add" className="mb-2 text-lg font-bold text-ink">
              {t("add.title")}
            </h2>
            <ActionForm
              key={String(rfq.vendors.length)}
              action={askVendor}
              messages={messages}
              className="flex flex-wrap items-end gap-3"
            >
              {hidden}
              <Field label={t("add.vendor")} htmlFor="rfq-add-vendor">
                <select id="rfq-add-vendor" name="vendorId" required defaultValue="" className={inputClass}>
                  <option value="" disabled>
                    {t("add.choose")}
                  </option>
                  {others.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </Field>
              <button type="submit" className={buttonClass("secondary")}>
                {t("add.submit")}
              </button>
            </ActionForm>
          </Card>
        ) : null}

        {can("close") || can("reopen") || can("delete") ? (
          <Card aria-labelledby="rfq-steps" className="flex max-w-3xl flex-col gap-3">
            <h2 id="rfq-steps" className="text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            {can("close") ? (
              <ActionForm action={closeRfq} messages={messages} className="flex flex-col gap-2">
                {hidden}
                <p className="text-ink-soft">{t("steps.closeHint")}</p>
                <div>
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("steps.close")}
                  </button>
                </div>
              </ActionForm>
            ) : null}
            {can("reopen") ? (
              <ActionForm action={reopenRfq} messages={messages}>
                {hidden}
                <button type="submit" className={buttonClass("secondary")}>
                  {t("steps.reopen")}
                </button>
              </ActionForm>
            ) : null}
            {can("delete") ? (
              <details>
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.delete")}
                </summary>
                <form action={removeRfq} className="mt-3 flex flex-col gap-2">
                  {hidden}
                  <p className="text-ink-soft">{t("steps.deleteIntro")}</p>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.deleteYes")}
                    </button>
                  </div>
                </form>
              </details>
            ) : null}
          </Card>
        ) : null}
      </div>
    </>
  );
}
