"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import { CHANGE_REQUEST_SOURCES } from "@/lib/site-requests";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const refusal = (body: unknown): string => (body as { error?: { code?: string } }).error?.code ?? "generic";

/** What a form of a change request or a visit answers when it is refused: a key under its `errors`. */
export interface SiteRequestState {
  error?: string;
}

/** Sends a change to the API and comes back to `page`, or says why not. */
async function send(
  formData: FormData,
  section: "changes" | "visits",
  path: (projectId: string) => string,
  init: { method: "POST" | "PUT"; body: Record<string, unknown> },
): Promise<SiteRequestState> {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(projectId)) notFound();
  const page = `/t/${slug}/projects/${projectId}/site/${section}`;
  const result = await rawApi<unknown>(path(projectId), slug, init);
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: refusal(result.body) };
  revalidatePath(page);
  redirect(page);
}

/** Writes a change request down. The id is made with the form, so a form sent twice writes one. */
export async function raiseChangeRequest(
  _previous: SiteRequestState,
  formData: FormData,
): Promise<SiteRequestState> {
  const id = read(formData, "newId");
  if (!UUID.test(id)) notFound();
  const title = read(formData, "title").slice(0, 200);
  if (title === "") return { error: "title" };
  const askedBy = read(formData, "askedBy");
  if (!(CHANGE_REQUEST_SOURCES as readonly string[]).includes(askedBy)) return { error: "generic" };
  const details = read(formData, "details").slice(0, 2000);
  return send(formData, "changes", (p) => `/projects/${p}/change-requests`, {
    method: "POST",
    body: { id, title, details: details === "" ? null : details, askedBy },
  });
}

export async function declineChangeRequest(
  _previous: SiteRequestState,
  formData: FormData,
): Promise<SiteRequestState> {
  const requestId = read(formData, "requestId");
  if (!UUID.test(requestId)) notFound();
  const reason = read(formData, "reason").slice(0, 1000);
  if (reason === "") return { error: "reason" };
  return send(formData, "changes", () => `/change-requests/${requestId}/decline`, {
    method: "POST",
    body: { reason },
  });
}

export async function reopenChangeRequest(
  _previous: SiteRequestState,
  formData: FormData,
): Promise<SiteRequestState> {
  const requestId = read(formData, "requestId");
  if (!UUID.test(requestId)) notFound();
  return send(formData, "changes", () => `/change-requests/${requestId}/reopen`, {
    method: "POST",
    body: {},
  });
}

/** A visit as its form has it, or the key of what is wrong. */
function visitOf(formData: FormData): Record<string, unknown> | string {
  const visitOn = read(formData, "visitOn");
  if (!DATE.test(visitOn)) return "date";
  const visitTime = read(formData, "visitTime");
  if (visitTime !== "" && !TIME.test(visitTime)) return "time";
  const visitors = read(formData, "visitors").slice(0, 200);
  if (visitors === "") return "visitors";
  const purpose = read(formData, "purpose").slice(0, 500);
  if (purpose === "") return "purpose";
  return { visitOn, visitTime: visitTime === "" ? null : visitTime, visitors, purpose };
}

/** Enters a visit, or changes one that is still planned. */
export async function saveVisit(_previous: SiteRequestState, formData: FormData): Promise<SiteRequestState> {
  const visit = visitOf(formData);
  if (typeof visit === "string") return { error: visit };
  const visitId = read(formData, "visitId");
  if (visitId !== "") {
    if (!UUID.test(visitId)) notFound();
    return send(formData, "visits", () => `/visits/${visitId}`, { method: "PUT", body: visit });
  }
  const id = read(formData, "newId");
  if (!UUID.test(id)) notFound();
  return send(formData, "visits", (p) => `/projects/${p}/visits`, { method: "POST", body: { id, ...visit } });
}

/** Records what came of a visit, or that it was called off and why. */
export async function closeVisit(_previous: SiteRequestState, formData: FormData): Promise<SiteRequestState> {
  const visitId = read(formData, "visitId");
  const how = read(formData, "how");
  if (!UUID.test(visitId) || (how !== "done" && how !== "cancel")) notFound();
  const outcome = read(formData, "outcome").slice(0, 2000);
  if (outcome === "") return { error: "outcome" };
  return send(formData, "visits", () => `/visits/${visitId}/${how}`, { method: "POST", body: { outcome } });
}
