"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { forgetPortalSecret, keepPortalSecret, portalCall, SLUG } from "@/lib/portal";
import { clientAddress, publicSend } from "@/lib/public-api";

export type PortalSignInResult = { ok: true } | { ok: false; problem: "notGood" | "tooMany" | "unavailable" };

/**
 * Trades the secret from a client's link for a session. The session's own secret goes into a cookie that scripts
 * cannot read; the page only learns whether it worked. The link is spent whatever comes of it.
 */
export async function portalSignIn(input: { slug: unknown; token: unknown }): Promise<PortalSignInResult> {
  const slug = typeof input.slug === "string" && SLUG.test(input.slug) ? input.slug : null;
  const token =
    typeof input.token === "string" && /^[A-Za-z0-9_-]{43}$/.test(input.token) ? input.token : null;
  if (!slug || !token) return { ok: false, problem: "notGood" };
  const result = await publicSend(slug, "/portal/sessions", {
    method: "POST",
    json: { token },
    clientIp: clientAddress(await headers()),
  });
  if (!result) return { ok: false, problem: "unavailable" };
  const secret = (result.body as { secret?: unknown }).secret;
  if (result.status === 201 && typeof secret === "string") {
    await keepPortalSecret(slug, secret);
    return { ok: true };
  }
  if (result.status === 429) return { ok: false, problem: "tooMany" };
  return { ok: false, problem: result.status >= 500 ? "unavailable" : "notGood" };
}

/** Signs the client out here: the session is ended at the API and the cookie goes. */
export async function portalSignOut(formData: FormData): Promise<void> {
  const raw = formData.get("slug");
  const slug = typeof raw === "string" && SLUG.test(raw) ? raw : null;
  if (!slug) redirect("/");
  await portalCall(slug, "/sessions/current", { method: "DELETE" });
  await forgetPortalSecret(slug);
  redirect(`/portal/${slug}`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** What the answer form gets back when the answer was not taken: a key under `portal.design.errors`. */
export interface PortalAnswerState {
  error?: string;
}

/**
 * The client's answer to a design that was shown to them: they approve it, or ask for changes and say which.
 * The API has the last word (the design must still be shown to this client, and not answered yet).
 */
export async function answerPortalDesign(
  _previous: PortalAnswerState,
  formData: FormData,
): Promise<PortalAnswerState> {
  const text = (key: string): string => {
    const value = formData.get(key);
    return typeof value === "string" ? value.trim() : "";
  };
  const slug = text("slug");
  const projectId = text("projectId");
  const designId = text("designId");
  if (!SLUG.test(slug) || !UUID.test(projectId) || !UUID.test(designId)) return { error: "generic" };
  const decision = text("decision");
  const note = text("note").slice(0, 1000);
  if (decision !== "approved" && decision !== "changes_requested") return { error: "generic" };
  if (decision === "changes_requested" && note === "") return { error: "note" };
  const result = await portalCall(slug, `/projects/${projectId}/designs/${designId}/decision`, {
    method: "POST",
    json: { decision, note: note === "" ? null : note },
  });
  if (!result || result.status === 401) redirect(`/portal/${slug}`);
  if (result.status === 404) return { error: "gone" };
  if (result.status === 409) return { error: "design_answered" };
  if (result.status !== 200) return { error: result.status === 400 ? "note" : "generic" };
  redirect(`/portal/${slug}/projects/${projectId}/designs/${designId}?answered=1`);
}
