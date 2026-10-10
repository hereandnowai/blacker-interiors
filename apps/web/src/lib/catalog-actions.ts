"use server";

import { parseMoneyToMinor } from "@designos/i18n";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;

/** What a catalogue form gets back when it could not be saved: a key under `catalog.errors` or `catalog.lists.errors`. */
export interface CatalogFormState {
  error?: string;
}

interface ApiError {
  error?: { code?: string; details?: unknown };
}

/**
 * The fields an API error is about. A request that fails validation lists its problems by path; a rule checked
 * later names one field.
 */
function fieldsOf(error: ApiError["error"]): string[] {
  const details = error?.details;
  if (Array.isArray(details))
    return (details as { path?: string }[])
      .map((d) => (d.path ?? "").split(".")[0] ?? "")
      .filter((f) => f !== "");
  const field = (details as { field?: string } | undefined)?.field;
  return field ? [field] : [];
}

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** Creates a catalogue item, or changes the one named by `id`. On success the catalogue opens. */
export async function saveCatalogItem(
  _previous: CatalogFormState,
  formData: FormData,
): Promise<CatalogFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const base = `/t/${slug}/catalog`;
  const name = read(formData, "name");
  if (name === "") return { error: "nameRequired" };
  const pricing = read(formData, "pricing");
  const tags = read(formData, "tags")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t !== "");
  // Empty text clears a field on a change and is simply left out of a new item.
  const optional = (key: string): string | null => (read(formData, key) === "" ? null : read(formData, key));
  const body: Record<string, unknown> = {
    name,
    category: read(formData, "category"),
    pricing,
    unit: read(formData, "unit"),
    code: optional("code"),
    description: optional("description"),
    taxCode: optional("taxCode"),
    shapeKind: optional("shapeKind"),
    usualWidthMm: optional("usualWidthMm"),
    usualDepthMm: optional("usualDepthMm"),
    usualHeightMm: optional("usualHeightMm"),
    // A formula and a choice of measurements belong to one way of pricing each; anything else is cleared.
    formula: pricing === "formula" ? optional("formula") : null,
    measure: pricing === "area" ? optional("measure") : null,
    tags,
    active: formData.get("active") === "on",
  };
  const result = await rawApi<{ id: string }>(id ? `/catalog/items/${id}` : "/catalog/items", slug, {
    method: id ? "PATCH" : "POST",
    body,
  });
  const returnTo = id ? `${base}/${id}/edit` : `${base}/new`;
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status >= 200 && result.status < 300) {
    revalidatePath(base);
    redirect(base);
  }
  const error = (result.body as ApiError).error;
  if (error?.code === "code_taken") return { error: "codeTaken" };
  const fields = fieldsOf(error);
  for (const field of ["unit", "formula", "measure", "tags"] as const)
    if (fields.includes(field)) return { error: field };
  if (fields.includes("code")) return { error: "codeInvalid" };
  if (fields.includes("name")) return { error: "nameRequired" };
  return { error: "generic" };
}

