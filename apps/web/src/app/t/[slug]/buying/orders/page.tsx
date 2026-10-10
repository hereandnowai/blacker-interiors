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
import { apiFetch, getMe } from "@/lib/api";
import { saveBuyingSettings } from "@/lib/order-actions";
import { ORDER_STATUS_TONE, ORDER_STATUSES, type OrderSummary, type PurchasingSettings } from "@/lib/orders";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("orders"))("title") };
}

/**
 * Purchase orders (PRD M11): what has been ordered from whom, newest first. Whoever buys writes a new one; the
 * amounts come from the server. Whoever looks after the workspace's settings sets how orders are numbered and up
 * to what amount they go out without approval.
 */
export default async function OrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; status?: string; settings?: string }>;
}) {
  const { slug } = await params;
  const asked = await searchParams;
  const base = `/t/${slug}/buying/orders`;
  const t = await getTranslations("orders");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("purchases.read")) forbidden();
  const text = asked.q?.trim() ?? "";
  const status = ORDER_STATUSES.find((s) => s === asked.status) ?? "";
  const query = new URLSearchParams();
  if (text) query.set("q", text);
  if (status) query.set("status", status);
  const { items } = await apiFetch<{ items: OrderSummary[] }>(`/purchase-orders?${query.toString()}`, {
    tenant: slug,
    returnTo: base,
  });
  const settings = await apiFetch<PurchasingSettings>("/purchasing-settings", {
    tenant: slug,
    returnTo: base,
  });
  const filtered = text !== "" || status !== "";
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const messages = {
    prefix: t("settings.errors.prefix"),
    limit: t("settings.errors.limit"),
    generic: t("errors.generic"),
  };

  return (
    <>
      <Link
        href={`/t/${slug}/buying`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToBuying")}
      </Link>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          me.permissions.includes("purchases.write") ? (
            <Link href={`${base}/new`} className={buttonClass("primary")}>
              {t("addOne")}
            </Link>
          ) : undefined
        }
      />
      <form
        // Starts afresh with the filters of the address: "Reset" also clears what was typed and not applied.
        key={`${text}|${status}`}
        role="search"
        method="get"
        className="mb-5 flex flex-wrap items-end gap-3"
      >
        <Field label={t("search")} htmlFor="orders-q">
          <input
            id="orders-q"
            name="q"
            type="search"
            maxLength={100}
            defaultValue={text}
            className={inputClass}
          />
        </Field>
        <Field label={t("status")} htmlFor="orders-status">
          <select id="orders-status" name="status" defaultValue={status} className={inputClass}>
            <option value="">{t("anyStatus")}</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass("secondary")}>
          {t("apply")}
        </button>
        {filtered ? (
          <Link href={base} className={buttonClass("ghost")}>
            {t("reset")}
          </Link>
        ) : null}
      </form>
      {items.length === 0 ? (
        <p className="text-muted">{t(filtered ? "noMatch" : "empty")}</p>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("order")}</Th>
              <Th>{t("fields.vendor")}</Th>
              <Th>{t("fields.project")}</Th>
              <Th>{t("total")}</Th>
              <Th>{t("ordered")}</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((order) => (
              <tr key={order.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`${base}/${order.id}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      {order.number ? <bdi dir="ltr">{order.number}</bdi> : t("draftOrder")}
                    </Link>
                    <Badge tone={ORDER_STATUS_TONE[order.status]}>{t(`statuses.${order.status}`)}</Badge>
                  </span>
                </Td>
                <Td>{order.vendor.name}</Td>
                <Td>{order.project?.name ?? ""}</Td>
                <Td>{formatMoney(order.totalMinor, order.currency, locale)}</Td>
                <Td>{date(order.orderDate)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {me.permissions.includes("tenant.settings.update") ? (
        <Card aria-labelledby="buying-settings" className="mt-8 max-w-3xl">
          <h2 id="buying-settings" className="mb-2 text-lg font-bold text-ink">
            {t("settings.title")}
          </h2>
          {asked.settings === "saved" ? (
            <p role="status" className="mb-3 rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("settings.saved")}
            </p>
          ) : null}
          <ActionForm
            // Starts afresh with what was saved; keeps what was typed when it was refused.
            key={JSON.stringify(settings.settings)}
            action={saveBuyingSettings}
            messages={messages}
            className="flex flex-col gap-3"
          >
            <input type="hidden" name="slug" value={slug} />
            <div className="flex flex-wrap gap-3">
              <Field label={t("settings.prefixOrder")} htmlFor="buying-prefix-order">
                <input
                  id="buying-prefix-order"
                  name="prefixOrder"
                  required
                  maxLength={6}
                  defaultValue={settings.settings.prefixes.purchase_order}
                  autoComplete="off"
                  dir="ltr"
                  className={`${inputClass} w-36`}
                />
              </Field>
              <Field label={t("settings.prefixReceipt")} htmlFor="buying-prefix-receipt">
                <input
                  id="buying-prefix-receipt"
                  name="prefixReceipt"
                  required
                  maxLength={6}
                  defaultValue={settings.settings.prefixes.goods_receipt}
                  autoComplete="off"
                  dir="ltr"
                  className={`${inputClass} w-36`}
                />
              </Field>
              <Field label={t("settings.prefixRfq")} htmlFor="buying-prefix-rfq">
                <input
                  id="buying-prefix-rfq"
                  name="prefixRfq"
                  required
                  maxLength={6}
                  defaultValue={settings.settings.prefixes.rfq}
                  autoComplete="off"
                  dir="ltr"
                  className={`${inputClass} w-36`}
                />
              </Field>
              <Field label={t("settings.prefixProduction")} htmlFor="buying-prefix-production">
                <input
                  id="buying-prefix-production"
                  name="prefixProduction"
                  required
                  maxLength={6}
                  defaultValue={settings.settings.prefixes.production_order}
                  autoComplete="off"
                  dir="ltr"
                  className={`${inputClass} w-36`}
                />
              </Field>
              <Field label={t("settings.limit", { currency: settings.currency })} htmlFor="buying-limit">
                <input
                  id="buying-limit"
                  name="approvalLimit"
                  inputMode="decimal"
                  maxLength={16}
                  defaultValue={settings.settings.approvalLimit ?? ""}
                  placeholder={settings.approvalLimit}
                  autoComplete="off"
                  dir="ltr"
                  className={`${inputClass} w-44`}
                />
              </Field>
            </div>
            <p className="text-sm text-ink-soft">
              {t("settings.limitHint", { amount: settings.approvalLimit })}
            </p>
            <div>
              <button type="submit" className={buttonClass("secondary")}>
                {t("settings.save")}
              </button>
            </div>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}
