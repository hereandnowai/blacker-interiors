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
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { BillingPdfButton } from "@/components/billing-pdf-button";
import { OrderForm } from "@/components/order-form";
import { apiFetch, getMe } from "@/lib/api";
import {
  cancelOrder,
  placeOrder,
  removeOrder,
  requestOrderApproval,
  sendOrderBack,
} from "@/lib/order-actions";
import { orderFormData } from "@/lib/order-form-data";
import { ORDER_STATUS_TONE, type Order } from "@/lib/orders";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("orders"))("title") };
}

const ERRORS = [
  "note",
  "reason",
  "needs_approval",
  "not_allowed",
  "purchase_order_wrong_state",
  "generic",
] as const;

/**
 * One purchase order (PRD M11): who it is ordered from, its lines by the pack, and what it comes to with tax.
 * Every figure comes from the API, which has it from the engine; nothing is added up here. What can be done next
 * (place it, send it for approval, approve it or send it back, cancel, change, remove) is offered as the API
 * allows it.
 */
export default async function OrderPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const base = `/t/${slug}/buying/orders`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("orders");
  const tc = await getTranslations("catalog");
  const tq = await getTranslations("quotes");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("purchases.read")) forbidden();
  const order = await apiFetch<Order>(`/purchase-orders/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  const can = (step: Order["actions"][number]): boolean => order.actions.includes(step);
  const form = can("edit")
    ? await orderFormData({ slug, returnTo, locale, permissions: me.permissions })
    : null;
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const money = (minor: number): string => formatMoney(minor, order.currency, locale);
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: order.timezone });
  const on = (iso: string | null): string => (iso ? when.format(new Date(iso)) : "");
  const by = (name: string | null): string => name ?? t("history.someone");
  const h = order.history;
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={order.id} />
    </>
  );
  const facts: [string, string][] = [
    [t("fields.vendor"), order.vendor.name],
    ...(order.project ? ([[t("fields.project"), order.project.name]] as [string, string][]) : []),
    ...(order.deliverTo ? ([[t("fields.deliverTo"), order.deliverTo.name]] as [string, string][]) : []),
    ...(order.expectedOn ? ([[t("fields.expectedOn"), date(order.expectedOn)]] as [string, string][]) : []),
    ...(order.orderDate ? ([[t("ordered"), date(order.orderDate)]] as [string, string][]) : []),
    ...(order.notes ? ([[t("fields.notes"), order.notes]] as [string, string][]) : []),
  ];
  const steps = can("order") || can("approve") || can("request") || can("return") || can("cancel");

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={order.number ?? t("draftOrder")} description={order.vendor.name} />
      <p className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={ORDER_STATUS_TONE[order.status]}>{t(`statuses.${order.status}`)}</Badge>
        {order.needsApproval && (order.status === "draft" || order.status === "awaiting_approval") ? (
          <Badge tone="warn">{t("aboveLimit", { amount: money(order.approvalLimitMinor) })}</Badge>
        ) : null}
      </p>
      {order.status === "draft" && h.returnedNote ? (
        <p role="note" className="mb-6 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
          {t("returned", { note: h.returnedNote })}
        </p>
      ) : null}
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="order-facts" className="max-w-3xl">
          <h2 id="order-facts" className="mb-2 text-lg font-bold text-ink">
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
          <p className="mt-2">
            <Link
              href={`/t/${slug}/buying/vendors/${order.vendor.id}`}
              className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
            >
              {t("openVendor")}
            </Link>
          </p>
        </Card>

        <section aria-labelledby="order-lines" className="max-w-5xl">
          <h2 id="order-lines" className="mb-2 text-lg font-bold text-ink">
            {t("fields.lines")}
          </h2>
          <Table caption={t("fields.lines")}>
            <thead>
              <tr>
                <Th>{t("line.item")}</Th>
                <Th>{t("line.pack")}</Th>
                <Th>{t("line.packs")}</Th>
                <Th>{t("line.price")}</Th>
                <Th>{t("line.amount")}</Th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((line) => (
                <tr key={line.id}>
                  <Td>
                    <span className="font-semibold text-ink">{line.description}</span>
                    {line.vendorCode ? (
                      <span className="block text-sm text-muted">
                        <bdi dir="ltr">{line.vendorCode}</bdi>
                      </span>
                    ) : null}
                  </Td>
                  <Td>
                    {line.packLabel ?? `${line.packSize} ${unit(line.unit)}`}
                    {line.packLabel ? (
                      <span className="block text-sm text-muted">
                        {line.packSize} {unit(line.unit)}
                      </span>
                    ) : null}
                  </Td>
                  <Td>
                    <bdi dir="ltr">{line.packs}</bdi>
                  </Td>
                  <Td>
                    {money(line.priceMinor)}
                    {line.taxRate ? (
                      <span className="block text-sm text-muted">
                        {t("line.taxRate", { rate: line.taxRate })}
                      </span>
                    ) : null}
                  </Td>
                  <Td>{money(line.amountMinor)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>

        <Card aria-labelledby="order-total" className="max-w-xl">
          <h2 id="order-total" className="mb-2 text-lg font-bold text-ink">
            {t("totals")}
          </h2>
          <dl className="flex flex-col gap-1">
            {[
              [t("taxable"), money(order.amounts.taxableMinor)] as const,
              ...order.amounts.groups.flatMap((g) =>
                g.components.map(
                  (c) =>
                    [
                      `${tq.has(`taxNames.${c.name}`) ? tq(`taxNames.${c.name}`) : c.name} ${c.rate}%`,
                      money(c.amountMinor),
                    ] as const,
                ),
              ),
            ].map(([label, value], i) => (
              <div key={i} className="flex justify-between gap-4 text-ink">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            <div className="mt-1 flex justify-between gap-4 border-t border-line pt-2">
              <dt className="font-bold text-ink">{t("total")}</dt>
              <dd className="font-bold text-ink">{money(order.totalMinor)}</dd>
            </div>
          </dl>
        </Card>

        {order.status === "cancelled" ? null : (
          <div>
            <BillingPdfButton
              slug={slug}
              kind="purchase_order"
              id={order.id}
              returnTo={returnTo}
              label={t("pdf")}
              name={t("pdf")}
            />
          </div>
        )}

        <Card aria-labelledby="order-history" className="max-w-3xl">
          <h2 id="order-history" className="mb-2 text-lg font-bold text-ink">
            {t("history.title")}
          </h2>
          <ul className="flex flex-col gap-1 text-ink">
            <li>{t("history.created", { name: by(h.createdBy), date: on(order.createdAt) })}</li>
            {h.requestedAt ? (
              <li>{t("history.requested", { name: by(h.requestedBy), date: on(h.requestedAt) })}</li>
            ) : null}
            {h.approvedAt ? (
              <li>{t("history.approved", { name: by(h.approvedBy), date: on(h.approvedAt) })}</li>
            ) : null}
            {h.orderedAt ? (
              <li>{t("history.ordered", { name: by(h.orderedBy), date: on(h.orderedAt) })}</li>
            ) : null}
            {h.cancelledAt ? (
              <li>
                {t("history.cancelled", {
                  name: by(h.cancelledBy),
                  date: on(h.cancelledAt),
                  reason: h.cancelReason ?? "",
                })}
              </li>
            ) : null}
          </ul>
        </Card>

        {steps ? (
          <Card aria-labelledby="order-steps" className="max-w-3xl">
            <h2 id="order-steps" className="mb-3 text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            <div className="flex flex-col gap-6">
              {can("order") || can("approve") ? (
                <ActionForm action={placeOrder} messages={messages} className="flex flex-col gap-2">
                  {hidden}
                  <p className="text-ink-soft">
                    {t(can("approve") ? "steps.approveNote" : "steps.orderNote")}
                  </p>
                  <div>
                    <button type="submit" className={buttonClass("primary")}>
                      {t(can("approve") ? "steps.approve" : "steps.order")}
                    </button>
                  </div>
                </ActionForm>
              ) : null}
              {can("request") ? (
                <ActionForm action={requestOrderApproval} messages={messages} className="flex flex-col gap-2">
                  {hidden}
                  <p className="text-ink-soft">
                    {t("steps.requestNote", { amount: money(order.approvalLimitMinor) })}
                  </p>
                  <div>
                    <button type="submit" className={buttonClass("primary")}>
                      {t("steps.request")}
                    </button>
                  </div>
                </ActionForm>
              ) : null}
              {can("return") ? (
                <ActionForm action={sendOrderBack} messages={messages} className="flex flex-col gap-3">
                  {hidden}
                  <Field label={t("steps.returnNote")} htmlFor="order-return-note">
                    <input
                      id="order-return-note"
                      name="note"
                      required
                      maxLength={1000}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </Field>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.return")}
                    </button>
                  </div>
                </ActionForm>
              ) : null}
              {can("cancel") ? (
                <details>
                  <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                    {t("steps.cancelTitle")}
                  </summary>
                  <ActionForm action={cancelOrder} messages={messages} className="mt-3 flex flex-col gap-3">
                    {hidden}
                    <p className="text-ink-soft">{t("steps.cancelIntro")}</p>
                    <Field label={t("steps.reason")} htmlFor="order-cancel-reason">
                      <input
                        id="order-cancel-reason"
                        name="reason"
                        required
                        maxLength={1000}
                        autoComplete="off"
                        className={inputClass}
                      />
                    </Field>
                    <div>
                      <button type="submit" className={buttonClass("secondary")}>
                        {t("steps.cancel")}
                      </button>
                    </div>
                  </ActionForm>
                </details>
              ) : null}
            </div>
          </Card>
        ) : null}

        {form ? (
          <details className="max-w-5xl rounded-xl border border-line bg-surface p-5">
            <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
              {t("change")}
            </summary>
            <div className="mt-4">
              <OrderForm slug={slug} order={order} {...form} />
            </div>
          </details>
        ) : null}
        {can("delete") ? (
          <details className="max-w-3xl rounded-xl border border-line bg-surface p-5">
            <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
              {t("delete")}
            </summary>
            <p className="mt-3 text-ink-soft">{t("deleteIntro")}</p>
            <form action={removeOrder} className="mt-3">
              {hidden}
              <button type="submit" className={buttonClass("secondary")}>
                {t("deleteYes")}
              </button>
            </form>
          </details>
        ) : null}
      </div>
    </>
  );
}
