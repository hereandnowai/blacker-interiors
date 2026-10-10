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

/** What a form on a contract answers when it is refused: a key under `contracts.errors`. */
export interface ContractState {
  error?: string;
}

/** Makes a contract from a quote the client has accepted, and opens it. */
export async function makeContract(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const quoteId = read(formData, "quoteId");
  if (!SLUG.test(slug) || !UUID.test(quoteId)) notFound();
  const page = `/t/${slug}/quotes/${quoteId}`;
  const result = await rawApi<{ id: string }>(`/quotes/${quoteId}/contract`, slug, { method: "POST" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  revalidatePath(page);
  // Someone else made it a moment ago, or the quote moved on: the quote's page shows how things stand.
  if (result.status !== 201) redirect(page);
  redirect(`/t/${slug}/contracts/${(result.body as { id: string }).id}`);
}

/** Sends a step of a contract's life to the API and comes back to the contract, or says why not. */
async function step(
  formData: FormData,
  path: string,
  body: Record<string, unknown> | undefined,
): Promise<ContractState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/contracts/${id}`;
  const result = await rawApi<{ id: string }>(`/contracts/${id}${path}`, slug, {
    method: path === "" ? "PATCH" : "POST",
    ...(body ? { body } : {}),
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(page);
  redirect(page);
}

/** Changes the title and the retention of a contract that has not gone out. */
export async function saveContract(_previous: ContractState, formData: FormData): Promise<ContractState> {
  const retentionPercent = read(formData, "retentionPercent");
  if (!/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/.test(retentionPercent)) return { error: "retention" };
  return step(formData, "", { title: read(formData, "title").slice(0, 200), retentionPercent });
}

export async function sendContract(_previous: ContractState, formData: FormData): Promise<ContractState> {
  return step(formData, "/send", undefined);
}

/** Records who signed for the client, and on which day. */
export async function signContract(_previous: ContractState, formData: FormData): Promise<ContractState> {
  const signedByName = read(formData, "signedByName").slice(0, 200);
  if (signedByName === "") return { error: "signed_by" };
  const signedOn = read(formData, "signedOn");
  if (signedOn !== "" && !DATE.test(signedOn)) return { error: "signed_on" };
  return step(formData, "/sign", { signedByName, ...(signedOn ? { signedOn } : {}) });
}

export async function cancelContract(_previous: ContractState, formData: FormData): Promise<ContractState> {
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return step(formData, "/cancel", { reason });
}

/** Removes a contract that never went out, and goes back to its quote. */
export async function deleteContract(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const quoteId = read(formData, "quoteId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(quoteId)) notFound();
  const page = `/t/${slug}/contracts/${id}`;
  const result = await rawApi<{ id: string }>(`/contracts/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  revalidatePath(page);
  // Not a draft any more: the contract's page shows how things stand.
  if (result.status !== 200) redirect(page);
  redirect(`/t/${slug}/quotes/${quoteId}`);
}
