import { rawApi, rawApiUpload } from "@/lib/api";
import type { OutboxItem } from "@/lib/site-outbox";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PHOTO_MAX_BYTES = 10_000_000;

const answer = (status: number, code: string | null): Response =>
  Response.json({ code }, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Takes one entry of the phone's outbox and hands it to the API as the signed-in user (PRD M13 "offline PWA",
 * Phase 5 S9). The entry is JSON, or a form with the entry and a photo. The answer's status is the API's own, so
 * that the phone can tell "arrived" from "try again" from "refused". Only this site's own pages may call it: the
 * request must come from this origin and carry the header a page of another site cannot add.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return answer(400, "bad_request");
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const from = ((): string | null => {
    try {
      return origin ? new URL(origin).host : null;
    } catch {
      return null;
    }
  })();
  if (from === null || from !== host || request.headers.get("x-designos-sync") !== "1")
    return answer(403, "not_this_site");

  let item: OutboxItem;
  let photo: File | null = null;
  try {
    if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      const form = await request.formData();
      const entry = form.get("item");
      item = JSON.parse(typeof entry === "string" ? entry : "") as OutboxItem;
      const file = form.get("file");
      photo = file instanceof File ? file : null;
    } else item = (await request.json()) as OutboxItem;
  } catch {
    return answer(400, "bad_request");
  }
  if (typeof item !== "object" || !UUID.test(item.projectId)) return answer(400, "bad_request");
  const project = `/projects/${item.projectId}`;

  let result: { status: number; body: unknown } | null;
  if (item.kind === "log" && DATE.test(item.date))
    result = await rawApi<unknown>(`${project}/site-days/${item.date}/log`, slug, {
      method: "PUT",
      body: { workDone: item.workDone, problems: item.problems, planNext: item.planNext },
    });
  else if (item.kind === "attendance" && DATE.test(item.date))
    result = await rawApi<unknown>(`${project}/site-days/${item.date}/attendance`, slug, {
      method: "PUT",
      body: { workers: item.workers },
    });
  else if (item.kind === "photo" && DATE.test(item.date) && UUID.test(item.photoId)) {
    if (!photo || photo.size === 0) return answer(400, "file_missing");
    if (photo.size > PHOTO_MAX_BYTES) return answer(413, "too_large");
    result = await rawApiUpload<unknown>(`${project}/site-days/${item.date}/photos/${item.photoId}`, slug, {
      bytes: Buffer.from(await photo.arrayBuffer()),
      contentType: photo.type === "image/png" ? "image/png" : "image/jpeg",
      name: typeof item.name === "string" ? item.name : "photo.jpg",
    });
  } else if (item.kind === "snag" && UUID.test(item.id))
    result = await rawApi<unknown>(`${project}/site-items`, slug, {
      method: "POST",
      body: { id: item.id, kind: "snag", title: item.title, location: item.location },
    });
  else if (
    item.kind === "task" &&
    UUID.test(item.taskId) &&
    [item.actualStart, item.actualEnd].every((on) => on === null || (typeof on === "string" && DATE.test(on)))
  )
    result = await rawApi<unknown>(`/schedule-tasks/${item.taskId}/progress`, slug, {
      method: "PUT",
      body: { actualStart: item.actualStart, actualEnd: item.actualEnd },
    });
  else if (item.kind === "answers" && UUID.test(item.inspectionId))
    result = await rawApi<unknown>(`/inspections/${item.inspectionId}/answers`, slug, {
      method: "PUT",
      body: { points: item.points },
    });
  else return answer(400, "bad_request");

  if (!result) return answer(401, "signed_out");
  const code = (result.body as { error?: { code?: string } } | null)?.error?.code ?? null;
  return answer(result.status, result.status >= 200 && result.status < 300 ? null : (code ?? "refused"));
}
