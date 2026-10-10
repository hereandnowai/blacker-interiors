"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import { QUANTITY_UNITS } from "@/lib/catalog";
import { CUT_LIST_FILE_BYTES } from "@/lib/production";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QUANTITY = /^\d{1,9}(\.\d{1,3})?$/;
const MILLIMETRES = /^\d{1,7}(\.\d{1,3})?$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (formData: FormData, key: string): string[] =>
  formData.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));
const refusal = (body: unknown): string => (body as { error?: { code?: string } }).error?.code ?? "generic";

/** What a form of a production order answers when it is refused: a key under `production.errors`. */
export interface ProductionState {
  error?: string;
}

/**
 * Saves a production order: a new one for a project, or one that has not gone out, as a whole. A row left
 * without a description is left out.
 */
export async function saveProductionOrder(
  _previous: ProductionState,
  formData: FormData,
): Promise<ProductionState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id)) || !UUID.test(projectId)) notFound();
  const base = `/t/${slug}/production`;
  const page = id === "" ? `${base}/new?project=${projectId}` : `${base}/${id}`;
  const title = read(formData, "title").slice(0, 200);
  if (title === "") return { error: "title" };
  const dueOn = read(formData, "dueOn");
  if (dueOn !== "" && !DATE.test(dueOn)) return { error: "date" };
  // "<contract id>:<line>", or nothing.
  const payment = read(formData, "payment");
  const [contractId = "", line = ""] = payment.split(":");
  if (payment !== "" && (!UUID.test(contractId) || !/^\d{1,2}$/.test(line))) return { error: "generic" };
  const descriptions = all(formData, "description");
  const quantities = all(formData, "quantity");
  const units = all(formData, "unit");
  const items: { description: string; quantity: string; unit: string }[] = [];
  for (const [i, description] of descriptions.entries()) {
    if (description === "") continue;
    const quantity = (quantities[i] ?? "").replace(/,/g, "");
    if (!QUANTITY.test(quantity) || Number(quantity) <= 0) return { error: "quantity" };
    const unit = units[i] ?? "";
    if (!(QUANTITY_UNITS as readonly string[]).includes(unit)) return { error: "generic" };
    items.push({ description: description.slice(0, 200), quantity, unit });
  }
  if (items.length === 0) return { error: "items_none" };
  const notes = read(formData, "notes").slice(0, 2000);
  const result = await rawApi<{ id: string }>(
    id === "" ? "/production-orders" : `/production-orders/${id}`,
    slug,
    {
      method: id === "" ? "POST" : "PUT",
      body: {
        projectId,
        title,
        dueOn: dueOn === "" ? null : dueOn,
        notes: notes === "" ? null : notes,
        contractId: payment === "" ? null : contractId,
        paymentLine: payment === "" ? null : Number(line),
        items,
      },
    },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200 && result.status !== 201) return { error: refusal(result.body) };
  revalidatePath(base);
  redirect(`${base}/${(result.body as { id: string }).id}`);
}

