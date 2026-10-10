"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { rawApi } from "@/lib/api";
import { INSPECTION_RESULTS } from "@/lib/inspections";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const refusal = (body: unknown): string => (body as { error?: { code?: string } }).error?.code ?? "generic";

/** What a form of an inspection answers when it is refused: a key under `inspections.errors`. */
export interface InspectionState {
  error?: string;
}

/** The project a form is about, and the list of its inspections. */
function project(formData: FormData): { slug: string; projectId: string; base: string } {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(projectId)) notFound();
  return { slug, projectId, base: `/t/${slug}/projects/${projectId}/site/inspections` };
}

async function send(
  slug: string,
  page: string,
  path: string,
  init: { method: "POST" | "PUT" | "DELETE"; body?: Record<string, unknown> },
  ok: readonly number[] = [200],
): Promise<{ error: string } | { body: unknown }> {
  const result = await rawApi<unknown>(path, slug, init);
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (!ok.includes(result.status)) return { error: refusal(result.body) };
  return { body: result.body };
}

/** Starts an inspection from a checklist and opens it. The id is made with the form, so a form sent twice starts one. */
export async function startInspection(
  _previous: InspectionState,
  formData: FormData,
): Promise<InspectionState> {
  const at = project(formData);
  const id = read(formData, "newId");
  if (!UUID.test(id)) notFound();
  const templateId = read(formData, "templateId");
  if (templateId !== "starter" && !UUID.test(templateId)) return { error: "template" };
  const inspectedOn = read(formData, "inspectedOn");
  if (inspectedOn !== "" && !DATE.test(inspectedOn)) return { error: "date" };
  const locale = await getLocale();
  const sent = await send(at.slug, at.base, `/projects/${at.projectId}/inspections`, {
    method: "POST",
    body: {
      id,
      templateId,
      ...(inspectedOn ? { inspectedOn } : {}),
      ...(["en", "ta", "hi", "ar"].includes(locale) ? { locale } : {}),
    },
  });
  if ("error" in sent) return sent;
  revalidatePath(at.base);
  redirect(`${at.base}/${(sent.body as { id: string }).id}`);
}

/** One inspection a form is about, and its page. */
function one(formData: FormData): { slug: string; id: string; page: string; base: string } {
  const at = project(formData);
  const id = read(formData, "inspectionId");
  if (!UUID.test(id)) notFound();
  return { slug: at.slug, id, base: at.base, page: `${at.base}/${id}` };
}

/** Keeps what was found at every point of the form, and the notes. */
export async function saveAnswers(_previous: InspectionState, formData: FormData): Promise<InspectionState> {
  const at = one(formData);
  const points: Record<string, unknown>[] = [];
  for (const raw of formData.getAll("pointId")) {
    const id = typeof raw === "string" ? raw : "";
    if (!UUID.test(id)) return { error: "generic" };
    const result = read(formData, `result-${id}`);
    if (result !== "" && !(INSPECTION_RESULTS as readonly string[]).includes(result))
      return { error: "generic" };
    const note = read(formData, `note-${id}`).slice(0, 1000);
    points.push({ id, result: result === "" ? null : result, note: note === "" ? null : note });
  }
  const notes = read(formData, "notes").slice(0, 2000);
  const sent = await send(at.slug, at.page, `/inspections/${at.id}/answers`, {
    method: "PUT",
    body: { notes: notes === "" ? null : notes, points },
  });
  if ("error" in sent) return sent;
  revalidatePath(at.base);
  redirect(`${at.page}?saved=1`);
}

/** Makes a point that failed into a snag. */
export async function raisePointSnag(
  _previous: InspectionState,
  formData: FormData,
): Promise<InspectionState> {
  const at = one(formData);
  const pointId = read(formData, "pointId");
  if (!UUID.test(pointId)) notFound();
  const sent = await send(at.slug, at.page, `/inspections/${at.id}/points/${pointId}/snag`, {
    method: "POST",
    body: {},
  });
  if ("error" in sent) return sent;
  revalidatePath(at.base.replace(/\/inspections$/, ""));
  redirect(`${at.page}#failed`);
}

export async function finishInspection(
  _previous: InspectionState,
  formData: FormData,
): Promise<InspectionState> {
  const at = one(formData);
  const sent = await send(at.slug, at.page, `/inspections/${at.id}/done`, { method: "POST", body: {} });
  if ("error" in sent) return sent;
  revalidatePath(at.base);
  redirect(at.page);
}

export async function reopenInspection(
  _previous: InspectionState,
  formData: FormData,
): Promise<InspectionState> {
  const at = one(formData);
  const sent = await send(at.slug, at.page, `/inspections/${at.id}/reopen`, { method: "POST", body: {} });
  if ("error" in sent) return sent;
  revalidatePath(at.base);
  redirect(at.page);
}

export async function removeInspection(
  _previous: InspectionState,
  formData: FormData,
): Promise<InspectionState> {
  const at = one(formData);
  const sent = await send(at.slug, at.page, `/inspections/${at.id}`, { method: "DELETE" });
  if ("error" in sent) return sent;
  revalidatePath(at.base);
  redirect(at.base);
}

/** Saves a checklist: its name, and its points one to a line. */
export async function saveChecklist(
  _previous: InspectionState,
  formData: FormData,
): Promise<InspectionState> {
  const at = project(formData);
  const id = read(formData, "templateId");
  if (id !== "" && !UUID.test(id)) notFound();
  const name = read(formData, "name").slice(0, 120);
  if (name === "") return { error: "name" };
  const points = read(formData, "points")
    .split(/\r?\n/)
    .map((line) => line.trim().slice(0, 300))
    .filter((line) => line !== "");
  if (points.length === 0) return { error: "points" };
  if (points.length > 100) return { error: "points_many" };
  const sent = await send(
    at.slug,
    at.base,
    id === "" ? "/inspection-templates" : `/inspection-templates/${id}`,
    { method: id === "" ? "POST" : "PUT", body: { name, points } },
    [200, 201],
  );
  if ("error" in sent) return sent;
  revalidatePath(at.base);
  redirect(`${at.base}?checklist=saved#checklists`);
}

export async function removeChecklist(
  _previous: InspectionState,
  formData: FormData,
): Promise<InspectionState> {
  const at = project(formData);
  const id = read(formData, "templateId");
  if (!UUID.test(id)) notFound();
  const sent = await send(at.slug, at.base, `/inspection-templates/${id}`, { method: "DELETE" });
  if ("error" in sent) return sent;
  revalidatePath(at.base);
  redirect(`${at.base}#checklists`);
}
