"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { UPLOAD_MAX_BYTES, UPLOAD_TYPES } from "@designos/config";
import { rawApi, rawApiUpload } from "@/lib/api";
import { PAYMENT_METHODS } from "@/lib/invoices";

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

/** Where an invoice's PDF stands. `problem` is a key under `quotes.pdf`, which every PDF panel shares. */
export interface InvoicePdfState {
  ok: boolean;
  id?: string;
  status?: "pending" | "ready" | "failed";
  problem?: string;
  signIn?: boolean;
}

const pdfState = (result: Awaited<ReturnType<typeof rawApi>>, started: boolean): InvoicePdfState => {
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status !== 200 && result.status !== 202)
    return { ok: false, problem: started && result.status === 503 ? "busy" : "failed" };
  const body = result.body as { id: string; status: "pending" | "ready" | "failed" };
  return { ok: true, id: body.id, status: body.status };
};
/** A server action is called from the browser: what arrives is checked, whatever the types say. */
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Asks for an issued invoice as a PDF in a language. The worker prints it; `invoicePdfState` says when it is there. */
export async function requestInvoicePdf(input: {
  slug: unknown;
  id: unknown;
  locale: unknown;
}): Promise<InvoicePdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const locale = text(input.locale);
  if (!SLUG.test(slug) || !UUID.test(id) || !/^(en|ta|hi|ar)$/.test(locale))
    return { ok: false, problem: "failed" };
  return pdfState(
    await rawApi<{ id: string }>(`/invoices/${id}/pdf`, slug, { method: "POST", body: { locale } }),
    true,
  );
}

export async function invoicePdfState(input: {
  slug: unknown;
  id: unknown;
  documentId: unknown;
}): Promise<InvoicePdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const documentId = text(input.documentId);
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(documentId)) return { ok: false, problem: "failed" };
  return pdfState(await rawApi<{ id: string }>(`/invoices/${id}/pdf/${documentId}`, slug), false);
}

/** A file from a form, if one was chosen and it can be one that is taken; else why not, or nothing. */
function chosenFile(formData: FormData, key: string): File | "too_large" | "file_kind" | null {
  const file = formData.get(key);
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > UPLOAD_MAX_BYTES) return "too_large";
  if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) return "file_kind";
  return file;
}

/**
 * Records money that arrived for an invoice: the amount as it is typed, how it came, the day and the reference.
 * A proof chosen in the same form is attached to the new payment. The API decides whether the amount can be taken.
 */
