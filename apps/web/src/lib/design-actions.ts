"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi, rawApiUpload } from "@/lib/api";
import {
  DESIGN_PICTURE_MAX_BYTES,
  type DesignFormState,
  type DesignPicturesResult,
  type DesignRenders,
  type DesignProblem,
} from "@/lib/designs";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** A design as its form sends it is a few tens of kilobytes at most. */
const DESIGN_MAX_CHARS = 500_000;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
interface Refusal {
  error?: { code?: string; details?: unknown };
}

function place(formData: FormData): { slug: string; projectId: string; base: string } {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(projectId)) notFound();
  return { slug, projectId, base: `/t/${slug}/projects/${projectId}` };
}

/** Starts a design, on a floor plan of the project or without one. */
export async function startDesign(_previous: DesignFormState, formData: FormData): Promise<DesignFormState> {
  const { slug, projectId, base } = place(formData);
  const name = read(formData, "name").slice(0, 120);
  if (name === "") return { error: "name" };
  const floorPlanId = read(formData, "floorPlanId");
  if (floorPlanId !== "" && !UUID.test(floorPlanId)) notFound();
  // A first furnishing by rule, the look and the budget: all optional, and a furnishing needs a plan.
  // The box is ticked to begin with; without a plan there is nothing to furnish, and the design starts empty.
  const furnish = read(formData, "furnish") === "1" && floorPlanId !== "";
  const style = read(formData, "style");
  const budgetTier = read(formData, "budgetTier");
  const result = await rawApi<{ id: string }>(`/projects/${projectId}/designs`, slug, {
    method: "POST",
    body: {
      name,
      ...(floorPlanId === "" ? {} : { floorPlanId }),
      ...(furnish ? { furnish: true } : {}),
      ...(style === "" ? {} : { style }),
      ...(budgetTier === "" ? {} : { budgetTier }),
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(base)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 201) return { error: (result.body as Refusal).error?.code ?? "generic" };
  revalidatePath(base);
  redirect(`${base}/designs/${encodeURIComponent((result.body as { id: string }).id)}`);
}

/** Writes a draft again as a whole, as the studio's form has it. */
export async function saveDesign(_previous: DesignFormState, formData: FormData): Promise<DesignFormState> {
  const { slug, base } = place(formData);
  const designId = read(formData, "designId");
  if (!UUID.test(designId)) notFound();
  const raw = formData.get("design");
  if (typeof raw !== "string" || raw.length > DESIGN_MAX_CHARS) return { error: "too_large" };
  let design: unknown;
  try {
    design = JSON.parse(raw);
  } catch {
    return { error: "generic" };
  }
  if (typeof design !== "object" || design === null) return { error: "generic" };
  if (
    typeof (design as { name?: unknown }).name !== "string" ||
    (design as { name: string }).name.trim() === ""
  )
    return { error: "name" };
  const page = `${base}/designs/${designId}`;
  const result = await rawApi<unknown>(`/designs/${designId}`, slug, { method: "PUT", body: design });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) {
    const refusal = result.body as Refusal;
    const details = Array.isArray(refusal.error?.details) ? (refusal.error.details as DesignProblem[]) : [];
    return {
      error: refusal.error?.code ?? "generic",
      problems: details.filter((p) => typeof p.room === "number" && typeof p.item === "number").slice(0, 20),
    };
  }
  revalidatePath(base);
  redirect(`${page}?saved=1`);
}

/** Sends a design to review, approves it, sends it back with the reason, opens it again, or removes a draft. */
export async function designStep(_previous: DesignFormState, formData: FormData): Promise<DesignFormState> {
  const { slug, base } = place(formData);
  const designId = read(formData, "designId");
  const step = read(formData, "step");
  if (
    !UUID.test(designId) ||
    !["submit", "approve", "send_back", "reopen", "delete", "share", "unshare"].includes(step)
  )
    notFound();
  const page = `${base}/designs/${designId}`;
  const note = read(formData, "note").slice(0, 1000);
  if (step === "send_back" && note === "") return { error: "note" };
  const result = await rawApi<unknown>(
    step === "delete"
      ? `/designs/${designId}`
      : `/designs/${designId}/${step === "send_back" ? "send-back" : step}`,
    slug,
    step === "delete" ? { method: "DELETE" } : { method: "POST", body: step === "send_back" ? { note } : {} },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200 && result.status !== 204)
    return { error: (result.body as Refusal).error?.code ?? "generic" };
  revalidatePath(base);
  redirect(step === "delete" ? `${base}?design=removed` : page);
}

/**
 * Makes the first estimate of a design: a draft quote on the project with a section for every room that has
 * something in it. The quote opens next, for a person to check and price what has no price yet.
 */
export async function estimateDesign(
  _previous: DesignFormState,
  formData: FormData,
): Promise<DesignFormState> {
  const { slug, projectId, base } = place(formData);
  const designId = read(formData, "designId");
  if (!UUID.test(designId)) notFound();
  const page = `${base}/designs/${designId}`;
  const result = await rawApi<{ id: string }>(`/projects/${projectId}/quotes`, slug, {
    method: "POST",
    body: { designId },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 201) return { error: (result.body as Refusal).error?.code ?? "generic" };
  revalidatePath(base);
  redirect(`/t/${slug}/quotes/${encodeURIComponent((result.body as { id: string }).id)}`);
}

/** What the API answered to a change of a design's pictures, as the page needs it. */
function picturesResult(result: Awaited<ReturnType<typeof rawApi>>, base: string): DesignPicturesResult {
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status !== 200) return { ok: false, problem: (result.body as Refusal).error?.code ?? "generic" };
  revalidatePath(base);
  return { ok: true };
}

/**
 * Adds one picture to a draft design: a JPEG or a PNG, under an id made here, called what its page of the deck
 * is to be called. The page sends its pictures one after another, so that each fits what one request may carry.
 */
export async function addDesignPicture(formData: FormData): Promise<DesignPicturesResult> {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  const designId = read(formData, "designId");
  if (!SLUG.test(slug) || !UUID.test(projectId) || !UUID.test(designId))
    return { ok: false, problem: "generic" };
  const file = formData.get("picture");
  if (!(file instanceof File) || file.size === 0) return { ok: false, problem: "file_missing" };
  if (file.size > DESIGN_PICTURE_MAX_BYTES) return { ok: false, problem: "too_large" };
  if (file.type !== "image/png" && file.type !== "image/jpeg") return { ok: false, problem: "file_kind" };
  return picturesResult(
    await rawApiUpload<unknown>(
      `/designs/${designId}/pictures/${randomUUID()}`,
      slug,
      { bytes: Buffer.from(await file.arrayBuffer()), contentType: file.type, name: file.name },
      {
        "X-Picture-Title": read(formData, "title").slice(0, 120),
        // Taken from the 3D view by the page, or chosen from the designer's own files.
        "X-Picture-Source": read(formData, "source") === "view" ? "view" : "upload",
      },
    ),
    `/t/${slug}/projects/${projectId}`,
  );
}

/** Writes a draft's pictures again as a list: their order, what each is called and whether it goes into the deck. */
export async function arrangeDesignPictures(input: {
  slug: unknown;
  projectId: unknown;
  designId: unknown;
  pictures: unknown;
}): Promise<DesignPicturesResult> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  const projectId = typeof input.projectId === "string" ? input.projectId : "";
  const designId = typeof input.designId === "string" ? input.designId : "";
  if (!SLUG.test(slug) || !UUID.test(projectId) || !UUID.test(designId) || !Array.isArray(input.pictures))
    return { ok: false, problem: "generic" };
  const pictures: { id: string; title: string; inDeck: boolean }[] = [];
  for (const one of input.pictures.slice(0, 100) as unknown[]) {
    const picture = one as { id?: unknown; title?: unknown; inDeck?: unknown };
    if (typeof picture.id !== "string" || !UUID.test(picture.id)) return { ok: false, problem: "generic" };
    const title = typeof picture.title === "string" ? picture.title.trim().slice(0, 120) : "";
    if (title === "") return { ok: false, problem: "title" };
    pictures.push({ id: picture.id, title, inDeck: picture.inDeck === true });
  }
  return picturesResult(
    await rawApi<unknown>(`/designs/${designId}/pictures`, slug, { method: "PUT", body: { pictures } }),
    `/t/${slug}/projects/${projectId}`,
  );
}

