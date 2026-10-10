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
  closeOrder,
  placeOrder,
  receiveGoods,
  removeOrder,
  requestOrderApproval,
  returnGoods,
  sendOrderBack,
} from "@/lib/order-actions";
import { orderFormData } from "@/lib/order-form-data";
import { ORDER_STATUS_TONE, type GoodsReceipt, type Order } from "@/lib/orders";
import type { StockLocation } from "@/lib/stock";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("orders"))("title") };
}

const ERRORS = [
  "note",
  "reason",
  "needs_approval",
  "not_allowed",
  "purchase_order_wrong_state",
  "packs",
  "goods_none",
  "place",
  "date",
  "too_many",
  "not_enough",
  "location_off",
  "received_in_future",
  "no_place",
  "no_such_place",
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
  // What has arrived and what went back, once the order was placed.
  const placed = order.orderDate !== null;
  const receipts = placed
    ? (
        await apiFetch<{ items: GoodsReceipt[] }>(`/purchase-orders/${order.id}/receipts`, {
          tenant: slug,
          returnTo,
        })
      ).items
    : [];
  const places =
    can("receive") || can("return_goods")
      ? (
          await apiFetch<{ items: StockLocation[] }>("/stock/locations", { tenant: slug, returnTo })
        ).items.filter((p) => p.active)
      : [];
  const ts = await getTranslations("stock");
  const placeName = (p: StockLocation): string =>
    p.kind === "site" ? ts("siteOf", { name: p.name }) : p.name;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: order.timezone }).format(new Date());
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
  const steps =
    can("order") || can("approve") || can("request") || can("return") || can("cancel") || can("close");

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
                {placed ? <Th>{t("line.arrived")}</Th> : null}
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
                  {placed ? (
                    <Td>
                      <bdi dir="ltr">{line.receivedPacks}</bdi>
                      {line.toComePacks !== "0" ? (
                        <span className="block text-sm text-muted">
                          {t("line.toCome", { packs: line.toComePacks })}
                        </span>
                      ) : null}
                    </Td>
                  ) : null}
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

        {placed ? (
          <section aria-labelledby="order-goods" className="max-w-5xl">
            <h2 id="order-goods" className="mb-2 text-lg font-bold text-ink">
              {t("goods.title")}
            </h2>
            {receipts.length === 0 ? (
              <p className="text-muted">{t("goods.none")}</p>
            ) : (
              <ul className="flex flex-col">
                {receipts.map((r) => (
                  <li key={r.id} className="border-t border-line py-3 first:border-t-0">
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink">
                      <span className="font-semibold">
                        <bdi dir="ltr">{r.number}</bdi>
                      </span>
                      <Badge tone={r.kind === "receipt" ? "good" : "warn"}>
                        {t(`goods.kinds.${r.kind}`)}
                      </Badge>
                      <span>{r.place.name}</span>
                      <span>{date(r.receivedOn)}</span>
                    </p>
                    <ul className="mt-1 flex list-disc flex-col ps-5 text-ink">
                      {r.lines.map((l) => (
                        <li key={l.lineId}>
                          {t("goods.line", {
                            item: l.description,
                            packs: l.packs,
                            quantity: `${l.quantity} ${unit(l.unit)}`,
                          })}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-sm text-muted">
                      {[
                        r.vendorBillNumber
                          ? t("goods.bill", {
                              number: r.vendorBillNumber,
                              date: r.vendorBillDate ? date(r.vendorBillDate) : "",
                            })
                          : null,
                        r.note,
                        r.createdBy ? t("goods.by", { name: r.createdBy }) : null,
                      ]
                        .filter((part): part is string => !!part)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {can("receive") ? (
          <Card aria-labelledby="order-receive" className="max-w-3xl">
            <h2 id="order-receive" className="mb-2 text-lg font-bold text-ink">
              {t("goods.receiveTitle")}
            </h2>
            {places.length === 0 ? (
              <p className="text-muted">{t("goods.noPlace")}</p>
            ) : (
              <ActionForm
                // Starts afresh once a delivery is written; keeps what was typed when it was refused.
                key={`receive-${String(receipts.length)}`}
                action={receiveGoods}
                messages={messages}
                className="flex flex-col gap-3"
              >
                {hidden}
                <p className="text-ink-soft">{t("goods.receiveIntro")}</p>
                {order.lines
                  .filter((line) => line.toComePacks !== "0")
                  .map((line) => (
                    <div key={line.id} className="flex flex-wrap items-center gap-3">
                      <input type="hidden" name="lineId" value={line.id} />
                      <label htmlFor={`receive-${line.id}`} className="min-w-48 flex-1 text-ink">
                        {t("goods.packsOf", { item: line.description, packs: line.toComePacks })}
                      </label>
                      <input
                        id={`receive-${line.id}`}
                        name="packs"
                        inputMode="decimal"
                        maxLength={13}
                        defaultValue={line.toComePacks}
                        autoComplete="off"
                        dir="ltr"
                        className={`${inputClass} w-32`}
                      />
                    </div>
                  ))}
                <div className="flex flex-wrap gap-3">
                  <Field label={t("goods.place")} htmlFor="receive-place">
                    <select
                      id="receive-place"
                      name="place"
                      required
                      defaultValue={order.deliverTo ? `l:${order.deliverTo.id}` : ""}
                      className={inputClass}
                    >
                      <option value="" disabled>
                        {t("goods.choosePlace")}
                      </option>
                      {places.map((p) => (
                        <option key={p.id} value={`l:${p.id}`}>
                          {placeName(p)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("goods.on")} htmlFor="receive-on">
                    <input
                      id="receive-on"
                      name="receivedOn"
                      type="date"
                      required
                      max={today}
                      defaultValue={today}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Field label={t("goods.billNumber")} htmlFor="receive-bill">
                    <input
                      id="receive-bill"
                      name="vendorBillNumber"
                      maxLength={60}
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-44`}
                    />
                  </Field>
                  <Field label={t("goods.billDate")} htmlFor="receive-bill-date">
                    <input
                      id="receive-bill-date"
                      name="vendorBillDate"
                      type="date"
                      max={today}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <Field label={t("goods.note")} htmlFor="receive-note">
                  <input
                    id="receive-note"
                    name="note"
                    maxLength={1000}
                    autoComplete="off"
                    className={inputClass}
                  />
                </Field>
                <div>
                  <button type="submit" className={buttonClass("primary")}>
                    {t("goods.receive")}
                  </button>
                </div>
              </ActionForm>
            )}
          </Card>
        ) : null}

        {can("return_goods") ? (
          <details className="max-w-3xl rounded-xl border border-line bg-surface p-5">
            <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
              {t("goods.returnTitle")}
            </summary>
            <ActionForm
              key={`return-${String(receipts.length)}`}
              action={returnGoods}
              messages={messages}
              className="mt-3 flex flex-col gap-3"
            >
              {hidden}
              <p className="text-ink-soft">{t("goods.returnIntro")}</p>
              {order.lines
                .filter((line) => line.receivedPacks !== "0")
                .map((line) => (
                  <div key={line.id} className="flex flex-wrap items-center gap-3">
                    <input type="hidden" name="lineId" value={line.id} />
                    <label htmlFor={`return-${line.id}`} className="min-w-48 flex-1 text-ink">
                      {t("goods.backOf", { item: line.description, packs: line.receivedPacks })}
                    </label>
                    <input
                      id={`return-${line.id}`}
                      name="packs"
                      inputMode="decimal"
                      maxLength={13}
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-32`}
                    />
                  </div>
                ))}
              <div className="flex flex-wrap gap-3">
                <Field label={t("goods.from")} htmlFor="return-place">
                  <select id="return-place" name="place" required defaultValue="" className={inputClass}>
                    <option value="" disabled>
                      {t("goods.choosePlace")}
                    </option>
                    {places.map((p) => (
                      <option key={p.id} value={`l:${p.id}`}>
                        {placeName(p)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("steps.reason")} htmlFor="return-reason">
                  <input
                    id="return-reason"
                    name="reason"
                    required
                    maxLength={1000}
                    autoComplete="off"
                    className={inputClass}
                  />
                </Field>
              </div>
              <div>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("goods.return")}
                </button>
              </div>
            </ActionForm>
          </details>
        ) : null}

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
            {h.closedAt ? (
              <li>
                {t("history.closed", {
                  name: by(h.closedBy),
                  date: on(h.closedAt),
                  reason: h.closeReason ?? "",
                })}
              </li>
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
              {can("close") ? (
                <details>
                  <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                    {t("steps.closeTitle")}
                  </summary>
                  <ActionForm action={closeOrder} messages={messages} className="mt-3 flex flex-col gap-3">
                    {hidden}
                    <p className="text-ink-soft">{t("steps.closeIntro")}</p>
                    <Field label={t("steps.reason")} htmlFor="order-close-reason">
                      <input
                        id="order-close-reason"
                        name="reason"
                        required
                        maxLength={1000}
                        autoComplete="off"
                        className={inputClass}
                      />
                    </Field>
                    <div>
                      <button type="submit" className={buttonClass("secondary")}>
                        {t("steps.close")}
                      </button>
                    </div>
                  </ActionForm>
                </details>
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
