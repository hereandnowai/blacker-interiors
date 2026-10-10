import { buttonClass, Card, inputClass } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import type { CatalogItem } from "@/lib/catalog";
import { saveRecipe } from "@/lib/recipe-actions";

/** A recipe as the API returns it (`GET /catalog/items/:id/recipe`). */
export interface Recipe {
  catalogItemId: string;
  itemName: string;
  itemUnit: string;
  materials: { materialId: string; name: string; unit: string; perUnit: string; wastagePercent: string }[];
}

const ERRORS = ["perUnit", "wastage", "twice", "own_material", "no_such_material", "generic"] as const;
/** How many empty rows the form offers beyond the ones that are filled in. */
const SPARE_ROWS = 3;

/**
 * A catalogue item's recipe (PRD M11): what one unit of it uses of each material. From these and a quote's
 * quantities the server works out what a job needs. A row left without a material is left out; saved with none,
 * the item has no recipe and what it needs is bought by hand.
 */
export async function RecipeForm({
  slug,
  recipe,
  materials,
  saved,
}: {
  slug: string;
  recipe: Recipe;
  /** What can be chosen as a material: the catalogue's items other than this one. */
  materials: Pick<CatalogItem, "id" | "name" | "unit">[];
  saved: boolean;
}) {
  const t = await getTranslations("recipes");
  const tc = await getTranslations("catalog");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const rows = [
    ...recipe.materials.map((m) => ({
      materialId: m.materialId,
      perUnit: m.perUnit,
      wastagePercent: m.wastagePercent,
    })),
    ...Array.from({ length: SPARE_ROWS }, () => ({ materialId: "", perUnit: "", wastagePercent: "" })),
  ];
  return (
    <Card aria-labelledby="item-recipe" className="mt-7 max-w-3xl">
      <h2 id="item-recipe" className="mb-2 text-lg font-bold text-ink">
        {t("title")}
      </h2>
      <p className="mb-3 text-ink-soft">{t("intro", { unit: unit(recipe.itemUnit) })}</p>
      {saved ? (
        <p role="status" className="mb-3 rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      {materials.length === 0 ? (
        <p className="text-muted">{t("noMaterials")}</p>
      ) : (
        <ActionForm
          // Starts afresh with what was saved; keeps what was typed when it was refused.
          key={JSON.stringify(recipe.materials)}
          action={saveRecipe}
          messages={messages}
          className="flex flex-col gap-3"
        >
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="id" value={recipe.catalogItemId} />
          {rows.map((row, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                name="materialId"
                defaultValue={row.materialId}
                aria-label={t("material", { n: i + 1 })}
                className={`${inputClass} min-w-48 flex-1`}
              >
                <option value="">{t("none")}</option>
                {materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({unit(m.unit)})
                  </option>
                ))}
              </select>
              <input
                name="perUnit"
                inputMode="decimal"
                maxLength={14}
                defaultValue={row.perUnit}
                autoComplete="off"
                dir="ltr"
                aria-label={t("perUnit", { n: i + 1 })}
                placeholder={t("perUnitHint")}
                className={`${inputClass} w-36`}
              />
              <input
                name="wastagePercent"
                inputMode="decimal"
                maxLength={6}
                defaultValue={row.wastagePercent}
                autoComplete="off"
                dir="ltr"
                aria-label={t("wastage", { n: i + 1 })}
                placeholder={t("wastageHint")}
                className={`${inputClass} w-32`}
              />
            </div>
          ))}
          <p className="text-sm text-ink-soft">{t("hint")}</p>
          <div>
            <button type="submit" className={buttonClass("secondary")}>
              {t("save")}
            </button>
          </div>
        </ActionForm>
      )}
    </Card>
  );
}