/** Takes a picture out of a draft design. */
export async function removeDesignPicture(input: {
  slug: unknown;
  projectId: unknown;
  designId: unknown;
  pictureId: unknown;
}): Promise<DesignPicturesResult> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  const projectId = typeof input.projectId === "string" ? input.projectId : "";
  const designId = typeof input.designId === "string" ? input.designId : "";
  const pictureId = typeof input.pictureId === "string" ? input.pictureId : "";
  if (!SLUG.test(slug) || !UUID.test(projectId) || !UUID.test(designId) || !UUID.test(pictureId))
    return { ok: false, problem: "generic" };
  return picturesResult(
    await rawApi<unknown>(`/designs/${designId}/pictures/${pictureId}`, slug, { method: "DELETE" }),
    `/t/${slug}/projects/${projectId}`,
  );
}

/** Saves where lines of a draft design stand, as the furnishing screen leaves them. */
export async function saveDesignPlaces(input: {
  slug: unknown;
  projectId: unknown;
  designId: unknown;
  places: unknown;
}): Promise<DesignPicturesResult> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  const projectId = typeof input.projectId === "string" ? input.projectId : "";
  const designId = typeof input.designId === "string" ? input.designId : "";
  if (!SLUG.test(slug) || !UUID.test(projectId) || !UUID.test(designId) || !Array.isArray(input.places))
    return { ok: false, problem: "generic" };
  const places: { room: number; item: number; wallKey: string | null; fromCornerUm: number | null }[] = [];
  for (const one of input.places.slice(0, 500) as unknown[]) {
    const place = one as { room?: unknown; item?: unknown; wallKey?: unknown; fromCornerUm?: unknown };
    if (!Number.isInteger(place.room) || !Number.isInteger(place.item))
      return { ok: false, problem: "generic" };
    const wallKey =
      typeof place.wallKey === "string" && place.wallKey !== "" ? place.wallKey.slice(0, 64) : null;
    const from = Number.isInteger(place.fromCornerUm) ? Math.max(0, place.fromCornerUm as number) : 0;
    places.push({
      room: place.room as number,
      item: place.item as number,
      wallKey,
      fromCornerUm: wallKey === null ? null : from,
    });
  }
  if (places.length === 0) return { ok: true };
  return picturesResult(
    await rawApi<unknown>(`/designs/${designId}/places`, slug, { method: "PUT", body: { places } }),
    `/t/${slug}/projects/${projectId}`,
  );
}

