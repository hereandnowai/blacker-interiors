import { buttonClass, Field, inputClass } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import type { CatalogItem } from "@/lib/catalog";
import { saveRfq } from "@/lib/rfq-actions";
import { RFQ_LINES_MAX, RFQ_SPARE_LINES } from "@/lib/rfqs";
import type { Vendor } from "@/lib/vendors";

const ERRORS = [
  "date",
  "quantity",
  "lines_none",
  "lines_many",
  "vendors_many",
  "vendor_off",
  "no_such_vendor",
  "no_such_item",
  "no_such_project",
  "generic",
] as const;

/**
 * The form a request for prices is written with (PRD M11): what is needed, in each item's own unit, what it is
 * for, by when, and which vendors are asked. Vendors can also be added once the request is there.
 */
export async function RfqForm({
  slug,
  vendors,
  items,
  projects,
  projectId,
  needs,
}: {
  slug: string;
  vendors: Pick<Vendor, "id" | "name">[];
  items: Pick<CatalogItem, "id" | "name" | "unit">[];
  projects: { id: string; name: string }[];
  /** The project to start with, and what it still has to order, when the form is opened from a project. */
  projectId?: string;
  needs?: { catalogItemId: string; quantity: string }[];
}) {
  const t = await getTranslations("rfqs");
  const tc = await getTranslations("catalog");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const known = new Set(items.map((item) => item.id));
  const filled = (needs ?? []).filter((need) => known.has(need.catalogItemId)).slice(0, RFQ_LINES_MAX);
  const rows = [
    ...filled,
    ...Array.from({ length: Math.min(RFQ_SPARE_LINES, RFQ_LINES_MAX - filled.length) }, () => ({
      catalogItemId: "",
      quantity: "",
    })),
  ];
  return (
    <ActionForm action={saveRfq} messages={messages} className="flex max-w-4xl flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      <div className="flex flex-wrap gap-3">
        <Field label={t("fields.project")} htmlFor="rfq-project">
          <select id="rfq-project" name="projectId" defaultValue={projectId ?? ""} className={inputClass}>
            <option value="">{t("fields.noProject")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("fields.neededBy")} htmlFor="rfq-needed-by">
          <input id="rfq-needed-by" name="neededBy" type="date" className={inputClass} />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold text-ink">{t("fields.lines")}</legend>
        <p className="text-sm text-ink-soft">{t("fields.linesNote")}</p>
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
              name="quantity"
              inputMode="decimal"
              maxLength={13}
              defaultValue={row.quantity}
              autoComplete="off"
              dir="ltr"
              aria-label={t("fields.quantity", { n: i + 1 })}
              placeholder={t("fields.quantityHint")}
              className={`${inputClass} w-36`}
            />
          </div>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-semibold text-ink">{t("fields.vendors")}</legend>
        <p className="text-sm text-ink-soft">{t("fields.vendorsNote")}</p>
        {vendors.length === 0 ? (
          <p className="text-muted">{t("noVendors")}</p>
        ) : (
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {vendors.map((v) => (
              <li key={v.id}>
                <label className="flex min-h-11 items-center gap-2 text-ink">
                  <input type="checkbox" name="vendorId" value={v.id} className="size-5" />
                  {v.name}
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <Field label={t("fields.notes")} htmlFor="rfq-notes">
        <textarea id="rfq-notes" name="notes" rows={3} maxLength={2000} className={inputClass} />
      </Field>
      <div>
        <button type="submit" className={buttonClass("primary")}>
          {t("create")}
        </button>
      </div>
    </ActionForm>
  );
}
