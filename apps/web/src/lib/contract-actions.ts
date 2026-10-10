"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { UPLOAD_MAX_BYTES, UPLOAD_TYPES } from "@designos/config";
import { rawApi, rawApiUpload } from "@/lib/api";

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
  // The wording it starts with: the template that was chosen, or the workspace's default.
  const templateId = read(formData, "templateId");
  const result = await rawApi<{ id: string }>(`/quotes/${quoteId}/contract`, slug, {
    method: "POST",
    body: UUID.test(templateId) ? { templateId } : {},
  });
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

/** What saving a wording answers: nothing on success, or a key under `contracts.wording.errors`. */
export interface WordingResult {
  ok: boolean;
  problem?: string;
  /** True when the person has to sign in again. */
  signIn?: boolean;
}

/** A server action is called from the browser: what arrives is checked, whatever the types say. */
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const isWording = (value: unknown): value is { sections: unknown[] } =>
  typeof value === "object" && value !== null && Array.isArray((value as { sections?: unknown }).sections);

async function putWording(
  path: string,
  slug: string,
  body: unknown,
  pages: readonly string[],
): Promise<WordingResult> {
  const result = await rawApi<{ id: string }>(path, slug, { method: "PUT", body });
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status === 200) {
    for (const page of pages) revalidatePath(page);
    return { ok: true };
  }
  const code = codeOf(result.body);
  if (result.status === 400) return { ok: false, problem: "empty" };
  return { ok: false, problem: result.status === 403 ? "forbidden" : (code ?? "generic") };
}

/** Saves the wording of a contract that has not gone out. */
export async function saveContractWording(input: {
  slug: unknown;
  id: unknown;
  content: unknown;
}): Promise<WordingResult> {
  const slug = text(input.slug);
  const id = text(input.id);
  if (!SLUG.test(slug) || !UUID.test(id) || !isWording(input.content))
    return { ok: false, problem: "generic" };
  return putWording(`/contracts/${id}/document`, slug, input.content, [`/t/${slug}/contracts/${id}`]);
}

/** Saves a contract template as a whole: its name, whether it is the default, and its wording. */
export async function saveContractTemplate(input: {
  slug: unknown;
  id: unknown;
  name: unknown;
  isDefault: unknown;
  content: unknown;
}): Promise<WordingResult> {
  const slug = text(input.slug);
  const id = text(input.id);
  const name = text(input.name).trim();
  if (!SLUG.test(slug) || !UUID.test(id) || !isWording(input.content))
    return { ok: false, problem: "generic" };
  if (name === "" || name.length > 120) return { ok: false, problem: "name" };
  const list = `/t/${slug}/settings/contract-templates`;
  return putWording(
    `/contract-templates/${id}`,
    slug,
    { name, content: input.content, ...(input.isDefault === true ? { isDefault: true } : {}) },
    [list, `${list}/${id}`],
  );
}

/** Starts a template under a name, without wording yet, and opens it. */
export async function addContractTemplate(
  _previous: ContractState,
  formData: FormData,
): Promise<ContractState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const name = read(formData, "name");
  if (name === "" || name.length > 120) return { error: "name" };
  const list = `/t/${slug}/settings/contract-templates`;
  const result = await rawApi<{ id: string }>("/contract-templates", slug, {
    method: "POST",
    body: { name, content: { sections: [] } },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(list)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(list);
  redirect(`${list}/${(result.body as { id: string }).id}`);
}

export async function removeContractTemplate(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const list = `/t/${slug}/settings/contract-templates`;
  const result = await rawApi<{ id: string }>(`/contract-templates/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(list)}`);
  if (result.status === 403) forbidden();
  revalidatePath(list);
  redirect(list);
}

/** Adds a clause to the library, or saves one that is there (when the form carries its id). */
export async function saveContractClause(
  _previous: ContractState,
  formData: FormData,
): Promise<ContractState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const title = read(formData, "title");
  const body = read(formData, "body");
  if (title === "" || title.length > 200) return { error: "title" };
  if (body === "" || body.length > 5000) return { error: "body" };
  const list = `/t/${slug}/settings/contract-templates`;
  const result = await rawApi<{ id: string }>(id ? `/contract-clauses/${id}` : "/contract-clauses", slug, {
    method: id ? "PUT" : "POST",
    body: { title, body },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(list)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200 && result.status !== 201) return { error: codeOf(result.body) ?? "generic" };
  revalidatePath(list);
  redirect(list);
}

export async function removeContractClause(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const list = `/t/${slug}/settings/contract-templates`;
  const result = await rawApi<{ id: string }>(`/contract-clauses/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(list)}`);
  if (result.status === 403) forbidden();
  revalidatePath(list);
  redirect(list);
}

/** Where a contract's PDF stands. `problem` is a key under `quotes.pdf`, which every PDF panel shares. */
export interface ContractPdfState {
  ok: boolean;
  id?: string;
  status?: "pending" | "ready" | "failed";
  problem?: string;
  signIn?: boolean;
}

const pdfState = (result: Awaited<ReturnType<typeof rawApi>>, started: boolean): ContractPdfState => {
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status !== 200 && result.status !== 202)
    return { ok: false, problem: started && result.status === 503 ? "busy" : "failed" };
  const body = result.body as { id: string; status: "pending" | "ready" | "failed" };
  return { ok: true, id: body.id, status: body.status };
};

/** Asks for the contract as a PDF in a language. The worker prints it; `contractPdfState` says when it is there. */
export async function requestContractPdf(input: {
  slug: unknown;
  id: unknown;
  locale: unknown;
}): Promise<ContractPdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const locale = text(input.locale);
  if (!SLUG.test(slug) || !UUID.test(id) || !/^(en|ta|hi|ar)$/.test(locale))
    return { ok: false, problem: "failed" };
  return pdfState(
    await rawApi<{ id: string }>(`/contracts/${id}/pdf`, slug, { method: "POST", body: { locale } }),
    true,
  );
}

export async function contractPdfState(input: {
  slug: unknown;
  id: unknown;
  documentId: unknown;
}): Promise<ContractPdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const documentId = text(input.documentId);
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(documentId)) return { ok: false, problem: "failed" };
  return pdfState(await rawApi<{ id: string }>(`/contracts/${id}/pdf/${documentId}`, slug), false);
}

/**
 * Attaches the signed copy of a signed contract: a PDF, or a photograph of a page. The API reads what the file
 * really is from its first bytes; here only what is obviously wrong is turned away before it is sent.
 */
export async function uploadSignedCopy(_previous: ContractState, formData: FormData): Promise<ContractState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/contracts/${id}`;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "file_missing" };
  if (file.size > UPLOAD_MAX_BYTES) return { error: "too_large" };
  if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) return { error: "file_kind" };
  const result = await rawApiUpload<{ id: string }>(`/contracts/${id}/signed-copies`, slug, {
    bytes: Buffer.from(await file.arrayBuffer()),
    contentType: file.type,
    name: file.name,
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

/** Removes a signed copy that was attached by mistake. */
export async function removeSignedCopy(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const fileId = read(formData, "fileId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(fileId)) notFound();
  const page = `/t/${slug}/contracts/${id}`;
  const result = await rawApi<{ id: string }>(`/contracts/${id}/signed-copies/${fileId}`, slug, {
    method: "DELETE",
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(page);
  redirect(page);
}

/** Releases a signed contract's retention at handover: what was held back on its invoices falls due. */
export async function releaseRetention(_previous: ContractState, formData: FormData): Promise<ContractState> {
  return step(formData, "/release-retention", undefined);
}
