"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (formData: FormData, key: string): string[] =>
  formData.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));

/** What the recipe form answers when it is refused: a key under `recipes.errors`. */
export interface RecipeState {
  error?: string;
}

/**
 * Saves a catalogue item's recipe as a whole. A row without a material is left out; a row with a material needs
 * how much of it one unit uses. Saved with no rows, the recipe is taken away.
 */
export async function saveRecipe(_previous: RecipeState, formData: FormData): Promise<RecipeState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/catalog/${id}/edit`;
  const ids = all(formData, "materialId");
  const amounts = all(formData, "perUnit");
  const wastages = all(formData, "wastagePercent");
  const materials: { materialId: string; perUnit: string; wastagePercent: string }[] = [];
  for (const [i, materialId] of ids.entries()) {
    if (materialId === "") continue;
    if (!UUID.test(materialId)) return { error: "generic" };
    const perUnit = (amounts[i] ?? "").replace(/,/g, "");
    if (!/^\d{1,9}(\.\d{1,4})?$/.test(perUnit) || Number(perUnit) <= 0) return { error: "perUnit" };
    const wastagePercent = wastages[i] === "" || wastages[i] === undefined ? "0" : wastages[i];
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(wastagePercent) || Number(wastagePercent) > 100)
      return { error: "wastage" };
    if (materials.some((m) => m.materialId === materialId)) return { error: "twice" };
    materials.push({ materialId, perUnit, wastagePercent });
  }
  const result = await rawApi<unknown>(`/catalog/items/${id}/recipe`, slug, {
    method: "PUT",
    body: { materials },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200)
    return { error: (result.body as { error?: { code?: string } }).error?.code ?? "generic" };
  revalidatePath(page);
  redirect(`${page}?recipe=saved`);
}
