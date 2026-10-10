"use server";

import { TEMPLATE_BODY_MAX, unknownPlaceholders } from "@designos/config";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi, type WriteMethod } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCALES = ["en", "ta", "ar", "hi"];

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** Sends one change to the API and returns to the templates page, with an error key in the URL if it was refused. */
async function change(slug: string, method: WriteMethod, path: string, body?: unknown): Promise<never> {
  const page = `/t/${slug}/settings/templates`;
  const result = await rawApi<{ id: string }>(path, slug, {
    method,
    ...(body === undefined ? {} : { body }),
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  revalidatePath(page);
  if (result.status >= 200 && result.status < 300) redirect(`${page}?saved=1`);
  const code = (result.body as { error?: { code?: string } }).error?.code;
  const error =
    code === "name_required"
      ? "nameRequired"
      : code === "text_required"
        ? "textRequired"
        : code === "builtin_template"
          ? "builtin"
          : "generic";
  redirect(`${page}?error=${error}`);
}

/**
 * Creates a template of the workspace's own, or changes the one named by `id`. The form lists the languages it
 * showed in `langs`; on a change, an emptied field clears that language (a built-in template then uses its built-in
 * wording again) and an emptied name puts a built-in template back to its built-in name.
 */
export async function saveTemplate(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const page = `/t/${slug}/settings/templates`;
  const name = read(formData, "name");
  const shown = formData
    .getAll("langs")
    .filter((l): l is string => typeof l === "string" && LOCALES.includes(l));
  const bodies: Record<string, string | null> = {};
  for (const locale of shown) {
    const text = read(formData, `body:${locale}`);
    if (text.length > TEMPLATE_BODY_MAX) redirect(`${page}?error=tooLong`);
    if (unknownPlaceholders(text).length > 0) redirect(`${page}?error=placeholder`);
    if (text !== "") bodies[locale] = text;
    else if (id) bodies[locale] = null;
  }
  if (!id) {
    if (name === "") redirect(`${page}?error=nameRequired`);
    if (Object.keys(bodies).length === 0) redirect(`${page}?error=textRequired`);
    await change(slug, "POST", "/message-templates", { name, bodies });
  }
  await change(slug, "PATCH", `/message-templates/${id}`, {
    name: name === "" ? null : name,
    bodies,
    active: formData.get("active") === "on",
  });
}

export async function deleteTemplate(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  await change(slug, "DELETE", `/message-templates/${id}`);
}
