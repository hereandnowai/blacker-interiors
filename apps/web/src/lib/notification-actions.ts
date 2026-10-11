"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** The inbox with the filter the person had chosen. */
const inbox = (slug: string, formData: FormData): string =>
  `/t/${slug}/notifications${read(formData, "show") === "unread" ? "?show=unread" : ""}`;

/**
 * Marks one notification as read and opens what it is about (the address comes from the API's answer, never from the
 * form). With `stay`, or when it is about nothing that can be opened, the inbox is shown again.
 */
export async function openNotification(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const back = inbox(slug, formData);
  const result = await rawApi<{ leadId: string | null; projectId: string | null; quoteId: string | null }>(
    `/notifications/${id}/read`,
    slug,
    { method: "POST" },
  );
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(back)}`);
  revalidatePath(`/t/${slug}`, "layout");
  if (result.status !== 200 || read(formData, "stay") === "1") redirect(back);
  const about = result.body as { leadId: string | null; projectId: string | null; quoteId: string | null };
  if (about.quoteId) redirect(`/t/${slug}/quotes/${about.quoteId}`);
  if (about.projectId) redirect(`/t/${slug}/projects/${about.projectId}`);
  if (about.leadId) redirect(`/t/${slug}/leads/${about.leadId}`);
  redirect(back);
}

export async function markAllNotificationsRead(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const back = inbox(slug, formData);
  const result = await rawApi<{ marked: number }>("/notifications/read-all", slug, { method: "POST" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(back)}`);
  revalidatePath(`/t/${slug}`, "layout");
  redirect(back);
}

const KINDS = [
  "follow_up_due",
  "first_response_overdue",
  "lead_assigned",
  "quota_warning",
  "quote_approval_requested",
  "quote_decided",
  "invoice_due",
  "dispatch_payment_due",
  "milestone_payment_due",
  "render_done",
  "design_answered",
];

/**
 * Saves which kinds the person also wants by e-mail. The form lists the kinds it showed in `kinds`; a kind whose box
 * is not ticked is switched off, a kind the form did not show is left alone.
 */
export async function saveNotificationPreferences(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/notifications`;
  const shown = formData.getAll("kinds").filter((k): k is string => typeof k === "string");
  // The push column is only on the form when the installation has web push; without it, push is left as it was.
  const withPush = read(formData, "channels").split(",").includes("push");
  const items = shown
    .filter((k) => KINDS.includes(k))
    .map((kind) => ({
      kind,
      email: formData.get(`email:${kind}`) === "on",
      ...(withPush ? { push: formData.get(`push:${kind}`) === "on" } : {}),
    }));
  if (items.length === 0) redirect(page);
  const result = await rawApi<{ items: unknown[] }>("/notifications/preferences", slug, {
    method: "PUT",
    body: { items },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  redirect(`${page}?${result.status === 200 ? "saved=1" : "error=1"}#how-you-are-told`);
}

/** A server action is called from the browser: what arrives is checked, whatever the types say. */
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * Called by the browser once it has subscribed to web push: hands the subscription to the API, which keeps it for
 * the signed-in person. `ok: false` tells the browser to drop the subscription again.
 */
export async function savePushSubscription(
  input: Record<"slug" | "endpoint" | "p256dh" | "auth", unknown>,
): Promise<{ ok: boolean }> {
  const slug = text(input.slug);
  if (!SLUG.test(slug)) return { ok: false };
  const result = await rawApi<{ id: string }>("/notifications/push-subscriptions", slug, {
    method: "POST",
    body: { endpoint: text(input.endpoint), p256dh: text(input.p256dh), auth: text(input.auth) },
  });
  revalidatePath(`/t/${slug}/notifications`);
  return { ok: result?.status === 201 };
}

/** Called by the browser when web push is turned off there: the API forgets that browser. */
export async function removePushSubscription(
  input: Record<"slug" | "endpoint", unknown>,
): Promise<{ ok: boolean }> {
  const slug = text(input.slug);
  if (!SLUG.test(slug)) return { ok: false };
  const result = await rawApi<{ removed: boolean }>("/notifications/push-subscriptions", slug, {
    method: "DELETE",
    body: { endpoint: text(input.endpoint) },
  });
  revalidatePath(`/t/${slug}/notifications`);
  return { ok: result?.status === 200 };
}
