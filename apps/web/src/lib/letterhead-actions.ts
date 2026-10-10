"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const COLOUR = /^#[0-9a-fA-F]{6}$/;
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const LOGO_MAX_BYTES = 500_000;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const orNull = (text: string): string | null => (text === "" ? null : text);

/** What a letterhead form answers with when it is refused: a key under `letterhead.errors`. */
export interface LetterheadState {
  error?: string;
}

/**
 * Saves the letterhead: two colours, where to reach the firm, and who signs. An empty field means "not set". The
 * API checks all of it again.
 */
export async function saveLetterhead(
  _previous: LetterheadState,
  formData: FormData,
): Promise<LetterheadState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/letterhead`;
  const bandColour = read(formData, "bandColour");
  const footerColour = read(formData, "footerColour");
  if (![bandColour, footerColour].every((colour) => colour === "" || COLOUR.test(colour)))
    return { error: "colour" };
  const email = read(formData, "email");
  if (email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "email" };
  const result = await rawApi<unknown>("/letterhead", slug, {
    method: "PUT",
    body: {
      bandColour: orNull(bandColour),
      footerColour: orNull(footerColour),
      address: orNull(read(formData, "address")),
      phone: orNull(read(formData, "phone")),
      email: orNull(email),
      website: orNull(read(formData, "website")),
      signatoryName: orNull(read(formData, "signatoryName")),
      signatoryTitle: orNull(read(formData, "signatoryTitle")),
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(page);
  redirect(`${page}?saved=1`);
}

/** Takes the logo file from the form and hands it to the API, which keeps it in the object store. */
export async function uploadLogo(_previous: LetterheadState, formData: FormData): Promise<LetterheadState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/letterhead`;
  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) return { error: "logoMissing" };
  if (file.size > LOGO_MAX_BYTES || !LOGO_TYPES.includes(file.type)) return { error: "logo" };
  const data = Buffer.from(await file.arrayBuffer()).toString("base64");
  const result = await rawApi<unknown>("/letterhead/logo", slug, {
    method: "PUT",
    body: { contentType: file.type, data },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 400) return { error: "logo" };
  if (result.status === 503) return { error: "storage" };
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(page);
  redirect(`${page}?saved=1`);
}

export async function removeLogo(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/letterhead`;
  const result = await rawApi<unknown>("/letterhead/logo", slug, { method: "DELETE" });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(page);
  redirect(`${page}?saved=1`);
}
