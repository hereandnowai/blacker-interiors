"use server";

import { parseMoneyToMinor } from "@designos/i18n";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const QUANTITY = /^\d{1,9}(\.\d{1,3})?$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const codeOf = (body: unknown): string | undefined => (body as { error?: { code?: string } }).error?.code;

/** What a vendor form answers when it is refused: a key under `vendors.errors`. */
export interface VendorState {
  error?: string;
}

/** Adds a vendor, or changes the one named by `id`. On success the vendor's page opens. */
export async function saveVendor(_previous: VendorState, formData: FormData): Promise<VendorState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const base = `/t/${slug}/buying/vendors`;
  const name = read(formData, "name").slice(0, 200);
  if (name === "") return { error: "name" };
  const email = read(formData, "email");
  if (email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "email" };
  const phone = read(formData, "phone");
  if (phone !== "" && !/^[0-9+()\- ]{5,40}$/.test(phone)) return { error: "phone" };
  const country = read(formData, "country").toUpperCase();
  if (country !== "" && !/^[A-Z]{2}$/.test(country)) return { error: "country" };
  const taxNumber = read(formData, "taxNumber").replace(/\s+/g, "").toUpperCase();
  if (taxNumber !== "" && !/^[A-Z0-9]{5,20}$/.test(taxNumber)) return { error: "taxNumber" };
  const code = read(formData, "code");
  if (code !== "" && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(code)) return { error: "code" };
  // Empty text clears a field on a change and is simply left out of a new vendor.
  const optional = (value: string): string | null => (value === "" ? null : value);
  const body: Record<string, unknown> = {
    name,
    code: optional(code),
    contactName: optional(read(formData, "contactName").slice(0, 200)),
    phone: optional(phone),
    email: optional(email),
    address: optional(read(formData, "address").slice(0, 500)),
    city: optional(read(formData, "city").slice(0, 120)),
    region: optional(read(formData, "region").slice(0, 120)),
    country: optional(country),
    taxNumber: optional(taxNumber),
    paymentTerms: optional(read(formData, "paymentTerms").slice(0, 500)),
    notes: optional(read(formData, "notes").slice(0, 2000)),
    // A new vendor is switched on; the box is only on the form that changes one.
    ...(id === "" ? {} : { active: formData.get("active") === "on" }),
  };
  const result = await rawApi<{ id: string }>(id === "" ? "/vendors" : `/vendors/${id}`, slug, {
    method: id === "" ? "POST" : "PATCH",
    body,
  });
  const page = id === "" ? `${base}/new` : `${base}/${id}`;
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200 && result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(base);
  redirect(`${base}/${(result.body as { id: string }).id}?saved=1`);
}

/** Removes a vendor with the prices kept for it, and goes back to the list. */
export async function removeVendor(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/buying/vendors`;
  const result = await rawApi<unknown>(`/vendors/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/${id}`)}`);
  if (result.status === 403) forbidden();
  // Purchase orders name it, so it stays: its page says to switch it off instead.
  if (result.status === 409) redirect(`${base}/${id}?inUse=1`);
  revalidatePath(base);
  redirect(base);
}

/**
 * Writes what the vendor charges for an item from a day on. The price is typed in major units; a pack that is the
 * item's own unit has the size 1.
 */
export async function saveVendorPrice(_previous: VendorState, formData: FormData): Promise<VendorState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/buying/vendors/${id}`;
  const catalogItemId = read(formData, "catalogItemId");
  if (!UUID.test(catalogItemId)) return { error: "item" };
  const currency = read(formData, "currency");
  if (!CURRENCY.test(currency)) return { error: "generic" };
  const priceMinor = parseMoneyToMinor(read(formData, "price"), currency);
  if (priceMinor === null || priceMinor < 0) return { error: "price" };
  const packSize = read(formData, "packSize") || "1";
  if (!QUANTITY.test(packSize) || Number(packSize) <= 0) return { error: "packSize" };
  const minPacks = read(formData, "minPacks");
  if (minPacks !== "" && (!QUANTITY.test(minPacks) || Number(minPacks) <= 0)) return { error: "minPacks" };
  const leadDays = read(formData, "leadDays");
  if (leadDays !== "" && (!/^\d{1,3}$/.test(leadDays) || Number(leadDays) > 365))
    return { error: "leadDays" };
  const validFrom = read(formData, "validFrom");
  if (!DATE.test(validFrom)) return { error: "validFrom" };
  const optional = (value: string): string | null => (value === "" ? null : value);
  const result = await rawApi<unknown>(`/vendors/${id}/prices`, slug, {
    method: "PUT",
    body: {
      catalogItemId,
      currency,
      priceMinor,
      packSize,
      packLabel: optional(read(formData, "packLabel").slice(0, 60)),
      minPacks: optional(minPacks),
      leadDays: leadDays === "" ? null : Number(leadDays),
      vendorCode: optional(read(formData, "vendorCode").slice(0, 60)),
      validFrom,
      note: optional(read(formData, "note").slice(0, 500)),
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  redirect(`${page}?priced=1`);
}

/** Removes one price of a vendor. */
export async function removeVendorPrice(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const priceId = read(formData, "priceId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(priceId)) notFound();
  const page = `/t/${slug}/buying/vendors/${id}`;
  const result = await rawApi<unknown>(`/vendors/${id}/prices/${priceId}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(page);
  redirect(page);
}
