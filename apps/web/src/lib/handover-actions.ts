"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** What the handover form answers when it is refused: a key under `handover.errors`. */
export interface HandoverState {
  error?: string;
}

/** Saves the day of the handover, the warranty and the notes. */
export async function saveHandover(_previous: HandoverState, formData: FormData): Promise<HandoverState> {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(projectId)) notFound();
  const page = `/t/${slug}/projects/${projectId}/site/handover`;
  const handedOverOn = read(formData, "handedOverOn");
  if (handedOverOn !== "" && !DATE.test(handedOverOn)) return { error: "date" };
  const warrantyNotes = read(formData, "warrantyNotes").slice(0, 4000);
  const notes = read(formData, "notes").slice(0, 4000);
  const result = await rawApi<unknown>(`/handovers/${projectId}`, slug, {
    method: "PUT",
    body: {
      handedOverOn: handedOverOn === "" ? null : handedOverOn,
      warrantyNotes: warrantyNotes === "" ? null : warrantyNotes,
      notes: notes === "" ? null : notes,
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(page);
  redirect(`${page}?saved=1`);
}
