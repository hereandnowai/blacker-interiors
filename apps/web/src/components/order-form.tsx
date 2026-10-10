import { minorToInput } from "@designos/i18n";
import { buttonClass, Field, inputClass } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import type { CatalogItem } from "@/lib/catalog";
import { saveOrder } from "@/lib/order-actions";
import { ORDER_SPARE_LINES, type Order } from "@/lib/orders";
import type { StockLocation } from "@/lib/stock";
import type { Vendor } from "@/lib/vendors";

const ERRORS = [
  "vendor",
  "date",
  "packs",
  "price",
  "price_needed",
  "packSize",
  "taxRate",
  "lines_none",
  "vendor_off",
  "no_such_vendor",
  "no_such_item",
  "no_such_project",
  "no_such_place",
  "purchase_order_invalid",
  "purchase_order_wrong_state",
  "generic",
] as const;

/**
 * The form a purchase order is written with (PRD M11): who it is ordered from, what for, where it goes, and its
 * lines by the pack. A price left empty is taken from the vendor's own list when the order is saved; the amounts
 * and the tax are worked out on the server.
 */
export async function OrderForm({
  slug,
  order,
  currency,
  region,
  vendors,
  items,
  places,
  projects,
  vendorId,
}: {
  slug: string;
  /** Present when a draft is changed. */
  order?: Order;
  currency: string;
  /** The workspace's country: India has a tax for the same state and one for another. */
  region: string;
  vendors: Pick<Vendor, "id" | "name">[];
  items: Pick<CatalogItem, "id" | "name" | "unit">[];
  places: StockLocation[];
  projects: { id: string; name: string }[];
  /** The vendor to start with, when the form is opened from a vendor's page. */
  vendorId?: string;
}) {
  const t = await getTranslations("orders");
  const ts = await getTranslations("stock");
  const tc = await getTranslations("catalog");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const rows = [
    ...(order?.lines ?? []).map((line) => ({
      catalogItemId: line.catalogItemId,
      packs: line.packs,
      price: minorToInput(line.priceMinor, currency),
      packSize: line.packSize,
      packLabel: line.packLabel ?? "",
      taxRate: line.taxRate ?? "",
    })),
    ...Array.from({ length: ORDER_SPARE_LINES }, () => ({
      catalogItemId: "",
      packs: "",
      price: "",
      packSize: "",
      packLabel: "",
      taxRate: "",
    })),
  ];
  // Where it can go: every place that is switched on, and the site of a project that has none yet.
  const sited = new Set(places.map((p) => p.projectId).filter((p): p is string => p !== null));
  const destinations = [
    ...places
      .filter((p) => p.active || p.id === order?.deliverTo?.id)
      .map((p) => ({
        value: `l:${p.id}`,
        label: p.kind === "site" ? ts("siteOf", { name: p.name }) : p.name,
      })),
    ...projects
      .filter((p) => !sited.has(p.id))
      .map((p) => ({ value: `p:${p.id}`, label: ts("siteOf", { name: p.name }) })),
  ];
  const key = order?.id ?? "new";
  return (
    <ActionForm
      // Starts afresh with what was saved; keeps what was typed when it was refused.
      key={JSON.stringify(order?.lines ?? [])}
      action={saveOrder}
      messages={messages}
      className="flex max-w-5xl flex-col gap-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="currency" value={currency} />
      {order ? <input type="hidden" name="id" value={order.id} /> : null}
      <div className="flex flex-wrap gap-3">
        <Field label={t("fields.vendor")} htmlFor={`order-${key}-vendor`}>
          <select
            id={`order-${key}-vendor`}
            name="vendorId"
            required
            defaultValue={order?.vendor.id ?? vendorId ?? ""}
            className={inputClass}
          >
            <option value="" disabled>
              {t("fields.chooseVendor")}
            </option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("fields.project")} htmlFor={`order-${key}-project`}>
          <select
            id={`order-${key}-project`}
            name="projectId"
            defaultValue={order?.project?.id ?? ""}
            className={inputClass}
          >
            <option value="">{t("fields.noProject")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap gap-3">
        <Field label={t("fields.deliverTo")} htmlFor={`order-${key}-place`}>
          <select
            id={`order-${key}-place`}
            name="deliverTo"
            defaultValue={order?.deliverTo ? `l:${order.deliverTo.id}` : ""}
            className={inputClass}
          >
            <option value="">{t("fields.noPlace")}</option>
            {destinations.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("fields.expectedOn")} htmlFor={`order-${key}-expected`}>
          <input
            id={`order-${key}-expected`}
            name="expectedOn"
            type="date"
            defaultValue={order?.expectedOn ?? ""}
            className={inputClass}
          />
        </Field>
        <Field label={t("fields.tax")} htmlFor={`order-${key}-tax`}>
          <select
            id={`order-${key}-tax`}
            name="taxTreatment"
            defaultValue={order?.taxTreatment ?? "same_state"}
            className={inputClass}
          >
            <option value="same_state">{t(region === "IN" ? "tax.same_state" : "tax.charged")}</option>
            {region === "IN" ? <option value="other_state">{t("tax.other_state")}</option> : null}
            <option value="none">{t("tax.none")}</option>
          </select>
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold text-ink">{t("fields.lines")}</legend>
        <p className="text-sm text-ink-soft">{t("fields.linesNote", { currency })}</p>
        {rows.map((row, i) => (
          <div
            key={i}
            className="flex flex-wrap items-center gap-2 border-t border-line pt-2 first:border-t-0"
          >
            <select
              name="catalogItemId"
              defaultValue={row.catalogItemId}
              aria-label={t("fields.item", { n: i + 1 })}
              className={`${inputClass} min-w-48 flex-1`}
            >
              <option value="">{t("fields.noItem")}</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({unit(item.unit)})
                </option>
              ))}
            </select>
            <input
              name="packs"
              inputMode="decimal"
              maxLength={13}
              defaultValue={row.packs}
              autoComplete="off"
              dir="ltr"
              aria-label={t("fields.packs", { n: i + 1 })}
              placeholder={t("fields.packsHint")}
              className={`${inputClass} w-28`}
            />
            <input
              name="price"
              inputMode="decimal"
              maxLength={18}
              defaultValue={row.price}
              autoComplete="off"
              dir="ltr"
              aria-label={t("fields.price", { n: i + 1, currency })}
              placeholder={t("fields.priceHint")}
              className={`${inputClass} w-36`}
            />
            <input
              name="packSize"
              inputMode="decimal"
              maxLength={13}
              defaultValue={row.packSize}
              autoComplete="off"
              dir="ltr"
              aria-label={t("fields.packSize", { n: i + 1 })}
              placeholder={t("fields.packSizeHint")}
              className={`${inputClass} w-32`}
            />
            <input
              name="packLabel"
              maxLength={60}
              defaultValue={row.packLabel}
              autoComplete="off"
              aria-label={t("fields.packLabel", { n: i + 1 })}
              placeholder={t("fields.packLabelHint")}
              className={`${inputClass} w-40`}
            />
            <input
              name="taxRate"
              inputMode="decimal"
              maxLength={6}
              defaultValue={row.taxRate}
              autoComplete="off"
              dir="ltr"
              aria-label={t("fields.taxRate", { n: i + 1 })}
              placeholder={t("fields.taxRateHint")}
              className={`${inputClass} w-24`}
            />
          </div>
        ))}
      </fieldset>
      <Field label={t("fields.notes")} htmlFor={`order-${key}-notes`}>
        <textarea
          id={`order-${key}-notes`}
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={order?.notes ?? ""}
          className={inputClass}
        />
      </Field>
      <div>
        <button type="submit" className={buttonClass("primary")}>
          {order ? t("save") : t("create")}
        </button>
      </div>
    </ActionForm>
  );
}
