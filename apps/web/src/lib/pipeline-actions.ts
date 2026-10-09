"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi, type WriteMethod } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** Sends one change to the pipeline API and returns to the settings page, with an error code in the URL if refused. */
async function change(slug: string, method: WriteMethod, path: string, body?: unknown): Promise<never> {
  const page = `/t/${slug}/settings/pipeline`;
  const result = await rawApi<{ id: string }>(path, slug, {
    method,
    ...(body === undefined ? {} : { body }),
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  revalidatePath(page);
  revalidatePath(`/t/${slug}/leads`);
  if (result.status >= 200 && result.status < 300) redirect(page);
  const code = (result.body as { error?: { code?: string } }).error?.code;
  const error =
    code === "stage_in_use"
      ? "inUse"
      : code === "last_stage_of_kind"
        ? "lastOfKind"
        : code === "validation_failed"
          ? "nameRequired"
          : "generic";
  redirect(`${page}?error=${error}`);
}

const slugOf = (formData: FormData): string => {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  return slug;
};
const idOf = (formData: FormData): string => {
  const id = read(formData, "id");
  if (!UUID.test(id)) notFound();
  return id;
};

export async function addStage(formData: FormData): Promise<void> {
  await change(slugOf(formData), "POST", "/pipeline/stages", { name: read(formData, "name") });
}

/** One form per action on a stage: `op` is rename, reset (back to the standard name), up or down. */
export async function updateStage(formData: FormData): Promise<void> {
  const op = read(formData, "op");
  const body =
    op === "up" || op === "down"
      ? { move: op }
      : op === "reset"
        ? { name: null }
        : { name: read(formData, "name") };
  await change(slugOf(formData), "PATCH", `/pipeline/stages/${idOf(formData)}`, body);
}

export async function removeStage(formData: FormData): Promise<void> {
  await change(slugOf(formData), "DELETE", `/pipeline/stages/${idOf(formData)}`);
}

export async function addLostReason(formData: FormData): Promise<void> {
  await change(slugOf(formData), "POST", "/pipeline/lost-reasons", { name: read(formData, "name") });
}

/** `op` is rename, reset, retire (stop offering) or restore. */
export async function updateLostReason(formData: FormData): Promise<void> {
  const op = read(formData, "op");
  const body =
    op === "retire"
      ? { active: false }
      : op === "restore"
        ? { active: true }
        : op === "reset"
          ? { name: null }
          : { name: read(formData, "name") };
  await change(slugOf(formData), "PATCH", `/pipeline/lost-reasons/${idOf(formData)}`, body);
}
