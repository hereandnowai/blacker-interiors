import { formatMoney, INTL_TAG, parseMoneyToMinor, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { BillingPdfButton } from "@/components/billing-pdf-button";
import { removeChangeOrder, saveChangeOrder, signChangeOrder } from "@/lib/change-order-actions";
import { CHANGE_ORDER_SPARE_LINES, type ChangeOrder, type ChangeOrderList } from "@/lib/change-orders";

const ERRORS = [
  "title",
  "line_incomplete",
  "amount",
  "lines_none",
  "too_many_decimals",
  "amount_invalid",
  "signed_by",
  "signed_on",
  "signed_in_future",
  "over_invoiced",
  "change_order_wrong_state",
  "change_request_decided",
  "contract_not_signed",
  "generic",
] as const;

/**
 * A signed contract's change orders (PRD M9; Phase 4 S8): what was added to the contract or taken off it after
 * signing. A change order is written as lines with an amount each; the API works out what it does to the
 * contract's value with the contract's own tax, and nothing is added up here. Recording that the client agreed is
 * what changes the value.
 */
export async function ChangeOrders({
  slug,
  contractId,
  currency,
  timezone,
  today,
  clientName,
  locale,
  list,
  from,
}: {
  slug: string;
  contractId: string;
  currency: string;
  timezone: string;
  /** "Today" on the workspace's calendar. */
  today: string;
  /** Who usually agrees for the client: offered as the name to record. */
  clientName: string;
  locale: Locale;
  list: ChangeOrderList;
  /** The change request a new change order is written for, when the page was opened from one (Phase 5 S8). */
  from?: { id: string; number: number; title: string };
}) {
  const t = await getTranslations("changeOrders");
  const tq = await getTranslations("quotes");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const money = (minor: number): string => formatMoney(minor, currency, locale);
  /** A change is written with its sign: what it adds starts with a plus. */
  const signed = (minor: number): string => `${minor > 0 ? "+" : ""}${money(minor)}`;
  const typed = (amount: string): string => {
    const minor = parseMoneyToMinor(amount, currency);
    return minor === null ? amount : money(minor);
  };
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: timezone });
  const hidden = (order?: ChangeOrder) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="contractId" value={contractId} />
      {order ? <input type="hidden" name="id" value={order.id} /> : null}
    </>
  );

  /** The form a change order is written with: what it is about, and its lines. Empty lines are left out. */
  const form = (order?: ChangeOrder) => {
    const key = order?.id ?? "new";
    const rows = [
      ...(order?.lines ?? []),
      ...Array.from({ length: CHANGE_ORDER_SPARE_LINES }, () => ({
        description: "",
        amount: "",
        effect: "add" as const,
      })),
    ];
    return (
      <ActionForm
        // Starts afresh with what was saved; keeps what was typed when it was refused.
        key={JSON.stringify(order?.lines ?? [])}
        action={saveChangeOrder}
        messages={messages}
        className="mt-3 flex flex-col gap-3"
      >
        {hidden(order)}
        {!order && from ? (
          <>
            <input type="hidden" name="changeRequestId" value={from.id} />
            <p role="note" className="rounded-lg border border-line bg-tint p-3 text-ink">
              {t("fromRequest", { number: from.number, title: from.title })}
            </p>
          </>
        ) : null}
        <Field label={t("fields.title")} htmlFor={`change-${key}-title`}>
          <input
            id={`change-${key}-title`}
            name="title"
            required
            maxLength={200}
            defaultValue={order?.title ?? from?.title ?? ""}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold text-ink">{t("fields.lines")}</legend>
          <p className="text-sm text-ink-soft">{t("fields.linesNote")}</p>
          {rows.map((row, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input
                name="description"
                maxLength={300}
                defaultValue={row.description}
                autoComplete="off"
                aria-label={t("fields.what", { n: i + 1 })}
                placeholder={t("fields.whatHint")}
                className={`${inputClass} min-w-48 flex-1`}
              />
              <input
                name="amount"
                inputMode="decimal"
                maxLength={18}
                defaultValue={row.amount}
                autoComplete="off"
                dir="ltr"
                aria-label={t("fields.amount", { n: i + 1, currency })}
                placeholder={currency}
                className={`${inputClass} w-36`}
              />
              <select
                name="effect"
                defaultValue={row.effect}
                aria-label={t("fields.effect", { n: i + 1 })}
                className={`${inputClass} w-40`}
              >
                <option value="add">{t("effects.add")}</option>
                <option value="remove">{t("effects.remove")}</option>
              </select>
            </div>
          ))}
        </fieldset>
        <div>
          <button type="submit" className={buttonClass("primary")}>
            {order ? t("save") : t("add")}
          </button>
        </div>
      </ActionForm>
    );
  };

  return (
    <section id="change-orders" aria-labelledby="contract-changes" className="max-w-4xl">
      <h2 id="contract-changes" className="mb-2 text-lg font-bold text-ink">
        {t("title")}
      </h2>
      <p className="mb-3 text-ink-soft">{t("intro")}</p>
      {list.items.length === 0 ? <p className="mb-3 text-muted">{t("none")}</p> : null}
      <ul className="flex flex-col gap-4">
        {list.items.map((order) => (
          <li key={order.id}>
            <Card aria-labelledby={`change-${order.id}`} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 id={`change-${order.id}`} className="font-bold text-ink">
                  <bdi dir="ltr">{order.number}</bdi>: {order.title}
                </h3>
                <Badge tone={order.status === "signed" ? "good" : "neutral"}>
                  {t(`statuses.${order.status}`)}
                </Badge>
                <span className="ms-auto font-bold text-ink">
                  <bdi dir="ltr">{signed(order.totalMinor)}</bdi>
                </span>
              </div>
              <ul className="flex flex-col">
                {order.lines.map((line, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap justify-between gap-x-4 border-t border-line py-2 text-ink first:border-t-0"
                  >
                    <span>
                      <span className="text-sm text-muted">{t(`effects.${line.effect}`)}: </span>
                      {line.description}
                    </span>
                    <bdi dir="ltr">{typed(line.amount)}</bdi>
                  </li>
                ))}
              </ul>
              <dl className="flex max-w-xl flex-col gap-1">
                {[
                  [t("taxable"), signed(order.amounts.taxableMinor)] as const,
                  ...order.amounts.groups.flatMap((g) =>
                    g.components.map(
                      (c) =>
                        [
                          `${tq.has(`taxNames.${c.name}`) ? tq(`taxNames.${c.name}`) : c.name} ${c.rate}%`,
                          signed(c.amountMinor),
                        ] as const,
                    ),
                  ),
                  [t("change"), signed(order.totalMinor)] as const,
                  [
                    t(order.status === "signed" ? "before" : "beforeNow"),
                    money(order.valueBeforeMinor),
                  ] as const,
                  [
                    t(order.status === "signed" ? "after" : "afterIfAgreed"),
                    money(order.valueAfterMinor),
                  ] as const,
                ].map(([label, value], i) => (
                  <div key={i} className="flex justify-between gap-4 text-ink">
                    <dt>{label}</dt>
                    <dd>
                      <bdi dir="ltr">{value}</bdi>
                    </dd>
                  </div>
                ))}
              </dl>
              {order.history.signedAt ? (
                <p className="text-ink-soft">
                  {t("agreedBy", {
                    name: order.history.signedByName ?? "",
                    date: when.format(new Date(order.history.signedAt)),
                    user: order.history.signedRecordedBy ?? t("someone"),
                  })}
                </p>
              ) : null}
              <div>
                <BillingPdfButton
                  slug={slug}
                  kind="change_order"
                  id={order.id}
                  returnTo={`/t/${slug}/contracts/${contractId}`}
                  label={t("pdf")}
                  name={t("pdfNamed", { number: order.number })}
                />
              </div>
              {order.actions.includes("sign") ? (
                <details>
                  <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                    {t("sign.title", { number: order.number })}
                  </summary>
                  <ActionForm
                    action={signChangeOrder}
                    messages={messages}
                    className="mt-3 flex flex-col gap-3"
                  >
                    {hidden(order)}
                    <p className="text-ink-soft">{t("sign.note")}</p>
                    <div className="flex flex-wrap items-end gap-3">
                      <Field label={t("sign.by")} htmlFor={`change-${order.id}-by`}>
                        <input
                          id={`change-${order.id}-by`}
                          name="signedByName"
                          required
                          maxLength={200}
                          defaultValue={clientName}
                          autoComplete="off"
                          className={inputClass}
                        />
                      </Field>
                      <Field label={t("sign.on")} htmlFor={`change-${order.id}-on`}>
                        <input
                          id={`change-${order.id}-on`}
                          name="signedOn"
                          type="date"
                          required
                          max={today}
                          defaultValue={today}
                          className={inputClass}
                        />
                      </Field>
                      <button type="submit" className={buttonClass("primary")}>
                        {t("sign.submit")}
                      </button>
                    </div>
                  </ActionForm>
                </details>
              ) : null}
              {order.actions.includes("edit") ? (
                <details>
                  <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                    {t("edit", { number: order.number })}
                  </summary>
                  {form(order)}
                </details>
              ) : null}
              {order.actions.includes("delete") ? (
                <form action={removeChangeOrder}>
                  {hidden(order)}
                  <button
                    type="submit"
                    className={buttonClass("secondary", "min-h-9 px-3 text-sm")}
                    aria-label={t("removeNamed", { number: order.number })}
                  >
                    {t("remove")}
                  </button>
                </form>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
      {list.canAdd ? (
        <details open={from !== undefined} className="mt-4 rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
            {t("addTitle")}
          </summary>
          {form()}
        </details>
      ) : null}
    </section>
  );
}
