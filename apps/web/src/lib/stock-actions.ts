"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import { STOCK_ENTRIES, type StockEntry } from "@/lib/stock";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QUANTITY = /^\d{1,9}(\.\d{1,3})?$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const codeOf = (body: unknown): string | undefined => (body as { error?: { code?: string } }).error?.code;

/** What a stock form answers when it is refused: a key under `stock.errors`. */
export interface StockState {
  error?: string;
}

/** Sends a change to the API and comes back to `page`, or says why not. */
async function send(
  slug: string,
  page: string,
  path: string,
  method: "POST" | "PUT" | "PATCH",
  body: Record<string, unknown>,
): Promise<StockState> {
  const result = await rawApi<unknown>(path, slug, { method, body });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200 && result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(`/t/${slug}/buying/stock`);
  redirect(page);
}

/** A place chosen on a form: "l:<id>" for a place that exists, "p:<id>" for the site of a project. */
const placeOf = (value: string): { locationId: string } | { siteOfProjectId: string } | null => {
  const id = value.slice(2);
  if (!UUID.test(id)) return null;
  if (value.startsWith("l:")) return { locationId: id };
  if (value.startsWith("p:")) return { siteOfProjectId: id };
  return null;
};

/** Adds a store. */
export async function addStore(_previous: StockState, formData: FormData): Promise<StockState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const name = read(formData, "name").slice(0, 120);
  if (name === "") return { error: "storeName" };
  return send(slug, `/t/${slug}/buying/stock`, "/stock/locations", "POST", { name });
}

/** Switches a place off or on. */
export async function switchPlace(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  await send(slug, `/t/${slug}/buying/stock`, `/stock/locations/${id}`, "PATCH", {
    active: read(formData, "active") === "true",
  });
}

/** Records a movement by hand: a count, an issue to a project, what came back, or a correction. */
export async function recordStock(_previous: StockState, formData: FormData): Promise<StockState> {
  const slug = read(formData, "slug");
  const itemId = read(formData, "itemId");
  if (!SLUG.test(slug) || !UUID.test(itemId)) notFound();
  const entry = read(formData, "entry") as StockEntry;
  if (!STOCK_ENTRIES.includes(entry)) return { error: "generic" };
  const place = placeOf(read(formData, "place"));
  if (!place) return { error: "place" };
  const quantity = read(formData, "quantity").replace(/,/g, "");
  if (!QUANTITY.test(quantity) || Number(quantity) <= 0) return { error: "quantity" };
  const movedOn = read(formData, "movedOn");
  if (movedOn !== "" && !DATE.test(movedOn)) return { error: "date" };
  const projectId = read(formData, "projectId");
  const forProject = entry === "issue" || entry === "return";
  if (forProject && !UUID.test(projectId)) return { error: "project" };
  const note = read(formData, "note").slice(0, 500);
  return send(slug, `/t/${slug}/buying/stock/item?id=${itemId}`, "/stock/movements", "POST", {
    kind: entry === "adjust_in" || entry === "adjust_out" ? "adjustment" : entry,
    ...(entry === "adjust_in" ? { direction: "in" } : entry === "adjust_out" ? { direction: "out" } : {}),
    ...place,
    catalogItemId: itemId,
    quantity,
    ...(forProject ? { projectId } : {}),
    ...(movedOn ? { movedOn } : {}),
    ...(note ? { note } : {}),
  });
}

/** Moves stock from one place to another. */
export async function moveStock(_previous: StockState, formData: FormData): Promise<StockState> {
  const slug = read(formData, "slug");
  const itemId = read(formData, "itemId");
  if (!SLUG.test(slug) || !UUID.test(itemId)) notFound();
  const from = placeOf(read(formData, "from"));
  if (!from || !("locationId" in from)) return { error: "place" };
  const to = placeOf(read(formData, "to"));
  if (!to) return { error: "place" };
  if ("locationId" in to && to.locationId === from.locationId) return { error: "same_place" };
  const quantity = read(formData, "quantity").replace(/,/g, "");
  if (!QUANTITY.test(quantity) || Number(quantity) <= 0) return { error: "quantity" };
  const note = read(formData, "note").slice(0, 500);
  return send(slug, `/t/${slug}/buying/stock/item?id=${itemId}`, "/stock/transfers", "POST", {
    fromLocationId: from.locationId,
    ...("locationId" in to ? { toLocationId: to.locationId } : { toSiteOfProjectId: to.siteOfProjectId }),
    catalogItemId: itemId,
    quantity,
    ...(note ? { note } : {}),
  });
}

/** Sets the level at or below which an item is running low; left empty, the level is taken away. */
export async function setLowLevel(_previous: StockState, formData: FormData): Promise<StockState> {
  const slug = read(formData, "slug");
  const itemId = read(formData, "itemId");
  if (!SLUG.test(slug) || !UUID.test(itemId)) notFound();
  const level = read(formData, "level").replace(/,/g, "");
  if (level !== "" && !QUANTITY.test(level)) return { error: "level" };
  return send(
    slug,
    `/t/${slug}/buying/stock/item?id=${itemId}`,
    `/stock/items/${itemId}/reorder-level`,
    "PUT",
    {
      level: level === "" ? null : level,
    },
  );
}
