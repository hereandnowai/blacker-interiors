"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi, rawApiUpload } from "@/lib/api";
import { ATTENDANCE_STATUSES, SITE_PHOTO_MAX_BYTES } from "@/lib/site";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (formData: FormData, key: string): string[] =>
  formData.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));
const refusal = (body: unknown): string => (body as { error?: { code?: string } }).error?.code ?? "generic";

/** What a form of the site page answers when it is refused: a key under `site.errors`. */
export interface SiteState {
  error?: string;
}

/** The project and day a form is about, and the page it comes back to. */
function where(formData: FormData): { slug: string; projectId: string; date: string; page: string } {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  const date = read(formData, "date");
  if (!SLUG.test(slug) || !UUID.test(projectId) || !DATE.test(date)) notFound();
  return { slug, projectId, date, page: `/t/${slug}/projects/${projectId}/site?date=${date}` };
}

/** Writes the day's log, or writes over it. */
export async function saveSiteLog(_previous: SiteState, formData: FormData): Promise<SiteState> {
  const at = where(formData);
  const workDone = read(formData, "workDone").slice(0, 4000);
  if (workDone === "") return { error: "workDone" };
  const problems = read(formData, "problems").slice(0, 2000);
  const planNext = read(formData, "planNext").slice(0, 2000);
  const result = await rawApi<unknown>(`/projects/${at.projectId}/site-days/${at.date}/log`, at.slug, {
    method: "PUT",
    body: {
      workDone,
      problems: problems === "" ? null : problems,
      planNext: planNext === "" ? null : planNext,
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(at.page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(`/t/${at.slug}/projects/${at.projectId}/site`);
  redirect(`${at.page}&saved=log`);
}

/** Saves the day's attendance sheet as a whole. A row without a name, or without a mark, is left out. */
export async function saveAttendance(_previous: SiteState, formData: FormData): Promise<SiteState> {
  const at = where(formData);
  const names = all(formData, "name");
  const trades = all(formData, "trade");
  const statuses = all(formData, "status");
  const rates = all(formData, "dailyRate");
  const notes = all(formData, "note");
  const workers: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const [i, name] of names.entries()) {
    const status = statuses[i] ?? "";
    if (name === "" || status === "") continue;
    if (!(ATTENDANCE_STATUSES as readonly string[]).includes(status)) return { error: "generic" };
    if (seen.has(name.toLowerCase())) return { error: "worker_twice" };
    seen.add(name.toLowerCase());
    const rate = (rates[i] ?? "").replace(/,/g, "");
    if (rate !== "" && !/^\d{1,9}(\.\d{1,3})?$/.test(rate)) return { error: "rate" };
    const trade = (trades[i] ?? "").slice(0, 60);
    const note = (notes[i] ?? "").slice(0, 300);
    workers.push({
      name: name.slice(0, 120),
      trade: trade === "" ? null : trade,
      status,
      dailyRate: rate === "" ? null : rate,
      note: note === "" ? null : note,
    });
  }
  const result = await rawApi<unknown>(`/projects/${at.projectId}/site-days/${at.date}/attendance`, at.slug, {
    method: "PUT",
    body: { workers },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(at.page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(`/t/${at.slug}/projects/${at.projectId}/site`);
  redirect(`${at.page}&saved=attendance#attendance`);
}

/**
 * Adds the chosen photos to the day's log, one after the other, each under an id made here. The first one that
 * is refused stops the rest; the page then says why.
 */
export async function addSitePhotos(formData: FormData): Promise<void> {
  const at = where(formData);
  const files = formData.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) redirect(`${at.page}&photo=none#photos`);
  for (const file of files) {
    if (file.size > SITE_PHOTO_MAX_BYTES) redirect(`${at.page}&photo=too_large#photos`);
    const result = await rawApiUpload<unknown>(
      `/projects/${at.projectId}/site-days/${at.date}/photos/${randomUUID()}`,
      at.slug,
      {
        bytes: Buffer.from(await file.arrayBuffer()),
        contentType: file.type === "image/png" ? "image/png" : "image/jpeg",
        name: file.name,
      },
    );
    if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(at.page)}`);
    if (result.status === 403) forbidden();
    if (result.status === 404) notFound();
    if (result.status !== 200) {
      revalidatePath(`/t/${at.slug}/projects/${at.projectId}/site`);
      redirect(`${at.page}&photo=${refusal(result.body)}#photos`);
    }
  }
  revalidatePath(`/t/${at.slug}/projects/${at.projectId}/site`);
  redirect(`${at.page}&saved=photos#photos`);
}

/** Removes a photo that was added by mistake. */
export async function removeSitePhoto(formData: FormData): Promise<void> {
  const at = where(formData);
  const photoId = read(formData, "photoId");
  if (!UUID.test(photoId)) notFound();
  const result = await rawApi<unknown>(
    `/projects/${at.projectId}/site-days/${at.date}/photos/${photoId}`,
    at.slug,
    { method: "DELETE" },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(at.page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(`/t/${at.slug}/projects/${at.projectId}/site`);
  redirect(`${at.page}#photos`);
}
