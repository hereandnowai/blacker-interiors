"use server";

import { parseMoneyToMinor } from "@designos/i18n";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import type { LeadErrorKey, LeadField, LeadFormState } from "@/lib/lead-form-state";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TEXT_FIELDS = ["name", "phone", "email", "configuration", "locality", "city", "notes"] as const;
const API_FIELD: Record<string, LeadField> = {
  name: "name",
  phone: "phone",
  email: "email",
  configuration: "configuration",
  locality: "locality",
  city: "city",
  notes: "notes",
  ownerUserId: "ownerUserId",
  budgetMinMinor: "budgetMin",
  budgetMaxMinor: "budgetMax",
};

interface ApiError {
  error?: { code?: string; details?: unknown };
}

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Creates or updates a lead from the form. Validation the browser can explain (required name, amounts) happens here so
 * the form comes back with the values typed and a message per field; the API validates everything again and has the
 * final word (phone numbers, owner, permissions).
 */
export async function saveLead(_previous: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const base = `/t/${slug}/leads`;
  const returnTo = id ? `${base}/${id}/edit` : `${base}/new`;

  const values: Record<string, string> = {};
  for (const key of [
    ...TEXT_FIELDS,
    "source",
    "propertyType",
    "budgetMin",
    "budgetMax",
    "ownerUserId",
    "status",
  ])
    values[key] = read(formData, key);
  const errors: LeadFormState["errors"] = {};
  if (values.name === "") errors.name = "nameRequired";

  const tenant = await rawApi<{ baseCurrency: string }>("/tenant", slug);
  if (!tenant || tenant.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (tenant.status !== 200) forbidden();
  const currency = (tenant.body as { baseCurrency: string }).baseCurrency;
  const amount = (field: "budgetMin" | "budgetMax"): number | null => {
    if (values[field] === "") return null;
    const minor = parseMoneyToMinor(values[field] ?? "", currency);
    if (minor === null) errors[field] = "budgetInvalid";
    return minor;
  };
  const min = amount("budgetMin");
  const max = amount("budgetMax");
  if (min !== null && max !== null && min > max) errors.budgetMin = "budgetOrder";
  if (Object.keys(errors).length > 0) return { errors: { ...errors, form: "summary" }, values };

  // On create, empty fields are left out; on update they are sent as null so that clearing a field clears it.
  const body: Record<string, unknown> = { name: values.name };
  const put = (key: string, value: string | number | null, present = true): void => {
    if (!present) return;
    if (value !== null && value !== "") body[key] = value;
    else if (id) body[key] = null;
  };
  for (const key of TEXT_FIELDS) if (key !== "name") put(key, values[key] ?? "");
  put("propertyType", values.propertyType ?? "");
  put("budgetMinMinor", min);
  put("budgetMaxMinor", max);
  put("ownerUserId", values.ownerUserId ?? "", formData.has("ownerUserId"));
  if (values.source) body.source = values.source;

  const result = await rawApi<{ id: string }>(id ? `/leads/${id}` : "/leads", slug, {
    method: id ? "PATCH" : "POST",
    body,
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (result.status === 200 || result.status === 201) {
    const saved = (result.body as { id: string }).id;
    revalidatePath(base);
    redirect(`${base}/${saved}`);
  }
  if (result.status === 404) notFound();
  const error = (result.body as ApiError).error;
  if (result.status === 403) {
    const missing = (error?.details as { missing?: string[] } | undefined)?.missing ?? [];
    if (missing.includes("leads.assign"))
      return { errors: { ownerUserId: "assignForbidden", form: "summary" }, values };
    forbidden();
  }
  if (result.status === 400) {
    const fieldErrors: LeadFormState["errors"] = {};
    if (error?.code === "invalid_phone") fieldErrors.phone = "phoneInvalid";
    else if (error?.code === "invalid_owner") fieldErrors.ownerUserId = "ownerInvalid";
    else if (Array.isArray(error?.details)) {
      for (const issue of error.details as { path?: string }[]) {
        const field = API_FIELD[(issue.path ?? "").split(".")[0] ?? ""];
        if (field) fieldErrors[field] = byField(field);
      }
    }
    if (Object.keys(fieldErrors).length > 0) return { errors: { ...fieldErrors, form: "summary" }, values };
  }
  return { errors: { form: "generic" }, values };
}

function byField(field: LeadField): LeadErrorKey {
  switch (field) {
    case "name":
      return "nameRequired";
    case "phone":
      return "phoneInvalid";
    case "email":
      return "emailInvalid";
    case "budgetMin":
    case "budgetMax":
      return "budgetInvalid";
    case "ownerUserId":
      return "ownerInvalid";
    default:
      return "tooLong";
  }
}

/** Deletes a lead (the API checks leads.delete and audits it) and returns to the list. */
export async function deleteLead(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/leads`;
  const result = await rawApi<{ id: string }>(`/leads/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/${id}`)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200 && result.status !== 404) throw new Error("The lead could not be deleted");
  revalidatePath(base);
  redirect(base);
}

/** Merges another lead into this one (the API checks who may, moves the history and audits it). */
export async function mergeLead(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const sourceId = read(formData, "sourceId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(sourceId)) notFound();
  const base = `/t/${slug}/leads`;
  const page = `${base}/${id}`;
  const result = await rawApi<{ id: string }>(`/leads/${id}/merge`, slug, {
    method: "POST",
    body: { sourceId },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  // Already merged by someone else: the other lead is gone, which is the result that was asked for.
  if (result.status !== 200 && result.status !== 404) throw new Error("The leads could not be merged");
  revalidatePath(base, "layout");
  redirect(page);
}

/**
 * Moves a lead to another pipeline stage, from the board, the lead page or the "mark as lost" page. A lost stage needs
 * a reason: without one the user is sent to the page that asks for it. `back` is where to return afterwards.
 */
export async function moveLead(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const stageId = read(formData, "stageId");
  const lostReasonId = read(formData, "lostReasonId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(stageId)) notFound();
  const base = `/t/${slug}/leads`;
  const back = read(formData, "back") === "board" ? `${base}/board` : `${base}/${id}`;
  const lostPage = `${base}/${id}/lost?stage=${stageId}&back=${read(formData, "back") === "board" ? "board" : "lead"}`;
  const result = await rawApi<{ id: string }>(`/leads/${id}/move`, slug, {
    method: "POST",
    body: { stageId, ...(UUID.test(lostReasonId) ? { lostReasonId } : {}) },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(back)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status === 400) {
    const code = (result.body as ApiError).error?.code;
    if (code === "lost_reason_required") redirect(lostPage);
    if (code === "invalid_lost_reason") redirect(`${lostPage}&error=1`);
  }
  if (result.status !== 200) throw new Error("The lead could not be moved");
  revalidatePath(base);
  redirect(back);
}
