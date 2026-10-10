"use server";

import { parseMoneyToMinor } from "@designos/i18n";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import type { VendorPrices } from "@/lib/vendors";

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

/** What an order's form answers when it is refused: a key under `orders.errors`. */
export interface OrderState {
  error?: string;
}

/** The key for what the API refused: its own code, or what it found wrong with a line. */
const refusal = (body: unknown): string => {
  const error = (body as { error?: { code?: string } }).error;
  return error?.code ?? "generic";
};

/**
 * Saves a purchase order: a new one, or a draft as a whole. A line left without an item is left out. A line whose
 * price is left empty takes the vendor's current price for that item, with the pack it comes in; one the vendor
 * has no price for needs its price typed.
 */
export async function saveOrder(_previous: OrderState, formData: FormData): Promise<OrderState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const base = `/t/${slug}/buying/orders`;
  const page = id === "" ? `${base}/new` : `${base}/${id}`;
  const vendorId = read(formData, "vendorId");
  if (!UUID.test(vendorId)) return { error: "vendor" };
  const currency = read(formData, "currency");
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "generic" };
  const projectId = read(formData, "projectId");
  if (projectId !== "" && !UUID.test(projectId)) return { error: "generic" };
  const place = read(formData, "deliverTo");
  const placeId = place.slice(2);
  if (place !== "" && (!UUID.test(placeId) || !/^[lp]:/.test(place))) return { error: "generic" };
  const expectedOn = read(formData, "expectedOn");
  if (expectedOn !== "" && !DATE.test(expectedOn)) return { error: "date" };
  const treatment = read(formData, "taxTreatment");
  if (!["same_state", "other_state", "none"].includes(treatment)) return { error: "generic" };

  // What the vendor charges today, for the lines whose price is left empty.
  const listed = await rawApi<VendorPrices>(`/vendors/${vendorId}/prices`, slug);
  if (!listed || listed.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  const prices = new Map(
    (listed.status === 200 ? (listed.body as VendorPrices).items : [])
      .filter((p) => p.current && p.currency === currency)
      .map((p) => [p.catalogItemId, p]),
  );

  const items = all(formData, "catalogItemId");
  const packs = all(formData, "packs");
  const typed = all(formData, "price");
  const sizes = all(formData, "packSize");
  const labels = all(formData, "packLabel");
  const rates = all(formData, "taxRate");
  const lines: Record<string, unknown>[] = [];
  for (const [i, catalogItemId] of items.entries()) {
    if (catalogItemId === "") continue;
    if (!UUID.test(catalogItemId)) return { error: "generic" };
    const count = (packs[i] ?? "").replace(/,/g, "");
    if (!QUANTITY.test(count) || Number(count) <= 0) return { error: "packs" };
    const known = prices.get(catalogItemId);
    const price = typed[i] ?? "";
    let priceMinor: number;
    let packSize = (sizes[i] ?? "").replace(/,/g, "");
    let packLabel = labels[i] ?? "";
    if (price === "") {
      if (!known) return { error: "price_needed" };
      priceMinor = known.priceMinor;
      if (packSize === "") packSize = known.packSize;
      if (packLabel === "") packLabel = known.packLabel ?? "";
    } else {
      const parsed = parseMoneyToMinor(price, currency);
      if (parsed === null || parsed < 0) return { error: "price" };
      priceMinor = parsed;
    }
    if (packSize === "") packSize = "1";
    if (!QUANTITY.test(packSize) || Number(packSize) <= 0) return { error: "packSize" };
    const taxRate = rates[i] ?? "";
    if (taxRate !== "" && (!/^\d{1,3}(\.\d{1,2})?$/.test(taxRate) || Number(taxRate) > 100))
      return { error: "taxRate" };
    lines.push({
      catalogItemId,
      packs: count,
      packSize,
      packLabel: packLabel === "" ? null : packLabel.slice(0, 60),
      priceMinor,
      taxRate: taxRate === "" ? null : taxRate,
      vendorCode: known?.vendorCode ?? null,
    });
  }
  if (lines.length === 0) return { error: "lines_none" };
  const notes = read(formData, "notes").slice(0, 2000);
  const result = await rawApi<{ id: string }>(
    id === "" ? "/purchase-orders" : `/purchase-orders/${id}`,
    slug,
    {
      method: id === "" ? "POST" : "PUT",
      body: {
        vendorId,
        projectId: projectId === "" ? null : projectId,
        ...(place.startsWith("l:") ? { deliverToLocationId: placeId } : {}),
        ...(place.startsWith("p:") ? { deliverToSiteOfProjectId: placeId } : {}),
        taxTreatment: treatment,
        expectedOn: expectedOn === "" ? null : expectedOn,
        notes: notes === "" ? null : notes,
        lines,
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
async function step(formData: FormData, what: string, body: Record<string, unknown>): Promise<OrderState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/buying/orders/${id}`;
  const result = await rawApi<unknown>(`/purchase-orders/${id}/${what}`, slug, { method: "POST", body });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(`/t/${slug}/buying/orders`);
  redirect(page);
}

export async function placeOrder(_previous: OrderState, formData: FormData): Promise<OrderState> {
  return step(formData, "order", {});
}

export async function requestOrderApproval(_previous: OrderState, formData: FormData): Promise<OrderState> {
  return step(formData, "request", {});
}

export async function sendOrderBack(_previous: OrderState, formData: FormData): Promise<OrderState> {
  const note = read(formData, "note").slice(0, 1000);
  if (note === "") return { error: "note" };
  return step(formData, "return", { note });
}

export async function cancelOrder(_previous: OrderState, formData: FormData): Promise<OrderState> {
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return step(formData, "cancel", { reason });
}

export async function closeOrder(_previous: OrderState, formData: FormData): Promise<OrderState> {
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return step(formData, "close", { reason });
}

/** The lines of a delivery or a return: the rows whose packs are filled in. */
function goodsLines(formData: FormData): { lineId: string; packs: string }[] | string {
  const ids = all(formData, "lineId");
  const packs = all(formData, "packs");
  const lines: { lineId: string; packs: string }[] = [];
  for (const [i, lineId] of ids.entries()) {
    const count = (packs[i] ?? "").replace(/,/g, "");
    if (count === "" || Number(count) === 0) continue;
    if (!UUID.test(lineId)) return "generic";
    if (!QUANTITY.test(count)) return "packs";
    lines.push({ lineId, packs: count });
  }
  return lines.length === 0 ? "goods_none" : lines;
}

/** Sends goods received or returned to the API and comes back to the order, or says why not. */
async function goods(
  formData: FormData,
  what: "receipts" | "returns",
  body: Record<string, unknown>,
): Promise<OrderState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/buying/orders/${id}`;
  const result = await rawApi<unknown>(`/purchase-orders/${id}/${what}`, slug, { method: "POST", body });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 201) return { error: refusal(result.body) };
  revalidatePath(`/t/${slug}/buying`);
  redirect(page);
}

/** Records a delivery: the packs of each line that arrived, where they went, and the vendor's bill if there is one. */
export async function receiveGoods(_previous: OrderState, formData: FormData): Promise<OrderState> {
  const lines = goodsLines(formData);
  if (typeof lines === "string") return { error: lines };
  const place = read(formData, "place");
  const placeId = place.slice(2);
  if (!UUID.test(placeId) || !/^[lp]:/.test(place)) return { error: "place" };
  const receivedOn = read(formData, "receivedOn");
  if (receivedOn !== "" && !DATE.test(receivedOn)) return { error: "date" };
  const billDate = read(formData, "vendorBillDate");
  if (billDate !== "" && !DATE.test(billDate)) return { error: "date" };
  const bill = read(formData, "vendorBillNumber").slice(0, 60);
  const note = read(formData, "note").slice(0, 1000);
  return goods(formData, "receipts", {
    lines,
    ...(place.startsWith("l:") ? { locationId: placeId } : { siteOfProjectId: placeId }),
    ...(receivedOn ? { receivedOn } : {}),
    ...(bill ? { vendorBillNumber: bill } : {}),
    ...(billDate ? { vendorBillDate: billDate } : {}),
    ...(note ? { note } : {}),
  });
}

/** Records goods sent back to the vendor, out of the place they are in, with the reason. */
export async function returnGoods(_previous: OrderState, formData: FormData): Promise<OrderState> {
  const lines = goodsLines(formData);
  if (typeof lines === "string") return { error: lines };
  const place = read(formData, "place");
  if (!place.startsWith("l:") || !UUID.test(place.slice(2))) return { error: "place" };
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return goods(formData, "returns", { lines, locationId: place.slice(2), reason });
}

/** Removes an order that never went out, and goes back to the list. */
export async function removeOrder(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/buying/orders`;
  const result = await rawApi<unknown>(`/purchase-orders/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/${id}`)}`);
  if (result.status === 403) forbidden();
  revalidatePath(base);
  // Not a draft any more: the order's page shows how things stand.
  if (result.status !== 200) redirect(`${base}/${id}`);
  redirect(base);
}

/** Saves how orders, goods received and requests for prices are numbered, and the approval limit. */
export async function saveBuyingSettings(_previous: OrderState, formData: FormData): Promise<OrderState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/buying/orders`;
  const order = read(formData, "prefixOrder");
  const receipt = read(formData, "prefixReceipt");
  const rfq = read(formData, "prefixRfq");
  const production = read(formData, "prefixProduction");
  if (![order, receipt, rfq, production].every((prefix) => /^[A-Za-z0-9]{1,6}$/.test(prefix)))
    return { error: "prefix" };
  const limit = read(formData, "approvalLimit").replace(/,/g, "");
  if (limit !== "" && !/^\d{1,12}(\.\d{1,3})?$/.test(limit)) return { error: "limit" };
  const result = await rawApi<unknown>("/purchasing-settings", slug, {
    method: "PUT",
    body: {
      prefixes: { purchase_order: order, goods_receipt: receipt, rfq, production_order: production },
      approvalLimit: limit === "" ? null : limit,
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(page);
  redirect(`${page}?settings=saved`);
}