export async function recordPayment(_previous: InvoiceState, formData: FormData): Promise<InvoiceState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const amount = read(formData, "amount").replace(/[\s,]/g, "");
  if (!/^\d{1,13}(\.\d{1,3})?$/.test(amount)) return { error: "amount" };
  const method = read(formData, "method");
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) return { error: "generic" };
  const paidOn = read(formData, "paidOn");
  if (!DATE.test(paidOn)) return { error: "dates" };
  const proof = chosenFile(formData, "proof");
  if (proof === "too_large" || proof === "file_kind") return { error: proof };
  const reference = read(formData, "reference").slice(0, 100);
  const notes = read(formData, "notes").slice(0, 1000);
  const result = await rawApi<{ items: { id: string }[] }>(`/invoices/${id}/payments`, slug, {
    method: "POST",
    body: {
      amount,
      method,
      paidOn,
      ...(reference ? { reference } : {}),
      ...(notes ? { notes } : {}),
      ...(formData.get("sameReference") === "on" ? { sameReference: true } : {}),
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  if (proof) {
    // The newest payment is the one just recorded.
    const paymentId = (result.body as { items: { id: string }[] }).items.at(-1)?.id;
    const kept = paymentId
      ? await rawApiUpload<unknown>(`/payments/${paymentId}/proofs`, slug, {
          bytes: Buffer.from(await proof.arrayBuffer()),
          contentType: proof.type,
          name: proof.name,
        })
      : null;
    // The payment is recorded either way; a proof that could not be kept is said, and can be attached again.
    if (kept?.status !== 201) redirect(`${page}?proof=failed`);
  }
  redirect(page);
}

/** Takes back a payment that was recorded by mistake, with the reason. */
export async function voidPayment(_previous: InvoiceState, formData: FormData): Promise<InvoiceState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const paymentId = read(formData, "paymentId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(paymentId)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "voidReason" };
  const result = await rawApi<unknown>(`/payments/${paymentId}/void`, slug, {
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

/** Attaches the proof of a payment that is already recorded. */
export async function uploadPaymentProof(_previous: InvoiceState, formData: FormData): Promise<InvoiceState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const paymentId = read(formData, "paymentId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(paymentId)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const proof = chosenFile(formData, "proof");
  if (proof === null) return { error: "file_missing" };
  if (proof === "too_large" || proof === "file_kind") return { error: proof };
  const result = await rawApiUpload<unknown>(`/payments/${paymentId}/proofs`, slug, {
    bytes: Buffer.from(await proof.arrayBuffer()),
    contentType: proof.type,
    name: proof.name,
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status === 413) return { error: "too_large" };
  if (result.status === 503) return { error: "storage_unavailable" };
  if (result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  redirect(page);
}

export async function removePaymentProof(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const paymentId = read(formData, "paymentId");
  const fileId = read(formData, "fileId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(paymentId) || !UUID.test(fileId)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const result = await rawApi<unknown>(`/payments/${paymentId}/proofs/${fileId}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(page);
  redirect(page);
}

/** Issues a credit note for an invoice: for an amount, or for everything still open when none is typed. */
export async function issueCreditNote(_previous: InvoiceState, formData: FormData): Promise<InvoiceState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/invoices/${id}`;
  const amount = read(formData, "amount").replace(/[\s,]/g, "");
  if (amount !== "" && !/^\d{1,13}(\.\d{1,3})?$/.test(amount)) return { error: "amount" };
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "creditReason" };
  const result = await rawApi<unknown>(`/invoices/${id}/credit-notes`, slug, {
    method: "POST",
    body: { reason, ...(amount ? { amount } : {}) },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  redirect(page);
}

const BILLING_PDF: Readonly<Record<string, string>> = {
  receipt: "payments",
  credit_note: "credit-notes",
  change_order: "change-orders",
  purchase_order: "purchase-orders",
  // The handover pack is filed under its project.
  handover_pack: "handovers",
  // The design deck is filed under its design.
  design_deck: "designs",
};

/** Asks for a receipt (of a payment), a credit note or a change order as a PDF in a language. */
export async function requestBillingPdf(input: {
  slug: unknown;
  kind: unknown;
  id: unknown;
  locale: unknown;
  /** A design deck only: false leaves out the pages in words that follow the pictures. */
  appendix?: unknown;
}): Promise<InvoicePdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const locale = text(input.locale);
  const path = typeof input.kind === "string" ? (BILLING_PDF[input.kind] ?? null) : null;
  const short = input.kind === "design_deck" && input.appendix === false;
  if (!SLUG.test(slug) || !path || !UUID.test(id) || !/^(en|ta|hi|ar)$/.test(locale))
    return { ok: false, problem: "failed" };
  return pdfState(
    await rawApi<{ id: string }>(`/${path}/${id}/pdf`, slug, {
      method: "POST",
      body: short ? { locale, appendix: false } : { locale },
    }),
    true,
  );
}

export async function billingPdfState(input: {
  slug: unknown;
  kind: unknown;
  id: unknown;
  documentId: unknown;
}): Promise<InvoicePdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const documentId = text(input.documentId);
  const path = typeof input.kind === "string" ? (BILLING_PDF[input.kind] ?? null) : null;
  if (!SLUG.test(slug) || !path || !UUID.test(id) || !UUID.test(documentId))
    return { ok: false, problem: "failed" };
  return pdfState(await rawApi<{ id: string }>(`/${path}/${id}/pdf/${documentId}`, slug), false);
}
