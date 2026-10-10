"use server";

import { zonedToUtc } from "@designos/config";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import {
  KINDS_WITH_PLACE,
  type ActivityErrorKey,
  type ActivityField,
  type ActivityFormState,
} from "@/lib/activity-form-state";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KINDS = ["call", "note", "meeting", "site_visit", "whatsapp", "email"];
const COORDINATE = /^-?\d{1,3}(\.\d+)?$/;
const API_FIELD: Record<string, ActivityField> = {
  kind: "kind",
  summary: "summary",
  dueAt: "when",
  doneAt: "when",
  locationText: "place",
  latitude: "coordinates",
  longitude: "coordinates",
  assigneeUserId: "assigneeUserId",
};

interface ApiError {
  error?: { code?: string; details?: unknown };
}

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Logs something that happened on a lead, or plans a follow-up. The time is typed on the workspace's clock (`tz`, sent
 * by the page) and turned into an instant here. What the browser can explain is checked here so the form comes back
 * filled in with a message per field; the API checks everything again and has the final word.
 */
export async function saveActivity(
  previous: ActivityFormState,
  formData: FormData,
): Promise<ActivityFormState> {
  const slug = read(formData, "slug");
  // The form sits on a lead's page or on a project's page and names exactly one of them.
  const leadId = read(formData, "leadId");
  const projectId = read(formData, "projectId");
  const onProject = projectId !== "";
  if (!SLUG.test(slug) || !UUID.test(onProject ? projectId : leadId) || (onProject && leadId !== ""))
    notFound();
  const page = onProject ? `/t/${slug}/projects/${projectId}` : `/t/${slug}/leads/${leadId}`;

  const values: Record<string, string> = {};
  for (const key of ["kind", "mode", "when", "summary", "place", "latitude", "longitude", "assigneeUserId"])
    values[key] = read(formData, key);
  const kind = values.kind ?? "";
  if (!KINDS.includes(kind)) notFound();
  const planned = values.mode === "planned";
  const fail = (errors: ActivityFormState["errors"]): ActivityFormState => ({
    errors: { ...errors, form: "summary" },
    values,
    saved: previous.saved,
  });

  const errors: ActivityFormState["errors"] = {};
  if (kind === "note" && planned) errors.kind = "noteNotPlanned";
  if (kind === "note" && values.summary === "") errors.summary = "summaryRequired";
  let at: Date | null = null;
  if (values.when !== "") {
    at = zonedToUtc(values.when ?? "", read(formData, "tz"));
    if (!at) errors.when = "whenInvalid";
    else if (!planned && at.getTime() > Date.now()) errors.when = "whenFuture";
  } else if (planned) errors.when = "whenRequired";
  // The spot on the map: both coordinates or neither, and only for the kinds that have a place.
  let spot: { latitude: number; longitude: number } | null = null;
  const [lat, lng] = [values.latitude ?? "", values.longitude ?? ""];
  if (KINDS_WITH_PLACE.includes(kind) && (lat !== "" || lng !== "")) {
    spot = { latitude: Number(lat), longitude: Number(lng) };
    const real = COORDINATE.test(lat) && COORDINATE.test(lng);
    if (!real || Math.abs(spot.latitude) > 90 || Math.abs(spot.longitude) > 180)
      errors.coordinates = "coordinates";
  }
  if (Object.keys(errors).length > 0) return fail(errors);

  const body: Record<string, unknown> = { kind };
  if (spot) {
    body.latitude = Math.round(spot.latitude * 1e6) / 1e6;
    body.longitude = Math.round(spot.longitude * 1e6) / 1e6;
  }
  if (values.summary) body.summary = values.summary;
  if (at) body[planned ? "dueAt" : "doneAt"] = at.toISOString();
  if (values.place && KINDS_WITH_PLACE.includes(kind)) body.locationText = values.place;
  if (planned && UUID.test(values.assigneeUserId ?? "")) body.assigneeUserId = values.assigneeUserId;

  const result = await rawApi<{ id: string }>(
    `${onProject ? `/projects/${projectId}` : `/leads/${leadId}`}/activities`,
    slug,
    {
      method: "POST",
      body,
    },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 201) {
    revalidatePath(page);
    revalidatePath(`/t/${slug}`);
    return { errors: {}, values: { kind, mode: values.mode ?? "" }, saved: Date.now() };
  }
  if (result.status === 404) notFound();
  const error = (result.body as ApiError).error;
  if (result.status === 403) {
    const missing = (error?.details as { missing?: string[] } | undefined)?.missing ?? [];
    if (missing.includes("leads.assign") || missing.includes("projects.write"))
      return fail({ assigneeUserId: "assignForbidden" });
    forbidden();
  }
  if (result.status === 400) {
    if (error?.code === "invalid_assignee") return fail({ assigneeUserId: "assigneeInvalid" });
    if (error?.code === "done_in_future") return fail({ when: "whenFuture" });
    const fieldErrors: ActivityFormState["errors"] = {};
    if (Array.isArray(error?.details)) {
      for (const issue of error.details as { path?: string }[]) {
        const field = API_FIELD[(issue.path ?? "").split(".")[0] ?? ""];
        if (field) fieldErrors[field] = byField(field);
      }
    }
    if (Object.keys(fieldErrors).length > 0) return fail(fieldErrors);
  }
  return { errors: { form: "generic" }, values, saved: previous.saved };
}

function byField(field: ActivityField): ActivityErrorKey {
  switch (field) {
    case "when":
      return "whenInvalid";
    case "assigneeUserId":
      return "assigneeInvalid";
    case "kind":
      return "noteNotPlanned";
    case "coordinates":
      return "coordinates";
    default:
      return "tooLong";
  }
}

/** Where a plain form returns to: the lead or the project it was on, or the dashboard ("My day"). */
function target(formData: FormData): { slug: string; id: string; back: string } {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const leadId = read(formData, "leadId");
  const projectId = read(formData, "projectId");
  if (
    !SLUG.test(slug) ||
    !UUID.test(id) ||
    (leadId !== "" && !UUID.test(leadId)) ||
    (projectId !== "" && !UUID.test(projectId))
  )
    notFound();
  const back = projectId
    ? `/t/${slug}/projects/${projectId}`
    : leadId
      ? `/t/${slug}/leads/${leadId}`
      : `/t/${slug}`;
  return { slug, id, back };
}

/** Marks a follow-up as done. One that someone else has just finished is simply shown as done. */
export async function completeActivity(formData: FormData): Promise<void> {
  const { slug, id, back } = target(formData);
  const result = await rawApi<{ id: string }>(`/activities/${id}/complete`, slug, {
    method: "POST",
    body: {},
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(back)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200 && result.status !== 404 && result.status !== 409)
    throw new Error("The follow-up could not be marked as done");
  revalidatePath(`/t/${slug}`, "layout");
  redirect(back);
}

/** Removes a timeline entry or a follow-up (the API checks who may, and audits it). */
export async function deleteActivity(formData: FormData): Promise<void> {
  const { slug, id, back } = target(formData);
  const result = await rawApi<{ id: string }>(`/activities/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(back)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200 && result.status !== 404) throw new Error("The entry could not be removed");
  revalidatePath(`/t/${slug}`, "layout");
  redirect(back);
}
