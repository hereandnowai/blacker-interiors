"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const codeOf = (body: unknown): string | undefined => (body as { error?: { code?: string } }).error?.code;

/** What a form on an invoice answers when it is refused: a key under `invoices.errors`. */
export interface InvoiceState {
  error?: string;
}

/** Raises an invoice in draft for a line of a contract's payment schedule, and opens it. */
export async function raiseInvoice(_previous: InvoiceState, formData: FormData): Promise<InvoiceState> {
  const slug = read(formData, "slug");
  const contractId = read(formData, "contractId");
  const milestone = read(formData, "milestone");
  const kind = read(formData, "kind");
  if (!SLUG.test(slug) || !UUID.test(contractId) || !/^\d{1,2}$/.test(milestone)) notFound();
  if (kind !== "tax_invoice" && kind !== "proforma") notFound();
  const page = `/t/${slug}/contracts/${contractId}`;
  const result = await rawApi<{ id: string }>(`/contracts/${contractId}/invoices`, slug, {
    method: "POST",
    body: { milestone: Number(milestone), kind },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  redirect(`/t/${slug}/invoices/${(result.body as { id: string }).id}`);
}

/** Issues a draft: its date, when it falls due, the client's tax number if they have one, and a note. */
export async function issueInvoice(_previous: InvoiceState, formData: FormData): Promise<InvoiceState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const issueDate = read(formData, "issueDate");
  const dueDate = read(formData, "dueDate");
  if ((issueDate !== "" && !DATE.test(issueDate)) || (dueDate !== "" && !DATE.test(dueDate)))
    return { error: "dates" };
  const buyerTaxNumber = read(formData, "buyerTaxNumber").replace(/\s+/g, "");
  if (buyerTaxNumber !== "" && !/^[A-Za-z0-9]{5,20}$/.test(buyerTaxNumber))
    return { error: "buyerTaxNumber" };
  const notes = read(formData, "notes").slice(0, 2000);
  const result = await rawApi<{ id: string }>(`/invoices/${id}/issue`, slug, {
    method: "POST",
    body: {
      ...(issueDate ? { issueDate } : {}),
      ...(dueDate ? { dueDate } : {}),
      ...(buyerTaxNumber ? { buyerTaxNumber } : {}),
      ...(notes ? { notes } : {}),
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  redirect(page);
}

/** Cancels a proforma that was issued, with the reason. */
export async function cancelInvoice(_previous: InvoiceState, formData: FormData): Promise<InvoiceState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  const result = await rawApi<{ id: string }>(`/invoices/${id}/cancel`, slug, {
    method: "POST",
    body: { reason },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  redirect(page);
}

/** Removes an invoice that was never issued, and goes back to its contract. */
export async function deleteInvoice(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const contractId = read(formData, "contractId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(contractId)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const result = await rawApi<{ id: string }>(`/invoices/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  // Not a draft any more: the invoice's page shows how things stand.
  if (result.status !== 200) redirect(page);
  revalidatePath(`/t/${slug}/contracts/${contractId}`);
  redirect(`/t/${slug}/contracts/${contractId}`);
}
