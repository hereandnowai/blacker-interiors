"use server";

import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A box that is covered, in the pixels of the picture as it was worked on. */
export interface CoverBox {
  kind: "phone" | "email" | "id_number" | "name" | "address" | "by_hand";
  box: { x0: number; y0: number; x1: number; y1: number };
}
/** A reading of a plan's picture as the API gives it (`planReadingView`). */
export interface PlanReading {
  id: string;
  status: "waiting" | "review" | "ready" | "reading" | "read" | "by_hand" | "failed";
  width: number | null;
  height: number | null;
  boxes: CoverBox[];
  confidence: number | null;
  reviewWhy: "little_text" | "low_confidence" | "unsure_personal" | "dense_text" | null;
  reviewed: boolean;
  reason: string | null;
  canCover: boolean;
  rooms: {
    rows: { name: string; type: string; width: string; length: string }[];
    unsure: number[];
    bareUnit: "mm" | "cm" | "m" | "in" | "ft";
  } | null;
}
export type ReadingResult = { ok: true; reading: PlanReading | null } | { ok: false; problem: string };

const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const slugOf = (value: unknown): string | null =>
  typeof value === "string" && SLUG.test(value) ? value : null;
interface Refusal {
  error?: { code?: string };
}

function taken(
  result: Awaited<ReturnType<typeof rawApi>>,
  ok: number[],
  read: (body: unknown) => PlanReading | null,
): ReadingResult {
  if (!result || result.status === 401) return { ok: false, problem: "signIn" };
  if (!ok.includes(result.status)) {
    return { ok: false, problem: (result.body as Refusal).error?.code ?? "generic" };
  }
  return { ok: true, reading: read(result.body) };
}

/** The plan's reading as it stands: asked again while it is being covered or read. */
export async function planReadingState(input: { slug: unknown; planId: unknown }): Promise<ReadingResult> {
  const slug = slugOf(input.slug);
  if (!slug || !isId(input.planId)) return { ok: false, problem: "generic" };
  const result = await rawApi<unknown>(`/floor-plans/${input.planId}/reading`, slug);
  return taken(result, [200], (body) => (body as { reading: PlanReading | null }).reading);
}

/** Starts a reading: personal details on the part that is kept are found and covered. Nothing is sent by this. */
export async function startPlanReading(input: {
  slug: unknown;
  planId: unknown;
  crop: { left: number; top: number; width: number; height: number } | null;
}): Promise<ReadingResult> {
  const slug = slugOf(input.slug);
  if (!slug || !isId(input.planId)) return { ok: false, problem: "generic" };
  const result = await rawApi<unknown>(`/floor-plans/${input.planId}/readings`, slug, {
    method: "POST",
    body: { crop: input.crop },
  });
  return taken(result, [202], (body) => body as PlanReading);
}

/** A person's say on what is covered: the whole list of boxes as it should be. */
export async function coverPlanReading(input: {
  slug: unknown;
  readingId: unknown;
  boxes: CoverBox[];
}): Promise<ReadingResult> {
  const slug = slugOf(input.slug);
  if (!slug || !isId(input.readingId) || !Array.isArray(input.boxes))
    return { ok: false, problem: "generic" };
  const result = await rawApi<unknown>(`/plan-readings/${input.readingId}/cover`, slug, {
    method: "PUT",
    body: { boxes: input.boxes },
  });
  return taken(result, [200], (body) => body as PlanReading);
}

/** Asks AI to read the rooms from the covered copy. */
export async function readPlanReading(input: { slug: unknown; readingId: unknown }): Promise<ReadingResult> {
  const slug = slugOf(input.slug);
  if (!slug || !isId(input.readingId)) return { ok: false, problem: "generic" };
  const result = await rawApi<unknown>(`/plan-readings/${input.readingId}/read`, slug, {
    method: "POST",
  });
  return taken(result, [202], (body) => body as PlanReading);
}
