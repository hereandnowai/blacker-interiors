"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BYTES = 1_000_000;
const REASONS = ["empty", "too_large", "too_many_rows", "no_name_column", "unreadable"];

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Sends a chosen CSV file to the API, which checks every row and stores the result as a preview. Nothing is imported
 * here: the next page shows what the file holds and asks before any lead is created.
 */
export async function uploadLeadImport(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/leads/import`;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) redirect(`${page}?error=noFile`);
  if (file.size > MAX_BYTES) redirect(`${page}?error=too_large`);
  const result = await rawApi<{ id: string }>("/lead-imports", slug, {
    method: "POST",
    body: { filename: file.name.slice(0, 200) || "leads.csv", content: await file.text() },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 201) {
    revalidatePath(page);
    redirect(`${page}/${(result.body as { id: string }).id}`);
  }
  const details = (result.body as { error?: { details?: { reason?: string } } }).error?.details;
  const reason = details?.reason ?? "";
  redirect(`${page}?error=${REASONS.includes(reason) ? reason : "generic"}`);
}

/** Starts a previewed import: the worker then creates the leads, and the page shows how far it is. */
export async function startLeadImport(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/leads/import/${id}`;
  const result = await rawApi<{ id: string }>(`/lead-imports/${id}/start`, slug, {
    method: "POST",
    body: {},
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  revalidatePath(page);
  if (result.status === 200) redirect(page);
  const code = (result.body as { error?: { code?: string } }).error?.code;
  redirect(
    `${page}?error=${code === "queue_unavailable" ? "queue" : code === "already_started" ? "started" : "generic"}`,
  );
}