/** Asks for a photo-like render of a draft design from where the eye is in the 3D view. */
export async function requestDesignRender(input: {
  slug: unknown;
  designId: unknown;
  title: unknown;
  quality: unknown;
  camera: unknown;
}): Promise<DesignPicturesResult> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  const designId = typeof input.designId === "string" ? input.designId : "";
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 120) : "";
  if (!SLUG.test(slug) || !UUID.test(designId) || title === "" || typeof input.camera !== "object")
    return { ok: false, problem: "generic" };
  const result = await rawApi<unknown>(`/designs/${designId}/renders`, slug, {
    method: "POST",
    body: { title, quality: input.quality === "final" ? "final" : "draft", camera: input.camera },
  });
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status !== 202) return { ok: false, problem: (result.body as Refusal).error?.code ?? "generic" };
  return { ok: true };
}

/** A design's renders as they stand now: the page asks again while one is waiting or being made. */
export async function listDesignRenders(input: {
  slug: unknown;
  designId: unknown;
}): Promise<{ ok: boolean; signIn?: boolean; renders?: DesignRenders }> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  const designId = typeof input.designId === "string" ? input.designId : "";
  if (!SLUG.test(slug) || !UUID.test(designId)) return { ok: false };
  const result = await rawApi<DesignRenders>(`/designs/${designId}/renders`, slug);
  if (!result || result.status === 401) return { ok: false, signIn: true };
  if (result.status !== 200) return { ok: false };
  return { ok: true, renders: result.body as DesignRenders };
}

/** How a suggestion for a room's words stands: the words, still on its way, or to be written by hand (and why). */
export type RoomWordsResult =
  | { state: "done"; words: string }
  | { state: "waiting"; jobId: string }
  | { state: "byHand"; reason: string }
  | { state: "signIn" };

interface RoomWordsJob {
  id: string;
  status: "waiting" | "running" | "done" | "final" | "failed";
  reason: string | null;
  words: string | null;
}

const wordsResult = (job: RoomWordsJob): RoomWordsResult =>
  job.status === "done" && job.words
    ? { state: "done", words: job.words }
    : job.status === "waiting" || job.status === "running"
      ? { state: "waiting", jobId: job.id }
      : { state: "byHand", reason: job.reason ?? "other" };

/**
 * Asks AI to suggest the words for a room of a draft design, as the room stands in the form. The API decides
 * whether anything is sent at all; whatever comes back is only a suggestion for the designer to read.
 */
export async function suggestRoomWords(input: {
  slug: unknown;
  designId: unknown;
  room: unknown;
}): Promise<RoomWordsResult> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  const designId = typeof input.designId === "string" ? input.designId : "";
  if (!SLUG.test(slug) || !UUID.test(designId) || typeof input.room !== "object" || input.room === null)
    return { state: "byHand", reason: "other" };
  const result = await rawApi<RoomWordsJob>(`/designs/${designId}/words`, slug, {
    method: "POST",
    body: input.room,
  });
  if (!result || result.status === 401) return { state: "signIn" };
  if (result.status !== 202) return { state: "byHand", reason: "other" };
  return wordsResult(result.body as RoomWordsJob);
}

/** Asks again how a suggestion stands, while it is on its way. */
export async function roomWordsState(input: {
  slug: unknown;
  designId: unknown;
  jobId: unknown;
}): Promise<RoomWordsResult> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  const designId = typeof input.designId === "string" ? input.designId : "";
  const jobId = typeof input.jobId === "string" ? input.jobId : "";
  if (!SLUG.test(slug) || !UUID.test(designId) || !UUID.test(jobId))
    return { state: "byHand", reason: "other" };
  const result = await rawApi<RoomWordsJob>(`/designs/${designId}/words/${jobId}`, slug);
  if (!result || result.status === 401) return { state: "signIn" };
  if (result.status !== 200) return { state: "byHand", reason: "other" };
  return wordsResult(result.body as RoomWordsJob);
}
