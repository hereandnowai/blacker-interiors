"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import type { DesignFormState, DesignProblem } from "@/lib/designs";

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
  const result = await rawApi<{ id: string }>(`/projects/${projectId}/designs`, slug, {
    method: "POST",
    body: { name, ...(floorPlanId === "" ? {} : { floorPlanId }) },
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
  if (!UUID.test(designId) || !["submit", "approve", "send_back", "reopen", "delete"].includes(step))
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
