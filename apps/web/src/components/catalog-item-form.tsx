import { buttonClass, Card, Field, focusRing, inputClass } from "@designos/ui";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import {
  CATALOG_CATEGORIES,
  MEASURES,
  measureKey,
  PRICING_KINDS,
  QUANTITY_UNITS,
  type CatalogItem,
} from "@/lib/catalog";
import { saveCatalogItem } from "@/lib/catalog-actions";
import { DESIGN_ITEM_KINDS } from "@/lib/designs";

/**
 * Add and edit form for a catalogue item. How an item is priced decides which unit, formula and measurements make
 * sense; the API checks that they fit and the form says what did not. A refused form comes back with one message
 * and everything that was typed.
 */
export async function CatalogItemForm({
  slug,
  item,
  defaultUnit,
}: {
  slug: string;
  /** Present when editing. */
  item?: CatalogItem;
  /** The area unit of the workspace, offered first for a new item. */
  defaultUnit: string;
}) {
  const t = await getTranslations("catalog");
  const td = await getTranslations("designs");
  const messages: Record<string, string> = {};
  for (const key of [
    "nameRequired",
    "codeTaken",
    "codeInvalid",
    "unit",
    "formula",
    "measure",
    "tags",
    "generic",
  ] as const)
    messages[key] = t(`errors.${key}`);
  const base = `/t/${slug}/catalog`;

  return (
    <ActionForm action={saveCatalogItem} messages={messages} className="flex max-w-3xl flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <Card className="flex flex-col gap-5">
        <Field label={t("name")} htmlFor="item-name">
          <input
            id="item-name"
            name="name"
            required
            maxLength={200}
            defaultValue={item?.name ?? ""}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("category")} htmlFor="item-category">
            <select
              id="item-category"
              name="category"
              defaultValue={item?.category ?? "module"}
              className={inputClass}
            >
              {CATALOG_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`categories.${c}`)}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex flex-col gap-1">
            <Field label={t("code")} htmlFor="item-code">
              <input
                id="item-code"
                name="code"
                maxLength={40}
                defaultValue={item?.code ?? ""}
                autoComplete="off"
                aria-describedby="item-code-hint"
                className={inputClass}
              />
            </Field>
            <p id="item-code-hint" className="text-sm text-muted">
              {t("codeHint")}
            </p>
          </div>
        </div>
        <Field label={t("description")} htmlFor="item-description">
          <textarea
            id="item-description"
            name="description"
            rows={3}
            maxLength={2000}
            defaultValue={item?.description ?? ""}
            className={`${inputClass} py-2`}
          />
        </Field>
      </Card>

      <Card className="flex flex-col gap-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("pricing")} htmlFor="item-pricing">
            <select
              id="item-pricing"
              name="pricing"
              defaultValue={item?.pricing ?? "area"}
              className={inputClass}
            >
              {PRICING_KINDS.map((p) => (
                <option key={p} value={p}>
                  {t(`pricingKinds.${p}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("unit")} htmlFor="item-unit">
            <select
              id="item-unit"
              name="unit"
              defaultValue={item?.unit ?? defaultUnit}
              className={inputClass}
            >
              {QUANTITY_UNITS.map((u) => (
                <option key={u} value={u}>
                  {t(`units.${u}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={t("measure")} htmlFor="item-measure">
          <select id="item-measure" name="measure" defaultValue={item?.measure ?? ""} className={inputClass}>
            <option value="">{t("measureDefault")}</option>
            {MEASURES.filter((m) => m !== "W*H").map((m) => (
              <option key={m} value={m}>
                {t(`measures.${measureKey(m)}`)}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex flex-col gap-1">
          <Field label={t("formula")} htmlFor="item-formula">
            <input
              id="item-formula"
              name="formula"
              maxLength={200}
              defaultValue={item?.formula ?? ""}
              autoComplete="off"
              dir="ltr"
              aria-describedby="item-formula-hint"
              className={`${inputClass} font-mono`}
            />
          </Field>
          <p id="item-formula-hint" className="text-sm text-muted">
            {t("formulaHint")}
          </p>
        </div>
      </Card>

      <Card className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <Field label={t("taxCode")} htmlFor="item-tax-code">
            <input
              id="item-tax-code"
              name="taxCode"
              maxLength={20}
              defaultValue={item?.taxCode ?? ""}
              autoComplete="off"
              aria-describedby="item-tax-code-hint"
              className={inputClass}
            />
          </Field>
          <p id="item-tax-code-hint" className="text-sm text-muted">
            {t("taxCodeHint")}
          </p>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="font-semibold text-ink">{t("shape.title")}</legend>
          <p id="item-shape-hint" className="text-sm text-muted">
            {t("shape.hint")}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("shape.kind")} htmlFor="item-shape-kind">
              <select
                id="item-shape-kind"
                name="shapeKind"
                defaultValue={item?.shapeKind ?? ""}
                aria-describedby="item-shape-hint"
                className={inputClass}
              >
                <option value="">{t("shape.none")}</option>
                {DESIGN_ITEM_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {td(`items.kinds.${kind}`)}
                  </option>
                ))}
              </select>
            </Field>
            {(
              [
                ["usualWidthMm", "width"],
                ["usualDepthMm", "depth"],
                ["usualHeightMm", "height"],
              ] as const
            ).map(([field, word]) => (
              <Field key={field} label={t(`shape.${word}`)} htmlFor={`item-${field}`}>
                <input
                  id={`item-${field}`}
                  name={field}
                  inputMode="decimal"
                  maxLength={10}
                  pattern="[0-9]{1,6}([.][0-9]{1,3})?"
                  defaultValue={item?.[field] ?? ""}
                  autoComplete="off"
                  dir="ltr"
                  className={`${inputClass} w-32`}
                />
              </Field>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-1">
          <Field label={t("tags")} htmlFor="item-tags">
            <input
              id="item-tags"
              name="tags"
              maxLength={400}
              defaultValue={item?.tags.join(", ") ?? ""}
              autoComplete="off"
              aria-describedby="item-tags-hint"
              className={inputClass}
            />
          </Field>
          <p id="item-tags-hint" className="text-sm text-muted">
            {t("tagsHint")}
          </p>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-ink">
          <input
            type="checkbox"
            name="active"
            defaultChecked={item?.active ?? true}
            className={`size-4 accent-accent ${focusRing}`}
          />
          {t("active")}
        </label>
      </Card>

      <div className="flex flex-wrap gap-3">
        <button type="submit" className={buttonClass("primary")}>
          {t("save")}
        </button>
        <Link href={base} className={buttonClass("ghost")}>
          {t("cancel")}
        </Link>
      </div>
    </ActionForm>
  );
}
