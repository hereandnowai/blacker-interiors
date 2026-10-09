"use server";

import { captureSchema } from "@designos/config";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** Switches the public enquiry form on or off and saves the websites that may embed it (one address per line). */
export async function saveCapture(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/enquiry-form`;
  const lines = read(formData, "origins")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\/+$/, ""))
    .filter((line) => line !== "");
  const embedOrigins = [...new Set(lines)];
  const enabled = formData.get("enabled") === "on";
  const firstBad = embedOrigins.findIndex(
    (origin) => !captureSchema.safeParse({ enabled, embedOrigins: [origin] }).success,
  );
  if (firstBad >= 0) redirect(`${page}?error=origins&line=${String(firstBad + 1)}`);
  const body = captureSchema.safeParse({ enabled, embedOrigins });
  if (!body.success) redirect(`${page}?error=generic`);
  const result = await rawApi<unknown>("/crm/capture", slug, { method: "PUT", body: body.data });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200) redirect(`${page}?error=generic`);
  revalidatePath(page);
  redirect(`${page}?saved=1`);
}
