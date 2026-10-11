"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi, rawApiUpload } from "@/lib/api";
import {
  PLAN_PICTURE_MAX_BYTES,
  PLAN_ROWS_MAX,
  type PlanFormState,
  type PlanRoomProblem,
  type PlanRoomRow,
} from "@/lib/floor-plans";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (formData: FormData, key: string): string[] =>
  formData.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));
interface Refusal {
  error?: { code?: string; details?: unknown };
}

/** Where the forms of a project's plans live, checked before anything is sent. */
function place(formData: FormData): { slug: string; projectId: string; base: string } {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(projectId)) notFound();
  return { slug, projectId, base: `/t/${slug}/projects/${projectId}` };
}

/** The room list as the form has it, line by line; lines that are empty stay in, so that line numbers hold. */
function rowsOfForm(formData: FormData): PlanRoomRow[] {
  const names = all(formData, "roomName");
  const types = all(formData, "roomType");
  const widths = all(formData, "roomWidth");
  const lengths = all(formData, "roomLength");
  return names.slice(0, PLAN_ROWS_MAX).map((name, i) => ({
    name: name.slice(0, 200),
    type: (types[i] ?? "other").slice(0, 40),
    width: (widths[i] ?? "").slice(0, 60),
    length: (lengths[i] ?? "").slice(0, 60),
  }));
}

/** Starts a plan from the typed room list, or types the list of an existing plan again. */
export async function savePlanRooms(_previous: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const { slug, projectId, base } = place(formData);
  const planId = read(formData, "planId");
  if (planId !== "" && !UUID.test(planId)) notFound();
  const name = read(formData, "name").slice(0, 120);
  if (name === "") return { error: "name" };
  const page = planId === "" ? `${base}/plans/new` : `${base}/plans/${planId}`;
  // The lines AI read from the plan's drawing, as a person corrected them: the plan says so until it is verified.
  const fromReading = planId !== "" && read(formData, "from") === "reading";
  const result = await rawApi<{ id: string }>(
    planId === ""
      ? `/projects/${projectId}/floor-plans`
      : `/floor-plans/${planId}/${fromReading ? "read-rooms" : "rooms"}`,
    slug,
    {
      method: planId === "" ? "POST" : "PUT",
      body: {
        name,
        rooms: rowsOfForm(formData),
        // The lines began as what the project's client gave on the public plan page.
        ...(planId === "" && read(formData, "from") === "visit" ? { fromVisit: true } : {}),
      },
    },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200 && result.status !== 201) {
    const refusal = result.body as Refusal;
    const details = Array.isArray(refusal.error?.details) ? (refusal.error.details as PlanRoomProblem[]) : [];
    const code = refusal.error?.code ?? "generic";
    return {
      error: fromReading && code === "plan_in_use" ? "rooms_in_use" : code,
      problems: details.slice(0, 20),
    };
  }
  const id = planId === "" ? (result.body as { id: string }).id : planId;
  revalidatePath(base);
  redirect(`${base}/plans/${encodeURIComponent(id)}?saved=1`);
}

/** Says that a person has checked the plan, takes that back, or removes the plan. */
export async function planStep(_previous: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const { slug, base } = place(formData);
  const planId = read(formData, "planId");
  const step = read(formData, "step");
  if (!UUID.test(planId) || !["verify", "unverify", "delete", "unpicture"].includes(step)) notFound();
  const page = `${base}/plans/${planId}`;
  const result = await rawApi<unknown>(
    step === "delete"
      ? `/floor-plans/${planId}`
      : step === "unpicture"
        ? `/floor-plans/${planId}/picture`
        : `/floor-plans/${planId}/${step}`,
    slug,
    step === "delete" || step === "unpicture" ? { method: "DELETE" } : { method: "POST", body: {} },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200 && result.status !== 204)
    return { error: (result.body as Refusal).error?.code ?? "generic" };
  revalidatePath(base);
  redirect(step === "delete" ? `${base}?plan=removed` : page);
}

/** A drawing is a few hundred kilobytes at most; beyond this it is not a plan a person drew. */
const DRAWING_MAX_CHARS = 2_000_000;

/** Keeps the plan as the editor has it. The API checks it against the schema and by what can be drawn. */
export async function savePlanDrawing(_previous: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const { slug, base } = place(formData);
  const planId = read(formData, "planId");
  if (!UUID.test(planId)) notFound();
  const name = read(formData, "name").slice(0, 120);
  if (name === "") return { error: "name" };
  const raw = formData.get("data");
  if (typeof raw !== "string" || raw.length > DRAWING_MAX_CHARS) return { error: "too_large" };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { error: "plan_not_a_plan" };
  }
  const page = `${base}/plans/${planId}`;
  const result = await rawApi<unknown>(`/floor-plans/${planId}`, slug, {
    method: "PUT",
    body: { name, data },
  });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${page}/edit`)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: (result.body as Refusal).error?.code ?? "generic" };
  revalidatePath(base);
  redirect(`${page}?saved=1`);
}

/** Puts the drawing as it was received under the plan: a JPEG or a PNG, under an id made here. */
export async function addPlanPicture(_previous: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const { slug, base } = place(formData);
  const planId = read(formData, "planId");
  if (!UUID.test(planId)) notFound();
  const file = formData.get("picture");
  if (!(file instanceof File) || file.size === 0) return { error: "file" };
  if (file.size > PLAN_PICTURE_MAX_BYTES) return { error: "too_large" };
  const page = `${base}/plans/${planId}`;
  const result = await rawApiUpload<unknown>(`/floor-plans/${planId}/picture/${randomUUID()}`, slug, {
    bytes: Buffer.from(await file.arrayBuffer()),
    contentType: file.type === "image/png" ? "image/png" : "image/jpeg",
    name: file.name,
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: (result.body as Refusal).error?.code ?? "generic" };
  revalidatePath(base);
  redirect(`${page}?saved=1`);
}