/** Sends a step of an order's life to the API and comes back to the order, or says why not. */
async function step(
  formData: FormData,
  what: string,
  body: Record<string, unknown>,
): Promise<ProductionState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/production/${id}`;
  const result = await rawApi<unknown>(`/production-orders/${id}/${what}`, slug, { method: "POST", body });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(`/t/${slug}/production`);
  redirect(page);
}

export async function advanceProduction(
  _previous: ProductionState,
  formData: FormData,
): Promise<ProductionState> {
  return step(formData, "advance", {});
}

export async function sendProductionBack(
  _previous: ProductionState,
  formData: FormData,
): Promise<ProductionState> {
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return step(formData, "back", { reason });
}

export async function cancelProduction(
  _previous: ProductionState,
  formData: FormData,
): Promise<ProductionState> {
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return step(formData, "cancel", { reason });
}

/** Removes an order that was never started, and goes back to the list. */
export async function removeProduction(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/production`;
  const result = await rawApi<unknown>(`/production-orders/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/${id}`)}`);
  if (result.status === 403) forbidden();
  revalidatePath(base);
  // Started, or with materials, meanwhile: the order's page shows how things stand.
  if (result.status !== 200) redirect(`${base}/${id}`);
  redirect(base);
}

/** Saves the cut list as it is typed, as a whole. A row left without a part's name is left out. */
export async function saveCutList(_previous: ProductionState, formData: FormData): Promise<ProductionState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/production/${id}`;
  const names = all(formData, "part");
  const column = (key: string): string[] => all(formData, key).map((v) => v.replace(/,/g, ""));
  const lengths = column("lengthMm");
  const widths = column("widthMm");
  const thicknesses = column("thicknessMm");
  const quantities = column("quantity");
  const materials = all(formData, "material");
  const long = all(formData, "bandLong");
  const short = all(formData, "bandShort");
  const parts: Record<string, unknown>[] = [];
  for (const [i, part] of names.entries()) {
    if (part === "") continue;
    const size = (value: string | undefined): string | null =>
      value !== undefined && MILLIMETRES.test(value) && Number(value) > 0 ? value : null;
    const lengthMm = size(lengths[i]);
    const widthMm = size(widths[i]);
    const thicknessMm = size(thicknesses[i]);
    if (lengthMm === null || widthMm === null || thicknessMm === null) return { error: "size" };
    const quantity = quantities[i] ?? "";
    if (!/^\d{1,6}$/.test(quantity) || Number(quantity) < 1 || Number(quantity) > 100000)
      return { error: "pieces" };
    const material = (materials[i] ?? "").slice(0, 120);
    if (material === "") return { error: "material" };
    const band = (value: string | undefined): number | null =>
      value === "0" || value === "1" || value === "2" ? Number(value) : null;
    const bandLong = band(long[i]);
    const bandShort = band(short[i]);
    if (bandLong === null || bandShort === null) return { error: "generic" };
    parts.push({
      part: part.slice(0, 120),
      lengthMm,
      widthMm,
      thicknessMm,
      quantity: Number(quantity),
      material,
      bandLong,
      bandShort,
    });
  }
  const result = await rawApi<unknown>(`/production-orders/${id}/cut-list`, slug, {
    method: "PUT",
    body: { parts },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(page);
  redirect(`${page}?cut=saved#cut-list`);
}

/**
 * Reads a cut list from a CSV file and puts it in place of the one that is there. A file that cannot be read
 * changes nothing: the page then says which row is wrong, and what is wrong with it.
 */
export async function importCutList(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/production/${id}`;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) redirect(`${page}?csv=empty#cut-list`);
  if (file.size > CUT_LIST_FILE_BYTES) redirect(`${page}?csv=too_large#cut-list`);
  const csv = await file.text();
  const result = await rawApi<unknown>(`/production-orders/${id}/cut-list/import`, slug, {
    method: "POST",
    body: { csv },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) {
    const error = (
      result.body as { error?: { code?: string; details?: { problem?: string; line?: number } } }
    ).error;
    const problem = error?.code === "cut_list_invalid" ? (error.details?.problem ?? "unreadable") : "refused";
    const line = error?.details?.line;
    redirect(`${page}?csv=${problem}${line === undefined ? "" : `&line=${String(line)}`}#cut-list`);
  }
  revalidatePath(page);
  redirect(`${page}?cut=saved#cut-list`);
}

/** Issues a material from a place in stock for this order, or takes back what was not used. */
export async function moveMaterial(_previous: ProductionState, formData: FormData): Promise<ProductionState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/production/${id}`;
  const kind = read(formData, "kind");
  if (kind !== "issue" && kind !== "return") return { error: "generic" };
  const catalogItemId = read(formData, "catalogItemId");
  if (!UUID.test(catalogItemId)) return { error: "item" };
  const locationId = read(formData, "locationId");
  if (!UUID.test(locationId)) return { error: "place" };
  const quantity = read(formData, "quantity").replace(/,/g, "");
  if (!QUANTITY.test(quantity) || Number(quantity) <= 0) return { error: "quantity" };
  const result = await rawApi<unknown>("/stock/movements", slug, {
    method: "POST",
    body: { kind, locationId, catalogItemId, quantity, productionOrderId: id },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 201) return { error: refusal(result.body) };
  revalidatePath(page);
  revalidatePath(`/t/${slug}/buying/stock`);
  redirect(`${page}#materials`);
}
