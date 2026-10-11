"use server";

import { revalidatePath } from "next/cache";
import { rawApi } from "@/lib/api";
import { env } from "@/lib/env";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** What the staff's card gets back: a new link to send, or that access was ended, or an error key. */
export interface PortalAccessState {
  link?: { url: string; expiresAt: string };
  ended?: boolean;
  error?: string;
}

const place = (formData: FormData): { slug: string; clientId: string } | null => {
  const slug = formData.get("slug");
  const clientId = formData.get("clientId");
  return typeof slug === "string" && SLUG.test(slug) && typeof clientId === "string" && UUID.test(clientId)
    ? { slug, clientId }
    : null;
};

/**
 * Makes a sign-in link for a client. The link's secret comes back from the API once and is put after the "#" of
 * the portal's address, where no server sees it; it is shown to the person who asked and kept nowhere here.
 */
export async function makePortalLink(
  _previous: PortalAccessState,
  formData: FormData,
): Promise<PortalAccessState> {
  const at = place(formData);
  if (!at) return { error: "generic" };
  const result = await rawApi<{ token: string; expiresAt: string }>(
    `/clients/${at.clientId}/portal-links`,
    at.slug,
    { method: "POST", body: {} },
  );
  if (result?.status !== 201) return { error: "generic" };
  const made = result.body as { token: string; expiresAt: string };
  const url = new URL(`/portal/${at.slug}/sign-in`, env().PUBLIC_URL);
  url.hash = made.token;
  revalidatePath(`/t/${at.slug}/clients/${at.clientId}`);
  return { link: { url: url.toString(), expiresAt: made.expiresAt } };
}

/** Signs the client out everywhere and spoils the links that were not used. */
export async function endPortalAccess(
  _previous: PortalAccessState,
  formData: FormData,
): Promise<PortalAccessState> {
  const at = place(formData);
  if (!at) return { error: "generic" };
  const result = await rawApi<unknown>(`/clients/${at.clientId}/portal-sessions`, at.slug, {
    method: "DELETE",
  });
  if (result?.status !== 200) return { error: "generic" };
  revalidatePath(`/t/${at.slug}/clients/${at.clientId}`);
  return { ended: true };
}
