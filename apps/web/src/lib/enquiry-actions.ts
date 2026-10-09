"use server";

import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { EnquiryErrorKey, EnquiryField, EnquiryFormState } from "@/lib/enquiry-form-state";
import { clientAddress, publicApi } from "@/lib/public-api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const LOCALES = ["en", "ta", "hi", "ar"];
const API_FIELD: Record<string, EnquiryField> = {
  name: "name",
  phone: "phone",
  email: "email",
  city: "city",
  locality: "locality",
  message: "message",
};

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Sends a visitor's enquiry to the workspace. No session is involved. The API has the last word on everything: the
 * proof of work, the rate limit, the phone number and whether the workspace takes enquiries at all.
 */
export async function submitEnquiry(
  previous: EnquiryFormState,
  formData: FormData,
): Promise<EnquiryFormState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const attempt = previous.attempt + 1;
  const fail = (errors: EnquiryFormState["errors"]): EnquiryFormState => ({ errors, done: false, attempt });

  const name = read(formData, "name");
  const phone = read(formData, "phone");
  const email = read(formData, "email");
  const errors: EnquiryFormState["errors"] = {};
  if (name === "") errors.name = "nameRequired";
  if (phone === "" && email === "") errors.phone = "contactRequired";
  if (Object.keys(errors).length > 0) return fail({ ...errors, form: "summary" });

  const locale = read(formData, "locale");
  const body: Record<string, unknown> = {
    name,
    marketingConsent: formData.get("marketingConsent") === "on",
    embedded: read(formData, "embedded") === "1",
    captcha: read(formData, "captcha"),
    website: read(formData, "website"),
    ...(LOCALES.includes(locale) ? { locale } : {}),
  };
  for (const key of ["phone", "email", "propertyType", "city", "locality", "message"]) {
    const value = read(formData, key);
    if (value !== "") body[key] = value;
  }
  const result = await publicApi<{ id: string | null }>(slug, "/enquiries", {
    method: "POST",
    body,
    clientIp: clientAddress(await headers()),
  });
  if (!result) return fail({ form: "generic" });
  if (result.status === 201) return { errors: {}, done: true, attempt };
  if (result.status === 404) notFound();
  if (result.status === 429) return fail({ form: "rateLimited" });
  const error = (result.body as { error?: { code?: string; details?: unknown } }).error;
  if (error?.code === "captcha_failed") return fail({ form: "captcha" });
  if (error?.code === "invalid_phone") return fail({ phone: "phoneInvalid", form: "summary" });
  if (result.status === 400 && Array.isArray(error?.details)) {
    const fieldErrors: EnquiryFormState["errors"] = {};
    for (const issue of error.details as { path?: string }[]) {
      const field = API_FIELD[(issue.path ?? "").split(".")[0] ?? ""];
      if (field) fieldErrors[field] = byField(field);
    }
    if (Object.keys(fieldErrors).length > 0) return fail({ ...fieldErrors, form: "summary" });
  }
  return fail({ form: "generic" });
}

function byField(field: EnquiryField): EnquiryErrorKey {
  switch (field) {
    case "name":
      return "nameRequired";
    case "phone":
      return "phoneInvalid";
    case "email":
      return "emailInvalid";
    default:
      return "tooLong";
  }
}
