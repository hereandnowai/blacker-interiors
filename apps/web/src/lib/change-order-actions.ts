"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,13}(\.\d{1,3})?$/;
const LINES_MAX = 30;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (formData: FormData, key: string): string[] =>
  formData.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));

/** What a change order's form answers when it is refused: a key under `changeOrders.errors`. */
export interface ChangeOrderState {
  error?: string;
}

/** The key for what the API refused: its own code, or what it found wrong with a line. */
const refusal = (body: unknown): string => {
  const error = (body as { error?: { code?: string; details?: { problem?: string } } }).error;
  return (error?.code === "change_order_invalid" ? error.details?.problem : error?.code) ?? "generic";
};

/**
 * Saves a change order: a new one for the contract, or a draft as a whole. A line that is left empty is left out;
 * one that is half filled in is said. The API works out what it does to the contract's value.
 */
export async function saveChangeOrder(
  _previous: ChangeOrderState,
  formData: FormData,
): Promise<ChangeOrderState> {
  const slug = read(formData, "slug");
  const contractId = read(formData, "contractId");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(contractId) || (id !== "" && !UUID.test(id))) notFound();
  const page = `/t/${slug}/contracts/${contractId}`;
  const title = read(formData, "title").slice(0, 200);
  if (title === "") return { error: "title" };
  const changeRequestId = read(formData, "changeRequestId");
  const descriptions = all(formData, "description");
  const amounts = all(formData, "amount");
  const effects = all(formData, "effect");
  const lines: { description: string; amount: string; effect: "add" | "remove" }[] = [];
  for (const [i, description] of descriptions.entries()) {
    const amount = (amounts[i] ?? "").replace(/,/g, "");
    if (description === "" && amount === "") continue;
    if (description === "" || amount === "") return { error: "line_incomplete" };
    if (!AMOUNT.test(amount)) return { error: "amount" };
    lines.push({
      description: description.slice(0, 300),
      amount,
      effect: effects[i] === "remove" ? "remove" : "add",
    });
  }
  if (lines.length === 0) return { error: "lines_none" };
  if (lines.length > LINES_MAX) return { error: "generic" };
  const result = await rawApi<{ id: string }>(
    id === "" ? `/contracts/${contractId}/change-orders` : `/change-orders/${id}`,
    slug,
    {
      method: id === "" ? "POST" : "PUT",
      // A new one may take up a change request of the project.
      body: { title, lines, ...(id === "" && UUID.test(changeRequestId) ? { changeRequestId } : {}) },
    },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200 && result.status !== 201) return { error: refusal(result.body) };
  revalidatePath(page);
  redirect(page);
}

/** Records that the client agreed to a change order: who, and on which day. The contract's value then changes. */
export async function signChangeOrder(
  _previous: ChangeOrderState,
  formData: FormData,
): Promise<ChangeOrderState> {
  const slug = read(formData, "slug");
  const contractId = read(formData, "contractId");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(contractId) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/contracts/${contractId}`;
  const signedByName = read(formData, "signedByName").slice(0, 200);
  if (signedByName === "") return { error: "signed_by" };
  const signedOn = read(formData, "signedOn");
  if (signedOn !== "" && !DATE.test(signedOn)) return { error: "signed_on" };
  const result = await rawApi<{ id: string }>(`/change-orders/${id}/sign`, slug, {
    method: "POST",
    body: { signedByName, ...(signedOn ? { signedOn } : {}) },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(page);
  redirect(page);
}

/** Removes a change order that was never agreed, and comes back to the contract. */
export async function removeChangeOrder(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const contractId = read(formData, "contractId");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(contractId) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/contracts/${contractId}`;
  const result = await rawApi<{ id: string }>(`/change-orders/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  // Gone already, or agreed in the meantime: the contract's page shows how things stand.
  revalidatePath(page);
  redirect(page);
}
