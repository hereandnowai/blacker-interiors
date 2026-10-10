"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi, rawApiUpload } from "@/lib/api";
import { SITE_PHOTO_MAX_BYTES } from "@/lib/site";
import { SITE_ITEM_KINDS, SITE_ITEM_PRIORITIES } from "@/lib/site-items";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const refusal = (body: unknown): string => (body as { error?: { code?: string } }).error?.code ?? "generic";

/** What a form of a snag or an issue answers when it is refused: a key under `siteItems.errors`. */
export interface SiteItemState {
  error?: string;
}

/** The fields of a snag or an issue as its form has them, or the key of what is wrong. */
function fields(formData: FormData): Record<string, unknown> | string {
  const title = read(formData, "title").slice(0, 200);
  if (title === "") return "title";
  const priority = read(formData, "priority") || "normal";
  if (!(SITE_ITEM_PRIORITIES as readonly string[]).includes(priority)) return "generic";
  const dueOn = read(formData, "dueOn");
  if (dueOn !== "" && !DATE.test(dueOn)) return "date";
  const text = (key: string, max: number): string | null => read(formData, key).slice(0, max) || null;
  return {
    title,
    details: text("details", 2000),
    location: text("location", 120),
    priority,
    assignedTo: text("assignedTo", 120),
    dueOn: dueOn === "" ? null : dueOn,
  };
}

/** Raises a snag or an issue and opens it. The id is made here, so a form sent twice raises one. */
export async function raiseSiteItem(_previous: SiteItemState, formData: FormData): Promise<SiteItemState> {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  const kind = read(formData, "kind");
  const id = read(formData, "newId");
  if (!SLUG.test(slug) || !UUID.test(projectId) || !UUID.test(id)) notFound();
  if (!(SITE_ITEM_KINDS as readonly string[]).includes(kind)) return { error: "generic" };
  const base = `/t/${slug}/projects/${projectId}/site/items`;
  const item = fields(formData);
  if (typeof item === "string") return { error: item };
  const result = await rawApi<{ id: string }>(`/projects/${projectId}/site-items`, slug, {
    method: "POST",
    body: { id, kind, ...item },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(base)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(base);
  redirect(`${base}/${(result.body as { id: string }).id}`);
}

/** Where a form about one snag or issue comes from and goes back to. */
function where(formData: FormData): { slug: string; itemId: string; page: string } {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  const itemId = read(formData, "itemId");
  if (!SLUG.test(slug) || !UUID.test(projectId) || !UUID.test(itemId)) notFound();
  return { slug, itemId, page: `/t/${slug}/projects/${projectId}/site/items/${itemId}` };
}

async function send(
  formData: FormData,
  path: string,
  method: "POST" | "PUT",
  body: Record<string, unknown>,
): Promise<SiteItemState> {
  const at = where(formData);
  const result = await rawApi<unknown>(`/site-items/${at.itemId}${path}`, at.slug, { method, body });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(at.page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(at.page.replace(/\/[^/]+$/, ""));
  redirect(at.page);
}

export async function saveSiteItem(_previous: SiteItemState, formData: FormData): Promise<SiteItemState> {
  const item = fields(formData);
  if (typeof item === "string") return { error: item };
  return send(formData, "", "PUT", item);
}

export async function fixSiteItem(_previous: SiteItemState, formData: FormData): Promise<SiteItemState> {
  return send(formData, "/fix", "POST", { note: read(formData, "note").slice(0, 1000) || null });
}

export async function closeSiteItem(_previous: SiteItemState, formData: FormData): Promise<SiteItemState> {
  return send(formData, "/close", "POST", { note: read(formData, "note").slice(0, 1000) || null });
}

export async function reopenSiteItem(_previous: SiteItemState, formData: FormData): Promise<SiteItemState> {
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return send(formData, "/reopen", "POST", { reason });
}

/** Adds the chosen photos one after the other; the first that is refused stops the rest. */
export async function addSiteItemPhotos(formData: FormData): Promise<void> {
  const at = where(formData);
  const files = formData.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) redirect(`${at.page}?photo=none#photos`);
  for (const file of files) {
    if (file.size > SITE_PHOTO_MAX_BYTES) redirect(`${at.page}?photo=too_large#photos`);
    const result = await rawApiUpload<unknown>(`/site-items/${at.itemId}/photos/${randomUUID()}`, at.slug, {
      bytes: Buffer.from(await file.arrayBuffer()),
      contentType: file.type === "image/png" ? "image/png" : "image/jpeg",
      name: file.name,
    });
    if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(at.page)}`);
    if (result.status === 403) forbidden();
    if (result.status === 404) notFound();
    if (result.status !== 200) {
      revalidatePath(at.page);
      redirect(`${at.page}?photo=${refusal(result.body)}#photos`);
    }
  }
  revalidatePath(at.page);
  redirect(`${at.page}?photo=added#photos`);
}

export async function removeSiteItemPhoto(formData: FormData): Promise<void> {
  const at = where(formData);
  const photoId = read(formData, "photoId");
  if (!UUID.test(photoId)) notFound();
  const result = await rawApi<unknown>(`/site-items/${at.itemId}/photos/${photoId}`, at.slug, {
    method: "DELETE",
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(at.page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(at.page);
  redirect(`${at.page}#photos`);
}
