"use server";

import { parseMoneyToMinor } from "@designos/i18n";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import { RFQ_LINES_MAX, RFQ_VENDORS_MAX } from "@/lib/rfqs";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QUANTITY = /^\d{1,9}(\.\d{1,3})?$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (formData: FormData, key: string): string[] =>
  formData.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));

/** What a form of a request for prices answers when it is refused: a key under `rfqs.errors`. */
export interface RfqState {
  error?: string;
}

const refusal = (body: unknown): string => {
  const error = (body as { error?: { code?: string } }).error;
  return error?.code ?? "generic";
};

/** Writes a request for prices: what is needed and who is asked. A line left without an item is left out. */
export async function saveRfq(_previous: RfqState, formData: FormData): Promise<RfqState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const base = `/t/${slug}/buying/rfqs`;
  const projectId = read(formData, "projectId");
  if (projectId !== "" && !UUID.test(projectId)) return { error: "generic" };
  const neededBy = read(formData, "neededBy");
  if (neededBy !== "" && !DATE.test(neededBy)) return { error: "date" };
  const items = all(formData, "catalogItemId");
  const quantities = all(formData, "quantity");
  const lines: { catalogItemId: string; quantity: string }[] = [];
  for (const [i, catalogItemId] of items.entries()) {
    if (catalogItemId === "") continue;
    if (!UUID.test(catalogItemId)) return { error: "generic" };
    const quantity = (quantities[i] ?? "").replace(/,/g, "");
    if (!QUANTITY.test(quantity) || Number(quantity) <= 0) return { error: "quantity" };
    lines.push({ catalogItemId, quantity });
  }
  if (lines.length === 0) return { error: "lines_none" };
  if (lines.length > RFQ_LINES_MAX) return { error: "lines_many" };
  const vendorIds = [...new Set(all(formData, "vendorId").filter((id) => id !== ""))];
  if (!vendorIds.every((id) => UUID.test(id))) return { error: "generic" };
  if (vendorIds.length > RFQ_VENDORS_MAX) return { error: "vendors_many" };
  const notes = read(formData, "notes").slice(0, 2000);
  const result = await rawApi<{ id: string }>("/rfqs", slug, {
    method: "POST",
    body: {
      projectId: projectId === "" ? null : projectId,
      neededBy: neededBy === "" ? null : neededBy,
      notes: notes === "" ? null : notes,
      lines,
      vendorIds,
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/new`)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 201) return { error: refusal(result.body) };
  revalidatePath(base);
  redirect(`${base}/${(result.body as { id: string }).id}`);
}

/** Sends one step of a request to the API and comes back to the request, or says why not. */
async function step(
  formData: FormData,
  path: string,
  init: { method: "POST" | "PUT" | "DELETE"; body?: Record<string, unknown> },
): Promise<RfqState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/buying/rfqs/${id}`;
  const result = await rawApi<unknown>(`/rfqs/${id}${path}`, slug, init);
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(`/t/${slug}/buying/rfqs`);
  redirect(page);
}

/** Notes one more vendor that was asked. */
export async function askVendor(_previous: RfqState, formData: FormData): Promise<RfqState> {
  const vendorId = read(formData, "vendorId");
  if (!UUID.test(vendorId)) return { error: "vendor" };
  return step(formData, "/vendors", { method: "POST", body: { vendorId } });
}

/** Takes a vendor off the request, with its answer. */
export async function unaskVendor(_previous: RfqState, formData: FormData): Promise<RfqState> {
  const askedId = read(formData, "askedId");
  if (!UUID.test(askedId)) notFound();
  return step(formData, `/vendors/${askedId}`, { method: "DELETE" });
}

/**
 * Records what a vendor answered: the price of a pack, and what a pack holds, for the lines it gave a price for,
 * or that it cannot supply. A line whose price is left empty is one the vendor did not price.
 */
export async function saveAnswer(_previous: RfqState, formData: FormData): Promise<RfqState> {
  const askedId = read(formData, "askedId");
  if (!UUID.test(askedId)) notFound();
  const currency = read(formData, "currency");
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "generic" };
  const note = read(formData, "note").slice(0, 1000);
  const answeredOn = read(formData, "answeredOn");
  if (answeredOn !== "" && !DATE.test(answeredOn)) return { error: "date" };
  const path = `/vendors/${askedId}/answer`;
  if (read(formData, "declined") === "on")
    return step(formData, path, {
      method: "PUT",
      body: { declined: true, note: note === "" ? null : note, ...(answeredOn ? { answeredOn } : {}) },
    });
  const days = read(formData, "leadDays");
  if (days !== "" && (!/^\d{1,3}$/.test(days) || Number(days) > 365)) return { error: "leadDays" };
  const lineIds = all(formData, "lineId");
  const prices = all(formData, "price");
  const sizes = all(formData, "packSize");
  const labels = all(formData, "packLabel");
  const offers: Record<string, unknown>[] = [];
  for (const [i, lineId] of lineIds.entries()) {
    const price = prices[i] ?? "";
    if (price === "") continue;
    if (!UUID.test(lineId)) return { error: "generic" };
    const priceMinor = parseMoneyToMinor(price, currency);
    if (priceMinor === null || priceMinor < 0) return { error: "price" };
    const packSize = (sizes[i] ?? "").replace(/,/g, "") || "1";
    if (!QUANTITY.test(packSize) || Number(packSize) <= 0) return { error: "packSize" };
    const packLabel = (labels[i] ?? "").slice(0, 60);
    offers.push({ lineId, priceMinor, packSize, packLabel: packLabel === "" ? null : packLabel });
  }
  if (offers.length === 0) return { error: "prices_none" };
  return step(formData, path, {
    method: "PUT",
    body: {
      offers,
      leadDays: days === "" ? null : Number(days),
      note: note === "" ? null : note,
      ...(answeredOn ? { answeredOn } : {}),
    },
  });
}

export async function closeRfq(_previous: RfqState, formData: FormData): Promise<RfqState> {
  return step(formData, "/close", { method: "POST", body: {} });
}

export async function reopenRfq(_previous: RfqState, formData: FormData): Promise<RfqState> {
  return step(formData, "/reopen", { method: "POST", body: {} });
}

/** Makes a draft purchase order from an answer and opens it. */
export async function orderFromAnswer(_previous: RfqState, formData: FormData): Promise<RfqState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const askedId = read(formData, "askedId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(askedId)) notFound();
  const page = `/t/${slug}/buying/rfqs/${id}`;
  const result = await rawApi<{ id: string }>(`/rfqs/${id}/vendors/${askedId}/order`, slug, {
    method: "POST",
    body: {},
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 201) return { error: refusal(result.body) };
  revalidatePath(`/t/${slug}/buying`);
  redirect(`/t/${slug}/buying/orders/${(result.body as { id: string }).id}`);
}

/** Removes a request no order was made from, and goes back to the list. */
export async function removeRfq(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/buying/rfqs`;
  const result = await rawApi<unknown>(`/rfqs/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/${id}`)}`);
  if (result.status === 403) forbidden();
  revalidatePath(base);
  // An order was made from it meanwhile: its page shows how things stand.
  if (result.status !== 200) redirect(`${base}/${id}`);
  redirect(base);
}