export async function deleteCatalogItem(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/catalog`;
  const result = await rawApi<{ id: string }>(`/catalog/items/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(base)}`);
  if (result.status === 403) forbidden();
  // It has been in stock, so it stays: its page says to switch it off instead.
  if (result.status === 409) redirect(`${base}/${id}/edit?inUse=1`);
  revalidatePath(base);
  redirect(base);
}

/** Creates a price list, or changes the one named by `id` (its currency stays what it was). */
export async function savePriceList(
  _previous: CatalogFormState,
  formData: FormData,
): Promise<CatalogFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const base = `/t/${slug}/catalog/price-lists`;
  const name = read(formData, "name");
  if (name === "") return { error: "nameRequired" };
  const validFrom = read(formData, "validFrom");
  const validTo = read(formData, "validTo");
  if (!DATE.test(validFrom) || (validTo !== "" && !DATE.test(validTo))) return { error: "dates" };
  if (validTo !== "" && validTo < validFrom) return { error: "period" };
  const currency = read(formData, "currency");
  if (!id && !CURRENCY.test(currency)) return { error: "currency" };
  const body = {
    name,
    region: read(formData, "region") === "" ? null : read(formData, "region"),
    validFrom,
    validTo: validTo === "" ? null : validTo,
    active: id ? formData.get("active") === "on" : true,
    ...(id ? {} : { currency }),
  };
  const result = await rawApi<{ id: string }>(
    id ? `/catalog/price-lists/${id}` : "/catalog/price-lists",
    slug,
    {
      method: id ? "PATCH" : "POST",
      body,
    },
  );
  const returnTo = id ? `${base}/${id}` : base;
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status >= 200 && result.status < 300) {
    revalidatePath(base);
    redirect(`${base}/${(result.body as { id: string }).id}?saved=1`);
  }
  const error = (result.body as ApiError).error;
  if (error?.code === "name_taken") return { error: "nameTaken" };
  const fields = fieldsOf(error);
  if (fields.includes("currency")) return { error: "currency" };
  if (fields.includes("validTo")) return { error: "period" };
  if (fields.includes("validFrom")) return { error: "dates" };
  return { error: "generic" };
}

export async function deletePriceList(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/catalog/price-lists`;
  const result = await rawApi<{ id: string }>(`/catalog/price-lists/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(base)}`);
  if (result.status === 403) forbidden();
  revalidatePath(base);
  redirect(base);
}

/**
 * Saves the prices typed on a price list's page. The form names the items it showed in `items`, with what each
 * rate and cost was when the page was made, so that only the rows that were changed are sent. An emptied rate takes
 * the item out of the list. Amounts are typed in the list's currency and sent in minor units.
 */
export async function savePrices(_previous: CatalogFormState, formData: FormData): Promise<CatalogFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const currency = read(formData, "currency");
  if (!SLUG.test(slug) || !UUID.test(id) || !CURRENCY.test(currency)) notFound();
  const page = `/t/${slug}/catalog/price-lists/${id}`;
  const withCost = read(formData, "withCost") === "1";
  const changes: { itemId: string; sellMinor: number | null; costMinor?: number | null }[] = [];
  for (const itemId of formData.getAll("items")) {
    if (typeof itemId !== "string" || !UUID.test(itemId)) continue;
    const sell = read(formData, `sell:${itemId}`);
    const cost = read(formData, `cost:${itemId}`);
    const unchanged =
      sell === read(formData, `was-sell:${itemId}`) &&
      (!withCost || cost === read(formData, `was-cost:${itemId}`));
    if (unchanged) continue;
    const sellMinor = sell === "" ? null : parseMoneyToMinor(sell, currency);
    const costMinor = cost === "" ? null : parseMoneyToMinor(cost, currency);
    if ((sell !== "" && sellMinor === null) || (withCost && cost !== "" && costMinor === null))
      return { error: "amount" };
    changes.push({ itemId, sellMinor, ...(withCost ? { costMinor } : {}) });
  }
  for (const change of changes) {
    const path = `/catalog/price-lists/${id}/prices/${change.itemId}`;
    const result =
      change.sellMinor === null
        ? await rawApi<{ id: string }>(path, slug, { method: "DELETE" })
        : await rawApi<{ id: string }>(path, slug, {
            method: "PUT",
            body: {
              sellMinor: change.sellMinor,
              ...(change.costMinor !== undefined ? { costMinor: change.costMinor } : {}),
            },
          });
    if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
    if (result.status === 403) forbidden();
    // An item that had no price and is emptied again answers "not found": nothing to take out.
    if (result.status >= 400 && !(change.sellMinor === null && result.status === 404))
      return { error: "generic" };
  }
  revalidatePath(page);
  redirect(`${page}?saved=1`);
}
