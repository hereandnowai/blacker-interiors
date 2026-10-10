"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { minorToInput } from "@designos/i18n";
import { rawApi } from "@/lib/api";
import type { CatalogueChoice } from "@/lib/quote-calc";
import { QUOTE_STEPS, type QuoteTemplateContent } from "@/lib/quotes";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
/** A server action is called from the browser: what arrives is checked, whatever the types say. */
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Starts a quote on a project and opens it. */
export async function startQuote(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(projectId)) notFound();
  const page = `/t/${slug}/projects/${projectId}`;
  // An empty quote, or one filled in from a template of the workspace.
  const templateId = read(formData, "templateId");
  const result = await rawApi<{ id: string }>(`/projects/${projectId}/quotes`, slug, {
    method: "POST",
    body: UUID.test(templateId) ? { templateId } : {},
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 201) notFound();
  revalidatePath(page);
  redirect(`/t/${slug}/quotes/${(result.body as { id: string }).id}`);
}

export async function deleteQuote(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(projectId)) notFound();
  const page = `/t/${slug}/projects/${projectId}`;
  const result = await rawApi<{ id: string }>(`/quotes/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  // A quote that has a contract stays: its page says so.
  if (result.status === 409) redirect(`/t/${slug}/quotes/${id}`);
  revalidatePath(page);
  redirect(page);
}

/** What saving a quote answers: nothing on success, or what was wrong and, when it is known, where. */
export interface SaveQuoteResult {
  ok: boolean;
  /** A key under `quotes.errors`. */
  problem?: string;
  section?: number;
  line?: number;
  /** True when the person has to sign in again. */
  signIn?: boolean;
}

/**
 * Saves a quote's content as a whole. The content is passed on as it is: the API validates it, works every figure
 * out and refuses what it cannot work out, saying which line.
 */
export async function saveQuote(input: {
  slug: unknown;
  id: unknown;
  content: unknown;
}): Promise<SaveQuoteResult> {
  const slug = text(input.slug);
  const id = text(input.id);
  if (!SLUG.test(slug) || !UUID.test(id) || typeof input.content !== "object" || input.content === null)
    return { ok: false, problem: "generic" };
  const result = await rawApi<{ id: string }>(`/quotes/${id}`, slug, { method: "PUT", body: input.content });
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status === 200) {
    revalidatePath(`/t/${slug}/quotes/${id}`);
    return { ok: true };
  }
  const error = (result.body as { error?: { code?: string; details?: unknown } }).error;
  if (error?.code === "quote_invalid") {
    const d = (error.details ?? {}) as { problem?: string; section?: number; line?: number };
    return {
      ok: false,
      problem: d.problem ?? "generic",
      ...(typeof d.section === "number" ? { section: d.section } : {}),
      ...(typeof d.line === "number" ? { line: d.line } : {}),
    };
  }
  if (error?.code === "quote_not_editable") return { ok: false, problem: "quote_not_editable" };
  if (error?.code === "validation_failed") {
    // "sections.1.lines.0.rate": point at the line when the path names one.
    const path = Array.isArray(error.details)
      ? ((error.details[0] as { path?: string } | undefined)?.path ?? "")
      : "";
    const match = /^sections\.(\d+)(?:\.lines\.(\d+))?/.exec(path);
    return {
      ok: false,
      problem: "validation",
      ...(match?.[1] !== undefined ? { section: Number(match[1]) } : {}),
      ...(match?.[2] !== undefined ? { line: Number(match[2]) } : {}),
    };
  }
  return { ok: false, problem: "generic" };
}

/** What the picker shows at a time; more than this means typing a few more letters. */
const CHOICES = 20;

/**
 * Catalogue items to pick a line from, with what each sells for on the quote's date in the quote's currency.
 * An item without a rate on that day is still offered: its line then starts without one.
 */
export async function searchCatalogue(input: {
  slug: unknown;
  q: unknown;
  on: unknown;
  currency: unknown;
}): Promise<{ ok: boolean; items: CatalogueChoice[]; more: boolean; signIn?: boolean }> {
  const slug = text(input.slug);
  const q = text(input.q).trim().slice(0, 100);
  const currency = text(input.currency);
  const nothing = { ok: false, items: [], more: false };
  if (!SLUG.test(slug) || !/^[A-Z]{3}$/.test(currency)) return nothing;
  // Without a date on the quote the rates are today's.
  const on = /^\d{4}-\d{2}-\d{2}$/.test(text(input.on))
    ? text(input.on)
    : new Date().toISOString().slice(0, 10);
  const query = new URLSearchParams({ limit: String(CHOICES), show: "active" });
  if (q) query.set("q", q);
  const [items, rates] = await Promise.all([
    rawApi<{ items: Omit<CatalogueChoice, "rate">[]; nextCursor: string | null }>(
      `/catalog/items?${query.toString()}`,
      slug,
    ),
    rawApi<{ items: { itemId: string; sellMinor: number }[] }>(
      `/catalog/rates?${new URLSearchParams({ on, currency }).toString()}`,
      slug,
    ),
  ]);
  if (!items || !rates || items.status === 401) return { ...nothing, signIn: true };
  if (items.status !== 200 || rates.status !== 200) return nothing;
  const found = items.body as { items: Omit<CatalogueChoice, "rate">[]; nextCursor: string | null };
  const sell = new Map(
    (rates.body as { items: { itemId: string; sellMinor: number }[] }).items.map((r) => [
      r.itemId,
      r.sellMinor,
    ]),
  );
  return {
    ok: true,
    more: found.nextCursor !== null,
    items: found.items.map((i) => {
      const minor = sell.get(i.id);
      return {
        id: i.id,
        code: i.code,
        name: i.name,
        pricing: i.pricing,
        unit: i.unit,
        measure: i.measure,
        formula: i.formula,
        taxCode: i.taxCode,
        rate: minor === undefined ? null : minorToInput(minor, currency),
      };
    }),
  };
}

export interface QuoteStepResult {
  ok: boolean;
  /** A key under `quotes.steps.errors`. */
  problem?: string;
  signIn?: boolean;
}

/**
 * Takes a step in a quote's life: send for approval, approve, send back, issue, accept, decline, start the next
 * version, or discard a draft version. The API decides whether the person may, and whether the version is still
 * where the page thinks it is.
 */
export async function takeQuoteStep(input: {
  slug: unknown;
  id: unknown;
  version: unknown;
  step: unknown;
  note?: unknown;
}): Promise<QuoteStepResult> {
  const slug = text(input.slug);
  const id = text(input.id);
  const step = QUOTE_STEPS.find((s) => s === input.step);
  const version = typeof input.version === "number" ? input.version : NaN;
  if (!SLUG.test(slug) || !UUID.test(id) || !step || !Number.isInteger(version) || version < 1)
    return { ok: false, problem: "generic" };
  const note = text(input.note).trim().slice(0, 1000);
  const result =
    step === "revise"
      ? await rawApi<{ id: string }>(`/quotes/${id}/versions`, slug, { method: "POST", body: {} })
      : step === "discard"
        ? await rawApi<{ id: string }>(`/quotes/${id}/versions/${String(version)}`, slug, {
            method: "DELETE",
          })
        : await rawApi<{ id: string }>(`/quotes/${id}/${step}`, slug, {
            method: "POST",
            body: { version, ...(note ? { note } : {}) },
          });
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status === 200 || result.status === 201) {
    revalidatePath(`/t/${slug}/quotes/${id}`);
    return { ok: true };
  }
  const code = (result.body as { error?: { code?: string } }).error?.code;
  return { ok: false, problem: result.status === 403 && !code ? "forbidden" : (code ?? "generic") };
}

/**
 * What a template holds, for adding it to a quote that is being written. Lines picked from the catalogue come with
 * what they sell for on the quote's date.
 */
export async function loadQuoteTemplate(input: {
  slug: unknown;
  id: unknown;
  on: unknown;
}): Promise<{ ok: boolean; content?: QuoteTemplateContent; signIn?: boolean }> {
  const slug = text(input.slug);
  const id = text(input.id);
  if (!SLUG.test(slug) || !UUID.test(id)) return { ok: false };
  const on = /^\d{4}-\d{2}-\d{2}$/.test(text(input.on)) ? `?on=${text(input.on)}` : "";
  const result = await rawApi<{ content: QuoteTemplateContent }>(`/quote-templates/${id}${on}`, slug);
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status !== 200) return { ok: false };
  return { ok: true, content: (result.body as { content: QuoteTemplateContent }).content };
}

/** What a template form answers with when it is refused: a key under `quoteTemplates.errors`. */
export interface QuoteTemplateState {
  error?: string;
}

const templateProblem = (status: number, body: unknown): string =>
  status === 409 && (body as { error?: { code?: string } }).error?.code === "name_taken"
    ? "name_taken"
    : status === 400
      ? "name"
      : "generic";

/** Keeps the shape of a quote as a template under a name. */
export async function saveQuoteAsTemplate(
  _previous: QuoteTemplateState,
  formData: FormData,
): Promise<QuoteTemplateState> {
  const slug = read(formData, "slug");
  const quoteId = read(formData, "quoteId");
  if (!SLUG.test(slug) || !UUID.test(quoteId)) notFound();
  const name = read(formData, "name");
  if (name === "") return { error: "name" };
  const page = `/t/${slug}/quotes/${quoteId}`;
  const result = await rawApi<{ id: string }>("/quote-templates", slug, {
    method: "POST",
    body: { name, quoteId },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 201) return { error: templateProblem(result.status, result.body) };
  revalidatePath(`/t/${slug}/catalog/quote-templates`);
  redirect(`${page}?templateSaved=1`);
}

export async function renameQuoteTemplate(
  _previous: QuoteTemplateState,
  formData: FormData,
): Promise<QuoteTemplateState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const name = read(formData, "name");
  if (name === "") return { error: "name" };
  const page = `/t/${slug}/catalog/quote-templates`;
  const result = await rawApi<{ id: string }>(`/quote-templates/${id}`, slug, {
    method: "PATCH",
    body: { name },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: templateProblem(result.status, result.body) };
  revalidatePath(page);
  redirect(page);
}

export async function removeQuoteTemplate(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/catalog/quote-templates`;
  const result = await rawApi<{ id: string }>(`/quote-templates/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(page);
  redirect(page);
}

/** Where a quote's PDF stands: being printed, ready to fetch, or not made. */
export interface QuotePdfState {
  ok: boolean;
  id?: string;
  status?: "pending" | "ready" | "failed";
  /** A key under `quotes.pdf` when it could not be asked for: `busy` or `failed`. */
  problem?: "busy" | "failed";
  signIn?: boolean;
}

const pdfState = (result: Awaited<ReturnType<typeof rawApi>>, started: boolean): QuotePdfState => {
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status !== 200 && result.status !== 202)
    return { ok: false, problem: started && result.status === 503 ? "busy" : "failed" };
  const body = result.body as { id: string; status: "pending" | "ready" | "failed" };
  return { ok: true, id: body.id, status: body.status };
};

/** Asks for the PDF of a version in a language. The worker prints it; `quotePdfState` says when it is there. */
export async function requestQuotePdf(input: {
  slug: unknown;
  id: unknown;
  version: unknown;
  locale: unknown;
}): Promise<QuotePdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const locale = text(input.locale);
  const version = typeof input.version === "number" ? input.version : NaN;
  if (!SLUG.test(slug) || !UUID.test(id) || !Number.isInteger(version) || !/^(en|ta|hi|ar)$/.test(locale))
    return { ok: false, problem: "failed" };
  return pdfState(
    await rawApi<{ id: string }>(`/quotes/${id}/pdf`, slug, { method: "POST", body: { version, locale } }),
    true,
  );
}

export async function quotePdfState(input: {
  slug: unknown;
  id: unknown;
  documentId: unknown;
}): Promise<QuotePdfState> {
  const slug = text(input.slug);
  const id = text(input.id);
  const documentId = text(input.documentId);
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(documentId)) return { ok: false, problem: "failed" };
  return pdfState(await rawApi<{ id: string }>(`/quotes/${id}/pdf/${documentId}`, slug), false);
}
