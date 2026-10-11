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
